// F5-2 criteria 10-12: the streak card on the Profil tab, against the fake data layer.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useLocalSearchParams } from 'expo-router';

import ProfileScreen from '../../app/(app)/(tabs)/profile';
import UserScreen from '../../app/(app)/user/[username]';
import * as data from '../../src/features/profile/data';
import * as profiles from '../helpers/fakeProfile';
import { fake } from '../helpers/fakeSupabase';

// Focus effects are kept so a test can focus the tab again.
const mockFocus = new Set<() => void>();
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
  useLocalSearchParams: jest.fn(),
  useFocusEffect: (effect: () => void) =>
    require('react').useEffect(() => {
      mockFocus.add(effect);
      effect();
      return () => void mockFocus.delete(effect);
    }, [effect]),
  Redirect: () => null,
}));
jest.mock('../../src/features/community/data', () =>
  jest.requireActual('../helpers/fakeCommunity'),
);
jest.mock('../../src/features/safety/data', () => jest.requireActual('../helpers/fakeSafety'));
jest.mock('../../src/features/search/data', () => jest.requireActual('../helpers/fakeSearch'));
jest.mock('../../src/features/profile/data', () => {
  const actual = jest.requireActual('../helpers/fakeProfile');
  return { ...actual, fetchOwnProfile: jest.fn() };
});

declare const __dirname: string;
const { readFileSync, readdirSync, statSync } = jest.requireActual<{
  readFileSync: (path: string, encoding: 'utf8') => string;
  readdirSync: (path: string) => string[];
  statSync: (path: string) => { isDirectory: () => boolean };
}>('fs');

const load = jest.mocked(data.fetchOwnProfile);
let account = 0;

beforeEach(() => {
  fake.reset();
  profiles.reset();
  mockFocus.clear();
  fake.emit('SIGNED_IN', { user: { id: `streak-${++account}` } });
  load.mockReset().mockImplementation(profiles.fetchOwnProfile);
});

const settle = () => act(async () => {});
async function open() {
  await render(<ProfileScreen />);
  await settle();
}
// Visible strings in render order.
type Node = { children: (Node | string)[] | null } | string;
const strings = (node: Node): string[] =>
  typeof node === 'string' ? [node] : (node.children ?? []).flatMap(strings);
const visibleTexts = () => strings(screen.toJSON() as unknown as Node);

async function focus() {
  await act(async () => mockFocus.forEach((effect) => effect()));
}

const DONE = 'Hari ini sudah tercatat.';
const PENDING = 'Belum ada utas atau story hari ini. Posting sebelum pukul 24.00 WIB agar streak berlanjut.';
const START = 'Posting utas atau story hari ini untuk memulai streak.';

it.each([
  ['recorded today', { days: 7, activeToday: true }, DONE],
  ['still open today', { days: 6, activeToday: false }, PENDING],
  ['no run', { days: 0, activeToday: false }, START],
])('shows the card: %s', async (_name, streak, status) => {
  profiles.setOwn({ streak });
  await open();

  expect(screen.getByText('Streak')).toBeTruthy();
  expect(screen.getByText(`${streak.days} hari`)).toBeTruthy();
  expect(screen.getByText(status)).toBeTruthy();
  expect([DONE, PENDING, START].filter((text) => screen.queryByText(text))).toEqual([status]);
  const card = screen.getByLabelText(`Streak ${streak.days} hari. ${status}`);
  expect(card.props.accessible).toBe(true);
  expect(card.props.onPress).toBeUndefined();
  expect(screen.queryByRole('button', { name: /Streak/ })).toBeNull();
});

it('places the card after "Edit profil" and before "Utasmu"', async () => {
  await open();

  const texts = visibleTexts();
  const positions = ['Edit profil', 'Streak', 'Utasmu'].map((text) => texts.indexOf(text));
  expect(positions[0]).toBeGreaterThan(-1);
  expect(positions[1]).toBeGreaterThan(positions[0]!);
  expect(positions[2]).toBeGreaterThan(positions[1]!);
});

it('has no card while loading', async () => {
  load.mockReturnValue(new Promise(() => {}));
  await open();

  expect(screen.getByLabelText('Memuat profil')).toBeTruthy();
  expect(screen.queryByText(/Streak/)).toBeNull();
});

it('has no card when the profile fails, and shows it after a retry', async () => {
  profiles.failNext();
  await open();

  expect(screen.getByText('Profil belum bisa dimuat.')).toBeTruthy();
  expect(screen.queryByText(/Streak/)).toBeNull();

  await fireEvent.press(screen.getByRole('button', { name: 'Coba lagi' }));
  await settle();

  expect(screen.getByText('6 hari')).toBeTruthy();
});

it('shows the new value on the next focus, and keeps the old one if that load fails', async () => {
  await open();
  expect(screen.getByText('6 hari')).toBeTruthy();

  profiles.setOwn({ streak: { days: 7, activeToday: true } });
  await focus();

  expect(load).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText(`Streak 7 hari. ${DONE}`)).toBeTruthy();
  expect(screen.queryByText('6 hari')).toBeNull();

  profiles.setOwn({ streak: { days: 8, activeToday: true } });
  profiles.failNext();
  await focus();

  expect(load).toHaveBeenCalledTimes(3);
  expect(screen.getByText('7 hari')).toBeTruthy();
});

it("shows no streak on another account's profile", async () => {
  jest.mocked(useLocalSearchParams).mockReturnValue({ username: 'raka.run' });
  await render(<UserScreen />);
  await settle();

  expect(screen.getByText('Jakarta Marathon 2024 Finisher')).toBeTruthy();
  expect(screen.queryByText(/streak/i)).toBeNull();
  expect(screen.queryByLabelText(/streak/i)).toBeNull();
});

it('leaves no console call, dummy value or time zone in app/ and src/', () => {
  const root = `${__dirname}/../..`;
  const walk = (dir: string): string[] =>
    readdirSync(`${root}/${dir}`).flatMap((name) => {
      const path = `${dir}/${name}`;
      return statSync(`${root}/${path}`).isDirectory() ? walk(path) : [path];
    });
  const files = [...walk('app'), ...walk('src')];

  expect(files).toContain('src/features/profile/StreakCard.tsx');
  expect(
    files.filter((file) =>
      /console\.|DUMMY_STREAK|Asia\/Jakarta/.test(readFileSync(`${root}/${file}`, 'utf8')),
    ),
  ).toEqual([]);
});

// F5-3: the sample health card sits under the streak card and only on the own profile.
// A Sunday, so the seven bars run from Monday to today.
const SUNDAY = new Date('2026-12-13T12:00:00').getTime();
const HEALTH =
  'Aktivitas hari ini. Langkah 6.240, Kalori (kkal) 320, Exercise (menit) 35. ' +
  'Langkah 7 hari terakhir: Senin 4.120, Selasa 7.850, Rabu 5.300, Kamis 9.010, Jumat 3.480, ' +
  'Sabtu 8.200, hari ini 6.240. Data contoh. Smartwatch belum terhubung.';

it('shows the health card, marked as sample data, between the streak and "Utasmu"', async () => {
  const day = jest.spyOn(Date.prototype, 'getDay').mockReturnValue(new Date(SUNDAY).getDay());
  await open();

  expect(screen.getByLabelText(HEALTH).props.onPress).toBeUndefined();
  for (const text of ['6.240', '320', '35', 'Data contoh. Smartwatch belum terhubung.']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  for (const text of ['Langkah 7 hari terakhir', '4,1rb', '9,0rb', '6,2rb', 'Sen', 'Min']) {
    expect(screen.getByText(text)).toBeTruthy();
  }
  day.mockRestore();

  const texts = visibleTexts();
  const positions = ['Streak', 'Aktivitas hari ini', 'Utasmu'].map((text) => texts.indexOf(text));
  expect(positions[0]).toBeGreaterThan(-1);
  expect(positions[1]).toBeGreaterThan(positions[0]!);
  expect(positions[2]).toBeGreaterThan(positions[1]!);
});

it("shows no health card on another account's profile", async () => {
  jest.mocked(useLocalSearchParams).mockReturnValue({ username: 'raka.run' });
  await render(<UserScreen />);
  await settle();

  expect(screen.queryByText('Aktivitas hari ini')).toBeNull();
});
