// F4-1 criterion 12: another account's profile (contract section 4.2), against the fake data layer.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert, StyleSheet, type AlertButton } from 'react-native';

import UserScreen from '../../app/(app)/user/[username]';
import * as profileData from '../../src/features/profile/data';
import * as safety from '../../src/features/safety/data';
import * as profiles from '../helpers/fakeProfile';
import * as data from '../../src/features/search/data';
import * as search from '../helpers/fakeSearch';
import { fake } from '../helpers/fakeSupabase';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
  useLocalSearchParams: jest.fn(),
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
  Redirect: ({ href }: { href: string }) =>
    require('react').createElement(require('react-native').Text, null, `redirect:${href}`),
}));
jest.mock('../../src/features/community/data', () =>
  jest.requireActual('../helpers/fakeCommunity'),
);
jest.mock('../../src/features/safety/data', () => {
  const actual = jest.requireActual('../helpers/fakeSafety');
  return { ...actual, blockUser: jest.fn(), unblockUser: jest.fn() };
});
jest.mock('../../src/features/profile/data', () => {
  const actual = jest.requireActual('../helpers/fakeProfile');
  return {
    ...actual,
    fetchAchievements: jest.fn(actual.fetchAchievements),
    fetchProfilePosts: jest.fn(actual.fetchProfilePosts),
  };
});
jest.mock('../../src/features/search/data', () => {
  const actual = jest.requireActual('../helpers/fakeSearch');
  return { ...actual, fetchProfile: jest.fn() };
});

const realSafety = jest.requireActual<typeof import('../helpers/fakeSafety')>(
  '../helpers/fakeSafety',
);
const load = jest.mocked(data.fetchProfile);
const block = jest.mocked(safety.blockUser);
const unblock = jest.mocked(safety.unblockUser);

let account = 0;
let alert: jest.SpyInstance;

beforeEach(() => {
  fake.reset();
  search.resetSearch();
  profiles.reset();
  jest.mocked(profileData.fetchAchievements).mockClear().mockImplementation(profiles.fetchAchievements);
  jest.mocked(profileData.fetchProfilePosts).mockClear();
  jest.mocked(router.push).mockReset();
  fake.emit('SIGNED_IN', { user: { id: `profile-${++account}` } });
  load.mockReset().mockImplementation(search.fetchProfile);
  block.mockReset().mockImplementation(realSafety.blockUser);
  unblock.mockReset().mockImplementation(realSafety.unblockUser);
  jest.mocked(router.back).mockReset();
  jest.mocked(router.replace).mockReset();
  jest.mocked(router.canGoBack).mockReset().mockReturnValue(true);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const settle = () => act(async () => {});
async function open(username = 'raka.run') {
  jest.mocked(useLocalSearchParams).mockReturnValue({ username });
  await render(<UserScreen />);
  await settle();
}
const button = (name: string) => screen.getByRole('button', { name });
const queryButton = (name: string | RegExp) => screen.queryByRole('button', { name });
const press = async (name: string) => {
  await fireEvent.press(button(name));
  await settle();
};
// Presses a button of the latest native alert.
const choose = (text: string) =>
  act(async () => {
    const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[];
    buttons.find((item) => item.text === text)?.onPress?.();
  });
async function blockFromOptions(username = 'raka.run') {
  await press(`Opsi profil ${username}`);
  await choose(`Blokir ${username}`);
  await choose('Blokir');
}
const NOT_FOUND = 'Profil tidak ditemukan.';
const BLOCKED = 'Kamu memblokir akun ini.';

it('shows the loading state', async () => {
  load.mockReturnValue(new Promise(() => {}));
  await open();

  expect(screen.getByLabelText('Memuat profil')).toBeTruthy();
  expect(screen.getByRole('header', { name: '@raka.run' })).toBeTruthy();
});

it.each([
  ['an error result', () => search.failNext()],
  ['a rejected request', () => void load.mockRejectedValueOnce(new Error('offline'))],
])('%s shows retry, which loads the profile', async (_n, fail) => {
  fail();
  await open();
  expect(screen.getByText('Profil belum bisa dimuat.')).toBeTruthy();

  await press('Coba lagi');

  expect(screen.getByText('Raka Pratama')).toBeTruthy();
});

it.each([
  ['an unknown account', 'nobody', () => {}],
  ['an invalid username', 'a b', () => {}],
  ['an account that blocks me', 'raka.run', () => search.blocksMe('raka.run')],
])('says the same thing for %s', async (_n, username, arrange) => {
  arrange();
  await open(username);

  expect(screen.getByText(NOT_FOUND)).toBeTruthy();
  expect(screen.queryByText('Raka Pratama')).toBeNull();
  expect(queryButton(/^(Ikuti|Opsi profil) /)).toBeNull();
  // The header arrow and the button below the text.
  expect(screen.getAllByRole('button', { name: 'Kembali' })).toHaveLength(2);
});

it('redirects the own profile to Profil without any action', async () => {
  await open('dina.run');

  expect(screen.getByText('redirect:/profile')).toBeTruthy();
  expect(queryButton(/^(Ikuti|Opsi profil) /)).toBeNull();
});

it('shows name, username, label, bio, sports and both actions', async () => {
  await open();

  expect(screen.getByText('Raka Pratama')).toBeTruthy();
  // Header and body.
  expect(screen.getAllByText(/^@\s*raka\.run$/)).toHaveLength(2);
  // The header, then one label on each of the three threads.
  expect(screen.getAllByText('Coach')).toHaveLength(4);
  expect(screen.getByText('Pelatih lari 10K.')).toBeTruthy();
  expect(screen.getByText(/^Olahraga favorit:\s*Lari$/)).toBeTruthy();
  expect(button('Ikuti raka.run')).toBeTruthy();
  const options = StyleSheet.flatten(button('Opsi profil raka.run').props.style);
  expect(Math.min(options.minWidth as number, options.minHeight as number)).toBe(44);
});

it('leaves out an empty bio', async () => {
  await open('maya.swim');

  expect(screen.queryByText('Pelatih lari 10K.')).toBeNull();
  expect(screen.getByText(/^Olahraga favorit:\s*Renang$/)).toBeTruthy();
});

it('leaves out the sports line without sports', async () => {
  const { profile } = await search.fetchProfile('maya.swim');
  load.mockResolvedValue({ profile: { ...profile!, sports: [] }, error: null });
  await open('maya.swim');

  expect(screen.getByText('Maya')).toBeTruthy();
  expect(screen.queryByText(/Olahraga favorit/)).toBeNull();
});

it('follows and unfollows', async () => {
  await open();

  await press('Ikuti raka.run');
  expect((await search.fetchProfile('raka.run')).profile?.following).toBe(true);
  await press('Berhenti mengikuti raka.run');

  expect(button('Ikuti raka.run')).toBeTruthy();
  expect((await search.fetchProfile('raka.run')).profile?.following).toBe(false);
});

it('offers report, block and cancel, and blocks only after the second confirmation', async () => {
  await open();

  await press('Opsi profil raka.run');
  expect(alert).toHaveBeenLastCalledWith('raka.run', undefined, [
    expect.objectContaining({ text: 'Laporkan akun' }),
    expect.objectContaining({ text: 'Blokir raka.run' }),
    { text: 'Batal', style: 'cancel' },
  ]);
  await choose('Blokir raka.run');

  expect(alert.mock.calls.at(-1)?.[0]).toBe('Blokir raka.run?');
  expect(block).not.toHaveBeenCalled();
});

it('switches to the blocked state after blocking, by the id from the server', async () => {
  // The route parameter is in another case; the id still comes from the fetched profile.
  await open('Raka.Run');

  await blockFromOptions();

  expect(block.mock.calls).toEqual([['user-raka.run']]);
  expect(screen.getByText(BLOCKED)).toBeTruthy();
  expect(button('Buka blokir raka.run')).toBeTruthy();
  expect(screen.queryByText('Pelatih lari 10K.')).toBeNull();
  expect(screen.queryByText(/Olahraga favorit/)).toBeNull();
  expect(queryButton(/^(Ikuti|Berhenti mengikuti|Opsi profil) /)).toBeNull();
});

it('stays on the profile and alerts when blocking fails', async () => {
  block.mockResolvedValueOnce({ error: 'network' });
  await open();

  await blockFromOptions();

  expect(alert).toHaveBeenLastCalledWith('Blokir', 'Belum bisa diblokir. Coba lagi.');
  expect(screen.queryByText(BLOCKED)).toBeNull();
  expect(button('Ikuti raka.run')).toBeTruthy();
});

it('reloads after unblocking, without the old follow', async () => {
  await open('sari.yoga');
  await blockFromOptions('sari.yoga');

  await press('Buka blokir sari.yoga');
  expect(unblock).not.toHaveBeenCalled();
  await choose('Buka blokir');

  expect(unblock.mock.calls).toEqual([['user-sari.yoga']]);
  expect(screen.getByText('Sari Wulandari')).toBeTruthy();
  expect(button('Ikuti sari.yoga')).toBeTruthy();
});

it('shows not found after unblocking an account that also blocks me', async () => {
  await open('tono.futsal');
  search.blocksMe('tono.futsal');
  expect(screen.getByText(BLOCKED)).toBeTruthy();

  await press('Buka blokir tono.futsal');
  await choose('Buka blokir');

  expect(screen.getByText(NOT_FOUND)).toBeTruthy();
  expect(screen.queryByText(BLOCKED)).toBeNull();
});

it('stays blocked and alerts when unblocking fails', async () => {
  unblock.mockResolvedValueOnce({ error: 'network' });
  await open('tono.futsal');

  await press('Buka blokir tono.futsal');
  await choose('Buka blokir');

  expect(alert).toHaveBeenLastCalledWith('Buka blokir', 'Belum bisa dibuka. Coba lagi.');
  expect(screen.getByText(BLOCKED)).toBeTruthy();
});

it('goes back, or to Search without history', async () => {
  await open();
  await press('Kembali');
  expect(router.back).toHaveBeenCalledTimes(1);

  jest.mocked(router.canGoBack).mockReturnValue(false);
  await press('Kembali');

  expect(router.replace).toHaveBeenCalledWith('/search');
});

// F5-1 criterion 15.
it('shows the achievements and the threads of the account, without follower counts', async () => {
  await open();

  expect(screen.getByRole('header', { name: 'Pencapaian' })).toBeTruthy();
  expect(screen.getByText('Jakarta Marathon 2024 Finisher')).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Utas' })).toBeTruthy();
  expect(screen.getAllByText(/^Latihan hari ke-/).map((node) => node.props.children)).toEqual([
    'Latihan hari ke-3',
    'Latihan hari ke-2',
    'Latihan hari ke-1',
  ]);
  expect(screen.queryByText(/pengikut/)).toBeNull();
  // The cards open the thread; they carry no follow or options button of their own.
  expect(queryButton(/^Buka profil /)).toBeNull();
  expect(screen.getAllByRole('button', { name: /^(Ikuti|Opsi) / })).toHaveLength(2);
});

it('pages the threads of the account, 20 and then the rest', async () => {
  const all = Array.from({ length: 25 }, (_, index) => ({
    id: `p${index}`,
    authorId: 'user-raka.run',
    authorUsername: 'raka.run',
    authorLabels: [],
    text: `Utas nomor ${index}`,
    media: null,
    createdAt: new Date(Date.UTC(2026, 0, 1) - index * 1000).toISOString(),
    likeCount: 0,
    likedByMe: false,
    followingAuthor: false,
    replyCount: 0,
  }));
  const posts = jest.mocked(profileData.fetchProfilePosts);
  const cursor = { createdAt: all[19]!.createdAt, id: 'p19' };
  posts
    .mockResolvedValueOnce({ posts: all.slice(0, 20), next: cursor, error: null })
    .mockResolvedValueOnce({ posts: all.slice(20), next: null, error: null });
  await open();

  await fireEvent(screen.getByText('Utas nomor 0'), 'endReached');
  await settle();
  await fireEvent(screen.getByText('Utas nomor 0'), 'endReached');
  await settle();

  expect(posts.mock.calls).toEqual([
    ['user-raka.run', null],
    ['user-raka.run', cursor],
  ]);
});

it('reports the account from its options', async () => {
  await open();

  await press('Opsi profil raka.run');
  await choose('Laporkan akun');

  expect(router.push).toHaveBeenCalledWith('/report?kind=profile&id=user-raka.run');
  expect(block).not.toHaveBeenCalled();
});

it('keeps report in the blocked state and loads no achievements or threads', async () => {
  await open('tono.futsal');

  expect(screen.getByText(BLOCKED)).toBeTruthy();
  expect(screen.queryByText('Pencapaian')).toBeNull();
  expect(screen.queryByRole('header', { name: 'Utas' })).toBeNull();
  expect(profileData.fetchProfilePosts).not.toHaveBeenCalled();
  await press('Laporkan akun');

  expect(router.push).toHaveBeenCalledWith('/report?kind=profile&id=user-tono.futsal');
});

it('shows retry when the achievements cannot be loaded', async () => {
  // The profile itself loads; the next profile request is the achievements one.
  profiles.failNext();
  await open();
  expect(screen.getByText('Profil belum bisa dimuat.')).toBeTruthy();

  await press('Coba lagi');

  expect(screen.getByText('Jakarta Marathon 2024 Finisher')).toBeTruthy();
});

it('aborts an in-flight profile fetch on unmount and drops late data on account switch', async () => {
  let resolveA!: (value: Awaited<ReturnType<typeof search.fetchProfile>>) => void;
  load.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveA = resolve;
    }),
  );
  jest.mocked(useLocalSearchParams).mockReturnValue({ username: 'raka.run' });
  const rendered = await render(<UserScreen />);
  await settle();

  const signalA = load.mock.calls[0]?.[1]?.signal;
  expect(signalA?.aborted).toBe(false);

  // Switch account -> remounts Profile via key, aborts A's request, reloads cleanly for B
  await act(async () => {
    fake.emit('SIGNED_IN', { user: { id: `profile-other-${++account}` } });
  });
  await settle();
  expect(signalA?.aborted).toBe(true);
  expect(screen.getByText('Raka Pratama')).toBeTruthy();

  // Late error from account A must not overwrite account B's loaded profile
  await act(async () => {
    resolveA({ profile: null, error: 'network' });
  });
  expect(screen.getByText('Raka Pratama')).toBeTruthy();

  await act(async () => {
    rendered.unmount();
  });

  // Unmount while loading aborts the active fetchProfile signal
  load.mockReturnValueOnce(new Promise(() => {}));
  const second = await render(<UserScreen />);
  await settle();
  const unmountSignal = load.mock.calls.at(-1)?.[1]?.signal;
  expect(unmountSignal?.aborted).toBe(false);
  await act(async () => {
    second.unmount();
  });
  expect(unmountSignal?.aborted).toBe(true);
});

it('forwards the shared AbortSignal and remaining budget to fetchAchievements, and aborts it on unmount or account switch', async () => {
  const achievementsMock = jest.mocked(profileData.fetchAchievements);
  let resolveAch!: (value: { achievements: string[]; error: 'network' | null }) => void;
  achievementsMock.mockReturnValueOnce(
    new Promise((resolve) => {
      resolveAch = resolve;
    }),
  );

  jest.mocked(useLocalSearchParams).mockReturnValue({ username: 'raka.run' });
  const rendered = await render(<UserScreen />);
  await settle();

  expect(achievementsMock).toHaveBeenCalledTimes(1);
  const achOptions = achievementsMock.mock.calls[0]?.[1];
  expect(achOptions?.signal).toBeInstanceOf(AbortSignal);
  expect(achOptions?.signal?.aborted).toBe(false);
  expect(achOptions?.timeoutMs).toBeGreaterThan(0);
  expect(achOptions?.timeoutMs).toBeLessThanOrEqual(data.SEARCH_TIMEOUT_MS);

  // Switch account while fetchAchievements is still pending -> aborts signal and reloads cleanly
  await act(async () => {
    fake.emit('SIGNED_IN', { user: { id: `profile-ach-${++account}` } });
  });
  await settle();
  expect(achOptions?.signal?.aborted).toBe(true);
  expect(screen.getByText('Jakarta Marathon 2024 Finisher')).toBeTruthy();

  // Late failure from the aborted first achievements call must not wipe the loaded screen
  await act(async () => {
    resolveAch({ achievements: [], error: 'network' });
  });
  expect(screen.getByText('Jakarta Marathon 2024 Finisher')).toBeTruthy();

  await act(async () => {
    rendered.unmount();
  });

  // Unmount while fetchAchievements is pending also aborts its signal
  achievementsMock.mockReturnValueOnce(new Promise(() => {}));
  const second = await render(<UserScreen />);
  await settle();
  const pendingAchSignal = achievementsMock.mock.calls.at(-1)?.[1]?.signal;
  expect(pendingAchSignal?.aborted).toBe(false);
  await act(async () => {
    second.unmount();
  });
  expect(pendingAchSignal?.aborted).toBe(true);
});

it('skips fetchAchievements and fails with network when fetchProfile already exhausted the 15s budget', async () => {
  const achievementsMock = jest.mocked(profileData.fetchAchievements);
  const nowSpy = jest.spyOn(Date, 'now');
  nowSpy.mockReturnValueOnce(1_000).mockReturnValueOnce(1_000 + data.SEARCH_TIMEOUT_MS);

  await open('raka.run');

  expect(achievementsMock).not.toHaveBeenCalled();
  expect(screen.getByText('Profil belum bisa dimuat.')).toBeTruthy();
  nowSpy.mockRestore();
});
