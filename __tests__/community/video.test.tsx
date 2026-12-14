// F3-2 section 4.7: local video playback and the stored preview image, with expo-video mocked.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react-native';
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
};
const mockPlayers: MockPlayer[] = [];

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
  return {
    Image: (props: object) => createElement(View, { ...props, testID: 'frame' }),
  };
});

jest.mock('expo-router', () => ({
  router: {
    push: jest.fn(),
    back: jest.fn(),
    replace: jest.fn(),
    canGoBack: jest.fn(),
  },
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
  useLocalSearchParams: jest.fn(),
  usePreventRemove: () => () => {},
}));
jest.mock('../../src/features/community/pickMedia', () => ({
  pickMedia: jest.fn(),
}));
jest.mock('../../src/features/community/data', () => {
  const actual = jest.requireActual('../helpers/fakeCommunity');
  return {
    ...actual,
    fetchFeed: jest.fn(),
    fetchPost: jest.fn(),
    fetchStories: jest.fn(),
  };
});

const URI = 'file:///clip.mp4';
const THUMB = 'file:///thumb.jpg';
const video = {
  kind: 'video',
  uri: URI,
  durationMs: 75_000,
  thumbnailUri: null,
} as const;
const framed = { ...video, thumbnailUri: THUMB } as const;
const DURATION = 'durasi 1 menit 15 detik';
const hidden = { includeHiddenElements: true };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const settle = () => act(async () => {});
const post = {
  id: 'v1',
  authorId: 'author-raka',
  authorUsername: 'raka.run',
  authorLabels: [],
  text: 'Klip',
  media: video,
  createdAt: new Date().toISOString(),
  likeCount: 0,
  likedByMe: false,
  followingAuthor: false,
  replyCount: 0,
} as data.Post;
const story = {
  id: 'sv',
  authorId: 'author-bima',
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
  jest
    .mocked(data.fetchFeed)
    .mockReset()
    .mockResolvedValue({ posts: [post], next: null, error: null });
  jest.mocked(data.fetchPost).mockReset().mockResolvedValue({ post, replies: [], error: null });
  jest
    .mocked(data.fetchStories)
    .mockReset()
    .mockResolvedValue({
      group: {
        authorId: 'author-bima',
        authorUsername: 'bima.lift',
        authorLabels: [],
        stories: [story],
        hasUnseen: false,
      },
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

afterEach(async () => {
  // Unmount VirtualizedList before its scheduled cell update runs outside act.
  await cleanup();
  try {
    expect(from).not.toHaveBeenCalled();
    logs.forEach((log) => expect(log).not.toHaveBeenCalled());
  } finally {
    jest.restoreAllMocks();
  }
});

const CASES = [
  ['feed card', `Putar video dari raka.run, ${DURATION}`, () => <Community />],
  ['thread detail', `Putar video dari raka.run, ${DURATION}`, () => <Post />],
] as const;

it.each(CASES)('plays a local video only after a press in the %s', async (_n, label, ui) => {
  await render(ui());
  await settle();

  expect(button(label)).toBeTruthy();
  expect(screen.queryByTestId('video-view', hidden)).toBeNull();
  // No player exists before the press.
  expect(mockPlayers).toHaveLength(0);

  await fireEvent.press(button(label));

  expect(screen.getByTestId('video-view', hidden).props).toMatchObject({
    nativeControls: true,
    player: mockPlayers[0],
    accessibilityLabel: label.replace('Putar ', ''),
  });
  expect(mockPlayers.map((p) => p.source)).toEqual([URI]);
  expect(mockPlayers[0].play).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: label })).toBeNull();
});

it('plays from the new-post preview and keeps the picked uri', async () => {
  await render(<NewPost />);
  await fireEvent.press(button('Tambah video'));
  await settle();
  expect(mockPlayers).toHaveLength(0);

  await fireEvent.press(button(`Putar video dari dina.run, ${DURATION}`));

  expect(mockPlayers.map((p) => p.source)).toEqual([URI]);
  expect(mockPlayers[0].play).toHaveBeenCalledTimes(1);
});

it('keeps a dummy video without a file as a static tile with no player', async () => {
  await render(
    <MediaView
      media={{
        kind: 'video',
        uri: null,
        durationMs: 15_000,
        thumbnailUri: null,
      }}
      author="bima.lift"
    />,
  );
  await settle();

  expect(
    screen.getByRole('image', {
      name: 'Video dari bima.lift, durasi 0 menit 15 detik',
    }),
  ).toBeTruthy();
  expect(screen.getByText('Video · 0:15')).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(mockPlayers).toEqual([]);
});

it('pauses the playing player when it unmounts', async () => {
  await render(<MediaView media={video} author="raka.run" />);
  await fireEvent.press(button(`Putar video dari raka.run, ${DURATION}`));
  expect(mockPlayers[0].pause).not.toHaveBeenCalled();

  await screen.unmount();

  expect(mockPlayers[0].pause).toHaveBeenCalledTimes(1);
  expect(mockPlayers[0].release).toHaveBeenCalledTimes(1);
});

it('survives a player that is already released', async () => {
  await render(<MediaView media={video} author="raka.run" />);
  await fireEvent.press(button(`Putar video dari raka.run, ${DURATION}`));
  mockPlayers[0].pause.mockImplementation(() => {
    throw new Error('released');
  });

  await expect(screen.unmount()).resolves.not.toThrow();
});

it('draws the story tap zones above the autoplaying video, so a tap still moves', async () => {
  await render(<StoryScreen />);
  await settle();

  // A later sibling is drawn on top: the zone must come after the player.
  const all = screen.container.queryAll(() => true);
  const next = all.indexOf(button('Story berikutnya') as never);
  const player = all.indexOf(screen.getByTestId('video-view', hidden) as never);
  expect(next).toBeGreaterThan(-1);
  expect(player).toBeGreaterThan(-1);
  expect(player).toBeLessThan(next);
  expect(router.replace).not.toHaveBeenCalled();
});

describe('preview image', () => {
  const tile = (media: typeof video | typeof framed) =>
    render(<MediaView media={media} author="raka.run" />);
  const play = () => button(`Putar video dari raka.run, ${DURATION}`);

  it('draws the stored image inside the play button', async () => {
    await tile(framed);

    expect(within(play()).getByTestId('frame', hidden).props).toMatchObject({
      source: { uri: THUMB },
      accessible: false,
      contentFit: 'cover',
    });
    expect(screen.getByText('Video · 1:15')).toBeTruthy();
    expect(mockPlayers).toHaveLength(0);
  });

  it('keeps the grey tile and play button without an image', async () => {
    await tile(video);

    expect(screen.queryByTestId('frame', hidden)).toBeNull();
    expect(screen.getByText('Video · 1:15')).toBeTruthy();
    await fireEvent.press(play());
    expect(mockPlayers).toHaveLength(1);
    expect(mockPlayers[0].play).toHaveBeenCalledTimes(1);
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
