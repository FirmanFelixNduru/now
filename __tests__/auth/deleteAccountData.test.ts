// F8-1 acceptance criteria (section 9, Unit/UI item 2): src/features/auth/deleteAccount.ts.
import {
  DELETE_CONFIRM_WORD,
  deleteMyAccount,
  isDeleteConfirmationValid,
} from '../../src/features/auth/deleteAccount';
import * as session from '../../src/features/auth/session';
import * as communityData from '../../src/features/community/data';
import * as rec from '../helpers/recordingSupabase';

jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));

const CONSOLE = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
const UID_A = '11111111-1111-4111-8111-111111111111';
const UID_B = '22222222-2222-4222-8222-222222222222';

let clearCacheSpy: jest.SpyInstance;
let signOutSpy: jest.SpyInstance;

beforeEach(() => {
  rec.reset();
  rec.fake.reset();
  rec.fake.emit('SIGNED_IN', { user: { id: UID_A } });
  clearCacheSpy = jest.spyOn(communityData, 'clearCommunityCache');
  signOutSpy = jest.spyOn(session, 'signOut');
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('isDeleteConfirmationValid', () => {
  it.each([
    [DELETE_CONFIRM_WORD, true],
    ['hapus', true],
    ['  HaPuS  ', true],
    ['', false],
    ['HAPU', false],
    ['HAPUS!', false],
    ['hapus akun', false],
  ])('validates %j -> %s', (input, expected) => {
    expect(isDeleteConfirmationValid(input)).toBe(expected);
  });
});

describe('deleteMyAccount validation & ordering', () => {
  it('returns unauthenticated without calling RPC when signed out', async () => {
    rec.fake.emit('SIGNED_OUT', null);

    expect(await deleteMyAccount(UID_A)).toEqual({ deleted: false, error: 'unauthenticated' });
    expect(rec.calls).toEqual([]);
    expect(rec.storage.remove).not.toHaveBeenCalled();
    expect(signOutSpy).not.toHaveBeenCalled();
  });

  it.each(['', 'not-a-uuid', UID_B])(
    'returns forbidden without calling RPC for mismatched/invalid expectedUserId %j',
    async (badId) => {
      expect(await deleteMyAccount(badId)).toEqual({ deleted: false, error: 'forbidden' });
      expect(rec.calls).toEqual([]);
      expect(rec.storage.remove).not.toHaveBeenCalled();
      expect(signOutSpy).not.toHaveBeenCalled();
    },
  );

  it('calls delete_my_account BEFORE Storage remove, filters to own valid paths only, clears cache and signs out', async () => {
    const consoleSpies = CONSOLE.map((method) => jest.spyOn(console, method));
    const ownMedia = `${UID_A}/p_abcd1234.jpg`;
    const ownDm = `${UID_A}/dmkey1234.jpg`;
    const peerDm = `${UID_B}/peerkey01.jpg`;
    const invalidPath = `${UID_A}/../escape.jpg`;

    rec.answer('rpc:delete_my_account', {
      data: [
        {
          own_media_paths: [ownMedia, ownMedia, peerDm, invalidPath, 123, null],
          own_dm_paths: [ownDm, peerDm, 'not-a-path'],
        },
      ],
    });

    const result = await deleteMyAccount(UID_A);

    expect(result).toEqual({ deleted: true, error: null });
    expect(rec.calls).toEqual([
      { table: 'rpc:delete_my_account', ops: [['rpc', { p_user_id: UID_A }]] },
    ]);
    // RPC happens strictly before any Storage remove
    expect(rec.events[0]).toBe('rpc:delete_my_account');
    expect(rec.events.slice(1)).toEqual(['remove', 'remove']);
    expect(rec.buckets).toEqual(['media', 'dm']);
    expect(rec.storage.remove).toHaveBeenNthCalledWith(1, [ownMedia]);
    expect(rec.storage.remove).toHaveBeenNthCalledWith(2, [ownDm]);
    expect(clearCacheSpy).toHaveBeenCalledTimes(1);
    expect(signOutSpy).toHaveBeenCalledTimes(1);
    expect(session.currentUserId()).toBeNull();
    consoleSpies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

  it('chunks best-effort removal into batches of 100 and never fails deletion if Storage remove errors or stalls', async () => {
    jest.useFakeTimers();
    const manyMedia = Array.from({ length: 120 }, (_, i) => `${UID_A}/file_${i}.jpg`);
    rec.answer('rpc:delete_my_account', {
      data: [{ own_media_paths: manyMedia, own_dm_paths: [`${UID_A}/dm01.jpg`] }],
    });
    // First media chunk rejects, dm chunk hangs forever (> 3s budget)
    rec.storage.remove
      .mockRejectedValueOnce(new Error('storage down'))
      .mockImplementationOnce(() => new Promise(() => {}))
      .mockResolvedValueOnce({ data: [], error: null });

    const promise = deleteMyAccount(UID_A);
    await jest.advanceTimersByTimeAsync(3100);
    const result = await promise;

    expect(result).toEqual({ deleted: true, error: null });
    expect(clearCacheSpy).toHaveBeenCalledTimes(1);
    expect(signOutSpy).toHaveBeenCalledTimes(1);
  });

  it('NEVER calls Storage remove when RPC fails', async () => {
    rec.answer('rpc:delete_my_account', {
      error: { code: 'XX000', message: 'boom' },
      status: 500,
    });

    const result = await deleteMyAccount(UID_A);

    expect(result).toEqual({ deleted: false, error: 'network' });
    expect(rec.storage.remove).not.toHaveBeenCalled();
    expect(clearCacheSpy).not.toHaveBeenCalled();
    expect(signOutSpy).not.toHaveBeenCalled();
  });
});

describe('deleteMyAccount error mapping & timeout probe', () => {
  it.each([
    ['status 401', { error: { message: 'jwt expired' }, status: 401 }],
    ['PGRST301', { error: { code: 'PGRST301', message: 'jwt' }, status: 400 }],
    ['PGRST302', { error: { code: 'PGRST302', message: 'jwt' }, status: 400 }],
    ['42501 unauthenticated', { error: { code: '42501', message: 'unauthenticated' }, status: 403 }],
  ])('maps %s to unauthenticated, clears cache and signs out', async (_label, response) => {
    rec.answer('rpc:delete_my_account', response);

    const result = await deleteMyAccount(UID_A);

    expect(result).toEqual({ deleted: false, error: 'unauthenticated' });
    expect(rec.storage.remove).not.toHaveBeenCalled();
    expect(clearCacheSpy).toHaveBeenCalledTimes(1);
    expect(signOutSpy).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['status 403', { error: { message: 'denied' }, status: 403 }],
    ['42501 session_mismatch', { error: { code: '42501', message: 'session_mismatch' }, status: 400 }],
  ])('maps %s to forbidden without signing out', async (_label, response) => {
    rec.answer('rpc:delete_my_account', response);

    const result = await deleteMyAccount(UID_A);

    expect(result).toEqual({ deleted: false, error: 'forbidden' });
    expect(rec.storage.remove).not.toHaveBeenCalled();
    expect(signOutSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['status 0', { error: { message: 'offline' }, status: 0 }],
    ['status 500', { error: { message: 'internal' }, status: 500 }],
    ['thrown network Error', { reject: new Error('network down') }],
  ])('maps %s to network without signing out', async (_label, response) => {
    rec.answer('rpc:delete_my_account', response);

    const result = await deleteMyAccount(UID_A);

    expect(result).toEqual({ deleted: false, error: 'network' });
    expect(rec.storage.remove).not.toHaveBeenCalled();
    expect(signOutSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['status 408 + session from session_id claim', { error: { message: 'timeout' }, status: 408 }, { data: { user: null }, error: { status: 403, message: 'Session from session_id claim in JWT does not exist' } }],
    ['status 504 + user_not_found', { error: { message: 'gateway' }, status: 504 }, { data: { user: null }, error: { code: 'user_not_found' } }],
    ['thrown AbortError + session_not_found', { reject: Object.assign(new Error('aborted'), { name: 'AbortError' }) }, { data: { user: null }, error: { code: 'session_not_found' } }],
    ['code 57014 + JWT sub claim gone', { error: { code: '57014', message: 'statement timeout' }, status: 500 }, { data: { user: null }, error: { message: 'User from sub claim in JWT does not exist' } }],
  ])('timeout probe (branch 1: user gone): %s -> deleted=true + signOut', async (_label, rpcResp, probeResp) => {
    rec.answer('rpc:delete_my_account', rpcResp);
    rec.getUser.mockResolvedValueOnce(probeResp);

    const result = await deleteMyAccount(UID_A);

    expect(result).toEqual({ deleted: true, error: null });
    expect(rec.getUser).toHaveBeenCalledTimes(1);
    expect(rec.storage.remove).not.toHaveBeenCalled();
    expect(clearCacheSpy).toHaveBeenCalledTimes(1);
    expect(signOutSpy).toHaveBeenCalledTimes(1);
  });

  it('timeout probe (branch 2: user still exists) -> error=timeout without signOut', async () => {
    rec.answer('rpc:delete_my_account', { error: { message: 'timed out' }, status: 504 });
    rec.getUser.mockResolvedValueOnce({ data: { user: { id: UID_A } }, error: null });

    const result = await deleteMyAccount(UID_A);

    expect(result).toEqual({ deleted: false, error: 'timeout' });
    expect(rec.getUser).toHaveBeenCalledTimes(1);
    expect(rec.storage.remove).not.toHaveBeenCalled();
    expect(signOutSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['generic 401 expired JWT (not user_not_found)', async () => ({ data: { user: null }, error: { status: 401, code: 'bad_jwt', message: 'token is expired' } })],
    ['generic 403 proxy refusal', async () => ({ data: { user: null }, error: { status: 403, message: 'forbidden' } })],
    ['probe network error', async () => ({ data: { user: null }, error: { status: 0, message: 'offline' } })],
    ['probe throws', async () => { throw new Error('offline'); }],
    ['probe returns null user without auth error', async () => ({ data: { user: null }, error: null })],
  ])('timeout probe (branch 3: %s) -> error=uncertain without signOut', async (_label, impl) => {
    rec.answer('rpc:delete_my_account', { error: { message: 'Request timeout' }, status: 408 });
    rec.getUser.mockImplementationOnce(impl);

    const result = await deleteMyAccount(UID_A);

    expect(result).toEqual({ deleted: false, error: 'uncertain' });
    expect(rec.getUser).toHaveBeenCalledTimes(1);
    expect(signOutSpy).not.toHaveBeenCalled();
    expect(session.currentUserId()).toBe(UID_A);
  });
});

describe('deleteMyAccount sessionVersion isolation', () => {
  it('ignores RPC completion when sessionVersion changes while RPC is in flight', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    rec.answer('rpc:delete_my_account', {
      gate,
      data: [{ own_media_paths: [`${UID_A}/p_abcd1234.jpg`], own_dm_paths: [] }],
    });

    const pending = deleteMyAccount(UID_A);
    rec.fake.emit('SIGNED_IN', { user: { id: UID_B } });
    release();

    const result = await pending;

    expect(result).toEqual({ deleted: false, error: 'unauthenticated' });
    expect(rec.storage.remove).not.toHaveBeenCalled();
    expect(signOutSpy).not.toHaveBeenCalled();
    expect(session.currentUserId()).toBe(UID_B);
  });

  it('ignores timeout probe result when sessionVersion changes during getUser()', async () => {
    let releaseProbe = () => {};
    rec.answer('rpc:delete_my_account', { error: { message: 'timeout' }, status: 504 });
    rec.getUser.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          releaseProbe = () => resolve({ data: { user: null }, error: { status: 401 } });
        }),
    );

    const pending = deleteMyAccount(UID_A);
    await Promise.resolve();
    await Promise.resolve();
    rec.fake.emit('SIGNED_IN', { user: { id: UID_B } });
    releaseProbe();

    const result = await pending;

    expect(result).toEqual({ deleted: false, error: 'unauthenticated' });
    expect(signOutSpy).not.toHaveBeenCalled();
    expect(session.currentUserId()).toBe(UID_B);
  });
});
