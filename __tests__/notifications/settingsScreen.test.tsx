// F6-2: Pengaturan screen UI, accessibility, concurrency, recovery, and session isolation tests.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert, AppState, StyleSheet, type AppStateStatus } from 'react-native';

import SettingsScreen from '../../app/(app)/settings';
import {
  ACCOUNT_A_ID,
  ACCOUNT_B_ID,
  fakeNotificationSettings,
} from '../helpers/fakeNotificationSettings';
import { fake } from '../helpers/fakeSupabase';

let mockFocusEffect: (() => void | (() => void)) | null = null;
let mockFocusCleanup: (() => void) | void;

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
  useFocusEffect: (effect: () => void | (() => void)) => {
    const React = require('react');
    React.useEffect(() => {
      mockFocusEffect = effect;
      mockFocusCleanup = effect();
      return () => {
        if (typeof mockFocusCleanup === 'function') mockFocusCleanup();
        mockFocusCleanup = undefined;
        if (mockFocusEffect === effect) mockFocusEffect = null;
      };
    }, [effect]);
  },
}));

jest.mock('../../src/features/notifications/settings', () =>
  require('../helpers/fakeNotificationSettings'),
);

let appStateListeners: ((state: AppStateStatus) => void)[] = [];
let alertSpy: jest.SpyInstance;

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) {
      await Promise.resolve();
    }
  });
};

const signIn = async (userId: string) => {
  await act(async () => {
    fake.emit('SIGNED_IN', { user: { id: userId } });
  });
  await flush();
};

const signOutSession = async () => {
  await act(async () => {
    fake.emit('SIGNED_OUT', null);
  });
  await flush();
};

const refocus = async () => {
  await act(async () => {
    if (typeof mockFocusCleanup === 'function') mockFocusCleanup();
    mockFocusCleanup = mockFocusEffect?.();
  });
  await flush();
};

const emitAppState = async (state: AppStateStatus) => {
  await act(async () => {
    for (const listener of [...appStateListeners]) {
      listener(state);
    }
  });
  await flush();
};

const switchByName = (name: string) => screen.getByRole('switch', { name });
const buttonByName = (name: string) => screen.getByRole('button', { name });

beforeEach(async () => {
  mockFocusEffect = null;
  mockFocusCleanup = undefined;
  appStateListeners = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((event, handler) => {
    if (event === 'change') {
      appStateListeners.push(handler as (state: AppStateStatus) => void);
    }
    return {
      remove: () => {
        appStateListeners = appStateListeners.filter((item) => item !== handler);
      },
    };
  });
  alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  jest.mocked(router.push).mockReset();
  jest.mocked(router.back).mockReset();
  jest.mocked(router.replace).mockReset();
  fake.reset();
  fakeNotificationSettings.reset();
  await signIn(ACCOUNT_A_ID);
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function openScreen() {
  const utils = await render(<SettingsScreen />);
  await flush();
  return utils;
}

describe('SettingsScreen (F6-2)', () => {
  it('renders header, section explanation, three accessible switches with minHeight >= 48, and font scaling enabled', async () => {
    await openScreen();

    expect(screen.getByRole('header', { name: 'Pengaturan' })).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Notifikasi di HP' })).toBeTruthy();
    expect(
      screen.getByText(
        'Pilihan ini berlaku saat pemberitahuan di HP tersedia nanti. Aktivitas tetap muncul di lonceng Beranda.',
      ),
    ).toBeTruthy();
    expect(screen.getByText('Balasan utas dan story')).toBeTruthy();

    const likeSwitch = switchByName('Suka');
    const followSwitch = switchByName('Pengikut baru');
    const replySwitch = switchByName('Balasan, Balasan utas dan story');

    for (const toggle of [likeSwitch, followSwitch, replySwitch]) {
      expect(toggle.props.accessibilityRole).toBe('switch');
      expect(toggle.props.accessibilityState).toEqual({ checked: true, disabled: false });
      const style = StyleSheet.flatten(toggle.props.style);
      expect(style.minHeight).toBeGreaterThanOrEqual(48);
    }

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

    // Other rows work in ready state.
    await fireEvent.press(buttonByName('Akun yang diblokir'));
    expect(router.push).toHaveBeenCalledWith('/blocked');

    await fireEvent.press(buttonByName('Kebijakan privasi'));
    expect(router.push).toHaveBeenCalledWith('/privacy');

    await fireEvent.press(buttonByName('Keluar'));
    expect(alertSpy).toHaveBeenCalledWith('Keluar', 'Keluar dari akun ini?', expect.any(Array));

    await fireEvent.press(buttonByName('Hapus akun'));
    expect(router.push).toHaveBeenCalledWith('/delete-account');

    for (const label of ['Kebijakan privasi', 'Hapus akun']) {
      const rowStyle = StyleSheet.flatten(buttonByName(label).props.style);
      expect(rowStyle.minHeight ?? rowStyle.height).toBeGreaterThanOrEqual(48);
    }
  });

  it('holds switches during initial load while keeping Akun yang diblokir and Keluar usable', async () => {
    const releaseRead = fakeNotificationSettings.deferNextRead();
    await openScreen();

    expect(screen.getByText('Memuat pengaturan notifikasi')).toBeTruthy();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);

    await fireEvent.press(buttonByName('Akun yang diblokir'));
    expect(router.push).toHaveBeenCalledWith('/blocked');
    await fireEvent.press(buttonByName('Keluar'));
    expect(alertSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      releaseRead();
    });
    await flush();

    expect(screen.queryByText('Memuat pengaturan notifikasi')).toBeNull();
    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: true,
      disabled: false,
    });
  });

  it('shows initial load error without fake defaults, allows retry, and keeps other rows usable', async () => {
    fakeNotificationSettings.failNextRead('network');
    await openScreen();

    expect(screen.getByText('Pengaturan notifikasi belum bisa dimuat.')).toBeTruthy();
    expect(screen.queryAllByRole('switch')).toHaveLength(0);

    await fireEvent.press(buttonByName('Akun yang diblokir'));
    expect(router.push).toHaveBeenCalledWith('/blocked');
    await fireEvent.press(buttonByName('Keluar'));
    expect(alertSpy).toHaveBeenCalledTimes(1);

    await fireEvent.press(buttonByName('Coba lagi'));
    await flush();

    expect(screen.queryByText('Pengaturan notifikasi belum bisa dimuat.')).toBeNull();
    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: true,
      disabled: false,
    });
  });

  it('updates optimistically and blocks double tap while a category is saving', async () => {
    await openScreen();
    const releaseWrite = fakeNotificationSettings.deferNextWrite('like');

    await fireEvent.press(switchByName('Suka'));
    await flush();

    expect(screen.getByText('Menyimpan…')).toBeTruthy();
    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: false,
      disabled: true,
    });

    // Second tap while pending must be ignored.
    await fireEvent.press(switchByName('Suka'));
    await flush();
    expect(fakeNotificationSettings.getWriteCalls()).toHaveLength(1);

    await act(async () => {
      releaseWrite();
    });
    await flush();

    expect(screen.queryByText('Menyimpan…')).toBeNull();
    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });
  });

  it('allows two different categories to be toggled concurrently and independently', async () => {
    await openScreen();
    const releaseLike = fakeNotificationSettings.deferNextWrite('like');
    const releaseFollow = fakeNotificationSettings.deferNextWrite('follow');

    await fireEvent.press(switchByName('Suka'));
    await fireEvent.press(switchByName('Pengikut baru'));
    await flush();

    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: false,
      disabled: true,
    });
    expect(switchByName('Pengikut baru').props.accessibilityState).toEqual({
      checked: false,
      disabled: true,
    });
    expect(switchByName('Balasan, Balasan utas dan story').props.accessibilityState).toEqual({
      checked: true,
      disabled: false,
    });

    await act(async () => {
      releaseFollow();
    });
    await flush();

    expect(switchByName('Pengikut baru').props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });
    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: false,
      disabled: true,
    });

    await act(async () => {
      releaseLike();
    });
    await flush();

    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });
    expect(fakeNotificationSettings.getStored(ACCOUNT_A_ID)).toEqual({
      like: false,
      follow: false,
      reply: true,
    });
  });

  it.each(['network', 'forbidden', 'invalid'] as const)(
    'rolls back and retries only the failed category on definite %s failure',
    async (errorKind) => {
      await openScreen();
      fakeNotificationSettings.failNextWrite(errorKind, { category: 'like' });

      await fireEvent.press(switchByName('Suka'));
      await flush();

      expect(switchByName('Suka').props.accessibilityState).toEqual({
        checked: true,
        disabled: false,
      });
      expect(screen.getByText('Pengaturan belum tersimpan.')).toBeTruthy();

      const retryButton = buttonByName('Coba lagi Suka');
      expect(StyleSheet.flatten(retryButton.props.style).minHeight).toBeGreaterThanOrEqual(48);

      await fireEvent.press(retryButton);
      await flush();

      expect(screen.queryByText('Pengaturan belum tersimpan.')).toBeNull();
      expect(switchByName('Suka').props.accessibilityState).toEqual({
        checked: false,
        disabled: false,
      });
      expect(fakeNotificationSettings.getWriteCalls()).toEqual([
        { expectedUserId: ACCOUNT_A_ID, category: 'like', enabled: false },
        { expectedUserId: ACCOUNT_A_ID, category: 'like', enabled: false },
      ]);
    },
  );

  it('re-verifies with server on timeout: confirms silently when server already saved', async () => {
    await openScreen();
    fakeNotificationSettings.failNextWrite('timeout', {
      category: 'like',
      commitBeforeFail: true,
    });

    await fireEvent.press(switchByName('Suka'));
    await flush();

    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });
    expect(screen.queryByText('Status belum bisa dipastikan. Coba lagi.')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Coba lagi Suka' })).toBeNull();
    expect(fakeNotificationSettings.getReadCalls()).toHaveLength(2);
  });

  it('re-verifies with server on timeout: shows server value and retry when server still differs', async () => {
    await openScreen();
    fakeNotificationSettings.failNextWrite('timeout', {
      category: 'like',
      commitBeforeFail: false,
    });

    await fireEvent.press(switchByName('Suka'));
    await flush();

    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: true,
      disabled: false,
    });
    expect(screen.getByText('Status belum bisa dipastikan. Coba lagi.')).toBeTruthy();

    await fireEvent.press(buttonByName('Coba lagi Suka'));
    await flush();

    expect(screen.queryByText('Status belum bisa dipastikan. Coba lagi.')).toBeNull();
    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });
  });

  it('re-verifies with server on timeout: rolls back and offers retry if re-read also fails', async () => {
    await openScreen();
    fakeNotificationSettings.failNextWrite('timeout', {
      category: 'follow',
      commitBeforeFail: false,
    });
    fakeNotificationSettings.failNextRead('network');

    await fireEvent.press(switchByName('Pengikut baru'));
    await flush();

    expect(switchByName('Pengikut baru').props.accessibilityState).toEqual({
      checked: true,
      disabled: false,
    });
    expect(screen.getByText('Status belum bisa dipastikan. Coba lagi.')).toBeTruthy();

    await fireEvent.press(buttonByName('Coba lagi Pengikut baru'));
    await flush();

    expect(screen.queryByText('Status belum bisa dipastikan. Coba lagi.')).toBeNull();
    expect(switchByName('Pengikut baru').props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });
  });

  it('ignores stale read responses that finish after newer writes or while a category is pending', async () => {
    await openScreen();

    // Start a background focus sync read that captures the old server snapshot (all true).
    const releaseStaleRead = fakeNotificationSettings.deferNextRead();
    await refocus();

    // While the stale read is in flight, complete a write for `like` and keep `follow` pending.
    await fireEvent.press(switchByName('Suka'));
    await flush();
    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });

    const releaseFollowWrite = fakeNotificationSettings.deferNextWrite('follow');
    await fireEvent.press(switchByName('Pengikut baru'));
    await flush();
    expect(switchByName('Pengikut baru').props.accessibilityState).toEqual({
      checked: false,
      disabled: true,
    });

    // Release the old read (which carries like=true, follow=true, reply=true).
    await act(async () => {
      releaseStaleRead();
    });
    await flush();

    // Neither the newly confirmed `like` nor the pending `follow` may be overwritten.
    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });
    expect(switchByName('Pengikut baru').props.accessibilityState).toEqual({
      checked: false,
      disabled: true,
    });

    await act(async () => {
      releaseFollowWrite();
    });
    await flush();

    expect(switchByName('Pengikut baru').props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });
  });

  it('re-syncs settings when screen regains focus and when AppState becomes active', async () => {
    await openScreen();
    expect(switchByName('Balasan, Balasan utas dan story').props.accessibilityState.checked).toBe(
      true,
    );

    // Another device updates `reply` to false.
    fakeNotificationSettings.setStored(ACCOUNT_A_ID, { reply: false });
    await refocus();
    expect(switchByName('Balasan, Balasan utas dan story').props.accessibilityState.checked).toBe(
      false,
    );

    // Going to background should not fetch; returning to active should sync `follow`.
    const readsBeforeBackground = fakeNotificationSettings.getReadCalls().length;
    fakeNotificationSettings.setStored(ACCOUNT_A_ID, { follow: false });
    await emitAppState('background');
    expect(fakeNotificationSettings.getReadCalls().length).toBe(readsBeforeBackground);

    await emitAppState('active');
    expect(switchByName('Pengikut baru').props.accessibilityState.checked).toBe(false);
  });

  it('resets state and discards in-flight writes on account switch or sign-out', async () => {
    await openScreen();
    const releaseWrite = fakeNotificationSettings.deferNextWrite('like');

    await fireEvent.press(switchByName('Suka'));
    await flush();
    expect(screen.getByText('Menyimpan…')).toBeTruthy();

    // Switch to account B while A's write is still pending.
    await signIn(ACCOUNT_B_ID);

    await act(async () => {
      releaseWrite();
    });
    await flush();

    expect(screen.queryByText('Menyimpan…')).toBeNull();
    expect(switchByName('Suka').props.accessibilityState).toEqual({
      checked: true,
      disabled: false,
    });
    expect(switchByName('Pengikut baru').props.accessibilityState).toEqual({
      checked: false,
      disabled: false,
    });
    expect(switchByName('Balasan, Balasan utas dan story').props.accessibilityState).toEqual({
      checked: true,
      disabled: false,
    });
    // Account A's pending write was discarded and not committed.
    expect(fakeNotificationSettings.getStored(ACCOUNT_A_ID).like).toBe(true);

    // Sign out while a write on B is pending: clears switches and discards completion.
    const releaseBWrite = fakeNotificationSettings.deferNextWrite('reply');
    await fireEvent.press(switchByName('Balasan, Balasan utas dan story'));
    await flush();
    await signOutSession();

    await act(async () => {
      releaseBWrite();
    });
    await flush();

    expect(screen.queryAllByRole('switch')).toHaveLength(0);
    expect(fakeNotificationSettings.getStored(ACCOUNT_B_ID).reply).toBe(true);
  });

  it('persists preferences per account across screen re-opens (Account A vs Account B)', async () => {
    const first = await openScreen();

    await fireEvent.press(switchByName('Suka'));
    await flush();
    expect(switchByName('Suka').props.accessibilityState.checked).toBe(false);

    await first.unmount();

    // Re-open as Account A: `like` remains false.
    const second = await openScreen();
    expect(switchByName('Suka').props.accessibilityState.checked).toBe(false);
    expect(switchByName('Pengikut baru').props.accessibilityState.checked).toBe(true);
    expect(switchByName('Balasan, Balasan utas dan story').props.accessibilityState.checked).toBe(
      true,
    );

    // Switch to Account B: starts with its own fixture { like: true, follow: false, reply: true }.
    await signIn(ACCOUNT_B_ID);
    expect(switchByName('Suka').props.accessibilityState.checked).toBe(true);
    expect(switchByName('Pengikut baru').props.accessibilityState.checked).toBe(false);
    expect(switchByName('Balasan, Balasan utas dan story').props.accessibilityState.checked).toBe(
      true,
    );

    await fireEvent.press(switchByName('Balasan, Balasan utas dan story'));
    await flush();
    await second.unmount();

    // Re-open as Account B: `reply` remains false.
    const third = await openScreen();
    expect(switchByName('Suka').props.accessibilityState.checked).toBe(true);
    expect(switchByName('Pengikut baru').props.accessibilityState.checked).toBe(false);
    expect(switchByName('Balasan, Balasan utas dan story').props.accessibilityState.checked).toBe(
      false,
    );

    // Switch back to Account A: A's preferences are completely intact.
    await signIn(ACCOUNT_A_ID);
    expect(switchByName('Suka').props.accessibilityState.checked).toBe(false);
    expect(switchByName('Pengikut baru').props.accessibilityState.checked).toBe(true);
    expect(switchByName('Balasan, Balasan utas dan story').props.accessibilityState.checked).toBe(
      true,
    );

    await third.unmount();
  });
});
