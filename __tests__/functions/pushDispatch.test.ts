import {
  handlePushDispatchRequest,
  resetAccessTokenCache,
  sanitizeErrorCode,
  timingSafeEqualText,
  type PushDispatchEnv,
} from '../../supabase/functions/push-dispatch/lib';

async function createTestPemKey(): Promise<string> {
  const pair = await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  );
  const pkcs8 = await crypto.subtle.exportKey('pkcs8', pair.privateKey);
  const bytes = new Uint8Array(pkcs8);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 = btoa(binary);
  return `-----BEGIN PRIVATE KEY-----\n${b64}\n-----END PRIVATE KEY-----`;
}

const VALID_SECRET = 'a'.repeat(64);
const VALID_FCM_TOKEN = `fcm_test_token_${'x'.repeat(32)}`;
let privateKeyPem = '';

function buildEnv(overrides: Partial<PushDispatchEnv> = {}): PushDispatchEnv {
  return {
    PUSH_DISPATCH_SECRET: VALID_SECRET,
    SUPABASE_URL: 'https://vlgeahqemrwtgmqhesgo.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-test-key',
    FIREBASE_PROJECT_ID: 'now-app-13e57',
    FIREBASE_CLIENT_EMAIL: 'firebase-adminsdk@now-app-13e57.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: privateKeyPem,
    ...overrides,
  };
}

function makeRequest(method = 'POST', secret: string | null = VALID_SECRET): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (secret !== null) {
    headers['x-push-dispatch-secret'] = secret;
  }
  return new Request('https://vlgeahqemrwtgmqhesgo.supabase.co/functions/v1/push-dispatch', {
    method,
    headers,
    body: method === 'POST' ? '{}' : undefined,
  });
}

describe('push-dispatch Edge Function handler', () => {
  beforeAll(async () => {
    privateKeyPem = await createTestPemKey();
  });

  beforeEach(() => {
    resetAccessTokenCache();
  });

  test('timingSafeEqualText compares equal and unequal strings safely', () => {
    expect(timingSafeEqualText('abc123', 'abc123')).toBe(true);
    expect(timingSafeEqualText('abc123', 'abc124')).toBe(false);
    expect(timingSafeEqualText('abc123', 'abc1234')).toBe(false);
    expect(timingSafeEqualText('', 'a')).toBe(false);
  });

  test('sanitizeErrorCode strips unsafe text and falls back cleanly', () => {
    expect(sanitizeErrorCode('UNREGISTERED', 'fallback')).toBe('UNREGISTERED');
    expect(sanitizeErrorCode('http_502', 'fallback')).toBe('http_502');
    expect(sanitizeErrorCode('bad error with spaces / token', 'fallback')).toBe('fallback');
  });

  test('rejects non-POST with 405 and missing/wrong secret with 401', async () => {
    const fetchSpy = jest.fn();
    const env = buildEnv();

    const getRes = await handlePushDispatchRequest(makeRequest('GET'), env, { fetchImpl: fetchSpy });
    expect(getRes.status).toBe(405);

    const noAuthRes = await handlePushDispatchRequest(makeRequest('POST', null), env, {
      fetchImpl: fetchSpy,
    });
    expect(noAuthRes.status).toBe(401);

    const badAuthRes = await handlePushDispatchRequest(makeRequest('POST', 'b'.repeat(64)), env, {
      fetchImpl: fetchSpy,
    });
    expect(badAuthRes.status).toBe(401);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('returns 500 when PUSH_DISPATCH_SECRET or FIREBASE_PROJECT_ID is invalid', async () => {
    const fetchSpy = jest.fn();

    const noSecretRes = await handlePushDispatchRequest(
      makeRequest('POST'),
      buildEnv({ PUSH_DISPATCH_SECRET: 'short' }),
      { fetchImpl: fetchSpy },
    );
    expect(noSecretRes.status).toBe(500);

    const badProjectRes = await handlePushDispatchRequest(
      makeRequest('POST'),
      buildEnv({ FIREBASE_PROJECT_ID: 'https://evil.example/#' }),
      { fetchImpl: fetchSpy },
    );
    expect(badProjectRes.status).toBe(500);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  test('claims, sends FCM HTTP v1, and marks sent without leaking tokens or PII', async () => {
    const calls: { url: string; body: string }[] = [];
    const fetchMock: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const body = typeof init?.body === 'string' ? init.body : '';
      calls.push({ url, body });

      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'ya29.test-token', expires_in: 3600 }), {
          status: 200,
        });
      }
      if (url.endsWith('/rest/v1/rpc/service_claim_push_outbox')) {
        return new Response(
          JSON.stringify([
            {
              outbox_id: 42,
              kind: 'follow',
              title: 'now',
              body: 'budi mulai mengikutimu.',
              data_json: { v: '1', kind: 'follow', target: 'user', username: 'budi' },
              tokens: [VALID_FCM_TOKEN],
            },
          ]),
          { status: 200 },
        );
      }
      if (url === 'https://fcm.googleapis.com/v1/projects/now-app-13e57/messages:send') {
        return new Response(JSON.stringify({ name: 'projects/now-app-13e57/messages/1' }), {
          status: 200,
        });
      }
      if (url.endsWith('/rest/v1/rpc/service_complete_push_outbox')) {
        return new Response(JSON.stringify(true), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await handlePushDispatchRequest(makeRequest('POST'), buildEnv(), {
      fetchImpl: fetchMock,
      nowMs: 1_700_000_000_000,
    });
    expect(res.status).toBe(200);
    const json = (await res.json()) as Record<string, unknown>;
    expect(json).toEqual({
      ok: true,
      claimed: 1,
      sent: 1,
      retried: 0,
      dead: 0,
      invalid_tokens: 0,
    });
    expect(JSON.stringify(json)).not.toContain(VALID_FCM_TOKEN);

    const completeCall = calls.find((c) => c.url.endsWith('/service_complete_push_outbox'));
    expect(completeCall).toBeDefined();
    expect(JSON.parse(completeCall!.body)).toEqual({
      p_outbox_id: 42,
      p_result: 'sent',
      p_error: null,
      p_invalid_tokens: [],
    });
  });

  test('marks UNREGISTERED token dead and cleans invalid_tokens', async () => {
    let completePayload: Record<string, unknown> | null = null;
    const fetchMock: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'ya29.test-token', expires_in: 3600 }), {
          status: 200,
        });
      }
      if (url.endsWith('/rest/v1/rpc/service_claim_push_outbox')) {
        return new Response(
          JSON.stringify([
            {
              outbox_id: 77,
              kind: 'like',
              title: 'now',
              body: 'siti menyukai utasmu.',
              data_json: { v: '1', kind: 'like', target: 'post', postId: '123' },
              tokens: [VALID_FCM_TOKEN],
            },
          ]),
          { status: 200 },
        );
      }
      if (url.endsWith('/messages:send')) {
        return new Response(
          JSON.stringify({ error: { details: [{ errorCode: 'UNREGISTERED' }] } }),
          { status: 404 },
        );
      }
      if (url.endsWith('/rest/v1/rpc/service_complete_push_outbox')) {
        completePayload = JSON.parse(String(init?.body || '{}'));
        return new Response(JSON.stringify(true), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await handlePushDispatchRequest(makeRequest('POST'), buildEnv(), {
      fetchImpl: fetchMock,
      nowMs: 1_700_000_000_000,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      claimed: 1,
      sent: 0,
      retried: 0,
      dead: 1,
      invalid_tokens: 1,
    });
    expect(completePayload).toEqual({
      p_outbox_id: 77,
      p_result: 'dead',
      p_error: 'UNREGISTERED',
      p_invalid_tokens: [VALID_FCM_TOKEN],
    });
  });

  test('marks retry on network exception during FCM send', async () => {
    let completePayload: Record<string, unknown> | null = null;
    const fetchMock: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === 'https://oauth2.googleapis.com/token') {
        return new Response(JSON.stringify({ access_token: 'ya29.test-token', expires_in: 3600 }), {
          status: 200,
        });
      }
      if (url.endsWith('/rest/v1/rpc/service_claim_push_outbox')) {
        return new Response(
          JSON.stringify([
            {
              outbox_id: 88,
              kind: 'reply',
              title: 'now',
              body: 'andi membalas utasmu.',
              data_json: { v: '1', kind: 'reply', target: 'post', postId: '456' },
              tokens: [VALID_FCM_TOKEN],
            },
          ]),
          { status: 200 },
        );
      }
      if (url.endsWith('/messages:send')) {
        throw new Error('ECONNRESET');
      }
      if (url.endsWith('/rest/v1/rpc/service_complete_push_outbox')) {
        completePayload = JSON.parse(String(init?.body || '{}'));
        return new Response(JSON.stringify(true), { status: 200 });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const res = await handlePushDispatchRequest(makeRequest('POST'), buildEnv(), {
      fetchImpl: fetchMock,
      nowMs: 1_700_000_000_000,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      claimed: 1,
      sent: 0,
      retried: 1,
      dead: 0,
      invalid_tokens: 0,
    });
    expect(completePayload).toEqual({
      p_outbox_id: 88,
      p_result: 'retry',
      p_error: 'network_error',
      p_invalid_tokens: [],
    });
  });
});
