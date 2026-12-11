// F3-1 acceptance criterion 3.
import {
  createPost,
  createReply,
  fetchFeed,
  fetchPost,
  setLiked,
} from '../../src/features/community/data';
import { fake, supabase } from '../helpers/fakeSupabase';

const CONSOLE = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
const NOW = new Date(2026, 11, 11, 9, 0);
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();
const signIn = (id: string) => fake.emit('SIGNED_IN', { user: { id } });
const posts = async () => (await fetchFeed()).posts;
const ids = async () => (await posts()).map((post) => post.id);

let spies: jest.SpyInstance[];
let from: jest.SpyInstance;

beforeEach(async () => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  spies = CONSOLE.map((method) => jest.spyOn(console, method));
  from = jest.spyOn(supabase, 'from');
  fake.reset();
  // Reading as a throwaway account drops what the previous test left in the store.
  signIn('user-reset');
  await fetchFeed();
  signIn('user-a');
});

afterEach(() => {
  spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  expect(from).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('returns the three dummy posts, newest first, as copies', async () => {
  const feed = await posts();
  expect(
    feed.map((p) => [p.id, p.authorUsername, p.authorLabels, p.createdAt, p.likeCount]),
  ).toEqual([
    ['p1', 'raka.run', ['coach', 'partner'], ago(120), 48],
    ['p2', 'dina.run', [], ago(240), 23],
    ['p3', 'sari.yoga', ['partner'], ago(26 * 60), 12],
  ]);
  expect(feed.map((p) => [p.likedByMe, p.replyCount, p.media])).toEqual([
    [false, 2, { kind: 'photo', uri: null, width: 318, height: 140 }],
    [false, 2, null],
    [true, 0, { kind: 'video', uri: null, durationMs: 32000 }],
  ]);
  const { replies } = await fetchPost('p1');
  expect(replies.map((r) => [r.id, r.authorUsername, r.text, r.createdAt])).toEqual([
    ['r1', 'sari.yoga', 'Siap, mulai Senin!', ago(90)],
    ['r2', 'maya.swim', 'Interval berapa menit?', ago(60)],
  ]);

  for (const { authorUsername } of [...feed, ...replies]) {
    expect(authorUsername).not.toMatch(/coach|partner|admin/);
  }

  feed[0].likeCount = 0;
  feed[0].authorLabels.length = 0;
  replies[0].text = 'changed';
  expect((await posts())[0]).toMatchObject({ likeCount: 48, authorLabels: ['coach', 'partner'] });
  expect((await fetchPost('p1')).replies[0].text).toBe('Siap, mulai Senin!');
});

it('likes idempotently', async () => {
  for (const [liked, count] of [
    [true, 49],
    [true, 49],
    [false, 48],
    [false, 48],
  ] as const) {
    expect((await setLiked('p1', liked)).post).toMatchObject({ likeCount: count, likedByMe: liked });
  }
  expect(await setLiked('x', true)).toEqual({ post: null, error: 'not_found' });
});

it('creates a trimmed post on top and rejects invalid input without changes', async () => {
  const { post, error } = await createPost({ text: '  Halo  ', media: null });
  expect(error).toBeNull();
  expect(post).toMatchObject({
    text: 'Halo',
    authorUsername: 'dina.run',
    authorLabels: [],
    likeCount: 0,
    replyCount: 0,
    createdAt: NOW.toISOString(),
  });
  expect(await ids()).toEqual([post?.id, 'p1', 'p2', 'p3']);

  for (const text of ['   ', 'a'.repeat(501)]) {
    expect(await createPost({ text, media: null })).toEqual({ post: null, error: 'invalid' });
  }
  expect(await ids()).toHaveLength(4);
});

it('appends replies and keeps replyCount in step', async () => {
  await createReply('p3', ' Mantap ');
  const { post, replies } = await fetchPost('p3');
  expect(replies.map((r) => [r.text, r.authorUsername])).toEqual([['Mantap', 'dina.run']]);
  expect(post?.replyCount).toBe(1);

  expect(await createReply('p3', '  ')).toEqual({ reply: null, error: 'invalid' });
  expect(await createReply('p3', 'a'.repeat(501))).toEqual({ reply: null, error: 'invalid' });
  expect(await createReply('x', 'Mantap')).toEqual({ reply: null, error: 'not_found' });
  expect((await fetchPost('p3')).post?.replyCount).toBe(1);
  expect(await fetchPost('x')).toEqual({ post: null, replies: [], error: 'not_found' });
});

it('never shows one account the posts of another', async () => {
  await createPost({ text: 'rahasia user-a', media: null });
  await setLiked('p1', true);
  signIn('user-b');
  expect(await ids()).toEqual(['p1', 'p2', 'p3']);
  expect((await posts())[0].likeCount).toBe(48);
});

it('answers every call with "network" without a session', async () => {
  fake.emit('SIGNED_OUT', null);
  expect(await fetchFeed()).toEqual({ posts: [], error: 'network' });
  expect(await fetchPost('p1')).toEqual({ post: null, replies: [], error: 'network' });
  expect(await setLiked('p1', true)).toEqual({ post: null, error: 'network' });
  expect(await createPost({ text: 'Halo', media: null })).toEqual({ post: null, error: 'network' });
  expect(await createReply('p1', 'Halo')).toEqual({ reply: null, error: 'network' });
  signIn('user-a');
  expect(await ids()).toHaveLength(3);
  expect((await posts())[0]).toMatchObject({ likeCount: 48, replyCount: 2 });
});
