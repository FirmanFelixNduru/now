// F5-1 criterion 12: the Profil tab against the fake data layer.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { StyleSheet } from 'react-native';

import ProfileScreen from '../../app/(app)/(tabs)/profile';
import * as data from '../../src/features/profile/data';
import * as profiles from '../helpers/fakeProfile';
import { fake } from '../helpers/fakeSupabase';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
jest.mock('../../src/features/community/data', () =>
  jest.requireActual('../helpers/fakeCommunity'),
);
jest.mock('../../src/features/profile/data', () => {
  const actual = jest.requireActual('../helpers/fakeProfile');
  return { ...actual, fetchOwnProfile: jest.fn(), fetchProfilePosts: jest.fn() };
});

const load = jest.mocked(data.fetchOwnProfile);
const posts = jest.mocked(data.fetchProfilePosts);
let account = 0;

beforeEach(() => {
  fake.reset();
  profiles.reset();
  fake.emit('SIGNED_IN', { user: { id: `tab-${++account}` } });
  load.mockReset().mockImplementation(profiles.fetchOwnProfile);
  posts.mockReset().mockImplementation(profiles.fetchProfilePosts);
  jest.mocked(router.push).mockReset();
});

const settle = () => act(async () => {});
async function open() {
  await render(<ProfileScreen />);
  await settle();
}
const button = (name: string) => screen.getByRole('button', { name });
const press = async (name: string) => {
  await fireEvent.press(button(name));
  await settle();
};
// The list draws only its first rows, so the loaded threads are counted from its data.
function loaded() {
  let node: ReturnType<typeof screen.getByText> | null = screen.getByText('Latihan hari ke-25');
  while (node && !node.props.data) node = node.parent;
  return (node?.props.data as unknown[]).length;
}
const endReached = async () => {
  await fireEvent(screen.getByText('Latihan hari ke-25'), 'endReached');
  await settle();
};
const HINT = 'Lengkapi profilmu dengan bio, olahraga favorit, dan pencapaian.';

it('shows the loading state, with Pengaturan already reachable', async () => {
  load.mockReturnValue(new Promise(() => {}));
  await open();

  expect(screen.getByLabelText('Memuat profil')).toBeTruthy();
  await press('Pengaturan');
  expect(router.push).toHaveBeenCalledWith('/settings');
});

it.each([
  ['an error result', () => profiles.failNext()],
  ['a rejected request', () => void load.mockRejectedValueOnce(new Error('offline'))],
])('%s shows retry, which loads the profile', async (_n, fail) => {
  fail();
  await open();
  expect(screen.getByText('Profil belum bisa dimuat.')).toBeTruthy();

  await press('Coba lagi');

  expect(screen.getByText('Rina Saputri')).toBeTruthy();
});

it('shows the own profile without a bell', async () => {
  await open();

  expect(screen.getByRole('header', { name: '@rina.run' })).toBeTruthy();
  expect(screen.getByText('Rina Saputri')).toBeTruthy();
  expect(screen.getByText('12 pengikut · 30 mengikuti')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /pengikut|mengikuti/ })).toBeNull();
  expect(screen.getByText('Lari pagi, yoga sore.')).toBeTruthy();
  expect(screen.getByText(/^Olahraga favorit:\s*Lari · Yoga$/)).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Pencapaian' })).toBeTruthy();
  expect(screen.getByText('JRF Marathon 2025 Finisher')).toBeTruthy();
  expect(screen.getByText('Bali Half Marathon 2024')).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Utasmu' })).toBeTruthy();
  expect(screen.queryByText(HINT)).toBeNull();
  expect(screen.queryByRole('button', { name: /Notifikasi/ })).toBeNull();
  // Own cards have no follow or options button.
  expect(screen.queryByRole('button', { name: /^(Ikuti|Opsi|Buka profil) / })).toBeNull();
  const settings = StyleSheet.flatten(button('Pengaturan').props.style);
  expect(Math.min(settings.minWidth as number, settings.minHeight as number)).toBe(44);
});

it('opens Edit profil, Pengaturan and a thread', async () => {
  await open();

  await press('Edit profil');
  await press('Pengaturan');
  await fireEvent.press(screen.getByText('Latihan hari ke-25'));

  expect(jest.mocked(router.push).mock.calls).toEqual([
    ['/edit-profile'],
    ['/settings'],
    ['/post/rina.run-post-25'],
  ]);
});

it('shows the hint and no empty sections for a blank profile', async () => {
  profiles.setOwn({ bio: null, sports: [], achievements: [] }, []);
  await open();

  expect(screen.getByText(HINT)).toBeTruthy();
  expect(screen.queryByText('Pencapaian')).toBeNull();
  expect(screen.queryByText(/Olahraga favorit:/)).toBeNull();
  expect(screen.getByText('Belum ada utas.')).toBeTruthy();
  expect(screen.queryByText(/^Latihan hari ke-/)).toBeNull();
});

it('loads 20 threads, then the rest at the end of the list', async () => {
  await open();
  expect(loaded()).toBe(20);

  await endReached();
  expect(loaded()).toBe(25);
  await endReached();

  expect(posts).toHaveBeenCalledTimes(2);
});

it('ignores the end of the list while the next page loads', async () => {
  await open();
  posts.mockReturnValueOnce(new Promise(() => {}));

  await endReached();
  await endReached();

  expect(screen.getByLabelText('Memuat utas berikutnya')).toBeTruthy();
  expect(posts).toHaveBeenCalledTimes(2);
  expect(loaded()).toBe(20);
});

it('keeps the threads when the next page fails, and retries only from the button', async () => {
  await open();
  profiles.failNext();

  await endReached();
  await endReached();

  expect(screen.getByText('Utas berikutnya belum bisa dimuat.')).toBeTruthy();
  expect(loaded()).toBe(20);
  expect(posts).toHaveBeenCalledTimes(2);

  await press('Coba lagi');

  expect(loaded()).toBe(25);
  expect(screen.queryByText('Utas berikutnya belum bisa dimuat.')).toBeNull();
});

it('shows the loading state of the first page of threads', async () => {
  posts.mockReturnValueOnce(new Promise(() => {}));
  await open();

  expect(screen.getByLabelText('Memuat utas')).toBeTruthy();
  expect(screen.getByText('Rina Saputri')).toBeTruthy();
});

it('shows retry when the first page of threads fails', async () => {
  posts.mockResolvedValueOnce({ posts: [], next: null, error: 'network' });
  await open();
  expect(screen.getByText('Utas belum bisa dimuat.')).toBeTruthy();
  expect(screen.getByText('Rina Saputri')).toBeTruthy();

  await press('Coba lagi');

  expect(screen.getByText('Latihan hari ke-25')).toBeTruthy();
});
