// Session-bound push notification status, Android 13+ permission, and token sync hook.
// Contract: docs/contracts/F7-1.md, sections 4.5 & 5.1.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import {
  currentSessionVersion,
  currentUserId,
} from '../auth/session';
import {
  acquireNativeFcmToken,
  configureForegroundNotificationHandler,
  ensurePushChannel,
  getPushPermissionState,
  openDeviceNotificationSettings,
  requestPushPermission,
  scheduleLocalTestNotification,
} from './pushRuntime';
import { registerPushToken, revokePushToken } from './pushTokens';

export type PushDeliveryState =
  | 'loading'
  | 'undetermined'
  | 'denied'
  | 'granted_unconfigured'
  | 'granted_registered'
  | 'granted_sync_failed'
  | 'expo_go'
  | 'unsupported';

export type PushStatusView = {
  state: PushDeliveryState;
  canAskAgain: boolean;
  busy: boolean;
  testMessage: string | null;
  requestPermission: () => void;
  openSettings: () => void;
  retrySync: () => void;
  sendLocalTest: () => void;
};

export function usePushNotifications(): PushStatusView {
  const [state, setState] = useState<PushDeliveryState>('loading');
  const [canAskAgain, setCanAskAgain] = useState(true);
  const [busy, setBusy] = useState(false);
  const [testMessage, setTestMessage] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const revisionRef = useRef(0);
  const revokedForSessionRef = useRef<number | null>(null);
  const registeredForSessionRef = useRef<{ session: number; token: string } | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isCurrent = useCallback((session: number, uid: string | null, revision: number) => {
    return (
      mountedRef.current &&
      revisionRef.current === revision &&
      currentSessionVersion() === session &&
      currentUserId() === uid
    );
  }, []);

  const syncGrantedToken = useCallback(
    async (session: number, uid: string, revision: number) => {
      configureForegroundNotificationHandler();
      await ensurePushChannel();
      const acquired = await acquireNativeFcmToken();
      if (!isCurrent(session, uid, revision)) return;

      if (acquired.status === 'unconfigured') {
        setState('granted_unconfigured');
        return;
      }
      if (acquired.status === 'expo_go') {
        setState('expo_go');
        return;
      }
      if (acquired.status === 'unsupported') {
        setState('unsupported');
        return;
      }
      if (acquired.status !== 'ready') {
        setState('granted_sync_failed');
        return;
      }

      if (
        registeredForSessionRef.current?.session === session &&
        registeredForSessionRef.current.token === acquired.token
      ) {
        setState('granted_registered');
        return;
      }

      const saved = await registerPushToken(uid, acquired.token, 'android');
      if (!isCurrent(session, uid, revision)) return;
      if (saved.registered) {
        registeredForSessionRef.current = { session, token: acquired.token };
        setState('granted_registered');
      } else {
        setState('granted_sync_failed');
      }
    },
    [isCurrent],
  );

  const refresh = useCallback(async () => {
    const session = currentSessionVersion();
    const uid = currentUserId();
    const revision = ++revisionRef.current;
    if (!uid) {
      if (mountedRef.current) setState('loading');
      return;
    }

    const perm = await getPushPermissionState();
    if (!isCurrent(session, uid, revision)) return;
    setCanAskAgain(perm.canAskAgain);

    if (perm.status === 'expo_go') {
      setState('expo_go');
      return;
    }
    if (perm.status === 'unsupported') {
      setState('unsupported');
      return;
    }
    if (perm.status === 'undetermined') {
      setState('undetermined');
      return;
    }
    if (perm.status === 'denied') {
      setState('denied');
      // Always propagate OS permission revocation even after cold-start or remounting Settings.
      registeredForSessionRef.current = null;
      if (revokedForSessionRef.current !== session) {
        const res = await revokePushToken(uid);
        if (isCurrent(session, uid, revision) && !res.error) {
          revokedForSessionRef.current = session;
        }
      }
      return;
    }

    revokedForSessionRef.current = null;
    await syncGrantedToken(session, uid, revision);
  }, [isCurrent, syncGrantedToken]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void refresh();
    });
    return () => {
      subscription.remove();
    };
  }, [refresh]);

  const requestPermission = useCallback(() => {
    if (busyRef.current) return;
    const session = currentSessionVersion();
    const uid = currentUserId();
    if (!uid) return;
    const revision = ++revisionRef.current;
    busyRef.current = true;
    setBusy(true);
    setTestMessage(null);

    void requestPushPermission()
      .then(async (perm) => {
        if (!isCurrent(session, uid, revision)) return;
        setCanAskAgain(perm.canAskAgain);
        if (perm.status === 'granted') {
          revokedForSessionRef.current = null;
          await syncGrantedToken(session, uid, revision);
        } else if (perm.status === 'expo_go') {
          setState('expo_go');
        } else if (perm.status === 'unsupported') {
          setState('unsupported');
        } else {
          setState('denied');
        }
      })
      .finally(() => {
        busyRef.current = false;
        if (mountedRef.current && currentSessionVersion() === session) {
          setBusy(false);
        }
      });
  }, [isCurrent, syncGrantedToken]);

  const openSettings = useCallback(() => {
    void openDeviceNotificationSettings();
  }, []);

  const retrySync = useCallback(() => {
    if (busyRef.current) return;
    const session = currentSessionVersion();
    const uid = currentUserId();
    if (!uid) return;
    const revision = ++revisionRef.current;
    busyRef.current = true;
    setBusy(true);
    void syncGrantedToken(session, uid, revision).finally(() => {
      busyRef.current = false;
      if (mountedRef.current && currentSessionVersion() === session) {
        setBusy(false);
      }
    });
  }, [syncGrantedToken]);

  const sendLocalTest = useCallback(() => {
    if (!__DEV__ || busyRef.current) return;
    const session = currentSessionVersion();
    busyRef.current = true;
    setBusy(true);
    setTestMessage(null);
    void scheduleLocalTestNotification()
      .then((ok) => {
        if (!mountedRef.current || currentSessionVersion() !== session) return;
        setTestMessage(
          ok
            ? 'Contoh notifikasi lokal dikirim. Ketuk di panel notifikasi untuk menguji tujuan.'
            : 'Contoh notifikasi lokal belum bisa dikirim.',
        );
      })
      .finally(() => {
        busyRef.current = false;
        if (mountedRef.current && currentSessionVersion() === session) {
          setBusy(false);
        }
      });
  }, []);

  return {
    state,
    canAskAgain,
    busy,
    testMessage,
    requestPermission,
    openSettings,
    retrySync,
    sendLocalTest,
  };
}
