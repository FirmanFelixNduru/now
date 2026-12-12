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
  ['unknown kind', { ...valid, kind: 'profile' }],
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

  expect(rec.calls.at(-1)).toEqual({ table: 'blocks', ops: [['insert', { blocked_id: AUTHOR }]] });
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
