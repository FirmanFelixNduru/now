// Notification data layer. Contract: docs/contracts/F2-2.md, section 3.1.
// Never log: usernames and reply text are personal data.
import { useSyncExternalStore } from 'react';

import { currentUserId } from '../auth/session';

export type NotificationKind = 'like' | 'follow' | 'reply';
export type AppNotification = {
  id: string;
  kind: NotificationKind;
  actorUsername: string;
  othersCount: number; // like: others who liked the same post ("dan 4 lainnya"); otherwise 0
  excerpt: string | null; // reply: plain reply text; otherwise null
  createdAt: string; // ISO 8601
  read: boolean;
  followingActor: boolean; // follow: do I follow the actor back; otherwise false
};
export type NotificationsError = 'network';

// shortcut: in-memory dummy notifications per account; F6-1 replaces this with the notifications table and Realtime.
function dummyNotifications(): AppNotification[] {
  const now = Date.now();
  const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const yesterdayAt = (hour: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() - 1);
    date.setHours(hour, 0, 0, 0);
    return date.toISOString();
  };
  const base = { othersCount: 0, excerpt: null, read: false, followingActor: false };

  // Newest first.
  return [
    { ...base, id: 'n1', kind: 'like', actorUsername: 'raka.run', createdAt: minutesAgo(5) },
    { ...base, id: 'n2', kind: 'follow', actorUsername: 'sari.yoga', createdAt: minutesAgo(20) },
    {
      ...base,
      id: 'n3',
      kind: 'reply',
      actorUsername: 'bima.lift',
      excerpt: 'Pace-nya stabil, mantap!',
      createdAt: minutesAgo(60),
    },
    {
      ...base,
      id: 'n4',
      kind: 'like',
      actorUsername: 'maya.swim',
      othersCount: 4,
      createdAt: yesterdayAt(19),
      read: true,
    },
    {
      ...base,
      id: 'n5',
      kind: 'follow',
      actorUsername: 'andi.cycling',
      createdAt: yesterdayAt(18),
      read: true,
      followingActor: true,
    },
  ];
}

let state: { userId: string; items: AppNotification[] } | null = null;
const listeners = new Set<() => void>();

// null without a session. Another account never sees the previous account's state.
function currentItems(): AppNotification[] | null {
  const userId = currentUserId();
  if (userId === null) return null;
  if (state?.userId !== userId) state = { userId, items: dummyNotifications() };
  return state.items;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function fetchNotifications(): Promise<{
  notifications: AppNotification[];
  error: NotificationsError | null;
}> {
  const items = currentItems();
  return Promise.resolve(
    items
      ? { notifications: items.map((item) => ({ ...item })), error: null }
      : { notifications: [], error: 'network' },
  );
}

export function markAllRead(): Promise<{ error: NotificationsError | null }> {
  const items = currentItems();
  if (!items) return Promise.resolve({ error: 'network' });
  items.forEach((item) => {
    item.read = true;
  });
  listeners.forEach((listener) => listener());
  return Promise.resolve({ error: null });
}

export function setFollowing(
  notificationId: string,
  following: boolean,
): Promise<{ error: NotificationsError | null }> {
  const item = currentItems()?.find(({ id }) => id === notificationId);
  if (item?.kind !== 'follow') return Promise.resolve({ error: 'network' });
  item.followingActor = following;
  return Promise.resolve({ error: null });
}

export function useUnreadCount(): number {
  return useSyncExternalStore(
    subscribe,
    () => currentItems()?.filter((item) => !item.read).length ?? 0,
  );
}
