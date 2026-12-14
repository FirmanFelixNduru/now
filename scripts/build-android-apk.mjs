// Builds and verifies a free, standalone (no Metro) local Android release APK.
// Contract: docs/contracts/F8-1-apk-release.md, section 2.
// Never prints keystore passwords, keys, or secrets; refuses tracked keystores.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const { syncAndroidReleaseFiles } = require('./with-android-release.cjs');

const PROJECT_ROOT = process.cwd();
const ANDROID_DIR = path.join(PROJECT_ROOT, 'android');
const APP_DIR = path.join(ANDROID_DIR, 'app');
const KEYSTORE_PROPS_PATH = path.join(ANDROID_DIR, 'keystore.properties');
const DEFAULT_KEYSTORE_NAME = 'now-local-release.keystore';
const DEFAULT_KEYSTORE_PATH = path.join(APP_DIR, DEFAULT_KEYSTORE_NAME);
const DEFAULT_KEY_ALIAS = 'now-release';
const RELEASE_APK_SOURCE = path.join(APP_DIR, 'build', 'outputs', 'apk', 'release', 'app-release.apk');
const DIST_APK_DIR = path.join(PROJECT_ROOT, 'dist', 'apk');

const ABI_PRESETS = {
  x86_64: ['x86_64'],
  'arm64-v8a': ['arm64-v8a'],
  universal: ['arm64-v8a', 'x86_64'],
};

// Hermes HBC bytecode magic bytes (little-endian 0x1f1903c103bc1fc6).
const HERMES_MAGIC = Buffer.from([0xc6, 0x1f, 0xbc, 0x03, 0xc1, 0x03, 0x19, 0x1f]);

try {
  process.loadEnvFile(path.join(PROJECT_ROOT, '.env'));
} catch {
  // Allow environment variables supplied directly by the caller.
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv) {
  let abiPreset = 'arm64-v8a';
  let dryRun = false;
  let skipVerify = false;

  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--skip-verify') {
      skipVerify = true;
    } else if (arg.startsWith('--abi=')) {
      const value = arg.slice('--abi='.length).trim();
      if (!Object.prototype.hasOwnProperty.call(ABI_PRESETS, value)) {
        fail(`Invalid --abi value "${value}". Supported: ${Object.keys(ABI_PRESETS).join(', ')}`);
      }
      abiPreset = value;
    } else {
      fail('Unknown option. Supported: --abi=x86_64|arm64-v8a|universal, --dry-run, --skip-verify');
    }
  }
  return { abiPreset, abis: ABI_PRESETS[abiPreset], dryRun, skipVerify };
}

function assertNotSecretKey(key) {
  if (/service_role|sb_secret/i.test(key)) {
    fail('Refusing to bundle a service_role or sb_secret key into EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY.');
  }
  const parts = key.split('.');
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      if (payload && typeof payload === 'object') {
        const role = payload.role;
        if (role === 'service_role' || (typeof role === 'string' && role !== 'anon')) {
          fail('Refusing to bundle a privileged JWT into EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY.');
        }
      }
    } catch {
      // Non-JSON 3-segment string; allow publishable keys that are not JWTs.
    }
  }
}

function validateEnv() {
  const url = (process.env.EXPO_PUBLIC_SUPABASE_URL || '').trim();
  const key = (process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '').trim();
  if (!url || !key) {
    fail('EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY are required in .env.');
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
  if (parsed.protocol === 'http:' && parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    fail('Non-local EXPO_PUBLIC_SUPABASE_URL must use https:// for release APK builds.');
  }
  assertNotSecretKey(key);
}

function isInsideProject(targetPath) {
  const rel = path.relative(PROJECT_ROOT, path.resolve(targetPath));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function assertGitIgnored(targetPath, label) {
  if (!isInsideProject(targetPath)) return;
  const rel = path.relative(PROJECT_ROOT, path.resolve(targetPath)).replace(/\\/g, '/');
  const res = spawnSync('git', ['check-ignore', '-q', '--', rel], { cwd: PROJECT_ROOT, encoding: 'utf8' });
  if (res.status !== 0) {
    fail(`Refusing to proceed: ${label} (${rel}) is NOT ignored by git.`);
  }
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

function ensureLocalKeystore(dryRun) {
  const envStoreFile = (process.env.NOW_RELEASE_STORE_FILE || '').trim();
  const envStorePass = (process.env.NOW_RELEASE_STORE_PASSWORD || '').trim();
  const envKeyAlias = (process.env.NOW_RELEASE_KEY_ALIAS || '').trim();
  const envKeyPass = (process.env.NOW_RELEASE_KEY_PASSWORD || '').trim();

  if (envStoreFile || envStorePass || envKeyAlias || envKeyPass) {
    if (!envStoreFile || !envStorePass || !envKeyAlias || !envKeyPass) {
      fail('All four NOW_RELEASE_* env vars must be set together.');
    }
    const resolved = path.isAbsolute(envStoreFile) ? envStoreFile : path.resolve(APP_DIR, envStoreFile);
    if (!fs.existsSync(resolved)) {
      fail('NOW_RELEASE_STORE_FILE does not exist.');
    }
    assertGitIgnored(resolved, 'release keystore');
    return { source: 'env', keystorePath: resolved };
  }

  if (fs.existsSync(KEYSTORE_PROPS_PATH)) {
    assertGitIgnored(KEYSTORE_PROPS_PATH, 'keystore.properties');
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
    assertGitIgnored(resolved, 'release keystore');
    return { source: 'local-properties', keystorePath: resolved };
  }

  if (dryRun) {
    return { source: 'will-generate-local', keystorePath: DEFAULT_KEYSTORE_PATH };
  }

  // Generate a fresh free local PKCS12 release keystore using JDK keytool.
  assertGitIgnored(KEYSTORE_PROPS_PATH, 'keystore.properties');
  assertGitIgnored(DEFAULT_KEYSTORE_PATH, 'release keystore');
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
      env: { ...process.env, NOW_KEYTOOL_PASS: password },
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

function resolveAndroidSdkDir() {
  const candidates = [
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk') : '',
  ].filter(Boolean);
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  return null;
}

function findAndroidBuildTool(toolNames) {
  const sdk = resolveAndroidSdkDir();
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

// Minimal ZIP reader for verifying APK contents (Hermes bundle magic & native ABI libraries).
function inspectApkZip(apkPath, expectedAbis) {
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

  let headerBytes;
  if (hermesBundleEntry.method === 0) {
    headerBytes = compressed.subarray(0, HERMES_MAGIC.length);
  } else if (hermesBundleEntry.method === 8) {
    const inflated = zlib.inflateRawSync(compressed);
    headerBytes = inflated.subarray(0, HERMES_MAGIC.length);
  } else {
    fail(`APK verification failed: unsupported ZIP compression method (${hermesBundleEntry.method}).`);
  }

  if (!headerBytes.equals(HERMES_MAGIC)) {
    fail('APK verification failed: assets/index.android.bundle is not valid Hermes bytecode.');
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

function verifyApk(apkPath, expectedAbis) {
  const apksignerJar = findAndroidBuildTool([path.join('lib', 'apksigner.jar')]);
  const apksigner = findAndroidBuildTool(['apksigner.bat', 'apksigner']);
  const aapt2 = findAndroidBuildTool(['aapt2.exe', 'aapt2']);
  if ((!apksignerJar && !apksigner) || !aapt2) {
    fail('Could not locate apksigner and aapt2 in Android SDK build-tools.');
  }

  const signRes = apksignerJar
    ? spawnSync('java', ['-jar', apksignerJar, 'verify', '--verbose', '--print-certs', apkPath], {
        encoding: 'utf8',
        shell: false,
      })
    : spawnWinSafe(apksigner, ['verify', '--verbose', '--print-certs', apkPath], {
        encoding: 'utf8',
      });
  const signOut = `${signRes.stdout || ''}\n${signRes.stderr || ''}`;
  if (signRes.status !== 0) {
    fail(`apksigner verify failed:\n${signOut.trim()}`);
  }
  if (/Android Debug/i.test(signOut)) {
    fail('APK verification failed: APK is signed with Android Debug certificate.');
  }

  const badgingRes = spawnSync(aapt2, ['dump', 'badging', apkPath], { encoding: 'utf8', shell: false });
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

  const zipInfo = inspectApkZip(apkPath, expectedAbis);
  const sha256 = createHash('sha256').update(fs.readFileSync(apkPath)).digest('hex');
  const sizeMiB = (fs.statSync(apkPath).size / (1024 * 1024)).toFixed(2);
  return { sha256, sizeMiB, ...zipInfo };
}

function main() {
  const { abiPreset, abis, dryRun, skipVerify } = parseArgs(process.argv.slice(2));
  validateEnv();

  if (!fs.existsSync(ANDROID_DIR)) {
    fail('android/ directory does not exist. Run Expo prebuild first.');
  }
  const gradlew = path.join(ANDROID_DIR, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
  if (!fs.existsSync(gradlew)) {
    fail('Gradle wrapper not found in android/.');
  }

  if (!dryRun) {
    syncAndroidReleaseFiles(PROJECT_ROOT);
  }
  const keystoreInfo = ensureLocalKeystore(dryRun);
  const abiArg = abis.join(',');
  const outApk = path.join(DIST_APK_DIR, `now-release-${abiPreset}.apk`);

  if (dryRun) {
    console.log(
      `DRY-RUN OK abi=${abiPreset} (${abiArg}) keystore=${keystoreInfo.source} output=${path.relative(PROJECT_ROOT, outApk).replace(/\\/g, '/')}`,
    );
    process.exit(0);
  }

  const sdkDir = resolveAndroidSdkDir();
  if (!sdkDir) {
    fail('Android SDK not found. Set ANDROID_HOME or install Android SDK in default location.');
  }

  console.log(`Building standalone release APK for ABI=${abiArg} (minSdk=26, Hermes+R8, strict release signing)...`);
  const gradleArgs = [
    ':app:assembleRelease',
    '-PnowReleaseStrict=true',
    '-Pandroid.minSdkVersion=26',
    `-PreactNativeArchitectures=${abiArg}`,
  ];
  const buildRes = spawnWinSafe(gradlew, gradleArgs, {
    cwd: ANDROID_DIR,
    stdio: 'inherit',
    env: { ...process.env, ANDROID_HOME: sdkDir, ANDROID_SDK_ROOT: sdkDir },
  });
  if (buildRes.status !== 0 || !fs.existsSync(RELEASE_APK_SOURCE)) {
    fail(`Gradle :app:assembleRelease failed (exit ${buildRes.status ?? 'unknown'}).`);
  }

  fs.mkdirSync(DIST_APK_DIR, { recursive: true });
  fs.copyFileSync(RELEASE_APK_SOURCE, outApk);
  assertGitIgnored(outApk, 'output APK');

  if (skipVerify) {
    console.log(`BUILD OK (verification skipped) output=${path.relative(PROJECT_ROOT, outApk).replace(/\\/g, '/')}`);
    process.exit(0);
  }

  const verified = verifyApk(outApk, abis);
  console.log(
    `PASS APK built & verified: file=${path.relative(PROJECT_ROOT, outApk).replace(/\\/g, '/')} ` +
      `abis=${verified.foundAbis.join(',')} size=${verified.sizeMiB}MiB hermes=${verified.hermesVerified} ` +
      `debuggable=false minSdk=26 signed=release sha256=${verified.sha256}`,
  );
}

main();
