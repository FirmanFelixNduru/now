// Notification tap deep-link listener with strict auth/onboarding guards and background token sync/revocation.
// Contract: docs/contracts/F7-1.md, section 4.5.
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import {
  currentSessionVersion,
  currentUserId,
  useNeedsOnboarding,
  useSessionReady,
  useSessionVersion,
  useSignedIn,
} from '../auth/session';
import { resolveNotificationRoute, type SafeNotificationRoute } from './pushDeepLink';
import {
  acquireNativeFcmToken,
  configureForegroundNotificationHandler,
  ensurePushChannel,
  getInitialNotificationTap,
  getPushPermissionState,
  subscribeNotificationTaps,
  type NotificationTapEvent,
} from './pushRuntime';
import { registerPushToken, revokePushToken } from './pushTokens';

export function usePushDeepLink(): void {
  const ready = useSessionReady();
  const signedIn = useSignedIn();
  const onboarding = useNeedsOnboarding();
  const sessionVersion = useSessionVersion();

  const handledIdsRef = useRef<Set<string>>(new Set());
  // Holds only a cold-start tap captured while SecureStore session hydration is still pending.
  const pendingColdStartRouteRef = useRef<SafeNotificationRoute | null>(null);
  const authStateRef = useRef({ ready, signedIn, onboarding });
  const revokedForSessionRef = useRef<number | null>(null);
  const registeredForSessionRef = useRef<{ session: number; token: string } | null>(null);

  useEffect(() => {
    authStateRef.current = { ready, signedIn, onboarding };
  }, [ready, signedIn, onboarding]);

  useEffect(() => {
    configureForegroundNotificationHandler();
    void ensurePushChannel();

    const handleTap = (event: NotificationTapEvent) => {
      if (handledIdsRef.current.has(event.identifier)) return;
      handledIdsRef.current.add(event.identifier);

      const route = resolveNotificationRoute(event.data);
      if (!route) return;

      const current = authStateRef.current;
      if (!current.ready) {
        pendingColdStartRouteRef.current = route;
        return;
      }
      if (current.signedIn && !current.onboarding) {
        router.push(route);
      }
    };

    const initial = getInitialNotificationTap();
    if (initial) handleTap(initial);

    return subscribeNotificationTaps(handleTap);
  }, []);

  // Flush or discard the cold-start route on the first render after session hydration completes.
  useEffect(() => {
    if (!ready) return;
    const pending = pendingColdStartRouteRef.current;
    if (!pending) return;
    pendingColdStartRouteRef.current = null;
    if (signedIn && !onboarding) {
      router.push(pending);
    }
  }, [ready, signedIn, onboarding]);

  // Non-prompting background sync & OS-revocation propagation on launch, session change, and foreground return.
  useEffect(() => {
    if (!ready || !signedIn || onboarding) return;
    const session = currentSessionVersion();
    const uid = currentUserId();
    if (!uid) return;
    let cancelled = false;

    const reconcile = async () => {
      const perm = await getPushPermissionState();
      if (cancelled || currentSessionVersion() !== session || currentUserId() !== uid) return;

      if (perm.status === 'denied') {
        registeredForSessionRef.current = null;
        if (revokedForSessionRef.current !== session) {
          const res = await revokePushToken(uid);
          if (!cancelled && currentSessionVersion() === session && !res.error) {
            revokedForSessionRef.current = session;
          }
        }
        return;
      }

      if (perm.status !== 'granted') return;
      revokedForSessionRef.current = null;

      const acquired = await acquireNativeFcmToken();
      if (cancelled || acquired.status !== 'ready') return;
      if (currentSessionVersion() !== session || currentUserId() !== uid) return;
      if (
        registeredForSessionRef.current?.session === session &&
        registeredForSessionRef.current.token === acquired.token
      ) {
        return;
      }

      const saved = await registerPushToken(uid, acquired.token, 'android');
      if (!cancelled && saved.registered && currentSessionVersion() === session) {
        registeredForSessionRef.current = { session, token: acquired.token };
      }
    };

    void reconcile();
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') void reconcile();
    });

    return () => {
      cancelled = true;
      subscription.remove();
    };
  }, [ready, signedIn, onboarding, sessionVersion]);
}
