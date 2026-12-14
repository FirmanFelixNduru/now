// F4-1 criterion 10: the real search data layer against the recording Supabase.
import * as data from '../../src/features/search/data';
import * as rec from '../helpers/recordingSupabase';

jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));

const ME = '00000000-0000-4000-8000-000000000009';
const COLUMNS = 'id, username, display_name, bio, labels, sports, followed_by_me, blocked_by_me';
const ROW = {
  id: 'a',
  username: 'raka.run',
  display_name: 'Raka Pratama',
  bio: 'Halo',
  labels: ['partner', 'admin', 'coach'],
  sports: ['yoga', 'chess', 'running'],
  followed_by_me: true,
  blocked_by_me: false,
};
const CARD = {
  id: 'a',
  username: 'raka.run',
  displayName: 'Raka Pratama',
  labels: ['coach', 'partner'],
  sports: ['running', 'yoga'],
  following: true,
  blockedByMe: false,
};
const recorded = () => rec.calls.map((call) => [call.table, ...call.ops]);
const offline = { profiles: [], error: 'network' };

let logs: jest.SpyInstance[];
beforeEach(() => {
  rec.reset();
  rec.fake.reset();
  rec.fake.emit('SIGNED_IN', { user: { id: ME } });
  logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m));
});
afterEach(() => {
  logs.forEach((log) => expect(log).not.toHaveBeenCalled());
  jest.restoreAllMocks();
});

it('exports the limits of 3.1', () => {
  expect([data.SEARCH_MIN, data.SEARCH_MAX, data.SEARCH_DEBOUNCE_MS]).toEqual([2, 50, 300]);
});

describe('normalizeQuery', () => {
  it.each([
    ['  raka  ', 'raka'],
    ['@raka', 'raka'],
    [' @ raka ', 'raka'],
    ['@@raka', '@raka'],
    ['ra', 'ra'],
    ['a'.repeat(50), 'a'.repeat(50)],
    [` @${'a'.repeat(50)} `, 'a'.repeat(50)],
    ['%_\\', '%_\\'],
    ['r', null],
    ['', null],
    ['   ', null],
    ['@', null],
    ['@r', null],
    ['a'.repeat(51), null],
    // One emoji is one character, as char_length counts it on the server.
    ['\u{1F3C3}', null],
  ])('turns %j into %j', (raw, expected) => {
    expect(data.normalizeQuery(raw)).toBe(expected);
  });
});

describe('fetchProfilePicks', () => {
  it('calls profile_picks and maps the rows without bio', async () => {
    rec.answer('rpc:profile_picks', { data: [ROW] });

    expect(await data.fetchProfilePicks()).toEqual({ profiles: [CARD], error: null });
    expect(recorded()).toEqual([['rpc:profile_picks', ['rpc']]]);
  });

  it.each([
    ['an error', { error: { code: '42501' }, status: 403 }],
    ['a failed request', { error: { message: 'x' }, status: 0 }],
    ['no array', { data: null }],
  ])('returns network for %s', async (_n, response) => {
    rec.answer('rpc:profile_picks', response);

    expect(await data.fetchProfilePicks()).toEqual(offline);
  });
});

describe('searchProfiles', () => {
  it('sends the normalized word as an RPC parameter', async () => {
    rec.answer('rpc:search_profiles', { data: [ROW] });

    expect(await data.searchProfiles('  @Raka, or=(1) ')).toEqual({
      profiles: [CARD],
      error: null,
    });
    expect(recorded()).toEqual([['rpc:search_profiles', ['rpc', { p_query: 'Raka, or=(1)' }]]]);
  });

  it.each(['', 'r', '@r', '  ', 'a'.repeat(51)])('makes no request for %j', async (query) => {
    expect(await data.searchProfiles(query)).toEqual({ profiles: [], error: null });
    expect(recorded()).toEqual([]);
  });

  it.each([
    ['an error', { error: { code: 'PGRST202' }, status: 404 }],
    ['no array', { data: {} }],
  ])('returns network for %s', async (_n, response) => {
    rec.answer('rpc:search_profiles', response);

    expect(await data.searchProfiles('raka')).toEqual(offline);
  });
});

describe('fetchProfile', () => {
  it('reads one profile_card row by the lower-cased username', async () => {
    rec.answer('profile_card', { data: ROW });

    expect(await data.fetchProfile('Raka.RUN')).toEqual({
      profile: { ...CARD, bio: 'Halo' },
      error: null,
    });
    expect(recorded()).toEqual([
      ['profile_card', ['select', COLUMNS], ['eq', 'username', 'raka.run'], ['maybeSingle']],
    ]);
  });

  it.each(['', 'ab', 'a'.repeat(31), 'raka run', 'raka%', '../x', 'a,b.c', 'raka\n'])(
    'answers not_found for %j without a request',
    async (username) => {
      expect(await data.fetchProfile(username)).toEqual({ profile: null, error: 'not_found' });
      expect(recorded()).toEqual([]);
    },
  );

  it.each([
    ['no row', { data: null }, 'not_found'],
    ['a row without id', { data: { ...ROW, id: null } }, 'not_found'],
    ['an error', { error: { code: '42501' }, status: 403 }, 'network'],
  ])('maps %s', async (_n, response, error) => {
    rec.answer('profile_card', response);

    expect(await data.fetchProfile('raka.run')).toEqual({ profile: null, error });
  });

  it('turns an empty bio into null', async () => {
    rec.answer('profile_card', { data: { ...ROW, bio: '' } });

    expect((await data.fetchProfile('raka.run')).profile?.bio).toBeNull();
  });
});

it('drops rows without id or username, and foreign labels and sports', async () => {
  rec.answer('rpc:search_profiles', {
    data: [
      { ...ROW, id: '' },
      { ...ROW, username: null },
      { id: 'b', username: 'polos', labels: null, sports: 'running', followed_by_me: 'true' },
    ],
  });

  expect(await data.searchProfiles('polos')).toEqual({
    profiles: [
      {
        id: 'b',
        username: 'polos',
        displayName: '',
        labels: [],
        sports: [],
        following: false,
        blockedByMe: false,
      },
    ],
    error: null,
  });
});

it('makes no request without a session', async () => {
  rec.fake.reset();

  expect(await data.fetchProfilePicks()).toEqual(offline);
  expect(await data.searchProfiles('raka')).toEqual(offline);
  expect(await data.fetchProfile('raka.run')).toEqual({ profile: null, error: 'network' });
  expect(recorded()).toEqual([]);
});

describe('timeout, abort and session isolation', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('bounds a hanging read to SEARCH_TIMEOUT_MS, aborts the query signal, and drops late data', async () => {
    jest.useFakeTimers();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    rec.answer('rpc:search_profiles', { data: [ROW], gate });

    const pending = data.searchProfiles('raka');
    await jest.advanceTimersByTimeAsync(data.SEARCH_TIMEOUT_MS - 1);
    expect(rec.signals).toHaveLength(1);
    expect(rec.signals[0]!.aborted).toBe(false);

    await jest.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual(offline);
    expect(rec.signals[0]!.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);

    // Late resolution after timeout must not throw or leak.
    release();
    await Promise.resolve();
  });

  it('bounds fetchProfilePicks and fetchProfile to SEARCH_TIMEOUT_MS as well', async () => {
    jest.useFakeTimers();
    const never = new Promise<void>(() => {});
    rec.answer('rpc:profile_picks', { data: [ROW], gate: never });
    rec.answer('profile_card', { data: ROW, gate: never });

    const picksPending = data.fetchProfilePicks();
    const profilePending = data.fetchProfile('raka.run');
    await jest.advanceTimersByTimeAsync(data.SEARCH_TIMEOUT_MS);

    expect(await picksPending).toEqual(offline);
    expect(await profilePending).toEqual({ profile: null, error: 'network' });
    expect(rec.signals).toHaveLength(2);
    expect(rec.signals.every((s) => s.aborted)).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('skips the request when caller signal is already aborted and cancels mid-flight on abort', async () => {
    jest.useFakeTimers();
    const already = new AbortController();
    already.abort();
    expect(await data.searchProfiles('raka', { signal: already.signal })).toEqual(offline);
    expect(recorded()).toEqual([]);

    const caller = new AbortController();
    rec.answer('rpc:search_profiles', { data: [ROW], gate: new Promise<void>(() => {}) });
    const pending = data.searchProfiles('raka', { signal: caller.signal });
    await Promise.resolve();
    caller.abort();

    expect(await pending).toEqual(offline);
    expect(rec.signals[0]!.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('never starts the Supabase query when caller aborts synchronously before the microtask runs', async () => {
    jest.useFakeTimers();
    const caller = new AbortController();
    const pending = data.searchProfiles('raka', { signal: caller.signal });
    caller.abort();

    expect(await pending).toEqual(offline);
    await Promise.resolve();
    expect(recorded()).toEqual([]);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('aborts immediately and discards results when the signed-in account changes in flight', async () => {
    jest.useFakeTimers();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    rec.answer('rpc:search_profiles', { data: [ROW], gate });

    const pending = data.searchProfiles('raka');
    await Promise.resolve();

    // Switch from ME to another account before the RPC settles.
    rec.fake.emit('SIGNED_IN', { user: { id: '00000000-0000-4000-8000-000000000099' } });
    expect(await pending).toEqual(offline);
    expect(rec.signals[0]!.aborted).toBe(true);
    expect(jest.getTimerCount()).toBe(0);

    release();
    await Promise.resolve();
  });
});
