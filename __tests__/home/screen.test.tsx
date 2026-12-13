// F2-1 acceptance criterion 4 (docs/contracts/F2-1.md, section 9.1). It also covers what Jest can
// show of criteria 12 and 13: font scale limits, heights, roles and screen reader labels.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, StyleSheet } from 'react-native';
import { router } from 'expo-router';

import Beranda from '../../app/(app)/(tabs)/index';
import * as data from '../../src/features/home/data';
import * as notifications from '../../src/features/notifications/data';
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

jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]) }));

jest.mock('../../src/features/notifications/data', () => {
  const actual = jest.requireActual('../../src/features/notifications/data');
  return { ...actual, useUnreadCount: jest.fn() };
});

jest.mock('../../src/features/home/data', () => {
  const actual = jest.requireActual('../../src/features/home/data');
  return { ...actual, fetchInstructors: jest.fn(actual.fetchInstructors) };
});

const actual = jest.requireActual<typeof data>('../../src/features/home/data');
const fetchInstructors = jest.mocked(data.fetchInstructors);
const unread = jest.mocked(notifications.useUnreadCount);

const FEATURED = 'Instruktur · Coach, Nizar Monza, Lari, Pelatih Lari Level 1';
const SMALL = ['Instruktur Sari, Yoga', 'Instruktur Bima, Gym', 'Instruktur Maya, Renang'];

type Node = typeof screen.container;
type Result = Awaited<ReturnType<typeof data.fetchInstructors>>;

const at = (hour: number) => jest.setSystemTime(new Date(2026, 11, 11, hour, 0));
const header = (name: string) => screen.getByRole('header', { name });
const nodes = (match: (node: Node) => boolean) => screen.container.queryAll(match);
const texts = () => nodes((node) => node.type === 'Text');
const icons = () => nodes((node) => String(node.props.testID).startsWith('icon-'));
const textOf = (node: Node) => [node.props.children].flat().join('');
const style = (node: Node) => StyleSheet.flatten(node.props.style) ?? {};

function ancestor(node: Node, match: (candidate: Node) => boolean): Node {
  let current = node.parent;
  while (current && !match(current)) current = current.parent;
  if (!current) throw new Error('no matching ancestor');
  return current;
}
const cardOf = (label: string) =>
  ancestor(screen.getByLabelText(label), (node) => style(node).backgroundImage !== undefined);

async function instructorsResult(change: (instructors: data.Instructor[]) => Partial<Result>) {
  const base = await actual.fetchInstructors();
  return { ...base, ...change(base.instructors) };
}

beforeEach(() => {
  jest.useFakeTimers();
  at(9);
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: 'user-a' } });
  fetchInstructors.mockReset().mockImplementation(actual.fetchInstructors);
  unread.mockReset().mockReturnValue(3);
  jest.mocked(router.push).mockReset();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

describe('greeting', () => {
  it.each([
    [9, 'Morning'],
    [14, 'Afternoon'],
    [20, 'Evening'],
  ])('at %i:00 greets with Good %s and the first name', async (hour, part) => {
    at(hour);

    await render(<Beranda />);

    expect(header(`Good ${part}, Dina`)).toBeTruthy();
    expect(screen.getByText(`Good\n${part},`, { normalizer: (text) => text })).toBeTruthy();
    expect(screen.getByText('Dina.')).toBeTruthy();
    expect(screen.queryByText(/Run/)).toBeNull();
    // One screen reader stop, announced as a heading.
    expect(header(`Good ${part}, Dina`).props.accessible).toBe(true);
    expect(screen.getAllByRole('header')).toHaveLength(1);
  }, 30_000);

  it('leaves a blank name line while loading, then fills it', async () => {
    const release = fake.hold('profiles');
    await render(<Beranda />);

    expect(header('Good Morning')).toBeTruthy();
    expect(texts().map(textOf).slice(0, 2)).toEqual(['Good\nMorning,', ' ']);

    await act(async () => release());

    expect(header('Good Morning, Dina')).toBeTruthy();
  });

  it('drops the name and shows no error when the profile cannot be read', async () => {
    fake.nextError('profiles', { data: null, error: { message: 'offline' }, status: 0 });

    await render(<Beranda />);

    expect(header('Good Morning')).toBeTruthy();
    expect(texts().map(textOf)[0]).toBe('Good\nMorning.');
    expect(screen.queryByText(/belum bisa|tidak dapat|coba lagi/i)).toBeNull();
    expect(screen.getByLabelText(FEATURED)).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });

  it('keeps a 50 character name whole in the label and limits it to two lines', async () => {
    const name = 'A'.repeat(50);
    fake.nextError('profiles', { data: { display_name: name } });

    await render(<Beranda />);

    expect(header(`Good Morning, ${name}`)).toBeTruthy();
    expect(screen.getByText(`${name}.`).props.numberOfLines).toBe(2);
  });
});

describe('instructor cards', () => {
  it('shows one big card and three small ones without their certification', async () => {
    await render(<Beranda />);

    for (const label of [FEATURED, ...SMALL]) {
      const group = screen.getByLabelText(label);
      expect(group.props.accessible).toBe(true);
      // One screen reader stop per card: nothing inside is focusable on its own.
      expect(group.queryAll((node) => node !== group && node.props.accessible === true)).toEqual([]);
    }
    for (const text of ['Instruktur · Coach', 'Nizar Monza', 'Lari · Pelatih Lari Level 1']) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    for (const text of [
      /Instruktur Yoga 200 Jam/,
      /Personal Trainer Level 2/,
      /Pelatih Renang Level 1/,
    ]) {
      expect(screen.queryByText(text)).toBeNull();
    }
    // First name on its own line, as in FINAL 1.
    // The default text matcher folds the line break into a space; the prop shows it.
    expect(screen.getByText('Nizar Monza').props.children).toBe('Nizar\nMonza');
    expect(screen.getByText('Nizar Monza').props.numberOfLines).toBe(4);
    expect(screen.getByText('Sari').props.numberOfLines).toBe(2);
  });

  it('has no pressable card, chip or account label pill', async () => {
    await render(<Beranda />);

    // The notification bell is the only button, so no card or chip is one.
    expect(screen.getAllByRole('button')).toHaveLength(1);
    for (const label of [FEATURED, ...SMALL]) {
      const card = cardOf(label);
      expect(card.props.accessibilityRole).toBeUndefined();
      expect(card.props.onClick ?? card.props.onPress).toBeUndefined();
      expect(card.queryAll((node) => node.props.accessibilityRole === 'button')).toEqual([]);
    }
    // Only the bell: no card or chip draws an icon.
    expect(icons().map((icon) => icon.props.testID)).toEqual(['icon-notifications-outline']);
    expect(screen.queryByText('Coach')).toBeNull();
    expect(screen.queryByText('Partner')).toBeNull();
  });

  it('uses the FINAL 1 sizes and gradients', async () => {
    await render(<Beranda />);

    const featured = style(cardOf(FEATURED));
    expect(featured).toMatchObject({
      borderRadius: 24,
      minHeight: 360,
      backgroundImage: 'linear-gradient(149deg, #FDBA74, #F97316)',
    });
    expect(featured.height).toBeUndefined();
    expect(featured.width).toBeUndefined();
    for (const label of SMALL) {
      const small = style(cardOf(label));
      expect(small).toMatchObject({
        width: 150,
        minHeight: 130,
        borderRadius: 16,
        backgroundImage: 'linear-gradient(153deg, #FDBA74, #F97316)',
      });
      expect(small.height).toBeUndefined();
    }
    const row = ancestor(cardOf(SMALL[0]), (node) => node.props.horizontal === true);
    expect(row.type).toMatch(/ScrollView/);
    expect(row.props.showsHorizontalScrollIndicator).toBe(false);
    // The big card is not part of the sideways row.
    expect(row.queryAll((node) => node.props.accessibilityLabel === FEATURED)).toEqual([]);
  });

  it('caps the font scale of the poster texts only', async () => {
    await render(<Beranda />);

    const capped = texts().filter((node) => node.props.maxFontSizeMultiplier !== undefined);
    expect(capped.map(textOf)).toEqual(['Good\nMorning,', 'Dina.', '3', 'Nizar\nMonza']);
    capped.forEach((node) => expect(node.props.maxFontSizeMultiplier).toBe(1.5));
    expect(nodes((node) => node.props.allowFontScaling === false)).toEqual([]);
  });

  it('shows a labelled spinner while loading', async () => {
    fetchInstructors.mockReturnValue(new Promise<Result>(() => {}));

    await render(<Beranda />);

    expect(screen.getByLabelText('Memuat instruktur').props.accessible).toBe(true);
    expect(screen.queryByLabelText(FEATURED)).toBeNull();
    expect(screen.queryByText('Belum ada instruktur.')).toBeNull();
  });

  it('says so when there is no instructor', async () => {
    fetchInstructors.mockResolvedValue(await instructorsResult(() => ({ instructors: [] })));

    await render(<Beranda />);

    expect(screen.getByText('Belum ada instruktur.')).toBeTruthy();
    expect(screen.queryByLabelText(/^Instruktur/)).toBeNull();
    expect(screen.queryByLabelText('Memuat instruktur')).toBeNull();
  });

  it('shows only the big card for a single instructor', async () => {
    fetchInstructors.mockResolvedValue(
      await instructorsResult((all) => ({ instructors: all.slice(0, 1) })),
    );

    await render(<Beranda />);

    expect(screen.getByLabelText(FEATURED)).toBeTruthy();
    expect(screen.getAllByLabelText(/^Instruktur/)).toHaveLength(1);
    expect(nodes((node) => node.props.horizontal === true)).toEqual([]);
  });

  it('names a Partner label in the big card', async () => {
    fetchInstructors.mockResolvedValue(
      await instructorsResult((all) => ({
        instructors: [{ ...all[0], labels: ['coach', 'partner'] }],
      })),
    );

    await render(<Beranda />);

    expect(screen.getByText('Instruktur · Coach · Partner')).toBeTruthy();
    expect(
      screen.getByLabelText(
        'Instruktur · Coach · Partner, Nizar Monza, Lari, Pelatih Lari Level 1',
      ),
    ).toBeTruthy();
  });

  it('shows the error and loads again on "Coba lagi"', async () => {
    fetchInstructors.mockResolvedValueOnce({ instructors: [], error: 'network' });
    await render(<Beranda />);

    const message = screen.getByText('Instruktur belum bisa dimuat.');
    expect(message.props.accessibilityLiveRegion).toBe('polite');
    expect(icons().map((icon) => [icon.props.testID, icon.props.accessible])).toEqual([
      ['icon-notifications-outline', false],
      ['icon-alert-circle', false],
    ]);
    const retry = screen.getByRole('button', { name: 'Coba lagi' });
    expect(style(retry).minHeight).toBeGreaterThanOrEqual(44);

    let resolve = (_result: Result) => {};
    fetchInstructors.mockReturnValueOnce(new Promise<Result>((done) => (resolve = done)));
    await fireEvent.press(retry);

    expect(fetchInstructors).toHaveBeenCalledTimes(2);
    expect(screen.getByLabelText('Memuat instruktur')).toBeTruthy();
    expect(screen.queryByText('Instruktur belum bisa dimuat.')).toBeNull();

    const loaded = await actual.fetchInstructors();
    await act(async () => resolve(loaded));

    expect(screen.getByLabelText(FEATURED)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Coba lagi' })).toBeNull();
  });
});

describe('notification bell', () => {
  it('marks the unread count with a number and opens the notification list', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await render(<Beranda />);

    const bell = screen.getByRole('button', { name: 'Notifikasi, 3 belum dibaca' });
    // A number, so the unread mark does not rely on colour.
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.queryByText('Notifikasi (3)')).toBeNull();
    expect(style(bell)).toMatchObject({ minWidth: 48, minHeight: 48, position: 'absolute', top: 0, right: 0 });

    await fireEvent.press(bell);

    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith('/notifications');
    expect(alert).not.toHaveBeenCalled();
  });

  it('drops the mark when nothing is unread', async () => {
    unread.mockReturnValue(0);

    await render(<Beranda />);

    expect(screen.getByRole('button', { name: 'Notifikasi' })).toBeTruthy();
    expect(screen.queryByText('0')).toBeNull();
  });

  it.each([
    [99, '99'],
    [100, '99+'],
  ])('shows %i unread as "%s" and keeps the real number in the label', async (count, text) => {
    unread.mockReturnValue(count);

    await render(<Beranda />);

    expect(screen.getByRole('button', { name: `Notifikasi, ${count} belum dibaca` })).toBeTruthy();
    expect(screen.getByText(text)).toBeTruthy();
  });
});
