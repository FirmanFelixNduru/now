// F3-5 acceptance criteria 16, 17, 18, 20 and 21 (docs/contracts/F3-5.md, sections 4 and 6).
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert, StyleSheet } from 'react-native';

import Community from '../../app/(app)/(tabs)/community';
import InboxScreen from '../../app/(app)/messages/index';
import ReportScreen from '../../app/(app)/report';
import UserScreen from '../../app/(app)/user/[username]';
import { IconBadgeButton } from '../../src/components/ui/IconBadgeButton';
import * as data from '../../src/features/messages/data';
import * as fakeMessages from '../helpers/fakeMessages';
import * as fakeSafety from '../helpers/fakeSafety';
import * as search from '../helpers/fakeSearch';
import * as rec from '../helpers/recordingSupabase';

// Each call of the returned function is one more focus of the screen.
let mockFocus: (() => void)[] = [];
jest.mock('expo-router', () => ({
  router: {
    push: jest.fn(),
    back: jest.fn(),
    replace: jest.fn(),
    dismissTo: jest.fn(),
    canGoBack: jest.fn(),
  },
  useLocalSearchParams: jest.fn(),
  useFocusEffect: (effect: () => void) =>
    require('react').useEffect(() => {
      mockFocus.push(effect);
      return effect();
    }, [effect]),
  Redirect: () => null,
}));
jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));
jest.mock('../../src/features/community/data', () =>
  jest.requireActual('../helpers/fakeCommunity'),
);
jest.mock('../../src/features/search/data', () => jest.requireActual('../helpers/fakeSearch'));
jest.mock('../../src/features/messages/data', () => {
  const actual = jest.requireActual('../helpers/fakeMessages');
  return {
    ...actual,
    fetchThreads: jest.fn(),
    fetchUnreadCount: jest.fn(),
    fetchHiddenReportable: jest.fn(),
  };
});

const fetchThreads = jest.mocked(data.fetchThreads);
const fetchUnread = jest.mocked(data.fetchUnreadCount);
const fetchHidden = jest.mocked(data.fetchHiddenReportable);

let account = 0;
beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 12, 9, 0));
  rec.reset();
  rec.fake.reset();
  search.resetSearch();
  fakeSafety.resetSafety();
  fakeMessages.resetMessages();
  rec.fake.emit('SIGNED_IN', { user: { id: `inbox-${++account}` } });
  fetchThreads.mockReset().mockImplementation(fakeMessages.fetchThreads);
  fetchUnread.mockReset().mockImplementation(fakeMessages.fetchUnreadCount);
  fetchHidden.mockReset().mockImplementation(fakeMessages.fetchHiddenReportable);
  for (const fn of [router.push, router.back, router.replace, router.dismissTo]) {
    jest.mocked(fn).mockReset();
  }
  jest.mocked(router.canGoBack).mockReset().mockReturnValue(true);
  mockFocus = [];
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const settle = () => act(async () => {});
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => {
  await fireEvent.press(button(name));
  await settle();
};
const refocus = () =>
  act(async () => {
    for (const effect of new Set(mockFocus)) effect();
  });

describe('IconBadgeButton', () => {
  const view = (count: number, onPress = () => {}) =>
    render(<IconBadgeButton icon="chatbubble-outline" label="Pesan" count={count} onPress={onPress} />);

  it('has a plain label and no badge at 0', async () => {
    await view(0);

    expect(button('Pesan')).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
  });

  it.each([
    [1, '1'],
    [99, '99'],
    [100, '99+'],
  ])('shows %i as %s and speaks the number', async (count, shown) => {
    const onPress = jest.fn();
    await view(count, onPress);

    expect(screen.getByText(shown, { includeHiddenElements: true })).toBeTruthy();
    await press(`Pesan, ${count} belum dibaca`);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('is at least 48 by 48', async () => {
    await view(0);

    const style = StyleSheet.flatten(button('Pesan').props.style);
    expect(style.minWidth).toBeGreaterThanOrEqual(48);
    expect(style.minHeight).toBeGreaterThanOrEqual(48);
  });
});

describe('Community', () => {
  it('shows the unread number, reloads it on focus and opens the inbox', async () => {
    await render(<Community />);
    await settle();

    await press('Pesan, 1 belum dibaca');
    expect(router.push).toHaveBeenCalledWith('/messages');

    fakeMessages.receive('maya.swim', 'jam 7');
    await refocus();

    expect(button('Pesan, 2 belum dibaca')).toBeTruthy();
  });

  it.each([
    ['an error result', () => fetchUnread.mockResolvedValue({ count: 0, error: 'network' })],
    ['a rejected request', () => fetchUnread.mockRejectedValue(new Error('offline'))],
  ])('keeps the old number after %s', async (_n, fail) => {
    await render(<Community />);
    await settle();
    fail();

    await refocus();

    expect(button('Pesan, 1 belum dibaca')).toBeTruthy();
  });
});

describe('inbox', () => {
  async function open() {
    await render(<InboxScreen />);
    await settle();
  }

  it('shows the loading state', async () => {
    fetchThreads.mockReturnValue(new Promise(() => {}));
    await open();

    expect(screen.getByRole('header', { name: 'Pesan' })).toBeTruthy();
    expect(screen.getByLabelText('Memuat pesan')).toBeTruthy();
  });

  it.each([
    ['an error result', () => fakeMessages.failNext('network')],
    ['a rejected request', () => void fetchThreads.mockRejectedValueOnce(new Error('offline'))],
  ])('shows the failure after %s and retries', async (_n, fail) => {
    fail();
    await open();
    expect(screen.getByText('Pesan belum bisa dimuat.')).toBeTruthy();

    await press('Coba lagi');

    expect(button(/^raka\.run, /)).toBeTruthy();
  });

  it('shows the empty state', async () => {
    fakeMessages.emptyChats();
    await open();

    expect(
      screen.getByText('Belum ada pesan. Buka profil seseorang lalu ketuk Kirim pesan.'),
    ).toBeTruthy();
  });

  it('lists threads newest first with their spoken labels and opens one', async () => {
    await open();

    const rows = screen
      .getAllByRole('button', { name: /^(raka|sari|maya)\./ })
      .map((node) => node.props.accessibilityLabel);
    expect(rows).toEqual([
      'raka.run, 1 pesan belum dibaca, Oke, bawa air ya., 5 menit lalu, Label akun: Coach',
      'sari.yoga, Foto, 1 hari lalu, Label akun: Coach dan Partner',
      'maya.swim, Kamu: Kolam buka jam berapa?, 1 hari lalu, Label akun: Partner',
    ]);
    expect(screen.getByText('Foto')).toBeTruthy();
    expect(screen.getByText('Kamu: Kolam buka jam berapa?')).toBeTruthy();

    await press(/^sari\.yoga, /);
    expect(router.push).toHaveBeenCalledWith('/messages/sari.yoga');
  });

  it('marks an unread thread with a bold name and a number, not colour alone', async () => {
    await open();
    const weight = (name: string) =>
      StyleSheet.flatten(screen.getByText(name).props.style).fontWeight;

    expect(weight('raka.run')).toBe('800');
    expect(weight('maya.swim')).toBe('400');
    expect(screen.getByText('1')).toBeTruthy();
    for (const row of screen.getAllByRole('button', { name: /^(raka|sari|maya)\./ })) {
      expect(StyleSheet.flatten(row.props.style).minHeight).toBeGreaterThanOrEqual(56);
    }
  });

  it('reloads on focus and keeps the list when the reload fails', async () => {
    await open();
    fakeMessages.receive('maya.swim', 'jam 7');
    await refocus();
    expect(button(/^maya\.swim, 1 pesan belum dibaca, jam 7/)).toBeTruthy();

    fakeMessages.failNext('network');
    await refocus();

    expect(button(/^maya\.swim, /)).toBeTruthy();
    expect(screen.queryByText('Pesan belum bisa dimuat.')).toBeNull();
  });

  const UNAVAILABLE = 'Percakapan tidak tersedia';
  const REPORT = 'Laporkan pesan terakhir dari percakapan tidak tersedia';
  const EMPTY = 'Belum ada pesan. Buka profil seseorang lalu ketuk Kirim pesan.';

  it('shows a nameless row for a hidden conversation and reports its last message', async () => {
    const { messages } = await fakeMessages.fetchMessages('user-raka.run');
    fakeMessages.hide('raka.run');
    await open();

    expect(screen.getByText(UNAVAILABLE)).toBeTruthy();
    expect(screen.queryByText('raka.run')).toBeNull();
    expect(screen.queryByText('Oke, bawa air ya.')).toBeNull();
    await press(REPORT);

    const last = messages.findLast((item) => !item.mine)!;
    expect(router.push).toHaveBeenCalledWith(`/report?kind=message&id=${last.id}`);
  });

  it('shows no empty text when only hidden rows exist', async () => {
    fetchThreads.mockResolvedValue({ threads: [], error: null });
    fakeMessages.hide('raka.run');
    await open();

    expect(screen.getByText(UNAVAILABLE)).toBeTruthy();
    expect(screen.queryByText(EMPTY)).toBeNull();
  });

  it.each([
    ['an error result', () => fetchHidden.mockResolvedValue({ messageIds: [], error: 'network' })],
    ['a rejected request', () => fetchHidden.mockRejectedValue(new Error('offline'))],
  ])('keeps the list without hidden rows after %s', async (_n, fail) => {
    fail();
    await open();

    expect(button(/^raka\.run, /)).toBeTruthy();
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
  });

  it('goes to Community without history', async () => {
    jest.mocked(router.canGoBack).mockReturnValue(false);
    await open();

    await press('Kembali');

    expect(router.replace).toHaveBeenCalledWith('/community');
  });
});

describe('profile of another account', () => {
  async function open(username = 'raka.run') {
    jest.mocked(useLocalSearchParams).mockReturnValue({ username });
    await render(<UserScreen />);
    await settle();
  }

  it('has "Kirim pesan" that opens the conversation', async () => {
    await open();

    await press('Kirim pesan ke raka.run');

    expect(router.push).toHaveBeenCalledWith('/messages/raka.run');
  });

  it('has no "Kirim pesan" in the blocked state', async () => {
    void fakeSafety.blockUser('user-raka.run');
    await open();

    expect(screen.getByText('Kamu memblokir akun ini.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Kirim pesan/ })).toBeNull();
  });
});

// The report screen with the real safety data layer.
describe('report a message', () => {
  const ID = '0c1d2e3f-0000-4000-8000-000000000001';
  const SENDER = '0c1d2e3f-0000-4000-8000-000000000002';

  it('titles it, sends kind "message" and blocks back to the inbox', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({ kind: 'message', id: ID });
    rec.answer('messages', {
      data: { author_id: SENDER, author: { username: 'raka.run' } },
    });
    await render(<ReportScreen />);
    await settle();
    expect(screen.getByRole('header', { name: 'Laporkan pesan' })).toBeTruthy();

    await fireEvent.press(screen.getByRole('radio', { name: /Spam atau penipuan$/ }));
    await press('Kirim laporan');

    const reads = rec.calls.filter((call) => call.table === 'messages');
    expect(reads[0].ops).toEqual([
      ['select', 'author_id:sender_id, author:profiles!sender_id(username)'],
      ['eq', 'id', ID],
      ['maybeSingle'],
    ]);
    const report = rec.calls.find((call) => call.table === 'reports');
    expect(report?.ops[0]).toEqual([
      'insert',
      { target_kind: 'message', target_id: ID, reason: 'spam' },
    ]);
    expect(
      screen.getByText('Laporan terkirim. Terima kasih, admin akan meninjaunya.'),
    ).toBeTruthy();

    await press('Blokir raka.run');
    const alert = jest.mocked(Alert.alert).mock.calls.at(-1);
    await act(async () => alert?.[2]?.find((item) => item.text === 'Blokir')?.onPress?.());

    expect(router.dismissTo).toHaveBeenCalledWith('/messages');
    expect(rec.calls.find((call) => call.table === 'rpc:set_blocking_for_session')?.ops[0]).toEqual([
      'rpc',
      { expected_user_id: `inbox-${account}`, target_user_id: SENDER, blocking: true },
    ]);
  });

  it('rejects an id that is not a UUID without any request', async () => {
    jest.mocked(useLocalSearchParams).mockReturnValue({ kind: 'message', id: 'm1' });

    await render(<ReportScreen />);

    expect(screen.getByText('Konten tidak ditemukan.')).toBeTruthy();
    expect(rec.calls).toEqual([]);
  });
});

// Criterion 20: what __tests__/safety/forbidden.test.ts does not cover already.
declare const __dirname: string;
const fs = jest.requireActual<{
  readdirSync: (path: string) => string[];
  readFileSync: (path: string, encoding: 'utf8') => string;
}>('fs');

it('never builds a PostgREST filter string in the message code', () => {
  const root = `${__dirname}/../..`;
  const files = ['app/(app)/messages', 'src/features/messages'].flatMap((dir) =>
    fs.readdirSync(`${root}/${dir}`).map((name) => `${dir}/${name}`),
  );

  expect(files.length).toBeGreaterThanOrEqual(4);
  for (const call of ['.or(', '.ilike(', '.like(', '.filter(`']) {
    expect(files.filter((file) => fs.readFileSync(`${root}/${file}`, 'utf8').includes(call))).toEqual(
      [],
    );
  }
});
