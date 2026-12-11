// F2-2 acceptance criterion 3 (docs/contracts/F2-2.md, section 8.1).
import { act, renderHook } from '@testing-library/react-native';

import { signOut } from '../../src/features/auth/session';
import {
  fetchNotifications,
  markAllRead,
  setFollowing,
  useUnreadCount,
} from '../../src/features/notifications/data';
import { fake, supabase } from '../helpers/fakeSupabase';

const CONSOLE = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
const NOW = new Date(2026, 11, 11, 9, 0);
const ok = { error: null };
const failed = { error: 'network' };

const signIn = (id: string) => fake.emit('SIGNED_IN', { user: { id } });
const items = async () => (await fetchNotifications()).notifications;
const following = async () => (await items()).map((item) => item.followingActor);
const reads = async () => (await items()).map((item) => item.read);

const INITIAL_READS = [false, false, false, true, true];
const INITIAL_FOLLOWING = [false, false, false, false, true];

let spies: jest.SpyInstance[];
let from: jest.SpyInstance;

beforeEach(async () => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  spies = CONSOLE.map((method) => jest.spyOn(console, method));
  from = jest.spyOn(supabase, 'from');
  fake.reset();
  // Reading as a throwaway account drops whatever the previous test left in the store.
  signIn('user-reset');
  await fetchNotifications();
  signIn('user-a');
});

afterEach(() => {
  spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  expect(from).not.toHaveBeenCalled();
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('returns the five dummy items, newest first', async () => {
  const at = (day: number, hour: number, minute = 0) =>
    new Date(2026, 11, day, hour, minute).toISOString();
  const row = (
    id: string,
    kind: string,
    actorUsername: string,
    createdAt: string,
    rest: object = {},
  ) => ({
    id,
    kind,
    actorUsername,
    othersCount: 0,
    excerpt: null,
    createdAt,
    read: false,
    followingActor: false,
    ...rest,
  });

  await expect(fetchNotifications()).resolves.toStrictEqual({
    notifications: [
      row('n1', 'like', 'raka.run', at(11, 8, 55)),
      row('n2', 'follow', 'sari.yoga', at(11, 8, 40)),
      row('n3', 'reply', 'bima.lift', at(11, 8), { excerpt: 'Pace-nya stabil, mantap!' }),
      row('n4', 'like', 'maya.swim', at(10, 19), { othersCount: 4, read: true }),
      row('n5', 'follow', 'andi.cycling', at(10, 18), { read: true, followingActor: true }),
    ],
    error: null,
  });
});

it('hands out copies', async () => {
  const first = await items();
  first[0].read = true;
  first[1].followingActor = true;
  first.pop();

  expect(await reads()).toEqual(INITIAL_READS);
  expect(await following()).toEqual(INITIAL_FOLLOWING);
});

it('re-renders the unread count after markAllRead', async () => {
  const { result } = await renderHook(() => useUnreadCount());
  expect(result.current).toBe(3);

  await act(async () => {
    await expect(markAllRead()).resolves.toStrictEqual(ok);
  });

  expect(result.current).toBe(0);
  expect(await reads()).toEqual([true, true, true, true, true]);
});

it('follows and unfollows a follow notification only', async () => {
  await expect(setFollowing('n2', true)).resolves.toStrictEqual(ok);
  expect((await items())[1].followingActor).toBe(true);

  await expect(setFollowing('n5', false)).resolves.toStrictEqual(ok);
  expect((await items())[4].followingActor).toBe(false);

  const before = await items();
  for (const id of ['n1', 'n3', 'x', '']) {
    await expect(setFollowing(id, true)).resolves.toStrictEqual(failed);
  }
  expect(await items()).toStrictEqual(before);
});

it('gives another account, and the first one after it, the initial state', async () => {
  await markAllRead();
  await setFollowing('n2', true);
  await setFollowing('n5', false);

  for (const id of ['user-b', 'user-a']) {
    await act(async () => fake.emit('SIGNED_OUT', null));
    signIn(id);

    const { result, unmount } = await renderHook(() => useUnreadCount());
    expect(result.current).toBe(3);
    expect(await reads()).toEqual(INITIAL_READS);
    expect(await following()).toEqual(INITIAL_FOLLOWING);
    await unmount();
  }
});

it('also starts over when the account changes without a sign-out in between', async () => {
  await markAllRead();
  await setFollowing('n2', true);

  signIn('user-b');

  expect(await reads()).toEqual(INITIAL_READS);
  expect(await following()).toEqual(INITIAL_FOLLOWING);
});

it('gives nothing, and changes nothing, without a session', async () => {
  await fetchNotifications();
  await signOut();

  await expect(fetchNotifications()).resolves.toStrictEqual({
    notifications: [],
    error: 'network',
  });
  await expect(markAllRead()).resolves.toStrictEqual(failed);
  await expect(setFollowing('n2', true)).resolves.toStrictEqual(failed);
  const { result } = await renderHook(() => useUnreadCount());
  expect(result.current).toBe(0);

  // The same account again: the refused writes left no trace.
  await act(async () => signIn('user-a'));
  expect(await reads()).toEqual(INITIAL_READS);
  expect(await following()).toEqual(INITIAL_FOLLOWING);
});
