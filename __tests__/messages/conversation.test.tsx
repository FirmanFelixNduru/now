// F3-5 acceptance criteria 19 and 21 (docs/contracts/F3-5.md, sections 4 and 6.4).
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert, AppState, StyleSheet, type AlertButton } from 'react-native';

import ConversationScreen from '../../app/(app)/messages/[username]';
import { pickMedia } from '../../src/features/community/pickMedia';
import * as data from '../../src/features/messages/data';
import * as safety from '../../src/features/safety/data';
import * as fakeMessages from '../helpers/fakeMessages';
import * as fakeSafety from '../helpers/fakeSafety';
import * as search from '../helpers/fakeSearch';
import { fake } from '../helpers/fakeSupabase';

// Mounted focus effects and their cleanups, so a test can blur and refocus without unmounting.
const mockFocused = new Map<() => () => void, () => void>();
jest.mock('expo-router', () => ({
  router: {
    push: jest.fn(),
    back: jest.fn(),
    replace: jest.fn(),
    dismissTo: jest.fn(),
    canGoBack: jest.fn(),
  },
  useLocalSearchParams: jest.fn(),
  useFocusEffect: (effect: () => () => void) =>
    require('react').useEffect(() => {
      mockFocused.set(effect, effect());
      return () => {
        mockFocused.get(effect)?.();
        mockFocused.delete(effect);
      };
    }, [effect]),
  Redirect: ({ href }: { href: string }) =>
    require('react').createElement(require('react-native').Text, null, `redirect:${href}`),
}));
jest.mock('../../src/features/messages/data', () => {
  const actual = jest.requireActual('../helpers/fakeMessages');
  return { ...actual, fetchMessages: jest.fn(), sendMessage: jest.fn(), markRead: jest.fn() };
});
jest.mock('../../src/features/safety/data', () => {
  const actual = jest.requireActual('../helpers/fakeSafety');
  return { ...actual, blockUser: jest.fn() };
});
jest.mock('../../src/features/search/data', () => jest.requireActual('../helpers/fakeSearch'));
jest.mock('../../src/features/community/pickMedia', () => ({ pickMedia: jest.fn() }));

const fetchMessages = jest.mocked(data.fetchMessages);
const send = jest.mocked(data.sendMessage);
const markRead = jest.mocked(data.markRead);
const block = jest.mocked(safety.blockUser);
const pick = jest.mocked(pickMedia);

let account = 0;
let alert: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 12, 9, 0));
  fake.reset();
  search.resetSearch();
  fakeMessages.resetMessages();
  fake.emit('SIGNED_IN', { user: { id: `chat-${++account}` } });
  fetchMessages.mockReset().mockImplementation(fakeMessages.fetchMessages);
  send.mockReset().mockImplementation(fakeMessages.sendMessage);
  markRead.mockReset().mockImplementation(fakeMessages.markRead);
  block.mockReset().mockImplementation(fakeSafety.blockUser);
  pick.mockReset().mockResolvedValue({ media: null, error: null });
  for (const fn of [router.push, router.back, router.replace, router.dismissTo]) {
    jest.mocked(fn).mockReset();
  }
  jest.mocked(router.canGoBack).mockReset().mockReturnValue(true);
  AppState.currentState = 'active';
  mockFocused.clear();
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

const settle = () => act(async () => {});
const blur = () => act(async () => mockFocused.forEach((cleanup) => cleanup()));
// Back from another screen: every mounted focus effect runs again.
async function refocus() {
  await blur();
  await act(async () => {
    for (const effect of [...mockFocused.keys()]) mockFocused.set(effect, effect());
  });
  await settle();
}
async function open(username = 'raka.run') {
  jest.mocked(useLocalSearchParams).mockReturnValue({ username });
  await render(<ConversationScreen />);
  await settle();
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const queryButton = (name: string | RegExp) => screen.queryByRole('button', { name });
const press = async (name: string | RegExp) => {
  await fireEvent.press(button(name));
  await settle();
};
const input = () => screen.getByLabelText('Tulis pesan');
const type = (text: string) => fireEvent.changeText(input(), text);
const wait = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const choose = (text: string) =>
  act(async () => {
    const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[];
    buttons.find((item) => item.text === text)?.onPress?.();
  });
const failWith = (error: data.MessageError) =>
  send.mockResolvedValueOnce({ message: null, error });
const message = (n: number, over: Partial<data.Message> = {}): data.Message => ({
  id: `m${n}`,
  clientKey: `key000000${n}`,
  senderId: 'user-raka.run',
  mine: false,
  text: `pesan ${n}`,
  media: null,
  createdAt: `2026-12-12T00:00:${String(n).padStart(2, '0')}.000001+00:00`,
  ...over,
});

describe('states', () => {
  it('shows the loading state', async () => {
    fetchMessages.mockReturnValue(new Promise(() => {}));
    await open();

    expect(screen.getByLabelText('Memuat percakapan')).toBeTruthy();
  });

  it('shows a failed profile load and retries', async () => {
    search.failNext();
    await open();
    expect(screen.getByText('Percakapan belum bisa dimuat.')).toBeTruthy();
    expect(queryButton('Kirim')).toBeNull();

    await press('Coba lagi');

    expect(screen.getByText('Oke, bawa air ya.')).toBeTruthy();
  });

  it('shows a failed message load and retries', async () => {
    fetchMessages.mockResolvedValueOnce({ messages: [], error: 'network' });
    await open();
    expect(screen.getByText('Percakapan belum bisa dimuat.')).toBeTruthy();

    await press('Coba lagi');

    expect(screen.getByText('Oke, bawa air ya.')).toBeTruthy();
    expect(screen.queryByText('Percakapan belum bisa dimuat.')).toBeNull();
  });

  it.each([
    ['an unknown account', 'tidak.ada'],
    ['an account that blocks you', 'raka.run'],
  ])('shows "tidak tersedia" for %s, without a composer or a request', async (kind, username) => {
    if (kind.includes('blocks')) search.blocksMe(username);
    await open(username);

    expect(screen.getByText('Percakapan tidak tersedia.')).toBeTruthy();
    expect(queryButton('Kirim')).toBeNull();
    expect(screen.queryByLabelText('Tulis pesan')).toBeNull();
    expect(fetchMessages).not.toHaveBeenCalled();
  });

  it('shows the blocked state without a composer, and unblocking restores the chat', async () => {
    void fakeSafety.blockUser('user-raka.run');
    await open();
    expect(screen.getByText('Kamu memblokir akun ini.')).toBeTruthy();
    expect(screen.queryByLabelText('Tulis pesan')).toBeNull();
    expect(queryButton(/^Opsi percakapan/)).toBeNull();
    expect(fetchMessages).not.toHaveBeenCalled();

    await press('Buka blokir raka.run');
    await choose('Buka blokir');
    await settle();

    expect(screen.getByLabelText('Tulis pesan')).toBeTruthy();
    expect(screen.getByText('Oke, bawa air ya.')).toBeTruthy();
  });

  it('greets an empty conversation', async () => {
    fakeMessages.emptyChats();
    await open('bima.lift');

    expect(screen.getByText('Belum ada pesan. Sapa @bima.lift.')).toBeTruthy();
    expect(markRead).not.toHaveBeenCalled();
  });

  it('redirects a conversation with yourself to the inbox', async () => {
    await open('dina.run');

    expect(screen.getByText('redirect:/messages')).toBeTruthy();
    expect(fetchMessages).not.toHaveBeenCalled();
  });

  it('lists the messages with spoken labels and a header that opens the profile', async () => {
    await open();

    expect(screen.getByLabelText('raka.run: Besok long run jam 6?, 30 menit lalu')).toBeTruthy();
    expect(screen.getByLabelText('Kamu: Siap, ketemu di GBK., 25 menit lalu')).toBeTruthy();
    expect(queryButton('Muat pesan sebelumnya')).toBeNull();

    await press('Profil raka.run, Label akun: Coach');
    expect(router.push).toHaveBeenCalledWith('/user/raka.run');

    await press('Kembali');
    expect(router.back).toHaveBeenCalled();
  });

  it('describes a photo message as "Foto dari …"', async () => {
    await open('sari.yoga');

    expect(screen.getByLabelText('Foto dari sari.yoga')).toBeTruthy();
    expect(screen.getByText('Pose hari ini')).toBeTruthy();
  });

  it('gives the composer buttons a touch target of at least 44', async () => {
    await open();

    for (const name of ['Kembali', 'Lampirkan foto atau video', 'Kirim']) {
      const style = StyleSheet.flatten(button(name).props.style);
      expect(style.minWidth).toBeGreaterThanOrEqual(44);
      expect(style.minHeight).toBeGreaterThanOrEqual(44);
    }
  });
});

describe('sending', () => {
  it('disables Kirim for empty and over 500 characters', async () => {
    await open();
    expect(button('Kirim')).toBeDisabled();
    await type('   ');
    expect(button('Kirim')).toBeDisabled();

    await type('a'.repeat(501));
    expect(button('Kirim')).toBeDisabled();
    expect(screen.getByText('Maksimal 500 karakter.')).toBeTruthy();

    await type('a'.repeat(500));
    expect(button('Kirim')).toBeEnabled();
    expect(screen.queryByText('Maksimal 500 karakter.')).toBeNull();
  });

  it('shows "Mengirim…", ignores a second press, then shows the sent message once', async () => {
    await open();
    fakeMessages.delay(1000);
    await type('  Halo coach  ');

    await press('Kirim');
    expect(screen.getByText('Mengirim…')).toBeTruthy();
    expect(screen.getByText('Halo coach')).toBeTruthy();
    expect(input().props.value).toBe('');
    await type('lagi');
    await press('Kirim');
    expect(send).toHaveBeenCalledTimes(1);

    await wait(1000);

    expect(screen.queryByText('Mengirim…')).toBeNull();
    expect(screen.getAllByText('Halo coach')).toHaveLength(1);
    expect(send).toHaveBeenCalledWith({
      peerId: 'user-raka.run',
      clientKey: expect.stringMatching(/^[a-z0-9]{8,32}$/),
      text: 'Halo coach',
      media: null,
    });
  });

  it.each(['network', 'invalid'] as const)(
    'offers "Kirim ulang" with the same key after %s, without a second bubble',
    async (error) => {
      await open();
      failWith(error);
      await type('Halo');
      await press('Kirim');
      expect(screen.getByText('Gagal terkirim.')).toBeTruthy();

      await press('Kirim ulang pesan');

      expect(send).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[1][0].clientKey).toBe(send.mock.calls[0][0].clientKey);
      expect(screen.queryByText('Gagal terkirim.')).toBeNull();
      expect(screen.getAllByText('Halo')).toHaveLength(1);
    },
  );

  it('treats a rejected send as a network failure', async () => {
    await open();
    send.mockRejectedValueOnce(new Error('offline'));
    await type('Halo');
    await press('Kirim');

    expect(screen.getByText('Gagal terkirim.')).toBeTruthy();
    expect(button('Kirim ulang pesan')).toBeTruthy();
  });

  it('shows "tidak bisa dikirim" without a retry for not_found', async () => {
    await open();
    failWith('not_found');
    await type('Halo');
    await press('Kirim');

    expect(screen.getByText('Pesan tidak bisa dikirim ke akun ini.')).toBeTruthy();
    expect(queryButton('Kirim ulang pesan')).toBeNull();
  });

  it('alerts when rate limited', async () => {
    await open();
    failWith('limited');
    await type('Halo');
    await press('Kirim');

    expect(alert).toHaveBeenCalledWith(
      'Pesan',
      'Kamu mengirim terlalu banyak pesan. Coba lagi nanti.',
    );
  });

  // The answer was lost but the message was stored: polling brings it back.
  it('drops the failed bubble when polling returns the same client key', async () => {
    await open();
    send.mockImplementationOnce(async (draft) => {
      await fakeMessages.sendMessage(draft);
      return { message: null, error: 'network' };
    });
    await type('Halo');
    await press('Kirim');
    expect(screen.getByText('Gagal terkirim.')).toBeTruthy();

    await wait(data.POLL_MS);

    expect(screen.queryByText('Gagal terkirim.')).toBeNull();
    expect(screen.getAllByText('Halo')).toHaveLength(1);
  });

  it('attaches media, lets it be removed, and sends it without text', async () => {
    const media = { kind: 'photo', uri: 'file:///p.jpg', width: 4, height: 3 } as const;
    pick.mockResolvedValue({ media, error: null });
    await open();

    await press('Lampirkan foto atau video');
    await choose('Foto');
    await settle();
    expect(pick).toHaveBeenCalledWith('photo');
    expect(button('Kirim')).toBeEnabled();

    await press('Hapus lampiran');
    expect(button('Kirim')).toBeDisabled();

    await press('Lampirkan foto atau video');
    await choose('Video');
    await settle();
    expect(pick).toHaveBeenLastCalledWith('video');
    await press('Kirim');

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ text: '', media }));
    expect(screen.queryByRole('button', { name: 'Hapus lampiran' })).toBeNull();
  });

  it.each([
    ['unsupported', 'Video harus MP4 atau MOV dan maksimal 50 MB.'],
    ['picker', 'Galeri belum bisa dibuka. Coba lagi.'],
  ] as const)('explains a %s picker error', async (error, text) => {
    pick.mockResolvedValue({ media: null, error });
    await open();

    await press('Lampirkan foto atau video');
    await choose('Video');
    await settle();

    expect(alert).toHaveBeenLastCalledWith('Media', text);
  });
});

describe('polling and read marker', () => {
  it('asks every 5 seconds, adds a new message once and marks it read', async () => {
    await open();
    expect(data.POLL_MS).toBe(5000);
    expect(fetchMessages).toHaveBeenCalledTimes(1);
    expect(markRead).toHaveBeenCalledTimes(1);
    const incoming = fakeMessages.receive('raka.run', 'Sudah di GBK.')!;

    await wait(4999);
    expect(fetchMessages).toHaveBeenCalledTimes(1);
    await wait(1);

    expect(fetchMessages).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Sudah di GBK.')).toBeTruthy();
    expect(markRead).toHaveBeenLastCalledWith('user-raka.run', incoming.createdAt);
    // The next poll starts at that message (inclusive) and must not repeat it.
    await wait(5000);
    expect(fetchMessages).toHaveBeenLastCalledWith('user-raka.run', { after: incoming.createdAt });
    expect(screen.getAllByText('Sudah di GBK.')).toHaveLength(1);
    expect(markRead).toHaveBeenCalledTimes(2);
  });

  it('keeps the list when a poll fails and tries again', async () => {
    await open();
    fetchMessages.mockResolvedValueOnce({ messages: [], error: 'network' });
    await wait(5000);
    expect(screen.getByText('Oke, bawa air ya.')).toBeTruthy();
    expect(screen.queryByText('Percakapan belum bisa dimuat.')).toBeNull();

    fakeMessages.receive('raka.run', 'Masih di sana?');
    await wait(5000);

    expect(screen.getByText('Masih di sana?')).toBeTruthy();
  });

  it('retries mark-read after a failure', async () => {
    markRead.mockResolvedValueOnce({ error: 'network' });
    await open();
    fakeMessages.receive('raka.run', 'satu lagi');
    await wait(5000);

    expect(markRead).toHaveBeenCalledTimes(2);
  });

  it('stops when the screen loses focus', async () => {
    await open();
    await blur();

    await wait(20_000);

    expect(fetchMessages).toHaveBeenCalledTimes(1);
  });

  it.each(['background', 'inactive'] as const)('does not ask while the app is %s', async (state) => {
    await open();
    AppState.currentState = state;
    await wait(15_000);
    expect(fetchMessages).toHaveBeenCalledTimes(1);

    AppState.currentState = 'active';
    await wait(5000);
    expect(fetchMessages).toHaveBeenCalledTimes(2);
  });

  it('keeps server timestamps with microseconds untouched', async () => {
    const raw = '2026-12-12T01:02:03.123456+00:00';
    fetchMessages.mockResolvedValue({
      messages: [message(1, { createdAt: raw })],
      error: null,
    });
    await open();
    await wait(5000);

    expect(markRead).toHaveBeenCalledWith('user-raka.run', raw);
    expect(fetchMessages).toHaveBeenLastCalledWith('user-raka.run', { after: raw });
  });

  it('loads older messages with "before" the oldest one, without duplicates', async () => {
    const page = Array.from({ length: 50 }, (_, i) => message(i + 10));
    fetchMessages.mockImplementation(async (_peer, range = {}) => {
      if (range.before) return { messages: [message(1), page[0]], error: null };
      return { messages: range.after ? [] : page, error: null };
    });
    await open();

    await press('Muat pesan sebelumnya');

    expect(fetchMessages).toHaveBeenLastCalledWith('user-raka.run', { before: page[0].createdAt });
    // The list is virtualized, so the data is read from the list itself.
    const rows = screen.container.queryAll((node) => Array.isArray(node.props.data))[0].props.data;
    expect(rows).toHaveLength(51);
    expect(rows.at(-1).message.id).toBe('m1');
    expect(queryButton('Muat pesan sebelumnya')).toBeNull();
  });

  it('alerts when older messages cannot be loaded and keeps the button', async () => {
    const page = Array.from({ length: 50 }, (_, i) => message(i + 10));
    fetchMessages.mockImplementation(async (_peer, range = {}) =>
      range.before
        ? { messages: [], error: 'network' }
        : { messages: range.after ? [] : page, error: null },
    );
    await open();

    await press('Muat pesan sebelumnya');

    expect(alert).toHaveBeenCalledWith('Pesan', 'Pesan lama belum bisa dimuat. Coba lagi.');
    expect(button('Muat pesan sebelumnya')).toBeTruthy();
  });
});

// Regression: the open conversation must follow a block made elsewhere (section 2.7).
describe('a block while the conversation stays mounted', () => {
  const BLOCKED = 'Kamu memblokir akun ini.';
  const OLD = 'Oke, bawa air ya.';
  const expectHidden = () => {
    expect(screen.queryByText(OLD)).toBeNull();
    expect(screen.queryByText('Siap, ketemu di GBK.')).toBeNull();
  };

  it('shows the blocked state on return, and the chat again after unblocking', async () => {
    await open();
    await act(async () => void (await fakeSafety.blockUser('user-raka.run')));

    await refocus();

    expect(screen.getByText(BLOCKED)).toBeTruthy();
    expect(screen.queryByLabelText('Tulis pesan')).toBeNull();
    expectHidden();

    await act(async () => void (await fakeSafety.unblockUser('user-raka.run')));
    await refocus();

    expect(screen.queryByText(BLOCKED)).toBeNull();
    expect(screen.getByLabelText('Tulis pesan')).toBeTruthy();
    expect(screen.getByText(OLD)).toBeTruthy();
  });

  it('drops the messages when the other account blocks you', async () => {
    await open();
    search.blocksMe('raka.run');
    // Row level security then returns nothing, even for the inclusive cursor.
    fetchMessages.mockResolvedValue({ messages: [], error: null });

    await wait(data.POLL_MS);
    await settle();

    expectHidden();
    expect(screen.getByText('Percakapan tidak tersedia.')).toBeTruthy();
    expect(screen.queryByLabelText('Tulis pesan')).toBeNull();
  });
});

describe('"Laporkan dan blokir" in the block confirmation', () => {
  const REPORT = 'Laporkan dan blokir';
  const confirmation = async (username: string) => {
    await press(`Opsi percakapan ${username}`);
    await choose(`Blokir ${username}`);
    return (alert.mock.calls.at(-1)?.[2] as AlertButton[]).map((item) => item.text);
  };
  const lastIncomingId = async () => {
    const { messages } = await fakeMessages.fetchMessages('user-raka.run');
    return messages.findLast((item) => !item.mine)!.id;
  };

  it('opens the report of their last message without blocking yet', async () => {
    await open();
    const id = await lastIncomingId();

    expect(await confirmation('raka.run')).toEqual(['Batal', 'Blokir', REPORT]);
    await choose(REPORT);
    await settle();

    expect(router.push).toHaveBeenCalledWith(`/report?kind=message&id=${id}&then=block`);
    expect(block).not.toHaveBeenCalled();
    expect(router.dismissTo).not.toHaveBeenCalled();
  });

  it('uses a message that arrived by polling', async () => {
    await open();
    const incoming = fakeMessages.receive('raka.run', 'Baru masuk')!;
    await wait(data.POLL_MS);

    await confirmation('raka.run');
    await choose(REPORT);

    expect(router.push).toHaveBeenCalledWith(`/report?kind=message&id=${incoming.id}&then=block`);
  });

  it.each([
    ['only your own messages', 'maya.swim'],
    ['no messages', 'bima.lift'],
  ])('is not offered with %s', async (_n, username) => {
    await open(username);

    expect(await confirmation(username)).toEqual(['Batal', 'Blokir']);
  });
});

describe('block and report', () => {
  const blockFromOptions = async () => {
    await press('Opsi percakapan raka.run');
    await choose('Blokir raka.run');
    await choose('Blokir');
    await settle();
  };

  it('blocks from the header and returns to the inbox', async () => {
    await open();

    await blockFromOptions();

    expect(block).toHaveBeenCalledWith('user-raka.run');
    expect(router.dismissTo).toHaveBeenCalledWith('/messages');
  });

  it('stays when the block fails', async () => {
    await open();
    block.mockResolvedValueOnce({ error: 'network' });

    await blockFromOptions();

    expect(router.dismissTo).not.toHaveBeenCalled();
    expect(alert).toHaveBeenLastCalledWith('Blokir', 'Belum bisa diblokir. Coba lagi.');
  });

  it('reports a message of the other account by long press or accessibility action', async () => {
    await open();
    const theirs = screen.getByLabelText(/^raka\.run: Oke, bawa air ya\./);

    await fireEvent(screen.getByText('Oke, bawa air ya.'), 'longPress');
    await fireEvent(theirs, 'accessibilityAction', { nativeEvent: { actionName: 'longpress' } });

    expect(theirs.props.accessibilityActions).toEqual([
      { name: 'longpress', label: 'Laporkan pesan' },
    ]);
    const route = /^\/report\?kind=message&id=[0-9a-f-]{36}$/;
    expect(jest.mocked(router.push).mock.calls).toEqual([
      [expect.stringMatching(route)],
      [expect.stringMatching(route)],
    ]);
  });

  it('offers no report on your own message', async () => {
    await open();

    await fireEvent(screen.getByText('Siap, ketemu di GBK.'), 'longPress');

    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^Kamu: Siap/).props.accessibilityActions).toBeUndefined();
  });
});
