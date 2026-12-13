// Local push outbox inspector & free FCM HTTP v1 dispatcher.
// Contract: docs/contracts/F7-1.md, section 3.
// Refuses non-local URLs and never prints FCM tokens, private keys, UIDs, or usernames.
import { spawnSync } from 'node:child_process';
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const DEFAULT_CLAIM_LIMIT = 50;
const DEFAULT_PREVIEW_LIMIT = 100;
const HTTP_TIMEOUT_MS = 15_000;
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SAFE_ERROR_CODE_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
const SAFE_TOKEN_RE = /^[A-Za-z0-9_.:-]{32,512}$/;

try {
  process.loadEnvFile('.env');
} catch {
  // Allow environment variables supplied directly by the caller.
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function parseArgs(argv) {
  let dryRun = false;
  let limit = null;

  for (const arg of argv) {
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg.startsWith('--limit=')) {
      const parsed = Number.parseInt(arg.slice('--limit='.length), 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
        fail('Invalid --limit value (expected integer 1..100).');
      }
      limit = parsed;
    } else {
      fail('Unknown option.');
    }
  }
  return { dryRun, limit };
}

function requireLocalUrl() {
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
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
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    fail(`Refusing to dispatch push outbox for a non-local URL (${parsed.hostname}).`);
  }
  return url;
}

function psqlJson(sql, vars = {}) {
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
  ];
  for (const [key, value] of Object.entries(vars)) {
    args.push('-v', `${key}=${String(value)}`);
  }
  const res = spawnSync('docker', args, { input: sql, encoding: 'utf8' });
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

function loadServiceAccount() {
  const path = (process.env.FCM_SERVICE_ACCOUNT_PATH || '').trim();
  if (!path) return null;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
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

function completeOutbox(outboxId, result, errorCode, invalidTokens) {
  const idNum = Number(outboxId);
  if (!Number.isInteger(idNum) || idNum <= 0) fail('Invalid outbox_id.');
  if (result !== 'sent' && result !== 'retry' && result !== 'dead') fail('Invalid outbox result.');
  const safeErr = errorCode ? sanitizeErrorCode(errorCode, 'delivery_failed') : '';
  const safeInvalid = invalidTokens.filter((t) => typeof t === 'string' && SAFE_TOKEN_RE.test(t));

  psqlJson(
    `select json_build_object(
      'ok',
      private.complete_push_outbox(
        :'outbox_id'::bigint,
        :'res_status'::text,
        nullif(:'err_code'::text, ''),
        coalesce((select array_agg(x) from jsonb_array_elements_text(:'invalid_json'::jsonb) x), '{}'::text[])
      )
    );`,
    {
      outbox_id: idNum,
      res_status: result,
      err_code: safeErr,
      invalid_json: JSON.stringify(safeInvalid),
    },
  );
}

async function main() {
  const { dryRun, limit } = parseArgs(process.argv.slice(2));
  requireLocalUrl();
  const account = loadServiceAccount();
  const effectiveDryRun = dryRun || account === null;
  const previewLimit = limit ?? DEFAULT_PREVIEW_LIMIT;
  const claimLimit = limit ?? DEFAULT_CLAIM_LIMIT;

  const previewRows = psqlJson(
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
      `Push dispatch (dry-run=true): pending=${pending} eligible=${eligible} stale=${stale} tokens=${tokensCount} fcm_configured=${account !== null}`,
    );
    return;
  }

  if (eligible === 0 && stale === 0) {
    console.log('Push dispatch (dry-run=false): claimed=0 sent=0 retried=0 dead=0 invalid_tokens=0');
    return;
  }

  // Acquire OAuth2 access token BEFORE claiming rows so auth/network failure never strands jobs in 'processing'.
  const accessToken = eligible > 0 ? await fetchAccessToken(account) : '';

  const jobs = psqlJson(
    `select coalesce(json_agg(t), '[]'::json) from private.claim_push_outbox(:'p_limit'::int) t;`,
    { p_limit: claimLimit },
  );
  if (!Array.isArray(jobs) || jobs.length === 0) {
    console.log('Push dispatch (dry-run=false): claimed=0 sent=0 retried=0 dead=0 invalid_tokens=0');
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
      completeOutbox(job.outbox_id, 'sent', null, invalidTokens);
      sent += 1;
    } else if (invalidTokens.length === tokens.length && tokens.length > 0) {
      completeOutbox(job.outbox_id, 'dead', lastError || 'all_tokens_invalid', invalidTokens);
      dead += 1;
    } else {
      completeOutbox(job.outbox_id, 'retry', lastError || 'delivery_failed', invalidTokens);
      retried += 1;
    }
  }

  console.log(
    `Push dispatch (dry-run=false): claimed=${jobs.length} sent=${sent} retried=${retried} dead=${dead} invalid_tokens=${invalidCount}`,
  );
}

main().catch(() => {
  fail('Push dispatch failed unexpectedly.');
});
