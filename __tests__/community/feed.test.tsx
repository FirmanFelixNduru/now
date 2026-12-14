// F3-1 acceptance criterion 5.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { Alert } from 'react-native';

import Community from '../../app/(app)/(tabs)/community';
import * as data from '../../src/features/community/data';
import { fake } from '../helpers/fakeSupabase';

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));

jest.mock('../../src/features/community/data', () => {
  const actual = jest.requireActual('../helpers/fakeCommunity');
  return { ...actual, fetchFeed: jest.fn(), setLiked: jest.fn() };
});

const actual = jest.requireActual<typeof data>('../helpers/fakeCommunity');
const fetchFeed = jest.mocked(data.fetchFeed);
const setLiked = jest.mocked(data.setLiked);
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const hidden = { includeHiddenElements: true };

let account = 0;
let alert: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 11, 9, 0));
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: `feed-${++account}` } });
  fetchFeed.mockReset().mockImplementation(actual.fetchFeed);
  setLiked.mockReset().mockImplementation(actual.setLiked);
  jest.mocked(router.push).mockReset();
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function open() {
  await render(<Community />);
  await act(async () => {});
}

it('shows the headings, three cards and media tiles', async () => {
  await open();

  for (const name of ['Ruang', 'Utas terbaru']) {
    expect(screen.getByRole('header', { name })).toBeTruthy();
  }
  expect(screen.getAllByRole('button', { name: /^Utas dari / })).toHaveLength(3);
  expect(
    screen.getByRole('button', {
      name: /^Utas dari raka\.run, 2 jam lalu\. Program minggu ini.*Label akun: Coach dan Partner\./,
    }),
  ).toBeTruthy();
  expect(screen.getByText('Foto latihan', hidden)).toBeTruthy();
  expect(screen.getByText('Video · 0:32', hidden)).toBeTruthy();
  expect(screen.queryByText(/gabung|anggota/i)).toBeNull();
  // F3-2 criterion 6: the story strip sits between the title and the feed heading.
  const texts = screen.container
    .queryAll((node) => node.type === 'Text')
    .map((node) => node.props.children);
  const order = ['Ruang', 'Ceritamu', 'Utas terbaru'].map((text) => texts.indexOf(text));
  expect(order[0]).toBeGreaterThan(-1);
  expect(order).toEqual([...order].sort((a, b) => a - b));

  await fireEvent.press(screen.getByRole('button', { name: /^Utas dari raka/ }));
  expect(router.push).toHaveBeenCalledWith('/post/p1');
}, 30_000);

it('opens the thread from the reply count', async () => {
  await open();

  // p1 and p2 both have two replies; p1 comes first.
  await fireEvent.press(screen.getAllByRole('button', { name: '2 balasan' })[0]);

  expect(router.push).toHaveBeenCalledWith('/post/p1');
});

it('likes and unlikes', async () => {
  await open();
  expect(screen.getByRole('button', { name: 'Suka, 48', selected: false })).toBeTruthy();

  await press('Suka, 48');
  expect(screen.getByRole('button', { name: 'Suka, 49', selected: true })).toBeTruthy();
  await press('Suka, 49');
  expect(screen.getByRole('button', { name: 'Suka, 48', selected: false })).toBeTruthy();
});

it('keeps the count and alerts when a like fails', async () => {
  setLiked.mockResolvedValue({ post: null, error: 'network' });
  await open();

  await press('Suka, 48');

  expect(alert).toHaveBeenCalledWith('Suka', 'Belum bisa diperbarui. Coba lagi.');
  expect(screen.getByRole('button', { name: 'Suka, 48', selected: false })).toBeTruthy();
});

it('ignores a second press while a like is pending', async () => {
  setLiked.mockReturnValue(new Promise(() => {}));
  await open();

  await press('Suka, 48');
  await press('Suka, 48');

  expect(setLiked).toHaveBeenCalledTimes(1);
});

it('shows loading', async () => {
  fetchFeed.mockReturnValue(new Promise(() => {}));
  await open();

  expect(screen.getByLabelText('Memuat utas')).toBeTruthy();
  expect(screen.getByRole('header', { name: 'Ruang' })).toBeTruthy();
});

it('shows the empty state with a way to write', async () => {
  fetchFeed.mockResolvedValue({ posts: [], next: null, error: null });
  await open();

  expect(screen.getByText('Belum ada utas.')).toBeTruthy();
  await press('Buat utas');
  expect(router.push).toHaveBeenCalledWith('/new-post');
});

it.each(['result', 'rejection'])('recovers from a load error (%s)', async (kind) => {
  if (kind === 'result') fetchFeed.mockResolvedValueOnce({ posts: [], next: null, error: 'network' });
  else fetchFeed.mockRejectedValueOnce(new Error('boom'));
  await open();
  expect(screen.getByText('Utas belum bisa dimuat.')).toBeTruthy();

  await press('Coba lagi');
  await act(async () => {});

  expect(screen.getAllByRole('button', { name: /^Utas dari / })).toHaveLength(3);
});

it('removes the old account cards immediately while a new session is loading', async () => {
  const former = await actual.fetchFeed();
  fetchFeed.mockResolvedValueOnce(former).mockReturnValue(new Promise(() => {}));
  await open();
  expect(screen.getAllByRole('button', { name: /^Utas dari / })).toHaveLength(3);

  await act(async () => { fake.emit('SIGNED_IN', { user: { id: 'other-feed-account' } }); });
  expect(screen.queryAllByRole('button', { name: /^Utas dari / })).toHaveLength(0);
  expect(screen.getByLabelText('Memuat utas')).toBeTruthy();
});
