// F3-1 acceptance criterion 7. Runs in the real router because the draft guard needs a navigator.
import { router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Alert } from 'react-native';

import AppLayout from '../../app/(app)/_layout';
import Community from '../../app/(app)/(tabs)/community';
import TabsLayout from '../../app/(app)/(tabs)/_layout';
import NewPost from '../../app/(app)/new-post';
import RootLayout from '../../app/_layout';
import * as data from '../../src/features/community/data';
import { pickMedia } from '../../src/features/community/pickMedia';
import { fake } from '../helpers/fakeSupabase';

jest.mock('../../src/features/community/pickMedia', () => ({ pickMedia: jest.fn() }));
jest.mock('../../src/features/community/data', () => {
  const actual = jest.requireActual('../../src/features/community/data');
  return { ...actual, createPost: jest.fn() };
});

const actual = jest.requireActual<typeof data>('../../src/features/community/data');
const createPost = jest.mocked(data.createPost);
const pick = jest.mocked(pickMedia);
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.press(button(name));
const type = (text: string) => fireEvent.changeText(screen.getByLabelText('Isi utas'), text);
const photo = { kind: 'photo', uri: 'file:///a.jpg', width: 40, height: 30 } as const;

let account = 0;
let alert: jest.SpyInstance;

beforeEach(() => {
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: `new-${++account}` } });
  createPost.mockReset().mockImplementation(actual.createPost);
  pick.mockReset().mockResolvedValue({ media: photo, error: null });
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers(); // renderRouter switches to fake timers
});

async function open() {
  await renderRouter(
    {
      _layout: RootLayout,
      '(app)/_layout': AppLayout,
      '(app)/new-post': NewPost,
      '(app)/(tabs)/_layout': TabsLayout,
      '(app)/(tabs)/community': Community,
    },
    { initialUrl: '/community' },
  );
  await act(async () => router.push('/new-post'));
  expect(screen).toHavePathname('/new-post');
}

const discard = () =>
  act(async () => {
    const [, , buttons] = alert.mock.calls.at(-1) as Parameters<typeof Alert.alert>;
    buttons?.find((item) => item.text === 'Buang')?.onPress?.();
  });

const LEAVE = [
  ['"Batal"', () => press('Batal')],
  ['device back', () => act(async () => router.back())],
] as const;

it('enables "Kirim" only for a valid draft', async () => {
  await open();
  expect(button('Kirim')).toBeDisabled();

  await type('Halo');
  expect(button('Kirim')).toBeEnabled();
  await type('a'.repeat(501));
  expect(button('Kirim')).toBeDisabled();
  expect(screen.getByText('501/500')).toBeTruthy();
  expect(screen.getByText('Utas maksimal 500 karakter.')).toBeTruthy();
}, 30_000);

it('previews, removes and sends a photo without text', async () => {
  await open();

  await press('Tambah foto');
  expect(pick).toHaveBeenCalledWith('photo');
  expect(screen.getByLabelText('Foto dari dina.run')).toBeTruthy();
  await press('Hapus media');
  expect(screen.queryByLabelText('Foto dari dina.run')).toBeNull();
  expect(button('Kirim')).toBeDisabled();

  await press('Tambah foto');
  // A cancelled picker keeps the attached photo.
  pick.mockResolvedValueOnce({ media: null, error: null });
  await press('Tambah video');
  expect(screen.getByLabelText('Foto dari dina.run')).toBeTruthy();

  await press('Kirim');
  expect(screen).toHavePathname('/community');
  expect(alert).not.toHaveBeenCalled();
  expect((await actual.fetchFeed()).posts[0]).toMatchObject({ text: '', media: photo });
});

it('alerts when the gallery cannot open', async () => {
  pick.mockResolvedValue({ media: null, error: 'picker' });
  await open();

  await press('Tambah video');

  expect(alert).toHaveBeenCalledWith('Media', 'Galeri belum bisa dibuka. Coba lagi.');
});

it.each(LEAVE)('asks before %s drops a draft', async (_name, leave) => {
  await open();
  await type('Draf');

  await leave();

  expect(screen).toHavePathname('/new-post');
  expect(alert).toHaveBeenCalledWith('Buang utas ini?', undefined, [
    expect.objectContaining({ text: 'Lanjut menulis' }),
    expect.objectContaining({ text: 'Buang', style: 'destructive' }),
  ]);
  expect(screen.getByLabelText('Isi utas').props.value).toBe('Draf');

  await discard();

  expect(screen).toHavePathname('/community');
  expect(alert).toHaveBeenCalledTimes(1);
  expect(createPost).not.toHaveBeenCalled();
});

it.each(LEAVE)('closes at once on %s without a draft', async (_name, leave) => {
  await open();
  await type('   ');

  await leave();

  expect(screen).toHavePathname('/community');
  expect(alert).not.toHaveBeenCalled();
});

it('sends and shows the new post above p1', async () => {
  await open();
  await type('Utas segar');

  await press('Kirim');

  expect(screen).toHavePathname('/community');
  expect(alert).not.toHaveBeenCalled();
  const cards = screen.getAllByRole('button', { name: /^Utas dari / });
  expect(cards[0].props.accessibilityLabel).toContain('Utas segar');
  expect(cards[1].props.accessibilityLabel).toContain('raka.run');
});

it('keeps the draft and alerts when sending fails', async () => {
  createPost.mockResolvedValue({ post: null, error: 'network' });
  await open();
  await type('Draf');

  await press('Kirim');

  expect(screen).toHavePathname('/new-post');
  expect(alert).toHaveBeenCalledWith('Utas', 'Belum bisa dikirim. Coba lagi.');
  expect(screen.getByLabelText('Isi utas').props.value).toBe('Draf');
});
