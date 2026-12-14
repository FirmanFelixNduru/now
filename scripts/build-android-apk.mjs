// Builds and verifies a free, standalone (no Metro) Android release APK (local or online target).
// Contracts: docs/contracts/F8-1-apk-release.md §2, docs/contracts/F8-online-firebase.md §3.3.
// Never prints keystore passwords, keys, Firebase credentials, or secrets; refuses tracked secrets.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

import {
  assertGitIgnored,
  assertNotSecretKey,
  isLocalHostname,
  loadScriptEnv,
  SERVER_SECRET_ENV_KEYS,
} from './env-file.mjs';

const require = createRequire(import.meta.url);
const {
  syncAndroidReleaseFiles,
  validateGoogleServicesFile,
} = require('./with-android-release.cjs');

const PROJECT_ROOT = process.cwd();
const ANDROID_DIR = path.join(PROJECT_ROOT, 'android');
const APP_DIR = path.join(ANDROID_DIR, 'app');
const KEYSTORE_PROPS_PATH = path.join(ANDROID_DIR, 'keystore.properties');
const DEFAULT_KEYSTORE_NAME = 'now-local-release.keystore';
const DEFAULT_KEYSTORE_PATH = path.join(APP_DIR, DEFAULT_KEYSTORE_NAME);
const DEFAULT_KEY_ALIAS = 'now-release';
const RELEASE_APK_SOURCE = path.join(APP_DIR, 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const DIST_APK_DIR = path.join(PROJECT_ROOT, 'dist', 'apk');
const ROOT_GOOGLE_SERVICES_PATH = path.join(PROJECT_ROOT, 'google-services.json');

const ABI_PRESETS = {
  x86_64: ['x86_64'],
  'arm64-v8a': ['arm64-v8a'],
  universal: ['arm64-v8a', 'x86_64'],
};

// Hermes HBC bytecode magic bytes (little-endian 0x1f1903c103bc1fc6).
const HERMES_MAGIC = Buffer.from([0xc6, 0x1f, 0xbc, 0x03, 0xc1, 0x03, 0x19, 0x1f]);

class BuildError extends Error {}

function fail(message) {
  throw new BuildError(message);
}

function parseArgs(argv) {
  let abiPreset = 'arm64-v8a';
  let dryRun = false;
  let skipVerify = false;
  let requireFirebase = false;
  let envFile = '.env';
  let explicitEnvFile = false;

  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--skip-verify') {
      skipVerify = true;
    } else if (arg === '--require-firebase') {
      requireFirebase = true;
    } else if (arg.startsWith('--env-file=')) {
      const value = arg.slice('--env-file='.length).trim();
      if (!value) {
        fail('Invalid --env-file value (path is required).');
      }
      envFile = value;
      explicitEnvFile = true;
    } else if (arg.startsWith('--abi=')) {
      const value = arg.slice('--abi='.length).trim();
      if (!Object.prototype.hasOwnProperty.call(ABI_PRESETS, value)) {
        fail(`Invalid --abi value "${value}". Supported: ${Object.keys(ABI_PRESETS).join(', ')}`);
      }
      abiPreset = value;
    } else {
      fail(
        'Unknown option. Supported: --abi=x86_64|arm64-v8a|universal, --env-file=<path>, --require-firebase, --dry-run, --skip-verify',
      );
    }
  }
  return {
    abiPreset,
    abis: ABI_PRESETS[abiPreset],
    dryRun,
    skipVerify,
    requireFirebase,
    envFile,
    explicitEnvFile,
  };
}

function validateEnv(buildEnv, fileVars = Object.create(null)) {
  for (const [name, value] of Object.entries(fileVars)) {
    if (SERVER_SECRET_ENV_KEYS.includes(name.toUpperCase()) && value.trim()) {
      fail(`Refusing to load server secret (${name}) from an APK build env file.`);
    }
  }
  const url = (buildEnv.EXPO_PUBLIC_SUPABASE_URL || '').trim();
  const key = (buildEnv.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '').trim();
  if (!url || !key) {
    fail('EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY are required.');
  }
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    fail('Invalid EXPO_PUBLIC_SUPABASE_URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    fail('EXPO_PUBLIC_SUPABASE_URL must use http:// or https://.');
  }
  const isLocal = isLocalHostname(parsed.hostname);
  if (!isLocal && parsed.protocol !== 'https:') {
    fail('Non-local EXPO_PUBLIC_SUPABASE_URL must use https:// for release APK builds.');
  }
  try {
    for (const [envKey, envVal] of Object.entries(buildEnv)) {
      if (envKey.toUpperCase().startsWith('EXPO_PUBLIC_') && typeof envVal === 'string' && envVal.trim()) {
        assertNotSecretKey(envVal.trim(), envKey);
      }
    }
  } catch (err) {
    fail(err instanceof Error ? err.message : 'Invalid EXPO_PUBLIC_* value.');
  }
  return { url, publishableKey: key, hostname: parsed.hostname, isLocal };
}

function sanitizeBuildChildEnv(buildEnv, explicitEnvFile) {
  const clean = { ...buildEnv };
  for (const key of Object.keys(clean)) {
    const name = key.toUpperCase();
    if (SERVER_SECRET_ENV_KEYS.includes(name) || /^PG[A-Z_]+$/.test(name)) {
      delete clean[key];
    }
  }
  if (explicitEnvFile) {
    // Prevent @expo/env inside Gradle export:embed from reading local .env / .env.production fallbacks.
    clean.EXPO_NO_DOTENV = '1';
  }
  return clean;
}

function checkFirebaseConfig(requireFirebase) {
  const hasFile = fs.existsSync(ROOT_GOOGLE_SERVICES_PATH);
  if (!hasFile) {
    if (requireFirebase) {
      fail('--require-firebase was set, but ./google-services.json was not found in project root.');
    }
    return { firebaseEnabled: false };
  }
  try {
    assertGitIgnored(PROJECT_ROOT, ROOT_GOOGLE_SERVICES_PATH, 'google-services.json');
    validateGoogleServicesFile(ROOT_GOOGLE_SERVICES_PATH);
  } catch (err) {
    fail(err instanceof Error ? err.message : 'Invalid ./google-services.json configuration.');
  }
  return { firebaseEnabled: true };
}

function parseProperties(filePath) {
  const map = {};
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    map[trimmed.slice(0, eq).trim()] = trimmed.slice(eq + 1).trim();
  }
  return map;
}

function ensureLocalKeystore(dryRun, buildEnv) {
  const envStoreFile = (buildEnv.NOW_RELEASE_STORE_FILE || '').trim();
  const envStorePass = (buildEnv.NOW_RELEASE_STORE_PASSWORD || '').trim();
  const envKeyAlias = (buildEnv.NOW_RELEASE_KEY_ALIAS || '').trim();
  const envKeyPass = (buildEnv.NOW_RELEASE_KEY_PASSWORD || '').trim();

  if (envStoreFile || envStorePass || envKeyAlias || envKeyPass) {
    if (!envStoreFile || !envStorePass || !envKeyAlias || !envKeyPass) {
      fail('All four NOW_RELEASE_* env vars must be set together.');
    }
    const resolved = path.isAbsolute(envStoreFile) ? envStoreFile : path.resolve(APP_DIR, envStoreFile);
    if (!fs.existsSync(resolved)) {
      fail('NOW_RELEASE_STORE_FILE does not exist.');
    }
    assertGitIgnored(PROJECT_ROOT, resolved, 'release keystore');
    return { source: 'env', keystorePath: resolved };
  }

  if (fs.existsSync(KEYSTORE_PROPS_PATH)) {
    assertGitIgnored(PROJECT_ROOT, KEYSTORE_PROPS_PATH, 'keystore.properties');
    const props = parseProperties(KEYSTORE_PROPS_PATH);
    if (!props.storeFile || !props.storePassword || !props.keyAlias || !props.keyPassword) {
      fail('android/keystore.properties is incomplete.');
    }
    const resolved = path.isAbsolute(props.storeFile)
      ? props.storeFile
      : path.resolve(APP_DIR, props.storeFile);
    if (!fs.existsSync(resolved)) {
      fail('Keystore referenced by android/keystore.properties was not found.');
    }
    assertGitIgnored(PROJECT_ROOT, resolved, 'release keystore');
    return { source: 'local-properties', keystorePath: resolved };
  }

  const isCi = buildEnv.CI === 'true' || buildEnv.GITHUB_ACTIONS === 'true';
  if (dryRun) {
    return {
      source: isCi ? 'ci-signing-missing' : 'will-generate-local',
      keystorePath: DEFAULT_KEYSTORE_PATH,
    };
  }

  if (isCi) {
    fail(
      'Release signing config is required in CI (no auto-generate). Provide all four NOW_RELEASE_* env vars or android/keystore.properties.',
    );
  }

  // Generate a fresh free local PKCS12 release keystore using JDK keytool.
  assertGitIgnored(PROJECT_ROOT, KEYSTORE_PROPS_PATH, 'keystore.properties');
  assertGitIgnored(PROJECT_ROOT, DEFAULT_KEYSTORE_PATH, 'release keystore');
  if (fs.existsSync(DEFAULT_KEYSTORE_PATH)) {
    fail('Keystore exists without android/keystore.properties. Provide NOW_RELEASE_* or remove orphaned keystore.');
  }

  const password = randomBytes(32).toString('hex');
  const gen = spawnSync(
    'keytool',
    [
      '-genkeypair',
      '-noprompt',
      '-storetype',
      'PKCS12',
      '-keystore',
      DEFAULT_KEYSTORE_PATH,
      '-storepass:env',
      'NOW_KEYTOOL_PASS',
      '-alias',
      DEFAULT_KEY_ALIAS,
      '-keyalg',
      'RSA',
      '-keysize',
      '2048',
      '-validity',
      '10000',
      '-dname',
      'CN=now Local Release, OU=Prototype, O=now, L=Local, ST=Local, C=ID',
    ],
    {
      cwd: APP_DIR,
      encoding: 'utf8',
      env: { ...buildEnv, NOW_KEYTOOL_PASS: password },
      shell: false,
    },
  );
  if (gen.status !== 0 || !fs.existsSync(DEFAULT_KEYSTORE_PATH)) {
    fail('Failed to generate local PKCS12 release keystore via keytool.');
  }

  const propsBody = [
    '# Local Android release keystore credentials (gitignored, never commit).',
    `storeFile=${DEFAULT_KEYSTORE_NAME}`,
    `storePassword=${password}`,
    `keyAlias=${DEFAULT_KEY_ALIAS}`,
    `keyPassword=${password}`,
    '',
  ].join('\n');
  fs.writeFileSync(KEYSTORE_PROPS_PATH, propsBody, { encoding: 'utf8', mode: 0o600 });
  return { source: 'generated-local', keystorePath: DEFAULT_KEYSTORE_PATH };
}

function resolveAndroidSdkDir(buildEnv) {
  const candidates = [
    buildEnv.ANDROID_HOME,
    buildEnv.ANDROID_SDK_ROOT,
    buildEnv.LOCALAPPDATA ? path.join(buildEnv.LOCALAPPDATA, 'Android', 'Sdk') : '',
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

function findAndroidBuildTool(buildEnv, toolNames) {
  const sdk = resolveAndroidSdkDir(buildEnv);
  if (!sdk) return null;
  const buildToolsDir = path.join(sdk, 'build-tools');
  if (!fs.existsSync(buildToolsDir)) return null;
  const versions = fs
    .readdirSync(buildToolsDir)
    .filter((name) => fs.statSync(path.join(buildToolsDir, name)).isDirectory())
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  for (let i = versions.length - 1; i >= 0; i -= 1) {
    for (const toolName of toolNames) {
      const candidate = path.join(buildToolsDir, versions[i], toolName);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

// Minimal ZIP reader for verifying APK contents (Hermes bundle magic, target host, & native ABI libraries).
function inspectApkZip(apkPath, expectedAbis, envInfo, serverSecrets) {
  const buf = fs.readFileSync(apkPath);
  const minEocd = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= minEocd; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) fail('APK archive is invalid (ZIP EOCD not found).');

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  let cursor = cdOffset;
  const foundAbis = new Set();
  let hermesBundleEntry = null;

  for (let i = 0; i < totalEntries; i += 1) {
    if (buf.readUInt32LE(cursor) !== 0x02014b50) {
      fail('APK archive is corrupted (invalid ZIP central directory header).');
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compSize = buf.readUInt32LE(cursor + 20);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    cursor += 46 + nameLen + extraLen + commentLen;

    if (name === 'assets/index.android.bundle') {
      hermesBundleEntry = { method, compSize, localHeaderOffset };
    } else if (name.startsWith('lib/') && name.endsWith('.so')) {
      const parts = name.split('/');
      if (parts.length === 3) foundAbis.add(parts[1]);
    }
  }

  if (!hermesBundleEntry) {
    fail('APK verification failed: assets/index.android.bundle is missing (not standalone).');
  }
  const lfh = hermesBundleEntry.localHeaderOffset;
  if (buf.readUInt32LE(lfh) !== 0x04034b50) {
    fail('APK archive is corrupted (invalid local file header for bundle).');
  }
  const lfhNameLen = buf.readUInt16LE(lfh + 26);
  const lfhExtraLen = buf.readUInt16LE(lfh + 28);
  const dataStart = lfh + 30 + lfhNameLen + lfhExtraLen;
  const compressed = buf.subarray(dataStart, dataStart + hermesBundleEntry.compSize);

  let bundleBuf;
  if (hermesBundleEntry.method === 0) {
    bundleBuf = compressed;
  } else if (hermesBundleEntry.method === 8) {
    bundleBuf = zlib.inflateRawSync(compressed);
  } else {
    fail(`APK verification failed: unsupported ZIP compression method (${hermesBundleEntry.method}).`);
  }

  const headerBytes = bundleBuf.subarray(0, HERMES_MAGIC.length);
  if (!headerBytes.equals(HERMES_MAGIC)) {
    fail('APK verification failed: assets/index.android.bundle is not valid Hermes bytecode.');
  }

  if (!bundleBuf.includes(envInfo.url) || !bundleBuf.includes(envInfo.publishableKey)) {
    fail('APK verification failed: Hermes bundle does not contain the selected Supabase URL and publishable key.');
  }
  // The Supabase SDK includes the sb_secret_ prefix for key-type detection.
  if (
    serverSecrets.some((secret) => bundleBuf.includes(secret)) ||
    /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----\r?\n[A-Za-z0-9+/]{32}/.test(bundleBuf.toString('latin1'))
  ) {
    fail('APK verification failed: Hermes bundle contains a forbidden secret marker.');
  }
  if (!envInfo.isLocal) {
    if (
      bundleBuf.includes(Buffer.from('http://127.0.0.1:54321', 'utf8')) ||
      bundleBuf.includes(Buffer.from('http://localhost:54321', 'utf8')) ||
      bundleBuf.includes(Buffer.from(`http://${envInfo.hostname}`, 'utf8'))
    ) {
      fail('APK verification failed: online APK bundle unexpectedly references local loopback or cleartext HTTP URL.');
    }
  }

  for (const abi of expectedAbis) {
    if (!foundAbis.has(abi)) {
      fail(`APK verification failed: missing native libraries for ABI ${abi}.`);
    }
  }

  return { hermesVerified: true, foundAbis: [...foundAbis].sort() };
}

const CMD_META_RE = /[&|<>^%!\r\n"]/;

function spawnWinSafe(command, args, options = {}) {
  if (process.platform === 'win32' && /\.(bat|cmd)$/i.test(command)) {
    for (const token of [command, ...args]) {
      if (typeof token !== 'string' || CMD_META_RE.test(token)) {
        fail('Refusing to invoke Windows batch command with unsafe characters.');
      }
    }
    return spawnSync('cmd.exe', ['/d', '/s', '/c', command, ...args], {
      ...options,
      shell: false,
    });
  }
  return spawnSync(command, args, { ...options, shell: false });
}

export function hasEmbeddedFirebaseResources(aapt2Output) {
  const hasGoogleAppId = /(?:^|[\s:])string\/google_app_id\b/m.test(aapt2Output);
  const hasSenderId = /(?:^|[\s:])string\/gcm_defaultSenderId\b/m.test(aapt2Output);
  return { hasGoogleAppId, hasSenderId };
}

function verifyFirebaseResources(aapt2, apkPath, buildEnv) {
  const res = spawnSync(aapt2, ['dump', 'resources', apkPath], {
    encoding: 'utf8',
    shell: false,
    env: buildEnv,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (res.status !== 0) {
    fail('APK verification failed: aapt2 dump resources exited non-zero.');
  }
  const { hasGoogleAppId, hasSenderId } = hasEmbeddedFirebaseResources(res.stdout || '');
  if (!hasGoogleAppId || !hasSenderId) {
    fail(
      `APK verification failed: embedded Firebase resources missing (google_app_id=${hasGoogleAppId}, gcm_defaultSenderId=${hasSenderId}).`,
    );
  }
  return { hasGoogleAppId, hasSenderId };
}

function verifyApk(apkPath, expectedAbis, buildEnv, envInfo, firebaseEnabled, serverSecrets) {
  const isWin = process.platform === 'win32';
  const apksignerJar = findAndroidBuildTool(buildEnv, [path.join('lib', 'apksigner.jar')]);
  const apksigner = findAndroidBuildTool(
    buildEnv,
    isWin ? ['apksigner.bat', 'apksigner'] : ['apksigner', 'apksigner.bat'],
  );
  const aapt2 = findAndroidBuildTool(
    buildEnv,
    isWin ? ['aapt2.exe', 'aapt2'] : ['aapt2', 'aapt2.exe'],
  );
  if ((!apksignerJar && !apksigner) || !aapt2) {
    fail('Could not locate apksigner and aapt2 in Android SDK build-tools.');
  }

  const signRes = apksignerJar
    ? spawnSync('java', ['-jar', apksignerJar, 'verify', '--verbose', '--print-certs', apkPath], {
        encoding: 'utf8',
        shell: false,
        env: buildEnv,
      })
    : spawnWinSafe(apksigner, ['verify', '--verbose', '--print-certs', apkPath], {
        encoding: 'utf8',
        env: buildEnv,
      });
  const signOut = `${signRes.stdout || ''}\n${signRes.stderr || ''}`;
  if (signRes.status !== 0) {
    fail(`apksigner verify failed:\n${signOut.trim()}`);
  }
  if (/Android Debug/i.test(signOut)) {
    fail('APK verification failed: APK is signed with Android Debug certificate.');
  }

  const badgingRes = spawnSync(aapt2, ['dump', 'badging', apkPath], {
    encoding: 'utf8', shell: false, env: buildEnv,
  });
  const badging = badgingRes.stdout || '';
  if (badgingRes.status !== 0) {
    fail(`aapt2 dump badging failed:\n${(badgingRes.stderr || '').trim()}`);
  }
  if (!badging.includes("package: name='id.now.app'")) {
    fail('APK verification failed: unexpected package name.');
  }
  if (!/(?:minSdkVersion|sdkVersion):'26'/.test(badging)) {
    fail('APK verification failed: minSdkVersion is not 26.');
  }
  if (badging.includes('application-debuggable')) {
    fail('APK verification failed: APK has application-debuggable enabled.');
  }
  if (badging.includes('android.permission.SYSTEM_ALERT_WINDOW')) {
    fail('APK verification failed: debug-only SYSTEM_ALERT_WINDOW permission is still present.');
  }
  if (badging.includes('android.permission.REQUEST_INSTALL_PACKAGES')) {
    fail('APK verification failed: forbidden REQUEST_INSTALL_PACKAGES permission is present.');
  }

  const zipInfo = inspectApkZip(apkPath, expectedAbis, envInfo, serverSecrets);
  if (firebaseEnabled) {
    verifyFirebaseResources(aapt2, apkPath, buildEnv);
  }
  const sha256 = createHash('sha256').update(fs.readFileSync(apkPath)).digest('hex');
  const sizeMiB = (fs.statSync(apkPath).size / (1024 * 1024)).toFixed(2);
  return { sha256, sizeMiB, firebaseVerified: firebaseEnabled, ...zipInfo };
}

function clearStaleReleaseBundleCache() {
  const dirs = [
    path.join(APP_DIR, 'build', 'generated', 'assets', 'createBundleReleaseJsAndAssets'),
    path.join(APP_DIR, 'build', 'intermediates', 'assets', 'release'),
  ];
  for (const dir of dirs) {
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
}

function main() {
  const { abiPreset, abis, dryRun, skipVerify, requireFirebase, envFile, explicitEnvFile } =
    parseArgs(process.argv.slice(2));

  let loaded;
  try {
    loaded = loadScriptEnv(PROJECT_ROOT, envFile, explicitEnvFile);
  } catch (err) {
    fail(err instanceof Error ? err.message : 'Failed to load env file.');
  }
  const buildEnv = loaded.env;
  const envInfo = validateEnv(buildEnv, loaded.fileVars);
  if (!envInfo.isLocal && skipVerify) {
    fail('--skip-verify is only supported for local APK builds.');
  }
  const childEnv = sanitizeBuildChildEnv(buildEnv, explicitEnvFile);
  const firebaseInfo = checkFirebaseConfig(requireFirebase);

  if (!fs.existsSync(ANDROID_DIR)) {
    fail('android/ directory does not exist. Run Expo prebuild first.');
  }
  const gradlew = path.join(ANDROID_DIR, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  if (!fs.existsSync(gradlew)) {
    fail('Gradle wrapper not found in android/.');
  }
  if (process.platform !== 'win32' && !dryRun) {
    fs.chmodSync(gradlew, 0o755);
  }

  if (!dryRun) {
    syncAndroidReleaseFiles(PROJECT_ROOT);
  }
  let keystoreInfo;
  try {
    keystoreInfo = ensureLocalKeystore(dryRun, childEnv);
  } catch (err) {
    fail(err instanceof Error ? err.message : 'Release keystore check failed.');
  }

  const abiArg = abis.join(',');
  const targetLabel = envInfo.isLocal ? 'local' : 'online';
  const outPrefix = envInfo.isLocal ? 'now-release' : 'now-online';
  const outApk = path.join(DIST_APK_DIR, `${outPrefix}-${abiPreset}.apk`);

  if (dryRun) {
    console.log(
      `DRY-RUN OK target=${targetLabel} abi=${abiPreset} (${abiArg}) firebase=${firebaseInfo.firebaseEnabled} ` +
        `keystore=${keystoreInfo.source} output=${path.relative(PROJECT_ROOT, outApk).replace(/\\/g, '/')}`,
    );
    process.exit(0);
  }

  const sdkDir = resolveAndroidSdkDir(childEnv);
  if (!sdkDir) {
    fail('Android SDK not found. Set ANDROID_HOME or install Android SDK in default location.');
  }

  // Force Expo JS bundle regeneration whenever switching env files while keeping native CMake caches hot.
  clearStaleReleaseBundleCache();

  console.log(
    `Building standalone release APK target=${targetLabel} ABI=${abiArg} ` +
      `(minSdk=26, Hermes+R8, firebase=${firebaseInfo.firebaseEnabled}, strict release signing)...`,
  );
  const gradleArgs = [
    ':app:assembleRelease',
    '-PnowReleaseStrict=true',
    '-Pandroid.minSdkVersion=26',
    `-PreactNativeArchitectures=${abiArg}`,
  ];
  const buildRes = spawnWinSafe(gradlew, gradleArgs, {
    cwd: ANDROID_DIR,
    stdio: 'inherit',
    env: { ...childEnv, ANDROID_HOME: sdkDir, ANDROID_SDK_ROOT: sdkDir },
  });
  if (buildRes.status !== 0 || !fs.existsSync(RELEASE_APK_SOURCE)) {
    fail(`Gradle :app:assembleRelease failed (exit ${buildRes.status ?? 'unknown'}).`);
  }

  try {
    assertGitIgnored(PROJECT_ROOT, outApk, 'output APK');
  } catch (err) {
    fail(err instanceof Error ? err.message : 'Output APK is not gitignored.');
  }
  const serverSecrets = Object.entries(buildEnv)
    .filter(([name, value]) => SERVER_SECRET_ENV_KEYS.includes(name.toUpperCase()) && value?.length >= 8)
    .map(([, value]) => value);
  fs.mkdirSync(DIST_APK_DIR, { recursive: true });
  const stagedApk = `${outApk}.${randomBytes(6).toString('hex')}.apk`;
  let verified;
  try {
    fs.copyFileSync(RELEASE_APK_SOURCE, stagedApk, fs.constants.COPYFILE_EXCL);
    if (!skipVerify) {
      verified = verifyApk(stagedApk, abis, childEnv, envInfo, firebaseInfo.firebaseEnabled, serverSecrets);
    }
    fs.renameSync(stagedApk, outApk);
  } finally {
    fs.rmSync(stagedApk, { force: true });
  }

  if (!verified) {
    console.log(
      `BUILD OK (verification skipped) target=${targetLabel} output=${path.relative(PROJECT_ROOT, outApk).replace(/\\/g, '/')}`,
    );
    process.exit(0);
  }

  console.log(
    `PASS APK built & verified: target=${targetLabel} file=${path.relative(PROJECT_ROOT, outApk).replace(/\\/g, '/')} ` +
      `abis=${verified.foundAbis.join(',')} size=${verified.sizeMiB}MiB hermes=${verified.hermesVerified} ` +
      `firebase=${verified.firebaseVerified} debuggable=false minSdk=26 signed=release sha256=${verified.sha256}`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(error instanceof BuildError ? error.message : 'APK build failed unexpectedly.');
    process.exitCode = 1;
  }
}
