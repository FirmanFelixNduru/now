// Runtime-agnostic Web API handler for push-dispatch Edge Function.
// Contract: docs/contracts/F7-1-auto-push.md
// Security: constant-time shared secret auth, strict outbound allowlist, zero token/JWT/PII logging.

export interface PushDispatchEnv {
  PUSH_DISPATCH_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  FIREBASE_PROJECT_ID?: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
}

export interface ClaimedOutboxJob {
  outbox_id: number;
  kind: string;
  title: string;
  body: string;
  data_json: Record<string, unknown> | null;
  tokens: unknown;
}

export interface PushDispatchSummary {
  ok: boolean;
  claimed: number;
  sent: number;
  retried: number;
  dead: number;
  invalid_tokens: number;
}

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const DEFAULT_CLAIM_LIMIT = 50;
const HTTP_TIMEOUT_MS = 10_000;
const SAFE_PROJECT_ID_RE = /^[a-z0-9-]{4,64}$/;
const SAFE_TOKEN_RE = /^[A-Za-z0-9_.:-]{32,512}$/;
const SAFE_ERROR_CODE_RE = /^[A-Za-z0-9_.:-]{1,64}$/;

interface CachedAccessToken {
  cacheKey: string;
  token: string;
  expiresAtMs: number;
}

let cachedToken: CachedAccessToken | null = null;

export function resetAccessTokenCache(): void {
  cachedToken = null;
}

export function timingSafeEqualText(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ab = i < aBytes.length ? aBytes[i] : 0;
    const bb = i < bBytes.length ? bBytes[i] : 0;
    diff |= ab ^ bb;
  }
  return diff === 0;
}

export function sanitizeErrorCode(raw: unknown, fallback: string): string {
  if (typeof raw === 'string' && SAFE_ERROR_CODE_RE.test(raw)) {
    return raw;
  }
  return fallback;
}

function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlEncodeText(text: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(text));
}

function pemToPkcs8Bytes(pem: string): ArrayBuffer {
  const normalized = pem.replace(/\\n/g, '\n').trim();
  const body = normalized
    .replace(/-----BEGIN PRIVATE KEY-----/g, '')
    .replace(/-----END PRIVATE KEY-----/g, '')
    .replace(/\s+/g, '');
  if (!body) {
    throw new Error('empty_private_key');
  }
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

async function signJwtRs256(
  clientEmail: string,
  privateKeyPem: string,
  nowSec: number,
): Promise<string> {
  const header = base64UrlEncodeText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncodeText(
    JSON.stringify({
      iss: clientEmail,
      scope: FCM_SCOPE,
      aud: GOOGLE_TOKEN_URL,
      iat: nowSec,
      exp: nowSec + 3000,
    }),
  );
  const signingInput = `${header}.${claim}`;
  const pkcs8 = pemToPkcs8Bytes(privateKeyPem);
  const cryptoKey = await crypto.subtle.importKey(
    'pkcs8',
    pkcs8,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signatureBuffer = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    new TextEncoder().encode(signingInput),
  );
  const signature = base64UrlEncodeBytes(new Uint8Array(signatureBuffer));
  return `${signingInput}.${signature}`;
}

export interface FirebaseConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export function readFirebaseConfig(env: PushDispatchEnv): FirebaseConfig {
  const projectId = (env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = (env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();

  if (!SAFE_PROJECT_ID_RE.test(projectId)) {
    throw new Error('invalid_firebase_project_id');
  }
  if (!clientEmail || !clientEmail.includes('@') || !clientEmail.includes('.')) {
    throw new Error('invalid_firebase_client_email');
  }
  if (
    !privateKey.includes('-----BEGIN PRIVATE KEY-----') ||
    !privateKey.includes('-----END PRIVATE KEY-----')
  ) {
    throw new Error('invalid_firebase_private_key');
  }
  return { projectId, clientEmail, privateKey };
}

async function getGoogleAccessToken(
  config: FirebaseConfig,
  fetchImpl: typeof fetch,
  nowMs: number,
): Promise<string> {
  const cacheKey = `${config.projectId}:${config.clientEmail}`;
  if (cachedToken && cachedToken.cacheKey === cacheKey && cachedToken.expiresAtMs > nowMs + 120_000) {
    return cachedToken.token;
  }

  const assertion = await signJwtRs256(
    config.clientEmail,
    config.privateKey,
    Math.floor(nowMs / 1000),
  );
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const response = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`oauth_http_${response.status}`);
  }
  const json = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
  if (typeof json?.access_token !== 'string' || !json.access_token) {
    throw new Error('oauth_missing_token');
  }
  const expiresInSec = typeof json.expires_in === 'number' && json.expires_in > 0 ? json.expires_in : 3600;
  cachedToken = {
    cacheKey,
    token: json.access_token,
    expiresAtMs: nowMs + expiresInSec * 1000,
  };
  return json.access_token;
}

async function callServiceRpc<T>(
  supabaseUrl: string,
  serviceRoleKey: string,
  rpcName: string,
  payload: Record<string, unknown>,
  fetchImpl: typeof fetch,
): Promise<T> {
  const base = supabaseUrl.replace(/\/+$/, '');
  const response = await fetchImpl(`${base}/rest/v1/rpc/${rpcName}`, {
    method: 'POST',
    headers: {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(HTTP_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`rpc_${rpcName}_http_${response.status}`);
  }
  return (await response.json()) as T;
}

async function sendFcmMessage(
  projectId: string,
  accessToken: string,
  token: string,
  job: ClaimedOutboxJob,
  fetchImpl: typeof fetch,
): Promise<{ ok: boolean; invalid: boolean; code: string }> {
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/messages:send`;
  const data: Record<string, string> = {};
  if (job.data_json && typeof job.data_json === 'object') {
    for (const [k, v] of Object.entries(job.data_json)) {
      if (typeof v === 'string') {
        data[k] = v;
      }
    }
  }

  const response = await fetchImpl(endpoint, {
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

  if (response.ok) {
    return { ok: true, invalid: false, code: '' };
  }

  const fallbackCode = `http_${response.status}`;
  let errorCode = fallbackCode;
  let invalid = false;
  try {
    const payload = (await response.json()) as {
      error?: { status?: unknown; details?: { errorCode?: unknown }[] };
    };
    const details = Array.isArray(payload?.error?.details) ? payload.error.details : [];
    const fcmDetail = details.find((item) => typeof item?.errorCode === 'string');
    if (fcmDetail?.errorCode) {
      errorCode = sanitizeErrorCode(fcmDetail.errorCode, fallbackCode);
    } else if (typeof payload?.error?.status === 'string') {
      errorCode = sanitizeErrorCode(payload.error.status, fallbackCode);
    }
    if (errorCode === 'UNREGISTERED' || errorCode === 'INVALID_ARGUMENT') {
      invalid = true;
    }
  } catch {
    // Keep sanitized HTTP status fallback.
  }

  return { ok: false, invalid, code: errorCode };
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export async function handlePushDispatchRequest(
  req: Request,
  env: PushDispatchEnv,
  options?: { fetchImpl?: typeof fetch; nowMs?: number },
): Promise<Response> {
  if (req.method !== 'POST') {
    return jsonResponse(405, { ok: false, error: 'method_not_allowed' });
  }

  const expectedSecret = (env.PUSH_DISPATCH_SECRET || '').trim();
  if (expectedSecret.length < 32) {
    return jsonResponse(500, { ok: false, error: 'server_misconfigured' });
  }

  const providedSecret = (req.headers.get('x-push-dispatch-secret') || '').trim();
  if (!providedSecret || !timingSafeEqualText(providedSecret, expectedSecret)) {
    return jsonResponse(401, { ok: false, error: 'unauthorized' });
  }

  const supabaseUrl = (env.SUPABASE_URL || '').trim();
  const serviceRoleKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!supabaseUrl.startsWith('https://') || !serviceRoleKey) {
    return jsonResponse(500, { ok: false, error: 'supabase_env_missing' });
  }

  let firebaseConfig: FirebaseConfig;
  try {
    firebaseConfig = readFirebaseConfig(env);
  } catch (err) {
    return jsonResponse(500, {
      ok: false,
      error: sanitizeErrorCode(err instanceof Error ? err.message : '', 'firebase_env_invalid'),
    });
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const nowMs = options?.nowMs ?? Date.now();

  let accessToken: string;
  try {
    accessToken = await getGoogleAccessToken(firebaseConfig, fetchImpl, nowMs);
  } catch (err) {
    return jsonResponse(502, {
      ok: false,
      error: sanitizeErrorCode(err instanceof Error ? err.message : '', 'oauth_failed'),
    });
  }

  let jobs: ClaimedOutboxJob[];
  try {
    const claimed = await callServiceRpc<ClaimedOutboxJob[]>(
      supabaseUrl,
      serviceRoleKey,
      'service_claim_push_outbox',
      { p_limit: DEFAULT_CLAIM_LIMIT },
      fetchImpl,
    );
    jobs = Array.isArray(claimed) ? claimed : [];
  } catch (err) {
    return jsonResponse(502, {
      ok: false,
      error: sanitizeErrorCode(err instanceof Error ? err.message : '', 'claim_failed'),
    });
  }

  if (jobs.length === 0) {
    return jsonResponse(200, {
      ok: true,
      claimed: 0,
      sent: 0,
      retried: 0,
      dead: 0,
      invalid_tokens: 0,
    });
  }

  let sent = 0;
  let retried = 0;
  let dead = 0;
  let invalidCount = 0;

  for (const job of jobs) {
    const outboxId = Number(job.outbox_id);
    if (!Number.isInteger(outboxId) || outboxId <= 0) {
      continue;
    }

    const tokens = Array.isArray(job.tokens)
      ? job.tokens.filter((t): t is string => typeof t === 'string' && SAFE_TOKEN_RE.test(t))
      : [];
    const invalidTokens: string[] = [];
    let delivered = 0;
    let lastError: string | null = null;
    let completionResult: 'sent' | 'retry' | 'dead' = 'retry';
    let completionError: string | null = 'delivery_failed';

    try {
      for (const token of tokens) {
        try {
          const res = await sendFcmMessage(
            firebaseConfig.projectId,
            accessToken,
            token,
            job,
            fetchImpl,
          );
          if (res.ok) {
            delivered += 1;
          } else {
            lastError = res.code;
            if (res.invalid) {
              invalidTokens.push(token);
            }
          }
        } catch {
          lastError = 'network_error';
        }
      }

      if (delivered > 0) {
        completionResult = 'sent';
        completionError = null;
      } else if (tokens.length === 0) {
        completionResult = 'dead';
        completionError = 'no_valid_tokens';
      } else if (invalidTokens.length === tokens.length) {
        completionResult = 'dead';
        completionError = lastError || 'all_tokens_invalid';
      } else {
        completionResult = 'retry';
        completionError = lastError || 'delivery_failed';
      }
    } catch {
      completionResult = 'retry';
      completionError = 'unexpected_error';
    }

    try {
      await callServiceRpc<boolean>(
        supabaseUrl,
        serviceRoleKey,
        'service_complete_push_outbox',
        {
          p_outbox_id: outboxId,
          p_result: completionResult,
          p_error: completionError,
          p_invalid_tokens: invalidTokens,
        },
        fetchImpl,
      );
      invalidCount += invalidTokens.length;
      if (completionResult === 'sent') sent += 1;
      else if (completionResult === 'dead') dead += 1;
      else retried += 1;
    } catch {
      retried += 1;
    }
  }

  return jsonResponse(200, {
    ok: true,
    claimed: jobs.length,
    sent,
    retried,
    dead,
    invalid_tokens: invalidCount,
  });
}
