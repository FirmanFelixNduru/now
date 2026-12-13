// F6-2: notification settings data layer tests against the real module with recordingSupabase.
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  getNotificationSettings,
  normalizeNotificationSettings,
  setNotificationSetting,
  type NotificationCategory,
} from '../../src/features/notifications/settings';
import { answer, calls, fake, reset, supabase } from '../helpers/recordingSupabase';

jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));

const UID_A = '11111111-1111-4111-8111-111111111111';
const UID_B = '22222222-2222-4222-8222-222222222222';

const signIn = (id: string) => fake.emit('SIGNED_IN', { user: { id } });

beforeEach(() => {
  fake.reset();
  reset();
  signIn(UID_A);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('getNotificationSettings', () => {
  it('queries notification_settings for expectedUserId and normalizes empty rows to defaults', async () => {
    answer('notification_settings', { data: [] });

    const result = await getNotificationSettings(UID_A);

    expect(result).toEqual({
      settings: { like: true, follow: true, reply: true },
      error: null,
    });
    expect(result.settings).not.toBe(DEFAULT_NOTIFICATION_SETTINGS);
    expect(calls).toEqual([
      {
        table: 'notification_settings',
        ops: [
          ['select', 'category, enabled'],
          ['eq', 'user_id', UID_A],
        ],
      },
    ]);
  });

  it('merges valid server rows over defaults and ignores unknown categories or invalid shapes', async () => {
    answer('notification_settings', {
      data: [
        { category: 'like', enabled: false },
        { category: 'follow', enabled: 'false' },
        { category: 'reply', enabled: 0 },
        { category: 'dm', enabled: false },
        null,
        'unexpected',
        { category: 'reply', enabled: false },
      ],
    });

    const result = await getNotificationSettings(UID_A);

    expect(result).toEqual({
      settings: { like: false, follow: true, reply: false },
      error: null,
    });
    expect(normalizeNotificationSettings([{ category: 'follow', enabled: false }])).toEqual({
      like: true,
      follow: false,
      reply: true,
    });
  });

  it('makes no network request when signed out, invalid UUID, or UID does not match session', async () => {
    fake.emit('SIGNED_OUT', null);
    expect(await getNotificationSettings(UID_A)).toEqual({
      settings: null,
      error: 'unauthenticated',
    });

    signIn(UID_A);
    expect(await getNotificationSettings('not-a-uuid')).toEqual({
      settings: null,
      error: 'invalid',
    });
    expect(await getNotificationSettings('')).toEqual({
      settings: null,
      error: 'invalid',
    });
    expect(await getNotificationSettings(UID_B)).toEqual({
      settings: null,
      error: 'forbidden',
    });

    expect(calls).toEqual([]);
  });

  it.each([
    ['HTTP 408', { error: { message: 'Request Timeout' }, status: 408 }, 'timeout'],
    ['HTTP 504', { error: { message: 'Gateway Timeout' }, status: 504 }, 'timeout'],
    ['Postgres statement timeout 57014', { error: { code: '57014', message: 'canceled' }, status: 500 }, 'timeout'],
    ['HTTP 401', { error: { message: 'Unauthorized' }, status: 401 }, 'unauthenticated'],
    ['PGRST301', { error: { code: 'PGRST301', message: 'JWT expired' }, status: 400 }, 'unauthenticated'],
    ['PGRST302', { error: { code: 'PGRST302', message: 'JWT missing' }, status: 400 }, 'unauthenticated'],
    ['42501 unauthenticated', { error: { code: '42501', message: 'unauthenticated' }, status: 403 }, 'unauthenticated'],
    ['HTTP 403', { error: { message: 'Forbidden' }, status: 403 }, 'forbidden'],
    ['42501 session_mismatch', { error: { code: '42501', message: 'session_mismatch' }, status: 400 }, 'forbidden'],
    ['42501 RLS violation', { error: { code: '42501', message: 'new row violates row-level security' }, status: 400 }, 'forbidden'],
    ['22023 invalid_notification_setting', { error: { code: '22023', message: 'invalid_notification_setting' }, status: 400 }, 'invalid'],
    ['22P02 invalid_text_representation', { error: { code: '22P02', message: 'invalid input syntax' }, status: 400 }, 'invalid'],
    ['23502 not_null_violation', { error: { code: '23502', message: 'null value' }, status: 400 }, 'invalid'],
    ['23514 check_violation', { error: { code: '23514', message: 'check constraint' }, status: 400 }, 'invalid'],
    ['status 0 network', { error: { message: 'Failed to fetch' }, status: 0 }, 'network'],
    ['HTTP 500 network', { error: { message: 'Internal Server Error' }, status: 500 }, 'network'],
    ['non-array payload', { data: null, error: null, status: 200 }, 'network'],
    ['object payload instead of array', { data: { like: false }, error: null, status: 200 }, 'network'],
  ])('maps %s to %s', async (_label, response, expected) => {
    answer('notification_settings', response);

    const result = await getNotificationSettings(UID_A);

    expect(result).toEqual({ settings: null, error: expected });
  });

  it('maps thrown AbortError to timeout and non-abort exception to network', async () => {
    const abortError = Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    jest.spyOn(supabase, 'from').mockImplementationOnce(() => ({
      select: () => ({
        eq: () => Promise.reject(abortError),
      }),
    }) as never);

    expect(await getNotificationSettings(UID_A)).toEqual({ settings: null, error: 'timeout' });

    jest.spyOn(supabase, 'from').mockImplementationOnce(() => ({
      select: () => ({
        eq: () => Promise.reject(new Error('socket hang up')),
      }),
    }) as never);

    expect(await getNotificationSettings(UID_A)).toEqual({ settings: null, error: 'network' });
  });

  it('discards read result when sessionVersion changes while in flight (including re-login as same account)', async () => {
    answer('notification_settings', { data: [{ category: 'like', enabled: false }] });
    const pendingSwitch = getNotificationSettings(UID_A);
    signIn(UID_B);
    expect(await pendingSwitch).toEqual({ settings: null, error: 'unauthenticated' });

    signIn(UID_A);
    answer('notification_settings', { data: [{ category: 'like', enabled: false }] });
    const pendingRelogin = getNotificationSettings(UID_A);
    fake.emit('SIGNED_OUT', null);
    signIn(UID_A);
    expect(await pendingRelogin).toEqual({ settings: null, error: 'unauthenticated' });
  });
});

describe('setNotificationSetting', () => {
  it('calls set_notification_setting RPC with exact arguments and handles array or object response', async () => {
    answer('rpc:set_notification_setting', {
      data: [{ category: 'follow', enabled: false }],
    });

    const first = await setNotificationSetting(UID_A, 'follow', false);
    expect(first).toEqual({
      setting: { category: 'follow', enabled: false },
      error: null,
    });

    answer('rpc:set_notification_setting', {
      data: { category: 'reply', enabled: true },
    });

    const second = await setNotificationSetting(UID_A, 'reply', true);
    expect(second).toEqual({
      setting: { category: 'reply', enabled: true },
      error: null,
    });

    expect(calls).toEqual([
      {
        table: 'rpc:set_notification_setting',
        ops: [['rpc', { p_user_id: UID_A, p_category: 'follow', p_enabled: false }]],
      },
      {
        table: 'rpc:set_notification_setting',
        ops: [['rpc', { p_user_id: UID_A, p_category: 'reply', p_enabled: true }]],
      },
    ]);
  });

  it('makes no network request for missing session, invalid UUID, mismatched UID, unknown category, or non-boolean', async () => {
    fake.emit('SIGNED_OUT', null);
    expect(await setNotificationSetting(UID_A, 'like', false)).toEqual({
      setting: null,
      error: 'unauthenticated',
    });

    signIn(UID_A);
    expect(await setNotificationSetting('invalid-uuid', 'like', false)).toEqual({
      setting: null,
      error: 'invalid',
    });
    expect(await setNotificationSetting(UID_B, 'like', false)).toEqual({
      setting: null,
      error: 'forbidden',
    });
    expect(
      await setNotificationSetting(UID_A, 'dm' as NotificationCategory, false),
    ).toEqual({
      setting: null,
      error: 'invalid',
    });
    expect(
      await setNotificationSetting(UID_A, 'like', 'false' as unknown as boolean),
    ).toEqual({
      setting: null,
      error: 'invalid',
    });
    expect(
      await setNotificationSetting(UID_A, 'like', null as unknown as boolean),
    ).toEqual({
      setting: null,
      error: 'invalid',
    });

    expect(calls).toEqual([]);
  });

  it.each([
    ['HTTP 408', { error: { message: 'Request Timeout' }, status: 408 }, 'timeout'],
    ['HTTP 504', { error: { message: 'Gateway Timeout' }, status: 504 }, 'timeout'],
    ['HTTP 401', { error: { message: 'Unauthorized' }, status: 401 }, 'unauthenticated'],
    ['PGRST301', { error: { code: 'PGRST301', message: 'JWT expired' }, status: 400 }, 'unauthenticated'],
    ['42501 unauthenticated', { error: { code: '42501', message: 'unauthenticated' }, status: 403 }, 'unauthenticated'],
    ['HTTP 403', { error: { message: 'Forbidden' }, status: 403 }, 'forbidden'],
    ['42501 session_mismatch', { error: { code: '42501', message: 'session_mismatch' }, status: 400 }, 'forbidden'],
    ['22023 invalid', { error: { code: '22023', message: 'invalid_notification_setting' }, status: 400 }, 'invalid'],
    ['22P02 invalid', { error: { code: '22P02', message: 'invalid uuid' }, status: 400 }, 'invalid'],
    ['23502 invalid', { error: { code: '23502', message: 'not null' }, status: 400 }, 'invalid'],
    ['23514 invalid', { error: { code: '23514', message: 'check' }, status: 400 }, 'invalid'],
    ['status 0 network', { error: { message: 'offline' }, status: 0 }, 'network'],
    ['empty array response', { data: [], error: null, status: 200 }, 'network'],
    ['mismatched category response', { data: [{ category: 'follow', enabled: false }], error: null, status: 200 }, 'network'],
    ['mismatched enabled response', { data: [{ category: 'like', enabled: true }], error: null, status: 200 }, 'network'],
    ['null data response', { data: null, error: null, status: 200 }, 'network'],
  ])('maps write %s to %s', async (_label, response, expected) => {
    answer('rpc:set_notification_setting', response);

    const result = await setNotificationSetting(UID_A, 'like', false);

    expect(result).toEqual({ setting: null, error: expected });
  });

  it('maps thrown AbortError to timeout and non-abort exception to network on write', async () => {
    const abortError = Object.assign(new Error('Aborted'), { name: 'AbortError' });
    jest.spyOn(supabase, 'rpc').mockImplementationOnce(() => Promise.reject(abortError) as never);

    expect(await setNotificationSetting(UID_A, 'like', false)).toEqual({
      setting: null,
      error: 'timeout',
    });

    jest.spyOn(supabase, 'rpc').mockImplementationOnce(() => Promise.reject(new Error('reset')) as never);

    expect(await setNotificationSetting(UID_A, 'like', false)).toEqual({
      setting: null,
      error: 'network',
    });
  });

  it('discards write result and thrown errors when sessionVersion changes while in flight', async () => {
    answer('rpc:set_notification_setting', {
      data: [{ category: 'like', enabled: false }],
    });
    const pendingSuccess = setNotificationSetting(UID_A, 'like', false);
    fake.emit('SIGNED_OUT', null);
    expect(await pendingSuccess).toEqual({ setting: null, error: 'unauthenticated' });

    signIn(UID_A);
    let rejectRpc: (reason?: unknown) => void = () => {};
    jest.spyOn(supabase, 'rpc').mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectRpc = reject;
        }) as never,
    );
    const pendingError = setNotificationSetting(UID_A, 'like', false);
    signIn(UID_B);
    rejectRpc(new Error('network drop'));
    expect(await pendingError).toEqual({ setting: null, error: 'unauthenticated' });
  });
});
