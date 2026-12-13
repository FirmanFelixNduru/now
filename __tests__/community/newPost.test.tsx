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

jest.mock('../../src/features/community/pickMedia', () => ({
  pickMedia: jest.fn(),
}));
jest.mock('../../src/features/community/data', () => {
  const actual = jest.requireActual('../helpers/fakeCommunity');
  return {
    ...actual,
    createPost: jest.fn(),
    createStory: jest.fn(),
    fetchOwnUsername: jest.fn(),
  };
});

const actual = jest.requireActual<typeof data>('../helpers/fakeCommunity');
const createPost = jest.mocked(data.createPost);
const createStory = jest.mocked(data.createStory);
const ownName = jest.mocked(data.fetchOwnUsername);
const pick = jest.mocked(pickMedia);
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.press(button(name));
const type = (text: string) => fireEvent.changeText(screen.getByLabelText('Isi utas'), text);
const photo = {
  kind: 'photo',
  uri: 'file:///a.jpg',
  width: 40,
  height: 30,
} as const;

let account = 0;
let alert: jest.SpyInstance;

beforeEach(() => {
  fake.reset();
  fake.emit('SIGNED_IN', { user: { id: `new-${++account}` } });
  createPost.mockReset().mockImplementation(actual.createPost);
  createStory.mockReset().mockImplementation(actual.createStory);
  ownName.mockReset().mockImplementation(actual.fetchOwnUsername);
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
  expect((await actual.fetchFeed()).posts[0]).toMatchObject({
    text: '',
    media: photo,
  });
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

// F3-2 acceptance criterion 5.
describe('story mode', () => {
  const tab = (name: string, selected: boolean) => screen.getByRole('tab', { name, selected });
  const story = () => screen.getByLabelText('Isi story');
  async function openStory() {
    await open();
    await fireEvent.press(screen.getByRole('tab', { name: 'Story' }));
  }

  it('starts in story mode from ?type=story', async () => {
    await open();
    await press('Batal');
    await act(async () => router.push('/new-post?type=story'));

    expect(tab('Story', true)).toBeTruthy();
    expect(tab('Utas', false)).toBeTruthy();
    expect(screen.getByRole('header', { name: 'Story baru' })).toBeTruthy();
    expect(screen.getByText('Story hilang setelah 24 jam.')).toBeTruthy();
  });

  it('keeps the draft across modes and sends it as a story only', async () => {
    await open();
    expect(tab('Utas', true)).toBeTruthy();
    expect(screen.getByText('Utas tetap tampil di profilmu.')).toBeTruthy();
    await type('Draf');
    await press('Tambah foto');

    await fireEvent.press(screen.getByRole('tab', { name: 'Story' }));
    expect(story().props.value).toBe('Draf');
    expect(screen.getByLabelText('Foto dari dina.run')).toBeTruthy();
    await press('Kirim');

    expect(screen).toHavePathname('/community');
    expect(createStory).toHaveBeenCalledWith({
      text: 'Draf',
      media: photo,
      clientKey: expect.stringMatching(/^[a-z0-9]{8,32}$/),
    });
    expect(createPost).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it('disables "Kirim" for an empty or too long story', async () => {
    await openStory();
    expect(button('Kirim')).toBeDisabled();

    await fireEvent.changeText(story(), 'a'.repeat(501));

    expect(button('Kirim')).toBeDisabled();
    expect(screen.getByText('Story maksimal 500 karakter.')).toBeTruthy();
  });

  it.each(LEAVE)('asks before %s drops a story draft', async (_name, leave) => {
    await openStory();
    await fireEvent.changeText(story(), 'Draf');

    await leave();

    expect(screen).toHavePathname('/new-post');
    expect(alert).toHaveBeenCalledWith('Buang story ini?', undefined, [
      expect.objectContaining({ text: 'Lanjut menulis' }),
      expect.objectContaining({ text: 'Buang', style: 'destructive' }),
    ]);
    await discard();
    expect(screen).toHavePathname('/community');
    expect(createStory).not.toHaveBeenCalled();
  });

  it.each(['result', 'rejection'])('keeps the draft when sending fails (%s)', async (kind) => {
    if (kind === 'result') createStory.mockResolvedValue({ story: null, error: 'network' });
    else createStory.mockRejectedValue(new Error('boom'));
    await openStory();
    await fireEvent.changeText(story(), 'Draf');

    await press('Kirim');

    expect(screen).toHavePathname('/new-post');
    expect(alert).toHaveBeenCalledWith('Story', 'Belum bisa dikirim. Coba lagi.');
    expect(story().props.value).toBe('Draf');
  });
});

// F3-3 criterion 21: the header name comes from fetchOwnUsername.
it('shows the username from fetchOwnUsername in the header, and none when it fails', async () => {
  ownName.mockResolvedValue({ username: 'budi.test', error: null });
  await open();
  await act(async () => {});
  expect(screen.getByText('budi.test')).toBeTruthy();
  expect(screen.queryByText('dina.run')).toBeNull();
});

it('shows no username when fetchOwnUsername fails', async () => {
  ownName.mockResolvedValue({ username: null, error: 'network' });
  await open();
  await act(async () => {});
  expect(ownName).toHaveBeenCalled();
  expect(screen.queryByText('dina.run')).toBeNull();
  expect(screen.getByText('Utas baru')).toBeTruthy();
});

// F8-1 acceptance criteria (section 9, Unit/UI item 7): clientKey lifecycle in composer.
describe('F8-1: clientKey idempotency lifecycle', () => {
  it('reuses the exact same clientKey on retry after failure, then rotates on text, media, or mode change', async () => {
    createPost
      .mockResolvedValueOnce({ post: null, error: 'network' })
      .mockResolvedValueOnce({ post: null, error: 'network' })
      .mockResolvedValueOnce({ post: null, error: 'network' })
      .mockResolvedValueOnce({ post: null, error: 'network' });
    createStory.mockResolvedValueOnce({ story: null, error: 'network' });

    await open();
    await type('Lari pagi');

    // Attempt 1 fails
    await press('Kirim');
    const firstKey = createPost.mock.calls[0]?.[0].clientKey;
    expect(firstKey).toMatch(/^[a-z0-9]{8,32}$/);

    // Attempt 2 (retry without editing) MUST send the exact same clientKey
    await press('Kirim');
    const retryKey = createPost.mock.calls[1]?.[0].clientKey;
    expect(retryKey).toBe(firstKey);

    // Changing text rotates to a NEW clientKey
    await type('Lari pagi 5K');
    await press('Kirim');
    const afterTextEditKey = createPost.mock.calls[2]?.[0].clientKey;
    expect(afterTextEditKey).toMatch(/^[a-z0-9]{8,32}$/);
    expect(afterTextEditKey).not.toBe(firstKey);

    // Adding/changing media rotates to a NEW clientKey
    await press('Tambah foto');
    await press('Kirim');
    const afterMediaKey = createPost.mock.calls[3]?.[0].clientKey;
    expect(afterMediaKey).toMatch(/^[a-z0-9]{8,32}$/);
    expect(afterMediaKey).not.toBe(afterTextEditKey);

    // Switching mode ('post' -> 'story') rotates to a NEW clientKey
    await fireEvent.press(screen.getByRole('tab', { name: 'Story' }));
    await press('Kirim');
    const afterModeKey = createStory.mock.calls[0]?.[0].clientKey;
    expect(afterModeKey).toMatch(/^[a-z0-9]{8,32}$/);
    expect(afterModeKey).not.toBe(afterMediaKey);
  });
});
