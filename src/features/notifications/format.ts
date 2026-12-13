// Pure text and grouping helpers. Contract: docs/contracts/F2-2.md, section 3.2.
import type { AppNotification } from './data';

export type NotificationSection = {
  title: 'Belum dibaca' | 'Hari ini' | 'Kemarin' | 'Lebih lama';
  data: AppNotification[];
};

export function formatAge(createdAt: string, now: Date): { short: string; spoken: string } {
  const minutes = Math.floor((now.getTime() - Date.parse(createdAt)) / 60_000);
  if (minutes < 1) return { short: 'baru saja', spoken: 'baru saja' };
  if (minutes < 60) return { short: `${minutes} mnt`, spoken: `${minutes} menit lalu` };
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return { short: `${hours} jam`, spoken: `${hours} jam lalu` };
  const days = Math.floor(hours / 24);
  return { short: `${days} hari`, spoken: `${days} hari lalu` };
}

export function groupNotifications(
  items: AppNotification[],
  unreadIds: ReadonlySet<string>,
  now: Date,
): NotificationSection[] {
  const today = now.toDateString();
  const dayBefore = new Date(now);
  dayBefore.setDate(dayBefore.getDate() - 1);
  const yesterday = dayBefore.toDateString();

  const sections: NotificationSection[] = [
    { title: 'Belum dibaca', data: [] },
    { title: 'Hari ini', data: [] },
    { title: 'Kemarin', data: [] },
    { title: 'Lebih lama', data: [] },
  ];
  const newestFirst = [...items].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  for (const item of newestFirst) {
    const day = new Date(item.createdAt).toDateString();
    const index = unreadIds.has(item.id) ? 0 : day === today ? 1 : day === yesterday ? 2 : 3;
    sections[index]?.data.push(item);
  }
  return sections.filter((section) => section.data.length > 0);
}

export function describeNotification({
  kind,
  actorUsername,
  othersCount,
  excerpt,
}: AppNotification): string {
  if (kind === 'follow') return `${actorUsername} mulai mengikutimu.`;
  if (kind === 'reply') return `${actorUsername} membalas: "${excerpt ?? ''}"`;
  if (kind === 'story_reply') return `${actorUsername} membalas story-mu: "${excerpt ?? ''}"`;
  const others = othersCount > 0 ? ` dan ${othersCount} lainnya` : '';
  return `${actorUsername}${others} menyukai utasmu.`;
}
