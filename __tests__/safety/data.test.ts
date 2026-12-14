// F3-4 criterion 15: the real safety data layer against the recording Supabase.
import * as data from '../../src/features/safety/data';
import * as rec from '../helpers/recordingSupabase';
import { refreshNotifications } from '../../src/features/notifications/data';

jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));
jest.mock('../../src/features/notifications/data', () => ({ refreshNotifications: jest.fn() }));

const ID = '0c1d2e3f-0000-4000-8000-000000000001';
const ME = '00000000-0000-4000-8000-000000000009';
const lastCalls = () => rec.calls.map((call) => [call.table, ...call.ops]);

beforeEach(() => {
  jest.mocked(refreshNotifications).mockClear();
  rec.reset();
  rec.fake.reset();
  rec.fake.emit('SIGNED_IN', { user: { id: ME } });
});
afterEach(() => jest.restoreAllMocks());

const writes = [
  ['reportContent', () => data.reportContent('post', ID, 'spam'), 'reports'],
  ['blockUser', () => data.blockUser(ID), 'rpc:set_blocking_for_session'],
  ['unblockUser', () => data.unblockUser(ID), 'rpc:set_blocking_for_session'],
] as const;

it('offers the six reasons of 6.2 in order', () => {
  expect(data.REPORT_REASONS).toEqual([
    { reason: 'not_sport', label: 'Bukan tentang olahraga' },
    { reason: 'spam', label: 'Spam atau penipuan' },
    { reason: 'harassment', label: 'Pelecehan atau ujaran kebencian' },
    { reason: 'sexual', label: 'Konten seksual' },
    { reason: 'dangerous', label: 'Kekerasan atau berbahaya' },
    { reason: 'other', label: 'Lainnya' },
  ]);
});

describe('queries', () => {
  it.each(['post', 'reply', 'story'] as const)(
    'reportContent(%s) inserts three columns without select',
    async (kind) => {
      expect(await data.reportContent(kind, ID, 'other')).toEqual({ error: null });
      expect(lastCalls()).toEqual([
        ['reports', ['insert', { target_kind: kind, target_id: ID, reason: 'other' }]],
      ]);
    },
  );

  it('blockUser sends the initiating identity to the guarded RPC', async () => {
    expect(await data.blockUser(ID)).toEqual({ error: null });
    expect(lastCalls()).toEqual([['rpc:set_blocking_for_session', ['rpc', { expected_user_id: ME, target_user_id: ID, blocking: true }]]]);
  });

  it('unblockUser deletes own row for that account; no row is success', async () => {
    rec.answer('rpc:set_blocking_for_session', { data: [] });

    expect(await data.unblockUser(ID)).toEqual({ error: null });
    expect(lastCalls()).toEqual([
      ['rpc:set_blocking_for_session', ['rpc', { expected_user_id: ME, target_user_id: ID, blocking: false }]],
    ]);
  });

  it('fetchBlockedUsers reads newest first, 200 rows, and skips rows without a username', async () => {
    rec.answer('blocks', {
      data: [
        { blocked_id: 'a', created_at: 't2', blocked: { username: 'sari' } },
        { blocked_id: 'b', created_at: 't1', blocked: [{ username: 'bima' }] },
        { blocked_id: 'c', created_at: 't0', blocked: null },
        { blocked_id: 'd', created_at: 't0', blocked: { username: '' } },
      ],
    });

    expect(await data.fetchBlockedUsers()).toEqual({
      users: [
        { userId: 'a', username: 'sari', blockedAt: 't2' },
        { userId: 'b', username: 'bima', blockedAt: 't1' },
      ],
      error: null,
    });
    expect(lastCalls()).toEqual([
      [
        'blocks',
        ['select', 'blocked_id, created_at, blocked:profiles!blocked_id(username)'],
        ['order', 'created_at', { ascending: false }],
        ['limit', 200],
      ],
    ]);
  });
});

describe('error map', () => {
  const failures = [
    ['status 0', { error: { message: 'offline' }, status: 0 }, 'network'],
    ['status 0 beats a code', { error: { code: '42501' }, status: 0 }, 'network'],
    ['23514', { error: { code: '23514' }, status: 400 }, 'invalid'],
    ['22P02', { error: { code: '22P02' }, status: 400 }, 'invalid'],
    ['42501', { error: { code: '42501' }, status: 403 }, 'not_found'],
    ['23503', { error: { code: '23503' }, status: 409 }, 'not_found'],
    ['23502', { error: { code: '23502' }, status: 400 }, 'not_found'],
    ['54000', { error: { code: '54000' }, status: 500 }, 'limited'],
    ['another code', { error: { code: 'XX000' }, status: 500 }, 'network'],
    ['no code', { error: { message: 'boom' }, status: 500 }, 'network'],
  ] as const;

  it.each(failures)('%s', async (_n, response, code) => {
    for (const [, run, table] of writes) {
      rec.answer(table, response);
      expect(await run()).toEqual({ error: code });
    }
    rec.answer('blocks', response);
    expect(await data.fetchBlockedUsers()).toEqual({ users: [], error: 'network' });
  });

  it('23505 is success for report and block', async () => {
    const duplicate = { error: { code: '23505' }, status: 409 };
    rec.answer('reports', duplicate);
    rec.answer('rpc:set_blocking_for_session', duplicate);

    expect((await data.reportContent('post', ID, 'spam')).error).toBeNull();
    expect((await data.blockUser(ID)).error).toBeNull();
  });
});
it.each([true, false])('maps session mismatch to network without invalidating the active cache (blocking: %s)', async (blocking) => {
  rec.answer('rpc:set_blocking_for_session', { error: { code: '42501', message: 'session_mismatch' }, status: 403 });
  expect(await (blocking ? data.blockUser(ID) : data.unblockUser(ID))).toEqual({ error: 'network' });
  expect(refreshNotifications).not.toHaveBeenCalled();
});
it('ignores an old-session block completion', async () => {
  const pending = data.blockUser(ID);
  rec.fake.emit('SIGNED_IN', { user: { id: ID } });
  expect(await pending).toEqual({ error: 'network' });
  expect(refreshNotifications).not.toHaveBeenCalled();
});

it('reports an account as kind "profile" and never looks up its author', async () => {
  expect(await data.reportContent('profile', ID, 'spam')).toEqual({ error: null });
  expect(lastCalls()).toEqual([
    ['reports', ['insert', { target_kind: 'profile', target_id: ID, reason: 'spam' }]],
  ]);
  rec.reset();

  expect(await data.fetchContentAuthor('profile', ID)).toBeNull();
  expect(rec.calls).toEqual([]);
});

describe('no request', () => {
  it.each([
    ['unknown kind', () => data.reportContent('account' as data.ReportKind, ID, 'spam'), 'invalid'],
    ['unknown reason', () => data.reportContent('post', ID, 'x' as data.ReportReason), 'invalid'],
    ['report id not a UUID', () => data.reportContent('post', 'p1', 'spam'), 'not_found'],
    ['block id not a UUID', () => data.blockUser('user-bima'), 'not_found'],
  ])('%s', async (_n, run, code) => {
    expect(await run()).toEqual({ error: code });
    expect(rec.calls).toEqual([]);
  });

  it('without a session everything is "network"', async () => {
    rec.fake.reset();

    for (const [, run] of writes) expect(await run()).toEqual({ error: 'network' });
    expect(await data.fetchBlockedUsers()).toEqual({ users: [], error: 'network' });
    expect(rec.calls).toEqual([]);
  });
});

it('never logs', async () => {
  const spies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((method) =>
    jest.spyOn(console, method),
  );
  rec.answer('reports', { error: { code: 'XX000' }, status: 500 });
  await data.reportContent('post', ID, 'spam');
  await data.blockUser(ID);
  await data.fetchBlockedUsers();
  spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
});

describe('fetchContentAuthor', () => {
  const embedded = { author_id: 'u1', author: { username: 'sari' } };
  const flat = { author_id: 'u1', author_username: 'sari' };
  const columns = {
    post: ['post_list', 'author_id, author_username', flat],
    story: ['story_list', 'author_id, author_username', flat],
    reply: ['replies', 'author_id, author:profiles!author_id(username)', embedded],
  } as const;

  it.each(['post', 'story', 'reply'] as const)('%s: reads its own table by id', async (kind) => {
    const [table, select, row] = columns[kind];
    rec.answer(table, { data: row });

    expect(await data.fetchContentAuthor(kind, ID)).toEqual({ userId: 'u1', username: 'sari' });
    expect(lastCalls()).toEqual([[table, ['select', select], ['eq', 'id', ID], ['maybeSingle']]]);
  });

  it('accepts the embedded profile as a one-item array', async () => {
    rec.answer('replies', { data: { author_id: 'u1', author: [{ username: 'sari' }] } });

    expect(await data.fetchContentAuthor('reply', ID)).toEqual({ userId: 'u1', username: 'sari' });
  });

  it.each([
    ['an error', 'post', { error: { code: '42501' }, status: 403 }],
    ['no row', 'post', { data: null }],
    ['an empty username', 'story', { data: { author_id: 'u1', author_username: '' } }],
    ['a hidden reply author', 'reply', { data: { author_id: 'u1', author: null } }],
  ] as const)('is null on %s', async (_n, kind, response) => {
    rec.answer(columns[kind][0], response);

    expect(await data.fetchContentAuthor(kind, ID)).toBeNull();
  });

  it('is null without a request for a bad id or without a session', async () => {
    expect(await data.fetchContentAuthor('post', 'p1')).toBeNull();
    rec.fake.reset();
    expect(await data.fetchContentAuthor('post', ID)).toBeNull();
    expect(rec.calls).toEqual([]);
  });

  it('fetchContentAuthorResult distinguishes network failures from not_found', async () => {
    rec.answer('messages', { error: { message: 'offline' }, status: 0 });
    expect(await data.fetchContentAuthorResult('message', ID)).toEqual({
      author: null,
      error: 'network',
    });

    rec.answer('messages', { error: { code: '42501' }, status: 403 });
    expect(await data.fetchContentAuthorResult('message', ID)).toEqual({
      author: null,
      error: 'not_found',
    });

    rec.answer('messages', { data: null });
    expect(await data.fetchContentAuthorResult('message', ID)).toEqual({
      author: null,
      error: 'not_found',
    });

    rec.answer('messages', { data: { author_id: 'u1', author: { username: 'sari' } } });
    const pending = data.fetchContentAuthorResult('message', ID);
    rec.fake.emit('SIGNED_IN', { user: { id: ID } });
    expect(await pending).toEqual({ author: null, error: 'network' });
  });
});
