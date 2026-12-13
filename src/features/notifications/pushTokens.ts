// Push token data layer. Contract: docs/contracts/F7-1.md, section 4.3.
// Never logs FCM tokens, UIDs, or raw server error messages.
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import { supabase } from '../../lib/supabase';
import { UUID } from '../../lib/uuid';
import {
  currentSessionVersion,
  currentUserId,
  registerBeforeSignOut,
} from '../auth/session';

export type PushTokenPlatform = 'android' | 'ios';
export type PushTokenProvider = 'fcm';
export type PushTokenError =
  | 'invalid'
  | 'unauthenticated'
  | 'forbidden'
  | 'network'
  | 'timeout';

export type PushTokenRegisterResult = {
  registered: boolean;
  updatedAt: string | null;
  error: PushTokenError | null;
};

export type PushTokenRevokeResult = {
  revoked: boolean;
  error: PushTokenError | null;
};

const DEVICE_ID_KEY = 'now_push_device_id';
const TOKEN_PATTERN = /^[A-Za-z0-9_.:-]+$/;
const INVALID_CODES = new Set(['22023', '22P02', '23502', '23514']);
const UNAUTH_CODES = new Set(['PGRST301', 'PGRST302']);

let cachedDeviceId: string | null = null;

export function isValidPushToken(token: unknown): token is string {
  return (
    typeof token === 'string' &&
    token.length >= 32 &&
    token.length <= 512 &&
    TOKEN_PATTERN.test(token)
  );
}

export function resetPushDeviceIdCacheForTests(): void {
  cachedDeviceId = null;
}

async function readStoredDeviceId(): Promise<string | null> {
  if (cachedDeviceId && UUID.test(cachedDeviceId)) return cachedDeviceId;
  try {
    const stored = await SecureStore.getItemAsync(DEVICE_ID_KEY);
    if (stored && UUID.test(stored)) {
      cachedDeviceId = stored;
      return stored;
    }
  } catch {
    // Fall through cleanly if SecureStore is unavailable.
  }
  return null;
}

export async function getOrCreatePushDeviceId(): Promise<string> {
  const existing = await readStoredDeviceId();
  if (existing) return existing;
  const fresh = Crypto.randomUUID();
  cachedDeviceId = fresh;
  try {
    await SecureStore.setItemAsync(DEVICE_ID_KEY, fresh);
  } catch {
    // Keep the in-memory ID for the active process if Keystore write fails.
  }
  return fresh;
}

function isAbortOrTimeout(error: unknown, status?: number): boolean {
  if (status === 408 || status === 504) return true;
  if (!error || typeof error !== 'object') return false;
  const candidate = error as {
    name?: unknown;
    code?: unknown;
    message?: unknown;
    details?: unknown;
  };
  if (candidate.name === 'AbortError') return true;
  if (
    candidate.code === 'ABORT_ERR' ||
    candidate.code === 'ETIMEDOUT' ||
    candidate.code === '57014'
  ) {
    return true;
  }
  const text = `${typeof candidate.message === 'string' ? candidate.message : ''} ${
    typeof candidate.details === 'string' ? candidate.details : ''
  }`;
  return /abort|timeout|timed out/i.test(text);
}

function mapPushTokenError(error: unknown, status?: number): PushTokenError {
  if (isAbortOrTimeout(error, status)) return 'timeout';
  const record =
    error && typeof error === 'object'
      ? (error as { code?: unknown; message?: unknown })
      : null;
  const code = typeof record?.code === 'string' ? record.code : '';
  const message = typeof record?.message === 'string' ? record.message : '';

  if (
    status === 401 ||
    UNAUTH_CODES.has(code) ||
    (code === '42501' && message.toLowerCase().includes('unauthenticated'))
  ) {
    return 'unauthenticated';
  }
  if (status === 403 || code === '42501') return 'forbidden';
  if (INVALID_CODES.has(code)) return 'invalid';
  return 'network';
}

function validateSessionUser(expectedUserId: string): PushTokenError | null {
  const uid = currentUserId();
  if (!uid) return 'unauthenticated';
  if (typeof expectedUserId !== 'string' || !UUID.test(expectedUserId)) return 'invalid';
  if (expectedUserId !== uid) return 'forbidden';
  return null;
}

export async function registerPushToken(
  expectedUserId: string,
  token: string,
  platform: PushTokenPlatform = 'android',
): Promise<PushTokenRegisterResult> {
  const session = currentSessionVersion();
  const validationError = validateSessionUser(expectedUserId);
  if (validationError) return { registered: false, updatedAt: null, error: validationError };
  if ((platform !== 'android' && platform !== 'ios') || !isValidPushToken(token)) {
    return { registered: false, updatedAt: null, error: 'invalid' };
  }

  const deviceId = await getOrCreatePushDeviceId();
  if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
    return { registered: false, updatedAt: null, error: 'unauthenticated' };
  }

  try {
    const { data, error, status } = await supabase.rpc('register_push_token', {
      p_user_id: expectedUserId,
      p_device_id: deviceId,
      p_platform: platform,
      p_provider: 'fcm',
      p_token: token,
    });

    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { registered: false, updatedAt: null, error: 'unauthenticated' };
    }
    if (error) return { registered: false, updatedAt: null, error: mapPushTokenError(error, status) };

    const row = Array.isArray(data) ? data[0] : data;
    if (
      !row ||
      typeof row !== 'object' ||
      (row as { device_id?: unknown }).device_id !== deviceId ||
      (row as { platform?: unknown }).platform !== platform ||
      (row as { provider?: unknown }).provider !== 'fcm'
    ) {
      return { registered: false, updatedAt: null, error: 'network' };
    }

    const updatedAt =
      typeof (row as { updated_at?: unknown }).updated_at === 'string'
        ? ((row as { updated_at: string }).updated_at)
        : null;
    return { registered: true, updatedAt, error: null };
  } catch (thrown) {
    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { registered: false, updatedAt: null, error: 'unauthenticated' };
    }
    return { registered: false, updatedAt: null, error: mapPushTokenError(thrown) };
  }
}

export async function revokePushToken(expectedUserId: string): Promise<PushTokenRevokeResult> {
  const session = currentSessionVersion();
  const validationError = validateSessionUser(expectedUserId);
  if (validationError) return { revoked: false, error: validationError };

  const deviceId = await readStoredDeviceId();
  if (!deviceId) return { revoked: false, error: null };
  if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
    return { revoked: false, error: 'unauthenticated' };
  }

  try {
    const { data, error, status } = await supabase.rpc('revoke_push_token', {
      p_user_id: expectedUserId,
      p_device_id: deviceId,
    });

    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { revoked: false, error: 'unauthenticated' };
    }
    if (error) return { revoked: false, error: mapPushTokenError(error, status) };
    return { revoked: data === true, error: null };
  } catch (thrown) {
    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { revoked: false, error: 'unauthenticated' };
    }
    return { revoked: false, error: mapPushTokenError(thrown) };
  }
}

// Best-effort token revocation right before local signOut clears the JWT.
registerBeforeSignOut(async (uid) => {
  await revokePushToken(uid);
});
