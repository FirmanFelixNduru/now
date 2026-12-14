// F3-3 acceptance criteria 13 to 16 (docs/contracts/F3-3.md, sections 5.1 and 10.2).
// The real data layer against a recording stand-in for the Supabase client.
import { File } from 'expo-file-system';

import * as data from '../../src/features/community/data';
import * as rec from '../helpers/recordingSupabase';
import { box, concat, filled } from '../helpers/mp4';

jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));
jest.mock('expo-image-manipulator', () => {
  const image = { width: 800, height: 600, saveAsync: jest.fn() };
  const context = { resize: jest.fn(), renderAsync: jest.fn() };
  return { SaveFormat: { JPEG: 'jpeg' }, ImageManipulator: { manipulate: () => context }, __image: image, __context: context };
});

const mm = jest.requireMock('expo-image-manipulator');
const POST = '0c1d2e3f-0000-4000-8000-000000000001';
const OTHER = '0c1d2e3f-0000-4000-8000-000000000002';
const PATH = /^[0-9a-f-]{36}\/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$/;
const CONSOLE = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
const SERVER_COLUMNS = ['id', 'author_id', 'like_count', 'reply_count', 'created_at', 'expires_at', 'recipient_id'];
const REPLY_COLUMNS =
  'id, post_id, author_id, text, created_at, author:profiles!author_id(username, account_labels(label))';

let n = 0;
let uid = '';
const signIn = (id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`) => {
  uid = id;
  rec.fake.emit('SIGNED_IN', { user: { id } });
};
it.each([true, false])('uses the session guard for notification follow actions (following: %s)', async (following) => {
  expect(await data.setFollowingAuthor(OTHER, following, uid)).toEqual({ error: null });
  expect(rec.calls).toEqual([{ table: 'rpc:set_following_for_session', ops: [['rpc', {
    expected_user_id: uid, target_user_id: OTHER, following,
  }]] }]);
});
it('does not send a follow action for a mismatched initiating identity', async () => {
  expect(await data.setFollowingAuthor(OTHER, true, OTHER)).toEqual({ error: 'network' });
  expect(rec.calls).toEqual([]);
});
it('maps a server session mismatch to network', async () => {
  rec.answer('rpc:set_following_for_session', { error: { code: '42501', message: 'session_mismatch' }, status: 403 });
  expect(await data.setFollowingAuthor(OTHER, true, uid)).toEqual({ error: 'network' });
});

const row = (over: Record<string, unknown> = {}) => ({
  id: POST,
  author_id: 'author-1',
  author_username: 'raka.run',
  text: 'Halo',
  created_at: '2026-12-12T01:00:00Z',
  like_count: 2,
  liked_by_me: true,
  following_author: true,
  reply_count: 1,
  media_kind: null,
  media_path: null,
  thumb_path: null,
  ...over,
});
const photoRow = (path: string) => row({ media_kind: 'photo', media_path: path, media_width: 640, media_height: 480 });
const lastCalls = () => rec.calls.map((call) => [call.table, ...call.ops]);
const ordering = [['order', 'created_at', { ascending: false }], ['order', 'id', { ascending: false }]];
const pinned = ['setHeader', 'Authorization', 'Bearer test-token'];
const ascending = [['order', 'created_at', { ascending: true }], ['order', 'id', { ascending: true }]];

beforeEach(() => {
  rec.reset();
  rec.fake.reset();
  process.env.EXPO_PUBLIC_SUPABASE_URL = rec.BASE;
  signIn();
  jest.mocked(File).mockReset().mockImplementation((() => ({
    size: 100,
    bytes: async () => concat(box('ftyp'), box('moov', box('udta', filled(4, 1))), box('mdat', filled(4, 2))),
  })) as never);
  mm.__context.resize.mockReset().mockReturnValue(mm.__context);
  mm.__context.renderAsync.mockReset().mockResolvedValue(mm.__image);
  mm.__image.saveAsync.mockReset().mockResolvedValue({ uri: 'file:///out.jpg', width: 640, height: 480 });
});
afterEach(() => jest.restoreAllMocks());

describe('criterion 13: queries', () => {
  it('fetchFeed requests one extra row in newest-first order', async () => {
    rec.answer('post_list', { data: [row()] });

    const { posts, error } = await data.fetchFeed();

    expect(error).toBeNull();
    expect(lastCalls()).toEqual([['post_list', ['select', '*'], ...ordering, ['limit', 51], pinned]]);
    expect(posts[0]).toEqual({
      id: POST, authorId: 'author-1', authorUsername: 'raka.run', authorLabels: [], text: 'Halo', media: null,
      createdAt: '2026-12-12T01:00:00Z', likeCount: 2, likedByMe: true, followingAuthor: true, replyCount: 1,
    });
  });

  it('uses the exact boundary timestamp and signs only the 50 displayed rows', async () => {
    const stamp = '2026-12-12T01:00:00.001007+00:00';
    const rows = Array.from({ length: 51 }, (_, i) => row({
      id: `0c1d2e3f-0000-4000-8000-${String(99 - i).padStart(12, '0')}`,
      created_at: stamp, media_kind: 'photo', media_path: `test/${i}.jpg`,
    }));
    rec.answer('post_list', { data: rows }, { data: [] });
    const first = await data.fetchFeed();
    expect(first.posts).toHaveLength(50);
    expect(first.next).toEqual({ createdAt: stamp, id: rows[49].id });
    expect(rec.storage.createSignedUrls.mock.calls[0][0]).toHaveLength(50);
    expect(rec.storage.createSignedUrls.mock.calls[0][0]).not.toContain('test/50.jpg');
    expect(await data.fetchFeed(first.next)).toEqual({ posts: [], next: null, error: null });
    expect(lastCalls()[1]).toContainEqual(['or', `created_at.lt.${stamp},and(created_at.eq.${stamp},id.lt.${rows[49].id})`]);
  });

  it('drops an old response before starting media signing after a session change', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    rec.answer('post_list', { data: [photoRow('fixture.jpg')], gate });
    const first = data.fetchFeed();
    signIn(OTHER);
    release();
    expect(await first).toEqual({ posts: [], next: null, error: 'session' });
    expect(rec.storage.createSignedUrls).not.toHaveBeenCalled();
  });

  it('drops media and row data after an account changes while signing', async () => {
    let resolve!: (value: { data: [] }) => void;
    rec.storage.createSignedUrls.mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    rec.answer('post_list', { data: [photoRow('fixture.jpg')] });
    const first = data.fetchFeed();
    await new Promise((done) => setTimeout(done, 0));
    signIn(OTHER);
    resolve({ data: [] });
    expect(await first).toEqual({ posts: [], next: null, error: 'session' });
  });

  it('classifies a rejected Storage batch as a session failure', async () => {
    rec.storage.createSignedUrls.mockResolvedValueOnce({ data: null, error: { status: 403, statusCode: 'InvalidJWT' } });
    rec.answer('post_list', { data: [photoRow('fixture.jpg')] });
    expect(await data.fetchFeed()).toEqual({ posts: [], next: null, error: 'session' });
  });

  it('refuses to read or write with a bearer for a different identity', async () => {
    jest.spyOn(rec.supabase.auth, 'getSession').mockResolvedValue({
      data: { session: { user: { id: OTHER }, access_token: 'test-other-token' } }, error: null,
    });
    expect((await data.fetchFeed()).error).toBe('session');
    expect((await data.setLiked(POST, true)).error).toBe('network');
    expect(rec.calls).toEqual([]);
  });

  it('only writes the like once and rereads with the refreshed bearer from the same session', async () => {
    jest.spyOn(rec.supabase.auth, 'getSession')
      .mockResolvedValueOnce({ data: { session: { user: { id: uid }, access_token: 'old-token' } }, error: null })
      .mockResolvedValueOnce({ data: { session: { user: { id: uid }, access_token: 'new-token' } }, error: null });
    rec.answer('post_list', { data: row() });
    expect((await data.setLiked(POST, true)).error).toBeNull();
    expect(lastCalls()).toEqual([
      ['likes', ['insert', { post_id: POST }], ['setHeader', 'Authorization', 'Bearer old-token']],
      ['post_list', ['select', '*'], ['eq', 'id', POST], ['maybeSingle'], ['setHeader', 'Authorization', 'Bearer new-token']],
    ]);
  });

  it('fetchPost reads the post then up to 200 replies oldest first', async () => {
    rec.answer('post_list', { data: row() });
    rec.answer('replies', { data: [{ id: 'r1', post_id: POST, author_id: OTHER, text: 'Hai', created_at: 't', author: { username: 'sari' } }] });

    const result = await data.fetchPost(POST);

    expect(lastCalls()).toEqual([
      ['post_list', ['select', '*'], ['eq', 'id', POST], ['maybeSingle']],
      ['replies', ['select', REPLY_COLUMNS], ['eq', 'post_id', POST], ...ascending, ['limit', 200]],
    ]);
    expect(result.replies).toEqual([{ id: 'r1', postId: POST, authorId: OTHER, authorUsername: 'sari', authorLabels: [], text: 'Hai', createdAt: 't' }]);
  });

  it.each([
    ['like', true, ['likes', ['insert', { post_id: POST }], pinned]],
    ['unlike', false, ['likes', ['delete'], ['eq', 'post_id', POST], pinned]],
  ])('setLiked: %s writes only post_id and rereads post_list', async (_n, liked, first) => {
    rec.answer('post_list', { data: row() });

    const { post } = await data.setLiked(POST, liked);

    expect(lastCalls()).toEqual([first, ['post_list', ['select', '*'], ['eq', 'id', POST], ['maybeSingle'], pinned]]);
    expect(post?.id).toBe(POST);
  });

  it.each([
    ['createPost', 'posts', 'post_list', (text: string) => data.createPost({ text, media: null })],
    ['createStory', 'stories', 'story_list', (text: string) => data.createStory({ text, media: null })],
  ])('%s inserts trimmed text only, then reads the view', async (_n, table, view, create) => {
    rec.answer(table, { data: { id: POST } });
    rec.answer(view, { data: row() });

    await create('  Halo  ');

    const [insert, read] = lastCalls();
    expect(insert).toEqual([table, ['insert', expect.anything()], ['select', 'id'], ['single']]);
    const values = (insert![1] as [string, Record<string, unknown>])[1];
    expect(values).toEqual({
      text: 'Halo', media_kind: null, media_path: null, thumb_path: null,
      media_width: null, media_height: null, media_duration_ms: null,
    });
    for (const column of SERVER_COLUMNS) expect(values).not.toHaveProperty(column);
    expect(read).toEqual([view, ['select', '*'], ['eq', 'id', POST], ['maybeSingle']]);
  });

  it('createReply inserts post_id and trimmed text, and reads the author name', async () => {
    rec.answer('replies', { data: { id: 'r', post_id: POST, text: 'Hai', created_at: 't', author: [{ username: 'dina' }] } });

    const { reply } = await data.createReply(POST, '  Hai ');

    expect(lastCalls()).toEqual([['replies', ['insert', { post_id: POST, text: 'Hai' }], ['select', REPLY_COLUMNS], ['single']]]);
    expect(reply?.authorUsername).toBe('dina');
  });

  it('fetchStoryGroups reads story_list oldest first, 500 rows, grouped by author_id', async () => {
    const story = (id: string, author: string, seen: boolean) =>
      row({ id, author_id: author, author_username: `u-${author}`, seen_by_me: seen, created_at: `2026-12-12T0${id}:00:00Z` });
    rec.answer('story_list', { data: [story('1', 'a', true), story('2', 'b', false), story('3', uid, true), story('4', 'a', true)] });

    const { groups } = await data.fetchStoryGroups();

    expect(lastCalls()).toEqual([['story_list', ['select', '*'], ...ascending, ['limit', 500]]]);
    expect(groups.map((group) => [group.authorId, group.stories.length, group.hasUnseen])).toEqual([
      [uid, 1, false], ['b', 1, true], ['a', 2, false],
    ]);
  });

  it('fetchStories filters by author_username', async () => {
    rec.answer('story_list', { data: [row({ seen_by_me: false, author_username: 'raka.run' })] });

    const { group } = await data.fetchStories('raka.run');

    expect(lastCalls()).toEqual([['story_list', ['select', '*'], ['eq', 'author_username', 'raka.run'], ...ascending]]);
    expect(group?.stories).toHaveLength(1);
  });

  it('markStorySeen, sendStoryReply and setFollowingAuthor write only their own columns', async () => {
    await data.markStorySeen('s1');
    await data.sendStoryReply('s1', ' Mantap ');
    await data.setFollowingAuthor(OTHER, true);
    await data.setFollowingAuthor(OTHER, false);

    expect(lastCalls()).toEqual([
      ['story_views', ['insert', { story_id: 's1' }]],
      ['story_replies', ['insert', { story_id: 's1', text: 'Mantap' }]],
      ['follows', ['insert', { followee_id: OTHER }]],
      ['follows', ['delete'], ['eq', 'follower_id', uid], ['eq', 'followee_id', OTHER]],
    ]);
  });

  it('fetchOwnUsername reads own profile once per account', async () => {
    rec.answer('profiles', { data: { username: 'dina.run' } });

    expect(await data.fetchOwnUsername()).toEqual({ username: 'dina.run', error: null });
    expect(await data.fetchOwnUsername()).toEqual({ username: 'dina.run', error: null });
    expect(lastCalls()).toEqual([['profiles', ['select', 'username'], ['eq', 'id', uid], ['maybeSingle']]]);

    signIn();
    rec.answer('profiles', { data: { username: 'lain' } });
    expect((await data.fetchOwnUsername()).username).toBe('lain');
  });

  it('without a session calls nothing and classifies the feed error separately', async () => {
    rec.fake.emit('SIGNED_OUT', null);
    const media = { kind: 'photo', uri: 'file:///a', width: 1, height: 1 } as const;

    expect((await data.fetchFeed()).error).toBe('session');
    const results = await Promise.all([
      data.fetchPost(POST), data.setLiked(POST, true), data.createPost({ text: 'a', media }),
      data.createReply(POST, 'a'), data.fetchStoryGroups(), data.fetchStories('x'), data.markStorySeen('s'),
      data.sendStoryReply('s', 'a'), data.createStory({ text: 'a', media }), data.fetchOwnUsername(),
      data.setFollowingAuthor(OTHER, true),
    ]);

    for (const result of results) expect(result.error).toBe('network');
    expect(rec.calls).toEqual([]);
    expect(rec.storage.upload).not.toHaveBeenCalled();
    expect(rec.storage.createSignedUrls).not.toHaveBeenCalled();
  });

  it.each(['', 'abc', '123', `${POST}x`, "' or 1=1 --"])('fetchPost(%j) is "not_found" without a request', async (id) => {
    expect(await data.fetchPost(id)).toEqual({ post: null, replies: [], error: 'not_found' });
    expect(rec.calls).toEqual([]);
  });

  it.each([
    ['empty text, no media', () => data.createPost({ text: '  ', media: null })],
    ['501 characters', () => data.createPost({ text: 'a'.repeat(501), media: null })],
    ['empty story', () => data.createStory({ text: '', media: null })],
    ['blank reply', () => data.createReply(POST, '  ')],
    ['long reply', () => data.createReply(POST, 'a'.repeat(501))],
    ['blank story reply', () => data.sendStoryReply('s', ' ')],
  ])('validates on the client: %s is "invalid" without a request', async (_n, run) => {
    expect((await run()).error).toBe('invalid');
    expect(rec.calls).toEqual([]);
    expect(rec.storage.upload).not.toHaveBeenCalled();
  });

  it('never logs', async () => {
    const spies = CONSOLE.map((method) => jest.spyOn(console, method));
    rec.answer('post_list', { data: [photoRow('a/b.jpg')] });
    rec.answer('replies', { data: { id: 'r', post_id: POST, text: 'x', created_at: 't', author: null } });
    await data.fetchFeed();
    await data.createReply(POST, 'x');
    spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });
});

describe('criterion 14: error mapping', () => {
  const failures = [
    ['status 0', { error: { message: 'offline' }, status: 0 }, 'network'],
    ['status 0 beats a code', { error: { code: '42501' }, status: 0 }, 'network'],
    ['23514', { error: { code: '23514' }, status: 400 }, 'invalid'],
    ['22001', { error: { code: '22001' }, status: 400 }, 'invalid'],
    ['42501', { error: { code: '42501' }, status: 403 }, 'not_found'],
    ['23503', { error: { code: '23503' }, status: 409 }, 'not_found'],
    ['23502', { error: { code: '23502' }, status: 400 }, 'not_found'],
    ['PGRST116', { error: { code: 'PGRST116' }, status: 406 }, 'not_found'],
    ['another code', { error: { code: 'XX000' }, status: 500 }, 'network'],
    ['no code', { error: { message: 'boom' }, status: 500 }, 'network'],
  ] as const;

  it.each(failures)('writes: %s is %s', async (_n, response, code) => {
    rec.answer('replies', response);
    rec.answer('likes', response);
    rec.answer('story_views', response);
    rec.answer('story_replies', response);
    rec.answer('follows', response);
    rec.answer('posts', response);

    expect((await data.createReply(POST, 'a')).error).toBe(code);
    expect((await data.setLiked(POST, true)).error).toBe(code);
    expect((await data.markStorySeen('s')).error).toBe(code);
    expect((await data.sendStoryReply('s', 'a')).error).toBe(code);
    expect((await data.setFollowingAuthor(OTHER, true)).error).toBe(code);
    expect((await data.createPost({ text: 'a', media: null })).error).toBe(code);
  });

  it.each(failures)('reads of one post: %s is %s', async (_n, response, code) => {
    rec.answer('post_list', response);

    expect((await data.fetchPost(POST)).error).toBe(code);
  });

  it('separates denied feed access from story list errors', async () => {
    rec.answer('post_list', { error: { code: '42501' }, status: 403 });
    rec.answer('story_list', { error: { code: '42501' }, status: 403 });

    expect((await data.fetchFeed()).error).toBe('session');
    expect((await data.fetchStoryGroups()).error).toBe('network');
  });

  it('an empty result is "not_found"', async () => {
    rec.answer('post_list', { data: null });
    rec.answer('story_list', { data: [] });

    expect((await data.fetchPost(POST)).error).toBe('not_found');
    expect((await data.fetchStories('x')).error).toBe('not_found');
  });

  it('23505 on like, seen and follow is success', async () => {
    const dup = { error: { code: '23505' }, status: 409 };
    rec.answer('likes', dup);
    rec.answer('post_list', { data: row() });
    rec.answer('story_views', dup);
    rec.answer('follows', dup);

    expect((await data.setLiked(POST, true)).error).toBeNull();
    expect((await data.markStorySeen('s')).error).toBeNull();
    expect((await data.setFollowingAuthor(OTHER, true)).error).toBeNull();
  });

  it('23505 on other writes is not success', async () => {
    rec.answer('replies', { error: { code: '23505' }, status: 409 });

    expect((await data.createReply(POST, 'a')).error).toBe('network');
  });
});

describe('criterion 15: signed URLs', () => {
  const feed = (...rows: object[]) => rec.answer('post_list', { data: rows });
  const signCalls = () => rec.storage.createSignedUrls.mock.calls;

  it('signs every path of a result in one call for 3600 s', async () => {
    feed(
      photoRow('u/a.jpg'),
      row({ id: 'v', media_kind: 'video', media_path: 'u/v.mp4', thumb_path: 'u/v_t.jpg', media_duration_ms: 5, media_width: 1080, media_height: 1920 }),
      photoRow('u/a.jpg'),
      row({ id: 'plain' }),
    );

    const { posts } = await data.fetchFeed();

    expect(signCalls()).toEqual([[['u/a.jpg', 'u/v.mp4', 'u/v_t.jpg'], 3600]]);
    expect(posts[0]!.media).toEqual({ kind: 'photo', uri: rec.signedUrl('u/a.jpg'), width: 640, height: 480 });
    expect(posts[1]!.media).toEqual({
      kind: 'video', uri: rec.signedUrl('u/v.mp4'), durationMs: 5, thumbnailUri: rec.signedUrl('u/v_t.jpg'), width: 1080, height: 1920,
    });
    expect(posts[3]!.media).toBeNull();
    expect(rec.buckets).toEqual(['media']);
  });

  it('does not sign a result without media', async () => {
    feed(row());

    await data.fetchFeed();

    expect(signCalls()).toEqual([]);
  });

  it('reuses a URL while at least 10 minutes remain, renews it after that', async () => {
    jest.useFakeTimers().setSystemTime(new Date(2026, 11, 12, 9, 0));
    feed(photoRow('u/a.jpg'));
    feed(photoRow('u/a.jpg'));
    feed(photoRow('u/a.jpg'));
    feed(photoRow('u/a.jpg'));

    await data.fetchFeed();
    jest.setSystemTime(new Date(2026, 11, 12, 9, 49));
    const reused = await data.fetchFeed();
    expect(signCalls()).toHaveLength(1);
    expect(reused.posts[0]!.media).toMatchObject({ uri: rec.signedUrl('u/a.jpg') });

    jest.setSystemTime(new Date(2026, 11, 12, 9, 51));
    await data.fetchFeed();
    expect(signCalls()).toHaveLength(2);

    // The renewed URL is cached from the new time again.
    jest.setSystemTime(new Date(2026, 11, 12, 10, 30));
    await data.fetchFeed();
    expect(signCalls()).toHaveLength(2);
    jest.useRealTimers();
  });

  it('signs only the paths missing from the cache', async () => {
    feed(photoRow('u/a.jpg'));
    feed(photoRow('u/a.jpg'), photoRow('u/b.jpg'));

    await data.fetchFeed();
    await data.fetchFeed();

    expect(signCalls()[1]).toEqual([['u/b.jpg'], 3600]);
  });

  it('empties the cache when the account changes', async () => {
    feed(photoRow('u/a.jpg'));
    feed(photoRow('u/a.jpg'));
    await data.fetchFeed();
    signIn();

    await data.fetchFeed();

    expect(signCalls()).toHaveLength(2);
  });

  it('a failed item gets a null uri, the others keep theirs', async () => {
    feed(photoRow('u/ok.jpg'), photoRow('u/bad.jpg'), row({ id: 'v', media_kind: 'video', media_path: 'u/v.mp4', thumb_path: 'u/v_t.jpg' }));
    rec.storage.createSignedUrls.mockResolvedValue({
      data: [
        { path: 'u/ok.jpg', signedUrl: rec.signedUrl('u/ok.jpg'), error: null },
        { path: 'u/bad.jpg', signedUrl: null, error: 'Object not found' },
        { path: 'u/v.mp4', signedUrl: rec.signedUrl('u/v.mp4'), error: null },
        { path: 'u/v_t.jpg', signedUrl: null, error: 'Object not found' },
      ],
      error: null,
    });

    const { posts, error } = await data.fetchFeed();

    expect(error).toBeNull();
    expect(posts.map((post) => post.media)).toEqual([
      expect.objectContaining({ uri: rec.signedUrl('u/ok.jpg') }),
      expect.objectContaining({ uri: null }),
      expect.objectContaining({ uri: rec.signedUrl('u/v.mp4'), thumbnailUri: null }),
    ]);
  });

  it('a failed signing call leaves null uris and does not fail the feed', async () => {
    feed(photoRow('u/a.jpg'));
    rec.storage.createSignedUrls.mockResolvedValue({ data: null, error: { message: 'down' } });

    const { posts, error } = await data.fetchFeed();

    expect(error).toBeNull();
    expect(posts[0]!.media).toMatchObject({ uri: null });
  });

  it('story lists are signed the same way (one call, 3600)', async () => {
    rec.answer('story_list', { data: [photoRow('u/s.jpg'), photoRow('u/t.jpg')] });

    await data.fetchStoryGroups();

    expect(signCalls()).toEqual([[['u/s.jpg', 'u/t.jpg'], 3600]]);
  });
});

describe('criterion 16: upload before insert', () => {
  const photo = { kind: 'photo', uri: 'file:///p.jpg', width: 1, height: 1 } as const;
  const clip = { kind: 'video', uri: 'file:///v.mp4', durationMs: 7000, thumbnailUri: 'file:///t.jpg', width: 1080, height: 1920 } as const;
  const cases = [
    ['createPost', 'posts', 'post_list', (media: typeof photo | typeof clip) => data.createPost({ text: '', media })],
    ['createStory', 'stories', 'story_list', (media: typeof photo | typeof clip) => data.createStory({ text: '', media })],
  ] as const;

  it.each(cases)('%s uploads the photo first, then inserts its own path', async (_n, table, view, create) => {
    rec.answer(table, { data: { id: POST } });
    rec.answer(view, { data: photoRow(`${uid}/x.jpg`) });

    await create(photo);

    expect(rec.events.slice(0, 3)).toEqual(['upload', `insert:${table}`, `select:${view}`]);
    const path = rec.storage.upload.mock.calls[0][0];
    expect(path).toMatch(PATH);
    expect(path.startsWith(`${uid}/`)).toBe(true);
    const values = (rec.calls[0]!.ops[0] as [string, Record<string, unknown>])[1];
    expect(values).toMatchObject({ media_kind: 'photo', media_path: path, thumb_path: null, media_width: 640, media_height: 480, media_duration_ms: null });
    expect(rec.storage.remove).not.toHaveBeenCalled();
  });

  it.each(cases)('%s with a video inserts media_path, thumb_path and duration', async (_n, table, view, create) => {
    rec.answer(table, { data: { id: POST } });
    rec.answer(view, { data: row() });

    await create(clip);

    const [video, thumb] = rec.storage.upload.mock.calls.map((call) => call[0]);
    expect(thumb).toBe(video.replace(/\.mp4$/, '_t.jpg'));
    const values = (rec.calls[0]!.ops[0] as [string, Record<string, unknown>])[1];
    expect(values).toMatchObject({ media_kind: 'video', media_path: video, thumb_path: thumb, media_width: 1080, media_height: 1920, media_duration_ms: 7000 });
    expect(rec.events.indexOf(`insert:${table}`)).toBeGreaterThan(rec.events.lastIndexOf('upload'));
  });

  it.each(cases)('%s removes the uploaded photo when the insert fails', async (_n, table, _view, create) => {
    rec.answer(table, { error: { code: '23514' }, status: 400 });

    const result = await create(photo);

    expect(Object.values(result)[0]).toBeNull();
    expect(result.error).toBe('invalid');
    expect(rec.storage.remove).toHaveBeenCalledWith([rec.storage.upload.mock.calls[0][0]]);
    expect(rec.events).toEqual(['upload', `insert:${table}`, 'remove']);
  });

  it.each(cases)('%s removes both video and preview when the insert fails (18a)', async (_n, table, _view, create) => {
    rec.answer(table, { error: { code: '42501' }, status: 403 });

    expect((await create(clip)).error).toBe('not_found');

    expect(rec.storage.remove).toHaveBeenCalledWith(rec.storage.upload.mock.calls.map((call) => call[0]));
  });

  it.each(cases)('%s inserts thumb_path null when the preview upload failed (18a)', async (_n, table, view, create) => {
    rec.storage.upload.mockResolvedValueOnce({ data: {}, error: null }).mockResolvedValueOnce({ data: null, error: { status: 500 } });
    rec.answer(table, { data: { id: POST } });
    rec.answer(view, { data: row() });

    const result = await create(clip);

    expect(result.error).toBeNull();
    const values = (rec.calls[0]!.ops[0] as [string, Record<string, unknown>])[1];
    expect(values).toMatchObject({ media_kind: 'video', thumb_path: null });
  });

  it.each(cases)('%s makes no insert when the upload fails', async (_n, table, _view, create) => {
    rec.storage.upload.mockResolvedValue({ data: null, error: { status: 413 } });

    const result = await create(photo);

    expect(result.error).toBe('invalid');
    expect(rec.calls.filter((call) => call.table === table)).toEqual([]);
    expect(rec.storage.remove).not.toHaveBeenCalled();
  });

  it('a failed cleanup does not hide the insert error', async () => {
    rec.answer('posts', { error: { code: '23514' }, status: 400 });
    rec.storage.remove.mockRejectedValue(new Error('down'));

    expect((await data.createPost({ text: '', media: photo })).error).toBe('invalid');
  });

  it('a successful post carries the signed URL of the stored photo', async () => {
    rec.answer('posts', { data: { id: POST } });
    rec.answer('post_list', { data: photoRow('u/new.jpg') });

    const { post } = await data.createPost({ text: '', media: photo });

    expect(post?.media).toMatchObject({ kind: 'photo', uri: rec.signedUrl('u/new.jpg') });
  });
});

// F3-4 criterion 14.
describe('F3-4 criterion 14: account labels', () => {
  it.each([
    ['both, in fixed order', ['partner', 'coach'], ['coach', 'partner']],
    ['unknown and duplicate values dropped', ['admin', 'coach', 'coach', 5, null], ['coach']],
    ['not an array', 'coach', []],
    ['missing', undefined, []],
  ])('views: %s', async (_n, author_labels, expected) => {
    rec.answer('post_list', { data: [row({ author_labels })] });
    rec.answer('story_list', { data: [row({ author_labels })] });

    expect((await data.fetchFeed()).posts[0]?.authorLabels).toEqual(expected);
    const [group] = (await data.fetchStoryGroups()).groups;
    expect(group?.authorLabels).toEqual(expected);
    expect(group?.stories[0]?.authorLabels).toEqual(expected);
  });

  it.each([
    ['object', (profile: object) => profile],
    ['one-item array', (profile: object) => [profile]],
  ])('replies: embedded account_labels as %s, with authorId', async (_n, shape) => {
    const author = shape({
      username: 'sari',
      account_labels: [{ label: 'partner' }, { label: 'admin' }, { label: 'coach' }],
    });
    const reply = { id: 'r', post_id: POST, author_id: OTHER, text: 'x', created_at: 't', author };
    rec.answer('post_list', { data: row() });
    rec.answer('replies', { data: [reply] }, { data: reply });

    const [read] = (await data.fetchPost(POST)).replies;
    const created = (await data.createReply(POST, 'x')).reply;

    for (const item of [read, created]) {
      expect(item).toMatchObject({ authorId: OTHER, authorLabels: ['coach', 'partner'] });
    }
  });
});

// F8-1 acceptance criteria (section 9, Unit/UI item 3).
describe('F8-1: idempotent createPost/createStory & session-bound cache clearing', () => {
  const photo = { kind: 'photo', uri: 'file:///p.jpg', width: 1, height: 1 } as const;
  const cases = [
    [
      'createPost',
      'posts',
      'post_list',
      'p',
      (input: { text: string; media: typeof photo | null; clientKey?: string }) =>
        data.createPost(input),
    ],
    [
      'createStory',
      'stories',
      'story_list',
      's',
      (input: { text: string; media: typeof photo | null; clientKey?: string }) =>
        data.createStory(input),
    ],
  ] as const;

  it.each(cases)(
    '%s rejects an invalid clientKey without uploading or querying',
    async (_name, _table, _view, _prefix, create) => {
      const result = await create({ text: 'Halo', media: photo, clientKey: 'BAD-KEY!' });

      expect(result.error).toBe('invalid');
      expect(rec.calls).toEqual([]);
      expect(rec.storage.upload).not.toHaveBeenCalled();
    },
  );

  it.each(cases)(
    '%s uploads to deterministic %s_<clientKey>.jpg and sends client_key in insert payload',
    async (_name, table, view, prefix, create) => {
      const key = 'idemkey01';
      const expectedPath = `${uid}/${prefix}_${key}.jpg`;
      rec.answer(table, { data: { id: POST } });
      rec.answer(view, { data: photoRow(expectedPath) });

      const result = await create({ text: 'Halo', media: photo, clientKey: key });

      expect(result.error).toBeNull();
      expect(rec.storage.upload.mock.calls[0][0]).toBe(expectedPath);
      const values = (rec.calls[0]!.ops[0] as [string, Record<string, unknown>])[1];
      expect(values).toMatchObject({ client_key: key, media_path: expectedPath });
    },
  );

  it.each(cases)(
    '%s recovers 23505 duplicate by fetching the stored row without removing Storage',
    async (_name, table, view, prefix, create) => {
      const key = 'retrykey02';
      const expectedPath = `${uid}/${prefix}_${key}.jpg`;
      // Upload sees 409 (already stored), insert hits 23505 (already committed), lookup finds stored id
      rec.storage.upload.mockResolvedValueOnce({ data: null, error: { status: 409 } });
      rec.answer(table, { error: { code: '23505' }, status: 409 }, { data: { id: POST } });
      rec.answer(view, { data: photoRow(expectedPath) });

      const result = await create({ text: 'Halo', media: photo, clientKey: key });

      expect(result.error).toBeNull();
      expect(Object.values(result)[0]).toMatchObject({ id: POST });
      expect(rec.calls[1]).toEqual({
        table,
        ops: [
          ['select', 'id'],
          ['eq', 'author_id', uid],
          ['eq', 'client_key', key],
          ['maybeSingle'],
        ],
      });
      expect(rec.storage.remove).not.toHaveBeenCalled();
    },
  );

  it.each(cases)(
    '%s keeps uploaded Storage media on network error when clientKey is set (so retry can reuse via 409)',
    async (_name, table, _view, _prefix, create) => {
      rec.answer(table, { error: { message: 'timeout' }, status: 0 });

      const result = await create({ text: '', media: photo, clientKey: 'netretry01' });

      expect(result.error).toBe('network');
      expect(rec.storage.upload).toHaveBeenCalledTimes(1);
      expect(rec.storage.remove).not.toHaveBeenCalled();
    },
  );

  it.each(cases)(
    '%s removes uploaded Storage media best-effort on invalid/not_found error even when clientKey is set',
    async (_name, table, _view, prefix, create) => {
      const key = 'badrow0001';
      rec.answer(table, { error: { code: '23514' }, status: 400 });

      const result = await create({ text: '', media: photo, clientKey: key });

      expect(result.error).toBe('invalid');
      expect(rec.storage.remove).toHaveBeenCalledWith([`${uid}/${prefix}_${key}.jpg`]);
    },
  );

  it('clearCommunityCache empties signed URL and ownUsername caches', async () => {
    rec.answer('post_list', { data: [photoRow('u/cached.jpg')] }, { data: [photoRow('u/cached.jpg')] });
    rec.answer('profiles', { data: { username: 'dina.run' } }, { data: { username: 'dina.baru' } });

    await data.fetchFeed();
    expect((await data.fetchOwnUsername()).username).toBe('dina.run');
    expect(rec.storage.createSignedUrls).toHaveBeenCalledTimes(1);

    data.clearCommunityCache();

    await data.fetchFeed();
    expect((await data.fetchOwnUsername()).username).toBe('dina.baru');
    expect(rec.storage.createSignedUrls).toHaveBeenCalledTimes(2);
  });

  it('automatically clears caches on sign-out and on re-login with the same user id', async () => {
    rec.answer('post_list', { data: [photoRow('u/same.jpg')] }, { data: [photoRow('u/same.jpg')] });
    rec.answer('profiles', { data: { username: 'dina.run' } }, { data: { username: 'dina.run' } });

    const sameId = uid;
    await data.fetchFeed();
    await data.fetchOwnUsername();
    expect(rec.storage.createSignedUrls).toHaveBeenCalledTimes(1);
    expect(rec.calls.filter((c) => c.table === 'profiles')).toHaveLength(1);

    // Sign out then sign back in with the exact same UID -> sessionVersion incremented -> cache cleared!
    rec.fake.emit('SIGNED_OUT', null);
    rec.fake.emit('SIGNED_IN', { user: { id: sameId } });

    await data.fetchFeed();
    await data.fetchOwnUsername();
    expect(rec.storage.createSignedUrls).toHaveBeenCalledTimes(2);
    expect(rec.calls.filter((c) => c.table === 'profiles')).toHaveLength(2);
  });
});
