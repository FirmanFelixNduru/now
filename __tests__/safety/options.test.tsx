// F3-4 criterion 16: option buttons, menus and the block flow (contract section 6.1).
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import type { ReactElement } from 'react';
import { Alert, type AlertButton } from 'react-native';

import Community from '../../app/(app)/(tabs)/community';
import PostScreen from '../../app/(app)/post/[id]';
import StoryScreen from '../../app/(app)/story/[username]';
import { PostCard } from '../../src/features/community/PostCard';
import * as safety from '../../src/features/safety/data';
import * as community from '../helpers/fakeCommunity';
import { fake } from '../helpers/fakeSupabase';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
  useLocalSearchParams: jest.fn(),
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
jest.mock('../../src/features/community/data', () =>
  jest.requireActual('../helpers/fakeCommunity'),
);
jest.mock('../../src/features/safety/data', () => {
  const actual = jest.requireActual('../helpers/fakeSafety');
  return { ...actual, blockUser: jest.fn() };
});

const actual = jest.requireActual<typeof import('../helpers/fakeSafety')>('../helpers/fakeSafety');
const blockUser = jest.mocked(safety.blockUser);

let account = 0;
let me = '';
let alert: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 11, 9, 0));
  fake.reset();
  me = `options-${++account}`;
  fake.emit('SIGNED_IN', { user: { id: me } });
  blockUser.mockReset().mockImplementation(actual.blockUser);
  jest.mocked(router.push).mockReset();
  jest.mocked(router.back).mockReset();
  jest.mocked(router.replace).mockReset();
  jest.mocked(router.canGoBack).mockReset().mockReturnValue(true);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const button = (name: string) => screen.queryByRole('button', { name });
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const lastButtons = () => (alert.mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
const options = () => lastButtons().map((item) => item.text);
const choose = (text: string) =>
  act(async () => {
    lastButtons()
      .find((item) => item.text === text)
      ?.onPress?.();
  });
const card = (name: string) =>
  screen.queryAllByRole('button', { name: new RegExp(`^Utas dari ${name.replace('.', '\\.')}`) });

async function mount(element: ReactElement) {
  await render(element);
  await act(async () => {});
}

describe('PostCard', () => {
  const post = async (authorId: string) => {
    const [first] = (await community.fetchFeed()).posts;
    return { ...first!, authorId };
  };

  it('has no options button on an own thread', async () => {
    await mount(<PostCard post={await post(me)} onLikeChange={() => {}} onBlocked={() => {}} />);

    expect(screen.queryByRole('button', { name: /^Opsi / })).toBeNull();
  });

  it('has no options button without onBlocked', async () => {
    await mount(<PostCard post={await post('user-raka.run')} onLikeChange={() => {}} />);

    expect(screen.queryByRole('button', { name: /^Opsi / })).toBeNull();
  });
});

describe('feed', () => {
  it('ignores a block confirmation opened by a preceding session', async () => {
    await mount(<Community />);
    await press('Opsi utas raka.run');
    await choose('Blokir raka.run');
    fake.emit('SIGNED_IN', { user: { id: 'another-account' } });
    await choose('Blokir');
    expect(blockUser).not.toHaveBeenCalled();
  });
  it('does not alert or remove a card for a block result from a preceding session', async () => {
    let finish = (_value: { error: 'network' }) => {};
    blockUser.mockReturnValue(new Promise((done) => { finish = done; }));
    await mount(<Community />);
    await press('Opsi utas raka.run');
    await choose('Blokir raka.run');
    await choose('Blokir');
    const calls = alert.mock.calls.length;
    fake.emit('SIGNED_IN', { user: { id: 'another-account' } });
    await act(async () => finish({ error: 'network' }));
    expect(alert).toHaveBeenCalledTimes(calls);
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect(card('raka.run')).toHaveLength(1);
  });
  it('offers report, block and cancel, and opens the report screen', async () => {
    await mount(<Community />);
    expect(button('Opsi utas dina.run')).toBeNull();

    await press('Opsi utas raka.run');
    expect(alert).toHaveBeenLastCalledWith('raka.run', undefined, expect.any(Array));
    expect(options()).toEqual(['Laporkan utas', 'Blokir raka.run', 'Batal']);
    await choose('Laporkan utas');

    expect(router.push).toHaveBeenCalledWith(
      '/report?kind=post&id=p1',
    );
  });

  it('confirms before blocking, then removes every card of that author', async () => {
    await mount(<Community />);
    expect(card('raka.run')).toHaveLength(1);

    await press('Opsi utas raka.run');
    await choose('Blokir raka.run');

    expect(alert).toHaveBeenLastCalledWith(
      'Blokir raka.run?',
      'Kalian tidak akan saling melihat utas, balasan, story, dan pesan, dan berhenti saling mengikuti. raka.run tidak diberi tahu.',
      expect.any(Array),
    );
    expect(lastButtons()).toMatchObject([
      { text: 'Batal', style: 'cancel' },
      { text: 'Blokir', style: 'destructive' },
    ]);
    expect(blockUser).not.toHaveBeenCalled();

    await choose('Blokir');

    expect(blockUser).toHaveBeenCalledWith('user-raka.run');
    expect(card('raka.run')).toHaveLength(0);
    expect(card('sari.yoga')).toHaveLength(1);
  });

  it('alerts and keeps the card when blocking fails', async () => {
    await mount(<Community />);
    actual.failNext('network');

    await press('Opsi utas raka.run');
    await choose('Blokir raka.run');
    await choose('Blokir');

    expect(alert).toHaveBeenLastCalledWith('Blokir', 'Belum bisa diblokir. Coba lagi.');
    expect(card('raka.run')).toHaveLength(1);
  });

  it('ignores a second press while the block is pending', async () => {
    let release = () => {};
    blockUser.mockImplementation(
      () => new Promise((resolve) => (release = () => resolve({ error: null }))),
    );
    await mount(<Community />);

    await press('Opsi utas raka.run');
    await choose('Blokir raka.run');
    await choose('Blokir');
    await choose('Blokir');
    const alerts = alert.mock.calls.length;
    await press('Opsi utas raka.run');
    await choose('Blokir raka.run');

    expect(blockUser).toHaveBeenCalledTimes(1);
    // Only the menu opened again, no second confirmation.
    expect(alert.mock.calls.length).toBe(alerts + 1);
    await act(async () => release());
  });
});

describe('thread', () => {
  const open = async (id: string) => {
    jest.mocked(useLocalSearchParams).mockReturnValue({ id });
    await mount(<PostScreen />);
  };

  it('has no options on an own thread or own reply', async () => {
    await community.createReply('p2', 'Balasanku');
    await open('p2');

    expect(screen.getByText('Balasanku')).toBeTruthy();
    expect(button('Opsi utas dina.run')).toBeNull();
    expect(button('Opsi balasan dina.run')).toBeNull();
    expect(screen.getAllByRole('button', { name: /^Opsi balasan / })).toHaveLength(2);
  });

  it('reports a reply', async () => {
    await open('p2');

    await press('Opsi balasan bima.lift');
    expect(options()).toEqual(['Laporkan balasan', 'Blokir', 'Batal']);
    await choose('Laporkan balasan');

    expect(router.push).toHaveBeenCalledWith(
      '/report?kind=reply&id=r3',
    );
  });

  it('blocking a replier keeps the thread and drops their reply', async () => {
    await open('p2');

    await press('Opsi balasan bima.lift');
    await choose('Blokir');
    await choose('Blokir');

    expect(screen.queryByText('Pace-nya stabil, mantap!')).toBeNull();
    expect(screen.getByText('Besok recovery run saja ya.')).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
  });

  it('blocking the thread author goes back', async () => {
    await open('p1');

    await press('Opsi utas raka.run');
    await choose('Blokir raka.run');
    await choose('Blokir');

    expect(router.back).toHaveBeenCalledTimes(1);
  });
});

describe('story viewer', () => {
  const open = async (username: string) => {
    jest.mocked(useLocalSearchParams).mockReturnValue({ username });
    await mount(<StoryScreen />);
  };

  it('has no options on an own story', async () => {
    await community.createStory({ text: 'Punyaku', media: null });
    await open('dina.run');

    expect(screen.getByText('Punyaku')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Opsi / })).toBeNull();
  });

  it('reports a story', async () => {
    await open('sari.yoga');

    await press('Opsi story sari.yoga');
    expect(options()).toEqual(['Laporkan story', 'Blokir', 'Batal']);
    await choose('Laporkan story');

    expect(router.push).toHaveBeenCalledWith(
      '/report?kind=story&id=s3',
    );
  });

  it('closes after blocking', async () => {
    await open('sari.yoga');

    await press('Opsi story sari.yoga');
    await choose('Blokir');
    await choose('Blokir');

    expect(blockUser).toHaveBeenCalledWith('user-sari.yoga');
    expect(router.back).toHaveBeenCalledTimes(1);
  });
});

// The fake resolves authors from the same content the screens show.
describe('fake fetchContentAuthor', () => {
  it.each([
    ['post', 'p1', 'raka.run'],
    ['reply', 'r3', 'bima.lift'],
    ['story', 's3', 'sari.yoga'],
  ] as const)('%s %s belongs to %s, until that author is blocked', async (kind, id, username) => {
    expect(await actual.fetchContentAuthor(kind, id)).toEqual({
      userId: `user-${username}`,
      username,
    });
    await actual.blockUser(`user-${username}`);
    expect(await actual.fetchContentAuthor(kind, id)).toBeNull();
  });
});
