// Expo config plugin & local sync helper for free standalone Android release APK builds.
// Contract: docs/contracts/F8-1-apk-release.md, section 2.
// Idempotent: safe to run repeatedly during prebuild or local Gradle sync without duplicating blocks.
const fs = require('node:fs');
const path = require('node:path');
const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withGradleProperties,
} = require('@expo/config-plugins');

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
${NINJA_END}`;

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

function patchAppBuildGradle(source) {
  let out = source;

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

function syncAndroidReleaseFiles(projectRoot) {
  const androidRoot = path.join(projectRoot, 'android');
  if (!fs.existsSync(androidRoot)) {
    throw new Error('android/ folder not found.');
  }
  writeNetworkSecurityConfig(androidRoot);
  writeReleaseManifestOverlay(androidRoot);

  const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
  if (fs.existsSync(manifestPath)) {
    const prev = fs.readFileSync(manifestPath, 'utf8');
    const next = patchManifestXml(prev);
    if (next !== prev) fs.writeFileSync(manifestPath, next, 'utf8');
  }

  const buildGradlePath = path.join(androidRoot, 'app', 'build.gradle');
  if (fs.existsSync(buildGradlePath)) {
    const prev = fs.readFileSync(buildGradlePath, 'utf8');
    const next = patchAppBuildGradle(prev);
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

  config = withAppBuildGradle(config, (mod) => {
    if (mod.modResults.language !== 'groovy') {
      throw new Error('withAndroidRelease expects Groovy android/app/build.gradle.');
    }
    mod.modResults.contents = patchAppBuildGradle(mod.modResults.contents);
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

withAndroidRelease.syncAndroidReleaseFiles = syncAndroidReleaseFiles;
withAndroidRelease.patchAppBuildGradle = patchAppBuildGradle;
withAndroidRelease.patchManifestXml = patchManifestXml;
withAndroidRelease.patchProguardRules = patchProguardRules;

module.exports = withAndroidRelease;
