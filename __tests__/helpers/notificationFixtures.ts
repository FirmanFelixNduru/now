import type { AppNotification } from '../../src/features/notifications/data';

export function notificationFixtures(): AppNotification[] {
  const today = new Date();
  const at = (day: number, hour: number, minute = 0) =>
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - day, hour, minute).toISOString();
  return [
    { id: 'n1', kind: 'like', actorUsername: 'raka.run', createdAt: at(0, 8, 55) },
    { id: 'n2', kind: 'follow', actorUsername: 'sari.yoga', createdAt: at(0, 8, 40) },
    { id: 'n3', kind: 'reply', actorUsername: 'bima.lift', createdAt: at(0, 8), excerpt: 'Pace-nya stabil, mantap!' },
    { id: 'n4', kind: 'like', actorUsername: 'maya.swim', createdAt: at(1, 19), othersCount: 4, read: true },
    { id: 'n5', kind: 'follow', actorUsername: 'andi.cycling', createdAt: at(1, 18), read: true, followingActor: true },
  ].map((item) => ({
    actorId: `actor-${item.id}`, postId: item.kind === 'like' || item.kind === 'reply' ? `post-${item.id}` : null,
    othersCount: 0, excerpt: null, read: false, followingActor: false,
    unreadEventIds: item.read ? [] : [`event-${item.id}`], ...item,
  })) as AppNotification[];
}
