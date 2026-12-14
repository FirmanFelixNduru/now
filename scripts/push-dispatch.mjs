// Local & remote push outbox inspector and free FCM HTTP v1 dispatcher.
// Contracts: docs/contracts/F7-1.md §3, docs/contracts/F8-online-firebase.md §3.4.
// Defaults to localhost/127.0.0.1 only; pass --allow-remote (requires https:// URL + TLS SUPABASE_DB_URL) for cloud.
// Never prints FCM tokens, private keys, DB credentials, UIDs, or usernames; keeps tokens and DB credentials out of argv.
import { spawnSync } from 'node:child_process';
import { createHash, createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';

import {
  assertGitIgnored,
  isLocalHostname,
  loadScriptEnv,
} from './env-file.mjs';

const PROJECT_ROOT = process.cwd();
const DEFAULT_CLAIM_LIMIT = 50;
const DEFAULT_PREVIEW_LIMIT = 100;
const HTTP_TIMEOUT_MS = 15_000;
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SAFE_ERROR_CODE_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const SAFE_TOKEN_RE = /^[A-Za-z0-9_.:-]{32,512}$/;
const SAFE_PSQL_VAR_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;
const SAFE_DOCKER_IMAGE_RE = /^[A-Za-z0-9._/:@-]+$/;
const ALLOWED_TLS_SSLMODES = new Set(['require', 'verify-ca', 'verify-full']);
const INSECURE_SSLMODES = new Set(['disable', 'allow', 'prefer']);
const RESIDUAL_PSQL_ENV_KEYS = [
  'PGHOSTADDR',
  'PGSERVICE',
  'PGSERVICEFILE',
  'PGPASSFILE',
  'PGOPTIONS',
  'PGSSLNEGOTIATION',
  'PGREQUIRESSL',
  'SUPABASE_DB_URL',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'FCM_SERVICE_ACCOUNT_PATH',
];

let cachedRemoteExecutor = null;

function fail(message) {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv) {
  let dryRun = false;
  let limit = null;
  let allowRemote = false;
  let envFile = '.env';
  let explicitEnvFile = false;

  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--allow-remote') {
      allowRemote = true;
    } else if (arg.startsWith('--env-file=')) {
      const value = arg.slice('--env-file='.length).trim();
      if (!value) fail('Invalid --env-file value (path is required).');
      envFile = value;
      explicitEnvFile = true;
    } else if (arg.startsWith('--limit=')) {
      const parsed = Number.parseInt(arg.slice('--limit='.length), 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
        fail('Invalid --limit value (expected integer 1..100).');
      }
      limit = parsed;
    } else {
      fail('Unknown option. Supported: --dry-run, --limit=1..100, --env-file=<path>, --allow-remote');
    }
  }
  return { dryRun, limit, allowRemote, envFile, explicitEnvFile };
}

function readTargetUrl(allowRemote, envMap) {
  const url = (envMap.EXPO_PUBLIC_SUPABASE_URL || '').trim();
  if (!url) fail('EXPO_PUBLIC_SUPABASE_URL is required.');
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail('Invalid EXPO_PUBLIC_SUPABASE_URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    fail('Invalid protocol in EXPO_PUBLIC_SUPABASE_URL.');
  }
  const local = isLocalHostname(parsed.hostname);
  if (allowRemote && local) {
    fail('Refusing --allow-remote with a local loopback EXPO_PUBLIC_SUPABASE_URL; pass --env-file=.env.online.');
  }
  if (!local && !allowRemote) {
    fail(`Refusing to dispatch push outbox for a non-local URL (${parsed.hostname}) without --allow-remote.`);
  }
  if (!local && parsed.protocol !== 'https:') {
    fail('Remote push dispatch requires an https:// EXPO_PUBLIC_SUPABASE_URL.');
  }
  return { hostname: parsed.hostname, local };
}

function safeDecodeUriComponent(raw, fieldLabel) {
  try {
    return decodeURIComponent(raw);
  } catch {
    fail(`Invalid percent-encoding in SUPABASE_DB_URL (${fieldLabel}).`);
  }
}

function parseRemoteDbConfig(envMap, apiHostname) {
  const raw = (envMap.SUPABASE_DB_URL || '').trim();
  if (!raw) {
    fail('SUPABASE_DB_URL is required when running push:dispatch against a remote Supabase target.');
  }
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    fail('Invalid SUPABASE_DB_URL format.');
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    fail('SUPABASE_DB_URL must use postgres:// or postgresql://.');
  }
  if (!parsed.hostname || isLocalHostname(parsed.hostname)) {
    fail('SUPABASE_DB_URL for --allow-remote must point to a non-local Postgres host.');
  }
  if (!parsed.username || !parsed.password) {
    fail('SUPABASE_DB_URL must include database username and password.');
  }
  const rawSslMode = (parsed.searchParams.get('sslmode') || envMap.PGSSLMODE || 'require').trim().toLowerCase();
  if (INSECURE_SSLMODES.has(rawSslMode) || !ALLOWED_TLS_SSLMODES.has(rawSslMode)) {
    fail('Refusing insecure sslmode for remote Postgres; TLS (require, verify-ca, or verify-full) is mandatory.');
  }
  const port = parsed.port || '5432';
  const projectRef = /^([a-z0-9]+)\.supabase\.co$/.exec(apiHostname)?.[1];
  const dbUser = safeDecodeUriComponent(parsed.username, 'username');
  if (
    !projectRef ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.pooler\.supabase\.com$/.test(parsed.hostname) ||
    dbUser !== `postgres.${projectRef}` ||
    port !== '5432'
  ) {
    fail('SUPABASE_DB_URL must use the matching Supabase project Session Pooler on port 5432.');
  }
  const database = safeDecodeUriComponent(parsed.pathname.replace(/^\/+/, ''), 'database') || 'postgres';
  return {
    PGHOST: parsed.hostname,
    PGPORT: port,
    PGDATABASE: database,
    PGUSER: dbUser,
    PGPASSWORD: safeDecodeUriComponent(parsed.password, 'password'),
    PGSSLMODE: rawSslMode,
  };
}

function resolveRemotePsqlExecutor() {
  if (cachedRemoteExecutor) return cachedRemoteExecutor;
  const nativeCheck = spawnSync('psql', ['--version'], { encoding: 'utf8', shell: false });
  if (nativeCheck.status === 0) {
    cachedRemoteExecutor = { kind: 'native' };
    return cachedRemoteExecutor;
  }
  const imgRes = spawnSync('docker', ['images', '--format', '{{.Repository}}:{{.Tag}}'], {
    encoding: 'utf8',
    shell: false,
  });
  if (imgRes.status === 0 && imgRes.stdout) {
    const images = imgRes.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((img) => img && !img.includes('<none>') && SAFE_DOCKER_IMAGE_RE.test(img));
    const pgImage =
      images.find((img) => img.startsWith('public.ecr.aws/supabase/postgres:')) ||
      images.find((img) => /^supabase\/postgres:/.test(img)) ||
      images.find((img) => /^postgres:/.test(img));
    if (pgImage) {
      cachedRemoteExecutor = { kind: 'docker', image: pgImage };
      return cachedRemoteExecutor;
    }
  }
  fail(
    'Remote push dispatch requires native psql in PATH or a local supabase/postgres Docker image (none found).',
  );
}

function buildPsqlVarArgs(vars) {
  const out = [];
  for (const [key, value] of Object.entries(vars)) {
    if (!SAFE_PSQL_VAR_RE.test(key)) {
      fail('Invalid psql variable name.');
    }
    out.push('-v', `${key}=${String(value)}`);
  }
  return out;
}

function psqlJsonLocal(sql, vars = {}) {
  const args = [
    'exec',
    '-i',
    'supabase_db_now',
    'psql',
    '-X',
    '-U',
    'postgres',
    '-d',
    'postgres',
    '-v',
    'ON_ERROR_STOP=1',
    '-qAt',
    ...buildPsqlVarArgs(vars),
  ];
  const res = spawnSync('docker', args, { input: sql, encoding: 'utf8', shell: false });
  if (res.status !== 0) {
    fail('Local Postgres query failed.');
  }
  const text = (res.stdout || '').trim();
  if (!text) return [];
  try {
    return JSON.parse(text);
  } catch {
    fail('Unexpected JSON response from local Postgres.');
  }
}

function psqlJsonRemote(sql, vars, pgEnv, baseEnv) {
  const executor = resolveRemotePsqlExecutor();
  const psqlFlags = ['-X', '-v', 'ON_ERROR_STOP=1', '-qAt', ...buildPsqlVarArgs(vars)];
  const childEnv = { ...baseEnv };
  for (const key of RESIDUAL_PSQL_ENV_KEYS) {
    delete childEnv[key];
  }
  Object.assign(childEnv, pgEnv);
  let res;
  if (executor.kind === 'native') {
    res = spawnSync('psql', psqlFlags, {
      input: sql,
      encoding: 'utf8',
      env: childEnv,
      shell: false,
    });
  } else {
    // Pass PG* variable names only (no values in argv) so Docker inherits secrets solely via childEnv.
    const dockerArgs = [
      'run',
      '--rm',
      '--pull=never',
      '-i',
      '-e',
      'PGHOST',
      '-e',
      'PGPORT',
      '-e',
      'PGDATABASE',
      '-e',
      'PGUSER',
      '-e',
      'PGPASSWORD',
      '-e',
      'PGSSLMODE',
      '--entrypoint',
      'psql',
      executor.image,
      ...psqlFlags,
    ];
    res = spawnSync('docker', dockerArgs, {
      input: sql,
      encoding: 'utf8',
      env: childEnv,
      shell: false,
    });
  }
  if (res.status !== 0) {
    fail('Remote Postgres query failed (verify SUPABASE_DB_URL IPv4 pooler, TLS, and credentials).');
  }
  const text = (res.stdout || '').trim();
  if (!text) return [];
  try {
    return JSON.parse(text);
  } catch {
    fail('Unexpected JSON response from remote Postgres.');
  }
}

function sanitizeErrorCode(raw, fallback) {
  if (typeof raw === 'string' && SAFE_ERROR_CODE_RE.test(raw)) return raw;
  return fallback;
}

function base64Url(input) {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function loadServiceAccount(envMap) {
  const rawPath = (envMap.FCM_SERVICE_ACCOUNT_PATH || '').trim();
  if (!rawPath) return null;
  const resolved = path.isAbsolute(rawPath) ? rawPath : path.resolve(PROJECT_ROOT, rawPath);
  try {
    assertGitIgnored(PROJECT_ROOT, resolved, 'FCM service account JSON');
  } catch (err) {
    fail(err instanceof Error ? err.message : 'FCM service account file must be gitignored.');
  }
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(resolved, 'utf8'));
  } catch {
    fail('Could not read FCM_SERVICE_ACCOUNT_PATH JSON.');
  }
  const projectId = typeof parsed?.project_id === 'string' ? parsed.project_id.trim() : '';
  const clientEmail = typeof parsed?.client_email === 'string' ? parsed.client_email.trim() : '';
  const privateKey = typeof parsed?.private_key === 'string' ? parsed.private_key : '';
  if (!projectId || !clientEmail || !privateKey) {
    fail('FCM service account JSON is missing required fields.');
  }
  return { projectId, clientEmail, privateKey };
}

async function fetchAccessToken(account) {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: account.clientEmail,
      scope: FCM_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: now,
      exp: now + 3000,
    }),
  );
  const signingInput = `${header}.${claim}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  const signature = signer
    .sign(account.privateKey)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  const assertion = `${signingInput}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!response.ok) fail(`OAuth2 token request failed with status ${response.status}.`);
  const json = await response.json();
  if (typeof json?.access_token !== 'string' || !json.access_token) {
    fail('OAuth2 response did not include an access token.');
  }
  return json.access_token;
}

async function sendFcmMessage(account, accessToken, token, job) {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(account.projectId)}/messages:send`;
  const data = {};
  if (job.data_json && typeof job.data_json === 'object') {
    for (const [k, v] of Object.entries(job.data_json)) {
      if (typeof v === 'string') data[k] = v;
    }
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        token,
        notification: {
          title: job.title,
          body: job.body,
        },
        data,
        android: {
          priority: 'high',
          notification: {
            channel_id: 'now_activity',
          },
        },
      },
    }),
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (response.ok) return { ok: true, invalid: false, code: '' };

  const fallbackCode = `http_${response.status}`;
  let errorCode = fallbackCode;
  let invalid = false;
  try {
    const payload = await response.json();
    const details = Array.isArray(payload?.error?.details) ? payload.error.details : [];
    const fcmDetail = details.find((item) => typeof item?.errorCode === 'string');
    if (fcmDetail?.errorCode) errorCode = sanitizeErrorCode(fcmDetail.errorCode, fallbackCode);
    else if (typeof payload?.error?.status === 'string') {
      errorCode = sanitizeErrorCode(payload.error.status, fallbackCode);
    }
    if (errorCode === 'UNREGISTERED' || errorCode === 'INVALID_ARGUMENT') invalid = true;
  } catch {
    // Keep HTTP status fallback without logging raw payload.
  }
  return { ok: false, invalid, code: errorCode };
}

function completeOutbox(runPsql, outboxId, result, errorCode, invalidTokens) {
  const idNum = Number(outboxId);
  if (!Number.isInteger(idNum) || idNum <= 0) fail('Invalid outbox_id.');
  if (result !== 'sent' && result !== 'retry' && result !== 'dead') fail('Invalid outbox result.');
  const safeErr = errorCode ? sanitizeErrorCode(errorCode, 'delivery_failed') : '';
  // Resolve invalid tokens inside Postgres so raw registration tokens never enter argv or SQL text.
  const invalidHashes = invalidTokens
    .filter((token) => typeof token === 'string' && SAFE_TOKEN_RE.test(token))
    .map((token) => createHash('sha256').update(token).digest('hex'));

  runPsql(
    `select json_build_object(
      'ok',
      private.complete_push_outbox(
        :'outbox_id'::bigint,
        :'res_status'::text,
        nullif(:'err_code'::text, ''),
        case when :'invalid_hashes' = '[]' then '{}'::text[] else array(
          select pt.token from public.push_tokens pt
          where encode(sha256(convert_to(pt.token, 'UTF8')), 'hex') in (
            select jsonb_array_elements_text(:'invalid_hashes'::jsonb)
          )
        ) end
      )
    );`,
    {
      outbox_id: idNum,
      res_status: result,
      err_code: safeErr,
      invalid_hashes: JSON.stringify(invalidHashes),
    },
  );
}

async function main() {
  const { dryRun, limit, allowRemote, envFile, explicitEnvFile } = parseArgs(process.argv.slice(2));
  let loaded;
  try {
    loaded = loadScriptEnv(PROJECT_ROOT, envFile, explicitEnvFile);
  } catch (err) {
    fail(err instanceof Error ? err.message : 'Failed to load env file.');
  }
  const envMap = loaded.env;
  const target = readTargetUrl(allowRemote, envMap);
  const remotePgEnv = target.local ? null : parseRemoteDbConfig(envMap, target.hostname);
  const account = loadServiceAccount(envMap);

  const runPsql = (sql, vars = {}) =>
    target.local ? psqlJsonLocal(sql, vars) : psqlJsonRemote(sql, vars, remotePgEnv, envMap);

  const effectiveDryRun = dryRun || account === null;
  const previewLimit = limit ?? DEFAULT_PREVIEW_LIMIT;
  const claimLimit = limit ?? DEFAULT_CLAIM_LIMIT;

  const previewRows = runPsql(
    `select coalesce(json_agg(t), '[]'::json) from private.preview_push_outbox(:'p_limit'::int) t;`,
    { p_limit: previewLimit },
  );
  const summary = Array.isArray(previewRows) && previewRows[0] ? previewRows[0] : {};
  const pending = Number(summary.pending_count ?? 0);
  const eligible = Number(summary.eligible_count ?? 0);
  const stale = Number(summary.stale_count ?? 0);
  const tokensCount = Number(summary.target_token_count ?? 0);

  if (effectiveDryRun) {
    console.log(
      `Push dispatch (dry-run=true, remote=${!target.local}): pending=${pending} eligible=${eligible} stale=${stale} tokens=${tokensCount} fcm_configured=${account !== null}`,
    );
    return;
  }

  if (eligible === 0 && stale === 0) {
    console.log(
      `Push dispatch (dry-run=false, remote=${!target.local}): claimed=0 sent=0 retried=0 dead=0 invalid_tokens=0`,
    );
    return;
  }

  // Acquire OAuth2 access token BEFORE claiming rows so auth/network failure never strands jobs in 'processing'.
  const accessToken = eligible > 0 ? await fetchAccessToken(account) : '';

  const jobs = runPsql(
    `select coalesce(json_agg(t), '[]'::json) from private.claim_push_outbox(:'p_limit'::int) t;`,
    { p_limit: claimLimit },
  );
  if (!Array.isArray(jobs) || jobs.length === 0) {
    console.log(
      `Push dispatch (dry-run=false, remote=${!target.local}): claimed=0 sent=0 retried=0 dead=0 invalid_tokens=0`,
    );
    return;
  }

  let sent = 0;
  let retried = 0;
  let dead = 0;
  let invalidCount = 0;

  for (const job of jobs) {
    const tokens = Array.isArray(job.tokens) ? job.tokens.filter((t) => typeof t === 'string') : [];
    const invalidTokens = [];
    let delivered = 0;
    let lastError = null;

    for (const token of tokens) {
      try {
        const res = await sendFcmMessage(account, accessToken, token, job);
        if (res.ok) {
          delivered += 1;
        } else {
          lastError = res.code;
          if (res.invalid) invalidTokens.push(token);
        }
      } catch {
        lastError = 'network_error';
      }
    }

    invalidCount += invalidTokens.length;
    if (delivered > 0) {
      completeOutbox(runPsql, job.outbox_id, 'sent', null, invalidTokens);
      sent += 1;
    } else if (invalidTokens.length === tokens.length && tokens.length > 0) {
      completeOutbox(runPsql, job.outbox_id, 'dead', lastError || 'all_tokens_invalid', invalidTokens);
      dead += 1;
    } else {
      completeOutbox(runPsql, job.outbox_id, 'retry', lastError || 'delivery_failed', invalidTokens);
      retried += 1;
    }
  }

  console.log(
    `Push dispatch (dry-run=false, remote=${!target.local}): claimed=${jobs.length} sent=${sent} retried=${retried} dead=${dead} invalid_tokens=${invalidCount}`,
  );
}

main().catch(() => {
  fail('Push dispatch failed unexpectedly.');
});
