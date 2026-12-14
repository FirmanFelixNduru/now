// Expo config plugin & local sync helper for free standalone Android release APK builds
// and conditional Firebase google-services.json integration (AGP 9.x compatible).
// Contracts: docs/contracts/F8-1-apk-release.md §2, docs/contracts/F8-online-firebase.md §3.2.
// Idempotent: safe to run repeatedly during prebuild or local Gradle sync without duplicating blocks.
const fs = require('node:fs');
const path = require('node:path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
  withProjectBuildGradle,
} = require('@expo/config-plugins');

const EXPECTED_ANDROID_PACKAGE = 'id.now.app';
const GOOGLE_SERVICES_VERSION = '4.6.0';
const GOOGLE_SERVICES_CLASSPATH = `com.google.gms:google-services:${GOOGLE_SERVICES_VERSION}`;
const GOOGLE_SERVICES_PLUGIN = 'com.google.gms.google-services';

const RELEASE_MANIFEST_XML = `<manifest xmlns:android="http://schemas.android.com/apk/res/android"
    xmlns:tools="http://schemas.android.com/tools">
    <!-- Remove debug-only overlay permission from release APKs (least privilege). -->
    <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" tools:node="remove" />
</manifest>
`;

const NETWORK_SECURITY_CONFIG_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <!-- Require HTTPS for all remote/cloud hosts; allow cleartext only on local USB adb-reverse loopback. -->
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">localhost</domain>
  </domain-config>
</network-security-config>
`;

const SIGNING_START = '// [now-release-signing-start]';
const SIGNING_END = '// [now-release-signing-end]';

const SIGNING_HELPER_BLOCK = `${SIGNING_START}
def nowKeystoreProps = new Properties()
def nowKeystorePropsFile = rootProject.file('keystore.properties')
if (nowKeystorePropsFile.exists()) {
    nowKeystorePropsFile.withInputStream { nowKeystoreProps.load(it) }
}
def nowReleaseProp = { String envKey, String propKey ->
    def envVal = System.getenv(envKey)
    if (envVal != null && envVal.trim()) return envVal.trim()
    def propVal = nowKeystoreProps.getProperty(propKey)
    if (propVal != null && propVal.trim()) return propVal.trim()
    return null
}
def nowReleaseStoreFilePath = nowReleaseProp('NOW_RELEASE_STORE_FILE', 'storeFile')
def nowReleaseStorePassword = nowReleaseProp('NOW_RELEASE_STORE_PASSWORD', 'storePassword')
def nowReleaseKeyAlias = nowReleaseProp('NOW_RELEASE_KEY_ALIAS', 'keyAlias')
def nowReleaseKeyPassword = nowReleaseProp('NOW_RELEASE_KEY_PASSWORD', 'keyPassword')
def nowReleaseStoreFileObj = nowReleaseStoreFilePath ? file(nowReleaseStoreFilePath) : null
def nowReleaseHasConfig = (
    nowReleaseStoreFileObj != null &&
    nowReleaseStoreFileObj.exists() &&
    nowReleaseStorePassword != null &&
    nowReleaseKeyAlias != null &&
    nowReleaseKeyPassword != null
)
${SIGNING_END}`;

const SIGNING_GUARD_START = '// [now-release-guard-start]';
const SIGNING_GUARD_END = '// [now-release-guard-end]';

const SIGNING_GUARD_BLOCK = `${SIGNING_GUARD_START}
tasks.configureEach { task ->
    if (task.name.contains('Release') && !task.name.contains('UnitTest')) {
        task.doFirst {
            def strictRelease = (findProperty('nowReleaseStrict') ?: 'false').toBoolean()
            if (!nowReleaseHasConfig && (strictRelease || task.name == 'assembleRelease' || task.name == 'bundleRelease')) {
                throw new GradleException(
                    'Release signing keystore is required. Run "npm run android:apk" or configure android/keystore.properties / NOW_RELEASE_* env vars.'
                )
            }
        }
    }
}
${SIGNING_GUARD_END}`;

const NINJA_START = '// [now-win32-ninja-start]';
const NINJA_END = '// [now-win32-ninja-end]';

const NINJA_WORKAROUND_BLOCK = `${NINJA_START}
// Local Windows Ninja MAX_PATH workaround (gitignored android/ only)
if (System.properties['os.name']?.toLowerCase(java.util.Locale.ROOT)?.contains('windows')) {
    tasks.configureEach { task ->
        if (task.name == 'generateAutolinkingNewArchitectureFiles') {
            task.doLast {
                def f = file("$buildDir/generated/autolinking/src/main/jni/Android-autolinking.cmake")
                if (f.exists()) {
                    def t = f.getText('UTF-8')
                        .replace('rngesturehandler_codegen_autolinked_build', 'gh')
                        .replace('safeareacontext_autolinked_build', 'sa')
                        .replace('rnreanimated_codegen_autolinked_build', 'ra')
                        .replace('rnreanimated_autolinked_build', 'ra')
                        .replace('rnscreens_autolinked_build', 'sc')
                        .replace('RNHealthConnectSpec_autolinked_build', 'hc')
                        .replace('rnworklets_autolinked_build', 'wk')
                    f.setText(t, 'UTF-8')
                }
            }
        }
        if (task.name.startsWith('configureCMake')) {
            task.doLast {
                def nmPrefixPosix = '.dir/' + projectRoot.replace(':', '_').replace('\\\\', '/') + '/node_modules/'
                def nmPrefixWin = '.dir\\\\' + projectRoot.replace(':', '_').replace('/', '\\\\') + '\\\\node_modules\\\\'
                fileTree(dir: file("../.c"), include: "**/build.ninja").each { f ->
                    def t = f.getText('UTF-8')
                        .replace(nmPrefixPosix, '.dir/nm/')
                        .replace(nmPrefixWin, '.dir\\\\nm\\\\')
                    f.setText(t, 'UTF-8')
                }
            }
        }
    }
}
${NINJA_END}`;

const GS_CLASSPATH_START = '// [now-google-services-classpath-start]';
const GS_CLASSPATH_END = '// [now-google-services-classpath-end]';
const GS_CLASSPATH_BLOCK = `    ${GS_CLASSPATH_START}
    classpath('${GOOGLE_SERVICES_CLASSPATH}')
    ${GS_CLASSPATH_END}`;

const GS_APPLY_START = '// [now-google-services-apply-start]';
const GS_APPLY_END = '// [now-google-services-apply-end]';
const GS_APPLY_BLOCK = `${GS_APPLY_START}
if (file('google-services.json').exists()) {
    apply plugin: '${GOOGLE_SERVICES_PLUGIN}'
}
${GS_APPLY_END}`;

const PROGUARD_START = '# [now-release-proguard-start]';
const PROGUARD_END = '# [now-release-proguard-end]';
const PROGUARD_EXTRA_RULES = `${PROGUARD_START}
# Keep Health Connect & Expo module entrypoints when R8 minification is enabled.
-keep class dev.matinzd.healthconnect.** { *; }
-keep class androidx.health.connect.client.** { *; }
-keep class expo.modules.** { *; }
${PROGUARD_END}`;

function replaceOrAppendMarkerBlock(source, startMarker, endMarker, block) {
  const startIdx = source.indexOf(startMarker);
  const endIdx = source.indexOf(endMarker);
  if (startIdx !== -1 && endIdx !== -1 && endIdx >= startIdx) {
    return `${source.slice(0, startIdx)}${block}${source.slice(endIdx + endMarker.length)}`;
  }
  return `${source.trimEnd()}\n\n${block}\n`;
}

function removeMarkerBlock(source, startMarker, endMarker) {
  const startIdx = source.indexOf(startMarker);
  const endIdx = source.indexOf(endMarker);
  if (startIdx === -1 || endIdx === -1 || endIdx < startIdx) {
    return source;
  }
  // Strip leading horizontal whitespace on the marker start line and trailing newline(s).
  let lineStart = startIdx;
  while (lineStart > 0 && (source[lineStart - 1] === ' ' || source[lineStart - 1] === '\t')) {
    lineStart -= 1;
  }
  let afterEnd = endIdx + endMarker.length;
  if (source[afterEnd] === '\r') afterEnd += 1;
  if (source[afterEnd] === '\n') afterEnd += 1;
  const before = source.slice(0, lineStart);
  const after = source.slice(afterEnd);
  if (!after.trim()) {
    return `${before.trimEnd()}\n`;
  }
  return `${before}${after}`;
}

function validateGoogleServicesFile(filePath) {
  let rawText;
  let parsed;
  try {
    rawText = fs.readFileSync(filePath, 'utf8');
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Invalid google-services.json: failed to read or parse JSON.');
  }
  if (
    parsed?.type === 'service_account' ||
    typeof parsed?.private_key === 'string' ||
    /BEGIN\s+(?:RSA\s+|EC\s+)?PRIVATE\s+KEY/i.test(rawText)
  ) {
    throw new Error('Refusing google-services.json: file appears to contain a Firebase service account private key.');
  }
  const projectId =
    typeof parsed?.project_info?.project_id === 'string' ? parsed.project_info.project_id.trim() : '';
  const projectNumber =
    typeof parsed?.project_info?.project_number === 'string'
      ? parsed.project_info.project_number.trim()
      : '';
  if (!projectId || !projectNumber) {
    throw new Error('Invalid google-services.json: missing project_info.project_id or project_number.');
  }
  const clients = Array.isArray(parsed?.client) ? parsed.client : [];
  const matched = clients.find(
    (entry) => entry?.client_info?.android_client_info?.package_name === EXPECTED_ANDROID_PACKAGE,
  );
  if (!matched) {
    throw new Error(`Invalid google-services.json: no client entry matches package_name "${EXPECTED_ANDROID_PACKAGE}".`);
  }
  const mobileSdkAppId =
    typeof matched?.client_info?.mobilesdk_app_id === 'string'
      ? matched.client_info.mobilesdk_app_id.trim()
      : '';
  const apiKeys = Array.isArray(matched?.api_key) ? matched.api_key : [];
  const hasApiKey = apiKeys.some(
    (item) => typeof item?.current_key === 'string' && item.current_key.trim().length > 0,
  );
  if (!mobileSdkAppId || !hasApiKey) {
    throw new Error('Invalid google-services.json: missing mobilesdk_app_id or api_key for id.now.app.');
  }
  return { valid: true };
}

function patchProjectBuildGradle(source, enableGoogleServices = false) {
  if (!enableGoogleServices) {
    return removeMarkerBlock(source, GS_CLASSPATH_START, GS_CLASSPATH_END);
  }
  const startIdx = source.indexOf(GS_CLASSPATH_START);
  const endIdx = source.indexOf(GS_CLASSPATH_END);
  if (startIdx !== -1 && endIdx !== -1 && endIdx >= startIdx) {
    let lineStart = startIdx;
    while (lineStart > 0 && (source[lineStart - 1] === ' ' || source[lineStart - 1] === '\t')) {
      lineStart -= 1;
    }
    return `${source.slice(0, lineStart)}${GS_CLASSPATH_BLOCK}${source.slice(endIdx + GS_CLASSPATH_END.length)}`;
  }
  const depsRe = /(buildscript\s*\{[\s\S]*?dependencies\s*\{)/;
  if (!depsRe.test(source)) {
    throw new Error('Could not find buildscript dependencies block in android/build.gradle.');
  }
  return source.replace(depsRe, `$1\n${GS_CLASSPATH_BLOCK}`);
}

const SEMVER_VERSION_NAME_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function readAppVersionFromConfig(projectRoot) {
  const appJsonPath = path.join(projectRoot, 'app.json');
  if (!fs.existsSync(appJsonPath)) {
    return { versionName: null, versionCode: null };
  }
  const parsed = JSON.parse(fs.readFileSync(appJsonPath, 'utf8'));
  const rawVersion = typeof parsed?.expo?.version === 'string' ? parsed.expo.version.trim() : '';
  const rawCode = parsed?.expo?.android?.versionCode;
  const versionName = rawVersion && SEMVER_VERSION_NAME_RE.test(rawVersion) ? rawVersion : null;
  const versionCode = Number.isInteger(rawCode) && rawCode >= 1 ? rawCode : null;
  return { versionName, versionCode };
}

function patchAppBuildGradle(source, options = {}) {
  const enableGoogleServices = Boolean(options?.enableGoogleServices);
  const versionCode = options?.versionCode;
  const versionName = options?.versionName;
  let out = source;

  if (versionCode !== undefined && versionCode !== null) {
    if (!Number.isInteger(versionCode) || versionCode < 1) {
      throw new Error(`Invalid Android versionCode: ${String(versionCode)}`);
    }
    out = out.replace(/(defaultConfig\s*\{[\s\S]*?\bversionCode\s+)\d+/, `$1${versionCode}`);
  }
  if (versionName !== undefined && versionName !== null) {
    const trimmedName = String(versionName).trim();
    if (!SEMVER_VERSION_NAME_RE.test(trimmedName)) {
      throw new Error(`Invalid Android versionName: ${trimmedName}`);
    }
    out = out.replace(
      /(defaultConfig\s*\{[\s\S]*?\bversionName\s+)(?:"[^"\r\n]*"|'[^'\r\n]*')/,
      `$1"${trimmedName}"`,
    );
  }

  // 1. Insert or update signing helper block right before `android {`.
  const hasSigningHelper = out.includes(SIGNING_START) && out.includes(SIGNING_END);
  if (hasSigningHelper) {
    out = replaceOrAppendMarkerBlock(out, SIGNING_START, SIGNING_END, SIGNING_HELPER_BLOCK);
  } else if (out.includes('\nandroid {')) {
    out = out.replace('\nandroid {', `\n${SIGNING_HELPER_BLOCK}\n\nandroid {`);
  } else {
    throw new Error('Could not find "android {" block in android/app/build.gradle.');
  }

  // 2. Ensure signingConfigs.release exists (idempotent).
  if (!out.includes('signingConfigs.release') && !/\brelease\s*\{\s*\n\s*if\s*\(nowReleaseHasConfig\)/.test(out)) {
    const debugSigningRe = /(signingConfigs\s*\{\s*\n\s*debug\s*\{[\s\S]*?\n\s*\})/;
    if (!debugSigningRe.test(out)) {
      throw new Error('Could not find signingConfigs.debug block in android/app/build.gradle.');
    }
    out = out.replace(
      debugSigningRe,
      `$1
        release {
            if (nowReleaseHasConfig) {
                storeFile nowReleaseStoreFileObj
                storePassword nowReleaseStorePassword
                keyAlias nowReleaseKeyAlias
                keyPassword nowReleaseKeyPassword
            }
        }`,
    );
  }

  // 3. Ensure buildTypes.release never falls back to signingConfigs.debug.
  out = out.replace(
    /(buildTypes\s*\{[\s\S]*?release\s*\{[\s\S]*?)signingConfig\s+signingConfigs\.debug/,
    `$1if (nowReleaseHasConfig) {\n                signingConfig signingConfigs.release\n            }`,
  );

  // 4. Ensure externalNativeBuild.cmake.buildStagingDirectory exists inside android { ... }.
  if (!out.includes('buildStagingDirectory file("../.c")')) {
    out = out.replace(
      /(androidResources\s*\{[\s\S]*?\n\s*\})/,
      `$1
    externalNativeBuild {
        cmake {
            buildStagingDirectory file("../.c")
        }
    }`,
    );
  }

  // 5. Ensure release signing guard task block exists (idempotent).
  out = replaceOrAppendMarkerBlock(out, SIGNING_GUARD_START, SIGNING_GUARD_END, SIGNING_GUARD_BLOCK);

  // 6. Replace legacy un-markered Ninja workaround if present, then write markered block.
  const legacyNinjaMarker = '// Local Windows Ninja MAX_PATH workaround (gitignored android/ only)';
  if (!out.includes(NINJA_START) && out.includes(legacyNinjaMarker)) {
    const legacyIdx = out.indexOf(legacyNinjaMarker);
    const guardIdx = out.indexOf(SIGNING_GUARD_START);
    if (legacyIdx < guardIdx) {
      out = `${out.slice(0, legacyIdx).trimEnd()}\n\n${out.slice(guardIdx)}`;
    } else {
      out = out.slice(0, legacyIdx).trimEnd();
    }
  }
  out = replaceOrAppendMarkerBlock(out, NINJA_START, NINJA_END, NINJA_WORKAROUND_BLOCK);

  // 7. Conditionally apply Google Services Gradle plugin only when root google-services.json is active.
  if (enableGoogleServices) {
    out = replaceOrAppendMarkerBlock(out, GS_APPLY_START, GS_APPLY_END, GS_APPLY_BLOCK);
  } else {
    out = removeMarkerBlock(out, GS_APPLY_START, GS_APPLY_END);
  }

  return out;
}

function patchManifestXml(xml) {
  // Remove debug-only SYSTEM_ALERT_WINDOW from main manifest (still declared in src/debug/AndroidManifest.xml).
  let out = xml.replace(
    /^[ \t]*<uses-permission\s+android:name="android\.permission\.SYSTEM_ALERT_WINDOW"\s*\/>\r?\n?/gm,
    '',
  );
  if (out.includes('android:networkSecurityConfig=')) {
    return out.replace(
      /android:networkSecurityConfig="[^"]*"/,
      'android:networkSecurityConfig="@xml/network_security_config"',
    );
  }
  if (!out.includes('<application ')) {
    throw new Error('Could not find <application ...> tag in AndroidManifest.xml.');
  }
  return out.replace(
    '<application ',
    '<application android:networkSecurityConfig="@xml/network_security_config" ',
  );
}

function patchProguardRules(contents) {
  return replaceOrAppendMarkerBlock(contents, PROGUARD_START, PROGUARD_END, PROGUARD_EXTRA_RULES);
}

function writeReleaseManifestOverlay(androidRoot) {
  const releaseDir = path.join(androidRoot, 'app', 'src', 'release');
  fs.mkdirSync(releaseDir, { recursive: true });
  const target = path.join(releaseDir, 'AndroidManifest.xml');
  const existing = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
  if (existing !== RELEASE_MANIFEST_XML) {
    fs.writeFileSync(target, RELEASE_MANIFEST_XML, 'utf8');
  }
}

function writeNetworkSecurityConfig(androidRoot) {
  const xmlDir = path.join(androidRoot, 'app', 'src', 'main', 'res', 'xml');
  fs.mkdirSync(xmlDir, { recursive: true });
  const target = path.join(xmlDir, 'network_security_config.xml');
  const existing = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
  if (existing !== NETWORK_SECURITY_CONFIG_XML) {
    fs.writeFileSync(target, NETWORK_SECURITY_CONFIG_XML, 'utf8');
  }
}

function syncGoogleServicesFile(projectRoot, androidRoot) {
  const sourcePath = path.join(projectRoot, 'google-services.json');
  const destPath = path.join(androidRoot, 'app', 'google-services.json');
  if (fs.existsSync(sourcePath)) {
    validateGoogleServicesFile(sourcePath);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const srcBuf = fs.readFileSync(sourcePath);
    const dstBuf = fs.existsSync(destPath) ? fs.readFileSync(destPath) : null;
    if (!dstBuf || !srcBuf.equals(dstBuf)) {
      fs.writeFileSync(destPath, srcBuf);
    }
    return true;
  }
  if (fs.existsSync(destPath)) {
    fs.unlinkSync(destPath);
  }
  return false;
}

function syncAndroidReleaseFiles(projectRoot) {
  const androidRoot = path.join(projectRoot, 'android');
  if (!fs.existsSync(androidRoot)) {
    throw new Error('android/ folder not found.');
  }
  writeNetworkSecurityConfig(androidRoot);
  writeReleaseManifestOverlay(androidRoot);

  const firebaseEnabled = syncGoogleServicesFile(projectRoot, androidRoot);

  const projectBuildGradlePath = path.join(androidRoot, 'build.gradle');
  if (fs.existsSync(projectBuildGradlePath)) {
    const prev = fs.readFileSync(projectBuildGradlePath, 'utf8');
    const next = patchProjectBuildGradle(prev, firebaseEnabled);
    if (next !== prev) fs.writeFileSync(projectBuildGradlePath, next, 'utf8');
  }

  const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    const prev = fs.readFileSync(manifestPath, 'utf8');
    const next = patchManifestXml(prev);
    if (next !== prev) fs.writeFileSync(manifestPath, next, 'utf8');
  }

  const buildGradlePath = path.join(androidRoot, 'app', 'build.gradle');
  if (fs.existsSync(buildGradlePath)) {
    const { versionName, versionCode } = readAppVersionFromConfig(projectRoot);
    const prev = fs.readFileSync(buildGradlePath, 'utf8');
    const next = patchAppBuildGradle(prev, {
      enableGoogleServices: firebaseEnabled,
      versionCode,
      versionName,
    });
    if (next !== prev) fs.writeFileSync(buildGradlePath, next, 'utf8');
  }

  const proguardPath = path.join(androidRoot, 'app', 'proguard-rules.pro');
  if (fs.existsSync(proguardPath)) {
    const prev = fs.readFileSync(proguardPath, 'utf8');
    const next = patchProguardRules(prev);
    if (next !== prev) fs.writeFileSync(proguardPath, next, 'utf8');
  }

  const gradlePropsPath = path.join(androidRoot, 'gradle.properties');
  if (fs.existsSync(gradlePropsPath)) {
    const prev = fs.readFileSync(gradlePropsPath, 'utf8');
    const next = /^android\.minSdkVersion=/m.test(prev)
      ? prev.replace(/^android\.minSdkVersion=.*/m, 'android.minSdkVersion=26')
      : `${prev.trimEnd()}\nandroid.minSdkVersion=26\n`;
    if (next !== prev) fs.writeFileSync(gradlePropsPath, next, 'utf8');
  }

  return { firebaseEnabled };
}

function hasRootGoogleServices(projectRoot) {
  return fs.existsSync(path.join(projectRoot, 'google-services.json'));
}

function withAndroidRelease(config) {
  config = withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;
    if (Array.isArray(manifest['uses-permission'])) {
      manifest['uses-permission'] = manifest['uses-permission'].filter(
        (perm) => perm?.$?.['android:name'] !== 'android.permission.SYSTEM_ALERT_WINDOW',
      );
    }
    const app = manifest.application?.[0];
    if (app && app.$) {
      app.$['android:networkSecurityConfig'] = '@xml/network_security_config';
    }
    return mod;
  });

  config = withProjectBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') {
      throw new Error('withAndroidRelease expects Groovy android/build.gradle.');
    }
    const enableGoogleServices = hasRootGoogleServices(mod.modRequest.projectRoot);
    mod.modResults.contents = patchProjectBuildGradle(mod.modResults.contents, enableGoogleServices);
    return mod;
  });

  config = withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') {
      throw new Error('withAndroidRelease expects Groovy android/app/build.gradle.');
    }
    const enableGoogleServices = hasRootGoogleServices(mod.modRequest.projectRoot);
    const versionName =
      typeof config.version === 'string' && SEMVER_VERSION_NAME_RE.test(config.version.trim())
        ? config.version.trim()
        : null;
    const rawCode = config.android?.versionCode;
    const versionCode = Number.isInteger(rawCode) && rawCode >= 1 ? rawCode : null;
    mod.modResults.contents = patchAppBuildGradle(mod.modResults.contents, {
      enableGoogleServices,
      versionCode,
      versionName,
    });
    return mod;
  });

  config = withGradleProperties(config, (mod) => {
    const setProp = (key, value) => {
      const existing = mod.modResults.find((item) => item.type === 'property' && item.key === key);
      if (existing) existing.value = value;
      else mod.modResults.push({ type: 'property', key, value });
    };
    setProp('android.enableMinifyInReleaseBuilds', 'true');
    setProp('hermesEnabled', 'true');
    setProp('android.minSdkVersion', '26');
    return mod;
  });

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const androidRoot = mod.modRequest.platformProjectRoot;
      writeNetworkSecurityConfig(androidRoot);
      writeReleaseManifestOverlay(androidRoot);
      syncGoogleServicesFile(mod.modRequest.projectRoot, androidRoot);
      const proguardPath = path.join(androidRoot, 'app', 'proguard-rules.pro');
      if (fs.existsSync(proguardPath)) {
        const prev = fs.readFileSync(proguardPath, 'utf8');
        const next = patchProguardRules(prev);
        if (next !== prev) fs.writeFileSync(proguardPath, next, 'utf8');
      }
      return mod;
    },
  ]);

  return config;
}

withAndroidRelease.readAppVersionFromConfig = readAppVersionFromConfig;
withAndroidRelease.GOOGLE_SERVICES_VERSION = GOOGLE_SERVICES_VERSION;
withAndroidRelease.syncAndroidReleaseFiles = syncAndroidReleaseFiles;
withAndroidRelease.syncGoogleServicesFile = syncGoogleServicesFile;
withAndroidRelease.validateGoogleServicesFile = validateGoogleServicesFile;
withAndroidRelease.patchProjectBuildGradle = patchProjectBuildGradle;
withAndroidRelease.patchAppBuildGradle = patchAppBuildGradle;
withAndroidRelease.patchManifestXml = patchManifestXml;
withAndroidRelease.patchProguardRules = patchProguardRules;

module.exports = withAndroidRelease;
