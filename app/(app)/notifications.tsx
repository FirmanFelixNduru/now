// Notifikasi. Contracts: docs/contracts/F2-2.md and docs/contracts/F6-1.md.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useIsFocused } from 'expo-router';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../src/components/ui/Button';
import { useSessionVersion } from '../../src/features/auth/session';
import {
  isCurrentNotificationFeed,
  markAllRead,
  refreshNotifications,
  revalidateNotificationFeed,
  useNotifications,
  type AppNotification,
} from '../../src/features/notifications/data';
import { groupNotifications } from '../../src/features/notifications/format';
import { NotificationRow } from '../../src/features/notifications/NotificationRow';
import { colors, pressedOpacity, space, typography } from '../../src/theme';

// A direct deep link has no history to go back to.
const back = () => (router.canGoBack() ? router.back() : router.replace('/'));
const REVALIDATION_INTERVAL_MS = 60_000;

export default function NotificationsScreen() {
  const session = useSessionVersion();
  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kembali"
          onPress={back}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <Ionicons
            name="chevron-back"
            size={24}
            color={colors.text}
            accessible={false}
            importantForAccessibility="no"
          />
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>
          Notifikasi
        </Text>
      </View>
      <Notifications key={session} />
    </SafeAreaView>
  );
}

function Notifications() {
  const result = useNotifications();
  const focused = useIsFocused();
  const focusedRef = useRef(false);
  const [visitedUnread, setVisitedUnread] = useState<ReadonlySet<string>>(() => new Set());
  const [acknowledged, setAcknowledged] = useState(0);
  const marking = useRef(false);
  const attempted = useRef(new WeakSet<NonNullable<typeof result>>());
  const scrollOffsetRef = useRef(0);

  useLayoutEffect(() => {
    focusedRef.current = focused;
    if (focused) refreshNotifications();
    return () => {
      focusedRef.current = false;
    };
  }, [focused]);

  useEffect(() => {
    if (!focused) return;
    let timer: ReturnType<typeof setInterval> | undefined;
    const updateTimer = (state: typeof AppState.currentState) => {
      clearInterval(timer);
      if (state === 'active') {
        timer = setInterval(() => {
          if (focusedRef.current && AppState.currentState === 'active') {
            revalidateNotificationFeed();
          }
        }, REVALIDATION_INTERVAL_MS);
      }
    };
    const subscription = AppState.addEventListener('change', updateTimer);
    updateTimer(AppState.currentState);
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [focused]);

  // Keep display IDs highlighted this visit, but send only concrete events from the committed feed.
  useEffect(() => {
    const isActive = () => {
      return focusedRef.current && AppState.currentState === 'active';
    };
    if (!result || result.error || !focused) return;
    let cancelled = false;
    void Promise.resolve().then(async () => {
      if (cancelled || !isActive() || !isCurrentNotificationFeed(result)) return;
      const unread = result.notifications.filter((item) => !item.read);
      setVisitedUnread((current) => {
        if (unread.every((item) => current.has(item.id))) return current;
        return new Set([...current, ...unread.map((item) => item.id)]);
      });
      if (marking.current || attempted.current.has(result)) return;
      const snapshot = [...new Set(unread.flatMap((item) => item.unreadEventIds))];
      if (!snapshot.length) return;
      attempted.current.add(result);
      marking.current = true;
      try {
        await markAllRead(snapshot, isActive);
      } finally {
        marking.current = false;
        if (focusedRef.current) setAcknowledged((version) => version + 1);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [acknowledged, focused, result]);

  if (!result) {
    return (
      <ActivityIndicator
        accessible
        accessibilityLabel="Memuat notifikasi"
        color={colors.text}
        style={styles.state}
      />
    );
  }

  if (result.error) {
    return (
      <View style={[styles.state, styles.error]}>
        <View style={styles.errorRow}>
          <Ionicons
            name="alert-circle"
            size={typography.body.fontSize}
            color={colors.text}
            accessible={false}
            importantForAccessibility="no"
          />
          <Text accessibilityLiveRegion="polite" style={styles.errorText}>
            Notifikasi belum bisa dimuat.
          </Text>
        </View>
        <Button
          label="Coba lagi"
          variant="secondary"
          onPress={refreshNotifications}
        />
      </View>
    );
  }

  if (result.notifications.length === 0) {
    return <Text style={[styles.state, styles.empty]}>Belum ada notifikasi.</Text>;
  }

  const unreadIds = new Set(visitedUnread);
  for (const item of result.notifications) if (!item.read) unreadIds.add(item.id);

  return (
    <NotificationList items={result.notifications} unreadIds={unreadIds} scrollOffsetRef={scrollOffsetRef} />
  );
}

function NotificationList({
  items,
  unreadIds,
  scrollOffsetRef,
}: {
  items: AppNotification[];
  unreadIds: ReadonlySet<string>;
  scrollOffsetRef: { current: number };
}) {
  const list = useRef<SectionList<AppNotification>>(null);
  const restored = useRef(false);
  return (
    <SectionList
      ref={list}
      sections={groupNotifications(items, unreadIds, new Date())}
      stickySectionHeadersEnabled={false}
      scrollEventThrottle={16}
      onContentSizeChange={() => {
        if (restored.current) return;
        restored.current = true;
        if (scrollOffsetRef.current > 0) {
          list.current?.getScrollResponder()?.scrollTo({ y: scrollOffsetRef.current, animated: false });
        }
      }}
      onScroll={({ nativeEvent }) => {
        if (restored.current) scrollOffsetRef.current = nativeEvent.contentOffset.y;
      }}
      renderSectionHeader={({ section }) => (
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          {section.title}
        </Text>
      )}
      renderItem={({ item }) => (
        <NotificationRow item={item} unread={unreadIds.has(item.id)} />
      )}
    />
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: space.sm,
    paddingRight: space.xl,
  },
  back: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: pressedOpacity },
  title: { ...typography.title, fontWeight: '800', color: colors.text, flexShrink: 1 },
  sectionTitle: {
    ...typography.sectionTitle,
    color: colors.text,
    paddingHorizontal: space.xl,
    paddingTop: space.xl,
    paddingBottom: space.sm,
  },
  state: { padding: space.xl },
  error: { gap: space.md },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  errorText: { ...typography.body, color: colors.text, flex: 1 },
  empty: { ...typography.body, color: colors.textMuted },
});
