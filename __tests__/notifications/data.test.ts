// F6-1: server paging, event snapshots, session isolation and private invalidations.
import { act, renderHook } from '@testing-library/react-native';
import { setFollowingAuthor } from '../../src/features/community/data';
import { fetchNotifications, markAllRead, refreshNotifications, setFollowing,
  revalidateNotificationFeed, useNotifications, useUnreadCount } from '../../src/features/notifications/data';
import { notificationFixtures } from '../helpers/notificationFixtures';
import { answer, calls, fake, reset, supabase } from '../helpers/recordingSupabase';
jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));
jest.mock('../../src/features/community/data', () => ({ setFollowingAuthor: jest.fn() }));
const rpcCalls = (name: string) => calls.filter((call) => call.table === `rpc:${name}`);
const signIn = (id: string) => fake.emit('SIGNED_IN', { user: { id } });
const flush = async () => { for (let n = 0; n < 15; n += 1) await Promise.resolve(); };
let onBroadcast: () => void;
let onStatus: (status: string) => void;
beforeEach(() => {
  fake.reset(); reset(); signIn('user-a');
  jest.mocked(setFollowingAuthor).mockReset().mockResolvedValue({ error: null });
  jest.spyOn(supabase, 'channel').mockImplementation(() => {
    const channel = { on: (_event: string, _filter: unknown, listener: () => void) => { onBroadcast = listener; return channel; },
      subscribe: (listener: (status: string) => void) => { onStatus = listener; return channel; } };
    return channel;
  });
});
afterEach(() => jest.restoreAllMocks());
it('paginates beyond 100 using the server keyset cursor', async () => {
  const first = Array.from({ length: 100 }, (_, n) => ({ ...notificationFixtures()[0], id: `row-${n}` }));
  const last = { ...first[0], id: 'last' };
  answer('rpc:my_notifications', { data: first }, { data: [last] });
  expect(await fetchNotifications()).toEqual({ notifications: [...first,last], error: null });
  expect(rpcCalls('my_notifications').map((c) => c.ops)).toEqual([
    [['rpc', {}], ['limit',100]],
    [['rpc',{ before_created_at: first[99].createdAt, before_id: first[99].id }], ['limit',100]],
  ]);
});
it('deduplicates overlapping pages and rejects failed later pages', async () => {
  const row = notificationFixtures()[0];
  answer('rpc:my_notifications', { data: Array(100).fill(row) }, { data: [row] });
  expect((await fetchNotifications()).notifications).toEqual([row]);
  answer('rpc:my_notifications', { data: Array(100).fill(row) }, { error: {} });
  expect(await fetchNotifications()).toEqual({ notifications: [], error: 'network' });
});
it('distinguishes successful empty response from failure', async () => {
  answer('rpc:my_notifications', { data: [] }, { error: {} }, { data: null });
  expect(await fetchNotifications()).toEqual({ notifications: [], error: null });
  expect((await fetchNotifications()).error).toBe('network');
  expect((await fetchNotifications()).error).toBe('network');
});
it('acknowledges only supplied ids in batches of 100', async () => {
  const ids = Array.from({ length: 205 }, (_, n) => `event-${n}`);
  expect(await markAllRead(ids)).toEqual({ error: null });
  expect(rpcCalls('mark_notifications_read').map((c) => c.ops)).toEqual([
    [['rpc',{ ids:ids.slice(0,100) }]], [['rpc',{ ids:ids.slice(100,200) }]], [['rpc',{ ids:ids.slice(200) }]],
  ]);
  expect(rpcCalls('my_notifications')).toHaveLength(0);
});
it('stops after batch failure and permits snapshot retry', async () => {
  answer('rpc:mark_notifications_read', {}, { error: {} });
  const ids = Array.from({ length: 201 }, (_, n) => `event-${n}`);
  expect(await markAllRead(ids)).toEqual({ error:'network' });
  expect(rpcCalls('mark_notifications_read')).toHaveLength(2);
  expect(await markAllRead(ids)).toEqual({ error:null });
});
it('sends nothing for empty snapshots or inactive visits', async () => {
  await markAllRead([]); await markAllRead(['event'],() => false);
  expect(rpcCalls('mark_notifications_read')).toHaveLength(0);
});
it('stops remaining batches when session changes between batches', async () => {
  const pending = markAllRead(Array(101).fill('event'));
  signIn('user-b');
  expect(await pending).toEqual({ error:'network' });
  expect(rpcCalls('mark_notifications_read')).toHaveLength(1);
});
it('ignores a fetch response from the preceding account', async () => {
  answer('rpc:my_notifications',{ data:notificationFixtures() });
  const loading = fetchNotifications(); signIn('user-b');
  expect(await loading).toEqual({ notifications:[],error:'network' });
});
it('performs no reads or writes without a session', async () => {
  fake.emit('SIGNED_OUT',null);
  expect((await fetchNotifications()).error).toBe('network');
  expect((await markAllRead(['event'])).error).toBe('network');
  expect((await setFollowing('actor',true)).error).toBe('network');
  expect(calls).toEqual([]);
});
it('keeps signed-out hooks empty without reading or subscribing', async () => {
  fake.emit('SIGNED_OUT', null);
  const hook = await renderHook(() => ({ feed: useNotifications(), count: useUnreadCount() }));
  await act(flush);
  // The guarded route redirects before rendering; the detached hook holds no account data.
  expect(hook.result.current).toEqual({ feed: null, count: 0 });
  refreshNotifications();
  await act(flush);
  expect(calls).toEqual([]);
  expect(supabase.channel).not.toHaveBeenCalled();
  expect(setFollowingAuthor).not.toHaveBeenCalled();
});
it('delegates follow by actor id and maps failure', async () => {
  expect(await setFollowing('actor-2',true)).toEqual({ error:null });
  expect(setFollowingAuthor).toHaveBeenCalledWith('actor-2',true,'user-a');
  jest.mocked(setFollowingAuthor).mockResolvedValueOnce({ error:'network' });
  expect(await setFollowing('actor-2',false)).toEqual({ error:'network' });
});
it('ignores a follow completion belonging to the preceding session', async () => {
  jest.mocked(setFollowingAuthor).mockImplementation(async () => {
    signIn('user-b');
    return { error: null };
  });
  expect(await setFollowing('actor-2', true)).toEqual({ error: 'network' });
});
it('keeps verified text during revalidation, coalesces requests and removes text on failure', async () => {
  answer('rpc:my_notifications', { data: notificationFixtures() }, { error: {} });
  const hook = await renderHook(useNotifications); await act(flush);
  expect(hook.result.current?.notifications).toHaveLength(5);
  await act(async () => {
    revalidateNotificationFeed(); revalidateNotificationFeed();
    expect(hook.result.current?.notifications).toHaveLength(5);
    await flush();
  });
  expect(rpcCalls('my_notifications')).toHaveLength(2);
  expect(hook.result.current).toEqual({ notifications: [], error: 'network' });
});
it('joins only its private topic and rereads badge after connect and broadcast', async () => {
  answer('rpc:my_notification_unread_count',{ data:4 },{ data:100 },{ data:1 });
  const hook = await renderHook(useUnreadCount); await act(flush);
  expect(hook.result.current).toBe(4);
  expect(supabase.channel).toHaveBeenCalledWith('notifications:user-a',{ config:{ private:true } });
  await act(async () => { onStatus('SUBSCRIBED'); await flush(); });
  expect(hook.result.current).toBe(100);
  await act(async () => { onBroadcast(); await flush(); });
  expect(hook.result.current).toBe(1);
  await act(async () => { fake.emit('SIGNED_OUT',null); await flush(); });
  expect(hook.result.current).toBe(0);
});
it('hides old content on invalidation failure and ignores old account callbacks', async () => {
  answer('rpc:my_notifications',{ data:notificationFixtures() },{ error:{} },{ data:[] });
  const hook = await renderHook(useNotifications); await act(flush);
  expect(hook.result.current?.notifications).toHaveLength(5);
  const old = onBroadcast;
  await act(async () => { refreshNotifications(); await flush(); });
  expect(hook.result.current).toEqual({ notifications:[],error:'network' });
  await act(async () => { signIn('user-b'); await flush(); });
  expect(hook.result.current).toEqual({ notifications:[],error:null });
  const before = calls.length;
  await act(async () => { old(); await flush(); });
  expect(calls).toHaveLength(before);
});
