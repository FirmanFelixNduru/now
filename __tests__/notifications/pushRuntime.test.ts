// F7-1: Runtime-safe expo-notifications adapter tests. Contract: docs/contracts/F7-1.md §4.4 & §6.
import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Linking, Platform } from 'react-native';

import {
  acquireNativeFcmToken,
  dismissDeliveredNotifications,
  getInitialNotificationTap,
  getPushPermissionState,
  openDeviceNotificationSettings,
  PUSH_CHANNEL_ID,
  requestPushPermission,
  resetPushRuntimeForTests,
  scheduleLocalTestNotification,
  subscribeNotificationTaps,
} from '../../src/features/notifications/pushRuntime';

jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 },
  setNotificationHandler: jest.fn(),
  setNotificationChannelAsync: jest.fn().mockResolvedValue(null),
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getDevicePushTokenAsync: jest.fn(),
  scheduleNotificationAsync: jest.fn().mockResolvedValue('local-id-1'),
  dismissAllNotificationsAsync: jest.fn().mockResolvedValue(undefined),
  getLastNotificationResponse: jest.fn(),
  addNotificationResponseReceivedListener: jest.fn(),
}));

const VALID_FCM = 'fcm_android_live_token_1234567890abcdef_ABCDEF:9876543210';

describe('pushRuntime adapter (F7-1)', () => {
  const originalPlatform = Platform.OS;
  const originalExecEnv = (Constants as { executionEnvironment?: unknown }).executionEnvironment;
  const originalOwnership = (Constants as { appOwnership?: unknown }).appOwnership;

  const setPlatform = (os: 'android' | 'ios') => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: os });
  };

  const setExpoGo = (flag: boolean) => {
    Object.defineProperty(Constants, 'executionEnvironment', {
      configurable: true,
      value: flag ? 'storeClient' : 'bare',
    });
    Object.defineProperty(Constants, 'appOwnership', {
      configurable: true,
      value: flag ? 'expo' : null,
    });
  };

  beforeEach(() => {
    jest.clearAllMocks();
    resetPushRuntimeForTests();
    setPlatform('android');
    setExpoGo(false);
  });

  afterAll(() => {
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalPlatform });
    Object.defineProperty(Constants, 'executionEnvironment', {
      configurable: true,
      value: originalExecEnv,
    });
    Object.defineProperty(Constants, 'appOwnership', {
      configurable: true,
      value: originalOwnership,
    });
  });

  it('returns unsupported on non-Android and expo_go inside Expo Go without calling native APIs', async () => {
    setPlatform('ios');
    expect(await getPushPermissionState()).toEqual({ status: 'unsupported', canAskAgain: false });
    expect(await acquireNativeFcmToken()).toEqual({ status: 'unsupported', token: null });
    expect(Notifications.getPermissionsAsync).not.toHaveBeenCalled();

    setPlatform('android');
    setExpoGo(true);
    expect(await getPushPermissionState()).toEqual({ status: 'expo_go', canAskAgain: false });
    expect(await requestPushPermission()).toEqual({ status: 'expo_go', canAskAgain: false });
    expect(await acquireNativeFcmToken()).toEqual({ status: 'expo_go', token: null });
    expect(Notifications.getDevicePushTokenAsync).not.toHaveBeenCalled();
  });

  it('reads and explicitly requests Android 13+ permission and creates notification channel', async () => {
    jest
      .mocked(Notifications.getPermissionsAsync)
      .mockResolvedValueOnce({ status: 'undetermined', canAskAgain: true } as never);
    expect(await getPushPermissionState()).toEqual({ status: 'undetermined', canAskAgain: true });

    jest
      .mocked(Notifications.requestPermissionsAsync)
      .mockResolvedValueOnce({ status: 'granted', canAskAgain: true } as never);
    expect(await requestPushPermission()).toEqual({ status: 'granted', canAskAgain: true });
    expect(Notifications.setNotificationChannelAsync).toHaveBeenCalledWith(
      PUSH_CHANNEL_ID,
      expect.objectContaining({ name: 'Aktivitas now' }),
    );
  });

  it('handles missing Firebase/google-services.json cleanly as unconfigured without crashing', async () => {
    jest
      .mocked(Notifications.getDevicePushTokenAsync)
      .mockRejectedValueOnce(new Error('Default FirebaseApp is not initialized in this process'));
    expect(await acquireNativeFcmToken()).toEqual({ status: 'unconfigured', token: null });

    jest
      .mocked(Notifications.getDevicePushTokenAsync)
      .mockResolvedValueOnce({ type: 'android', data: VALID_FCM } as never);
    expect(await acquireNativeFcmToken()).toEqual({ status: 'ready', token: VALID_FCM });
  });

  it('schedules a local test notification on now_activity channel in __DEV__, dismisses delivered notifications, and opens settings safely', async () => {
    expect(await scheduleLocalTestNotification()).toBe(true);
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.objectContaining({
          title: 'now',
          data: { v: '1', kind: 'story_reply', target: 'notifications' },
        }),
        trigger: { channelId: PUSH_CHANNEL_ID },
      }),
    );

    await dismissDeliveredNotifications();
    expect(Notifications.dismissAllNotificationsAsync).toHaveBeenCalledTimes(1);

    const openSpy = jest.spyOn(Linking, 'openSettings').mockResolvedValueOnce(undefined);
    expect(await openDeviceNotificationSettings()).toBe(true);
    expect(openSpy).toHaveBeenCalled();
  });

  it('extracts initial and live notification taps safely', () => {
    jest.mocked(Notifications.getLastNotificationResponse).mockReturnValueOnce({
      notification: {
        request: {
          identifier: 'notif-1',
          content: { data: { v: '1', target: 'notifications' } },
        },
      },
    } as never);
    expect(getInitialNotificationTap()).toEqual({
      identifier: 'notif-1',
      data: { v: '1', target: 'notifications' },
    });

    const remove = jest.fn();
    let registeredCb: ((res: unknown) => void) | undefined;
    jest.mocked(Notifications.addNotificationResponseReceivedListener).mockImplementation((cb) => {
      registeredCb = cb as (res: unknown) => void;
      return { remove } as never;
    });

    const received: unknown[] = [];
    const unsub = subscribeNotificationTaps((ev) => received.push(ev));
    registeredCb?.({
      notification: {
        request: {
          identifier: 'notif-2',
          content: { data: { v: '1', target: 'user', username: 'raka' } },
        },
      },
    });
    expect(received).toEqual([
      { identifier: 'notif-2', data: { v: '1', target: 'user', username: 'raka' } },
    ]);
    unsub();
    expect(remove).toHaveBeenCalled();
  });
});
