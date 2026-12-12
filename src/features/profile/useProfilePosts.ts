// One account's threads, newest first, in pages (F5-1, section 4).
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import type { Post } from '../community/data';
import { fetchProfilePosts } from './data';

type Page = Awaited<ReturnType<typeof fetchProfilePosts>>;
const failed: Page = { posts: [], next: null, error: 'network' };

// A reload keeps the pages already loaded below the new first page, so returning from a thread
// does not cut the list short.
function reloaded(current: Page | null, first: Page): Page {
  if (!current || current.error) return first;
  if (first.error) return current;
  const edge = first.next;
  const at = edge ? current.posts.findIndex((post) => post.id === edge.id) : -1;
  const older = at < 0 ? [] : current.posts.slice(at + 1);
  return older.length === 0
    ? first
    : { posts: [...first.posts, ...older], next: current.next, error: null };
}

export function useProfilePosts(userId: string) {
  const [attempt, setAttempt] = useState(0);
  // null while the first page loads.
  const [page, setPage] = useState<Page | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(false);
  const pending = useRef(false);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const apply = (first: Page) => {
        if (!cancelled) setPage((current) => reloaded(current, first));
      };
      void fetchProfilePosts(userId, null).then(apply, () => apply(failed));
      return () => {
        cancelled = true;
      };
      // `attempt` is only a retry trigger.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [userId, attempt]),
  );

  const fetchNext = async () => {
    const cursor = page?.next;
    if (!cursor || pending.current) return;
    pending.current = true;
    setLoadingMore(true);
    setMoreFailed(false);
    const more = await fetchProfilePosts(userId, cursor).catch(() => failed);
    pending.current = false;
    setLoadingMore(false);
    if (more.error) return setMoreFailed(true);
    // Dropped when a reload has moved the cursor meanwhile.
    setPage((current) =>
      current?.next?.id === cursor.id
        ? { posts: [...current.posts, ...more.posts], next: more.next, error: null }
        : current,
    );
  };

  return {
    page,
    loadingMore,
    moreFailed,
    // A failed page waits for the retry button instead of being requested again on every scroll.
    loadMore: () => {
      if (!moreFailed) void fetchNext();
    },
    retryMore: () => void fetchNext(),
    retry: () => {
      setPage(null);
      setAttempt((n) => n + 1);
    },
    replacePost: (post: Post) =>
      setPage(
        (current) =>
          current && {
            ...current,
            posts: current.posts.map((item) => (item.id === post.id ? post : item)),
          },
      ),
  };
}
