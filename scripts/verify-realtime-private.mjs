// Verifies F6-1 private-only Realtime enforcement against a live Supabase instance.
// Contract: docs/contracts/F8-1-apk-release.md, section 3.
// Defaults to localhost/127.0.0.1 only; pass --allow-remote (requires https:) for release checks.
// Never prints keys, JWTs, emails, passwords, or user IDs.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';

import {
  assertNotSecretKey,
  isLocalHostname,
  loadScriptEnv,
} from './env-file.mjs';

const PROJECT_ROOT = process.cwd();

const SUBSCRIBE_TIMEOUT_MS = 8_000;
const EVENT_TIMEOUT_MS = 8_000;
const QUIET_WINDOW_MS = 2_000;
const SENSITIVE_PAYLOAD_KEYS = new Set([
  'actor',
  'actor_id',
  'actorId',
  'actorUsername',
  'username',
  'display_name',
  'email',
  'text',
  'excerpt',
  'body',
  'message',
  'kind',
  'recipient_id',
  'recipientId',
  'post_id',
  'postId',
  'reply_id',
  'replyId',
  'story_reply_id',
  'storyReplyId',
  'spoof',
]);

function fail(message) {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv) {
  let allowRemote = false;
  let envFile = '.env';
  let explicitEnvFile = false;
  for (const arg of argv) {
    if (arg === '--allow-remote') {
      allowRemote = true;
    } else if (arg.startsWith('--env-file=')) {
      const value = arg.slice('--env-file='.length).trim();
      if (!value) fail('Invalid --env-file value (path is required).');
      envFile = value;
      explicitEnvFile = true;
    } else {
      fail('Unknown option. Supported: --allow-remote, --env-file=<path>');
    }
  }
  return { allowRemote, envFile, explicitEnvFile };
}

function readTargetConfig(allowRemote, envMap) {
  const url = (envMap.EXPO_PUBLIC_SUPABASE_URL || '').trim();
  const publishableKey = (envMap.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '').trim();
  if (!url || !publishableKey) {
    fail('EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY are required.');
  }
  try {
    assertNotSecretKey(publishableKey);
  } catch (err) {
    fail(err instanceof Error ? err.message : 'Invalid EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY.');
  }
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
  if (local && allowRemote) {
    fail('Refusing --allow-remote with a local loopback EXPO_PUBLIC_SUPABASE_URL; pass --env-file=.env.online.');
  }
  if (!local && !allowRemote) {
    fail(`Refusing to run against non-local URL (${parsed.hostname}) without --allow-remote.`);
  }
  if (!local && parsed.protocol !== 'https:') {
    fail('Remote Realtime verification requires an https:// URL.');
  }
  return { url, publishableKey, local, hostname: parsed.hostname };
}

function readServiceKey(local, envMap) {
  const direct = (envMap.SUPABASE_SECRET_KEY || envMap.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (direct) return direct;
  if (!local) {
    fail('SUPABASE_SECRET_KEY or SUPABASE_SERVICE_ROLE_KEY is required for --allow-remote.');
  }
  const res =
    process.platform === 'win32'
      ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npx.cmd', 'supabase', 'status', '-o', 'env'], {
          shell: false,
          encoding: 'utf8',
          env: { ...envMap, DO_NOT_TRACK: '1' },
        })
      : spawnSync('npx', ['supabase', 'status', '-o', 'env'], {
          shell: false,
          encoding: 'utf8',
          env: { ...envMap, DO_NOT_TRACK: '1' },
        });
  if (res.status !== 0 || !res.stdout) {
    fail('Could not read local Supabase status. Is local Supabase running?');
  }
  let secretKey = '';
  let serviceRoleKey = '';
  for (const line of res.stdout.split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (!match) continue;
    const raw = match[2].trim().replace(/^"(.*)"$/, '$1');
    if (match[1] === 'SECRET_KEY' && raw) secretKey = raw;
    if (match[1] === 'SERVICE_ROLE_KEY' && raw) serviceRoleKey = raw;
  }
  const key = secretKey || serviceRoleKey;
  if (!key) fail('Local service key not found in Supabase status.');
  return key;
}

function makeClient(url, key) {
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    realtime: { transport: globalThis.WebSocket },
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function subscribeOutcome(channel, timeoutMs = SUBSCRIBE_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (status, hasError) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ status, hasError });
    };
    const timer = setTimeout(() => finish('TIMEOUT', true), timeoutMs);
    channel.subscribe((status, err) => {
      if (status === 'SUBSCRIBED') finish('SUBSCRIBED', false);
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        finish(status, Boolean(err) || status !== 'SUBSCRIBED');
      }
    });
  });
}

async function expectRejected(client, topic, isPrivate) {
  const ch = client.channel(topic, { config: { private: isPrivate } });
  const outcome = await subscribeOutcome(ch);
  await client.removeChannel(ch).catch(() => null);
  return outcome.status === 'CHANNEL_ERROR' || outcome.status === 'CLOSED';
}

function isPayloadClean(message) {
  if (!message || typeof message !== 'object') return false;
  const payload = message.payload;
  if (payload === null || payload === undefined) return true;
  if (typeof payload !== 'object' || Array.isArray(payload)) return false;
  const keys = Object.keys(payload);
  for (const key of keys) {
    if (SENSITIVE_PAYLOAD_KEYS.has(key)) return false;
  }
  // Migration inserts '{}'::jsonb; allow only empty payload (no extra data keys).
  return keys.length === 0;
}

async function createAndSignIn(
  admin,
  url,
  publishableKey,
  tag,
  createdIds,
  createdUsernames,
  clientsToClose,
) {
  const suffix = randomBytes(6).toString('hex');
  const email = `rt_${tag}_${suffix}@verify.invalid`;
  const password = `Rt!${randomBytes(16).toString('hex')}9a`;
  const username = `rt_${tag}_${suffix.slice(0, 8)}`;

  const created = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { username, display_name: `Verify ${tag}` },
  });
  if (created.error || !created.data?.user?.id) {
    throw new Error(`Could not create temporary ${tag} account.`);
  }
  const userId = created.data.user.id;
  // Track immediately so finally always deletes the user even if sign-in/setAuth fails.
  createdIds.push(userId);
  createdUsernames.push(username);
  const client = makeClient(url, publishableKey);
  clientsToClose.push(client);
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error || !signedIn.data?.session?.access_token) {
    throw new Error(`Could not sign in temporary ${tag} account.`);
  }
  await client.realtime.setAuth(signedIn.data.session.access_token);
  return { userId, client, accessToken: signedIn.data.session.access_token };
}

export async function verifyRemainingProfiles({ admin, anonClient, createdIds, createdUsernames }) {
  if (!Array.isArray(createdIds) || createdIds.length === 0) return 0;

  let profRes;
  try {
    profRes = await admin.from('profiles').select('id').in('id', createdIds);
  } catch {
    return -1;
  }

  if (profRes && !profRes.error && Array.isArray(profRes.data)) {
    return profRes.data.length;
  }

  // Supabase Cloud projects may omit SELECT on public.profiles for service_role (42501).
  // Fall back fail-closed to public.is_username_available (SECURITY DEFINER, granted to anon),
  // verifying directly that every created fixture username is absent from public.profiles.
  if (profRes?.error?.code !== '42501') {
    return -1;
  }

  if (
    !anonClient ||
    !Array.isArray(createdUsernames) ||
    createdUsernames.length === 0 ||
    createdUsernames.length !== createdIds.length
  ) {
    return -1;
  }

  let remaining = 0;
  for (const username of createdUsernames) {
    if (typeof username !== 'string' || !username.trim()) {
      return -1;
    }
    let rpcRes;
    try {
      rpcRes = await anonClient.rpc('is_username_available', { p_username: username });
    } catch {
      return -1;
    }
    if (!rpcRes || rpcRes.error || typeof rpcRes.data !== 'boolean') {
      return -1;
    }
    if (rpcRes.data !== true) {
      remaining += 1;
    }
  }
  return remaining;
}

async function main() {
  if (typeof globalThis.WebSocket !== 'function') {
    fail('Node WebSocket support (Node 22+) is required.');
  }
  const { allowRemote, envFile, explicitEnvFile } = parseArgs(process.argv.slice(2));
  let loaded;
  try {
    loaded = loadScriptEnv(PROJECT_ROOT, envFile, explicitEnvFile);
  } catch (err) {
    fail(err instanceof Error ? err.message : 'Failed to load env file.');
  }
  const envMap = loaded.env;
  const { url, publishableKey, local, hostname } = readTargetConfig(allowRemote, envMap);
  const serviceKey = readServiceKey(local, envMap);

  const admin = makeClient(url, serviceKey);
  const anonClient = makeClient(url, publishableKey);
  const createdIds = [];
  const createdUsernames = [];
  const clientsToClose = [anonClient];

  let publicRejected = false;
  let otherPrivateRejected = false;
  let anonRejected = false;
  let clientBroadcastBlocked = false;
  let recipientReceived = false;
  let payloadClean = false;
  let nonRecipientSilent = false;
  let cleanupPassed = false;
  let runError = null;

  try {
    const rec = await createAndSignIn(
      admin,
      url,
      publishableKey,
      'rec',
      createdIds,
      createdUsernames,
      clientsToClose,
    );
    const actor = await createAndSignIn(
      admin,
      url,
      publishableKey,
      'act',
      createdIds,
      createdUsernames,
      clientsToClose,
    );
    const other = await createAndSignIn(
      admin,
      url,
      publishableKey,
      'oth',
      createdIds,
      createdUsernames,
      clientsToClose,
    );

    const recTopic = `notifications:${rec.userId}`;
    const otherTopic = `notifications:${other.userId}`;
    const publicTopic = `public-probe-${randomBytes(4).toString('hex')}`;

    // (a) Public channels must be rejected (both arbitrary public topic and notifications topic).
    const pubArbitraryRejected = await expectRejected(rec.client, publicTopic, false);
    const pubNotifRejected = await expectRejected(rec.client, recTopic, false);
    publicRejected = pubArbitraryRejected && pubNotifRejected;

    // (b) Another authenticated account and anon must be rejected on recipient's private channel.
    const otherOnRecRejected = await expectRejected(other.client, recTopic, true);
    const actorOnRecRejected = await expectRejected(actor.client, recTopic, true);
    otherPrivateRejected = otherOnRecRejected && actorOnRecRejected;

    const anonPrivateRejected = await expectRejected(anonClient, recTopic, true);
    const anonPublicRejected = await expectRejected(anonClient, recTopic, false);
    anonRejected = anonPrivateRejected && anonPublicRejected;

    // Subscribe legitimate private channels for rec and other.
    const recEvents = [];
    const otherEvents = [];

    const recChannel = rec.client.channel(recTopic, {
      config: { private: true, broadcast: { self: true, ack: true } },
    });
    recChannel.on('broadcast', { event: 'invalidate' }, (msg) => {
      recEvents.push(msg);
    });
    const recJoin = await subscribeOutcome(recChannel);
    if (recJoin.status !== 'SUBSCRIBED') {
      throw new Error(`Recipient failed to subscribe to own private channel (${recJoin.status}).`);
    }

    const otherChannel = other.client.channel(otherTopic, {
      config: { private: true },
    });
    otherChannel.on('broadcast', { event: 'invalidate' }, (msg) => {
      otherEvents.push(msg);
    });
    const otherJoin = await subscribeOutcome(otherChannel);
    if (otherJoin.status !== 'SUBSCRIBED') {
      throw new Error(`Other user failed to subscribe to own private channel (${otherJoin.status}).`);
    }

    // (c) Clients must not be able to spoof broadcast signals onto notifications:<uid>.
    const spoofSelf = await recChannel
      .send({ type: 'broadcast', event: 'invalidate', payload: { spoof: true } })
      .catch(() => 'error');

    const httpSpoofRes = await fetch(`${url.replace(/\/$/, '')}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: publishableKey,
        Authorization: `Bearer ${actor.accessToken}`,
      },
      body: JSON.stringify({
        messages: [{ topic: recTopic, event: 'invalidate', payload: { spoof: true }, private: true }],
      }),
    }).catch(() => null);
    const httpSpoofStatus = httpSpoofRes ? httpSpoofRes.status : 0;

    await wait(QUIET_WINDOW_MS);
    const spoofEventsReceived = recEvents.length;
    // Realtime HTTP broadcast API may return 202 before rejecting silently or 401/403;
    // the hard security guarantee is that NO spoofed broadcast is delivered to the recipient
    // and WebSocket send on the private channel is not accepted as 'ok'.
    clientBroadcastBlocked = spoofSelf !== 'ok' && spoofEventsReceived === 0;
    if (!clientBroadcastBlocked) {
      runError = `Client broadcast check failed (ws_send=${String(spoofSelf)}, http_status=${httpSpoofStatus}, spoof_received=${spoofEventsReceived}).`;
    }

    // (d) Trigger a real server notification (actor follows rec) and verify ONLY rec receives a clean signal.
    const beforeTriggerCount = recEvents.length;
    const followRes = await actor.client.from('follows').insert({ followee_id: rec.userId });
    if (followRes.error) {
      throw new Error(`Actor follow interaction failed (${followRes.error.code || 'unknown'}).`);
    }

    const deadline = Date.now() + EVENT_TIMEOUT_MS;
    while (Date.now() < deadline && recEvents.length <= beforeTriggerCount) {
      await wait(100);
    }

    if (recEvents.length > beforeTriggerCount) {
      recipientReceived = true;
      const received = recEvents.slice(beforeTriggerCount);
      payloadClean = received.every((msg) => isPayloadClean(msg));
    }

    // Keep observing other's channel to confirm non-recipient never receives the signal.
    await wait(QUIET_WINDOW_MS);
    nonRecipientSilent = otherEvents.length === 0;
  } catch (err) {
    runError = err instanceof Error ? err.message : 'Unexpected verification failure.';
  } finally {
    for (const client of clientsToClose) {
      await client.removeAllChannels().catch(() => null);
      try {
        await client.realtime.disconnect();
      } catch {
        // Ignore disconnect errors during teardown.
      }
    }

    let deleteOk = true;
    for (const uid of createdIds) {
      const del = await admin.auth.admin.deleteUser(uid).catch(() => ({ error: true }));
      if (del.error) deleteOk = false;
    }

    let remainingUsers = 0;
    let remainingProfiles = 0;
    if (createdIds.length > 0) {
      for (const uid of createdIds) {
        const check = await admin.auth.admin.getUserById(uid).catch(() => null);
        if (check?.error?.status !== 404 || check.data?.user) remainingUsers += 1;
      }
      remainingProfiles = await verifyRemainingProfiles({
        admin,
        anonClient,
        createdIds,
        createdUsernames,
      });
    }
    cleanupPassed = deleteOk && remainingUsers === 0 && remainingProfiles === 0;
  }

  const allPassed =
    !runError &&
    publicRejected &&
    otherPrivateRejected &&
    anonRejected &&
    clientBroadcastBlocked &&
    recipientReceived &&
    payloadClean &&
    nonRecipientSilent &&
    cleanupPassed;

  const summary =
    `${allPassed ? 'PASS' : 'FAIL'} target=${hostname} ` +
    `public_rejected=${publicRejected} ` +
    `other_private_rejected=${otherPrivateRejected} ` +
    `anon_rejected=${anonRejected} ` +
    `client_broadcast_blocked=${clientBroadcastBlocked} ` +
    `recipient_received=${recipientReceived} ` +
    `payload_clean=${payloadClean} ` +
    `non_recipient_silent=${nonRecipientSilent} ` +
    `cleanup=${cleanupPassed ? 'PASS' : 'FAIL'}`;

  if (allPassed) {
    console.log(summary);
    process.exit(0);
  } else {
    console.error(summary);
    if (runError) console.error(`Detail: ${runError}`);
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('FAIL Realtime private verification exited unexpectedly.');
    process.exit(1);
  });
}
