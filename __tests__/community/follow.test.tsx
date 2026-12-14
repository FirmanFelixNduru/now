// F3-3 acceptance criterion 20 (docs/contracts/F3-3.md, section 10.2).
// Deviation accepted by the owner: ui/Button fixes its own state, so the Follow button has no
// accessibilityState.selected; the label ("Ikuti X" / "Berhenti mengikuti X") carries the state.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert } from 'react-native';

import Community from '../../app/(app)/(tabs)/community';
import { PostCard } from '../../src/features/community/PostCard';
import * as data from '../../src/features/community/data';
import { fake } from '../helpers/fakeSupabase';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
jest.mock('../../src/features/community/data', () => {
  const actual = jest.requireActual('../helpers/fakeCommunity');
  return { ...actual, fetchFeed: jest.fn(), setFollowingAuthor: jest.fn() };
});

const actual = jest.requireActual<typeof data>('../helpers/fakeCommunity');
const fetchFeed = jest.mocked(data.fetchFeed);
const setFollowing = jest.mocked(data.setFollowingAuthor);
const settle = () => act(async () => {});
const follow = (name: string) => screen.queryByRole('button', { name });
const hidden = { includeHiddenElements: true };

let account = 0;
let alert: jest.SpyInstance;

beforeEach(() => {
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: `follow-${++account}` } });
  fetchFeed.mockReset().mockImplementation(actual.fetchFeed);
  setFollowing.mockReset().mockImplementation(actual.setFollowingAuthor);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => jest.restoreAllMocks());

const post = (over: Partial<data.Post> = {}): data.Post => ({
  id: 'x1',
  authorId: 'someone-else',
  authorUsername: 'raka.run',
  authorLabels: [],
  text: 'Halo',
  media: null,
  createdAt: new Date().toISOString(),
  likeCount: 0,
  likedByMe: false,
  followingAuthor: false,
  replyCount: 0,
  ...over,
});

describe('presence', () => {
  it('is absent without onFollowChange', async () => {
    await render(<PostCard post={post()} onLikeChange={() => {}} />);
    expect(follow('Ikuti raka.run')).toBeNull();
  });

  it('is absent on the own post and present on another author', async () => {
    await render(<Community />);
    await settle();
    expect(follow('Ikuti dina.run')).toBeNull();
    expect(follow('Berhenti mengikuti dina.run')).toBeNull();
    expect(follow('Ikuti raka.run')).toBeTruthy();
    expect(follow('Ikuti sari.yoga')).toBeTruthy();
  });

  it('is at least 44 dp tall', async () => {
    await render(<PostCard post={post()} onLikeChange={() => {}} onFollowChange={() => {}} />);
    const button = screen.getByRole('button', { name: 'Ikuti raka.run' });
    const { minHeight, height } = StyleSheetFlat(button.props.style);
    expect(Math.max(minHeight ?? 0, height ?? 0)).toBeGreaterThanOrEqual(44);
  });
});

function StyleSheetFlat(style: unknown) {
  const flat = ([] as unknown[]).concat(style).flat(3).filter(Boolean) as {
    minHeight?: number;
    height?: number;
  }[];
  return Object.assign({}, ...flat) as { minHeight?: number; height?: number };
}

describe('toggle', () => {
  it('follows, relabels, and unfollows again', async () => {
    await render(<Community />);
    await settle();

    await fireEvent.press(follow('Ikuti raka.run')!);
    await settle();
    expect(setFollowing).toHaveBeenLastCalledWith('user-raka.run', true, `follow-${account}`);
    expect(follow('Ikuti raka.run')).toBeNull();
    expect(screen.getByText('Mengikuti')).toBeTruthy();

    await fireEvent.press(follow('Berhenti mengikuti raka.run')!);
    await settle();
    expect(setFollowing).toHaveBeenLastCalledWith('user-raka.run', false, `follow-${account}`);
    expect(follow('Ikuti raka.run')).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
  });

  it('ignores a second press while the first is pending', async () => {
    let release = (_value: { error: null }) => {};
    setFollowing.mockReturnValue(new Promise((resolve) => (release = resolve)));
    await render(<Community />);
    await settle();

    const button = follow('Ikuti raka.run')!;
    await fireEvent.press(button);
    await fireEvent.press(button);
    await act(async () => release({ error: null }));

    expect(setFollowing).toHaveBeenCalledTimes(1);
  });

  it('updates every card of the same author', async () => {
    const base = await actual.fetchFeed();
    const raka = base.posts.find((item) => item.authorUsername === 'raka.run')!;
    fetchFeed.mockResolvedValue({
      posts: [raka, { ...raka, id: 'second-raka-post', text: 'Utas kedua' }],
      next: null,
      error: null,
    });
    await render(<Community />);
    await settle();
    expect(screen.getAllByRole('button', { name: 'Ikuti raka.run' })).toHaveLength(2);

    await fireEvent.press(screen.getAllByRole('button', { name: 'Ikuti raka.run' })[0]!);
    await settle();

    expect(screen.getAllByRole('button', { name: 'Berhenti mengikuti raka.run' })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Ikuti raka.run' })).toBeNull();
  });

  it('only sends one follow request while two of the same author’s cards are pressed', async () => {
    const base = await actual.fetchFeed();
    const raka = base.posts.find((post) => post.authorUsername === 'raka.run')!;
    fetchFeed.mockResolvedValue({ posts: [raka, { ...raka, id: 'older-raka' }], next: null, error: null });
    let settleFollow!: (result: { error: null }) => void;
    setFollowing.mockReturnValueOnce(new Promise((resolve) => { settleFollow = resolve; }));
    await render(<Community />);
    await settle();
    const cards = screen.getAllByRole('button', { name: 'Ikuti raka.run' });
    await fireEvent.press(cards[0]!);
    await fireEvent.press(cards[1]!);
    expect(setFollowing).toHaveBeenCalledTimes(1);
    await act(async () => { settleFollow({ error: null }); });
    expect(screen.getAllByRole('button', { name: 'Berhenti mengikuti raka.run' })).toHaveLength(2);
  });

  it.each([
    ['an error code', () => Promise.resolve({ error: 'network' as const })],
    ['a rejection', () => Promise.reject(new Error('boom'))],
  ])('shows an Alert and keeps the label on %s', async (_name, fail) => {
    setFollowing.mockImplementation(fail);
    await render(<Community />);
    await settle();

    await fireEvent.press(follow('Ikuti raka.run')!);
    await settle();

    expect(alert).toHaveBeenCalledWith('Ikuti', 'Belum bisa diperbarui. Coba lagi.');
    expect(follow('Ikuti raka.run')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Berhenti mengikuti raka.run', ...hidden })).toBeNull();
  });
});
