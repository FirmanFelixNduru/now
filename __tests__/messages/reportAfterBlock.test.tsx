// F3-5 "Lapor setelah blokir": "Laporkan pesan terakhir" among the blocked accounts, and
// report.tsx with then=block. Contract: docs/contracts/F3-5.md.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Alert, type AlertButton } from 'react-native';

import BlockedScreen from '../../app/(app)/blocked';
import ReportScreen from '../../app/(app)/report';
import * as data from '../../src/features/messages/data';
import * as fakeMessages from '../helpers/fakeMessages';
import * as fakeSafety from '../helpers/fakeSafety';
import * as rec from '../helpers/recordingSupabase';

jest.mock('expo-router', () => ({
  router: {
    push: jest.fn(),
    back: jest.fn(),
    replace: jest.fn(),
    dismissTo: jest.fn(),
    canGoBack: jest.fn(),
  },
  useLocalSearchParams: jest.fn(),
}));
jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));
jest.mock('../../src/features/messages/data', () => {
  const actual = jest.requireActual('../helpers/fakeMessages');
  return { ...actual, fetchReceivedReportable: jest.fn() };
});

const reportable = jest.mocked(data.fetchReceivedReportable);
const ME = '00000000-0000-4000-8000-000000000009';
const ID = '0c1d2e3f-0000-4000-8000-000000000001';
const SENDER = '0c1d2e3f-0000-4000-8000-000000000002';
let alert: jest.SpyInstance;

beforeEach(() => {
  rec.reset();
  rec.fake.reset();
  fakeMessages.resetMessages();
  fakeSafety.resetSafety();
  rec.fake.emit('SIGNED_IN', { user: { id: ME } });
  reportable.mockReset().mockImplementation(fakeMessages.fetchReceivedReportable);
  for (const fn of [router.push, router.back, router.replace, router.dismissTo]) {
    jest.mocked(fn).mockReset();
  }
  jest.mocked(router.canGoBack).mockReset().mockReturnValue(true);
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => jest.restoreAllMocks());

const settle = () => act(async () => {});
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => {
  await fireEvent.press(button(name));
  await settle();
};
const choose = async (text: string) => {
  const buttons = alert.mock.calls.at(-1)?.[2] as AlertButton[];
  await act(async () => buttons.find((item) => item.text === text)?.onPress?.());
};

describe('blocked accounts', () => {
  // The real safety data layer reads "blocks"; the fake one is used here through its own mock.
  const rows = [
    { blocked_id: 'user-raka.run', created_at: '2026-12-12T00:00:00Z' },
    { blocked_id: 'user-bima.lift', created_at: '2026-12-11T00:00:00Z' },
  ];
  const NAMES = [
    { id: 'user-raka.run', username: 'raka.run' },
    { id: 'user-bima.lift', username: 'bima.lift' },
  ];
  const safety = jest.requireActual<typeof import('../../src/features/safety/data')>(
    '../../src/features/safety/data',
  );

  async function open() {
    jest.spyOn(safety, 'fetchBlockedUsers').mockResolvedValue({
      users: rows.map((row, i) => ({
        userId: row.blocked_id,
        username: NAMES[i].username,
        blockedAt: row.created_at,
      })),
      error: null,
    });
    await fakeSafety.blockUser('user-raka.run');
    await render(<BlockedScreen />);
    await settle();
  }
  const reportButtons = () => screen.queryAllByRole('button', { name: /^Laporkan pesan terakhir/ });

  it('offers the last received message only for accounts that sent one', async () => {
    const { messages } = await fakeMessages.fetchMessages('user-raka.run');
    const last = messages.findLast((item) => !item.mine)!;
    await open();

    expect(reportButtons()).toHaveLength(1);
    await press('Laporkan pesan terakhir dari raka.run');

    // No then=block: the account is blocked already.
    expect(router.push).toHaveBeenCalledWith(`/report?kind=message&id=${last.id}`);
  });

  it.each([
    ['an error result', () => fakeMessages.failNext('network')],
    ['a rejected request', () => void reportable.mockRejectedValue(new Error('offline'))],
  ])('keeps the list without report buttons after %s', async (_n, fail) => {
    fail();
    await open();

    expect(screen.getByText('raka.run')).toBeTruthy();
    expect(button('Buka blokir raka.run')).toBeTruthy();
    expect(reportButtons()).toHaveLength(0);
  });

  it('does not wait for the report ids before showing the list', async () => {
    reportable.mockReturnValue(new Promise(() => {}));
    await open();

    expect(screen.getByText('bima.lift')).toBeTruthy();
    expect(reportButtons()).toHaveLength(0);
  });
});

describe('report.tsx with then=block', () => {
  const found = { data: { author_id: SENDER, author: { username: 'raka.run' } } };
  const THANKS = 'Laporan terkirim. Terima kasih, admin akan meninjaunya.';
  const NOT_BLOCKED = 'Akun belum bisa diblokir.';
  const NETWORK_NOT_BLOCKED = 'Akun belum bisa diblokir karena koneksi terganggu.';
  const UNAVAILABLE =
    'Pengirim sudah tidak tersedia, sehingga blokir tidak dapat dilanjutkan dari sini.';
  const tables = () => rec.calls.map((call) => call.table);
  async function open(params: Record<string, string>) {
    jest.mocked(useLocalSearchParams).mockReturnValue(params);
    await render(<ReportScreen />);
    await settle();
  }
  const submit = async (label: string) => {
    await fireEvent.press(screen.getByRole('radio', { name: /Spam atau penipuan$/ }));
    await press(label);
  };
  const params = { kind: 'message', id: ID, then: 'block' };

  it('performs no report or block mutation until the button is pressed', async () => {
    rec.answer('messages', found);
    await open(params);

    expect(button('Kirim laporan dan blokir')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Kirim laporan' })).toBeNull();
    expect(tables()).toEqual(['messages']);
    expect(tables()).not.toContain('reports');
    expect(tables()).not.toContain('rpc:set_blocking_for_session');
  });

  it.each([
    ['success', {}],
    ['already reported (23505)', { error: { code: '23505' }, status: 409 }],
  ])('%s: prefetches sender, reports, blocks, and goes to /messages', async (_n, response) => {
    rec.answer('messages', found);
    rec.answer('reports', response);
    await open(params);

    await submit('Kirim laporan dan blokir');

    expect(tables()).toEqual(['messages', 'reports', 'rpc:set_blocking_for_session']);
    expect(rec.calls[2].ops[0]).toEqual([
      'rpc',
      { expected_user_id: ME, target_user_id: SENDER, blocking: true },
    ]);
    expect(router.dismissTo).toHaveBeenCalledWith('/messages');
  });

  it('still blocks when the sender blocks while the report screen is open', async () => {
    // First read (on screen open) sees the message; subsequent reads are hidden by sender block.
    rec.answer('messages', found, { data: null });
    rec.answer('reports', {});
    await open(params);

    await submit('Kirim laporan dan blokir');

    expect(tables()).toEqual(['messages', 'reports', 'rpc:set_blocking_for_session']);
    expect(rec.calls[2].ops[0]).toEqual([
      'rpc',
      { expected_user_id: ME, target_user_id: SENDER, blocking: true },
    ]);
    expect(router.dismissTo).toHaveBeenCalledWith('/messages');
    expect(screen.queryByText(NOT_BLOCKED)).toBeNull();
  });

  it('does not block when the report fails', async () => {
    rec.answer('messages', found);
    rec.answer('reports', { error: { code: 'XX000' }, status: 500 });
    await open(params);

    await submit('Kirim laporan dan blokir');

    expect(screen.getByText('Laporan belum terkirim. Coba lagi.')).toBeTruthy();
    expect(tables()).toEqual(['messages', 'reports']);
    expect(router.dismissTo).not.toHaveBeenCalled();
  });

  it('offers "Blokir <username>" when the block fails, which then goes to /messages', async () => {
    rec.answer('messages', found);
    rec.answer('rpc:set_blocking_for_session', { error: { code: 'XX000' }, status: 500 }, {});
    await open(params);

    await submit('Kirim laporan dan blokir');

    expect(screen.getByText(THANKS)).toBeTruthy();
    expect(screen.getByText(NOT_BLOCKED)).toBeTruthy();
    expect(button('Kembali ke Pesan')).toBeTruthy();
    expect(router.dismissTo).not.toHaveBeenCalled();
    await press('Blokir raka.run');
    await choose('Blokir');
    await settle();

    expect(router.dismissTo).toHaveBeenCalledWith('/messages');
  });

  it('offers "Coba blokir lagi" on network lookup failure and retries without re-reporting', async () => {
    const offline = { error: { message: 'offline' }, status: 0 };
    rec.answer('messages', offline, offline, found);
    rec.answer('reports', {});
    await open(params);

    await submit('Kirim laporan dan blokir');

    expect(screen.getByText(THANKS)).toBeTruthy();
    expect(screen.getByText(NETWORK_NOT_BLOCKED)).toBeTruthy();
    expect(button('Coba blokir lagi')).toBeTruthy();
    expect(button('Kembali ke Pesan')).toBeTruthy();
    expect(tables()).toEqual(['messages', 'reports', 'messages']);

    await press('Coba blokir lagi');

    expect(tables()).toEqual(['messages', 'reports', 'messages', 'messages', 'rpc:set_blocking_for_session']);
    expect(router.dismissTo).toHaveBeenCalledWith('/messages');
  });

  it('transitions "Coba blokir lagi" to unavailable when retry returns not_found', async () => {
    const offline = { error: { message: 'offline' }, status: 0 };
    rec.answer('messages', offline, offline, { data: null });
    rec.answer('reports', {});
    await open(params);

    await submit('Kirim laporan dan blokir');
    expect(button('Coba blokir lagi')).toBeTruthy();

    await press('Coba blokir lagi');

    expect(screen.getByText(UNAVAILABLE)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Coba blokir lagi' })).toBeNull();
    expect(button('Kembali ke Pesan')).toBeTruthy();
    expect(tables()).toEqual(['messages', 'reports', 'messages', 'messages']);
  });

  it('transitions "Coba blokir lagi" to "Blokir <username>" when lookup succeeds but block fails', async () => {
    const offline = { error: { message: 'offline' }, status: 0 };
    rec.answer('messages', offline, offline, found);
    rec.answer('reports', {});
    rec.answer('rpc:set_blocking_for_session', { error: { code: 'XX000' }, status: 500 }, {});
    await open(params);

    await submit('Kirim laporan dan blokir');
    await press('Coba blokir lagi');

    expect(screen.getByText(NOT_BLOCKED)).toBeTruthy();
    expect(button('Blokir raka.run')).toBeTruthy();
    expect(button('Kembali ke Pesan')).toBeTruthy();
    expect(router.dismissTo).not.toHaveBeenCalled();
  });

  it('shows a clear unavailable message with "Kembali ke Pesan" when sender was already gone', async () => {
    rec.answer('messages', { data: null });
    await open(params);

    await submit('Kirim laporan dan blokir');

    expect(screen.getByText(THANKS)).toBeTruthy();
    expect(screen.getByText(UNAVAILABLE)).toBeTruthy();
    expect(screen.queryByText(NOT_BLOCKED)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Blokir / })).toBeNull();
    expect(tables()).not.toContain('rpc:set_blocking_for_session');

    await press('Kembali ke Pesan');
    expect(router.dismissTo).toHaveBeenCalledWith('/messages');
  });

  it('ignores a prefetched sender from a previous session after account switch', async () => {
    const OTHER_ME = '00000000-0000-4000-8000-000000000010';
    rec.answer('messages', found, { data: null });
    await open(params);

    // Switch session before submitting; ReportScreen remounts on session change.
    await act(async () => {
      rec.fake.emit('SIGNED_IN', { user: { id: OTHER_ME } });
    });
    await settle();

    await submit('Kirim laporan dan blokir');

    expect(tables()).not.toContain('rpc:set_blocking_for_session');
    expect(screen.getByText(UNAVAILABLE)).toBeTruthy();
  });

  it('never blocks yourself', async () => {
    rec.answer('messages', { data: { author_id: ME, author: { username: 'dina.run' } } });
    await open(params);

    await submit('Kirim laporan dan blokir');

    expect(tables()).not.toContain('rpc:set_blocking_for_session');
    expect(screen.queryByRole('button', { name: /^Blokir / })).toBeNull();
    expect(screen.getByText(UNAVAILABLE)).toBeTruthy();
  });

  it.each(['post', 'reply', 'story'])('is ignored for a %s report', async (kind) => {
    await open({ ...params, kind });

    expect(screen.queryByRole('button', { name: 'Kirim laporan dan blokir' })).toBeNull();
    await submit('Kirim laporan');

    expect(screen.getByText(THANKS)).toBeTruthy();
    expect(screen.queryByText(NOT_BLOCKED)).toBeNull();
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
    expect(tables()).not.toContain('rpc:set_blocking_for_session');
    expect(router.dismissTo).not.toHaveBeenCalled();
  });
});
