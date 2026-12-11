// F3-1 acceptance criterion 6.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert } from 'react-native';

import PostScreen from '../../app/(app)/post/[id]';
import * as data from '../../src/features/community/data';
import { fake } from '../helpers/fakeSupabase';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
  useLocalSearchParams: jest.fn(),
}));

jest.mock('../../src/features/community/data', () => {
  const actual = jest.requireActual('../../src/features/community/data');
  return { ...actual, fetchPost: jest.fn(), createReply: jest.fn() };
});

const actual = jest.requireActual<typeof data>('../../src/features/community/data');
const fetchPost = jest.mocked(data.fetchPost);
const createReply = jest.mocked(data.createReply);
const input = () => screen.getByLabelText('Tulis balasan');
const send = () => screen.getByRole('button', { name: 'Kirim' });
const type = (text: string) => fireEvent.changeText(input(), text);

let account = 0;
let alert: jest.SpyInstance;

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 11, 9, 0));
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: `post-${++account}` } });
  fetchPost.mockReset().mockImplementation(actual.fetchPost);
  createReply.mockReset().mockImplementation(actual.createReply);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function open(id = 'p2') {
  jest.mocked(useLocalSearchParams).mockReturnValue({ id });
  await render(<PostScreen />);
  await act(async () => {});
}

const replyTexts = () =>
  screen
    .getAllByText(/^(Pace-nya stabil, mantap!|Besok recovery run saja ya\.|Oke!)$/)
    .map((node) => node.props.children);

it('shows the thread and appends a sent reply', async () => {
  await open();
  expect(screen.getByRole('header', { name: 'Utas' })).toBeTruthy();
  expect(replyTexts()).toEqual(['Pace-nya stabil, mantap!', 'Besok recovery run saja ya.']);
  expect(screen.getByLabelText('2 balasan')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Utas dari / })).toBeNull();
  expect(send()).toBeDisabled();

  await type('Oke!');
  await fireEvent.press(send());

  expect(replyTexts()).toEqual(['Pace-nya stabil, mantap!', 'Besok recovery run saja ya.', 'Oke!']);
  expect(screen.getByLabelText('3 balasan')).toBeTruthy();
  expect(input().props.value).toBe('');
}, 30_000);

it('blocks a reply that is blank or too long', async () => {
  await open();

  await type('   ');
  expect(send()).toBeDisabled();
  await type('a'.repeat(501));
  expect(send()).toBeDisabled();
  expect(screen.getByText('Balasan maksimal 500 karakter.')).toBeTruthy();
});

it('keeps the draft and alerts when sending fails', async () => {
  createReply.mockResolvedValue({ reply: null, error: 'network' });
  await open();

  await type('Oke!');
  await fireEvent.press(send());

  expect(alert).toHaveBeenCalledWith('Balasan', 'Belum bisa dikirim. Coba lagi.');
  expect(input().props.value).toBe('Oke!');
  expect(screen.getByLabelText('2 balasan')).toBeTruthy();
});

it('shows an empty reply list', async () => {
  await open('p3');
  expect(screen.getByText('Belum ada balasan.')).toBeTruthy();
});

it('shows "not found" without a composer', async () => {
  await open('x');

  expect(screen.getByText('Utas tidak ditemukan.')).toBeTruthy();
  expect(screen.queryByLabelText('Tulis balasan')).toBeNull();
});

it('shows loading', async () => {
  fetchPost.mockReturnValue(new Promise(() => {}));
  await open();

  expect(screen.getByLabelText('Memuat utas')).toBeTruthy();
});

it('shows an error with a retry', async () => {
  fetchPost.mockResolvedValueOnce({ post: null, replies: [], error: 'network' });
  await open();

  await fireEvent.press(screen.getByRole('button', { name: 'Coba lagi' }));
  await act(async () => {});

  expect(input()).toBeTruthy();
});

it.each([true, false])('goes back, or to the feed without history (%s)', async (history) => {
  jest.mocked(router.canGoBack).mockReturnValue(history);
  jest.mocked(router.back).mockClear();
  jest.mocked(router.replace).mockClear();
  await open();

  await fireEvent.press(screen.getByRole('button', { name: 'Kembali' }));

  expect(jest.mocked(router.back).mock.calls).toHaveLength(history ? 1 : 0);
  expect(jest.mocked(router.replace).mock.calls).toEqual(history ? [] : [['/community']]);
});
