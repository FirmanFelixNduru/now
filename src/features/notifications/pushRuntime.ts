// Runtime-safe adapter around expo-notifications. Contract: docs/contracts/F7-1.md, section 4.4.
// Never crashes in Expo Go, non-Android platforms, or when Firebase/google-services.json is absent.
import Constants from 'expo-constants';
import { Linking, Platform } from 'react-native';

import { colors } from '../../theme';
import { registerBeforeSignOut } from '../auth/session';
import { isValidPushToken } from './pushTokens';

export const PUSH_CHANNEL_ID = 'now_activity';
export const PUSH_CHANNEL_NAME = 'Aktivitas now';

export type PushPermissionStatus =
  | 'granted'
  | 'denied'
  | 'undetermined'
  | 'expo_go'
  | 'unsupported';

export type PushPermissionState = {
  status: PushPermissionStatus;
  canAskAgain: boolean;
};

export type FcmTokenAcquireResult =
  | { status: 'ready'; token: string }
  | { status: 'unconfigured' | 'expo_go' | 'unsupported' | 'error'; token: null };

export type NotificationTapEvent = {
  identifier: string;
  data: unknown;
};

type ExpoNotificationsModule = typeof import('expo-notifications');

let handlerConfigured = false;
let channelReady = false;

function isExpoGo(): boolean {
  const execEnv = (Constants as { executionEnvironment?: unknown }).executionEnvironment;
  const ownership = (Constants as { appOwnership?: unknown }).appOwnership;
  return execEnv === 'storeClient' || ownership === 'expo';
}

function loadNotificationsModule(): ExpoNotificationsModule | null {
  try {
    // Lazy require avoids crashing if native module is unavailable in minimal test environments.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-notifications') as ExpoNotificationsModule;
  } catch {
    return null;
  }
}

export function resetPushRuntimeForTests(): void {
  handlerConfigured = false;
  channelReady = false;
}

export function isAndroidPushSupported(): boolean {
  return Platform.OS === 'android' && !isExpoGo();
}

export function configureForegroundNotificationHandler(): void {
  if (handlerConfigured || !isAndroidPushSupported()) return;
  const mod = loadNotificationsModule();
  if (!mod?.setNotificationHandler) return;
  try {
    mod.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: true,
        shouldShowList: true,
        shouldPlaySound: true,
        shouldSetBadge: false,
      }),
    });
    handlerConfigured = true;
  } catch {
    // Keep silent fallback without crashing startup.
  }
}

export async function ensurePushChannel(): Promise<void> {
  if (channelReady || !isAndroidPushSupported()) return;
  const mod = loadNotificationsModule();
  if (!mod?.setNotificationChannelAsync) return;
  try {
    await mod.setNotificationChannelAsync(PUSH_CHANNEL_ID, {
      name: PUSH_CHANNEL_NAME,
      importance: mod.AndroidImportance?.DEFAULT ?? 3,
      vibrationPattern: [0, 200],
      lightColor: colors.primary,
    });
    channelReady = true;
  } catch {
    // Channel setup is best-effort.
  }
}

export async function getPushPermissionState(): Promise<PushPermissionState> {
  if (Platform.OS !== 'android') {
    return { status: 'unsupported', canAskAgain: false };
  }
  if (isExpoGo()) {
    return { status: 'expo_go', canAskAgain: false };
  }
  const mod = loadNotificationsModule();
  if (!mod?.getPermissionsAsync) {
    return { status: 'unsupported', canAskAgain: false };
  }
  try {
    const res = await mod.getPermissionsAsync();
    const raw = res?.status;
    if (raw === 'granted') return { status: 'granted', canAskAgain: true };
    if (raw === 'denied') return { status: 'denied', canAskAgain: res?.canAskAgain !== false };
    return { status: 'undetermined', canAskAgain: res?.canAskAgain !== false };
  } catch {
    return { status: 'unsupported', canAskAgain: false };
  }
}

export async function requestPushPermission(): Promise<PushPermissionState> {
  if (Platform.OS !== 'android') {
    return { status: 'unsupported', canAskAgain: false };
  }
  if (isExpoGo()) {
    return { status: 'expo_go', canAskAgain: false };
  }
  const mod = loadNotificationsModule();
  if (!mod?.requestPermissionsAsync) {
    return { status: 'unsupported', canAskAgain: false };
  }
  try {
    await ensurePushChannel();
    const res = await mod.requestPermissionsAsync();
    const raw = res?.status;
    if (raw === 'granted') return { status: 'granted', canAskAgain: true };
    return { status: 'denied', canAskAgain: res?.canAskAgain === true };
  } catch {
    return { status: 'denied', canAskAgain: false };
  }
}

function isUnconfiguredFirebaseError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'object' && error !== null && 'message' in error
        ? String((error as { message?: unknown }).message ?? '')
        : String(error ?? '');
  return /firebaseapp|google[-_ ]?services|fcm|not initialized|missing_instanceid|default app/i.test(
    message,
  );
}

export async function acquireNativeFcmToken(): Promise<FcmTokenAcquireResult> {
  if (Platform.OS !== 'android') return { status: 'unsupported', token: null };
  if (isExpoGo()) return { status: 'expo_go', token: null };
  const mod = loadNotificationsModule();
  if (!mod?.getDevicePushTokenAsync) return { status: 'unsupported', token: null };

  try {
    const result = await mod.getDevicePushTokenAsync();
    const token = typeof result?.data === 'string' ? result.data.trim() : '';
    if (result?.type === 'android' && isValidPushToken(token)) {
      return { status: 'ready', token };
    }
    return { status: 'unconfigured', token: null };
  } catch (thrown) {
    if (isUnconfiguredFirebaseError(thrown)) {
      return { status: 'unconfigured', token: null };
    }
    return { status: 'error', token: null };
  }
}

export async function openDeviceNotificationSettings(): Promise<boolean> {
  try {
    await Linking.openSettings();
    return true;
  } catch {
    return false;
  }
}

export async function dismissDeliveredNotifications(): Promise<void> {
  if (!isAndroidPushSupported()) return;
  const mod = loadNotificationsModule();
  if (!mod?.dismissAllNotificationsAsync) return;
  try {
    await mod.dismissAllNotificationsAsync();
  } catch {
    // Best-effort OS tray cleanup on logout.
  }
}

registerBeforeSignOut(async () => {
  await dismissDeliveredNotifications();
});

export async function scheduleLocalTestNotification(): Promise<boolean> {
  if (!__DEV__ || !isAndroidPushSupported()) return false;
  const mod = loadNotificationsModule();
  if (!mod?.scheduleNotificationAsync) return false;
  try {
    configureForegroundNotificationHandler();
    await ensurePushChannel();
    await mod.scheduleNotificationAsync({
      content: {
        title: 'now',
        body: 'Contoh pemberitahuan lokal di perangkat ini.',
        data: {
          v: '1',
          kind: 'story_reply',
          target: 'notifications',
        },
      },
      trigger: { channelId: PUSH_CHANNEL_ID },
    });
    return true;
  } catch {
    return false;
  }
}

function extractTapEvent(response: unknown): NotificationTapEvent | null {
  if (!response || typeof response !== 'object') return null;
  const notification = (response as { notification?: unknown }).notification;
  if (!notification || typeof notification !== 'object') return null;
  const request = (notification as { request?: unknown }).request;
  if (!request || typeof request !== 'object') return null;
  const identifier = (request as { identifier?: unknown }).identifier;
  const content = (request as { content?: unknown }).content;
  if (typeof identifier !== 'string' || !identifier) return null;
  const data = content && typeof content === 'object' ? (content as { data?: unknown }).data : null;
  return { identifier, data };
}

export function getInitialNotificationTap(): NotificationTapEvent | null {
  if (!isAndroidPushSupported()) return null;
  const mod = loadNotificationsModule();
  if (!mod?.getLastNotificationResponse) return null;
  try {
    return extractTapEvent(mod.getLastNotificationResponse());
  } catch {
    return null;
  }
}

export function subscribeNotificationTaps(
  listener: (event: NotificationTapEvent) => void,
): () => void {
  if (!isAndroidPushSupported()) return () => {};
  const mod = loadNotificationsModule();
  if (!mod?.addNotificationResponseReceivedListener) return () => {};
  try {
    const subscription = mod.addNotificationResponseReceivedListener((response) => {
      const event = extractTapEvent(response);
      if (event) listener(event);
    });
    return () => {
      subscription.remove();
    };
  } catch {
    return () => {};
  }
}
