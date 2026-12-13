// F7-1: Push token data layer & signOut revocation tests. Contract: docs/contracts/F7-1.md §4.3 & §6.
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import { registerBeforeSignOut, signOut } from '../../src/features/auth/session';
import {
  getOrCreatePushDeviceId,
  isValidPushToken,
  registerPushToken,
  resetPushDeviceIdCacheForTests,
  revokePushToken,
} from '../../src/features/notifications/pushTokens';
import { fake, supabase } from '../helpers/fakeSupabase';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const DEVICE_ID = '33333333-3333-4333-8333-333333333333';
const VALID_TOKEN = 'fcm_token_test_value_1234567890abcdef_ABCDEF:0987654321';

describe('pushTokens data layer (F7-1)', () => {
  beforeEach(() => {
    fake.reset();
    resetPushDeviceIdCacheForTests();
    jest.restoreAllMocks();
    jest.spyOn(Crypto, 'randomUUID').mockReturnValue(DEVICE_ID);
    jest.spyOn(SecureStore, 'getItemAsync').mockResolvedValue(null);
    jest.spyOn(SecureStore, 'setItemAsync').mockResolvedValue(undefined);
  });

  it('validates FCM token format and length strictly', () => {
    expect(isValidPushToken(VALID_TOKEN)).toBe(true);
    expect(isValidPushToken('short_token')).toBe(false);
    expect(isValidPushToken('a'.repeat(513))).toBe(false);
    expect(isValidPushToken(`${VALID_TOKEN} space`)).toBe(false);
    expect(isValidPushToken(`${VALID_TOKEN}\nnewline`)).toBe(false);
    expect(isValidPushToken(null)).toBe(false);
  });

  it('persists generated device_id in SecureStore and survives SecureStore write failures', async () => {
    const id1 = await getOrCreatePushDeviceId();
    expect(id1).toBe(DEVICE_ID);
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith('now_push_device_id', DEVICE_ID);

    resetPushDeviceIdCacheForTests();
    jest.spyOn(SecureStore, 'setItemAsync').mockRejectedValueOnce(new Error('keystore locked'));
    const id2 = await getOrCreatePushDeviceId();
    expect(id2).toBe(DEVICE_ID);
  });

  it('rejects unauthenticated, mismatched UID, and invalid inputs without RPC calls', async () => {
    const rpcSpy = jest.spyOn(supabase, 'rpc');

    expect(await registerPushToken(USER_A, VALID_TOKEN)).toEqual({
      registered: false,
      updatedAt: null,
      error: 'unauthenticated',
    });

    fake.emit('SIGNED_IN', { user: { id: USER_A } });
    expect(await registerPushToken('not-uuid', VALID_TOKEN)).toEqual({
      registered: false,
      updatedAt: null,
      error: 'invalid',
    });
    expect(await registerPushToken(USER_B, VALID_TOKEN)).toEqual({
      registered: false,
      updatedAt: null,
      error: 'forbidden',
    });
    expect(await registerPushToken(USER_A, 'too_short')).toEqual({
      registered: false,
      updatedAt: null,
      error: 'invalid',
    });
    expect(rpcSpy).not.toHaveBeenCalled();
  });

  it('registers push token with exact RPC arguments and maps server errors', async () => {
    fake.emit('SIGNED_IN', { user: { id: USER_A } });
    const rpcSpy = jest.spyOn(supabase, 'rpc').mockResolvedValueOnce({
      data: [
        {
          device_id: DEVICE_ID,
          platform: 'android',
          provider: 'fcm',
          updated_at: '2026-12-14T00:00:00Z',
        },
      ],
      error: null,
      status: 200,
    } as never);

    const ok = await registerPushToken(USER_A, VALID_TOKEN, 'android');
    expect(ok).toEqual({
      registered: true,
      updatedAt: '2026-12-14T00:00:00Z',
      error: null,
    });
    expect(rpcSpy).toHaveBeenCalledWith('register_push_token', {
      p_user_id: USER_A,
      p_device_id: DEVICE_ID,
      p_platform: 'android',
      p_provider: 'fcm',
      p_token: VALID_TOKEN,
    });

    rpcSpy.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'session_mismatch' }, status: 403 } as never);
    expect((await registerPushToken(USER_A, VALID_TOKEN)).error).toBe('forbidden');

    rpcSpy.mockResolvedValueOnce({ data: null, error: { code: '22023', message: 'invalid_push_token' }, status: 400 } as never);
    expect((await registerPushToken(USER_A, VALID_TOKEN)).error).toBe('invalid');

    rpcSpy.mockResolvedValueOnce({ data: null, error: { name: 'AbortError' }, status: 504 } as never);
    expect((await registerPushToken(USER_A, VALID_TOKEN)).error).toBe('timeout');

    rpcSpy.mockResolvedValueOnce({ data: null, error: { message: 'offline' }, status: 0 } as never);
    expect((await registerPushToken(USER_A, VALID_TOKEN)).error).toBe('network');
  });

  it('discards in-flight registration response when session changes mid-request', async () => {
    fake.emit('SIGNED_IN', { user: { id: USER_A } });
    let resolveRpc!: (value: unknown) => void;
    jest.spyOn(supabase, 'rpc').mockReturnValueOnce(
      new Promise((resolve) => {
        resolveRpc = resolve;
      }) as never,
    );

    const pending = registerPushToken(USER_A, VALID_TOKEN);
    await Promise.resolve();
    await Promise.resolve();
    fake.emit('SIGNED_IN', { user: { id: USER_B } });

    resolveRpc({
      data: [{ device_id: DEVICE_ID, platform: 'android', provider: 'fcm', updated_at: '2026-12-14T00:00:00Z' }],
      error: null,
      status: 200,
    });

    expect(await pending).toEqual({
      registered: false,
      updatedAt: null,
      error: 'unauthenticated',
    });
  });

  it('skips revoke RPC when no device_id exists, and revokes before signOut when registered', async () => {
    fake.emit('SIGNED_IN', { user: { id: USER_A } });
    const rpcSpy = jest.spyOn(supabase, 'rpc');

    // No stored device_id yet -> no RPC call needed.
    expect(await revokePushToken(USER_A)).toEqual({ revoked: false, error: null });
    expect(rpcSpy).not.toHaveBeenCalled();

    // Once stored, signOut invokes revoke_push_token before clearing session.
    jest.spyOn(SecureStore, 'getItemAsync').mockResolvedValue(DEVICE_ID);
    const callOrder: string[] = [];
    rpcSpy.mockImplementation((async (fn: string) => {
      callOrder.push(`rpc:${String(fn)}`);
      return { data: true, error: null, status: 200 };
    }) as unknown as typeof supabase.rpc);
    jest.spyOn(supabase.auth, 'signOut').mockImplementation(async () => {
      callOrder.push('auth:signOut');
      return { error: null } as never;
    });

    await signOut();
    expect(callOrder).toEqual(['rpc:revoke_push_token', 'auth:signOut']);
  });

  it('bounds signOut before-hook to 2.5s timeout and survives rejected or sync-throwing handlers without logging', async () => {
    jest.useFakeTimers();
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    fake.emit('SIGNED_IN', { user: { id: USER_A } });
    jest.spyOn(SecureStore, 'getItemAsync').mockResolvedValue(DEVICE_ID);
    jest
      .spyOn(supabase, 'rpc')
      .mockImplementation((() => new Promise(() => {})) as unknown as typeof supabase.rpc);
    const authSignOutSpy = jest
      .spyOn(supabase.auth, 'signOut')
      .mockResolvedValue({ error: null } as never);
    const unsubThrow = registerBeforeSignOut(() => {
      throw new Error('sync boom');
    });

    try {
      const pending = signOut();
      await jest.advanceTimersByTimeAsync(2500);
      await pending;

      expect(authSignOutSpy).toHaveBeenCalledWith({ scope: 'local' });
      expect(logSpy).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      unsubThrow();
      jest.useRealTimers();
    }
  });
});
