// Community feed. Contract: docs/contracts/F3-1.md, section 4.2.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../../src/components/ui/Button';
import { IconBadgeButton } from '../../../src/components/ui/IconBadgeButton';
import { fetchFeed, type Post } from '../../../src/features/community/data';
import { PostCard } from '../../../src/features/community/PostCard';
import { StoryStrip } from '../../../src/features/community/StoryStrip';
import { fetchUnreadCount } from '../../../src/features/messages/data';
import { colors, space, typography } from '../../../src/theme';

export default function CommunityScreen() {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Awaited<ReturnType<typeof fetchFeed>> | null>(null);

  // Reloads on every focus, so new posts and likes from the detail screen show up.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const apply = (next: Awaited<ReturnType<typeof fetchFeed>>) => {
        if (cancelled) return;
        // A failed reload keeps the list that is already on screen.
        setResult((current) => (next.error && current && !current.error ? current : next));
      };
      void fetchFeed().then(apply, () => apply({ posts: [], error: 'network' }));
      return () => {
        cancelled = true;
      };
      // `attempt` is only a retry trigger.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attempt]),
  );

  // A failed count keeps the old number.
  const [unread, setUnread] = useState(0);
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void fetchUnreadCount().then(
        ({ count, error }) => {
          if (!cancelled && !error) setUnread(count);
        },
        () => {},
      );
      return () => {
        cancelled = true;
      };
    }, []),
  );

  const replacePost = (post: Post) =>
    setResult(
      (current) =>
        current && {
          ...current,
          posts: current.posts.map((item) => (item.id === post.id ? post : item)),
        },
    );

  // Every card of the same author follows the new state.
  const replaceFollow = (authorId: string, following: boolean) =>
    setResult(
      (current) =>
        current && {
          ...current,
          posts: current.posts.map((item) =>
            item.authorId === authorId ? { ...item, followingAuthor: following } : item,
          ),
        },
    );

  // Drop the cards at once, then reload the feed and the story strip.
  const removeAuthor = (authorId: string) => {
    setResult(
      (current) =>
        current && {
          ...current,
          posts: current.posts.filter((item) => item.authorId !== authorId),
        },
    );
    setAttempt((n) => n + 1);
  };

  const state = !result ? (
    <ActivityIndicator
      accessible
      accessibilityLabel="Memuat utas"
      color={colors.text}
      style={styles.state}
    />
  ) : result.error ? (
    <View style={styles.state}>
      <View style={styles.errorRow}>
        <Ionicons
          name="alert-circle"
          size={typography.body.fontSize}
          color={colors.text}
          accessible={false}
          importantForAccessibility="no"
        />
        <Text accessibilityLiveRegion="polite" style={styles.errorText}>
          Utas belum bisa dimuat.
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
  ) : (
    <View style={styles.state}>
      <Text style={styles.empty}>Belum ada utas.</Text>
      <Button label="Buat utas" onPress={() => router.push('/new-post')} />
    </View>
  );

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <FlatList
        data={result && !result.error ? result.posts : []}
        keyExtractor={(post) => post.id}
        contentContainerStyle={styles.list}
        ItemSeparatorComponent={Separator}
        ListHeaderComponent={
          <>
            <View style={styles.titleRow}>
              <Text accessibilityRole="header" style={styles.title}>
                Ruang
              </Text>
              <IconBadgeButton
                icon="chatbubble-outline"
                label="Pesan"
                count={unread}
                onPress={() => router.push('/messages')}
              />
            </View>
            <StoryStrip key={attempt} />
            <Text accessibilityRole="header" style={styles.section}>
              Utas terbaru
            </Text>
          </>
        }
        ListEmptyComponent={state}
        renderItem={({ item }) => (
          <View style={styles.item}>
            <PostCard
              post={item}
              onOpen={() => router.push(`/post/${item.id}`)}
              onLikeChange={replacePost}
              onFollowChange={replaceFollow}
              onBlocked={removeAuthor}
            />
          </View>
        )}
      />
    </SafeAreaView>
  );
}

function Separator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingBottom: space.xl },
  // At least as tall as the button, so it never overlaps the story strip.
  titleRow: {
    minHeight: 48,
    justifyContent: 'center',
    marginHorizontal: space.xl,
    marginTop: space.xxl,
    marginBottom: space.xl,
  },
  // Keeps clear of the button.
  title: { ...typography.display, color: colors.text, paddingRight: space.huge + space.sm },
  section: {
    ...typography.heading,
    color: colors.text,
    paddingHorizontal: space.xl,
    paddingBottom: space.md,
  },
  item: { marginHorizontal: space.xl },
  separator: { height: space.md },
  state: { padding: space.xl, gap: space.md },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  errorText: { ...typography.body, color: colors.text, flex: 1 },
  empty: { ...typography.body, color: colors.textMuted },
});
