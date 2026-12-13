// F7-1: Deep-link listener hook tests (auth/onboarding guards, cold-start !ready -> ready,
// deduplication, background token sync, and OS-revocation propagation).
import { act, render } from '@testing-library/react-native';
import { router } from 'expo-router';
import { AppState, type AppStateStatus } from 'react-native';

import * as session from '../../src/features/auth/session';
import { finishOnboarding, signUp } from '../../src/features/auth/session';
import * as pushRuntime from '../../src/features/notifications/pushRuntime';
import * as pushTokens from '../../src/features/notifications/pushTokens';
import { usePushDeepLink } from '../../src/features/notifications/usePushDeepLink';
import { fake } from '../helpers/fakeSupabase';

jest.mock('expo-router', () => ({
  router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: jest.fn() },
}));

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '33333333-3333-4333-8333-333333333333';
const POST_ID = '22222222-2222-4222-8222-222222222222';
const VALID_FCM = 'fcm_token_valid_1234567890abcdef_ABCDEF_1234567890';

function Harness() {
  usePushDeepLink();
  return null;
}

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  });
};

describe('usePushDeepLink (F7-1)', () => {
  let tapListener: ((event: pushRuntime.NotificationTapEvent) => void) | null = null;
  let appStateListeners: ((state: AppStateStatus) => void)[] = [];

  beforeEach(() => {
    jest.restoreAllMocks();
    jest.mocked(router.push).mockReset();
    fake.reset();
    tapListener = null;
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
    jest.spyOn(pushRuntime, 'configureForegroundNotificationHandler').mockImplementation(() => {});
    jest.spyOn(pushRuntime, 'ensurePushChannel').mockResolvedValue(undefined);
    jest.spyOn(pushRuntime, 'getInitialNotificationTap').mockReturnValue(null);
    jest.spyOn(pushRuntime, 'subscribeNotificationTaps').mockImplementation((cb) => {
      tapListener = cb;
      return () => {
        tapListener = null;
      };
    });
    jest
      .spyOn(pushRuntime, 'getPushPermissionState')
      .mockResolvedValue({ status: 'undetermined', canAskAgain: true });
    jest
      .spyOn(pushRuntime, 'acquireNativeFcmToken')
      .mockResolvedValue({ status: 'unconfigured', token: null });
    jest
      .spyOn(pushTokens, 'registerPushToken')
      .mockResolvedValue({ registered: true, updatedAt: '2026-12-14T00:00:00Z', error: null });
    jest
      .spyOn(pushTokens, 'revokePushToken')
      .mockResolvedValue({ revoked: true, error: null });
  });

  it('navigates on valid warm tap only when signed in and ignores invalid payloads', async () => {
    await act(async () => {
      fake.emit('SIGNED_IN', { user: { id: USER_A } });
    });
    await render(<Harness />);
    await flush();

    await act(async () => {
      tapListener?.({ identifier: 'bad-1', data: { v: '1', target: 'url', url: 'https://evil.test' } });
    });
    expect(router.push).not.toHaveBeenCalled();

    await act(async () => {
      tapListener?.({
        identifier: 'good-1',
        data: { v: '1', kind: 'like', target: 'post', postId: POST_ID },
      });
      tapListener?.({
        identifier: 'good-1',
        data: { v: '1', kind: 'like', target: 'post', postId: POST_ID },
      });
    });
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith(`/post/${POST_ID}`);
  });

  it('blocks navigation when signed out or during onboarding and never replays stale taps later', async () => {
    await act(async () => {
      fake.emit('SIGNED_OUT', null);
    });
    await render(<Harness />);
    await flush();

    await act(async () => {
      tapListener?.({
        identifier: 'signed-out-tap',
        data: { v: '1', kind: 'follow', target: 'user', username: 'raka.run' },
      });
    });
    expect(router.push).not.toHaveBeenCalled();

    // Sign up enters onboarding: warm taps must remain blocked.
    await act(async () => {
      await signUp({
        name: 'Raka Baru',
        username: 'raka.baru',
        email: 'raka.baru@example.test',
        password: 'Password123!',
      });
    });
    await flush();

    await act(async () => {
      tapListener?.({
        identifier: 'onboarding-tap',
        data: { v: '1', kind: 'story_reply', target: 'notifications' },
      });
    });
    expect(router.push).not.toHaveBeenCalled();

    // Finishing onboarding must NOT replay the earlier blocked tap.
    await act(async () => {
      finishOnboarding();
    });
    await flush();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('syncs granted FCM token silently and revokes token globally when OS permission is denied on launch or foreground return', async () => {
    jest.spyOn(pushRuntime, 'getInitialNotificationTap').mockReturnValueOnce({
      identifier: 'cold-1',
      data: { v: '1', kind: 'story_reply', target: 'notifications' },
    });
    jest
      .spyOn(pushRuntime, 'getPushPermissionState')
      .mockResolvedValueOnce({ status: 'granted', canAskAgain: true })
      .mockResolvedValue({ status: 'denied', canAskAgain: false });
    jest
      .spyOn(pushRuntime, 'acquireNativeFcmToken')
      .mockResolvedValue({ status: 'ready', token: VALID_FCM });

    await act(async () => {
      fake.emit('SIGNED_IN', { user: { id: USER_A } });
    });
    await render(<Harness />);
    await flush();

    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/notifications');
    expect(pushTokens.registerPushToken).toHaveBeenCalledWith(USER_A, VALID_FCM, 'android');

    // User revokes OS permission outside Settings and returns to foreground -> revoked globally.
    await act(async () => {
      for (const listener of [...appStateListeners]) listener('active');
    });
    await flush();
    expect(pushTokens.revokePushToken).toHaveBeenCalledTimes(1);
    expect(pushTokens.revokePushToken).toHaveBeenCalledWith(USER_A);

    // Subsequent foreground return in the same session does not spam revoke RPC.
    await act(async () => {
      for (const listener of [...appStateListeners]) listener('active');
    });
    await flush();
    expect(pushTokens.revokePushToken).toHaveBeenCalledTimes(1);
  });

  it('cancels background token registration if session switches while acquiring token', async () => {
    let resolveToken!: (value: pushRuntime.FcmTokenAcquireResult) => void;
    jest
      .spyOn(pushRuntime, 'getPushPermissionState')
      .mockResolvedValue({ status: 'granted', canAskAgain: true });
    jest.spyOn(pushRuntime, 'acquireNativeFcmToken').mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveToken = resolve;
        }),
    );

    await act(async () => {
      fake.emit('SIGNED_IN', { user: { id: USER_A } });
    });
    await render(<Harness />);
    await flush();

    await act(async () => {
      fake.emit('SIGNED_IN', { user: { id: USER_B } });
    });
    await flush();

    await act(async () => {
      resolveToken({ status: 'ready', token: VALID_FCM });
    });
    await flush();

    expect(pushTokens.registerPushToken).not.toHaveBeenCalledWith(USER_A, VALID_FCM, 'android');
  });

  it('holds a cold-start tap during !ready hydration and flushes only if hydrated as signed in (not signed out)', async () => {
    // Case A: !ready -> ready + signedIn -> navigates once.
    let mockReady = false;
    let mockSignedIn = false;
    jest.spyOn(session, 'useSessionReady').mockImplementation(() => mockReady);
    jest.spyOn(session, 'useSignedIn').mockImplementation(() => mockSignedIn);
    jest.spyOn(session, 'useNeedsOnboarding').mockReturnValue(false);
    jest.spyOn(pushRuntime, 'getInitialNotificationTap').mockReturnValueOnce({
      identifier: 'cold-unready-1',
      data: { v: '1', kind: 'like', target: 'post', postId: POST_ID },
    });

    const viewA = await render(<Harness />);
    await flush();
    expect(router.push).not.toHaveBeenCalled();

    mockReady = true;
    mockSignedIn = true;
    await viewA.rerender(<Harness />);
    await flush();
    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith(`/post/${POST_ID}`);
    await viewA.unmount();

    // Case B: !ready -> ready + signedOut -> discarded forever (even after later sign-in).
    jest.mocked(router.push).mockReset();
    mockReady = false;
    mockSignedIn = false;
    jest.spyOn(pushRuntime, 'getInitialNotificationTap').mockReturnValueOnce({
      identifier: 'cold-unready-2',
      data: { v: '1', kind: 'follow', target: 'user', username: 'raka.run' },
    });

    const viewB = await render(<Harness />);
    await flush();
    expect(router.push).not.toHaveBeenCalled();

    mockReady = true;
    mockSignedIn = false;
    await viewB.rerender(<Harness />);
    await flush();
    expect(router.push).not.toHaveBeenCalled();

    mockSignedIn = true;
    await viewB.rerender(<Harness />);
    await flush();
    expect(router.push).not.toHaveBeenCalled();
    await viewB.unmount();

    // Case C: !ready -> ready + signedIn + onboarding -> discarded forever (even after finishOnboarding).
    jest.mocked(router.push).mockReset();
    let mockOnboarding = true;
    mockReady = false;
    mockSignedIn = false;
    jest.spyOn(session, 'useNeedsOnboarding').mockImplementation(() => mockOnboarding);
    jest.spyOn(pushRuntime, 'getInitialNotificationTap').mockReturnValueOnce({
      identifier: 'cold-unready-3',
      data: { v: '1', kind: 'story_reply', target: 'notifications' },
    });

    const viewC = await render(<Harness />);
    await flush();
    expect(router.push).not.toHaveBeenCalled();

    mockReady = true;
    mockSignedIn = true;
    mockOnboarding = true;
    await viewC.rerender(<Harness />);
    await flush();
    expect(router.push).not.toHaveBeenCalled();

    mockOnboarding = false;
    await viewC.rerender(<Harness />);
    await flush();
    expect(router.push).not.toHaveBeenCalled();
    await viewC.unmount();
  });
});
