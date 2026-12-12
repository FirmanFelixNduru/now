// F3-5 acceptance criteria 13 to 15 (docs/contracts/F3-5.md, sections 5.1, 5.2 and 10.2).
// The real data layer against a recording stand-in for the Supabase client.
import { File } from 'expo-file-system';

import * as community from '../../src/features/community/data';
import { uploadMedia } from '../../src/features/community/upload';
import * as data from '../../src/features/messages/data';
import { box, concat, filled } from '../helpers/mp4';
import * as rec from '../helpers/recordingSupabase';

jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));
jest.mock('expo-image-manipulator', () => {
  const image = { width: 800, height: 600, saveAsync: jest.fn() };
  const context = { resize: jest.fn(), renderAsync: jest.fn() };
  return {
    SaveFormat: { JPEG: 'jpeg' },
    ImageManipulator: { manipulate: () => context },
    __image: image,
    __context: context,
  };
});

const mm = jest.requireMock('expo-image-manipulator');
const PEER = '0c1d2e3f-0000-4000-8000-0000000000aa';
const MSG = '0c1d2e3f-0000-4000-8000-000000000001';
const KEY = 'abc123def456';
// As PostgREST sends it, with microseconds a Date would drop.
const RAW = '2026-12-12T01:02:03.123456+00:00';
const COLUMNS =
  'id, sender_id, client_key, text, media_kind, media_path, thumb_path, media_width, media_height, media_duration_ms, created_at';
const INSERT_KEYS = [
  'client_key',
  'media_duration_ms',
  'media_height',
  'media_kind',
  'media_path',
  'media_width',
  'recipient_id',
  'text',
  'thumb_path',
];
const CONSOLE = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;

let n = 0;
let me = '';
const signIn = () => {
  me = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  rec.fake.emit('SIGNED_IN', { user: { id: me } });
};

const row = (over: Record<string, unknown> = {}) => ({
  id: MSG,
  sender_id: PEER,
  client_key: KEY,
  text: 'Halo',
  media_kind: null,
  media_path: null,
  thumb_path: null,
  media_width: null,
  media_height: null,
  media_duration_ms: null,
  created_at: RAW,
  ...over,
});
const lastCalls = () => rec.calls.map((call) => [call.table, ...call.ops]);
const draft = (over: Partial<Parameters<typeof data.sendMessage>[0]> = {}) => ({
  peerId: PEER,
  clientKey: KEY,
  text: 'Halo',
  media: null,
  ...over,
});
const photo = { kind: 'photo', uri: 'file:///p.heic', width: 10, height: 10 } as const;
const video = (uri = 'file:///v.mp4', thumbnailUri: string | null = 'file:///t.jpg') =>
  ({ kind: 'video', uri, durationMs: 9000, thumbnailUri }) as const;
const inserted = () => rec.calls[0].ops[0][1] as Record<string, unknown>;
// What the installed storage-js reports for an existing object: see the API check (criterion 24).
const duplicate = { data: null, error: { status: 400, statusCode: '409' } };

let logs: jest.SpyInstance[];

beforeEach(() => {
  rec.reset();
  rec.fake.reset();
  process.env.EXPO_PUBLIC_SUPABASE_URL = rec.BASE;
  signIn();
  jest.mocked(File).mockReset().mockImplementation((() => ({
    size: 100,
    bytes: async () =>
      concat(box('ftyp'), box('moov', box('udta', filled(4, 1))), box('mdat', filled(4, 2))),
  })) as never);
  mm.__context.resize.mockReset().mockReturnValue(mm.__context);
  mm.__context.renderAsync.mockReset().mockResolvedValue(mm.__image);
  mm.__image.saveAsync
    .mockReset()
    .mockResolvedValue({ uri: 'file:///out.jpg', width: 800, height: 600 });
  logs = CONSOLE.map((name) => jest.spyOn(console, name).mockImplementation(() => {}));
});
afterEach(() => {
  for (const log of logs) expect(log).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

describe('fetchThreads', () => {
  const thread = (over: Record<string, unknown> = {}) => ({
    peer_id: PEER,
    peer_username: 'raka.run',
    peer_display_name: 'Raka',
    peer_labels: ['coach'],
    last_id: MSG,
    last_sender_id: PEER,
    last_text: 'Halo',
    last_media_kind: null,
    last_at: RAW,
    unread_count: 2,
    ...over,
  });

  it('reads dm_threads newest first, 50 rows, and maps every column', async () => {
    rec.answer('dm_threads', {
      data: [
        thread(),
        thread({ peer_id: 'x', last_sender_id: me, last_media_kind: 'video', unread_count: 0 }),
      ],
    });

    const { threads, error } = await data.fetchThreads();

    expect(error).toBeNull();
    expect(lastCalls()).toEqual([
      ['dm_threads', ['select', '*'], ['order', 'last_at', { ascending: false }], ['limit', 50]],
    ]);
    expect(threads[0]).toEqual({
      peerId: PEER,
      peerUsername: 'raka.run',
      peerDisplayName: 'Raka',
      peerLabels: ['coach'],
      lastText: 'Halo',
      lastMediaKind: null,
      lastMine: false,
      lastAt: RAW,
      unreadCount: 2,
    });
    expect(threads[1]).toMatchObject({ lastMine: true, lastMediaKind: 'video', unreadCount: 0 });
  });

  it('drops rows without a peer id or username', async () => {
    rec.answer('dm_threads', {
      data: [thread({ peer_id: null }), thread({ peer_username: null }), thread()],
    });

    expect((await data.fetchThreads()).threads).toHaveLength(1);
  });

  it.each([
    ['an error', { error: { message: 'x' }, status: 500 }],
    ['no rows array', { data: null }],
  ])('reports network on %s', async (_n, response) => {
    rec.answer('dm_threads', response);

    expect(await data.fetchThreads()).toEqual({ threads: [], error: 'network' });
  });
});

describe('fetchUnreadCount and markRead', () => {
  it('calls dm_unread_count', async () => {
    rec.answer('rpc:dm_unread_count', { data: 7 });

    expect(await data.fetchUnreadCount()).toEqual({ count: 7, error: null });
    expect(lastCalls()).toEqual([['rpc:dm_unread_count', ['rpc']]]);
  });

  it.each([null, '3', {}])('reads %p as 0', async (value) => {
    rec.answer('rpc:dm_unread_count', { data: value });

    expect(await data.fetchUnreadCount()).toEqual({ count: 0, error: null });
  });

  it('reports network on an rpc error', async () => {
    rec.answer('rpc:dm_unread_count', { error: { code: '42501' }, status: 403 });
    rec.answer('rpc:mark_dm_read', { error: { code: '42501' }, status: 403 });

    expect(await data.fetchUnreadCount()).toEqual({ count: 0, error: 'network' });
    expect(await data.markRead(PEER, RAW)).toEqual({ error: 'network' });
  });

  it('calls mark_dm_read with the peer and the timestamp', async () => {
    expect(await data.markRead(PEER, RAW)).toEqual({ error: null });
    expect(lastCalls()).toEqual([['rpc:mark_dm_read', ['rpc', { p_peer: PEER, p_until: RAW }]]]);
  });
});

describe('fetchMessages', () => {
  const pair = () => [
    ['select', COLUMNS],
    ['in', 'sender_id', [me, PEER]],
    ['in', 'recipient_id', [me, PEER]],
  ];
  const order = (ascending: boolean) => [
    ['order', 'created_at', { ascending }],
    ['order', 'id', { ascending }],
    ['limit', 50],
  ];

  it('reads the latest page of the pair and returns it oldest first', async () => {
    rec.answer('messages', {
      data: [row({ id: 'b', sender_id: me, created_at: '2' }), row({ id: 'a', created_at: '1' })],
    });

    const { messages, error } = await data.fetchMessages(PEER);

    expect(error).toBeNull();
    expect(lastCalls()).toEqual([['messages', ...pair(), ...order(false)]]);
    expect(messages.map((item) => [item.id, item.mine])).toEqual([
      ['a', false],
      ['b', true],
    ]);
  });

  it('asks "before" with lte, newest first', async () => {
    rec.answer('messages', { data: [] });

    await data.fetchMessages(PEER, { before: RAW });

    expect(lastCalls()).toEqual([
      ['messages', ...pair(), ['lte', 'created_at', RAW], ...order(false)],
    ]);
  });

  it('asks "after" with gte, oldest first, and keeps that order', async () => {
    rec.answer('messages', { data: [row({ id: 'a' }), row({ id: 'b' })] });

    const { messages } = await data.fetchMessages(PEER, { after: RAW });

    expect(lastCalls()).toEqual([['messages', ...pair(), ['gte', 'created_at', RAW], ...order(true)]]);
    expect(messages.map((item) => item.id)).toEqual(['a', 'b']);
  });

  // "Syarat persetujuan": the server string is passed on unchanged, never through Date.
  it('passes a createdAt with microseconds unchanged to mark_dm_read, lte and gte', async () => {
    rec.answer('messages', { data: [row()] });
    const [message] = (await data.fetchMessages(PEER)).messages;
    expect(message.createdAt).toBe(RAW);
    expect(new Date(RAW).toISOString()).not.toContain('123456');

    await data.markRead(PEER, message.createdAt);
    await data.fetchMessages(PEER, { before: message.createdAt });
    await data.fetchMessages(PEER, { after: message.createdAt });

    expect(rec.calls[1].ops[0]).toEqual(['rpc', { p_peer: PEER, p_until: RAW }]);
    expect(rec.calls[2].ops).toContainEqual(['lte', 'created_at', RAW]);
    expect(rec.calls[3].ops).toContainEqual(['gte', 'created_at', RAW]);
  });

  it('signs media in the "dm" bucket in one call', async () => {
    const path = `${PEER}/${KEY}`;
    rec.answer('messages', {
      data: [
        row({ media_kind: 'video', media_path: `${path}.mp4`, thumb_path: `${path}_t.jpg` }),
        row({
          id: 'p',
          media_kind: 'photo',
          media_path: `${PEER}/other000.jpg`,
          media_width: 4,
          media_height: 3,
        }),
      ],
    });

    const { messages } = await data.fetchMessages(PEER);

    expect(rec.buckets).toEqual(['dm']);
    expect(rec.storage.createSignedUrls).toHaveBeenCalledTimes(1);
    expect(messages[1].media).toMatchObject({
      kind: 'video',
      uri: rec.signedUrl(`${path}.mp4`, 'dm'),
      thumbnailUri: rec.signedUrl(`${path}_t.jpg`, 'dm'),
    });
    expect(messages[0].media).toMatchObject({ kind: 'photo', width: 4, height: 3 });
    expect(community.isTrustedMediaUri(messages[1].media!.uri!)).toBe(true);
  });

  it('makes no request for a peer that is not a UUID', async () => {
    expect(await data.fetchMessages('user-raka.run')).toEqual({ messages: [], error: null });
    expect(rec.calls).toEqual([]);
  });

  it('reports network on an error', async () => {
    rec.answer('messages', { error: { message: 'x' }, status: 0 });

    expect(await data.fetchMessages(PEER)).toEqual({ messages: [], error: 'network' });
  });
});

it('makes no request without a session', async () => {
  rec.fake.emit('SIGNED_OUT', null);

  expect(await data.fetchThreads()).toEqual({ threads: [], error: 'network' });
  expect(await data.fetchUnreadCount()).toEqual({ count: 0, error: 'network' });
  expect(await data.fetchMessages(PEER)).toEqual({ messages: [], error: 'network' });
  expect(await data.sendMessage(draft())).toEqual({ message: null, error: 'network' });
  expect(await data.markRead(PEER, RAW)).toEqual({ error: 'network' });
  expect(rec.calls).toEqual([]);
  expect(rec.buckets).toEqual([]);
});

describe('sendMessage', () => {
  it('inserts trimmed text without any server column and returns the stored row', async () => {
    rec.answer('messages', { data: row({ sender_id: me, text: 'Halo' }) });

    const { message, error } = await data.sendMessage(draft({ text: '  Halo  ' }));

    expect(error).toBeNull();
    expect(message).toMatchObject({ id: MSG, mine: true, createdAt: RAW, media: null });
    expect(rec.calls[0].ops.slice(1)).toEqual([['select', COLUMNS], ['single']]);
    expect(Object.keys(inserted()).sort()).toEqual(INSERT_KEYS);
    expect(inserted()).toMatchObject({
      client_key: KEY,
      recipient_id: PEER,
      text: 'Halo',
      media_kind: null,
      media_path: null,
      thumb_path: null,
    });
    expect(rec.storage.upload).not.toHaveBeenCalled();
  });

  it.each([
    ['a peer that is not a UUID', draft({ peerId: 'user-raka.run' }), 'not_found'],
    ['empty text', draft({ text: '   ' }), 'invalid'],
    ['501 characters', draft({ text: 'a'.repeat(501) }), 'invalid'],
  ] as const)('makes no request for %s', async (_n, input, error) => {
    expect(await data.sendMessage(input)).toEqual({ message: null, error });
    expect(rec.calls).toEqual([]);
    expect(rec.storage.upload).not.toHaveBeenCalled();
  });

  it('accepts 500 characters', async () => {
    rec.answer('messages', { data: row() });

    expect((await data.sendMessage(draft({ text: 'a'.repeat(500) }))).error).toBeNull();
  });

  it('uploads a photo to dm under <me>/<key> before inserting, and keeps the local media', async () => {
    rec.answer('messages', { data: row({ sender_id: me }) });

    const { message } = await data.sendMessage(draft({ text: '', media: photo }));

    expect(rec.events).toEqual(['upload', 'insert:messages']);
    expect(rec.buckets).toEqual(['dm']);
    expect(rec.storage.upload.mock.calls[0][0]).toBe(`${me}/${KEY}.jpg`);
    expect(inserted()).toMatchObject({
      media_kind: 'photo',
      media_path: `${me}/${KEY}.jpg`,
      thumb_path: null,
      media_width: 800,
      media_height: 600,
    });
    expect(message?.media).toEqual(photo);
  });

  it.each([
    ['status 413', { status: 413 }, 'invalid'],
    ['statusCode "415"', { status: 400, statusCode: '415' }, 'invalid'],
    ['status 500', { status: 500 }, 'network'],
  ])('maps an upload failure with %s to %s without inserting', async (_n, failure, error) => {
    rec.storage.upload.mockResolvedValue({ data: null, error: failure });

    expect(await data.sendMessage(draft({ media: photo }))).toEqual({ message: null, error });
    expect(rec.calls).toEqual([]);
  });

  it('reports invalid for a video that cannot be cleaned', async () => {
    jest.mocked(File).mockImplementation((() => ({
      size: 8,
      bytes: async () => box('ftyp'),
    })) as never);

    expect(await data.sendMessage(draft({ media: video() }))).toEqual({
      message: null,
      error: 'invalid',
    });
    expect(rec.storage.upload).not.toHaveBeenCalled();
  });

  it.each([
    ['status 0 (offline or timeout)', { code: '' }, 0, 'network'],
    ['23514', { code: '23514' }, 400, 'invalid'],
    ['22001', { code: '22001' }, 400, 'invalid'],
    ['42501', { code: '42501' }, 403, 'not_found'],
    ['23503', { code: '23503' }, 409, 'not_found'],
    ['23502', { code: '23502' }, 400, 'not_found'],
    ['54000', { code: '54000' }, 400, 'limited'],
    ['an unknown code', { code: 'XX000' }, 500, 'network'],
    ['no code', {}, 500, 'network'],
  ])('maps %s to its error', async (_n, failure, status, error) => {
    rec.answer('messages', { error: failure, status });

    expect(await data.sendMessage(draft())).toEqual({ message: null, error });
  });

  it('reads the stored row by client_key after 23505 and counts that as sent', async () => {
    rec.answer(
      'messages',
      { error: { code: '23505' }, status: 409 },
      { data: row({ sender_id: me }) },
    );

    const { message, error } = await data.sendMessage(draft());

    expect(error).toBeNull();
    expect(message).toMatchObject({ id: MSG, clientKey: KEY, mine: true });
    expect(lastCalls()[1]).toEqual([
      'messages',
      ['select', COLUMNS],
      ['eq', 'sender_id', me],
      ['eq', 'client_key', KEY],
      ['single'],
    ]);
  });

  it('reports network when the stored row cannot be read after 23505', async () => {
    rec.answer(
      'messages',
      { error: { code: '23505' }, status: 409 },
      { error: { code: 'PGRST116' }, status: 406 },
    );

    expect(await data.sendMessage(draft())).toEqual({ message: null, error: 'network' });
  });

  // Criterion 24 on the client side: files exist from the first attempt, the row too.
  it('resends a stored media message: upload 409 and insert 23505 end as sent', async () => {
    rec.storage.upload.mockResolvedValue(duplicate);
    rec.answer(
      'messages',
      { error: { code: '23505' }, status: 409 },
      { data: row({ sender_id: me, media_kind: 'video', media_path: `${me}/${KEY}.mp4` }) },
    );

    const { message, error } = await data.sendMessage(draft({ text: '', media: video() }));

    expect(error).toBeNull();
    expect(message?.media).toEqual(video());
    expect(inserted()).toMatchObject({
      media_path: `${me}/${KEY}.mp4`,
      thumb_path: `${me}/${KEY}_t.jpg`,
    });
  });
});

describe('fetchReceivedReportable', () => {
  it('calls received_reportable and keeps only rows with both ids', async () => {
    rec.answer('rpc:received_reportable', {
      data: [
        { peer_id: PEER, message_id: MSG },
        { peer_id: PEER, message_id: null },
        { message_id: MSG },
      ],
    });

    expect(await data.fetchReceivedReportable()).toEqual({
      messages: [{ peerId: PEER, messageId: MSG }],
      error: null,
    });
    expect(lastCalls()).toEqual([['rpc:received_reportable', ['rpc']]]);
  });

  it.each([
    ['an error', { error: { code: '42501' }, status: 403 }],
    ['no rows array', { data: null }],
  ])('reports network on %s', async (_n, response) => {
    rec.answer('rpc:received_reportable', response);

    expect(await data.fetchReceivedReportable()).toEqual({ messages: [], error: 'network' });
  });

  it('makes no request without a session', async () => {
    rec.fake.emit('SIGNED_OUT', null);

    expect(await data.fetchReceivedReportable()).toEqual({ messages: [], error: 'network' });
    expect(rec.calls).toEqual([]);
  });
});

describe('fetchHiddenReportable', () => {
  it('calls hidden_reportable and returns the message ids', async () => {
    rec.answer('rpc:hidden_reportable', { data: [{ message_id: MSG }, { message_id: null }] });

    expect(await data.fetchHiddenReportable()).toEqual({ messageIds: [MSG], error: null });
    expect(lastCalls()).toEqual([['rpc:hidden_reportable', ['rpc']]]);
  });

  it('reports network on an rpc error and makes no request without a session', async () => {
    rec.answer('rpc:hidden_reportable', { error: { code: '42501' }, status: 403 });
    expect(await data.fetchHiddenReportable()).toEqual({ messageIds: [], error: 'network' });

    rec.fake.emit('SIGNED_OUT', null);
    expect(await data.fetchHiddenReportable()).toEqual({ messageIds: [], error: 'network' });
    expect(rec.calls).toHaveLength(1);
  });
});

describe('newClientKey', () => {
  it('matches the database rule and does not repeat in 1000 calls', () => {
    const keys = Array.from({ length: 1000 }, data.newClientKey);

    for (const key of keys) expect(key).toMatch(/^[a-z0-9]{8,32}$/);
    expect(new Set(keys).size).toBe(1000);
  });
});

describe('uploadMedia with a "dm" target', () => {
  const target = () => ({ bucket: 'dm' as const, base: `${me}/${KEY}` });
  const paths = () => rec.storage.upload.mock.calls.map((call) => call[0]);

  it.each([
    ['.mp4', 'file:///v.mp4', '.mp4'],
    ['.mov', 'file:///v.MOV', '.mov'],
  ])('names a %s video and its preview after the base', async (_n, uri, ext) => {
    const { stored } = await uploadMedia(video(uri), target());

    expect(rec.buckets).toEqual(['dm']);
    expect(paths()).toEqual([`${me}/${KEY}${ext}`, `${me}/${KEY}_t.jpg`]);
    expect(stored).toMatchObject({
      path: `${me}/${KEY}${ext}`,
      thumbPath: `${me}/${KEY}_t.jpg`,
    });
  });

  it.each([
    ['statusCode 409 in the body', duplicate.error],
    ['status 409', { status: 409 }],
  ])('treats %s as uploaded, preview included', async (_n, failure) => {
    rec.storage.upload.mockResolvedValue({ data: null, error: failure });

    const { stored, error } = await uploadMedia(video(), target());

    expect(error).toBeNull();
    expect(stored).toMatchObject({
      path: `${me}/${KEY}.mp4`,
      thumbPath: `${me}/${KEY}_t.jpg`,
    });
  });

  it('keeps 409 a failure without a target', async () => {
    rec.storage.upload.mockResolvedValue(duplicate);

    expect(await uploadMedia(photo)).toEqual({ stored: null, error: 'network' });
    expect(rec.buckets).toEqual(['media']);
  });

  it('does not swallow other failures with a target', async () => {
    rec.storage.upload.mockResolvedValue({
      data: null,
      error: { status: 400, statusCode: '403' },
    });

    expect(await uploadMedia(photo, target())).toEqual({ stored: null, error: 'network' });
  });
});

describe('signMedia', () => {
  it('uses the given bucket and caches per bucket', async () => {
    const dm = await community.signMedia('dm', ['u/a.jpg']);
    const media = await community.signMedia('media', ['u/a.jpg']);
    const again = await community.signMedia('dm', ['u/a.jpg']);

    expect(rec.buckets).toEqual(['dm', 'media']);
    expect(dm.get('u/a.jpg')).toBe(rec.signedUrl('u/a.jpg', 'dm'));
    expect(media.get('u/a.jpg')).toBe(rec.signedUrl('u/a.jpg', 'media'));
    expect(again.get('u/a.jpg')).toBe(rec.signedUrl('u/a.jpg', 'dm'));
  });

  it('does not hand one account the cached URL of another', async () => {
    await community.signMedia('dm', ['u/a.jpg']);
    signIn();
    await community.signMedia('dm', ['u/a.jpg']);

    expect(rec.storage.createSignedUrls).toHaveBeenCalledTimes(2);
  });

  it('signs nothing without a session', async () => {
    rec.fake.emit('SIGNED_OUT', null);

    expect((await community.signMedia('dm', ['u/a.jpg'])).size).toBe(0);
    expect(rec.storage.createSignedUrls).not.toHaveBeenCalled();
  });
});

it.each([
  [`${rec.BASE}/storage/v1/object/sign/dm/u/a.jpg?token=t`, true],
  [`${rec.BASE}/storage/v1/object/public/dm/u/a.jpg`, false],
  [`${rec.BASE}/storage/v1/object/authenticated/dm/u/a.jpg`, false],
  [`${rec.BASE}/storage/v1/object/sign/dmx/u/a.jpg`, false],
  [`${rec.BASE}.evil.test/storage/v1/object/sign/dm/u/a.jpg`, false],
])('isTrustedMediaUri(%s) is %s', (uri, trusted) => {
  expect(community.isTrustedMediaUri(uri)).toBe(trusted);
});
