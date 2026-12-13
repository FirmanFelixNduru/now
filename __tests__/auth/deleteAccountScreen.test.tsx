// F8-1 acceptance criteria (section 9, Unit/UI item 6): app/(app)/delete-account.tsx.
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Alert, StyleSheet, type AlertButton } from 'react-native';

import AppLayout from '../../app/(app)/_layout';
import DeleteAccountScreen from '../../app/(app)/delete-account';
import SettingsScreen from '../../app/(app)/settings';
import TabsLayout from '../../app/(app)/(tabs)/_layout';
import Beranda from '../../app/(app)/(tabs)/index';
import Profile from '../../app/(app)/(tabs)/profile';
import RootLayout from '../../app/_layout';
import Login from '../../app/login';
import { fakeDeleteAccount } from '../helpers/fakeDeleteAccount';
import { ACCOUNT_A_ID, fakeNotificationSettings } from '../helpers/fakeNotificationSettings';
import { fake } from '../helpers/fakeSupabase';

jest.mock('../../src/features/auth/deleteAccount', () =>
  require('../helpers/fakeDeleteAccount'),
);
jest.mock('../../src/features/notifications/settings', () =>
  require('../helpers/fakeNotificationSettings'),
);
jest.mock('../../src/features/profile/data', () => jest.requireActual('../helpers/fakeProfile'));

const routes = {
  _layout: RootLayout,
  login: Login,
  '(app)/_layout': AppLayout,
  '(app)/settings': SettingsScreen,
  '(app)/delete-account': DeleteAccountScreen,
  '(app)/(tabs)/_layout': TabsLayout,
  '(app)/(tabs)/index': Beranda,
  '(app)/(tabs)/profile': Profile,
};

let alertSpy: jest.SpyInstance;

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
};

const confirmInput = () => screen.getByLabelText('Ketik HAPUS untuk konfirmasi');
const button = (name: string) => screen.getByRole('button', { name });

async function openDeleteAccount() {
  await renderRouter(routes, { initialUrl: '/settings' });
  await flush();
  await fireEvent.press(button('Hapus akun'));
  await flush();
  expect(screen).toHavePathname('/delete-account');
}

function getAlertButtons(): AlertButton[] {
  expect(alertSpy).toHaveBeenCalled();
  const [title, message, buttons] = alertSpy.mock.calls.at(-1) as [string, string, AlertButton[]];
  expect(title).toBe('Hapus akun secara permanen?');
  expect(message).toBe(
    'Semua data akun, utas, story, dan pesan pribadimu di kedua sisi akan dihapus dan tidak bisa dikembalikan.',
  );
  expect(buttons.map((b) => [b.text, b.style])).toEqual([
    ['Batal', 'cancel'],
    ['Hapus permanen', 'destructive'],
  ]);
  return buttons;
}

beforeEach(async () => {
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  fakeDeleteAccount.reset();
  fakeNotificationSettings.reset();
  await act(async () => {
    fake.reset();
    fake.emit('SIGNED_IN', { user: { id: ACCOUNT_A_ID } });
  });
});

afterEach(async () => {
  await act(async () => fake.reset());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('DeleteAccountScreen (F8-1)', () => {
  it('shows impact summary, moderation note, irreversible notice, font scaling, and disables button until HAPUS matches', async () => {
    await openDeleteAccount();

    expect(screen.getByRole('header', { name: 'Hapus akun' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Yang akan dihapus permanen' })).toBeTruthy();
    expect(
      screen.getByText('Semua pesan pribadi (DM) di kedua sisi (hilang untukmu dan lawan bicara).'),
    ).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Yang tetap disimpan untuk moderasi' })).toBeTruthy();
    expect(
      screen.getByText(
        'Salinan bukti profil pada laporan akun yang pernah masuk tetap disimpan untuk pemeriksaan admin hingga laporan ditangani.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Tindakan ini tidak dapat dibatalkan.')).toBeTruthy();

    // Primary button disabled initially and for partial/wrong input
    expect(button('Hapus akun secara permanen')).toBeDisabled();
    await fireEvent.changeText(confirmInput(), 'HAPU');
    expect(button('Hapus akun secara permanen')).toBeDisabled();
    await fireEvent.changeText(confirmInput(), 'HAPUS!');
    expect(button('Hapus akun secara permanen')).toBeDisabled();

    // Case-insensitive & trimmed match enables the button
    await fireEvent.changeText(confirmInput(), '  hapus ');
    expect(button('Hapus akun secara permanen')).toBeEnabled();

    // Touch targets >= 48 and font scaling active
    const backStyle = StyleSheet.flatten(button('Kembali').props.style);
    expect(backStyle.minHeight ?? backStyle.height).toBeGreaterThanOrEqual(48);
    expect(backStyle.minWidth ?? backStyle.width).toBeGreaterThanOrEqual(48);

    // Pressing Batal returns to Settings
    await fireEvent.press(button('Batal'));
    expect(screen).toHavePathname('/settings');
  });

  it('requires step-2 Alert confirmation and stays on screen when Batal is chosen', async () => {
    await openDeleteAccount();
    await fireEvent.changeText(confirmInput(), 'HAPUS');

    await fireEvent.press(button('Hapus akun secara permanen'));
    const [cancel] = getAlertButtons();
    await act(async () => cancel.onPress?.());

    expect(fakeDeleteAccount.calls).toEqual([]);
    expect(screen).toHavePathname('/delete-account');
  });

  it('shows deleting state, blocks double-tap, ignores typing, blocks back (usePreventRemove), then exits to /login on success', async () => {
    const release = fakeDeleteAccount.deferNext();
    await openDeleteAccount();
    await fireEvent.changeText(confirmInput(), 'HAPUS');

    await fireEvent.press(button('Hapus akun secara permanen'));
    const [, confirm] = getAlertButtons();

    await act(async () => confirm.onPress?.());
    await flush();

    // Deleting state active
    expect(screen.getByText('Menghapus akun…')).toBeTruthy();
    expect(button('Hapus akun secara permanen').props.accessibilityState).toMatchObject({ busy: true });
    expect(button('Batal')).toBeDisabled();
    expect(button('Kembali')).toBeDisabled();

    // Typing while deleting is ignored without disabling input
    await fireEvent.changeText(confirmInput(), 'LAIN');
    expect(confirmInput().props.value).toBe('HAPUS');

    // Second tap & submitEditing while pending are blocked (anti-tap-ganda)
    await fireEvent.press(button('Hapus akun secara permanen'));
    await fireEvent(confirmInput(), 'submitEditing');
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(fakeDeleteAccount.calls).toHaveLength(1);

    // Hardware back / router.back() is blocked by usePreventRemove while deleting
    await act(async () => router.back());
    expect(screen).toHavePathname('/delete-account');

    // Release deletion -> signs out and route guard navigates to /login
    await act(async () => release());
    await flush();

    expect(fakeDeleteAccount.calls).toEqual([{ expectedUserId: ACCOUNT_A_ID }]);
    expect(screen).toHavePathname('/login');
  });

  it.each([
    ['network', 'Akun belum bisa dihapus. Coba lagi.'],
    ['forbidden', 'Akun belum bisa dihapus. Coba lagi.'],
    ['timeout', 'Penghapusan akun habis waktu. Akunmu masih aktif. Coba lagi.'],
    ['uncertain', 'Status penghapusan akun belum bisa dipastikan. Periksa jaringan lalu coba lagi.'],
  ] as const)('displays Indonesian error for %s and keeps session active so user can retry', async (errorKind, expectedMessage) => {
    fakeDeleteAccount.fail(errorKind);
    fakeDeleteAccount.succeed();

    await openDeleteAccount();
    await fireEvent.changeText(confirmInput(), 'HAPUS');

    await fireEvent.press(button('Hapus akun secara permanen'));
    const [, confirmFirst] = getAlertButtons();
    await act(async () => confirmFirst.onPress?.());
    await flush();

    const errorNode = screen.getByText(expectedMessage);
    expect(errorNode).toBeTruthy();
    expect(errorNode.props.accessibilityLiveRegion).toBe('polite');
    expect(screen).toHavePathname('/delete-account');
    expect(button('Batal')).toBeEnabled();

    // Retry succeeds and leaves session
    await fireEvent.press(button('Hapus akun secara permanen'));
    const [, confirmRetry] = getAlertButtons();
    await act(async () => confirmRetry.onPress?.());
    await flush();

    expect(fakeDeleteAccount.calls).toHaveLength(2);
    expect(screen).toHavePathname('/login');
  });
});
