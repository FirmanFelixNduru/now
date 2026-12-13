// F3-4 criterion 18: the blocked accounts screen and its entry, moved to Settings by F5-1.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert, type AlertButton } from 'react-native';

import BlockedScreen from '../../app/(app)/blocked';
import Settings from '../../app/(app)/settings';
import * as safety from '../../src/features/safety/data';
import { fake } from '../helpers/fakeSupabase';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));
jest.mock('../../src/features/safety/data', () => {
  const actual = jest.requireActual('../helpers/fakeSafety');
  return { ...actual, fetchBlockedUsers: jest.fn(), unblockUser: jest.fn() };
});

const actual = jest.requireActual<typeof import('../helpers/fakeSafety')>('../helpers/fakeSafety');
const fetchBlocked = jest.mocked(safety.fetchBlockedUsers);
const unblock = jest.mocked(safety.unblockUser);
let account = 0;
let alert: jest.SpyInstance;

beforeEach(() => {
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: `blocked-${++account}` } });
  fetchBlocked.mockReset().mockImplementation(actual.fetchBlockedUsers);
  unblock.mockReset().mockImplementation(actual.unblockUser);
  jest.mocked(router.push).mockReset();
  jest.mocked(router.replace).mockReset();
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

async function open() {
  await render(<BlockedScreen />);
  await act(async () => {});
}
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const confirm = () =>
  act(async () => {
    const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[];
    buttons.find((item) => item.text === 'Buka blokir')?.onPress?.();
  });
const EMPTY = 'Belum ada akun yang kamu blokir.';

it('shows the loading state', async () => {
  fetchBlocked.mockReturnValue(new Promise(() => {}));
  await open();

  expect(screen.getByRole('header', { name: 'Akun yang diblokir' })).toBeTruthy();
  expect(screen.getByLabelText('Memuat daftar')).toBeTruthy();
});

it.each([
  ['an error result', () => actual.failNext('network')],
  ['a rejected request', () => void fetchBlocked.mockRejectedValueOnce(new Error('offline'))],
])('%s shows retry, which loads the list', async (_n, fail) => {
  fail();
  await open();
  expect(screen.getByText('Daftar belum bisa dimuat.')).toBeTruthy();

  await press('Coba lagi');
  await act(async () => {});

  expect(screen.getByText('bima.lift')).toBeTruthy();
});

it('shows the empty state', async () => {
  await actual.unblockUser('user-bima.lift');
  await open();

  expect(screen.getByText(EMPTY)).toBeTruthy();
});

it('confirms before unblocking, then removes the row', async () => {
  await open();

  await press('Buka blokir bima.lift');
  expect(alert).toHaveBeenLastCalledWith(
    'Buka blokir bima.lift?',
    'Kalian bisa saling melihat utas, story, dan pesan lagi. Follow sebelumnya tidak kembali.',
    expect.any(Array),
  );
  expect(unblock).not.toHaveBeenCalled();
  await confirm();

  expect(unblock).toHaveBeenCalledWith('user-bima.lift');
  expect(screen.queryByText('bima.lift')).toBeNull();
  expect(screen.getByText(EMPTY)).toBeTruthy();
});

it('alerts and keeps the row when unblocking fails', async () => {
  await open();
  actual.failNext('network');

  await press('Buka blokir bima.lift');
  await confirm();

  expect(alert).toHaveBeenLastCalledWith('Buka blokir', 'Belum bisa dibuka. Coba lagi.');
  expect(screen.getByText('bima.lift')).toBeTruthy();
});

it('goes back, or to Pengaturan without history', async () => {
  jest.mocked(router.canGoBack).mockReturnValue(false);
  await open();

  await press('Kembali');

  expect(router.replace).toHaveBeenCalledWith('/settings');
});

it('Pengaturan links to the list', async () => {
  await render(<Settings />);

  await press('Akun yang diblokir');

  expect(router.push).toHaveBeenCalledWith('/blocked');
});
