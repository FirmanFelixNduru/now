// F3-3 phone feedback: story video autoplays muted and looped; media keeps its own shape.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';
import { StyleSheet } from 'react-native';

import StoryScreen from '../../app/(app)/story/[username]';
import * as data from '../../src/features/community/data';
import { MediaView } from '../../src/features/community/PostCard';
import { fake } from '../helpers/fakeSupabase';

type MockPlayer = {
  source: unknown;
  muted: boolean;
  loop: boolean;
  mutedAtPlay: boolean[];
  play: jest.Mock;
  pause: jest.Mock;
  release: jest.Mock;
};
const mockPlayers: MockPlayer[] = [];
const mockBlurs: (() => void)[] = [];

jest.mock('expo-video', () => {
  const { createElement, useEffect, useState } = require('react');
  const { View } = require('react-native');
  return {
    useVideoPlayer: (source: unknown, setup?: (player: unknown) => void) => {
      const [player] = useState(() => {
        const created: MockPlayer = {
          source,
          muted: false,
          loop: false,
          mutedAtPlay: [],
          play: jest.fn(() => created.mutedAtPlay.push(created.muted)),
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
  return { Image: (props: object) => createElement(View, { ...props, testID: 'preview' }) };
});
jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(() => true) },
  useFocusEffect: (effect: () => () => void) =>
    require('react').useEffect(() => {
      const blur = effect();
      mockBlurs.push(blur);
      return blur;
    }, [effect]),
  useLocalSearchParams: jest.fn(),
}));
jest.mock('../../src/features/community/data', () => {
  const actual = jest.requireActual('../helpers/fakeCommunity');
  return { ...actual, fetchStories: jest.fn(), markStorySeen: jest.fn() };
});

const PORTRAIT = { width: 1080, height: 1920 };
const LANDSCAPE = { width: 1920, height: 1080 };
const hidden = { includeHiddenElements: true };
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const clip = (uri: string, size: object = PORTRAIT): data.PostMedia => ({
  kind: 'video',
  uri,
  durationMs: 5000,
  thumbnailUri: null,
  ...size,
});

async function open(...media: data.PostMedia[]) {
  const stories = media.map((item, i) => ({
    id: `s${i}`,
    authorId: 'author-bima',
    authorUsername: 'bima.lift',
    authorLabels: [],
    text: '',
    media: item,
    createdAt: new Date().toISOString(),
    seenByMe: false,
  }));
  jest.mocked(data.fetchStories).mockResolvedValue({
    group: { authorId: 'author-bima', authorUsername: 'bima.lift', authorLabels: [], stories, hasUnseen: true },
    error: null,
  });
  await render(<StoryScreen />);
  await act(async () => {});
}

let account = 0;
beforeEach(() => {
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: `story-video-${++account}` } });
  mockPlayers.length = 0;
  mockBlurs.length = 0;
  jest.mocked(data.markStorySeen).mockReset().mockResolvedValue({ error: null });
  jest.mocked(useLocalSearchParams).mockReturnValue({ username: 'bima.lift' });
});

const expectAutoplayMuted = (player: MockPlayer, uri: string) => {
  expect(player.source).toBe(uri);
  expect(player.mutedAtPlay).toEqual([true]);
  expect(player.muted).toBe(true);
  expect(player.loop).toBe(true);
};

describe('story video', () => {
  it('autoplays muted and looped on show, without native controls', async () => {
    await open(clip('file:///a.mp4'));

    expect(mockPlayers).toHaveLength(1);
    expectAutoplayMuted(mockPlayers[0]!, 'file:///a.mp4');
    expect(screen.getByTestId('video-view', hidden).props).toMatchObject({
      nativeControls: false,
      contentFit: 'contain',
    });
    expect(screen.queryByRole('button', { name: /^Putar video/ })).toBeNull();
  });

  it('releases on move and starts the next one muted again, both directions', async () => {
    await open(clip('file:///a.mp4'), clip('file:///b.mp4'));
    await press('Nyalakan suara');

    await press('Story berikutnya');
    expect(mockPlayers).toHaveLength(2);
    expect(mockPlayers[0]!.release).toHaveBeenCalledTimes(1);
    expectAutoplayMuted(mockPlayers[1]!, 'file:///b.mp4');
    expect(screen.getByRole('button', { name: 'Nyalakan suara' })).toBeTruthy();

    await press('Story sebelumnya');
    expect(mockPlayers[1]!.release).toHaveBeenCalledTimes(1);
    expectAutoplayMuted(mockPlayers[2]!, 'file:///a.mp4');
  });

  it('releases the player when the viewer closes', async () => {
    await open(clip('file:///a.mp4'));

    await screen.unmount();

    expect(mockPlayers[0]!.release).toHaveBeenCalledTimes(1);
  });

  it('pauses when the screen loses focus', async () => {
    await open(clip('file:///a.mp4'));

    await act(async () => mockBlurs.at(-1)!());

    expect(mockPlayers[0]!.pause).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Putar' })).toBeTruthy();
  });

  it('turns sound on and off, and pauses and resumes, without changing story', async () => {
    await open(clip('file:///a.mp4'), clip('file:///b.mp4'));
    const player = mockPlayers[0]!;

    await press('Nyalakan suara');
    expect(player.muted).toBe(false);
    await press('Matikan suara');
    expect(player.muted).toBe(true);
    await press('Jeda');
    expect(player.pause).toHaveBeenCalledTimes(1);
    await press('Putar');
    expect(player.play).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('button', { name: 'Jeda' })).toBeTruthy();
    expect(mockPlayers).toHaveLength(1);
    expect(screen.getByRole('text', { name: 'Story 1 dari 2' })).toBeTruthy();
  });

  it('never creates a player for an untrusted video', async () => {
    await open(clip('https://contoh.com/a.mp4'));

    expect(mockPlayers).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Nyalakan suara' })).toBeNull();
  });
});

describe('shape', () => {
  type Node = { props: { style?: unknown; onLayout?: unknown }; parent: Node | null };
  const flat = (node: unknown) =>
    (StyleSheet.flatten((node as Node).props.style as never) ?? {}) as Record<string, unknown>;
  const layout = async (width: number, height: number) => {
    // The stage is the nearest measured view around the tap zones.
    let stage = screen.getByRole('button', { name: 'Story berikutnya' }) as unknown as Node;
    while (!stage.props.onLayout) stage = stage.parent!;
    await fireEvent(stage as never, 'layout', { nativeEvent: { layout: { width, height } } });
  };
  const frame = () => flat((screen.getByTestId('video-view', hidden) as unknown as Node).parent);
  const photo = (size: { width: number; height: number }) =>
    ({ kind: 'photo', uri: 'file:///a.jpg', ...size }) as const;

  it.each([
    ['portrait', PORTRAIT, { width: 337.5, height: 600 }],
    ['landscape', LANDSCAPE, { width: 400, height: 225 }],
  ])('fits a %s story video and photo inside a 400 x 600 stage', async (_n, size, box) => {
    await open(clip('file:///a.mp4', size));
    await layout(400, 600);
    expect(frame()).toMatchObject({ ...box, aspectRatio: size.width / size.height });
    await screen.unmount();

    await open(photo(size));
    await layout(400, 600);
    const image = screen.getByLabelText('Foto dari bima.lift');
    expect(flat(image)).toMatchObject({ ...box, aspectRatio: size.width / size.height });
  });

  it.each([
    ['1080x1920', PORTRAIT],
    ['1920x1080', LANDSCAPE],
    ['a very tall 100x900', { width: 100, height: 900 }],
  ])('keeps the ratio of %s in the feed, unclamped', async (_n, size) => {
    const ratio = size.width / size.height;
    await render(<MediaView media={photo(size)} author="raka.run" />);
    expect(flat(screen.getByLabelText('Foto dari raka.run')).aspectRatio).toBe(ratio);
    await screen.unmount();

    await render(<MediaView media={clip('file:///a.mp4', size)} author="raka.run" />);
    const tile = screen.getByRole('button', { name: /^Putar video/ });
    expect(flat(tile).aspectRatio).toBe(ratio);
    expect(mockPlayers).toHaveLength(0);
    await fireEvent.press(tile);
    expect(flat(screen.getByTestId('video-view', hidden)).aspectRatio).toBe(ratio);
  });

  it('gives an old video the preview ratio, else 16:9', async () => {
    const old = { ...clip('file:///a.mp4', {}), thumbnailUri: 'file:///t.jpg' } as data.PostMedia;
    await render(<MediaView media={old} author="raka.run" />);
    const tile = () => screen.getByRole('button', { name: /^Putar video/ });
    expect(flat(tile()).aspectRatio).toBe(16 / 9);

    await fireEvent(screen.getByTestId('preview', hidden), 'load', { source: { width: 405, height: 720 } });

    expect(flat(tile()).aspectRatio).toBe(405 / 720);
  });

  it('does the same for an old story video', async () => {
    await open({ ...clip('file:///a.mp4', {}), thumbnailUri: 'file:///t.jpg' } as data.PostMedia);
    expect(frame().aspectRatio).toBe(16 / 9);

    await fireEvent(screen.getByTestId('preview', hidden), 'load', { source: { width: 405, height: 720 } });

    expect(frame().aspectRatio).toBe(405 / 720);
  });
});
