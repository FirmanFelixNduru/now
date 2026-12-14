// F4-1 criterion 11: the Search tab (contract section 4.1), against the fake data layer.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert, StyleSheet, type AlertButton } from 'react-native';

import SearchScreen from '../../app/(app)/(tabs)/search';
import * as community from '../../src/features/community/data';
import * as safety from '../../src/features/safety/data';
import * as data from '../../src/features/search/data';
import { cardGradients } from '../../src/theme';
import * as search from '../helpers/fakeSearch';
import { fake } from '../helpers/fakeSupabase';

// Focus effects run on mount and can be blurred/replayed to stand for leaving/returning to the tab.
const mockFocus = new Map<() => void | (() => void), (() => void) | void>();
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
  useFocusEffect: (effect: () => void | (() => void)) =>
    require('react').useEffect(() => {
      const cleanup = effect();
      mockFocus.set(effect, cleanup);
      return () => {
        const stored = mockFocus.get(effect);
        mockFocus.delete(effect);
        stored?.();
      };
    }, [effect]),
}));
jest.mock('../../src/features/community/data', () => {
  const actual = jest.requireActual('../helpers/fakeCommunity');
  return { ...actual, setFollowingAuthor: jest.fn() };
});
jest.mock('../../src/features/safety/data', () => {
  const actual = jest.requireActual('../helpers/fakeSafety');
  return { ...actual, unblockUser: jest.fn() };
});
jest.mock('../../src/features/search/data', () => {
  const actual = jest.requireActual('../helpers/fakeSearch');
  return { ...actual, fetchProfilePicks: jest.fn(), searchProfiles: jest.fn() };
});

const realCommunity = jest.requireActual<typeof import('../helpers/fakeCommunity')>(
  '../helpers/fakeCommunity',
);
const realSafety = jest.requireActual<typeof import('../helpers/fakeSafety')>(
  '../helpers/fakeSafety',
);
const picks = jest.mocked(data.fetchProfilePicks);
const find = jest.mocked(data.searchProfiles);
const follow = jest.mocked(community.setFollowingAuthor);
const unblock = jest.mocked(safety.unblockUser);

let account = 0;
let alert: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  fake.reset();
  search.resetSearch();
  fake.emit('SIGNED_IN', { user: { id: `search-${++account}` } });
  picks.mockReset().mockImplementation(search.fetchProfilePicks);
  find.mockReset().mockImplementation(search.searchProfiles);
  follow.mockReset().mockImplementation(realCommunity.setFollowingAuthor);
  unblock.mockReset().mockImplementation(realSafety.unblockUser);
  jest.mocked(router.push).mockReset();
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

const advance = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
async function open() {
  await render(<SearchScreen />);
  await advance(0);
}
const input = () => screen.getByLabelText('Cari profil');
const type = (value: string) => fireEvent.changeText(input(), value);
async function searchFor(value: string) {
  await type(value);
  await advance(300);
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const queryButton = (name: string | RegExp) => screen.queryByRole('button', { name });
const press = async (name: string | RegExp) => {
  await fireEvent.press(button(name));
  await advance(0);
};
const blur = () =>
  act(async () => {
    for (const [effect, cleanup] of Array.from(mockFocus.entries())) {
      cleanup?.();
      mockFocus.set(effect, undefined);
    }
    await jest.advanceTimersByTimeAsync(0);
  });
const refocus = () =>
  act(async () => {
    for (const [effect, cleanup] of Array.from(mockFocus.entries())) {
      cleanup?.();
      mockFocus.set(effect, effect());
    }
    await jest.advanceTimersByTimeAsync(0);
  });
const queriedWords = () => find.mock.calls.map(([word]) => word);
const confirmUnblock = () =>
  act(async () => {
    const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[];
    buttons.find((item) => item.text === 'Buka blokir')?.onPress?.();
    await jest.advanceTimersByTimeAsync(0);
  });
const style = (name: string | RegExp) => StyleSheet.flatten(button(name).props.style);
const CARD = /, @/;
const cards = () =>
  screen
    .queryAllByRole('button', { name: CARD })
    .map((node) => node.props.accessibilityLabel as string);

describe('header and field', () => {
  it('has the title, the field and its input settings', async () => {
    await open();

    expect(screen.getByRole('header', { name: 'Search' })).toBeTruthy();
    expect(input().props).toMatchObject({
      placeholder: 'Cari nama atau username',
      autoCapitalize: 'none',
      autoCorrect: false,
      returnKeyType: 'search',
      maxLength: 50,
    });
    expect(StyleSheet.flatten(input().props.style).minHeight).toBeGreaterThanOrEqual(44);
    expect(queryButton('Hapus pencarian')).toBeNull();

    await type('ra');

    const clear = style('Hapus pencarian');
    expect([clear.width, clear.height]).toEqual([44, 44]);
  });
});

describe('profile picks', () => {
  it('shows the loading state', async () => {
    picks.mockReturnValue(new Promise(() => {}));
    await open();

    expect(screen.getByLabelText('Memuat pilihan profil')).toBeTruthy();
    expect(cards()).toEqual([]);
  });

  it('shows the empty state', async () => {
    picks.mockResolvedValue({ profiles: [], error: null });
    await open();

    expect(screen.getByText('Belum ada profil untuk ditampilkan.').props).toMatchObject({
      accessibilityLiveRegion: 'polite',
    });
  });

  it.each([
    ['an error result', () => search.failNext()],
    ['a rejected request', () => void picks.mockRejectedValueOnce(new Error('offline'))],
  ])('%s shows retry, which loads the cards', async (_n, fail) => {
    fail();
    await open();
    expect(screen.getByText('Pilihan profil belum bisa dimuat.')).toBeTruthy();

    await press('Coba lagi');

    expect(cards()).toHaveLength(6);
  });

  it('lists labelled accounts first, without follow buttons or blocked accounts', async () => {
    await open();

    expect(cards()).toEqual([
      'Raka Pratama, @raka.run, Coach, Lari',
      'Sari Wulandari, @sari.yoga, Coach, Partner, Yoga',
      'Maya, @maya.swim, Partner, Renang',
      expect.stringContaining('Bima Nugroho, @bima.lift, '),
      expect.stringContaining('Andi, @andi.cycling, '),
      expect.stringContaining('Dewi 100%, @dewi_hike, '),
    ]);
    expect(queryButton(/^(Ikuti|Berhenti mengikuti) /)).toBeNull();
  });

  it('makes the first card large and rotates the tones by position', async () => {
    await open();
    const styles = cards().map((label) => style(label));

    expect(styles.map((item) => item.width)).toEqual(['100%', '48%', '48%', '48%', '48%', '48%']);
    expect(styles.map((item) => item.backgroundColor)).toEqual(
      (['terracotta', 'mauve', 'teal', 'mustard', 'brick', 'terracotta'] as const).map(
        (tone) => cardGradients[tone].to,
      ),
    );
  });

  it('opens the profile from a card', async () => {
    await open();
    const card = button(/@raka\.run/);
    expect(card.props.accessibilityHint).toBe('Buka profil');

    await fireEvent.press(card);

    expect(router.push).toHaveBeenCalledWith('/user/raka.run');
  });

  it('reloads on focus and keeps the cards when the reload fails', async () => {
    await open();
    search.failNext();

    await refocus();

    expect(picks).toHaveBeenCalledTimes(2);
    expect(cards()).toHaveLength(6);
    expect(screen.queryByText('Pilihan profil belum bisa dimuat.')).toBeNull();
  });
});

describe('typing', () => {
  it('asks for two letters without a request', async () => {
    await open();

    await searchFor('r');

    expect(screen.getByText('Ketik minimal 2 huruf.').props).toMatchObject({
      accessibilityLiveRegion: 'polite',
    });
    expect(find).not.toHaveBeenCalled();
    expect(cards()).toEqual([]);
  });

  it('keeps the picks for spaces or a lone "@"', async () => {
    await open();

    for (const value of ['   ', '@', ' @ ']) {
      await searchFor(value);
      expect(cards()).toHaveLength(6);
    }
    expect(find).not.toHaveBeenCalled();
  });

  it('sends one request for the last word, 300 ms after the last key', async () => {
    await open();

    await type('r');
    await advance(100);
    await type('ra');
    await advance(100);
    await type('rak');
    await advance(299);
    expect(find).not.toHaveBeenCalled();
    await advance(1);

    expect(queriedWords()).toEqual(['rak']);
    expect(find.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    expect(button('Raka Pratama, @raka.run, Coach')).toBeTruthy();
  });

  it('searches at once on Enter, without a second request later', async () => {
    await open();
    await type('@raka');

    await fireEvent(input(), 'submitEditing');
    await advance(1000);

    expect(queriedWords()).toEqual(['raka']);
  });

  it('drops a late answer to an older word', async () => {
    await open();
    search.delay(1000);
    await searchFor('sari');
    await searchFor('maya');
    expect(queryButton(/@maya\.swim/)).toBeTruthy();

    await advance(2000);

    expect(queryButton(/@maya\.swim/)).toBeTruthy();
    expect(queryButton(/@sari\.yoga/)).toBeNull();
  });

  it('keeps the old results on screen while the next word loads', async () => {
    await open();
    await searchFor('raka');
    search.delay(1000);

    await searchFor('sari');

    expect(screen.getByLabelText('Mencari')).toBeTruthy();
    expect(queryButton(/@raka\.run/)).toBeTruthy();
    await advance(1000);
    expect(screen.queryByLabelText('Mencari')).toBeNull();
    expect(queryButton(/@raka\.run/)).toBeNull();
    expect(queryButton(/@sari\.yoga/)).toBeTruthy();
  });

  it('returns to the picks on clear, and ignores the pending answer', async () => {
    await open();
    search.delay(1000);
    await searchFor('sari');

    await press('Hapus pencarian');
    await advance(2000);

    expect(input().props.value).toBe('');
    expect(cards()).toHaveLength(6);
    search.delay(1000);
    await searchFor('maya');
    expect(queryButton(/@sari\.yoga/)).toBeNull();
    expect(screen.getByLabelText('Mencari')).toBeTruthy();
  });

  it('cancels the pending request on clear', async () => {
    await open();
    await type('sari');

    await press('Hapus pencarian');
    await advance(1000);

    expect(find).not.toHaveBeenCalled();
  });
});

describe('results', () => {
  it('names the word when nothing matches', async () => {
    await open();

    await searchFor('zzzz');

    expect(screen.getByText('Tidak ada hasil untuk "zzzz".').props).toMatchObject({
      accessibilityLiveRegion: 'polite',
    });
  });

  it('matches "_" and "%" as plain characters', async () => {
    await open();

    await searchFor('0%');

    expect(cards()).toEqual(['Dewi 100%, @dewi_hike']);
  });

  it.each([
    ['an error result', () => search.failNext()],
    ['a rejected request', () => void find.mockRejectedValueOnce(new Error('offline'))],
  ])('%s shows retry, which repeats the same word', async (_n, fail) => {
    await open();
    fail();
    await searchFor('raka');
    expect(screen.getByText('Pencarian gagal.')).toBeTruthy();

    await press('Coba lagi');

    expect(queriedWords()).toEqual(['raka', 'raka']);
    expect(queryButton(/@raka\.run/)).toBeTruthy();
    expect(screen.queryByText('Pencarian gagal.')).toBeNull();
  });

  it('searches the active word again on focus', async () => {
    await open();
    await searchFor('raka');

    await refocus();

    expect(queriedWords()).toEqual(['raka', 'raka']);
  });

  it('opens the profile from a row of at least 56, with a follow button beside it', async () => {
    await open();
    await searchFor('sari');
    const row = 'Sari Wulandari, @sari.yoga, Coach, Partner';

    expect(style(row).minHeight).toBeGreaterThanOrEqual(56);
    expect(style('Berhenti mengikuti sari.yoga').minHeight).toBeGreaterThanOrEqual(44);
    expect(button(row).props.accessibilityHint).toBe('Buka profil');

    await fireEvent.press(button(row));

    expect(router.push).toHaveBeenCalledWith('/user/sari.yoga');
  });
});

describe('follow', () => {
  it('flips at once, ignores a double press and follows by the id from the server', async () => {
    let finish: (value: { error: null }) => void = () => {};
    follow.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    await open();
    await searchFor('raka');

    await press('Ikuti raka.run');
    await press('Berhenti mengikuti raka.run');

    expect(follow.mock.calls).toEqual([['user-raka.run', true]]);
    expect(screen.getByText('Mengikuti')).toBeTruthy();
    await act(async () => finish({ error: null }));
    expect(button('Berhenti mengikuti raka.run')).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('keeps the new state after the list is loaded again', async () => {
    await open();
    await searchFor('raka');

    await press('Ikuti raka.run');
    await refocus();

    expect(button('Berhenti mengikuti raka.run')).toBeTruthy();
  });

  it.each([
    ['an error result', () => follow.mockResolvedValueOnce({ error: 'network' })],
    ['a rejected request', () => follow.mockRejectedValueOnce(new Error('offline'))],
  ])('takes the state back and alerts after %s', async (_n, fail) => {
    fail();
    await open();
    await searchFor('raka');

    await press('Ikuti raka.run');

    expect(button('Ikuti raka.run')).toBeTruthy();
    expect(alert).toHaveBeenCalledWith('Ikuti', 'Belum bisa diperbarui. Coba lagi.');
  });
});

describe('blocked result', () => {
  it('says "Diblokir" and offers unblock instead of follow', async () => {
    await open();

    await searchFor('tono');

    expect(screen.getByText('Diblokir')).toBeTruthy();
    expect(button('Tono, @tono.futsal, Diblokir')).toBeTruthy();
    expect(button('Buka blokir tono.futsal')).toBeTruthy();
    expect(queryButton('Ikuti tono.futsal')).toBeNull();
  });

  it('unblocks only after confirmation, then offers follow', async () => {
    await open();
    await searchFor('tono');

    await press('Buka blokir tono.futsal');
    expect(alert).toHaveBeenLastCalledWith(
      'Buka blokir tono.futsal?',
      'Kalian bisa saling melihat utas, story, dan pesan lagi. Follow sebelumnya tidak kembali.',
      expect.any(Array),
    );
    expect(unblock).not.toHaveBeenCalled();
    await confirmUnblock();

    expect(unblock.mock.calls).toEqual([['user-tono.futsal']]);
    expect(button('Ikuti tono.futsal')).toBeTruthy();
    expect(screen.queryByText('Diblokir')).toBeNull();
  });

  it.each([
    ['an error result', () => unblock.mockResolvedValueOnce({ error: 'network' })],
    ['a rejected request', () => unblock.mockRejectedValueOnce(new Error('offline'))],
  ])('stays blocked and alerts after %s', async (_n, fail) => {
    fail();
    await open();
    await searchFor('tono');

    await press('Buka blokir tono.futsal');
    await confirmUnblock();

    expect(alert).toHaveBeenLastCalledWith('Buka blokir', 'Belum bisa dibuka. Coba lagi.');
    expect(screen.getByText('Diblokir')).toBeTruthy();
  });
});

describe('abort, blur/refocus recovery and account isolation', () => {
  it('aborts an in-flight search on blur and reloads on refocus without sticking in loading', async () => {
    await open();
    let resolveFirst!: (value: Awaited<ReturnType<typeof search.searchProfiles>>) => void;
    find.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve;
      }),
    );

    await searchFor('raka');
    expect(screen.getByLabelText('Mencari')).toBeTruthy();
    const firstSignal = find.mock.calls[0]?.[1]?.signal;
    expect(firstSignal?.aborted).toBe(false);

    // Leave tab while search is still loading
    await blur();
    expect(firstSignal?.aborted).toBe(true);

    // Return to tab -> fresh search runs and clears the spinner
    await refocus();
    expect(queriedWords()).toEqual(['raka', 'raka']);
    expect(screen.queryByLabelText('Mencari')).toBeNull();
    expect(queryButton(/@raka\.run/)).toBeTruthy();

    // Late error from the aborted first request must not overwrite the recovered results
    await act(async () => {
      resolveFirst({ profiles: [], error: 'network' });
    });
    expect(queryButton(/@raka\.run/)).toBeTruthy();
    expect(screen.queryByText('Pencarian gagal.')).toBeNull();
  });

  it('re-runs a debounced search after blur and refocus so it never sticks in loading', async () => {
    await open();
    await type('raka');
    expect(screen.getByLabelText('Mencari')).toBeTruthy();

    // Blur before the 300ms debounce fires
    await blur();
    await advance(500);
    expect(find).not.toHaveBeenCalled();

    // Refocus re-runs the active query immediately
    await refocus();
    expect(queriedWords()).toEqual(['raka']);
    expect(screen.queryByLabelText('Mencari')).toBeNull();
    expect(queryButton(/@raka\.run/)).toBeTruthy();
  });

  it('aborts in-flight picks on blur and reloads cleanly on refocus without sticking in loading', async () => {
    let resolveFirst!: (value: Awaited<ReturnType<typeof search.fetchProfilePicks>>) => void;
    picks.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve;
      }),
    );
    await open();
    expect(screen.getByLabelText('Memuat pilihan profil')).toBeTruthy();
    const firstSignal = picks.mock.calls[0]?.[0]?.signal;
    expect(firstSignal?.aborted).toBe(false);

    await blur();
    expect(firstSignal?.aborted).toBe(true);

    await refocus();
    expect(screen.queryByLabelText('Memuat pilihan profil')).toBeNull();
    expect(cards()).toHaveLength(6);

    // Late failure from the aborted first load must not replace loaded cards
    await act(async () => {
      resolveFirst({ profiles: [], error: 'network' });
    });
    expect(cards()).toHaveLength(6);
    expect(screen.queryByText('Pilihan profil belum bisa dimuat.')).toBeNull();
  });

  it('aborts the previous search signal on clear and on a newer search', async () => {
    await open();
    find.mockReturnValueOnce(new Promise(() => {}));
    await searchFor('sari');
    const firstSignal = find.mock.calls[0]?.[1]?.signal;
    expect(firstSignal?.aborted).toBe(false);

    await searchFor('maya');
    expect(firstSignal?.aborted).toBe(true);
    expect(queryButton(/@maya\.swim/)).toBeTruthy();

    find.mockReturnValueOnce(new Promise(() => {}));
    await searchFor('raka');
    const pendingSignal = find.mock.calls[2]?.[1]?.signal;
    expect(pendingSignal?.aborted).toBe(false);

    await press('Hapus pencarian');
    expect(pendingSignal?.aborted).toBe(true);
    expect(cards()).toHaveLength(6);
  });

  it('clears results, aborts pending search, and drops late data on account switch', async () => {
    await open();
    let resolveAccountA!: (value: Awaited<ReturnType<typeof search.searchProfiles>>) => void;
    find.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveAccountA = resolve;
      }),
    );
    await searchFor('raka');
    const signalA = find.mock.calls[0]?.[1]?.signal;
    expect(signalA?.aborted).toBe(false);

    // Switch account: SIGNED_OUT then SIGNED_IN as another account
    await act(async () => {
      fake.emit('SIGNED_OUT', null);
      fake.emit('SIGNED_IN', { user: { id: `search-other-${++account}` } });
      await jest.advanceTimersByTimeAsync(0);
    });

    expect(signalA?.aborted).toBe(true);
    expect(input().props.value).toBe('');
    expect(cards()).toHaveLength(6);

    // Late data from account A must not appear in account B's UI
    await act(async () => {
      resolveAccountA({
        profiles: [
          {
            id: 'secret-a',
            username: 'rahasia.a',
            displayName: 'Akun Rahasia A',
            labels: [],
            sports: [],
            following: true,
            blockedByMe: false,
          },
        ],
        error: null,
      });
    });
    expect(screen.queryByText('Akun Rahasia A')).toBeNull();
  });
});
