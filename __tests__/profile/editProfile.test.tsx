// F5-1 criterion 13: Edit profil against the fake data layer, on a real stack so leaving is guarded.
import { Stack, router } from 'expo-router';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';
import { Alert, StyleSheet, Text, TextInput, type AlertButton } from 'react-native';

import EditProfile from '../../app/(app)/edit-profile';
import * as data from '../../src/features/profile/data';
import * as profiles from '../helpers/fakeProfile';
import { fake } from '../helpers/fakeSupabase';

jest.mock('../../src/features/community/data', () =>
  jest.requireActual('../helpers/fakeCommunity'),
);
jest.mock('../../src/features/profile/data', () => {
  const actual = jest.requireActual('../helpers/fakeProfile');
  return { ...actual, fetchOwnProfile: jest.fn(), saveProfile: jest.fn() };
});

const load = jest.mocked(data.fetchOwnProfile);
const save = jest.mocked(data.saveProfile);
const routes = {
  _layout: () => <Stack />,
  profile: () => <Text>layar profil</Text>,
  'edit-profile': EditProfile,
};
let account = 0;
let alert: jest.SpyInstance;

beforeEach(async () => {
  await act(async () => {
    fake.reset();
    profiles.reset();
    fake.emit('SIGNED_IN', { user: { id: `edit-${++account}` } });
  });
  load.mockReset().mockImplementation(profiles.fetchOwnProfile);
  save.mockReset().mockImplementation(profiles.saveProfile);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers(); // renderRouter switches to fake timers
});

const settle = () => act(async () => {});
async function open() {
  await renderRouter(routes, { initialUrl: '/profile' });
  await act(async () => router.push('/edit-profile'));
  await settle();
}
const button = (name: string) => screen.getByRole('button', { name });
const press = async (name: string) => {
  await fireEvent.press(button(name));
  await settle();
};
const field = (label: string) => screen.getByLabelText(label);
const type = (label: string, text: string) => fireEvent.changeText(field(label), text);
const value = (label: string) => field(label).props.value;
const choose = (text: string) =>
  act(async () => {
    const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[];
    buttons.find((item) => item.text === text)?.onPress?.();
  });
const stored = async () => (await profiles.fetchOwnProfile()).profile!;

it('shows the failure state, then loads on retry', async () => {
  load.mockResolvedValueOnce({ profile: null, error: 'network' });
  await open();
  expect(screen.getByText('Profil belum bisa dimuat.')).toBeTruthy();

  await press('Coba lagi');

  expect(value('Nama tampilan')).toBe('Rina Saputri');
});

it('shows the loading state', async () => {
  load.mockReturnValue(new Promise(() => {}));
  await open();

  expect(screen.getByLabelText('Memuat profil')).toBeTruthy();
});

it('is filled from the server, with the username read only', async () => {
  await open();

  expect(screen.getByRole('header', { name: 'Edit profil' })).toBeTruthy();
  expect(screen.getByText('@rina.run')).toBeTruthy();
  expect(screen.getByText('Username tidak bisa diubah.')).toBeTruthy();
  expect(value('Nama tampilan')).toBe('Rina Saputri');
  expect(value('Bio')).toBe('Lari pagi, yoga sore.');
  expect(screen.getByText('21/150')).toBeTruthy();
  expect(value('Pencapaian 1')).toBe('JRF Marathon 2025 Finisher');
  expect(value('Pencapaian 2')).toBe('Bali Half Marathon 2024');
  const remove = StyleSheet.flatten(button('Hapus pencapaian 1').props.style);
  expect(Math.min(remove.minWidth as number, remove.minHeight as number)).toBe(44);
});

it.each([
  ['a blank name', 'Nama tampilan', '   ', 'Nama belum diisi.'],
  [
    'a reserved word',
    'Nama tampilan',
    'Coach Budi',
    'Nama tidak boleh memuat kata coach, partner, admin, official, atau verified.',
  ],
  ['a long bio', 'Bio', 'a'.repeat(151), 'Bio maksimal 150 karakter.'],
  ['a long achievement', 'Pencapaian 2', 'a'.repeat(81), 'Pencapaian maksimal 80 karakter.'],
])('%s shows its message and does not save', async (_n, label, text, message) => {
  await open();

  await type(label, text);
  await press('Simpan');

  expect(screen.getByText(message)).toBeTruthy();
  expect(save).not.toHaveBeenCalled();

  await type(label, 'ok');
  expect(screen.queryByText(message)).toBeNull();
});

it('saves once for a double press and returns without asking', async () => {
  await open();
  await type('Bio', 'Bio baru.');
  await press('Tambah pencapaian');
  await type('Pencapaian 3', 'Uji F5-1');
  await press('Hapus pencapaian 1');
  let finish: (result: { error: null }) => void = () => {};
  save.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));

  const simpan = button('Simpan');
  await fireEvent.press(simpan);
  await fireEvent.press(simpan);
  expect(save).toHaveBeenCalledTimes(1);
  expect(save.mock.calls[0]?.[0]).toEqual({
    displayName: 'Rina Saputri',
    bio: 'Bio baru.',
    sports: ['running', 'yoga'],
    achievements: ['Bali Half Marathon 2024', 'Uji F5-1'],
  });
  await act(async () => finish({ error: null }));

  expect(screen).toHavePathname('/profile');
  expect(alert).not.toHaveBeenCalled();
});

it('stores the changes', async () => {
  await open();
  await type('Nama tampilan', 'Rina S.');
  await press('Simpan');

  expect((await stored()).displayName).toBe('Rina S.');
});

it.each([
  ['invalid', 'Profil belum tersimpan. Periksa kembali isiannya.'],
  ['network', 'Profil belum tersimpan. Coba lagi.'],
] as const)('keeps the input and shows a message on "%s"', async (error, message) => {
  save.mockResolvedValueOnce({ error });
  await open();
  await type('Bio', 'Bio baru.');

  await press('Simpan');

  expect(screen.getByText(message)).toBeTruthy();
  expect(value('Bio')).toBe('Bio baru.');
  expect(screen).toHavePathname('/edit-profile');
});

it('treats a rejected save as a network failure', async () => {
  save.mockRejectedValueOnce(new Error('offline'));
  await open();

  await press('Simpan');

  expect(screen.getByText('Profil belum tersimpan. Coba lagi.')).toBeTruthy();
});

it('stops at 10 achievements', async () => {
  await open();
  for (let n = 3; n <= 10; n += 1) await press('Tambah pencapaian');

  expect(field('Pencapaian 10')).toBeTruthy();
  expect(button('Tambah pencapaian')).toBeDisabled();
  expect(screen.getByText('Maksimal 10 pencapaian.')).toBeTruthy();

  await press('Hapus pencapaian 10');
  expect(button('Tambah pencapaian')).toBeEnabled();
});

it('asks before discarding changes, both for "Kembali" and for the system back', async () => {
  await open();
  await type('Bio', 'Belum disimpan.');

  await press('Kembali');
  expect(alert.mock.calls.at(-1)?.[0]).toBe('Buang perubahan?');
  expect((alert.mock.calls.at(-1)?.[2] as AlertButton[]).map((item) => item.text)).toEqual([
    'Batal',
    'Buang',
  ]);
  await choose('Batal');
  expect(screen).toHavePathname('/edit-profile');

  await act(async () => router.back());
  expect(alert).toHaveBeenCalledTimes(2);
  await choose('Buang');

  expect(screen).toHavePathname('/profile');
  expect((await stored()).bio).toBe('Lari pagi, yoga sore.');
  expect(save).not.toHaveBeenCalled();
});

it('does not ask when only blank rows and spaces were added', async () => {
  await open();
  await type('Nama tampilan', ' Rina Saputri ');
  await press('Tambah pencapaian');

  await press('Kembali');

  expect(alert).not.toHaveBeenCalled();
  expect(screen).toHavePathname('/profile');
});

// Found on the phone: the field stayed focused after Back closed the keyboard, so nothing scrolled.
it('blurs before focusing the first invalid field, so a focused field scrolls into view', async () => {
  const methods = TextInput.prototype as unknown as { focus: jest.Mock; blur: jest.Mock };
  await open();
  await type('Nama tampilan', 'Coach Budi');
  methods.focus.mockClear();
  methods.blur.mockClear();
  await press('Simpan');

  expect(methods.focus).toHaveBeenCalledTimes(1);
  expect(methods.blur.mock.invocationCallOrder[0]).toBeLessThan(
    methods.focus.mock.invocationCallOrder[0],
  );
});
