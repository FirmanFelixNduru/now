// Verifies idempotency and release signing guards in scripts/with-android-release.cjs.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require('../../scripts/with-android-release.cjs');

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

describe('with-android-release plugin helpers', () => {
  it('patches app/build.gradle idempotently without debug signing fallback in release', () => {
    const once = plugin.patchAppBuildGradle(SAMPLE_GRADLE);
    const twice = plugin.patchAppBuildGradle(once);

    expect(twice).toBe(once);
    expect(once).toContain('signingConfig signingConfigs.release');
    expect(once).not.toMatch(/buildTypes[\s\S]*release\s*\{[\s\S]*signingConfig\s+signingConfigs\.debug/);
    expect(once).toContain('nowReleaseStrict');
    expect(once).toContain('buildStagingDirectory file("../.c")');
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
});
