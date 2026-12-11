// Notifikasi. Contract: docs/contracts/F2-2.md, section 4.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, SectionList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../src/components/ui/Button';
import {
  fetchNotifications,
  markAllRead,
  type AppNotification,
} from '../../src/features/notifications/data';
import { groupNotifications } from '../../src/features/notifications/format';
import { NotificationRow } from '../../src/features/notifications/NotificationRow';
import { colors, pressedOpacity, space, typography } from '../../src/theme';

// A direct deep link has no history to go back to.
const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

export default function NotificationsScreen() {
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
      <Notifications />
    </SafeAreaView>
  );
}

type Loaded = Awaited<ReturnType<typeof fetchNotifications>> & {
  // Frozen for this visit, so rows stay under "Belum dibaca" after they are marked read.
  unreadIds: ReadonlySet<string>;
};

function Notifications() {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Loaded | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchNotifications().then((next) => {
      if (cancelled) return;
      const unread = next.notifications.filter((item) => !item.read);
      setResult({ ...next, unreadIds: new Set(unread.map((item) => item.id)) });
      // A failure only leaves the badge on Beranda, so the result is ignored.
      if (!next.error) void markAllRead();
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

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
          onPress={() => {
            setResult(null);
            setAttempt((n) => n + 1);
          }}
        />
      </View>
    );
  }

  if (result.notifications.length === 0) {
    return <Text style={[styles.state, styles.empty]}>Belum ada notifikasi.</Text>;
  }

  const setFollowingActor = (id: string, followingActor: boolean) =>
    setResult(
      (current) =>
        current && {
          ...current,
          notifications: current.notifications.map((item: AppNotification) =>
            item.id === id ? { ...item, followingActor } : item,
          ),
        },
    );

  return (
    <SectionList
      sections={groupNotifications(result.notifications, result.unreadIds, new Date())}
      stickySectionHeadersEnabled={false}
      renderSectionHeader={({ section }) => (
        <Text accessibilityRole="header" style={styles.sectionTitle}>
          {section.title}
        </Text>
      )}
      renderItem={({ item }) => (
        <NotificationRow
          item={item}
          unread={result.unreadIds.has(item.id)}
          onFollowingChange={setFollowingActor}
        />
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
  back: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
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
