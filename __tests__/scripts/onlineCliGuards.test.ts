// Verifies CLI security guards, exclusive --env-file loading, remote TLS checks,
// and zero secret leakage across build-android-apk, push-dispatch, and verify-realtime-private.
/* eslint-disable @typescript-eslint/no-require-imports */
const { spawnSync } = require('node:child_process') as {
  spawnSync(
    cmd: string,
    args: string[],
    opts: { cwd?: string; env?: Record<string, string | undefined>; encoding: 'utf8'; shell: boolean },
  ): { status: number | null; stdout: string; stderr: string };
};
const fs = require('node:fs') as {
  mkdirSync(p: string, opts?: { recursive?: boolean }): void;
  mkdtempSync(prefix: string): string;
  rmSync(p: string, opts?: { recursive?: boolean; force?: boolean }): void;
  writeFileSync(p: string, data: string, enc: string): void;
};
const os = require('node:os') as { tmpdir(): string };
const path = require('node:path') as {
  join(...parts: string[]): string;
  resolve(...parts: string[]): string;
};
/* eslint-enable @typescript-eslint/no-require-imports */

const REPO_ROOT = process.cwd();
const BUILD_SCRIPT = path.join(REPO_ROOT, 'scripts', 'build-android-apk.mjs');
const PUSH_SCRIPT = path.join(REPO_ROOT, 'scripts', 'push-dispatch.mjs');
const REALTIME_SCRIPT = path.join(REPO_ROOT, 'scripts', 'verify-realtime-private.mjs');

function base64UrlEncode(text: string): string {
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function makeJwt(role: string): string {
  const header = base64UrlEncode(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64UrlEncode(JSON.stringify({ role, iss: 'supabase' }));
  return `${header}.${payload}.fakesignature`;
}

function runNodeScript(
  scriptPath: string,
  args: string[],
  options: { cwd?: string; env?: Record<string, string | undefined>; preload?: string } = {},
) {
  const mergedEnv: Record<string, string | undefined> = { ...process.env };
  delete mergedEnv.EXPO_PUBLIC_SUPABASE_URL;
  delete mergedEnv.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  delete mergedEnv.SUPABASE_SECRET_KEY;
  delete mergedEnv.SUPABASE_SERVICE_ROLE_KEY;
  delete mergedEnv.SUPABASE_DB_URL;
  delete mergedEnv.PGSSLMODE;
  delete mergedEnv.FCM_SERVICE_ACCOUNT_PATH;
  delete mergedEnv.CI;
  delete mergedEnv.GITHUB_ACTIONS;

  if (options.env) {
    for (const [k, v] of Object.entries(options.env)) {
      if (v === undefined) delete mergedEnv[k];
      else mergedEnv[k] = v;
    }
  }

  const nodeArgs = options.preload ? ['--require', options.preload] : [];
  return spawnSync(process.execPath, [...nodeArgs, scriptPath, ...args], {
    cwd: options.cwd ?? REPO_ROOT,
    env: mergedEnv,
    encoding: 'utf8',
    shell: false,
  });
}

describe('Online & Firebase CLI security guards', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'now-cli-guards-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  describe('scripts/build-android-apk.mjs', () => {
    function makeMinimalAndroidProject(root: string) {
      fs.mkdirSync(path.join(root, 'android', 'app'), { recursive: true });
      fs.writeFileSync(path.join(root, 'android', 'gradlew'), '#!/bin/sh\n', 'utf8');
      fs.writeFileSync(path.join(root, 'android', 'gradlew.bat'), '@echo off\r\n', 'utf8');
    }

    it('uses exclusive --env-file and separates online vs local APK output filenames', () => {
      const proj = path.join(tmpDir, 'proj-online');
      makeMinimalAndroidProject(proj);

      const onlineEnv = path.join(tmpDir, 'online.env');
      const fakeKey = 'sb_publishable_fake_public_key_for_test_only';
      fs.writeFileSync(
        onlineEnv,
        `EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${fakeKey}\n`,
        'utf8',
      );

      const res = runNodeScript(
        BUILD_SCRIPT,
        [`--env-file=${onlineEnv}`, '--abi=arm64-v8a', '--dry-run'],
        {
          cwd: proj,
          env: {
            // Inherited local URL must be overridden by explicit --env-file.
            EXPO_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:54321',
          },
        },
      );
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('target=online');
      expect(res.stdout).toContain('output=dist/apk/now-online-arm64-v8a.apk');
      expect(res.stdout).toContain('firebase=false');
      expect(res.stdout).not.toContain(fakeKey);

      const skipVerify = runNodeScript(BUILD_SCRIPT, [`--env-file=${onlineEnv}`, '--skip-verify', '--dry-run'], {
        cwd: proj,
      });
      expect(skipVerify.status).toBe(1);
      expect(skipVerify.stderr).toMatch(/only supported for local APK/);
    });

    it('fails closed in CI without signing config and accepts external NOW_RELEASE_* keystore', () => {
      const proj = path.join(tmpDir, 'proj-ci');
      makeMinimalAndroidProject(proj);

      const onlineEnv = path.join(tmpDir, 'ci-online.env');
      fs.writeFileSync(
        onlineEnv,
        'EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test\n',
        'utf8',
      );

      const missingCi = runNodeScript(BUILD_SCRIPT, [`--env-file=${onlineEnv}`], {
        cwd: proj,
        env: { CI: 'true' },
      });
      expect(missingCi.status).toBe(1);
      expect(missingCi.stderr).toMatch(/required in CI/i);

      const extKeystore = path.join(tmpDir, 'ci-release.keystore');
      fs.writeFileSync(extKeystore, 'fake-keystore-bytes', 'utf8');
      const withCiEnv = runNodeScript(BUILD_SCRIPT, [`--env-file=${onlineEnv}`, '--dry-run'], {
        cwd: proj,
        env: {
          CI: 'true',
          NOW_RELEASE_STORE_FILE: extKeystore,
          NOW_RELEASE_STORE_PASSWORD: 'test-store-password',
          NOW_RELEASE_KEY_ALIAS: 'now-release',
          NOW_RELEASE_KEY_PASSWORD: 'test-key-password',
        },
      });
      expect(withCiEnv.status).toBe(0);
      expect(withCiEnv.stdout).toContain('keystore=env');
    });

    it('keeps local APK output filename now-release-<abi>.apk for loopback targets', () => {
      const proj = path.join(tmpDir, 'proj-local');
      makeMinimalAndroidProject(proj);

      const localEnv = path.join(tmpDir, 'local.env');
      fs.writeFileSync(
        localEnv,
        'EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_local_test\n',
        'utf8',
      );

      const res = runNodeScript(
        BUILD_SCRIPT,
        [`--env-file=${localEnv}`, '--abi=x86_64', '--dry-run'],
        { cwd: proj },
      );
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('target=local');
      expect(res.stdout).toContain('output=dist/apk/now-release-x86_64.apk');
    });

    it('rejects --require-firebase when ./google-services.json is absent', () => {
      const proj = path.join(tmpDir, 'proj-no-fb');
      makeMinimalAndroidProject(proj);

      const onlineEnv = path.join(tmpDir, 'online.env');
      fs.writeFileSync(
        onlineEnv,
        'EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test\n',
        'utf8',
      );

      const res = runNodeScript(
        BUILD_SCRIPT,
        [`--env-file=${onlineEnv}`, '--require-firebase', '--dry-run'],
        { cwd: proj },
      );
      expect(res.status).toBe(1);
      expect(res.stderr).toMatch(/--require-firebase/i);
    });

    it('rejects non-local http:// URLs, sb_secret keys, service_role JWTs, and tracked env files', () => {
      const httpEnv = path.join(tmpDir, 'http.env');
      fs.writeFileSync(
        httpEnv,
        'EXPO_PUBLIC_SUPABASE_URL=http://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test\n',
        'utf8',
      );
      const httpRes = runNodeScript(BUILD_SCRIPT, [`--env-file=${httpEnv}`, '--dry-run']);
      expect(httpRes.status).toBe(1);
      expect(httpRes.stderr).toMatch(/https:\/\//i);

      const secretEnv = path.join(tmpDir, 'secret.env');
      fs.writeFileSync(
        secretEnv,
        'EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_secret_DO_NOT_BUNDLE\n',
        'utf8',
      );
      const secretRes = runNodeScript(BUILD_SCRIPT, [`--env-file=${secretEnv}`, '--dry-run']);
      expect(secretRes.status).toBe(1);
      expect(secretRes.stderr).toMatch(/service_role|sb_secret/i);
      expect(secretRes.stderr).not.toContain('DO_NOT_BUNDLE');

      const jwtEnv = path.join(tmpDir, 'jwt.env');
      const privJwt = makeJwt('service_role');
      fs.writeFileSync(
        jwtEnv,
        `EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${privJwt}\n`,
        'utf8',
      );
      const jwtRes = runNodeScript(BUILD_SCRIPT, [`--env-file=${jwtEnv}`, '--dry-run']);
      expect(jwtRes.status).toBe(1);
      expect(jwtRes.stderr).toMatch(/privileged JWT/i);
      expect(jwtRes.stderr).not.toContain(privJwt);

      const trackedRes = runNodeScript(BUILD_SCRIPT, ['--env-file=package.json', '--dry-run']);
      expect(trackedRes.status).toBe(1);
      expect(trackedRes.stderr).toMatch(/NOT ignored by git/i);

      const serverSecretInApkEnv = path.join(tmpDir, 'server-secret.env');
      fs.writeFileSync(
        serverSecretInApkEnv,
        'EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test\nSUPABASE_SECRET_KEY=sb_secret_NEVER_IN_APK_ENV\n',
        'utf8',
      );
      const serverSecretRes = runNodeScript(BUILD_SCRIPT, [`--env-file=${serverSecretInApkEnv}`, '--dry-run']);
      expect(serverSecretRes.status).toBe(1);
      expect(serverSecretRes.stderr).toMatch(/server secret \(SUPABASE_SECRET_KEY\)/i);
      expect(serverSecretRes.stderr).not.toContain('NEVER_IN_APK_ENV');

      const extraPublicSecretEnv = path.join(tmpDir, 'extra-pub.env');
      fs.writeFileSync(
        extraPublicSecretEnv,
        'EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test\nEXPO_PUBLIC_LEAK=sb_secret_EXTRA_LEAK\n',
        'utf8',
      );
      const extraPubRes = runNodeScript(BUILD_SCRIPT, [`--env-file=${extraPublicSecretEnv}`, '--dry-run']);
      expect(extraPubRes.status).toBe(1);
      expect(extraPubRes.stderr).toMatch(/EXPO_PUBLIC_LEAK/);
      expect(extraPubRes.stderr).not.toContain('EXTRA_LEAK');
    });

    it('accepts --require-firebase with valid gitignored google-services.json and rejects invalid package_name', () => {
      const proj = path.join(tmpDir, 'proj-with-fb');
      makeMinimalAndroidProject(proj);
      spawnSync('git', ['init', '-q'], { cwd: proj, encoding: 'utf8', shell: false });
      fs.writeFileSync(path.join(proj, '.gitignore'), 'google-services.json\n', 'utf8');

      const onlineEnv = path.join(tmpDir, 'online-fb.env');
      fs.writeFileSync(
        onlineEnv,
        'EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test\n',
        'utf8',
      );

      fs.writeFileSync(
        path.join(proj, 'google-services.json'),
        JSON.stringify({
          project_info: { project_id: 'now-test', project_number: '123456' },
          client: [
            {
              client_info: {
                mobilesdk_app_id: '1:123456:android:abc',
                android_client_info: { package_name: 'id.now.app' },
              },
              api_key: [{ current_key: 'FAKE_KEY_NOT_PRINTED' }],
            },
          ],
        }),
        'utf8',
      );
      const okRes = runNodeScript(
        BUILD_SCRIPT,
        [`--env-file=${onlineEnv}`, '--require-firebase', '--dry-run'],
        { cwd: proj },
      );
      expect(okRes.status).toBe(0);
      expect(okRes.stdout).toContain('firebase=true');
      expect(okRes.stdout).not.toContain('FAKE_KEY_NOT_PRINTED');

      fs.writeFileSync(
        path.join(proj, 'google-services.json'),
        JSON.stringify({
          project_info: { project_id: 'now-test', project_number: '123456' },
          client: [
            {
              client_info: {
                mobilesdk_app_id: '1:123456:android:abc',
                android_client_info: { package_name: 'com.wrong.pkg' },
              },
              api_key: [{ current_key: 'FAKE_KEY_NOT_PRINTED' }],
            },
          ],
        }),
        'utf8',
      );
      const badPkgRes = runNodeScript(
        BUILD_SCRIPT,
        [`--env-file=${onlineEnv}`, '--require-firebase', '--dry-run'],
        { cwd: proj },
      );
      expect(badPkgRes.status).toBe(1);
      expect(badPkgRes.stderr).toMatch(/id\.now\.app/);
      expect(badPkgRes.stderr).not.toContain('FAKE_KEY_NOT_PRINTED');
    });

    it('matches real aapt2 dump resources format (space-delimited and colon-delimited string entries)', () => {
      const aapt2SpaceSample = [
        'Package name=id.now.app id=7f',
        '  resource 0x7f13001d string/app_name',
        '  resource 0x7f13002a string/google_app_id',
        '  resource 0x7f13002b string/gcm_defaultSenderId',
      ].join('\n');
      const aapt2ColonSample = 'resource 0x7f13002a id.now.app:string/google_app_id\nresource 0x7f13002b id.now.app:string/gcm_defaultSenderId';
      const probe = `
        import { pathToFileURL } from 'node:url';
        const { hasEmbeddedFirebaseResources } = await import(pathToFileURL(process.argv[2]));
        console.log(JSON.stringify(process.argv.slice(3).map(hasEmbeddedFirebaseResources)));
      `;
      const result = spawnSync(process.execPath, [
        '--input-type=module', '--eval', probe, 'resource-parser-probe', BUILD_SCRIPT,
        aapt2SpaceSample, aapt2ColonSample, 'resource 0x7f13001d string/app_name',
      ], { encoding: 'utf8', shell: false });
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual([
        { hasGoogleAppId: true, hasSenderId: true },
        { hasGoogleAppId: true, hasSenderId: true },
        { hasGoogleAppId: false, hasSenderId: false },
      ]);
    });
  });

  describe('scripts/push-dispatch.mjs', () => {
    it('blocks non-local URL without --allow-remote and non-https remote URL with --allow-remote', () => {
      const onlineEnv = path.join(tmpDir, 'online.env');
      fs.writeFileSync(onlineEnv, 'EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\n', 'utf8');

      const noFlag = runNodeScript(PUSH_SCRIPT, [`--env-file=${onlineEnv}`, '--dry-run']);
      expect(noFlag.status).toBe(1);
      expect(noFlag.stderr).toMatch(/--allow-remote/);

      const httpEnv = path.join(tmpDir, 'http.env');
      fs.writeFileSync(httpEnv, 'EXPO_PUBLIC_SUPABASE_URL=http://example.supabase.co\n', 'utf8');
      const httpRemote = runNodeScript(PUSH_SCRIPT, [`--env-file=${httpEnv}`, '--allow-remote', '--dry-run']);
      expect(httpRemote.status).toBe(1);
      expect(httpRemote.stderr).toMatch(/https:\/\//i);

      const localEnv = path.join(tmpDir, 'local-push.env');
      fs.writeFileSync(localEnv, 'EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\n', 'utf8');
      const remoteOnLocal = runNodeScript(PUSH_SCRIPT, [`--env-file=${localEnv}`, '--allow-remote', '--dry-run']);
      expect(remoteOnLocal.status).toBe(1);
      expect(remoteOnLocal.stderr).toMatch(/local loopback/i);

      const trackedSa = runNodeScript(PUSH_SCRIPT, [`--env-file=${localEnv}`, '--dry-run'], {
        env: { FCM_SERVICE_ACCOUNT_PATH: 'package.json' },
      });
      expect(trackedSa.status).toBe(1);
      expect(trackedSa.stderr).toMatch(/NOT ignored by git/i);
    });

    it('requires TLS SUPABASE_DB_URL for --allow-remote and never leaks DB passwords', () => {
      const onlineEnv = path.join(tmpDir, 'online.env');
      fs.writeFileSync(onlineEnv, 'EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\n', 'utf8');

      const missingDb = runNodeScript(PUSH_SCRIPT, [`--env-file=${onlineEnv}`, '--allow-remote', '--dry-run']);
      expect(missingDb.status).toBe(1);
      expect(missingDb.stderr).toMatch(/SUPABASE_DB_URL is required/i);

      const secretPass = 'SuperSecretDbPass9911';
      for (const badMode of ['disable', 'allow', 'prefer']) {
        const res = runNodeScript(PUSH_SCRIPT, [`--env-file=${onlineEnv}`, '--allow-remote', '--dry-run'], {
          env: {
            SUPABASE_DB_URL: `postgresql://postgres.ref:${secretPass}@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres?sslmode=${badMode}`,
          },
        });
        expect(res.status).toBe(1);
        expect(res.stderr).toMatch(/insecure sslmode/i);
        expect(res.stderr).not.toContain(secretPass);
        expect(res.stdout).not.toContain(secretPass);
      }

      const localDb = runNodeScript(PUSH_SCRIPT, [`--env-file=${onlineEnv}`, '--allow-remote', '--dry-run'], {
        env: {
          SUPABASE_DB_URL: `postgresql://postgres:${secretPass}@127.0.0.1:54322/postgres?sslmode=require`,
        },
      });
      expect(localDb.status).toBe(1);
      expect(localDb.stderr).toMatch(/non-local Postgres host/i);
      expect(localDb.stderr).not.toContain(secretPass);

      const wrongProject = runNodeScript(PUSH_SCRIPT, [`--env-file=${onlineEnv}`, '--allow-remote', '--dry-run'], {
        env: {
          SUPABASE_DB_URL: `postgresql://postgres.other:${secretPass}@aws-0-ap-southeast-1.pooler.supabase.com:5432/postgres`,
        },
      });
      expect(wrongProject.status).toBe(1);
      expect(wrongProject.stderr).toMatch(/matching Supabase project Session Pooler/);
      expect(wrongProject.stderr).not.toContain(secretPass);
    });

    it.each(['native', 'docker'])('uses TLS and passes DB credentials by environment only via %s', (executor) => {
      const onlineEnv = path.join(tmpDir, 'online.env');
      fs.writeFileSync(onlineEnv, 'EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\n', 'utf8');
      const preload = path.join(tmpDir, 'mock-process.cjs');
      fs.writeFileSync(preload, `
        const assert = require('node:assert/strict');
        const childProcess = require('node:child_process');
        const native = ${JSON.stringify(executor)} === 'native';
        childProcess.spawnSync = (command, args, options) => {
          if (command === 'psql' && args[0] === '--version') return { status: native ? 0 : 1 };
          if (command === 'docker' && args[0] === 'images') {
            return { status: 0, stdout: 'public.ecr.aws/supabase/postgres:17.test' };
          }
          assert.equal(command, native ? 'psql' : 'docker');
          assert.equal(args.includes('--pull=never'), !native);
          assert.equal(args.includes('PGPASSWORD'), !native);
          assert.ok(!args.some((arg) => arg.includes('syntheticPassword')));
          assert.equal(options.env.PGPASSWORD, 'syntheticPassword');
          assert.equal(options.env.PGSSLMODE, 'require');
          assert.equal(options.env.PGUSER, 'postgres.example');
          assert.equal(options.env.PGHOSTADDR, undefined);
          assert.equal(options.env.PGSERVICE, undefined);
          assert.equal(options.env.SUPABASE_DB_URL, undefined);
          return { status: 0, stdout: '[{"pending_count":1}]' };
        };
        require('node:module').syncBuiltinESMExports();
      `, 'utf8');

      const result = runNodeScript(PUSH_SCRIPT, [`--env-file=${onlineEnv}`, '--allow-remote', '--dry-run'], {
        preload,
        env: {
          SUPABASE_DB_URL: 'postgresql://postgres.example:syntheticPassword@aws-0-test.pooler.supabase.com:5432/postgres',
          PGHOSTADDR: '127.0.0.1',
          PGSERVICE: 'unrelated',
        },
      });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('remote=true): pending=1');
      expect(result.stdout + result.stderr).not.toContain('syntheticPassword');
    });
  });

  describe('scripts/verify-realtime-private.mjs', () => {
    it('enforces --env-file, --allow-remote, https://, publishable key guard, and secret key requirement', () => {
      const onlineEnv = path.join(tmpDir, 'online.env');
      fs.writeFileSync(
        onlineEnv,
        'EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test\n',
        'utf8',
      );

      const noFlag = runNodeScript(REALTIME_SCRIPT, [`--env-file=${onlineEnv}`]);
      expect(noFlag.status).toBe(1);
      expect(noFlag.stderr).toMatch(/--allow-remote/);

      const noSecret = runNodeScript(REALTIME_SCRIPT, [`--env-file=${onlineEnv}`, '--allow-remote']);
      expect(noSecret.status).toBe(1);
      expect(noSecret.stderr).toMatch(/SUPABASE_SECRET_KEY|SUPABASE_SERVICE_ROLE_KEY/);

      const localEnv = path.join(tmpDir, 'rt-local.env');
      fs.writeFileSync(
        localEnv,
        'EXPO_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test\n',
        'utf8',
      );
      const loopback = runNodeScript(REALTIME_SCRIPT, [`--env-file=${localEnv}`, '--allow-remote']);
      expect(loopback.status).toBe(1);
      expect(loopback.stderr).toMatch(/local loopback/i);

      const badKeyEnv = path.join(tmpDir, 'badkey.env');
      fs.writeFileSync(
        badKeyEnv,
        `EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${makeJwt('service_role')}\n`,
        'utf8',
      );
      const badKey = runNodeScript(REALTIME_SCRIPT, [`--env-file=${badKeyEnv}`, '--allow-remote']);
      expect(badKey.status).toBe(1);
      expect(badKey.stderr).toMatch(/privileged JWT/i);

      const httpRemoteEnv = path.join(tmpDir, 'rt-http.env');
      fs.writeFileSync(
        httpRemoteEnv,
        'EXPO_PUBLIC_SUPABASE_URL=http://example.supabase.co\nEXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_test\n',
        'utf8',
      );
      const httpRemote = runNodeScript(REALTIME_SCRIPT, [`--env-file=${httpRemoteEnv}`, '--allow-remote']);
      expect(httpRemote.status).toBe(1);
      expect(httpRemote.stderr).toMatch(/https:\/\//i);

      const trackedRt = runNodeScript(REALTIME_SCRIPT, ['--env-file=package.json', '--allow-remote']);
      expect(trackedRt.status).toBe(1);
      expect(trackedRt.stderr).toMatch(/NOT ignored by git/i);
    });

    it('falls back fail-closed to is_username_available on 42501 permission denied for service_role', () => {
      const probe = `
        import { pathToFileURL } from 'node:url';
        const { verifyRemainingProfiles } = await import(pathToFileURL(process.argv[2]));

        const makeAdmin = (result) => ({
          from: () => ({
            select: () => ({
              in: async () => {
                if (result instanceof Error) throw result;
                return result;
              },
            }),
          }),
        });

        const makeAnon = (handler) => ({
          rpc: async (fn, params) => {
            if (fn !== 'is_username_available') throw new Error('unexpected rpc');
            return handler(params.p_username);
          },
        });

        const ids = ['u1', 'u2', 'u3'];
        const names = ['rt_rec_11111111', 'rt_act_22222222', 'rt_oth_33333333'];
        const err42501 = { data: null, error: { code: '42501', message: 'permission denied' } };

        const out = {
          directEmpty: await verifyRemainingProfiles({
            admin: makeAdmin({ data: [], error: null }),
            anonClient: makeAnon(() => { throw new Error('should not call rpc'); }),
            createdIds: ids,
            createdUsernames: names,
          }),
          directRemaining: await verifyRemainingProfiles({
            admin: makeAdmin({ data: [{ id: 'u1' }], error: null }),
            anonClient: makeAnon(() => ({ data: true, error: null })),
            createdIds: ids,
            createdUsernames: names,
          }),
          fallbackAllClean: await verifyRemainingProfiles({
            admin: makeAdmin(err42501),
            anonClient: makeAnon(() => ({ data: true, error: null })),
            createdIds: ids,
            createdUsernames: names,
          }),
          fallbackOneRemaining: await verifyRemainingProfiles({
            admin: makeAdmin(err42501),
            anonClient: makeAnon((u) => ({ data: u !== 'rt_act_22222222', error: null })),
            createdIds: ids,
            createdUsernames: names,
          }),
          fallbackRpcError: await verifyRemainingProfiles({
            admin: makeAdmin(err42501),
            anonClient: makeAnon(() => ({ data: null, error: { message: 'network' } })),
            createdIds: ids,
            createdUsernames: names,
          }),
          fallbackRpcNonBoolean: await verifyRemainingProfiles({
            admin: makeAdmin(err42501),
            anonClient: makeAnon(() => ({ data: null, error: null })),
            createdIds: ids,
            createdUsernames: names,
          }),
          fallbackRpcThrows: await verifyRemainingProfiles({
            admin: makeAdmin(err42501),
            anonClient: makeAnon(() => { throw new Error('boom'); }),
            createdIds: ids,
            createdUsernames: names,
          }),
          fallbackEmptyUsernames: await verifyRemainingProfiles({
            admin: makeAdmin(err42501),
            anonClient: makeAnon(() => ({ data: true, error: null })),
            createdIds: ids,
            createdUsernames: [],
          }),
          fallbackLengthMismatch: await verifyRemainingProfiles({
            admin: makeAdmin(err42501),
            anonClient: makeAnon(() => ({ data: true, error: null })),
            createdIds: ids,
            createdUsernames: ['rt_rec_11111111'],
          }),
          non42501ErrorNoFallback: await verifyRemainingProfiles({
            admin: makeAdmin({ data: null, error: { code: 'PGRST301', message: 'jwt error' } }),
            anonClient: makeAnon(() => ({ data: true, error: null })),
            createdIds: ids,
            createdUsernames: names,
          }),
          emptyIds: await verifyRemainingProfiles({
            admin: makeAdmin(err42501),
            anonClient: makeAnon(() => ({ data: false, error: null })),
            createdIds: [],
            createdUsernames: [],
          }),
        };
        console.log(JSON.stringify(out));
      `;

      const result = spawnSync(
        process.execPath,
        ['--input-type=module', '--eval', probe, 'verify-remaining-profiles-probe', REALTIME_SCRIPT],
        { encoding: 'utf8', shell: false },
      );
      expect(result.status).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        directEmpty: 0,
        directRemaining: 1,
        fallbackAllClean: 0,
        fallbackOneRemaining: 1,
        fallbackRpcError: -1,
        fallbackRpcNonBoolean: -1,
        fallbackRpcThrows: -1,
        fallbackEmptyUsernames: -1,
        fallbackLengthMismatch: -1,
        non42501ErrorNoFallback: -1,
        emptyIds: 0,
      });
    });
  });
});
