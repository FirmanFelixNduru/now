// F1-3 section 4.1: the real client module, with the native store and the SDK replaced.
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(),
  setItemAsync: jest.fn(),
  deleteItemAsync: jest.fn(),
}));

const mockAuth = { startAutoRefresh: jest.fn(), stopAutoRefresh: jest.fn() };
const mockCreateClient = jest.fn((..._args: unknown[]) => ({ auth: mockAuth }));
jest.mock('@supabase/supabase-js', () => ({
  createClient: (...args: unknown[]) => mockCreateClient(...args),
}));

const URL_NAME = 'EXPO_PUBLIC_SUPABASE_URL';
const KEY_NAME = 'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY';
const MISSING =
  'Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY; copy .env.example to .env';

type Storage = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

const get = jest.mocked(SecureStore.getItemAsync);
const set = jest.mocked(SecureStore.setItemAsync);
const remove = jest.mocked(SecureStore.deleteItemAsync);
const saved = { ...process.env };

// The module reads the environment when it is loaded, so each load needs a fresh registry.
function load(url: string | undefined, key: string | undefined) {
  for (const [name, value] of [
    [URL_NAME, url],
    [KEY_NAME, key],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  jest.isolateModules(() => void jest.requireActual('../../src/lib/supabase'));
}

function client() {
  load('http://127.0.0.1:54321', 'sb_publishable_test');
  const [url, key, options] = mockCreateClient.mock.calls[0] as [
    string,
    string,
    { auth: Record<string, unknown> & { storage: Storage } },
  ];
  return { url, key, options };
}

beforeEach(() => {
  jest.resetAllMocks();
  mockCreateClient.mockImplementation(() => ({ auth: mockAuth }));
});

afterAll(() => {
  process.env = saved;
});

it.each([
  ['the URL', undefined, 'key'],
  ['the key', 'http://127.0.0.1:54321', undefined],
  ['both', undefined, undefined],
  ['a key that is empty', 'http://127.0.0.1:54321', ''],
])('refuses to start without %s', (_name, url, key) => {
  expect(() => load(url, key)).toThrow(MISSING);
  expect(mockCreateClient).not.toHaveBeenCalled();
});

it('creates the client with the contract options', () => {
  const { url, key, options } = client();

  expect(url).toBe('http://127.0.0.1:54321');
  expect(key).toBe('sb_publishable_test');
  expect(options.auth).toMatchObject({
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  });
});

it('reads, writes and removes through SecureStore', async () => {
  const { storage } = client().options.auth;
  get.mockResolvedValue('value');

  await expect(storage.getItem('sb-127-auth-token')).resolves.toBe('value');
  await storage.setItem('sb-127-auth-token', 'next');
  await storage.removeItem('sb-127-auth-token');

  expect(get.mock.calls).toEqual([['sb-127-auth-token']]);
  expect(set.mock.calls).toEqual([['sb-127-auth-token', 'next']]);
  expect(remove.mock.calls).toEqual([['sb-127-auth-token']]);
});

it('deletes an unreadable value and returns null', async () => {
  const { storage } = client().options.auth;
  get.mockRejectedValue(new Error('invalidated key'));

  await expect(storage.getItem('sb-127-auth-token')).resolves.toBeNull();

  expect(remove.mock.calls).toEqual([['sb-127-auth-token']]);
});

it('does not hide write and remove errors', async () => {
  const { storage } = client().options.auth;
  set.mockRejectedValue(new Error('write failed'));
  remove.mockRejectedValue(new Error('remove failed'));

  await expect(storage.setItem('k', 'v')).rejects.toThrow('write failed');
  await expect(storage.removeItem('k')).rejects.toThrow('remove failed');
});

it('refreshes tokens only while the app is in the foreground', () => {
  let change: ((state: string) => void) | undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    change = listener as (state: string) => void;
    return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
  });
  client();

  change?.('active');
  expect(mockAuth.startAutoRefresh).toHaveBeenCalledTimes(1);
  expect(mockAuth.stopAutoRefresh).not.toHaveBeenCalled();
  change?.('background');
  change?.('inactive');
  expect(mockAuth.stopAutoRefresh).toHaveBeenCalledTimes(2);
});
