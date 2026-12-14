import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import { currentSessionVersion, currentUserId } from '../auth/session';
import { fetchFeed, type FeedCursor, type FeedPage, type Post } from './data';

type FeedState = {
  page: FeedPage | null;
  loading: 'first' | 'more' | null;
  failed: 'first' | 'more' | null;
};

const initial: FeedState = { page: null, loading: 'first', failed: null };

export function useFeed(session: number, scrollToTop: () => void) {
  const [state, setState] = useState(initial);
  const latest = useRef(initial);
  const focused = useRef(false);
  const inFlight = useRef<{
    likes: Map<string, Pick<Post, 'likedByMe' | 'likeCount'>>;
    follows: Map<string, boolean>;
  } | null>(null);

  const update = useCallback((value: FeedState) => {
    latest.current = value;
    setState(value);
  }, []);

  const load = useCallback(async (cursor: FeedCursor | null) => {
    if (!focused.current || currentSessionVersion() !== session) return;
    if (cursor && inFlight.current) return;
    const user = currentUserId();
    const request = {
      likes: new Map<string, Pick<Post, 'likedByMe' | 'likeCount'>>(),
      follows: new Map<string, boolean>(),
    };
    inFlight.current = request;
    const kind = cursor ? 'more' : 'first';
    const previous = latest.current.page;
    update({ page: previous, loading: kind, failed: null });
    let response: FeedPage;
    try {
      response = await (cursor ? fetchFeed(cursor) : fetchFeed());
    } catch {
      response = { posts: [], next: null, error: 'server' };
    }
    if (inFlight.current !== request || currentSessionVersion() !== session || currentUserId() !== user) return;
    inFlight.current = null;

    const current = latest.current.page;
    if (response.error) {
      const retain = current && !current.error &&
        (response.error === 'network' || (cursor && response.error !== 'session'));
      update({ page: retain ? current : response, loading: null, failed: kind });
      return;
    }

    const existing = cursor ? current?.posts ?? [] : [];
    const ids = new Set(existing.map((post) => post.id));
    const incoming = response.posts.filter(({ id }) => {
      if (ids.has(id)) return false;
      ids.add(id);
      return true;
    }).map((post) => ({
      ...post,
      ...request.likes.get(post.id),
      followingAuthor: request.follows.get(post.authorId) ?? post.followingAuthor,
    }));
    update({ page: { ...response, posts: [...existing, ...incoming] }, loading: null, failed: null });
    if (!cursor && current && current.posts.length > 50) scrollToTop();
  }, [scrollToTop, session, update]);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    void load(null);
    return () => {
      focused.current = false;
      inFlight.current = null;
    };
  }, [load]));

  const loadMore = (retry = false) => {
    const { page, failed } = latest.current;
    if (page?.next && (!failed || (retry && failed === 'more'))) void load(page.next);
  };

  const changePosts = (change: (posts: Post[]) => Post[]) => {
    const current = latest.current;
    if (current.page && !current.page.error) {
      update({ ...current, page: { ...current.page, posts: change(current.page.posts) } });
    }
  };

  return {
    ...state,
    loadMore: () => loadMore(),
    retryMore: () => loadMore(true),
    refresh: () => void load(null),
    replacePost: ({ id, likedByMe, likeCount }: Post) => {
      if (currentSessionVersion() !== session) return;
      const like = { likedByMe, likeCount };
      inFlight.current?.likes.set(id, like);
      changePosts((posts) => posts.map((post) => post.id === id ? { ...post, ...like } : post));
    },
    replaceFollow: (authorId: string, followingAuthor: boolean) => {
      if (currentSessionVersion() !== session) return;
      inFlight.current?.follows.set(authorId, followingAuthor);
      changePosts((posts) => posts.map((post) => post.authorId === authorId ? { ...post, followingAuthor } : post));
    },
    removeAuthor: (authorId: string) => {
      if (currentSessionVersion() !== session) return false;
      inFlight.current = null;
      const current = latest.current;
      if (current.page && !current.page.error) {
        update({
          ...current,
          page: {
            ...current.page,
            next: null,
            posts: current.page.posts.filter((post) => post.authorId !== authorId),
          },
        });
      }
      void load(null);
      return true;
    },
  };
}
