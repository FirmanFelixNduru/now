import { fetchWithTimeout } from '../src/lib/fetchWithTimeout';

const BASE = 'http://127.0.0.1:54321';

// A server that never answers: the promise only settles when the request is aborted.
const hang = jest.fn(
  (_input: unknown, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }),
);

const realFetch = globalThis.fetch;
beforeEach(() => {
  jest.useFakeTimers();
  hang.mockClear();
  globalThis.fetch = hang as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
  jest.useRealTimers();
});

it.each([
  ['a file upload', 'POST', '/storage/v1/object/media/u/a.jpg', 60_000],
  ['an insert', 'POST', '/rest/v1/posts', 15_000],
  ['URL signing', 'POST', '/storage/v1/object/sign/media', 15_000],
  ['a read', 'GET', '/rest/v1/post_list', 15_000],
])('gives up on %s after its time limit', async (_name, method, path, limit) => {
  const failed = jest.fn();
  void fetchWithTimeout(`${BASE}${path}`, { method }).catch(failed);

  await jest.advanceTimersByTimeAsync(limit - 1);
  expect(failed).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1);
  expect(failed).toHaveBeenCalledTimes(1);
});

it('still honours the caller abort signal and leaves no timer behind', async () => {
  const caller = new AbortController();
  const failed = jest.fn();
  void fetchWithTimeout(`${BASE}/rest/v1/posts`, { signal: caller.signal }).catch(failed);

  caller.abort();
  await jest.advanceTimersByTimeAsync(0);

  expect(failed).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
});

it('rejects immediately with AbortError without calling fetch when the caller signal is already aborted', async () => {
  const caller = new AbortController();
  caller.abort();

  await expect(
    fetchWithTimeout(`${BASE}/rest/v1/rpc/search_profiles`, { method: 'POST', signal: caller.signal }),
  ).rejects.toMatchObject({ name: 'AbortError' });

  // Also covers Request-like input objects carrying an already-aborted signal without init.signal.
  await expect(
    fetchWithTimeout({
      url: `${BASE}/rest/v1/rpc/search_profiles`,
      signal: caller.signal,
    } as unknown as Request),
  ).rejects.toMatchObject({ name: 'AbortError' });

  expect(hang).not.toHaveBeenCalled();
  expect(jest.getTimerCount()).toBe(0);
});
