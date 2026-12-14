// Shared env-file loader and safety guards for local & remote CLI scripts.
// Contract: docs/contracts/F8-online-firebase.md, sections 3.1, 3.3, 3.4.
// Never prints secret values, keys, or passwords.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ENV_KEY_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export const SERVER_SECRET_ENV_KEYS = [
  'SUPABASE_SECRET_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_DB_URL',
  'SUPABASE_DB_PASSWORD',
  'SUPABASE_ACCESS_TOKEN',
  'PGPASSWORD',
  'FCM_SERVICE_ACCOUNT_PATH',
];

export function isLocalHostname(hostname) {
  return (
    hostname === '127.0.0.1' ||
    hostname === 'localhost' ||
    hostname === '::1' ||
    hostname === '[::1]'
  );
}

export function isInsideProject(projectRoot, targetPath) {
  const rel = path.relative(projectRoot, path.resolve(targetPath));
  return (
    rel !== '' &&
    rel !== '..' &&
    !rel.startsWith(`..${path.sep}`) &&
    !rel.startsWith('../') &&
    !path.isAbsolute(rel)
  );
}

export function assertGitIgnored(projectRoot, targetPath, label) {
  if (!isInsideProject(projectRoot, targetPath)) return;
  const rel = path.relative(projectRoot, path.resolve(targetPath)).replace(/\\/g, '/');
  const res = spawnSync('git', ['check-ignore', '-q', '--', rel], {
    cwd: projectRoot,
    encoding: 'utf8',
    shell: false,
  });
  if (res.status !== 0) {
    throw new Error(`Refusing to proceed: ${label} (${rel}) is NOT ignored by git.`);
  }
}

export function parseEnvFileText(content) {
  const map = Object.create(null);
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const withoutExport = trimmed.startsWith('export ')
      ? trimmed.slice('export '.length).trim()
      : trimmed;
    const eq = withoutExport.indexOf('=');
    if (eq === -1) continue;
    const key = withoutExport.slice(0, eq).trim();
    if (!ENV_KEY_RE.test(key) || key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    let value = withoutExport.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    map[key] = value;
  }
  return map;
}

export function loadScriptEnv(projectRoot, envFileArg, explicitEnvFile) {
  const rawArg = typeof envFileArg === 'string' ? envFileArg.trim() : '';
  if (explicitEnvFile && (!rawArg || rawArg.includes('\0'))) {
    throw new Error('Invalid --env-file path.');
  }
  const targetArg = explicitEnvFile ? rawArg : '.env';
  const resolved = path.isAbsolute(targetArg) ? targetArg : path.resolve(projectRoot, targetArg);

  if (explicitEnvFile && !fs.existsSync(resolved)) {
    throw new Error(`Specified --env-file does not exist: ${targetArg}`);
  }

  const baseEnv = { ...process.env };
  if (explicitEnvFile) {
    for (const key of Object.keys(baseEnv)) {
      if (key.toUpperCase().startsWith('EXPO_PUBLIC_')) {
        delete baseEnv[key];
      }
    }
  }

  if (!fs.existsSync(resolved)) {
    return { env: baseEnv, loadedFile: null, fileVars: Object.create(null) };
  }

  const rootExample = path.resolve(projectRoot, '.env.example');
  if (resolved !== rootExample) {
    assertGitIgnored(projectRoot, resolved, 'env file');
  }

  const parsed = parseEnvFileText(fs.readFileSync(resolved, 'utf8'));
  if (explicitEnvFile) {
    Object.assign(baseEnv, parsed);
  } else {
    for (const [k, v] of Object.entries(parsed)) {
      if (baseEnv[k] === undefined) {
        baseEnv[k] = v;
      }
    }
  }

  return { env: baseEnv, loadedFile: resolved, fileVars: parsed };
}

export function assertNotSecretKey(key, label = 'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY') {
  if (/service_role|sb_secret/i.test(key)) {
    throw new Error(`Refusing to use a service_role or sb_secret key in ${label}.`);
  }
  if (/BEGIN\s+(?:RSA\s+|EC\s+)?PRIVATE\s+KEY/i.test(key)) {
    throw new Error(`Refusing to use a private key in ${label}.`);
  }
  if (/postgres(?:ql)?:\/\//i.test(key)) {
    throw new Error(`Refusing to use a Postgres connection string in ${label}.`);
  }
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (payload && typeof payload === 'object') {
        const role = payload.role;
        if (role === 'service_role' || (typeof role === 'string' && role !== 'anon')) {
          throw new Error(`Refusing to use a privileged JWT in ${label}.`);
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('Refusing to use')) {
        throw err;
      }
      // Non-JSON 3-segment string; allow publishable keys that are not JWTs.
    }
  }
}
