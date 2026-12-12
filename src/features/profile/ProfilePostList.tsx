// The profile screen's list: the profile as header, then the account's threads (F5-1, section 4).
import { router } from 'expo-router';
import type { ReactElement } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';

import { colors, space, typography } from '../../theme';
import { PostCard } from '../community/PostCard';
import { Failed, Loading } from '../search/parts';
import { useProfilePosts } from './useProfilePosts';

export function ProfilePostList({ userId, header }: { userId: string; header: ReactElement }) {
  const { page, loadingMore, moreFailed, loadMore, retryMore, retry, replacePost } =
    useProfilePosts(userId);

  const empty = !page ? (
    <Loading label="Memuat utas" />
  ) : page.error ? (
    <Failed message="Utas belum bisa dimuat." onRetry={retry} />
  ) : (
    <Text accessibilityLiveRegion="polite" style={styles.empty}>
      Belum ada utas.
    </Text>
  );

  return (
    <FlatList
      data={page?.posts ?? []}
      keyExtractor={(post) => post.id}
      contentContainerStyle={styles.list}
      ItemSeparatorComponent={Separator}
      ListHeaderComponent={header}
      ListEmptyComponent={empty}
      ListFooterComponent={
        loadingMore ? (
          <Loading label="Memuat utas berikutnya" />
        ) : moreFailed ? (
          <Failed message="Utas berikutnya belum bisa dimuat." onRetry={retryMore} />
        ) : undefined
      }
      onEndReached={loadMore}
      renderItem={({ item }) => (
        <View style={styles.item}>
          <PostCard
            post={item}
            onOpen={() => router.push(`/post/${item.id}`)}
            onLikeChange={replacePost}
          />
        </View>
      )}
    />
  );
}

function Separator() {
  return <View style={styles.separator} />;
}

const styles = StyleSheet.create({
  list: { paddingBottom: space.xl },
  item: { marginHorizontal: space.xl },
  separator: { height: space.md },
  empty: { ...typography.body, color: colors.textMuted, padding: space.xl },
});
