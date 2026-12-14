// Community feed. Contract: docs/contracts/FIX-FEED-PAGINATION.md.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../../src/components/ui/Button';
import { IconBadgeButton } from '../../../src/components/ui/IconBadgeButton';
import { useSessionVersion } from '../../../src/features/auth/session';
import type { Post } from '../../../src/features/community/data';
import { PostCard } from '../../../src/features/community/PostCard';
import { StoryStrip } from '../../../src/features/community/StoryStrip';
import { useFeed } from '../../../src/features/community/useFeed';
import { fetchUnreadCount } from '../../../src/features/messages/data';
import { colors, space, typography } from '../../../src/theme';

export default function CommunityScreen() {
  const session = useSessionVersion();
  return <CommunityFeed key={session} session={session} />;
}

function CommunityFeed({ session }: { session: number }) {
  const list = useRef<FlatList<Post>>(null);
  const scrollToTop = useCallback(() => list.current?.scrollToOffset({ offset: 0, animated: false }), []);
  const feed = useFeed(session, scrollToTop);
  const { page, loading, failed } = feed;
  const [storyVersion, setStoryVersion] = useState(0);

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

  const state = !page || (loading === 'first' && !page.posts.length) ? (
    <ActivityIndicator
      accessible
      accessibilityLabel="Memuat utas"
      color={colors.text}
      style={styles.state}
    />
  ) : page.error || failed === 'first' ? (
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
        onPress={feed.refresh}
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
        ref={list}
        data={page?.posts ?? []}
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
                count={page?.error === 'session' ? 0 : unread}
                onPress={() => router.push('/messages')}
              />
            </View>
            {page?.error !== 'session' && <StoryStrip key={storyVersion} />}
            <Text accessibilityRole="header" style={styles.section}>
              Utas terbaru
            </Text>
            {!!page?.posts.length && failed === 'first' && (
              <FeedRetry message="Utas terbaru belum bisa dimuat." retry={feed.refresh} />
            )}
          </>
        }
        ListEmptyComponent={state}
        onEndReached={feed.loadMore}
        ListFooterComponent={
          loading === 'more' ? (
            <Text accessibilityLiveRegion="polite" style={styles.footerStatus}>Memuat utas berikutnya</Text>
          ) : failed === 'more' && !page?.error ? (
            <FeedRetry message="Utas berikutnya belum bisa dimuat." retry={feed.retryMore} />
          ) : loading === null && failed === null && !!page?.posts.length ? (
            page.next ? (
              <View style={styles.state}>
                <Button label="Muat utas berikutnya" variant="secondary" onPress={feed.loadMore} />
              </View>
            ) : <Text accessibilityLiveRegion="polite" style={styles.footerStatus}>Semua utas sudah dimuat.</Text>
          ) : undefined
        }
        renderItem={({ item }) => (
          <View style={styles.item}>
            <PostCard
              post={item}
              onOpen={() => router.push(`/post/${item.id}`)}
              onLikeChange={feed.replacePost}
              onFollowChange={feed.replaceFollow}
              onBlocked={(authorId) => {
                if (feed.removeAuthor(authorId)) setStoryVersion((version) => version + 1);
              }}
            />
          </View>
        )}
      />
    </SafeAreaView>
  );
}

function FeedRetry({ message, retry }: { message: string; retry: () => void }) {
  return (
    <View style={styles.state}>
      <Text accessibilityLiveRegion="polite" style={styles.errorText}>{message}</Text>
      <Button label="Coba lagi" variant="secondary" onPress={retry} />
    </View>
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
  footerStatus: { ...typography.body, color: colors.textMuted, padding: space.xl },
});
