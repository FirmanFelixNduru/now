// Session-scoped state management for Notification Settings. Contract: docs/contracts/F6-2.md, section 3.3.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { currentSessionVersion, currentUserId } from '../auth/session';
import {
  getNotificationSettings,
  NOTIFICATION_CATEGORIES,
  setNotificationSetting,
  type NotificationCategory,
  type NotificationSettings,
} from './settings';

export type CategoryStatus =
  | { kind: 'idle' }
  | { kind: 'saving'; target: boolean }
  | { kind: 'error'; target: boolean; message: string }
  | { kind: 'uncertain'; target: boolean; message: string };

type CategoryStatusMap = Record<NotificationCategory, CategoryStatus>;
type CategoryFlags = Record<NotificationCategory, boolean>;
type CategorySeqs = Record<NotificationCategory, number>;

const IDLE: CategoryStatus = { kind: 'idle' };

const createIdleStatuses = (): CategoryStatusMap => ({
  like: IDLE,
  follow: IDLE,
  reply: IDLE,
});

const createFlags = (): CategoryFlags => ({
  like: false,
  follow: false,
  reply: false,
});

const createSeqs = (): CategorySeqs => ({
  like: 0,
  follow: 0,
  reply: 0,
});

export function useNotificationSettings() {
  const boundUserId = useRef(currentUserId()).current;
  const boundSession = useRef(currentSessionVersion()).current;

  const [confirmed, setConfirmed] = useState<NotificationSettings | null>(null);
  const [displayed, setDisplayed] = useState<NotificationSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [statusByCategory, setStatusByCategory] = useState<CategoryStatusMap>(createIdleStatuses);

  const mountedRef = useRef(true);
  const confirmedRef = useRef<NotificationSettings | null>(null);
  const displayedRef = useRef<NotificationSettings | null>(null);
  const pendingRef = useRef<CategoryFlags>(createFlags());
  const readSeqRef = useRef(0);
  const appliedReadSeqRef = useRef(0);
  const writeSeqRef = useRef<CategorySeqs>(createSeqs());

  const isAlive = useCallback(
    () =>
      mountedRef.current &&
      boundUserId !== null &&
      currentSessionVersion() === boundSession &&
      currentUserId() === boundUserId,
    [boundSession, boundUserId],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(
    (showSpinner: boolean) => {
      if (!isAlive() || !boundUserId) {
        setLoading(false);
        return;
      }
      if (showSpinner) {
        setLoading(true);
        setLoadError(false);
      }

      const seq = ++readSeqRef.current;
      const writeSnapshot: CategorySeqs = { ...writeSeqRef.current };

      void getNotificationSettings(boundUserId)
        .then((result) => {
          if (!isAlive()) return;
          if (seq < appliedReadSeqRef.current) return;

          if (result.error || !result.settings) {
            setLoading(false);
            if (!confirmedRef.current) {
              setLoadError(result.error !== 'unauthenticated');
            }
            return;
          }

          appliedReadSeqRef.current = seq;
          const server = result.settings;

          const prevConfirmed = confirmedRef.current;
          const prevDisplayed = displayedRef.current;

          const nextConfirmed: NotificationSettings = prevConfirmed
            ? { ...prevConfirmed }
            : { ...server };
          const nextDisplayed: NotificationSettings = prevDisplayed
            ? { ...prevDisplayed }
            : { ...server };

          // Never overwrite a category that is pending or has a newer write than this read.
          for (const category of NOTIFICATION_CATEGORIES) {
            if (pendingRef.current[category] || writeSeqRef.current[category] !== writeSnapshot[category]) {
              continue;
            }
            nextConfirmed[category] = server[category];
            nextDisplayed[category] = server[category];
          }

          confirmedRef.current = nextConfirmed;
          displayedRef.current = nextDisplayed;
          setConfirmed(nextConfirmed);
          setDisplayed(nextDisplayed);
          setLoading(false);
          setLoadError(false);

          setStatusByCategory((current) => {
            let changed = false;
            const next = { ...current };
            for (const category of NOTIFICATION_CATEGORIES) {
              if (pendingRef.current[category] || writeSeqRef.current[category] !== writeSnapshot[category]) {
                continue;
              }
              const entry = current[category];
              if (
                (entry.kind === 'error' || entry.kind === 'uncertain') &&
                server[category] === entry.target
              ) {
                next[category] = IDLE;
                changed = true;
              }
            }
            return changed ? next : current;
          });
        })
        .catch(() => {
          if (!isAlive()) return;
          setLoading(false);
          if (!confirmedRef.current) setLoadError(true);
        });
    },
    [boundUserId, isAlive],
  );

  // Sync on focus and whenever the app returns to foreground while focused.
  useFocusEffect(
    useCallback(() => {
      load(!confirmedRef.current);
      const subscription = AppState.addEventListener('change', (state) => {
        if (state === 'active') load(!confirmedRef.current);
      });
      return () => {
        subscription.remove();
      };
    }, [load]),
  );

  const reload = useCallback(() => {
    load(true);
  }, [load]);

  const commit = useCallback(
    (category: NotificationCategory, target: boolean) => {
      if (!isAlive() || !boundUserId) return;
      if (!confirmedRef.current || !displayedRef.current) return;
      if (pendingRef.current[category]) return;

      pendingRef.current[category] = true;
      writeSeqRef.current[category] += 1;

      const optimistic: NotificationSettings = { ...displayedRef.current, [category]: target };
      displayedRef.current = optimistic;
      setDisplayed(optimistic);
      setStatusByCategory((current) => ({
        ...current,
        [category]: { kind: 'saving', target },
      }));

      void (async () => {
        try {
          const result = await setNotificationSetting(boundUserId, category, target);
          if (!isAlive()) return;

          if (result.setting && !result.error) {
            writeSeqRef.current[category] += 1;
            pendingRef.current[category] = false;
            const value = result.setting.enabled;
            const nextConfirmed = { ...(confirmedRef.current ?? optimistic), [category]: value };
            const nextDisplayed = { ...(displayedRef.current ?? optimistic), [category]: value };
            confirmedRef.current = nextConfirmed;
            displayedRef.current = nextDisplayed;
            setConfirmed(nextConfirmed);
            setDisplayed(nextDisplayed);
            setStatusByCategory((current) => ({ ...current, [category]: IDLE }));
            return;
          }

          if (result.error === 'unauthenticated') {
            pendingRef.current[category] = false;
            const fallback = confirmedRef.current?.[category] ?? true;
            const nextDisplayed = { ...(displayedRef.current ?? optimistic), [category]: fallback };
            displayedRef.current = nextDisplayed;
            setDisplayed(nextDisplayed);
            setStatusByCategory((current) => ({ ...current, [category]: IDLE }));
            return;
          }

          if (result.error === 'timeout') {
            const reread = await getNotificationSettings(boundUserId).catch(() => ({
              settings: null,
              error: 'network' as const,
            }));
            if (!isAlive()) return;

            writeSeqRef.current[category] += 1;
            pendingRef.current[category] = false;

            if (reread.error === 'unauthenticated') {
              const fallback = confirmedRef.current?.[category] ?? true;
              const nextDisplayed = { ...(displayedRef.current ?? optimistic), [category]: fallback };
              displayedRef.current = nextDisplayed;
              setDisplayed(nextDisplayed);
              setStatusByCategory((current) => ({ ...current, [category]: IDLE }));
              return;
            }

            if (reread.settings && !reread.error) {
              const serverValue = reread.settings[category];
              const nextConfirmed = {
                ...(confirmedRef.current ?? optimistic),
                [category]: serverValue,
              };
              const nextDisplayed = {
                ...(displayedRef.current ?? optimistic),
                [category]: serverValue,
              };
              confirmedRef.current = nextConfirmed;
              displayedRef.current = nextDisplayed;
              setConfirmed(nextConfirmed);
              setDisplayed(nextDisplayed);

              if (serverValue === target) {
                setStatusByCategory((current) => ({ ...current, [category]: IDLE }));
              } else {
                setStatusByCategory((current) => ({
                  ...current,
                  [category]: {
                    kind: 'uncertain',
                    target,
                    message: 'Status belum bisa dipastikan. Coba lagi.',
                  },
                }));
              }
              return;
            }

            const fallback = confirmedRef.current?.[category] ?? true;
            const nextDisplayed = { ...(displayedRef.current ?? optimistic), [category]: fallback };
            displayedRef.current = nextDisplayed;
            setDisplayed(nextDisplayed);
            setStatusByCategory((current) => ({
              ...current,
              [category]: {
                kind: 'uncertain',
                target,
                message: 'Status belum bisa dipastikan. Coba lagi.',
              },
            }));
            return;
          }

          // Definite failure ('invalid' | 'forbidden' | 'network'): rollback and offer retry.
          writeSeqRef.current[category] += 1;
          pendingRef.current[category] = false;
          const fallback = confirmedRef.current?.[category] ?? true;
          const nextDisplayed = { ...(displayedRef.current ?? optimistic), [category]: fallback };
          displayedRef.current = nextDisplayed;
          setDisplayed(nextDisplayed);
          setStatusByCategory((current) => ({
            ...current,
            [category]: {
              kind: 'error',
              target,
              message: 'Pengaturan belum tersimpan.',
            },
          }));
        } catch {
          if (!isAlive()) return;
          writeSeqRef.current[category] += 1;
          pendingRef.current[category] = false;
          const fallback = confirmedRef.current?.[category] ?? true;
          const nextDisplayed = { ...(displayedRef.current ?? optimistic), [category]: fallback };
          displayedRef.current = nextDisplayed;
          setDisplayed(nextDisplayed);
          setStatusByCategory((current) => ({
            ...current,
            [category]: {
              kind: 'error',
              target,
              message: 'Pengaturan belum tersimpan.',
            },
          }));
        }
      })();
    },
    [boundUserId, isAlive],
  );

  const toggle = useCallback(
    (category: NotificationCategory) => {
      if (!displayedRef.current) return;
      commit(category, !displayedRef.current[category]);
    },
    [commit],
  );

  const retry = useCallback(
    (category: NotificationCategory) => {
      const entry = statusByCategory[category];
      if (entry.kind === 'error' || entry.kind === 'uncertain') {
        commit(category, entry.target);
      }
    },
    [commit, statusByCategory],
  );

  return {
    confirmed,
    settings: displayed,
    loading,
    loadError,
    statusByCategory,
    reload,
    toggle,
    retry,
  };
}
