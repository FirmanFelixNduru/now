// Akun yang diblokir. Contract: docs/contracts/F3-4.md, section 6.3.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar } from '../../src/components/ui/Avatar';
import { Button } from '../../src/components/ui/Button';
import { currentSessionVersion, useSessionVersion } from '../../src/features/auth/session';
import { fetchReceivedReportable } from '../../src/features/messages/data';
import { fetchBlockedUsers, unblockUser } from '../../src/features/safety/data';
import { confirmUnblock } from '../../src/features/safety/menu';
import { colors, pressedOpacity, space, typography } from '../../src/theme';

// A direct deep link has no history to go back to.
const back = () => (router.canGoBack() ? router.back() : router.replace('/settings'));

export default function BlockedScreen() {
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
          Akun yang diblokir
        </Text>
      </View>
      <BlockedList key={session} session={session} />
    </SafeAreaView>
  );
}

function BlockedList({ session }: { session: number }) {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Awaited<ReturnType<typeof fetchBlockedUsers>> | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // Blocked account id to the last message received from it; empty when it could not be read.
  const [reportable, setReportable] = useState<ReadonlyMap<string, string>>(new Map());
  // The ref blocks a second press that arrives before the busy state has rendered.
  const pending = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const apply = (next: Awaited<ReturnType<typeof fetchBlockedUsers>>) => {
      if (!cancelled) setResult(next);
    };
    void fetchBlockedUsers().then(apply, () => apply({ users: [], error: 'network' }));
    // A failure only hides the report buttons, so the list does not wait for it.
    void fetchReceivedReportable().then(
      ({ messages }) => {
        if (!cancelled) {
          setReportable(new Map(messages.map((item) => [item.peerId, item.messageId])));
        }
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (!result) {
    return (
      <ActivityIndicator
        accessible
        accessibilityLabel="Memuat daftar"
        color={colors.text}
        style={styles.state}
      />
    );
  }

  if (result.error) {
    return (
      <View style={styles.state}>
        <Text accessibilityLiveRegion="polite" style={styles.text}>
          Daftar belum bisa dimuat.
        </Text>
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

  const unblock = async (userId: string) => {
    if (pending.current || currentSessionVersion() !== session) return;
    pending.current = true;
    setBusyId(userId);
    const done = await unblockUser(userId).catch(() => null);
    if (currentSessionVersion() !== session) return;
    pending.current = false;
    setBusyId(null);
    if (!done || done.error) {
      Alert.alert('Buka blokir', 'Belum bisa dibuka. Coba lagi.');
      return;
    }
    setResult(
      (current) =>
        current && { ...current, users: current.users.filter((user) => user.userId !== userId) },
    );
  };

  return (
    <FlatList
      data={result.users}
      keyExtractor={(user) => user.userId}
      ListEmptyComponent={
        <Text style={[styles.state, styles.muted]}>Belum ada akun yang kamu blokir.</Text>
      }
      renderItem={({ item }) => {
        const messageId = reportable.get(item.userId);
        return (
          <View style={styles.entry}>
            <View style={styles.row}>
              <Avatar name={item.username} size={44} />
              <Text style={styles.username}>{item.username}</Text>
              <Button
                label="Buka blokir"
                accessibilityLabel={`Buka blokir ${item.username}`}
                size="sm"
                variant="outline"
                loading={busyId === item.userId}
                onPress={() => confirmUnblock(item.username, () => void unblock(item.userId))}
              />
            </View>
            {messageId && (
              <Button
                label="Laporkan pesan terakhir"
                accessibilityLabel={`Laporkan pesan terakhir dari ${item.username}`}
                size="sm"
                variant="outline"
                onPress={() => router.push(`/report?kind=message&id=${messageId}`)}
              />
            )}
          </View>
        );
      }}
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
  state: { padding: space.xl, gap: space.md },
  text: { ...typography.body, color: colors.text },
  muted: { ...typography.body, color: colors.textMuted },
  entry: { gap: space.sm, paddingHorizontal: space.xl, paddingVertical: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  username: { ...typography.label, fontWeight: '700', color: colors.text, flex: 1 },
});
