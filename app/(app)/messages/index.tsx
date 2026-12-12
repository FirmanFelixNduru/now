// Kotak masuk. Contract: docs/contracts/F3-5.md, section 6.3.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountLabels } from '../../../src/components/ui/AccountLabels';
import { Avatar } from '../../../src/components/ui/Avatar';
import { Button } from '../../../src/components/ui/Button';
import {
  fetchHiddenReportable,
  fetchThreads,
  type Thread,
} from '../../../src/features/messages/data';
import { formatAge } from '../../../src/features/notifications/format';
import {
  decorative,
  Failed,
  labelNames,
  Loading,
} from '../../../src/features/search/parts';
import { colors, pressedOpacity, radius, space, typography } from '../../../src/theme';

// A direct deep link has no history to go back to.
const back = () => (router.canGoBack() ? router.back() : router.replace('/community'));

export default function InboxScreen() {
  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kembali"
          onPress={back}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <Ionicons name="chevron-back" size={24} color={colors.text} {...decorative} />
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>
          Pesan
        </Text>
      </View>
      <Threads />
    </SafeAreaView>
  );
}

function Threads() {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Awaited<ReturnType<typeof fetchThreads>> | null>(null);

  // Ids of messages from conversations that are hidden; null until the first answer.
  const [hidden, setHidden] = useState<string[] | null>(null);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const apply = (next: Awaited<ReturnType<typeof fetchThreads>>) => {
        if (cancelled) return;
        // A failed reload keeps the list that is already on screen.
        setResult((current) => (next.error && current && !current.error ? current : next));
      };
      void fetchThreads().then(apply, () => apply({ threads: [], error: 'network' }));
      // Separate from the threads: a failure here only leaves these rows out.
      const keep = () => {
        if (!cancelled) setHidden((current) => current ?? []);
      };
      void fetchHiddenReportable().then(({ messageIds, error }) => {
        if (error) keep();
        else if (!cancelled) setHidden(messageIds);
      }, keep);
      return () => {
        cancelled = true;
      };
      // `attempt` is only a retry trigger.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attempt]),
  );

  // With no threads, wait for the hidden rows too, so the empty text does not flash.
  if (!result || (!result.error && result.threads.length === 0 && hidden === null)) {
    return <Loading label="Memuat pesan" />;
  }

  if (result.error) {
    return (
      <Failed
        message="Pesan belum bisa dimuat."
        onRetry={() => {
          setResult(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  }

  return (
    <FlatList
      data={result.threads}
      keyExtractor={(thread) => thread.peerId}
      renderItem={({ item }) => <ThreadRow thread={item} />}
      ListEmptyComponent={
        hidden?.length ? undefined : (
          <Text style={styles.empty}>
            Belum ada pesan. Buka profil seseorang lalu ketuk Kirim pesan.
          </Text>
        )
      }
      ListFooterComponent={
        <>
          {hidden?.map((id) => (
            <HiddenRow key={id} messageId={id} />
          ))}
        </>
      }
    />
  );
}

// Deliberately says nothing about the other account or the message.
function HiddenRow({ messageId }: { messageId: string }) {
  return (
    <View style={styles.hidden}>
      <Text style={styles.hiddenText}>Percakapan tidak tersedia</Text>
      <Button
        label="Laporkan pesan terakhir"
        accessibilityLabel="Laporkan pesan terakhir dari percakapan tidak tersedia"
        size="sm"
        variant="outline"
        onPress={() => router.push(`/report?kind=message&id=${messageId}`)}
      />
    </View>
  );
}

function ThreadRow({ thread }: { thread: Thread }) {
  const { peerUsername: username, peerLabels, unreadCount } = thread;
  const media =
    thread.lastMediaKind && (thread.lastMediaKind === 'photo' ? 'Foto' : 'Video');
  const preview = `${thread.lastMine ? 'Kamu: ' : ''}${media ?? thread.lastText}`;
  const age = formatAge(thread.lastAt, new Date());
  const unread = unreadCount > 0;
  const names = labelNames(peerLabels);
  // The pressable hides its children from TalkBack, so its label repeats what they say.
  const spoken = [
    username,
    unread && `${unreadCount} pesan belum dibaca`,
    preview,
    age.spoken,
    names.length > 0 && `Label akun: ${names.join(' dan ')}`,
  ]
    .filter(Boolean)
    .join(', ');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={spoken}
      onPress={() => router.push(`/messages/${username}`)}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Avatar name={username} size={44} />
      <View style={styles.body}>
        <View style={styles.nameLine}>
          <Text numberOfLines={1} style={[styles.username, unread && styles.unread]}>
            {username}
          </Text>
          <AccountLabels labels={peerLabels} />
        </View>
        <Text numberOfLines={1} style={[styles.preview, unread && styles.previewUnread]}>
          {preview}
        </Text>
      </View>
      <View style={styles.side}>
        <Text style={styles.age}>{age.short}</Text>
        {unread && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
          </View>
        )}
      </View>
    </Pressable>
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
  empty: { ...typography.body, color: colors.textMuted, padding: space.xl },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 56,
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
  },
  hidden: { gap: space.sm, paddingHorizontal: space.xl, paddingVertical: space.md },
  hiddenText: { ...typography.body, color: colors.textMuted },
  body: { flex: 1, gap: space.xs },
  nameLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  username: { ...typography.label, fontWeight: '400', color: colors.text, flexShrink: 1 },
  unread: { fontWeight: '800' },
  preview: { ...typography.caption, color: colors.textMuted },
  previewUnread: { color: colors.text },
  side: { alignItems: 'flex-end', gap: space.xs },
  age: { ...typography.caption, color: colors.textMuted },
  badge: {
    minWidth: 20,
    minHeight: 20,
    paddingHorizontal: space.xs,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { ...typography.small, fontWeight: '700', color: colors.onPrimary },
});
