// F3-4 criterion 17: the report screen with the real data layer (contract section 6.2).
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert, type AlertButton } from 'react-native';

import ReportScreen from '../../app/(app)/report';
import * as rec from '../helpers/recordingSupabase';

jest.mock('expo-router', () => ({
  router: { back: jest.fn(), replace: jest.fn(), canGoBack: jest.fn(), dismissTo: jest.fn() },
  useLocalSearchParams: jest.fn(),
}));
jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));

const ID = '0c1d2e3f-0000-4000-8000-000000000001';
const AUTHOR = '0c1d2e3f-0000-4000-8000-000000000002';
const ME = '00000000-0000-4000-8000-000000000009';
// authorId and author in the route are forged on purpose: the screen must ignore them.
const FORGED = '0c1d2e3f-0000-4000-8000-00000000000f';
const valid = { kind: 'post', id: ID, authorId: FORGED, author: 'korban' };
const found = { data: { author_id: AUTHOR, author_username: 'raka.run' } };
const THANKS = 'Laporan terkirim. Terima kasih, admin akan meninjaunya.';
let alert: jest.SpyInstance;

beforeEach(() => {
  rec.reset();
  rec.fake.reset();
  rec.fake.emit('SIGNED_IN', { user: { id: ME } });
  jest.mocked(router.back).mockReset();
  jest.mocked(router.dismissTo).mockReset();
  jest.mocked(router.canGoBack).mockReset().mockReturnValue(true);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

async function open(params: Record<string, string> = valid) {
  jest.mocked(useLocalSearchParams).mockReturnValue(params);
  await render(<ReportScreen />);
}
const button = (name: string) => screen.getByRole('button', { name });
// The accessible name starts with the icon glyph, so match the end of it.
const radio = (name: string) => screen.getByRole('radio', { name: new RegExp(`${name}$`) });
const submit = async () => {
  await fireEvent.press(button('Kirim laporan'));
  await act(async () => {});
};

it.each([
  ['unknown kind', { ...valid, kind: 'account' }],
  ['id not a UUID', { ...valid, id: 'p1' }],
  ['no parameters', {} as Record<string, string>],
])('%s: not found, no request', async (_n, params) => {
  await open(params);

  expect(screen.getByText('Konten tidak ditemukan.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Kirim laporan' })).toBeNull();
  await fireEvent.press(button('Tutup'));
  expect(router.back).toHaveBeenCalled();
  expect(rec.calls).toEqual([]);
});

it.each([
  ['post', 'utas'],
  ['reply', 'balasan'],
  ['story', 'story'],
  ['profile', 'akun'],
])('titles a %s report', async (kind, noun) => {
  await open({ ...valid, kind });

  expect(screen.getByRole('header', { name: `Laporkan ${noun}` })).toBeTruthy();
});

it('offers six radios, one checked at a time, and sends only after a choice', async () => {
  await open();
  expect(screen.getAllByRole('radio')).toHaveLength(6);
  expect(screen.queryAllByRole('radio', { checked: true })).toHaveLength(0);
  expect(button('Kirim laporan')).toBeDisabled();

  await fireEvent.press(radio('Lainnya'));
  await fireEvent.press(radio('Spam atau penipuan'));

  expect(screen.getAllByRole('radio', { checked: true })).toHaveLength(1);
  expect(radio('Spam atau penipuan').props.accessibilityState.checked).toBe(true);
  expect(button('Kirim laporan')).toBeEnabled();
});

it.each([
  ['success', {}],
  ['already reported (23505)', { error: { code: '23505' }, status: 409 }],
])('%s: thank-you state with a block button', async (_n, response) => {
  rec.answer('reports', response);
  rec.answer('post_list', found);
  await open();
  await fireEvent.press(radio('Spam atau penipuan'));

  await submit();

  expect(screen.getByText(THANKS)).toBeTruthy();
  expect(button('Blokir raka.run')).toBeTruthy();
  expect(button('Selesai')).toBeTruthy();
  expect(rec.calls).toEqual([
    { table: 'reports', ops: [['insert', { target_kind: 'post', target_id: ID, reason: 'spam' }]] },
    {
      table: 'post_list',
      ops: [['select', 'author_id, author_username'], ['eq', 'id', ID], ['maybeSingle']],
    },
  ]);

  await fireEvent.press(button('Blokir raka.run'));
  const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[];
  await act(async () => buttons.find((item) => item.text === 'Blokir')?.onPress?.());

  expect(rec.calls.at(-1)).toEqual({ table: 'rpc:set_blocking_for_session', ops: [['rpc', { expected_user_id: ME, target_user_id: AUTHOR, blocking: true }]] });
  expect(router.dismissTo).toHaveBeenCalledWith('/community');
});

it.each([
  ['own content', { data: { author_id: ME, author_username: 'saya' } }],
  ['content not found', { data: null }],
  ['a failed author lookup', { error: { code: 'XX000' }, status: 500 }],
])('%s: thank-you state without a block button', async (_n, response) => {
  rec.answer('post_list', response);
  await open();
  await fireEvent.press(radio('Spam atau penipuan'));

  await submit();

  expect(screen.getByText(THANKS)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Blokir / })).toBeNull();
  expect(button('Selesai')).toBeTruthy();
});

it.each([
  ['not_found', { error: { code: '42501' }, status: 403 }, 'Konten ini sudah tidak tersedia.'],
  [
    'limited',
    { error: { code: '54000' }, status: 500 },
    'Kamu sudah mengirim banyak laporan hari ini. Coba lagi besok.',
  ],
  ['network', { error: { message: 'offline' }, status: 0 }, 'Laporan belum terkirim. Coba lagi.'],
  ['invalid', { error: { code: '23514' }, status: 400 }, 'Laporan belum terkirim. Coba lagi.'],
])('%s: shows the message and keeps the choice', async (_n, response, message) => {
  rec.answer('reports', response);
  await open();
  await fireEvent.press(radio('Konten seksual'));

  await submit();

  expect(screen.getByText(message)).toBeTruthy();
  expect(screen.queryByText(THANKS)).toBeNull();
  expect(radio('Konten seksual').props.accessibilityState.checked).toBe(true);
  expect(button('Kirim laporan')).toBeEnabled();
});

// F5-1 criterion 15: an account report offers no block button after sending.
const card = { data: { username: 'raka.run' } };
const lookup = {
  table: 'profile_card',
  ops: [['select', 'username'], ['eq', 'id', ID], ['maybeSingle']],
};
const openAccount = async () => {
  await open({ ...valid, kind: 'profile' });
  await act(async () => {});
};

it('sends an account report titled "Laporkan akun", without a block button', async () => {
  rec.answer('profile_card', card);
  rec.answer('reports', {});
  await openAccount();
  expect(screen.getByRole('header', { name: 'Laporkan akun' })).toBeTruthy();
  expect(screen.getAllByRole('radio')).toHaveLength(6);
  await fireEvent.press(radio('Spam atau penipuan'));

  await submit();

  expect(screen.getByText(THANKS)).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Blokir/ })).toBeNull();
  expect(rec.calls).toEqual([
    lookup,
    {
      table: 'reports',
      ops: [['insert', { target_kind: 'profile', target_id: ID, reason: 'spam' }]],
    },
  ]);
});

// The name comes from the server, not from the forged "author" route parameter.
it('names the reported account with @username', async () => {
  rec.answer('profile_card', card);

  await openAccount();

  expect(screen.getByText('@raka.run')).toBeTruthy();
  expect(screen.queryByText(/korban/)).toBeNull();
  expect(screen.getAllByRole('radio')).toHaveLength(6);
  expect(rec.calls).toEqual([lookup]);
});

it('offers nothing to send until the account name is loaded', async () => {
  await open({ ...valid, kind: 'profile' });

  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Kirim laporan' })).toBeNull();
  await act(async () => {});
});

it('says the account is not found, with no way to send', async () => {
  rec.answer('profile_card', { data: null });

  await openAccount();

  expect(screen.getByText('Profil tidak ditemukan.')).toBeTruthy();
  expect(screen.queryByRole('radio')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Kirim laporan' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Coba lagi' })).toBeNull();
  await fireEvent.press(button('Tutup'));
  expect(router.back).toHaveBeenCalled();
});

it('shows a network error for the account name, then loads it on retry', async () => {
  rec.answer('profile_card', { error: { message: 'offline' }, status: 0 }, card);

  await openAccount();

  expect(screen.getByText('Profil belum bisa dimuat.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Kirim laporan' })).toBeNull();
  await fireEvent.press(button('Coba lagi'));
  await act(async () => {});
  expect(screen.getByText('@raka.run')).toBeTruthy();
  expect(screen.queryByText('Profil belum bisa dimuat.')).toBeNull();
  expect(screen.getAllByRole('radio')).toHaveLength(6);
  expect(rec.calls).toEqual([lookup, lookup]);
});
