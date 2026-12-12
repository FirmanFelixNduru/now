// F1-3 acceptance criterion 11: "Keluar" (section 5.2), in Settings since F5-1 (criterion 14).
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Alert, StyleSheet, type AlertButton } from 'react-native';

import AppLayout from '../../app/(app)/_layout';
import TabsLayout from '../../app/(app)/(tabs)/_layout';
import Beranda from '../../app/(app)/(tabs)/index';
import Profile from '../../app/(app)/(tabs)/profile';
import Settings from '../../app/(app)/settings';
import RootLayout from '../../app/_layout';
import Login from '../../app/login';
import { fake } from '../helpers/fakeSupabase';

jest.mock('../../src/features/profile/data', () => jest.requireActual('../helpers/fakeProfile'));

const routes = {
  _layout: RootLayout,
  login: Login,
  '(app)/_layout': AppLayout,
  '(app)/settings': Settings,
  '(app)/(tabs)/_layout': TabsLayout,
  '(app)/(tabs)/index': Beranda,
  '(app)/(tabs)/profile': Profile,
};

let alert: jest.SpyInstance;
const keluar = () => screen.getByRole('button', { name: 'Keluar' });

beforeEach(async () => {
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  await act(async () => {
    fake.reset();
    fake.emit('SIGNED_IN', { user: { id: 'user-a' } });
  });
  await renderRouter(routes, { initialUrl: '/settings' });
}, 30_000);

afterEach(async () => {
  await act(async () => fake.reset());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function ask() {
  await fireEvent.press(keluar());
  expect(alert).toHaveBeenCalledTimes(1);
  const [title, message, buttons] = alert.mock.calls[0] as [string, string, AlertButton[]];
  expect(title).toBe('Keluar');
  expect(message).toBe('Keluar dari akun ini?');
  expect(buttons.map(({ text, style }) => [text, style])).toEqual([
    ['Batal', 'cancel'],
    ['Keluar', 'destructive'],
  ]);
  return buttons;
}

it('asks first and stays on Pengaturan for "Batal"', async () => {
  const [cancel] = await ask();

  await act(async () => cancel.onPress?.());

  expect(screen).toHavePathname('/settings');
  expect(fake.callsTo('signOut')).toEqual([]);
});

it('signs out this device and opens Login when confirmed', async () => {
  const [, confirm] = await ask();
  expect(fake.callsTo('signOut')).toEqual([]);

  await act(async () => confirm.onPress?.());

  expect(fake.callsTo('signOut')).toStrictEqual([[{ scope: 'local' }]]);
  expect(screen).toHavePathname('/login');
  expect(
    screen.queryByRole('button', { name: 'Buat utas', includeHiddenElements: true }),
  ).toBeNull();
});

it('also opens Login when the sign-out request fails', async () => {
  fake.nextError('signOut', { error: new Error('offline') });
  const [, confirm] = await ask();

  await act(async () => confirm.onPress?.());

  expect(screen).toHavePathname('/login');
});

it('has a "Keluar" button at least 44 high', () => {
  const style = StyleSheet.flatten(keluar().props.style);
  expect(style.height ?? style.minHeight).toBeGreaterThanOrEqual(44);
});
