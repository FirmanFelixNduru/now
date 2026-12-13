// F8-1 acceptance criteria (section 9, Unit/UI item 4): app/privacy.tsx and entry links.
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { StyleSheet } from 'react-native';

import AppLayout from '../../app/(app)/_layout';
import SettingsScreen from '../../app/(app)/settings';
import TabsLayout from '../../app/(app)/(tabs)/_layout';
import Beranda from '../../app/(app)/(tabs)/index';
import Profile from '../../app/(app)/(tabs)/profile';
import RootLayout from '../../app/_layout';
import Login from '../../app/login';
import Onboarding from '../../app/onboarding';
import Privacy from '../../app/privacy';
import Register from '../../app/register';
import { ACCOUNT_A_ID, fakeNotificationSettings } from '../helpers/fakeNotificationSettings';
import { fake } from '../helpers/fakeSupabase';

jest.mock('../../src/features/notifications/settings', () =>
  require('../helpers/fakeNotificationSettings'),
);
jest.mock('../../src/features/profile/data', () => jest.requireActual('../helpers/fakeProfile'));

const routes = {
  _layout: RootLayout,
  login: Login,
  register: Register,
  onboarding: Onboarding,
  privacy: Privacy,
  '(app)/_layout': AppLayout,
  '(app)/settings': SettingsScreen,
  '(app)/(tabs)/_layout': TabsLayout,
  '(app)/(tabs)/index': Beranda,
  '(app)/(tabs)/profile': Profile,
};

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
};

const button = (name: string) => screen.getByRole('button', { name });

function expectAllRequiredPrivacyCopy() {
  expect(screen.getByRole('header', { name: 'Kebijakan privasi' })).toBeTruthy();
  expect(
    screen.getByText(/aplikasi sosial media olahraga now pada versi prototipe lokal/i),
  ).toBeTruthy();
  expect(screen.getByText(/token notifikasi perangkat \(FCM\)/i)).toBeTruthy();
  expect(screen.getByText(/tanpa menyertakan teks balasan privat/i)).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Pesan pribadi (DM)' })).toBeTruthy();
  expect(
    screen.getByText(/tidak terenkripsi ujung-ke-ujung \(end-to-end encrypted\)/i),
  ).toBeTruthy();
  expect(screen.getByText(/admin hanya membuka pesan yang dilaporkan oleh penerima/i)).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Data kesehatan & smartwatch' })).toBeTruthy();
  expect(screen.getByText(/UU No\. 27 Tahun 2022/i)).toBeTruthy();
  expect(screen.getByText(/setelah kamu menyetujui sambungan untuk akun ini di perangkat ini/i)).toBeTruthy();
  expect(screen.getByText(/Ringkasan harian disimpan secara privat/i)).toBeTruthy();
  expect(screen.getByText(/menghapus ringkasan dari server/i)).toBeTruthy();
  expect(screen.queryByText(/contoh data dummy lokal/i)).toBeNull();
  expect(screen.getByRole('header', { name: 'Moderasi & salinan bukti laporan' })).toBeTruthy();
  expect(
    screen.getByText(/tidak ikut terhapus ketika akun terlapor dihapus/i),
  ).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Penyimpanan media & pembersihan berkala' })).toBeTruthy();
  expect(screen.getByText(/menghitung streak olahragamu/i)).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Hakmu & cara menghapus akun' })).toBeTruthy();
  expect(screen.getByText(/Profil → Pengaturan → Hapus akun/i)).toBeTruthy();
}

beforeEach(async () => {
  fakeNotificationSettings.reset();
  await act(async () => {
    fake.reset();
  });
});

afterEach(async () => {
  await act(async () => fake.reset());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('PrivacyScreen & entry links (F8-1)', () => {
  it('opens from Login (signed out), renders all mandatory points with font scaling, and navigates back to Login', async () => {
    await renderRouter(routes, { initialUrl: '/login' });
    await flush();

    const link = button('Kebijakan privasi');
    const linkStyle = StyleSheet.flatten(link.props.style);
    expect(linkStyle.minHeight ?? linkStyle.height).toBeGreaterThanOrEqual(48);
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();

    await fireEvent.press(link);
    await flush();

    expect(screen).toHavePathname('/privacy');
    expectAllRequiredPrivacyCopy();

    const uiTexts = screen.container.queryAll(
      (node) => node.type === 'Text' && node.props.accessible !== false,
    );
    expect(uiTexts.length).toBeGreaterThan(0);
    for (const node of uiTexts) {
      expect(node.props.allowFontScaling).not.toBe(false);
      const textStyle = StyleSheet.flatten(node.props.style) ?? {};
      expect(textStyle.height).toBeUndefined();
      expect(textStyle.maxHeight).toBeUndefined();
    }

    await fireEvent.press(button('Kembali'));
    await flush();
    expect(screen).toHavePathname('/login');
  });

  it('opens from Register without any mandatory consent checkbox or age gate, and navigates back to Register', async () => {
    await renderRouter(routes, { initialUrl: '/register' });
    await flush();

    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('switch')).toBeNull();
    expect(screen.queryByText(/setuju|umur|usia/i)).toBeNull();

    const link = button('Kebijakan privasi');
    const linkStyle = StyleSheet.flatten(link.props.style);
    expect(linkStyle.minHeight ?? linkStyle.height).toBeGreaterThanOrEqual(48);

    await fireEvent.press(link);
    await flush();
    expect(screen).toHavePathname('/privacy');
    expectAllRequiredPrivacyCopy();

    await fireEvent.press(button('Kembali'));
    await flush();
    expect(screen).toHavePathname('/register');
  });

  it('opens from Settings (signed in) and navigates back to Settings', async () => {
    await act(async () => {
      fake.emit('SIGNED_IN', { user: { id: ACCOUNT_A_ID } });
    });
    await renderRouter(routes, { initialUrl: '/settings' });
    await flush();

    await fireEvent.press(button('Kebijakan privasi'));
    await flush();

    expect(screen).toHavePathname('/privacy');
    expectAllRequiredPrivacyCopy();

    await fireEvent.press(button('Kembali'));
    await flush();
    expect(screen).toHavePathname('/settings');
  });

  it('deep-link fallback on Kembali goes to /login when signed out and /settings when signed in', async () => {
    await renderRouter(routes, { initialUrl: '/privacy' });
    await flush();
    expect(screen).toHavePathname('/privacy');

    await fireEvent.press(button('Kembali'));
    await flush();
    expect(screen).toHavePathname('/login');

    await act(async () => {
      fake.emit('SIGNED_IN', { user: { id: ACCOUNT_A_ID } });
    });
    await renderRouter(routes, { initialUrl: '/privacy' });
    await flush();
    expect(screen).toHavePathname('/privacy');

    await fireEvent.press(button('Kembali'));
    await flush();
    expect(screen).toHavePathname('/settings');
  });
});
