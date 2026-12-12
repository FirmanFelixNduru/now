// F3-2 acceptance criterion 3.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router } from 'expo-router';
import { StyleSheet } from 'react-native';

import * as data from '../../src/features/community/data';
import { StoryStrip } from '../../src/features/community/StoryStrip';
import { colors } from '../../src/theme';
import { fake } from '../helpers/fakeSupabase';

let mockFontScale = 1;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({
  __esModule: true,
  default: () => ({
    width: 360,
    height: 800,
    scale: 2,
    fontScale: mockFontScale,
  }),
}));

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
}));

jest.mock('../../src/features/community/data', () => {
  const actual = jest.requireActual('../helpers/fakeCommunity');
  return { ...actual, fetchStoryGroups: jest.fn() };
});

const actual = jest.requireActual<typeof data>('../helpers/fakeCommunity');
const fetchGroups = jest.mocked(data.fetchStoryGroups);
const names = () => screen.getAllByRole('button').map((node) => node.props.accessibilityLabel);
const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));

beforeEach(() => {
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: 'strip' } });
  fetchGroups.mockReset().mockImplementation(actual.fetchStoryGroups);
  jest.mocked(router.push).mockReset();
  mockFontScale = 1;
});

async function open() {
  await render(<StoryStrip />);
  await act(async () => {});
}

it('lists "Ceritamu" and one tile per author with a spoken status', async () => {
  await open();

  expect(names()).toEqual([
    'Tambah story',
    'Story dari raka.run, 2 story, belum dilihat. Label akun: Coach dan Partner',
    'Story dari bima.lift, 1 story, belum dilihat',
    'Story dari maya.swim, 1 story, belum dilihat',
    'Story dari sari.yoga, 1 story, sudah dilihat. Label akun: Partner',
  ]);
  const edge = (name: RegExp) =>
    StyleSheet.flatten(screen.getByRole('button', { name }).props.style).borderColor;
  expect(edge(/raka\.run/)).toBe(colors.text);
  expect(edge(/sari\.yoga/)).toBe(colors.border);

  await press('Tambah story');
  expect(router.push).toHaveBeenLastCalledWith('/new-post?type=story');
  await press(/raka\.run/);
  expect(router.push).toHaveBeenLastCalledWith('/story/raka.run');
});

it.each([
  ['loading', () => new Promise<never>(() => {})],
  ['empty', () => Promise.resolve({ groups: [], error: null })],
])('shows only "Ceritamu" while %s', async (_name, result) => {
  fetchGroups.mockImplementation(result);
  await open();

  expect(names()).toEqual(['Tambah story']);
  expect(screen.queryByText('Story belum bisa dimuat.')).toBeNull();
});

it.each(['result', 'rejection'])('recovers from a load error (%s)', async (kind) => {
  if (kind === 'result') fetchGroups.mockResolvedValueOnce({ groups: [], error: 'network' });
  else fetchGroups.mockRejectedValueOnce(new Error('boom'));
  await open();
  expect(screen.getByText('Story belum bisa dimuat.')).toBeTruthy();
  expect(names()).toEqual(['Tambah story', 'Coba lagi']);

  await press('Coba lagi');
  await act(async () => {});

  expect(names()).toHaveLength(5);
  expect(screen.queryByText('Story belum bisa dimuat.')).toBeNull();
});

it.each([
  [0.85, 82],
  [1, 82],
  [1.5, 123],
  [2, 164],
])('scales every tile with font scale %s', async (scale, width) => {
  mockFontScale = scale;
  await open();

  const widths = screen
    .getAllByRole('button')
    .map((node) => StyleSheet.flatten(node.props.style).width);
  expect(widths).toEqual([width, width, width, width, width]);
});
