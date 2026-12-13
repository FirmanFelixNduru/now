// F6-1: committed feeds, snapshot acknowledgements, routing, retry and follow controls.
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert, AppState, StyleSheet } from 'react-native';
import NotificationsScreen from '../../app/(app)/notifications';
import * as data from '../../src/features/notifications/data';
import { describeNotification } from '../../src/features/notifications/format';
import { colors } from '../../src/theme';
import { notificationFixtures } from '../helpers/notificationFixtures';
import { fake } from '../helpers/fakeSupabase';
jest.mock('@expo/vector-icons/Ionicons', () => {
  const { createElement } = require('react'); const { View } = require('react-native');
  return { __esModule:true, default:(props:{ name:string }) => createElement(View,{ ...props,testID:`icon-${props.name}` }) };
});
let mockFocused = true;
jest.mock('expo-router',() => ({
  router:{ back:jest.fn(),replace:jest.fn(),push:jest.fn(),canGoBack:jest.fn() }, useIsFocused:() => mockFocused,
}));
jest.mock('../../src/features/notifications/data',() => ({
  useNotifications:jest.fn(), markAllRead:jest.fn(), setFollowing:jest.fn(), refreshNotifications:jest.fn(), revalidateNotificationFeed:jest.fn(), isCurrentNotificationFeed:jest.fn(),
}));
const feed = jest.mocked(data.useNotifications);
const mark = jest.mocked(data.markAllRead);
const follow = jest.mocked(data.setFollowing);
const refresh = jest.mocked(data.refreshNotifications);
const button = (name:string) => screen.getByRole('button',{ name });
const headers = () => screen.getAllByRole('header').map((node) => node.props.children);
let rows: data.AppNotification[];
let alert:jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers(); jest.setSystemTime(new Date(2026,11,11,9));
  fake.reset(); fake.emit('SIGNED_IN',{ user:{ id:'user-a' } });
  jest.clearAllMocks(); mockFocused=true; rows=notificationFixtures();
  feed.mockReturnValue({ notifications:rows,error:null });
  mark.mockResolvedValue({ error:null }); follow.mockResolvedValue({ error:null });
  jest.mocked(data.isCurrentNotificationFeed).mockReturnValue(true);
  alert=jest.spyOn(Alert,'alert').mockImplementation(() => {});
  jest.replaceProperty(AppState,'currentState','active');
});
afterEach(() => { jest.restoreAllMocks(); jest.useRealTimers(); });
it('revalidates every minute only while focused and active, and stops on unmount', async () => {
  const revalidate = jest.mocked(data.revalidateNotificationFeed);
  const view = await render(<NotificationsScreen />);
  await act(async () => jest.advanceTimersByTimeAsync(59_999));
  expect(revalidate).not.toHaveBeenCalled();
  await act(async () => jest.advanceTimersByTimeAsync(1));
  expect(revalidate).toHaveBeenCalledTimes(1);
  jest.replaceProperty(AppState, 'currentState', 'background');
  await act(async () => jest.advanceTimersByTimeAsync(120_000));
  expect(revalidate).toHaveBeenCalledTimes(1);
  jest.replaceProperty(AppState, 'currentState', 'active');
  mockFocused = false; await view.rerender(<NotificationsScreen />);
  await act(async () => jest.advanceTimersByTimeAsync(120_000));
  expect(revalidate).toHaveBeenCalledTimes(1);
  mockFocused = true; await view.rerender(<NotificationsScreen />);
  await act(async () => jest.advanceTimersByTimeAsync(60_000));
  expect(revalidate).toHaveBeenCalledTimes(2);
  await view.unmount();
  await act(async () => jest.advanceTimersByTimeAsync(120_000));
  expect(revalidate).toHaveBeenCalledTimes(2);
});
it('keeps title and accessible back button for deep links', async () => {
  await render(<NotificationsScreen />);
  expect(StyleSheet.flatten(button('Kembali').props.style).minHeight).toBeGreaterThanOrEqual(44);
  expect(screen.getByRole('header',{ name:'Notifikasi' })).toBeTruthy();
  jest.mocked(router.canGoBack).mockReturnValue(false);
  await fireEvent.press(button('Kembali')); expect(router.replace).toHaveBeenCalledWith('/');
  jest.mocked(router.canGoBack).mockReturnValue(true);
  await fireEvent.press(button('Kembali')); expect(router.back).toHaveBeenCalled();
});
it('shows unread before calendar sections and acknowledges concrete event snapshot once', async () => {
  const view=await render(<NotificationsScreen />);
  expect(headers()).toEqual(['Notifikasi','Belum dibaca','Kemarin']);
  expect(mark).toHaveBeenCalledWith(['event-n1','event-n2','event-n3'],expect.any(Function));
  expect(mark).toHaveBeenCalledTimes(1);
  rows=rows.map((row) => ({ ...row,read:true,unreadEventIds:[] }));
  feed.mockReturnValue({ notifications:rows,error:null });
  await view.rerender(<NotificationsScreen />);
  expect(headers()).toEqual(['Notifikasi','Belum dibaca','Kemarin']);
  expect(mark).toHaveBeenCalledTimes(1);
});
it('acknowledges new event ids in an existing display group after next render', async () => {
  const view=await render(<NotificationsScreen />);
  feed.mockReturnValue({ notifications:[{ ...rows[0],unreadEventIds:['event-new'] }],error:null });
  await view.rerender(<NotificationsScreen />);
  expect(mark).toHaveBeenLastCalledWith(['event-new'],expect.any(Function));
  expect(headers()).toEqual(['Notifikasi','Belum dibaca']);
});
it('does not acknowledge an inactive screen or unverified feed', async () => {
  mockFocused=false;
  const view=await render(<NotificationsScreen />); expect(mark).not.toHaveBeenCalled();
  mockFocused=true; jest.mocked(data.isCurrentNotificationFeed).mockReturnValue(false);
  await view.rerender(<NotificationsScreen />); expect(mark).not.toHaveBeenCalled();
});
it('does not acknowledge while application is in background', async () => {
  jest.replaceProperty(AppState,'currentState','background');
  await render(<NotificationsScreen />); expect(mark).not.toHaveBeenCalled();
});
it('retains content on ack failure and retries only a new verified feed', async () => {
  mark.mockResolvedValue({ error:'network' });
  const view=await render(<NotificationsScreen />);
  expect(screen.getByRole('button',{ name:/raka.run menyukai/ })).toBeTruthy();
  expect(mark).toHaveBeenCalledTimes(1); expect(alert).not.toHaveBeenCalled();
  feed.mockReturnValue({ notifications:rows,error:null });
  await view.rerender(<NotificationsScreen />); expect(mark).toHaveBeenCalledTimes(2);
});
it('routes like/reply to post and follow to actor profile with separate follow action', async () => {
  await render(<NotificationsScreen />);
  for (const [pattern,target] of [[/raka.run menyukai/,'/post/post-n1'],[/bima.lift membalas/,'/post/post-n3'],[/sari.yoga mulai/,'/user/sari.yoga']] as const) {
    await fireEvent.press(screen.getByRole('button',{ name:pattern }));
    expect(router.push).toHaveBeenLastCalledWith(target);
  }
  jest.mocked(router.push).mockClear();
  await fireEvent.press(button('Ikuti balik sari.yoga'));
  expect(follow).toHaveBeenCalledWith('actor-n2',true); expect(router.push).not.toHaveBeenCalled();
});
it('exposes one complete spoken label per row and hides decorative icons and avatars', async () => {
  await render(<NotificationsScreen />);
  const labels = [
    'Belum dibaca. raka.run menyukai utasmu. 5 menit lalu',
    'Belum dibaca. sari.yoga mulai mengikutimu. 20 menit lalu',
    'Belum dibaca. bima.lift membalas: "Pace-nya stabil, mantap!" 1 jam lalu',
    'maya.swim dan 4 lainnya menyukai utasmu. 14 jam lalu',
    'andi.cycling mulai mengikutimu. 15 jam lalu',
  ];
  const spoken = screen.container.queryAll((node) => / lalu$/.test(String(node.props.accessibilityLabel)));
  expect(spoken.map((node) => node.props.accessibilityLabel)).toEqual(labels);
  for (const label of labels) {
    const row = screen.getByRole('button', { name: label });
    expect(row.props.accessibilityHint).toBe(label.includes('mengikutimu') ? 'Buka profil' : 'Buka utas');
    // The sibling follow action stays independently reachable by a screen reader.
    expect(row.parent!.props.accessible).not.toBe(true);
  }
  const icons = screen.container.queryAll((node) => String(node.props.testID).startsWith('icon-'));
  expect(icons.map((node) => node.props.testID)).toEqual([
    'icon-chevron-back', 'icon-heart', 'icon-chatbubble', 'icon-heart-outline',
  ]);
  for (const icon of icons) {
    expect(icon.props.accessible).toBe(false);
    expect(icon.props.importantForAccessibility).toBe('no');
  }
  for (const initial of ['R', 'S', 'B', 'M', 'A']) {
    expect(screen.queryByText(initial)).toBeNull();
    const letter = screen.getByText(initial, { includeHiddenElements: true });
    expect(StyleSheet.flatten(letter.parent!.props.style)).toMatchObject({ width: 44, height: 44 });
  }
});
it('toggles follow and unfollow from the verified server state', async () => {
  const view = await render(<NotificationsScreen />);
  await fireEvent.press(button('Ikuti balik sari.yoga'));
  expect(follow).toHaveBeenLastCalledWith('actor-n2', true);
  feed.mockReturnValue({ notifications: rows.map((row) => row.id === 'n2' ? { ...row, followingActor: true } : row), error: null });
  await view.rerender(<NotificationsScreen />);
  expect(StyleSheet.flatten(button('Mengikuti sari.yoga').props.style).borderColor).toBe(colors.border);
  await fireEvent.press(button('Mengikuti sari.yoga'));
  expect(follow).toHaveBeenLastCalledWith('actor-n2', false);
  feed.mockReturnValue({ notifications: rows, error: null });
  await view.rerender(<NotificationsScreen />);
  expect(button('Ikuti balik sari.yoga')).toBeTruthy();
  expect(button('Mengikuti andi.cycling')).toBeTruthy();
  expect(alert).not.toHaveBeenCalled();
});
it('renders full story text as plain text without a story or DM target', async () => {
  const excerpt='<b>story</b> https://invalid.invalid ' + 's'.repeat(464);
  const story={ ...rows[2],kind:'story_reply' as const,postId:null,excerpt };
  feed.mockReturnValue({ notifications:[story],error:null });
  await render(<NotificationsScreen />);
  const label=screen.getByLabelText(`Belum dibaca. ${describeNotification(story)} 1 jam lalu`);
  expect(label.type).toBe('Text'); expect(label.props.numberOfLines).toBeUndefined();
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getAllByRole('button')).toHaveLength(1);
  expect(describeNotification(story)).toContain('membalas story-mu');
});
it.each([false, true])('keeps follow state and alerts when mutation fails (following: %s)', async (followingActor) => {
  feed.mockReturnValue({ notifications: [{ ...rows[1], followingActor }], error: null });
  const label = `${followingActor ? 'Mengikuti' : 'Ikuti balik'} sari.yoga`;
  follow.mockResolvedValue({ error:'network' }); await render(<NotificationsScreen />);
  await fireEvent.press(button(label));
  expect(follow).toHaveBeenLastCalledWith('actor-n2', !followingActor);
  expect(button(label).props.accessibilityState.busy).toBe(false);
  expect(alert).toHaveBeenCalledWith('Notifikasi','Belum bisa diperbarui. Coba lagi.');
});
it('blocks repeated follow requests while pending and clears busy on success', async () => {
  let resolve=(_value:{ error:null }) => {};
  follow.mockReturnValue(new Promise((done) => { resolve=done; }));
  const view=await render(<NotificationsScreen />);
  await userEvent.press(button('Ikuti balik sari.yoga'));
  expect(button('Ikuti balik sari.yoga').props.accessibilityState.busy).toBe(true);
  await userEvent.press(button('Ikuti balik sari.yoga')); expect(follow).toHaveBeenCalledTimes(1);
  await act(async () => resolve({ error:null }));
  feed.mockReturnValue({ notifications:rows.map((row) => row.id==='n2' ? { ...row,followingActor:true }:row),error:null });
  await view.rerender(<NotificationsScreen />);
  expect(button('Mengikuti sari.yoga').props.accessibilityState.busy).toBe(false);
});
it('provides a spinner, empty state and retry without acknowledging failures', async () => {
  feed.mockReturnValue(null); const view=await render(<NotificationsScreen />);
  expect(screen.getByLabelText('Memuat notifikasi')).toBeTruthy(); expect(mark).not.toHaveBeenCalled();
  feed.mockReturnValue({ notifications:[],error:null }); await view.rerender(<NotificationsScreen />);
  expect(screen.getByText('Belum ada notifikasi.')).toBeTruthy();
  feed.mockReturnValue({ notifications:[],error:'network' }); await view.rerender(<NotificationsScreen />);
  expect(screen.getByText('Notifikasi belum bisa dimuat.').props.accessibilityLiveRegion).toBe('polite');
  refresh.mockClear(); await fireEvent.press(button('Coba lagi')); expect(refresh).toHaveBeenCalledTimes(1);
  expect(mark).not.toHaveBeenCalled();
});
it('keeps unread monochrome styling and unrestricted font scaling', async () => {
  await render(<NotificationsScreen />);
  const content=screen.getByRole('button',{ name:/raka.run menyukai/ });
  expect(StyleSheet.flatten(content.parent!.props.style).backgroundColor).toBe(colors.surface);
  const texts=screen.container.queryAll((node) => node.type==='Text');
  expect(texts.some((node) => node.props.allowFontScaling===false)).toBe(false);
  expect(texts.some((node) => StyleSheet.flatten(node.props.style)?.maxHeight)).toBe(false);
});
