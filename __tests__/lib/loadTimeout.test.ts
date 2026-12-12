// A read against a silent server must fail after one request timeout, not after automatic retries.
// Uses the real client module and the real SDK; only the native store and the network are replaced.
import { REQUEST_TIMEOUT_MS } from '../../src/lib/fetchWithTimeout';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const realFetch = globalThis.fetch;
const saved = { ...process.env };

afterEach(() => {
  globalThis.fetch = realFetch;
  process.env = saved;
  jest.useRealTimers();
});

// The device fetch does not reject an aborted request with an AbortError, so the SDK treats it as a
// network error that it may retry.
it('reports a failed read after a single request', async () => {
  jest.useFakeTimers();
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_test';
  const silent = jest.fn(
    (_input: unknown, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () =>
          reject(new TypeError('Fetch request has been canceled')),
        );
      }),
  );
  globalThis.fetch = silent as unknown as typeof fetch;
  const { supabase } = jest.requireActual('../../src/lib/supabase');

  let error: unknown;
  void supabase
    .from('profiles')
    .select('id')
    .then((result: { error: unknown }) => (error = result.error));
  await jest.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS * 5);

  expect(error).toBeTruthy();
  expect(silent).toHaveBeenCalledTimes(1);
});
