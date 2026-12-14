import { act, renderHook } from '@testing-library/react-native';

import { useSessionVersion } from '../../src/features/auth/session';
import { fetchFeed, type FeedPage, type Post } from '../../src/features/community/data';
import { useFeed } from '../../src/features/community/useFeed';
import { fake } from '../helpers/fakeSupabase';

let mockFocused = true;
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void) => require('react').useEffect(
    () => mockFocused ? effect() : undefined, [effect, mockFocused],
  ),
}));
jest.mock('../../src/features/community/data', () => ({ fetchFeed: jest.fn() }));

const fetchPage = jest.mocked(fetchFeed);
const scroll = jest.fn();
const post = (id: string, authorId = 'author'): Post => ({
  id, authorId, authorUsername: 'raka.run', authorLabels: [], text: id,
  createdAt: '2026-12-14T10:00:00.000123Z', media: null, likeCount: 0,
  likedByMe: false, followingAuthor: false, replyCount: 0,
});
const cursor = { id: 'edge', createdAt: post('edge').createdAt };
const head: FeedPage = { posts: [post('head')], next: cursor, error: null };
const page = (...posts: Post[]): FeedPage => ({ posts, next: null, error: null });
const failure = (error: FeedPage['error']): FeedPage => ({ ...page(), error });
function delayed() {
  let resolve!: (result: FeedPage) => void;
  const promise = new Promise<FeedPage>((settle) => { resolve = settle; });
  return { promise, resolve };
}
const flush = () => act(async () => {});
const open = async () => {
  const hook = await renderHook(() => useFeed(useSessionVersion(), scroll));
  await flush();
  return hook;
};

beforeEach(() => {
  mockFocused = true;
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: 'first' } });
  fetchPage.mockReset().mockResolvedValueOnce(head);
  scroll.mockClear();
});

it('locks repeated end events, retries the same cursor, deduplicates and stops at the end', async () => {
  fetchPage.mockResolvedValueOnce(failure('network')).mockResolvedValueOnce(page(post('head'), post('old')));
  const { result } = await open();
  await act(() => { result.current.loadMore(); result.current.loadMore(); });
  await flush();
  expect(result.current.failed).toBe('more');
  expect(result.current.page).toEqual(head);
  await act(() => result.current.loadMore());
  expect(fetchPage).toHaveBeenCalledTimes(2);
  await act(() => result.current.retryMore());
  await flush();
  await act(() => result.current.loadMore());
  expect(fetchPage.mock.calls).toEqual([[], [cursor], [cursor]]);
  expect(result.current.page).toEqual(page(post('head'), post('old')));
});

it('ends on an empty successful page without clearing the head', async () => {
  fetchPage.mockResolvedValueOnce(page());
  const { result } = await open();
  await act(() => result.current.loadMore());
  await flush();
  expect(result.current.page).toEqual(page(post('head')));
});

it.each(['network', 'server', 'session'] as const)('retains cards during refresh failure only for %s when network', async (error) => {
  fetchPage.mockResolvedValueOnce(failure(error));
  const { result } = await open();
  await act(() => result.current.refresh());
  await flush();
  expect(result.current.page).toEqual(error === 'network' ? head : failure(error));
  expect(result.current.failed).toBe('first');
});

it('clears loaded cards when append loses access', async () => {
  fetchPage.mockResolvedValueOnce(failure('session'));
  const { result } = await open();
  await act(() => result.current.loadMore());
  await flush();
  expect(result.current.page).toEqual(failure('session'));
});

it('preserves newer like and follow values against an older refresh and merges append by author', async () => {
  const refresh = delayed();
  const append = delayed();
  fetchPage.mockReturnValueOnce(refresh.promise).mockReturnValueOnce(append.promise);
  const { result } = await open();
  await act(() => {
    result.current.refresh();
    result.current.replaceFollow('author', true);
    result.current.replacePost({ ...post('head'), likedByMe: true, likeCount: 1 });
    refresh.resolve(head);
  });
  await flush();
  expect(result.current.page?.posts[0]).toMatchObject({ followingAuthor: true, likedByMe: true, likeCount: 1 });
  await act(() => {
    result.current.loadMore();
    result.current.replaceFollow('author', false);
    append.resolve(page({ ...post('old'), followingAuthor: true }));
  });
  await flush();
  expect(result.current.page?.posts).toMatchObject([
    { id: 'head', followingAuthor: false, likedByMe: true }, { id: 'old', followingAuthor: false },
  ]);
});

it('keeps blocked authors out of all pages even if an old append succeeds and refresh fails', async () => {
  const old = delayed();
  const tail = { ...cursor, id: 'second-edge' };
  fetchPage.mockResolvedValueOnce({ ...page(post('older'), post('keep', 'other')), next: tail })
    .mockReturnValueOnce(old.promise).mockResolvedValueOnce(failure('network'));
  const { result } = await open();
  await act(() => result.current.loadMore());
  await flush();
  await act(() => {
    result.current.loadMore();
    expect(result.current.removeAuthor('author')).toBe(true);
    old.resolve(page(post('blocked-late')));
  });
  await flush();
  expect(result.current.page).toEqual(page(post('keep', 'other')));
  expect(result.current.failed).toBe('first');
});

it.each(['blur', 'switch', 'same-account'] as const)('drops a late append for %s without releasing a newer request', async (event) => {
  const old = delayed();
  const newHead = delayed();
  fetchPage.mockReturnValueOnce(old.promise).mockReturnValueOnce(newHead.promise);
  const { result, rerender } = await open();
  await act(() => result.current.loadMore());
  if (event === 'blur') {
    mockFocused = false;
    await rerender(undefined);
    mockFocused = true;
    await rerender(undefined);
  } else {
    await act(() => fake.emit('SIGNED_OUT', null));
    await flush();
    fetchPage.mockClear().mockReturnValueOnce(newHead.promise);
    await act(() => fake.emit('SIGNED_IN', { user: { id: event === 'same-account' ? 'first' : 'second' } }));
  }
  old.resolve(failure('network'));
  await flush();
  expect(result.current.loading).toBe('first');
  expect(result.current.failed).toBeNull();
  newHead.resolve(page(post('new head', 'other')));
  await flush();
  expect(result.current.page).toEqual(page(post('new head', 'other')));
});
