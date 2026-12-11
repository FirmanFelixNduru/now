// F2-2 acceptance criterion 2 (docs/contracts/F2-2.md, section 8.1).
import { fetchNotifications, type AppNotification } from '../../src/features/notifications/data';
import {
  describeNotification,
  formatAge,
  groupNotifications,
} from '../../src/features/notifications/format';
import { fake } from '../helpers/fakeSupabase';

const NOW = new Date(2026, 11, 11, 9, 0);
let items: AppNotification[];

beforeAll(async () => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: 'user-a' } });
  items = (await fetchNotifications()).notifications;
});
afterAll(() => jest.useRealTimers());

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const ids = (...args: Parameters<typeof groupNotifications>) =>
  groupNotifications(...args).map(({ title, data }) => [title, data.map(({ id }) => id)]);

it.each([
  [0, 'baru saja', 'baru saja'],
  [59 * SECOND, 'baru saja', 'baru saja'],
  [-MINUTE, 'baru saja', 'baru saja'],
  [MINUTE, '1 mnt', '1 menit lalu'],
  [59 * MINUTE, '59 mnt', '59 menit lalu'],
  [60 * MINUTE, '1 jam', '1 jam lalu'],
  [23 * HOUR + 59 * MINUTE, '23 jam', '23 jam lalu'],
  [24 * HOUR, '1 hari', '1 hari lalu'],
  [72 * HOUR, '3 hari', '3 hari lalu'],
])('formats an age of %i ms', (ms, short, spoken) => {
  expect(formatAge(ago(ms), NOW)).toStrictEqual({ short, spoken });
});

it('puts the unread ids first and the rest by calendar day', () => {
  expect(ids(items, new Set(['n1', 'n2', 'n3']), NOW)).toEqual([
    ['Belum dibaca', ['n1', 'n2', 'n3']],
    ['Kemarin', ['n4', 'n5']],
  ]);
  expect(ids(items, new Set(), NOW)).toEqual([
    ['Hari ini', ['n1', 'n2', 'n3']],
    ['Kemarin', ['n4', 'n5']],
  ]);
});

it('sorts newest first whatever the input order, without changing the input', () => {
  const reversed = [...items].reverse();

  expect(ids(reversed, new Set(), NOW)).toEqual([
    ['Hari ini', ['n1', 'n2', 'n3']],
    ['Kemarin', ['n4', 'n5']],
  ]);
  expect(reversed.map(({ id }) => id)).toEqual(['n5', 'n4', 'n3', 'n2', 'n1']);
});

it('puts an item from three days ago under "Lebih lama"', () => {
  const old = { ...items[0], createdAt: ago(72 * HOUR) };

  expect(ids([old], new Set(), NOW)).toEqual([['Lebih lama', ['n1']]]);
});

it('uses the calendar day, not 24 hours, just after midnight', () => {
  const night = new Date(2026, 11, 11, 0, 30);
  const item = { ...items[2], createdAt: new Date(night.getTime() - HOUR).toISOString() };

  expect(ids([item], new Set(), night)).toEqual([['Kemarin', ['n3']]]);
});

it('gives no section for no items', () => {
  expect(groupNotifications([], new Set(), NOW)).toEqual([]);
});

it('describes the five dummy notifications', () => {
  expect(items.map(describeNotification)).toEqual([
    'raka.run menyukai utasmu.',
    'sari.yoga mulai mengikutimu.',
    'bima.lift membalas: "Pace-nya stabil, mantap!"',
    'maya.swim dan 4 lainnya menyukai utasmu.',
    'andi.cycling mulai mengikutimu.',
  ]);
});
