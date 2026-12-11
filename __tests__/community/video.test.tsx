// F3-2 section 4.7: local video playback and first-frame preview, with expo-video mocked.
import { act, fireEvent, render, screen, within } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';

import Community from '../../app/(app)/(tabs)/community';
import NewPost from '../../app/(app)/new-post';
import Post from '../../app/(app)/post/[id]';
import StoryScreen from '../../app/(app)/story/[username]';
import * as data from '../../src/features/community/data';
import { pickMedia } from '../../src/features/community/pickMedia';
import { MediaView } from '../../src/features/community/PostCard';
import { fake, supabase } from '../helpers/fakeSupabase';

type MockPlayer = {
  source: unknown;
  play: jest.Mock;
  pause: jest.Mock;
  release: jest.Mock;
  generateThumbnailsAsync: (...args: unknown[]) => unknown;
};
const mockPlayers: MockPlayer[] = [];
const mockFrame = { width: 640, height: 360 };
let mockThumbnails: jest.Mock;

jest.mock('expo-video', () => {
  const { createElement, useEffect, useState } = require('react');
  const { View } = require('react-native');
  return {
    useVideoPlayer: (source: unknown, setup?: (player: unknown) => void) => {
      // Like the real hook: one player per mount, setup runs once, release on unmount.
      const [player] = useState(() => {
        const created = {
          source,
          play: jest.fn(),
          pause: jest.fn(),
          release: jest.fn(),
          generateThumbnailsAsync: (...args: unknown[]) => mockThumbnails(...args),
        };
        mockPlayers.push(created);
        setup?.(created);
        return created;
      });
      useEffect(() => () => player.release(), [player]);
      return player;
    },
    VideoView: (props: object) => createElement(View, { ...props, testID: 'video-view' }),
  };
});
jest.mock('expo-image', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return { Image: (props: object) => createElement(View, { ...props, testID: 'frame' }) };
});

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
  useLocalSearchParams: jest.fn(),
  usePreventRemove: () => () => {},
}));
jest.mock('../../src/features/community/pickMedia', () => ({ pickMedia: jest.fn() }));
jest.mock('../../src/features/community/data', () => {
  const actual = jest.requireActual('../../src/features/community/data');
  return { ...actual, fetchFeed: jest.fn(), fetchPost: jest.fn(), fetchStories: jest.fn() };
});

const URI = 'file:///clip.mp4';
const video = { kind: 'video', uri: URI, durationMs: 75_000 } as const;
const DURATION = 'durasi 1 menit 15 detik';
const hidden = { includeHiddenElements: true };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const settle = () => act(async () => {});
const post = {
  id: 'v1',
  authorUsername: 'raka.run',
  authorLabels: [],
  text: 'Klip',
  media: video,
  createdAt: new Date().toISOString(),
  likeCount: 0,
  likedByMe: false,
  replyCount: 0,
} as data.Post;
const story = {
  id: 'sv',
  authorUsername: 'bima.lift',
  authorLabels: [],
  text: '',
  media: video,
  createdAt: new Date().toISOString(),
  seenByMe: true,
} as data.Story;

let account = 0;
let from: jest.SpyInstance;
let logs: jest.SpyInstance[];

beforeEach(() => {
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: `video-${++account}` } });
  mockPlayers.length = 0;
  mockThumbnails = jest.fn().mockResolvedValue([mockFrame]);
  jest.mocked(data.fetchFeed).mockReset().mockResolvedValue({ posts: [post], error: null });
  jest.mocked(data.fetchPost).mockReset().mockResolvedValue({ post, replies: [], error: null });
  jest
    .mocked(data.fetchStories)
    .mockReset()
    .mockResolvedValue({
      group: { authorUsername: 'bima.lift', authorLabels: [], stories: [story], hasUnseen: false },
      error: null,
    });
  jest.mocked(pickMedia).mockReset().mockResolvedValue({ media: video, error: null });
  jest.mocked(router.push).mockReset();
  jest.mocked(useLocalSearchParams).mockReturnValue({ id: 'v1', username: 'bima.lift' });
  from = jest.spyOn(supabase, 'from');
  logs = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((m) =>
    jest.spyOn(console, m),
  );
});

afterEach(() => {
  expect(from).not.toHaveBeenCalled();
  logs.forEach((log) => expect(log).not.toHaveBeenCalled());
  jest.restoreAllMocks();
});

const CASES = [
  ['feed card', `Putar video dari raka.run, ${DURATION}`, () => <Community />],
  ['thread detail', `Putar video dari raka.run, ${DURATION}`, () => <Post />],
  ['story viewer', `Putar video dari bima.lift, ${DURATION}`, () => <StoryScreen />],
] as const;

it.each(CASES)('plays a local video only after a press in the %s', async (_n, label, ui) => {
  await render(ui());
  await settle();

  expect(button(label)).toBeTruthy();
  expect(screen.queryByTestId('video-view', hidden)).toBeNull();
  // Only the silent thumbnail player exists before the press.
  expect(mockPlayers).toHaveLength(1);
  expect(mockPlayers[0].play).not.toHaveBeenCalled();

  await fireEvent.press(button(label));

  expect(screen.getByTestId('video-view', hidden).props).toMatchObject({
    nativeControls: true,
    player: mockPlayers[1],
    accessibilityLabel: label.replace('Putar ', ''),
  });
  expect(mockPlayers.map((p) => p.source)).toEqual([URI, URI]);
  expect(mockPlayers[0].play).not.toHaveBeenCalled();
  expect(mockPlayers[1].play).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: label })).toBeNull();
});

it('plays from the new-post preview and keeps the picked uri', async () => {
  await render(<NewPost />);
  await fireEvent.press(button('Tambah video'));
  await settle();
  expect(mockPlayers.every((p) => p.play.mock.calls.length === 0)).toBe(true);

  await fireEvent.press(button(`Putar video dari dina.run, ${DURATION}`));

  expect(mockPlayers.map((p) => p.source)).toEqual([URI, URI]);
  expect(mockPlayers[1].play).toHaveBeenCalledTimes(1);
});

it('keeps a dummy video without a file as a static tile with no player', async () => {
  await render(
    <MediaView media={{ kind: 'video', uri: null, durationMs: 15_000 }} author="bima.lift" />,
  );
  await settle();

  expect(
    screen.getByRole('image', { name: 'Video dari bima.lift, durasi 0 menit 15 detik' }),
  ).toBeTruthy();
  expect(screen.getByText('Video · 0:15')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(mockPlayers).toEqual([]);
});

it('pauses the playing player when it unmounts', async () => {
  await render(<MediaView media={video} author="raka.run" />);
  await fireEvent.press(button(`Putar video dari raka.run, ${DURATION}`));
  expect(mockPlayers[1].pause).not.toHaveBeenCalled();

  await screen.unmount();

  expect(mockPlayers[1].pause).toHaveBeenCalledTimes(1);
  expect(mockPlayers[1].release).toHaveBeenCalledTimes(1);
});

it('survives a player that is already released', async () => {
  await render(<MediaView media={video} author="raka.run" />);
  await fireEvent.press(button(`Putar video dari raka.run, ${DURATION}`));
  mockPlayers[1].pause.mockImplementation(() => {
    throw new Error('released');
  });

  await expect(screen.unmount()).resolves.not.toThrow();
});

it('draws the video above the story tap zones, so its controls cannot turn the page', async () => {
  await render(<StoryScreen />);
  await settle();
  await fireEvent.press(button(`Putar video dari bima.lift, ${DURATION}`));

  // A later sibling is drawn on top: the player must come after the zone.
  const all = screen.container.queryAll(() => true);
  const next = all.indexOf(button('Story berikutnya') as never);
  const player = all.indexOf(screen.getByTestId('video-view', hidden) as never);
  expect(next).toBeGreaterThan(-1);
  expect(next).toBeLessThan(player);
  expect(router.replace).not.toHaveBeenCalled();
});

describe('first-frame preview', () => {
  const tile = () => render(<MediaView media={video} author="raka.run" />);
  const play = () => button(`Putar video dari raka.run, ${DURATION}`);

  it('draws the frame and releases the thumbnail player', async () => {
    await tile();
    await settle();

    expect(mockThumbnails).toHaveBeenCalledWith(0, { maxWidth: 640 });
    const frame = screen.getByTestId('frame', hidden);
    expect(frame.props).toMatchObject({ source: mockFrame, accessible: false, contentFit: 'cover' });
    expect(within(play()).getByTestId('frame', hidden)).toBeTruthy();
    expect(screen.getByText('Video · 1:15')).toBeTruthy();
    expect(mockPlayers).toHaveLength(1);
    expect(mockPlayers[0].release).toHaveBeenCalledTimes(1);
    expect(mockPlayers[0].play).not.toHaveBeenCalled();
  });

  it.each([
    ['pending', () => new Promise<never>(() => {})],
    ['rejected', () => Promise.reject(new Error('no frame'))],
    ['empty', () => Promise.resolve([])],
  ])('keeps the grey tile and play button when the frame is %s', async (_n, result) => {
    mockThumbnails.mockImplementation(result);
    await tile();
    await settle();

    expect(screen.queryByTestId('frame', hidden)).toBeNull();
    expect(screen.getByText('Video · 1:15')).toBeTruthy();
    await fireEvent.press(play());
    expect(mockPlayers.at(-1)?.play).toHaveBeenCalledTimes(1);
  });

  it('ignores a frame that arrives after the tile is gone', async () => {
    let finish: (frames: unknown[]) => void = () => {};
    mockThumbnails.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await tile();
    await settle();

    await screen.unmount();
    await act(async () => finish([mockFrame]));

    expect(mockPlayers[0].release).toHaveBeenCalledTimes(1);
  });

  it('asks for no frame again after the press', async () => {
    await tile();
    await settle();

    await fireEvent.press(play());

    expect(mockThumbnails).toHaveBeenCalledTimes(1);
  });
});

it('keeps the play button a button of its own while the card still opens the thread', async () => {
  await render(<Community />);
  await settle();
  const card = button(/^Utas dari raka\.run/);
  const label = `Putar video dari raka.run, ${DURATION}`;

  // Not nested inside the card's Pressable, so TalkBack can reach it.
  expect(within(card).queryByRole('button', { name: label })).toBeNull();
  expect(screen.getByRole('button', { name: label })).toBeTruthy();

  await fireEvent.press(button(label));
  expect(router.push).not.toHaveBeenCalled();
  expect(screen.getByTestId('video-view', hidden)).toBeTruthy();

  await fireEvent.press(card);
  expect(router.push).toHaveBeenCalledWith('/post/v1');
});
