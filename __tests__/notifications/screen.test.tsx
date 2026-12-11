// F2-2 acceptance criterion 6 (docs/contracts/F2-2.md, section 8.1). It also covers what Jest can
// show of font scaling and TalkBack (section 4.7): roles, labels, hidden decoration and sizes.
import { act, fireEvent, render, screen, userEvent } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert, StyleSheet, Text } from 'react-native';

import NotificationsScreen from '../../app/(app)/notifications';
import * as data from '../../src/features/notifications/data';
import { colors, typography } from '../../src/theme';
import { fake } from '../helpers/fakeSupabase';

jest.mock('@expo/vector-icons/Ionicons', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: { name: string }) =>
      createElement(View, { ...props, testID: `icon-${props.name}` }),
  };
});

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
}));

jest.mock('../../src/features/notifications/data', () => {
  const actual = jest.requireActual('../../src/features/notifications/data');
  return {
    ...actual,
    fetchNotifications: jest.fn(),
    markAllRead: jest.fn(),
    setFollowing: jest.fn(),
  };
});

const actual = jest.requireActual<typeof data>('../../src/features/notifications/data');
const fetchNotifications = jest.mocked(data.fetchNotifications);
const markAllRead = jest.mocked(data.markAllRead);
const setFollowing = jest.mocked(data.setFollowing);

const LABELS = [
  'Belum dibaca. raka.run menyukai utasmu. 5 menit lalu',
  'Belum dibaca. sari.yoga mulai mengikutimu. 20 menit lalu',
  'Belum dibaca. bima.lift membalas: "Pace-nya stabil, mantap!" 1 jam lalu',
  'maya.swim dan 4 lainnya menyukai utasmu. 14 jam lalu',
  'andi.cycling mulai mengikutimu. 15 jam lalu',
];

type Node = typeof screen.container;
type Result = Awaited<ReturnType<typeof data.fetchNotifications>>;

const nodes = (match: (node: Node) => boolean) => screen.container.queryAll(match);
const style = (node: Node) => StyleSheet.flatten(node.props.style) ?? {};
const textOf = (node: Node) => [node.props.children].flat().join('');
const icons = () => nodes((node) => String(node.props.testID).startsWith('icon-'));
const iconNames = () => icons().map((icon) => String(icon.props.testID).slice(5));
const button = (name: string) => screen.getByRole('button', { name });
const headers = () => screen.getAllByRole('header').map(textOf);

function rowOf(label: string): Node {
  let current = screen.getByLabelText(label).parent;
  while (current && style(current).backgroundColor === undefined) current = current.parent;
  if (!current) throw new Error('no row');
  return current;
}

// Stands in for the Beranda badge.
function Badge() {
  return <Text testID="badge">{data.useUnreadCount()}</Text>;
}
const badge = () => textOf(screen.getByTestId('badge'));

const open = () =>
  render(
    <>
      <NotificationsScreen />
      <Badge />
    </>,
  );

let account = 0;
let alert: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 11, 9, 0));
  fake.reset();
  // A new account per test, so each one starts from the initial store.
  fake.emit('SIGNED_IN', { user: { id: `user-${(account += 1)}` } });
  jest.clearAllMocks();
  fetchNotifications.mockReset().mockImplementation(actual.fetchNotifications);
  markAllRead.mockReset().mockImplementation(actual.markAllRead);
  setFollowing.mockReset().mockImplementation(actual.setFollowing);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('header', () => {
  it('has the title and a 44 point "Kembali" button', async () => {
    await open();

    const title = screen.getByRole('header', { name: 'Notifikasi' });
    expect(style(title)).toMatchObject({ fontWeight: '800', fontSize: 22 });
    const back = button('Kembali');
    expect(style(back).minWidth).toBeGreaterThanOrEqual(44);
    expect(style(back).minHeight).toBeGreaterThanOrEqual(44);
  });

  it.each([
    [true, 1, 0],
    [false, 0, 1],
  ])('goes back (history: %s)', async (canGoBack, backs, replaces) => {
    jest.mocked(router.canGoBack).mockReturnValue(canGoBack);
    await open();

    await fireEvent.press(button('Kembali'));

    expect(router.back).toHaveBeenCalledTimes(backs);
    expect(router.replace).toHaveBeenCalledTimes(replaces);
    if (replaces) expect(router.replace).toHaveBeenCalledWith('/');
  });
});

describe('list', () => {
  it('shows "Belum dibaca" then "Kemarin" in the section style', async () => {
    await open();

    expect(headers()).toEqual(['Notifikasi', 'Belum dibaca', 'Kemarin']);
    expect(screen.queryByText('Hari ini')).toBeNull();
    for (const name of ['Belum dibaca', 'Kemarin']) {
      expect(style(screen.getByRole('header', { name }))).toMatchObject({
        ...typography.sectionTitle,
        color: colors.text,
      });
    }
  });

  it('reads each row as one sentence with its age, in order', async () => {
    await open();

    const spoken = nodes((node) => / lalu$/.test(String(node.props.accessibilityLabel)));
    expect(spoken.map((node) => node.props.accessibilityLabel)).toEqual(LABELS);
    for (const node of spoken) {
      // A single text element, never cut off.
      expect(node.type).toBe('Text');
      expect(node.props.numberOfLines).toBeUndefined();
    }
    expect(style(screen.getByText('5 mnt')).color).toBe(colors.textMuted);
    expect(style(screen.getByText('raka.run')).fontWeight).toBe('700');
  });

  it('marks unread rows by background and filled icon, and hides the decoration', async () => {
    await open();

    expect(LABELS.map((label) => style(rowOf(label)).backgroundColor)).toEqual([
      colors.surface,
      colors.surface,
      colors.surface,
      colors.background,
      colors.background,
    ]);
    expect(iconNames()).toEqual(['chevron-back', 'heart', 'chatbubble', 'heart-outline']);
    for (const icon of icons()) {
      expect(icon.props.accessible).toBe(false);
      expect(icon.props.importantForAccessibility).toBe('no');
    }
    // Avatars: 44 point circles with an initial, hidden from the screen reader.
    for (const initial of ['R', 'S', 'B', 'M', 'A']) {
      const letter = screen.getByText(initial, { includeHiddenElements: true });
      expect(style(letter.parent!)).toMatchObject({ width: 44, height: 44 });
      expect(screen.queryByText(initial)).toBeNull();
    }
  });

  it('has only "Kembali" and the two follow buttons; rows are not pressable', async () => {
    await open();

    expect(screen.getAllByRole('button').map((node) => node.props.accessibilityLabel)).toEqual([
      'Kembali',
      'Ikuti balik sari.yoga',
      'Mengikuti andi.cycling',
    ]);
    for (const label of LABELS) {
      const row = rowOf(label);
      expect(row.props.accessibilityRole).toBeUndefined();
      expect(row.props.onClick ?? row.props.onPress).toBeUndefined();
      // Not grouped, so TalkBack can still reach the follow button inside.
      expect(row.props.accessible).not.toBe(true);
    }
    expect(screen.getByText('Ikuti balik')).toBeTruthy();
    expect(style(button('Ikuti balik sari.yoga'))).toMatchObject({
      minHeight: 44,
      backgroundColor: colors.primary,
    });
    expect(screen.getByText('Mengikuti')).toBeTruthy();
    expect(style(button('Mengikuti andi.cycling'))).toMatchObject({
      minHeight: 44,
      backgroundColor: colors.background,
      borderColor: colors.border,
    });
  });

  it('adds no font scale limit beyond the avatar initial, and no fixed text height', async () => {
    await open();

    const capped = nodes((node) => node.props.maxFontSizeMultiplier !== undefined);
    expect(capped.map(textOf)).toEqual(['R', 'S', 'B', 'M', 'A']);
    expect(nodes((node) => node.props.allowFontScaling === false)).toEqual([]);
    for (const node of nodes((candidate) => candidate.type === 'Text')) {
      expect(style(node).height).toBeUndefined();
      expect(style(node).maxHeight).toBeUndefined();
    }
  });

  it('renders markup and links in a reply as plain text', async () => {
    const excerpt = '<b>x</b> [klik](https://invalid.invalid)';
    const base = await actual.fetchNotifications();
    fetchNotifications.mockResolvedValue({
      notifications: [{ ...base.notifications[2], excerpt }],
      error: null,
    });

    await open();

    const row = screen.getByLabelText(`Belum dibaca. bima.lift membalas: "${excerpt}" 1 jam lalu`);
    expect(row.queryAll((node) => node.props.onPress !== undefined)).toEqual([]);
    expect(screen.queryByRole('link')).toBeNull();
  });
});

describe('follow back', () => {
  it('toggles both ways', async () => {
    await open();

    await fireEvent.press(button('Ikuti balik sari.yoga'));
    expect(setFollowing).toHaveBeenLastCalledWith('n2', true);
    expect(style(button('Mengikuti sari.yoga')).borderColor).toBe(colors.border);

    await fireEvent.press(button('Mengikuti sari.yoga'));
    expect(setFollowing).toHaveBeenLastCalledWith('n2', false);
    expect(button('Ikuti balik sari.yoga')).toBeTruthy();
    expect(button('Mengikuti andi.cycling')).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
  });

  it('is busy while waiting and ignores a second press', async () => {
    let resolve = () => {};
    setFollowing.mockReturnValue(new Promise((done) => (resolve = () => done({ error: null }))));
    await open();

    // userEvent, not fireEvent: fireEvent would call Button's own onPress even while it is busy.
    await userEvent.press(button('Ikuti balik sari.yoga'));
    expect(button('Ikuti balik sari.yoga').props.accessibilityState).toMatchObject({ busy: true });
    await userEvent.press(button('Ikuti balik sari.yoga'));
    expect(setFollowing).toHaveBeenCalledTimes(1);
    expect(button('Mengikuti andi.cycling').props.accessibilityState).toMatchObject({
      busy: false,
    });

    await act(async () => resolve());
    expect(button('Mengikuti sari.yoga').props.accessibilityState).toMatchObject({ busy: false });
    // The same kind of press does get through once the button is idle.
    await userEvent.press(button('Mengikuti sari.yoga'));
    expect(setFollowing).toHaveBeenCalledTimes(2);
  });

  it('keeps the old state and says so when it fails', async () => {
    setFollowing.mockResolvedValue({ error: 'network' });
    await open();

    await fireEvent.press(button('Ikuti balik sari.yoga'));

    expect(button('Ikuti balik sari.yoga').props.accessibilityState).toMatchObject({
      busy: false,
    });
    expect(alert.mock.calls).toEqual([['Notifikasi', 'Belum bisa diperbarui. Coba lagi.']]);
  });
});

describe('reading', () => {
  it('clears the badge at once, then shows "Hari ini" on the next visit', async () => {
    const view = await open();

    expect(markAllRead).toHaveBeenCalledTimes(1);
    expect(badge()).toBe('0');
    expect(headers()).toEqual(['Notifikasi', 'Belum dibaca', 'Kemarin']);

    // A re-render during the visit keeps the rows where they are.
    await fireEvent.press(button('Ikuti balik sari.yoga'));
    expect(headers()).toEqual(['Notifikasi', 'Belum dibaca', 'Kemarin']);
    expect(screen.getAllByLabelText(/^Belum dibaca\./)).toHaveLength(3);

    await view.unmount();
    await open();

    expect(headers()).toEqual(['Notifikasi', 'Hari ini', 'Kemarin']);
    expect(screen.queryByLabelText(/^Belum dibaca\./)).toBeNull();
    expect(iconNames()).toEqual([
      'chevron-back',
      'heart-outline',
      'chatbubble-outline',
      'heart-outline',
    ]);
    expect(button('Mengikuti sari.yoga')).toBeTruthy();
  });

  it('keeps the list when marking as read fails', async () => {
    markAllRead.mockResolvedValue({ error: 'network' });

    await open();

    expect(badge()).toBe('3');
    expect(screen.getByLabelText(LABELS[0])).toBeTruthy();
    expect(alert).not.toHaveBeenCalled();
  });

  it('does not mark anything when the screen is left before the list arrives', async () => {
    let resolve = (_result: Result) => {};
    fetchNotifications.mockReturnValue(new Promise<Result>((done) => (resolve = done)));
    const view = await open();
    await view.unmount();

    const loaded = await actual.fetchNotifications();
    await act(async () => resolve(loaded));

    expect(markAllRead).not.toHaveBeenCalled();
  });
});

describe('states', () => {
  it('shows a labelled spinner under the header while loading', async () => {
    fetchNotifications.mockReturnValue(new Promise<Result>(() => {}));

    await open();

    expect(screen.getByLabelText('Memuat notifikasi').props.accessible).toBe(true);
    expect(screen.getByRole('header', { name: 'Notifikasi' })).toBeTruthy();
    expect(markAllRead).not.toHaveBeenCalled();
  });

  it('says so when there is nothing', async () => {
    fetchNotifications.mockResolvedValue({ notifications: [], error: null });

    await open();

    expect(screen.getByText('Belum ada notifikasi.')).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Notifikasi' })).toBeTruthy();
    expect(screen.queryByLabelText('Memuat notifikasi')).toBeNull();
  });

  it('shows the error and loads again on "Coba lagi"', async () => {
    fetchNotifications.mockResolvedValueOnce({ notifications: [], error: 'network' });
    await open();

    const message = screen.getByText('Notifikasi belum bisa dimuat.');
    expect(message.props.accessibilityLiveRegion).toBe('polite');
    expect(screen.getByRole('header', { name: 'Notifikasi' })).toBeTruthy();
    expect(iconNames()).toEqual(['chevron-back', 'alert-circle']);
    expect(icons()[1].props.accessible).toBe(false);
    expect(markAllRead).not.toHaveBeenCalled();

    let resolve = (_result: Result) => {};
    fetchNotifications.mockReturnValueOnce(new Promise<Result>((done) => (resolve = done)));
    await fireEvent.press(button('Coba lagi'));

    expect(fetchNotifications).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Memuat notifikasi')).toBeTruthy();

    const loaded = await actual.fetchNotifications();
    await act(async () => resolve(loaded));

    expect(screen.getByLabelText(LABELS[0])).toBeTruthy();
    expect(markAllRead).toHaveBeenCalledTimes(1);
  });

  it('shows the error, not data, without a session', async () => {
    fake.emit('SIGNED_OUT', null);

    await open();

    expect(screen.getByText('Notifikasi belum bisa dimuat.')).toBeTruthy();
    expect(screen.queryByText('raka.run')).toBeNull();
    expect(badge()).toBe('0');
  });
});
