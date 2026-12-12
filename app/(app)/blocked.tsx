// Akun yang diblokir. Contract: docs/contracts/F3-4.md, section 6.3.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar } from '../../src/components/ui/Avatar';
import { Button } from '../../src/components/ui/Button';
import { fetchBlockedUsers, unblockUser, type BlockedUser } from '../../src/features/safety/data';
import { colors, pressedOpacity, space, typography } from '../../src/theme';

// A direct deep link has no history to go back to.
const back = () => (router.canGoBack() ? router.back() : router.replace('/profile'));

export default function BlockedScreen() {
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
      <BlockedList />
    </SafeAreaView>
  );
}

function BlockedList() {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Awaited<ReturnType<typeof fetchBlockedUsers>> | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  // The ref blocks a second press that arrives before the busy state has rendered.
  const pending = useRef(false);

  useEffect(() => {
    let cancelled = false;
    const apply = (next: Awaited<ReturnType<typeof fetchBlockedUsers>>) => {
      if (!cancelled) setResult(next);
    };
    void fetchBlockedUsers().then(apply, () => apply({ users: [], error: 'network' }));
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
    if (pending.current) return;
    pending.current = true;
    setBusyId(userId);
    const done = await unblockUser(userId).catch(() => null);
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

  const confirm = ({ userId, username }: BlockedUser) =>
    Alert.alert(
      `Buka blokir ${username}?`,
      'Kalian bisa saling melihat utas dan story lagi. Follow sebelumnya tidak kembali.',
      [
        { text: 'Batal', style: 'cancel' },
        { text: 'Buka blokir', onPress: () => void unblock(userId) },
      ],
    );

  return (
    <FlatList
      data={result.users}
      keyExtractor={(user) => user.userId}
      ListEmptyComponent={
        <Text style={[styles.state, styles.muted]}>Belum ada akun yang kamu blokir.</Text>
      }
      renderItem={({ item }) => (
        <View style={styles.row}>
          <Avatar name={item.username} size={44} />
          <Text style={styles.username}>{item.username}</Text>
          <Button
            label="Buka blokir"
            accessibilityLabel={`Buka blokir ${item.username}`}
            size="sm"
            variant="outline"
            loading={busyId === item.userId}
            onPress={() => confirm(item)}
          />
        </View>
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
  state: { padding: space.xl, gap: space.md },
  text: { ...typography.body, color: colors.text },
  muted: { ...typography.body, color: colors.textMuted },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  username: { ...typography.label, fontWeight: '700', color: colors.text, flex: 1 },
});
