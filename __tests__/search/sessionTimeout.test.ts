// FIX-SEARCH-SESSION-TIMEOUT: real Supabase SDK + real fetchWithTimeout + real search/data.ts.
// Verifies total search budget (15 s) across expired-session refresh + PostgREST query,
// zero zombie PostgREST RPC after timeout, preservation of global refresh & session, and recovery.
import { REQUEST_TIMEOUT_MS } from '../../src/lib/fetchWithTimeout';

jest.unmock('../../src/lib/supabase');

const mockStore = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItemAsync: jest.fn(async (key: string, value: string) => {
    mockStore.set(key, value);
  }),
  deleteItemAsync: jest.fn(async (key: string) => {
    mockStore.delete(key);
  }),
}));

const BASE = 'http://127.0.0.1:54321';
const STORAGE_KEY = 'sb-127-auth-token';
const USER_A = '00000000-0000-4000-8000-000000000001';
const USER_B = '00000000-0000-4000-8000-000000000002';
const PROFILE_ROW = {
  id: '00000000-0000-4000-8000-000000000010',
  username: 'raka.run',
  display_name: 'Raka Pratama',
  bio: 'Pelatih lari',
  labels: ['coach'],
  sports: ['running'],
  followed_by_me: false,
  blocked_by_me: false,
};

const realFetch = globalThis.fetch;
const savedEnv = { ...process.env };

function makeSession(userId: string, expiresAtSec: number, refreshToken = 'rt-1', accessToken = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig') {
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: expiresAtSec,
    user: { id: userId, aud: 'authenticated', role: 'authenticated', email: 'qa@now.test' },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  const payload = JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Error',
    headers: new Headers({ 'content-type': 'application/json' }),
    json: async () => body,
    text: async () => payload,
  } as unknown as Response;
}

let activeSupabase: (typeof import('../../src/lib/supabase'))['supabase'] | null = null;

function loadStack() {
  jest.resetModules();
  process.env.EXPO_PUBLIC_SUPABASE_URL = BASE;
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const { supabase } = require('../../src/lib/supabase') as typeof import('../../src/lib/supabase');
  const session = require('../../src/features/auth/session') as typeof import('../../src/features/auth/session');
  const search = require('../../src/features/search/data') as typeof import('../../src/features/search/data');
  activeSupabase = supabase;
  return { session, search, supabase };
}

async function seedSignedInExpired(fetchImpl: typeof fetch, userId = USER_A) {
  const nowSec = Math.floor(Date.now() / 1000);
  // Seed a valid session first so initial onAuthStateChange sets currentUserId() without refreshing.
  mockStore.set(STORAGE_KEY, JSON.stringify(makeSession(userId, nowSec + 3600, 'rt-initial')));
  const stack = loadStack();
  // Assign fetch AFTER loadStack()/jest.resetModules() so expo winter runtime cannot overwrite it.
  globalThis.fetch = fetchImpl;
  const authEvents: string[] = [];
  const { data: sub } = stack.supabase.auth.onAuthStateChange((ev) => authEvents.push(ev));
  await jest.advanceTimersByTimeAsync(50);
  // Keep auto-refresh ticker deterministic during fake-timer assertions.
  await stack.supabase.auth.stopAutoRefresh();
  expect(stack.session.currentUserId()).toBe(userId);
  authEvents.length = 0;
  // Expire the stored access token (-120 s) to simulate an expired session on an active app.
  mockStore.set(STORAGE_KEY, JSON.stringify(makeSession(userId, nowSec - 120, 'rt-expired')));
  return { ...stack, authEvents, unsubscribeAuth: () => sub.subscription.unsubscribe() };
}

beforeEach(() => {
  jest.useFakeTimers();
  mockStore.clear();
});

afterEach(async () => {
  await activeSupabase?.auth.stopAutoRefresh();
  activeSupabase = null;
  globalThis.fetch = realFetch;
  process.env = savedEnv;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it.each([
  [
    'searchProfiles',
    (search: typeof import('../../src/features/search/data')) => search.searchProfiles('raka'),
    { profiles: [], error: 'network' },
  ],
  [
    'fetchProfilePicks',
    (search: typeof import('../../src/features/search/data')) => search.fetchProfilePicks(),
    { profiles: [], error: 'network' },
  ],
  [
    'fetchProfile',
    (search: typeof import('../../src/features/search/data')) => search.fetchProfile('raka.run'),
    { profile: null, error: 'network' },
  ],
])(
  'fails %s in 15s (not 45s) on expired session + silent server, sends 0 zombie REST requests, preserves global refresh & session',
  async (_name, invoke, expected) => {
    const calls: string[] = [];
    const fetchImpl = jest.fn((input: unknown, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : (input as URL).href;
      calls.push(url);
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new TypeError('Fetch request has been canceled')),
        );
      });
    }) as unknown as typeof fetch;

    const { session, search, authEvents, unsubscribeAuth } = await seedSignedInExpired(fetchImpl);

    let settledAt: number | null = null;
    let answer: unknown = null;
    const startedAt = Date.now();
    void invoke(search).then((res) => {
      settledAt = Date.now() - startedAt;
      answer = res;
    });

    // Still pending just before 15 s
    await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS - 1);
    expect(answer).toBeNull();

    // Fails right at 15 s
    await jest.advanceTimersByTimeAsync(1);
    expect(answer).toEqual(expected);
    expect(settledAt).toBe(REQUEST_TIMEOUT_MS);

    // Advance past the 45 s mark so global refresh finishes its own SDK retries in background
    await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 3);

    const authCalls = calls.filter((u) => u.includes('/auth/v1/token'));
    const restCalls = calls.filter((u) => u.includes('/rest/v1/'));
    // Global auth refresh ran uninterrupted (2 attempts), while 0 zombie PostgREST requests were sent!
    expect(authCalls).toHaveLength(2);
    expect(restCalls).toHaveLength(0);
    // Session is NOT silently logged out on transient hang.
    expect(mockStore.has(STORAGE_KEY)).toBe(true);
    expect(session.currentUserId()).toBe(USER_A);
    expect(authEvents).not.toContain('SIGNED_OUT');
    unsubscribeAuth();
  },
);

it('bounds slow refresh (8s) + silent PostgREST to 15s total, keeps refreshed token, and retry succeeds', async () => {
  let rpcCount = 0;
  let hangRpc = true;
  const fetchImpl = jest.fn((input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : (input as URL).href;
    if (url.includes('/auth/v1/token')) {
      return new Promise<Response>((resolve) => {
        setTimeout(() => {
          const fresh = makeSession(USER_A, Math.floor(Date.now() / 1000) + 3600, 'rt-fresh', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIyIn0.fresh');
          resolve(jsonResponse(fresh));
        }, 8_000);
      });
    }
    if (url.includes('/rest/v1/rpc/search_profiles')) {
      rpcCount += 1;
      if (hangRpc) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new TypeError('Fetch request has been canceled')),
          );
        });
      }
      return Promise.resolve(jsonResponse([PROFILE_ROW]));
    }
    return Promise.resolve(jsonResponse([]));
  }) as unknown as typeof fetch;

  const { search } = await seedSignedInExpired(fetchImpl);

  let settledAt: number | null = null;
  let first: Awaited<ReturnType<typeof search.searchProfiles>> | null = null;
  const startedAt = Date.now();
  void search.searchProfiles('raka').then((res) => {
    settledAt = Date.now() - startedAt;
    first = res;
  });

  // At 8s refresh succeeds and RPC starts; at 15s total (7s into RPC) search must time out.
  await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
  expect(first).toEqual({ profiles: [], error: 'network' });
  expect(settledAt).toBe(REQUEST_TIMEOUT_MS);
  expect(rpcCount).toBe(1);

  // Refreshed session was preserved; retry succeeds immediately once server answers!
  hangRpc = false;
  const retryPromise = search.searchProfiles('raka');
  await jest.advanceTimersByTimeAsync(50);
  const retry = await retryPromise;
  expect(retry.error).toBeNull();
  expect(retry.profiles).toHaveLength(1);
  expect(retry.profiles[0]!.username).toBe('raka.run');
});

it('recovers cleanly when global refresh succeeds after search timed out at 15s', async () => {
  let authAttempts = 0;
  const fetchImpl = jest.fn((input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : (input as URL).href;
    if (url.includes('/auth/v1/token')) {
      authAttempts += 1;
      if (authAttempts === 1) {
        // Attempt 0 hangs until fetchWithTimeout aborts it at 15s
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new TypeError('Fetch request has been canceled')),
          );
        });
      }
      // Attempt 1 (starts at ~15.2s) succeeds as server recovers!
      const fresh = makeSession(USER_A, Math.floor(Date.now() / 1000) + 3600, 'rt-recovered', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIzIn0.rec');
      return Promise.resolve(jsonResponse(fresh));
    }
    if (url.includes('/rest/v1/rpc/search_profiles')) {
      return Promise.resolve(jsonResponse([PROFILE_ROW]));
    }
    return Promise.resolve(jsonResponse([]));
  }) as unknown as typeof fetch;

  const { search } = await seedSignedInExpired(fetchImpl);

  let first: Awaited<ReturnType<typeof search.searchProfiles>> | null = null;
  void search.searchProfiles('raka').then((res) => (first = res));

  // Search times out at 15s
  await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
  expect(first).toEqual({ profiles: [], error: 'network' });

  // Advance 500ms so global refresh attempt 1 runs at 15.2s and succeeds in background
  await jest.advanceTimersByTimeAsync(500);
  expect(authAttempts).toBe(2);

  // Retry succeeds immediately using the globally refreshed session!
  const retryPromise = search.searchProfiles('raka');
  await jest.advanceTimersByTimeAsync(50);
  const retry = await retryPromise;
  expect(retry.error).toBeNull();
  expect(retry.profiles[0]!.username).toBe('raka.run');
});

it('succeeds normally when expired session refreshes within the 15s budget (6s refresh + 1s query)', async () => {
  const fetchImpl = jest.fn((input: unknown) => {
    const url = typeof input === 'string' ? input : (input as URL).href;
    if (url.includes('/auth/v1/token')) {
      return new Promise<Response>((resolve) => {
        setTimeout(() => {
          resolve(jsonResponse(makeSession(USER_A, Math.floor(Date.now() / 1000) + 3600, 'rt-ok')));
        }, 6_000);
      });
    }
    if (url.includes('/rest/v1/rpc/profile_picks')) {
      return new Promise<Response>((resolve) => {
        setTimeout(() => resolve(jsonResponse([PROFILE_ROW])), 1_000);
      });
    }
    return Promise.resolve(jsonResponse([]));
  }) as unknown as typeof fetch;

  const { search } = await seedSignedInExpired(fetchImpl);

  let result: Awaited<ReturnType<typeof search.fetchProfilePicks>> | null = null;
  void search.fetchProfilePicks().then((res) => (result = res));

  await jest.advanceTimersByTimeAsync(7_050);
  expect(result).not.toBeNull();
  expect(result!.error).toBeNull();
  expect(result!.profiles[0]!.username).toBe('raka.run');
});

it('drops results immediately when switching accounts while a search is waiting on expired session', async () => {
  const restCalls: string[] = [];
  const fetchImpl = jest.fn((input: unknown, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : (input as URL).href;
    if (url.includes('/rest/v1/')) restCalls.push(url);
    if (url.includes('/auth/v1/token')) {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new TypeError('Fetch request has been canceled')),
        );
      });
    }
    if (url.includes('/auth/v1/user')) {
      return Promise.resolve(
        jsonResponse({ id: USER_B, aud: 'authenticated', role: 'authenticated', email: 'b@now.test' }),
      );
    }
    return Promise.resolve(jsonResponse([PROFILE_ROW]));
  }) as unknown as typeof fetch;

  const { session, search, supabase, unsubscribeAuth } = await seedSignedInExpired(fetchImpl, USER_A);

  let settledAt: number | null = null;
  let answer: Awaited<ReturnType<typeof search.fetchProfile>> | null = null;
  const startedAt = Date.now();
  void search.fetchProfile('raka.run').then((res) => {
    settledAt = Date.now() - startedAt;
    answer = res;
  });

  await jest.advanceTimersByTimeAsync(2_000);
  expect(answer).toBeNull();

  // Sign in as User B via setSession (triggers SIGNED_IN with new UID)
  const switchPromise = supabase.auth.setSession({
    access_token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIyIiwiZXhwIjo5OTk5OTk5OTk5fQ.sigb',
    refresh_token: 'rt-user-b',
  });
  await jest.advanceTimersByTimeAsync(100);
  await switchPromise;

  expect(session.currentUserId()).toBe(USER_B);
  expect(answer).toEqual({ profile: null, error: 'network' });
  expect(settledAt).toBeLessThan(3_000);

  // Even after the old global refresh settles past 45 s, 0 zombie profile_card requests fire.
  await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 3);
  expect(restCalls).toHaveLength(0);
  unsubscribeAuth();
});
