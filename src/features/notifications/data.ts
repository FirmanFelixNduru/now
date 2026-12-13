// Notification data and its session-scoped live cache. Contract: docs/contracts/F6-1.md.
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { supabase } from '../../lib/supabase';
import { currentSessionVersion, currentUserId, subscribeToSession } from '../auth/session';
import { setFollowingAuthor } from '../community/data';

export type NotificationKind = 'like' | 'follow' | 'reply' | 'story_reply';
export type AppNotification = {
  id: string;
  kind: NotificationKind;
  actorId: string;
  actorUsername: string;
  othersCount: number;
  excerpt: string | null;
  postId: string | null;
  createdAt: string;
  read: boolean;
  followingActor: boolean;
  unreadEventIds: string[];
};
export type NotificationsError = 'network';

type Feed = { notifications: AppNotification[]; error: NotificationsError | null };
const failedFeed: Feed = { notifications: [], error: 'network' };
const BATCH_SIZE = 100;

export async function fetchNotifications(): Promise<Feed> {
  const session = currentSessionVersion();
  if (!currentUserId()) return failedFeed;
  const items = new Map<string, AppNotification>();
  let cursor: AppNotification | undefined;

  try {
    for (;;) {
      const { data, error } = await supabase
        .rpc(
          'my_notifications',
          cursor ? { before_created_at: cursor.createdAt, before_id: cursor.id } : {},
        )
        .limit(BATCH_SIZE);
      if (currentSessionVersion() !== session || error || !Array.isArray(data)) return failedFeed;
      const page = data as AppNotification[];
      for (const item of page) if (!items.has(item.id)) items.set(item.id, item);
      if (page.length < BATCH_SIZE) return { notifications: [...items.values()], error: null };
      cursor = page.at(-1);
    }
  } catch {
    return failedFeed;
  }
}

async function fetchUnreadCount(): Promise<number | undefined> {
  const { data, error } = await supabase.rpc('my_notification_unread_count');
  return !error && typeof data === 'number' ? data : undefined;
}

export async function markAllRead(
  snapshot: readonly string[],
  canContinue: () => boolean = () => true,
): Promise<{ error: NotificationsError | null }> {
  const session = currentSessionVersion();
  if (!currentUserId()) return { error: 'network' };
  let error: NotificationsError | null = null;
  try {
    for (let start = 0; start < snapshot.length; start += BATCH_SIZE) {
      if (session !== currentSessionVersion() || !canContinue()) break;
      const result = await supabase.rpc('mark_notifications_read', {
        ids: snapshot.slice(start, start + BATCH_SIZE),
      });
      if (result.error) {
        error = 'network';
        break;
      }
    }
  } catch {
    error = 'network';
  }
  if (session !== currentSessionVersion()) return { error: 'network' };

  // Even when a later batch fails, the badge reflects the batches the server committed.
  const owner = currentScope();
  if (owner && snapshot.length) requestCount(owner);
  return { error };
}

export async function setFollowing(
  actorId: string,
  following: boolean,
): Promise<{ error: NotificationsError | null }> {
  const session = currentSessionVersion();
  const userId = currentUserId();
  if (!userId) return { error: 'network' };
  const result = await setFollowingAuthor(actorId, following, userId).catch(() => null);
  if (session !== currentSessionVersion()) return { error: 'network' };
  if (result?.error === 'not_found' || result?.error === 'invalid') refreshNotifications();
  if (!result || result.error) return { error: 'network' };

  const owner = currentScope();
  if (!owner) return { error: null };
  if (owner.feed.value && !owner.feed.value.error) {
    owner.feed.value = {
      ...owner.feed.value,
      notifications: owner.feed.value.notifications.map((item) =>
        item.kind === 'follow' && item.actorId === actorId ? { ...item, followingActor: following } : item,
      ),
    };
    emit();
  }
  // A read that began before the mutation could still carry the previous follow status.
  if (listListeners.size && (!owner.feed.value || owner.feed.running)) {
    requestRead(owner, owner.feed, fetchNotifications);
  }
  return { error: null };
}

type Read<T> = { value: T; revision: number; running: boolean };
type Scope = {
  userId: string;
  version: number;
  feed: Read<Feed | null>;
  count: Read<number>;
};

const badgeListeners = new Set<() => void>();
const listListeners = new Set<() => void>();
let scope: Scope | null = null;
let stopSession: (() => void) | undefined;
let appState: ReturnType<typeof AppState.addEventListener> | undefined;
let channel: RealtimeChannel | undefined;
let channelWork = Promise.resolve();
let retryChannel: ReturnType<typeof setTimeout> | undefined;

function emit() {
  badgeListeners.forEach((listener) => listener());
  listListeners.forEach((listener) => listener());
}

function currentScope() {
  return scope?.version === currentSessionVersion() ? scope : null;
}

function requestRead<T>(owner: Scope, read: Read<T>, load: () => Promise<T | undefined>) {
  read.revision += 1;
  if (read.running) return;
  read.running = true;
  // Collapse invalidations before starting I/O, and discard the response if another arrives in flight.
  void Promise.resolve().then(async () => {
    const isCurrent = () => currentScope() === owner && (read === owner.feed || read === owner.count);
    while (isCurrent()) {
      const revision = read.revision;
      const value = await load().catch(() => undefined);
      if (!isCurrent()) break;
      if (read.revision !== revision) continue;
      if (value !== undefined) read.value = value;
      read.running = false;
      emit();
      return;
    }
    read.running = false;
  });
}

function requestCount(owner: Scope) {
  requestRead(owner, owner.count, fetchUnreadCount);
}

export function refreshNotifications() {
  const owner = currentScope();
  if (!owner) return;
  owner.count.value = 0;
  owner.feed.value = null;
  emit();
  requestCount(owner);
  if (listListeners.size) requestRead(owner, owner.feed, fetchNotifications);
}

export function revalidateNotificationFeed() {
  const owner = currentScope();
  if (owner && listListeners.size && !owner.feed.running) {
    requestRead(owner, owner.feed, fetchNotifications);
  }
}

// Ignore old callbacks immediately, then serialize removal and rejoin in case the same topic returns.
function changeChannel(owner: Scope | null) {
  clearTimeout(retryChannel);
  channelWork = channelWork.then(async () => {
    if (channel) {
      const previous = channel;
      channel = undefined;
      await supabase.removeChannel(previous);
    }
    if (!owner || currentScope() !== owner) return;
    const joined = supabase.channel(`notifications:${owner.userId}`, { config: { private: true } });
    channel = joined;
    const refresh = () => {
      if (currentScope() === owner && channel === joined) refreshNotifications();
    };
    joined.on('broadcast', { event: 'invalidate' }, refresh).subscribe((status) => {
      if (currentScope() !== owner || channel !== joined) return;
      refresh();
      // The client rejoins after socket errors. An explicit close needs a fresh channel.
      if (status === 'CLOSED') retryChannel = setTimeout(() => changeChannel(owner), 5_000);
    });
  }).catch(() => {
    // Reads still work while Realtime is unavailable.
    if (owner && currentScope() === owner) {
      retryChannel = setTimeout(() => changeChannel(owner), 5_000);
    }
  });
}

function syncSession() {
  const userId = currentUserId();
  if (scope?.version === currentSessionVersion()) return;
  scope = userId
    ? {
        userId,
        version: currentSessionVersion(),
        feed: { value: null, revision: 0, running: false },
        count: { value: 0, revision: 0, running: false },
      }
    : null;
  changeChannel(scope);
  refreshNotifications();
  if (!scope) emit();
}

function subscribe(listeners: Set<() => void>, listener: () => void) {
  const first = !badgeListeners.size && !listListeners.size;
  listeners.add(listener);
  if (first) {
    stopSession = subscribeToSession(syncSession);
    appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshNotifications();
    });
    syncSession();
  } else if (listeners === listListeners && listeners.size === 1 && scope) {
    requestRead(scope, scope.feed, fetchNotifications);
  }

  return () => {
    listeners.delete(listener);
    if (!listListeners.size && scope) {
      // Replace the reader so an unfinished read cannot be reused when opening a later visit.
      scope.feed = { value: null, revision: 0, running: false };
    }
    if (!listListeners.size && !badgeListeners.size) {
      stopSession?.();
      appState?.remove();
      scope = null;
      changeChannel(null);
    }
  };
}

const subscribeBadge = (listener: () => void) => subscribe(badgeListeners, listener);
const subscribeList = (listener: () => void) => subscribe(listListeners, listener);

export function useUnreadCount(): number {
  return useSyncExternalStore(subscribeBadge, () => currentScope()?.count.value ?? 0);
}

export function useNotifications() {
  return useSyncExternalStore(subscribeList, () => currentScope()?.feed.value ?? null);
}

export function isCurrentNotificationFeed(feed: Feed) {
  return currentScope()?.feed.value === feed;
}
