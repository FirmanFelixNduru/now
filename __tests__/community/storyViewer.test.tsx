// F3-2 acceptance criterion 4 and section 4.6.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { AccessibilityInfo, Alert } from 'react-native';

import StoryScreen from '../../app/(app)/story/[username]';
import * as data from '../../src/features/community/data';
import { fake, supabase } from '../helpers/fakeSupabase';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn() },
  useLocalSearchParams: jest.fn(),
}));

jest.mock('../../src/features/community/data', () => {
  const actual = jest.requireActual('../helpers/fakeCommunity');
  return {
    ...actual,
    fetchStories: jest.fn(),
    markStorySeen: jest.fn(),
    sendStoryReply: jest.fn(),
  };
});

const actual = jest.requireActual<typeof data>('../helpers/fakeCommunity');
const fetchStories = jest.mocked(data.fetchStories);
const seen = jest.mocked(data.markStorySeen);
const button = (name: string) => screen.queryByRole('button', { name });
const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));
const position = (name: string) => screen.queryByRole('text', { name });
const FIRST = 'Latihan interval pagi ini bareng tim. Siap buat race bulan depan.';
const SECOND = 'Pendinginan 10 menit, jangan dilewat.';

const reply = jest.mocked(data.sendStoryReply);
const input = () => screen.getByLabelText('Tulis balasan story');
const write = (text: string) => fireEvent.changeText(input(), text);
const submit = () => fireEvent(input(), 'submitEditing');
const SENT = 'Balasan terkirim.';

let account = 0;
let alert: jest.SpyInstance;
let from: jest.SpyInstance;
let logs: jest.SpyInstance[];

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 11, 11, 9, 0));
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: `viewer-${++account}` } });
  fetchStories.mockReset().mockImplementation(actual.fetchStories);
  seen.mockReset().mockImplementation(actual.markStorySeen);
  reply.mockReset().mockImplementation(actual.sendStoryReply);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  from = jest.spyOn(supabase, 'from');
  logs = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((method) =>
    jest.spyOn(console, method),
  );
  jest.mocked(router.back).mockReset();
  jest.mocked(router.replace).mockReset();
  jest.mocked(router.canGoBack).mockReset().mockReturnValue(false);
});

afterEach(() => {
  expect(from).not.toHaveBeenCalled();
  logs.forEach((log) => expect(log).not.toHaveBeenCalled());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function open(username = 'raka.run') {
  jest.mocked(useLocalSearchParams).mockReturnValue({ username });
  await render(<StoryScreen />);
  await act(async () => {});
}

it('steps through the stories by tap and closes after the last one', async () => {
  await open();
  expect(position('Story 1 dari 2')).toBeTruthy();
  expect(screen.getByRole('image', { name: 'Foto dari raka.run' })).toBeTruthy();
  expect(screen.getByText(FIRST)).toBeTruthy();
  expect(screen.getByRole('text', { name: 'Label akun: Coach dan Partner' })).toBeTruthy();
  expect(screen.getByLabelText('3 jam lalu')).toBeTruthy();
  expect(button('Story sebelumnya')).toBeNull();

  await press('Story berikutnya');
  expect(position('Story 2 dari 2')).toBeTruthy();
  expect(screen.getByText(SECOND)).toBeTruthy();
  expect(screen.queryByRole('image')).toBeNull();
  expect(seen.mock.calls).toEqual([['s1'], ['s2']]);
  expect(screen.getByRole('button', { name: 'Story berikutnya' }).props.accessibilityHint).toBe(
    'Menutup story',
  );

  await press('Story sebelumnya');
  expect(position('Story 1 dari 2')).toBeTruthy();
  await press('Story berikutnya');
  await press('Story berikutnya');
  expect(router.replace).toHaveBeenCalledWith('/community');
});

it.each([
  [false, 'replace'],
  [true, 'back'],
] as const)('closes on "Tutup story" (history: %s)', async (history, method) => {
  jest.mocked(router.canGoBack).mockReturnValue(history);
  await open();

  await press('Tutup story');

  expect(router[method]).toHaveBeenCalledTimes(1);
});

it('starts at the first unseen story', async () => {
  await actual.markStorySeen('s1');
  await open();

  expect(position('Story 2 dari 2')).toBeTruthy();
});

it('never advances on its own', async () => {
  await open();

  await act(async () => jest.advanceTimersByTime(60_000));

  expect(position('Story 1 dari 2')).toBeTruthy();
  expect(router.replace).not.toHaveBeenCalled();
});

it('shows a video tile for bima.lift', async () => {
  await open('bima.lift');

  expect(screen.getByText('Video · 0:15')).toBeTruthy();
});

it('stays silent when marking as seen fails', async () => {
  seen.mockRejectedValue(new Error('boom'));
  await open();

  expect(position('Story 1 dari 2')).toBeTruthy();
});

it('shows loading', async () => {
  fetchStories.mockReturnValue(new Promise(() => {}));
  await open();

  expect(screen.getByLabelText('Memuat story')).toBeTruthy();
});

it.each(['x', 'dina.run'])('says an author without a story is unavailable (%s)', async (name) => {
  await open(name);

  expect(screen.getByText('Story tidak tersedia.')).toBeTruthy();
  expect(button('Coba lagi')).toBeNull();
  expect(seen).not.toHaveBeenCalled();
  await press('Tutup');
  expect(router.replace).toHaveBeenCalledWith('/community');
});

it.each(['result', 'rejection'])('recovers from a load error (%s)', async (kind) => {
  if (kind === 'result') fetchStories.mockResolvedValueOnce({ group: null, error: 'network' });
  else fetchStories.mockRejectedValueOnce(new Error('boom'));
  await open();
  expect(screen.getByText('Story belum bisa dimuat.')).toBeTruthy();
  expect(button('Tutup')).toBeTruthy();

  await press('Coba lagi');
  await act(async () => {});

  expect(position('Story 1 dari 2')).toBeTruthy();
});

// Section 4.6.
it('has no reply box on an own story', async () => {
  await actual.createStory({ text: 'Punyaku', media: null });
  await open('dina.run');

  expect(screen.getByText('Punyaku')).toBeTruthy();
  expect(screen.container.queryAll((node) => node.type === 'TextInput')).toHaveLength(0);
  expect(screen.queryByText(/balas/i)).toBeNull();
  expect(button('Kirim')).toBeNull();
});

it('shows a labelled box for another author, with "Kirim" only when there is text', async () => {
  await open();

  expect(screen.getByPlaceholderText('Balas raka.run')).toBe(input());
  expect(button('Kirim')).toBeNull();
  await write('   ');
  expect(button('Kirim')).toBeNull();
  await submit();
  await write('Halo');
  expect(button('Kirim')).toBeEnabled();
  expect(reply).not.toHaveBeenCalled();
});

it.each([
  ['keyboard', submit],
  ['"Kirim"', () => press('Kirim')],
])('sends with the %s, clears the box and says so', async (_name, send) => {
  await open();
  await write('Mantap!');

  await send();

  expect(reply.mock.calls).toEqual([['s1', 'Mantap!']]);
  expect(input().props.value).toBe('');
  expect(screen.getByText(SENT).props.accessibilityLiveRegion).toBe('polite');
  expect(alert).not.toHaveBeenCalled();
  expect(position('Story 1 dari 2')).toBeTruthy();
  await write('Lagi');
  expect(screen.queryByText(SENT)).toBeNull();
});

it('blocks a reply over 500 characters', async () => {
  await open();
  await write('a'.repeat(501));

  expect(screen.getByText('Balasan maksimal 500 karakter.')).toBeTruthy();
  expect(button('Kirim')).toBeDisabled();
  await submit();
  expect(reply).not.toHaveBeenCalled();
});

it.each(['result', 'rejection'])('keeps the text and alerts on failure (%s)', async (kind) => {
  if (kind === 'result') reply.mockResolvedValueOnce({ error: 'not_found' });
  else reply.mockRejectedValueOnce(new Error('boom'));
  await open();
  await write('Halo');

  await submit();

  expect(alert).toHaveBeenCalledWith('Balasan', 'Belum bisa dikirim. Coba lagi.');
  expect(input().props.value).toBe('Halo');
  expect(screen.queryByText(SENT)).toBeNull();
  await submit();
  expect(screen.getByText(SENT)).toBeTruthy();
});

it('ignores a second send while the first is pending', async () => {
  reply.mockReturnValue(new Promise(() => {}));
  await open();
  await write('Halo');
  const { onSubmitEditing } = input().props;

  // Twice before the sending state renders, then once after.
  await act(async () => {
    onSubmitEditing();
    onSubmitEditing();
  });
  await submit();
  await press('Kirim');

  expect(reply).toHaveBeenCalledTimes(1);
  expect(input().props.editable).toBe(false);
});

it('keeps one draft per story, also while another is being sent', async () => {
  let finish: (value: { error: null }) => void = () => {};
  reply.mockReturnValue(new Promise((resolve) => (finish = resolve)));
  await open();
  await write('Untuk satu');
  await press('Story berikutnya');
  expect(input().props.value).toBe('');
  await write('Untuk dua');
  await press('Story sebelumnya');
  expect(input().props.value).toBe('Untuk satu');

  await submit();
  await press('Story berikutnya');
  await act(async () => finish({ error: null }));

  expect(input().props.value).toBe('Untuk dua');
  expect(screen.queryByText(SENT)).toBeNull();
  await press('Story sebelumnya');
  expect(input().props.value).toBe('');
});

it('does not close from the last story while a reply is unsent', async () => {
  await open();
  await press('Story berikutnya');
  await write('Mantap');

  await press('Story berikutnya');

  expect(router.replace).not.toHaveBeenCalled();
  expect(position('Story 2 dari 2')).toBeTruthy();
  await press('Tutup story');
  expect(router.replace).toHaveBeenCalledWith('/community');
});

it('announces each story to the screen reader', async () => {
  const announce = jest.spyOn(AccessibilityInfo, 'announceForAccessibility');
  announce.mockClear(); // the jest-expo mock keeps calls from earlier tests
  await open();

  await press('Story berikutnya');

  expect(announce.mock.calls).toEqual([
    [`Story 1 dari 2. ${FIRST}`],
    [`Story 2 dari 2. ${SECOND}`],
  ]);
});
