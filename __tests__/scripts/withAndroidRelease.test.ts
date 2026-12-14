// Verifies idempotency, release signing guards, and conditional Firebase Google Services
// integration in scripts/with-android-release.cjs (both with and without google-services.json).
/* eslint-disable @typescript-eslint/no-require-imports */
const fs = require('node:fs') as {
  existsSync(p: string): boolean;
  mkdirSync(p: string, opts?: { recursive?: boolean }): void;
  mkdtempSync(prefix: string): string;
  readFileSync(p: string, enc: string): string;
  rmSync(p: string, opts?: { recursive?: boolean; force?: boolean }): void;
  unlinkSync(p: string): void;
  writeFileSync(p: string, data: string, enc: string): void;
};
const os = require('node:os') as { tmpdir(): string };
const path = require('node:path') as { join(...parts: string[]): string };
const plugin = require('../../scripts/with-android-release.cjs');
/* eslint-enable @typescript-eslint/no-require-imports */

const SAMPLE_PROJECT_GRADLE = `buildscript {
  repositories {
    google()
    mavenCentral()
  }
  dependencies {
    classpath('com.android.tools.build:gradle')
    classpath('com.facebook.react:react-native-gradle-plugin')
  }
}

allprojects {
  repositories {
    google()
  }
}
`;

const SAMPLE_GRADLE = `apply plugin: "com.android.application"

android {
    namespace 'id.now.app'
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
            storePassword 'android'
            keyAlias 'androiddebugkey'
            keyPassword 'android'
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
    androidResources {
        ignoreAssetsPattern '!.svn'
    }
}
`;

const SAMPLE_MANIFEST = `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
  <uses-permission android:name="android.permission.INTERNET"/>
  <uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW"/>
  <application android:name=".MainApplication" android:label="@string/app_name">
  </application>
</manifest>
`;

const SAMPLE_PROGUARD = `# Add project specific ProGuard rules here.
-keep class com.swmansion.reanimated.** { *; }
`;

function makeValidGoogleServices(packageName = 'id.now.app') {
  return JSON.stringify(
    {
      project_info: {
        project_number: '123456789012',
        project_id: 'now-test-fixture',
      },
      client: [
        {
          client_info: {
            mobilesdk_app_id: '1:123456789012:android:abcdef1234567890',
            android_client_info: {
              package_name: packageName,
            },
          },
          api_key: [{ current_key: 'FAKE_TEST_API_KEY_NOT_REAL' }],
        },
      ],
    },
    null,
    2,
  );
}

function makeTempProject() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'now-android-release-'));
  const androidDir = path.join(root, 'android');
  const appDir = path.join(androidDir, 'app');
  const mainDir = path.join(appDir, 'src', 'main');
  fs.mkdirSync(mainDir, { recursive: true });
  fs.writeFileSync(path.join(androidDir, 'build.gradle'), SAMPLE_PROJECT_GRADLE, 'utf8');
  fs.writeFileSync(path.join(androidDir, 'gradle.properties'), 'hermesEnabled=true\n', 'utf8');
  fs.writeFileSync(path.join(appDir, 'build.gradle'), SAMPLE_GRADLE, 'utf8');
  fs.writeFileSync(path.join(appDir, 'proguard-rules.pro'), SAMPLE_PROGUARD, 'utf8');
  fs.writeFileSync(path.join(mainDir, 'AndroidManifest.xml'), SAMPLE_MANIFEST, 'utf8');
  return root;
}

describe('with-android-release plugin helpers', () => {
  it('patches app/build.gradle idempotently without debug signing fallback in release', () => {
    const once = plugin.patchAppBuildGradle(SAMPLE_GRADLE);
    const twice = plugin.patchAppBuildGradle(once);

    expect(twice).toBe(once);
    expect(once).toContain('signingConfig signingConfigs.release');
    expect(once).not.toMatch(/buildTypes[\s\S]*release\s*\{[\s\S]*signingConfig\s+signingConfigs\.debug/);
    expect(once).toContain('nowReleaseStrict');
    expect(once).toContain('buildStagingDirectory file("../.c")');
    expect(once).not.toContain('com.google.gms.google-services');
    expect(once.match(/\[now-release-signing-start\]/g)).toHaveLength(1);
    expect(once.match(/\[now-release-guard-start\]/g)).toHaveLength(1);
    expect(once.match(/\[now-win32-ninja-start\]/g)).toHaveLength(1);
  });

  it('patches AndroidManifest.xml with networkSecurityConfig and strips SYSTEM_ALERT_WINDOW idempotently', () => {
    const once = plugin.patchManifestXml(SAMPLE_MANIFEST);
    const twice = plugin.patchManifestXml(once);

    expect(twice).toBe(once);
    expect(once).toContain('android:networkSecurityConfig="@xml/network_security_config"');
    expect(once.match(/android:networkSecurityConfig=/g)).toHaveLength(1);
    expect(once).not.toContain('android.permission.SYSTEM_ALERT_WINDOW');
    expect(once).toContain('android.permission.INTERNET');
  });

  it('patches proguard-rules.pro idempotently', () => {
    const once = plugin.patchProguardRules(SAMPLE_PROGUARD);
    const twice = plugin.patchProguardRules(once);

    expect(twice).toBe(once);
    expect(once).toContain('-keep class dev.matinzd.healthconnect.** { *; }');
    expect(once.match(/\[now-release-proguard-start\]/g)).toHaveLength(1);
  });

  it('adds and removes AGP 9 compatible google-services 4.6.0 classpath & plugin idempotently', () => {
    const projEnabledOnce = plugin.patchProjectBuildGradle(SAMPLE_PROJECT_GRADLE, true);
    const projEnabledTwice = plugin.patchProjectBuildGradle(projEnabledOnce, true);
    expect(projEnabledTwice).toBe(projEnabledOnce);
    expect(projEnabledOnce).toContain("classpath('com.google.gms:google-services:4.6.0')");
    expect(projEnabledOnce.match(/\[now-google-services-classpath-start\]/g)).toHaveLength(1);

    const projDisabled = plugin.patchProjectBuildGradle(projEnabledOnce, false);
    expect(projDisabled).not.toContain('com.google.gms:google-services');
    expect(projDisabled).toBe(SAMPLE_PROJECT_GRADLE);

    const appEnabledOnce = plugin.patchAppBuildGradle(SAMPLE_GRADLE, { enableGoogleServices: true });
    const appEnabledTwice = plugin.patchAppBuildGradle(appEnabledOnce, { enableGoogleServices: true });
    expect(appEnabledTwice).toBe(appEnabledOnce);
    expect(appEnabledOnce).toContain("apply plugin: 'com.google.gms.google-services'");
    expect(appEnabledOnce.match(/\[now-google-services-apply-start\]/g)).toHaveLength(1);

    const appDisabled = plugin.patchAppBuildGradle(appEnabledOnce, { enableGoogleServices: false });
    expect(appDisabled).not.toContain('com.google.gms.google-services');
    expect(appDisabled).toBe(plugin.patchAppBuildGradle(SAMPLE_GRADLE, { enableGoogleServices: false }));
  });

  it('validates google-services.json structure without leaking secrets', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'now-gs-val-'));
    try {
      const validPath = path.join(tmpDir, 'valid.json');
      fs.writeFileSync(validPath, makeValidGoogleServices('id.now.app'), 'utf8');
      expect(plugin.validateGoogleServicesFile(validPath)).toEqual({ valid: true });

      const wrongPkgPath = path.join(tmpDir, 'wrong-pkg.json');
      fs.writeFileSync(wrongPkgPath, makeValidGoogleServices('com.example.other'), 'utf8');
      expect(() => plugin.validateGoogleServicesFile(wrongPkgPath)).toThrow(/id\.now\.app/);

      const brokenPath = path.join(tmpDir, 'broken.json');
      fs.writeFileSync(brokenPath, '{not-json', 'utf8');
      expect(() => plugin.validateGoogleServicesFile(brokenPath)).toThrow(/failed to read or parse JSON/i);

      const serviceAccountPath = path.join(tmpDir, 'sa.json');
      fs.writeFileSync(
        serviceAccountPath,
        JSON.stringify({
          type: 'service_account',
          project_id: 'now-test',
          private_key: '-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----',
        }),
        'utf8',
      );
      expect(() => plugin.validateGoogleServicesFile(serviceAccountPath)).toThrow(/service account private key/i);

      const missingProjPath = path.join(tmpDir, 'no-proj.json');
      fs.writeFileSync(missingProjPath, JSON.stringify({ project_info: {}, client: [] }), 'utf8');
      expect(() => plugin.validateGoogleServicesFile(missingProjPath)).toThrow(/project_id/i);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('syncAndroidReleaseFiles works cleanly both without and with google-services.json', () => {
    const root = makeTempProject();
    try {
      // 1. Clean checkout without google-services.json
      const resWithout = plugin.syncAndroidReleaseFiles(root);
      expect(resWithout).toEqual({ firebaseEnabled: false });
      expect(fs.existsSync(path.join(root, 'android', 'app', 'google-services.json'))).toBe(false);
      expect(fs.readFileSync(path.join(root, 'android', 'build.gradle'), 'utf8')).not.toContain(
        'com.google.gms:google-services',
      );
      expect(fs.readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8')).not.toContain(
        'com.google.gms.google-services',
      );

      // 2. With valid root google-services.json
      fs.writeFileSync(path.join(root, 'google-services.json'), makeValidGoogleServices(), 'utf8');
      const resWith = plugin.syncAndroidReleaseFiles(root);
      expect(resWith).toEqual({ firebaseEnabled: true });
      expect(fs.existsSync(path.join(root, 'android', 'app', 'google-services.json'))).toBe(true);
      const projAfter = fs.readFileSync(path.join(root, 'android', 'build.gradle'), 'utf8');
      const appAfter = fs.readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8');
      expect(projAfter).toContain("classpath('com.google.gms:google-services:4.6.0')");
      expect(appAfter).toContain("apply plugin: 'com.google.gms.google-services'");

      // 3. Removing root google-services.json cleans stale android/app copy and Gradle blocks
      fs.unlinkSync(path.join(root, 'google-services.json'));
      const resCleaned = plugin.syncAndroidReleaseFiles(root);
      expect(resCleaned).toEqual({ firebaseEnabled: false });
      expect(fs.existsSync(path.join(root, 'android', 'app', 'google-services.json'))).toBe(false);
      expect(fs.readFileSync(path.join(root, 'android', 'build.gradle'), 'utf8')).not.toContain(
        'com.google.gms:google-services',
      );
      expect(fs.readFileSync(path.join(root, 'android', 'app', 'build.gradle'), 'utf8')).not.toContain(
        'com.google.gms.google-services',
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('syncs versionCode and versionName from app.json and guards Ninja workaround to Windows', () => {
    const root = makeTempProject();
    try {
      const appGradlePath = path.join(root, 'android', 'app', 'build.gradle');
      const withDefaultConfig = `${SAMPLE_GRADLE.replace(
        "namespace 'id.now.app'",
        "namespace 'id.now.app'\n    defaultConfig {\n        versionCode 1\n        versionName \"1.0.0\"\n    }",
      )}`;
      fs.writeFileSync(appGradlePath, withDefaultConfig, 'utf8');
      fs.writeFileSync(
        path.join(root, 'app.json'),
        JSON.stringify({ expo: { version: '1.2.3', android: { versionCode: 7 } } }),
        'utf8',
      );

      plugin.syncAndroidReleaseFiles(root);
      const updated = fs.readFileSync(appGradlePath, 'utf8');
      expect(updated).toContain('versionCode 7');
      expect(updated).toContain('versionName "1.2.3"');
      expect(updated).toContain("System.properties['os.name']");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
