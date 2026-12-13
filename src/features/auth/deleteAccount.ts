// Account deletion data layer. Contract: docs/contracts/F8-1.md, section 4.3.
// Never log UIDs, storage paths, or raw server error messages.
import { supabase } from '../../lib/supabase';
import { UUID } from '../../lib/uuid';
import { clearCommunityCache } from '../community/data';
import { currentSessionVersion, currentUserId, signOut } from './session';

export type DeleteAccountError =
  | 'unauthenticated'
  | 'forbidden'
  | 'network'
  | 'timeout'
  | 'uncertain';

export type DeleteAccountResult = {
  deleted: boolean;
  error: DeleteAccountError | null;
};

export const DELETE_CONFIRM_WORD = 'HAPUS';

const UNAUTH_CODES = new Set(['PGRST301', 'PGRST302']);
const AUTH_GONE_CODES = new Set(['user_not_found', 'session_not_found']);
const OWN_STORAGE_PATH = /^[0-9a-f-]{36}\/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$/;
const CLEANUP_BUDGET_MS = 3000;
const CLEANUP_CHUNK = 100;

export function isDeleteConfirmationValid(input: string): boolean {
  return input.trim().toUpperCase() === DELETE_CONFIRM_WORD;
}

function isAbortOrTimeout(error: unknown, status?: number): boolean {
  if (status === 408 || status === 504) return true;
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { name?: unknown; code?: unknown; message?: unknown; details?: unknown };
  if (candidate.name === 'AbortError') return true;
  if (candidate.code === 'ABORT_ERR' || candidate.code === 'ETIMEDOUT' || candidate.code === '57014') {
    return true;
  }
  const text = `${typeof candidate.message === 'string' ? candidate.message : ''} ${
    typeof candidate.details === 'string' ? candidate.details : ''
  }`;
  return /abort|timeout|timed out/i.test(text);
}

function mapDeleteError(error: unknown, status?: number): Exclude<DeleteAccountError, 'uncertain'> {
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
  if (status === 403 || code === '42501') {
    return 'forbidden';
  }
  return 'network';
}

function filterOwnPaths(value: unknown, expectedUserId: string): string[] {
  if (!Array.isArray(value)) return [];
  const prefix = `${expectedUserId}/`;
  const unique = new Set<string>();
  for (const item of value) {
    if (
      typeof item === 'string' &&
      item.startsWith(prefix) &&
      OWN_STORAGE_PATH.test(item)
    ) {
      unique.add(item);
    }
  }
  return Array.from(unique);
}

async function removeBucketChunks(
  bucket: 'media' | 'dm',
  paths: string[],
  expectedUserId: string,
  session: number,
): Promise<void> {
  for (let i = 0; i < paths.length; i += CLEANUP_CHUNK) {
    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) return;
    const chunk = paths.slice(i, i + CLEANUP_CHUNK);
    await supabase.storage.from(bucket).remove(chunk).catch(() => null);
  }
}

async function bestEffortRemoveOwnMedia(
  mediaPaths: string[],
  dmPaths: string[],
  expectedUserId: string,
  session: number,
): Promise<void> {
  if (mediaPaths.length === 0 && dmPaths.length === 0) return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const work = Promise.all([
    removeBucketChunks('media', mediaPaths, expectedUserId, session),
    removeBucketChunks('dm', dmPaths, expectedUserId, session),
  ]).catch(() => null);
  const budget = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, CLEANUP_BUDGET_MS);
  });
  await Promise.race([work, budget]);
  if (timer !== null) clearTimeout(timer);
}

async function clearSessionAndCache(): Promise<void> {
  clearCommunityCache();
  await signOut();
}

function isUserGoneAuthError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const candidate = error as { code?: unknown; message?: unknown };
  if (typeof candidate.code === 'string' && AUTH_GONE_CODES.has(candidate.code)) return true;
  if (typeof candidate.message === 'string') {
    const lower = candidate.message.toLowerCase();
    if (
      lower.includes('user from sub claim') ||
      lower.includes('user not found') ||
      lower.includes('session from session_id claim')
    ) {
      return true;
    }
  }
  return false;
}

async function probeAfterTimeout(
  expectedUserId: string,
  session: number,
): Promise<DeleteAccountResult> {
  try {
    const { data, error } = await supabase.auth.getUser();
    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { deleted: false, error: 'unauthenticated' };
    }
    if (error) {
      if (isUserGoneAuthError(error)) {
        await clearSessionAndCache();
        return { deleted: true, error: null };
      }
      return { deleted: false, error: 'uncertain' };
    }
    if (data.user?.id === expectedUserId) {
      return { deleted: false, error: 'timeout' };
    }
    return { deleted: false, error: 'uncertain' };
  } catch {
    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { deleted: false, error: 'unauthenticated' };
    }
    return { deleted: false, error: 'uncertain' };
  }
}

export async function deleteMyAccount(expectedUserId: string): Promise<DeleteAccountResult> {
  const session = currentSessionVersion();
  const uid = currentUserId();
  if (!uid) return { deleted: false, error: 'unauthenticated' };
  if (typeof expectedUserId !== 'string' || !UUID.test(expectedUserId) || expectedUserId !== uid) {
    return { deleted: false, error: 'forbidden' };
  }

  try {
    const { data, error, status } = await supabase.rpc('delete_my_account', {
      p_user_id: expectedUserId,
    });

    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { deleted: false, error: 'unauthenticated' };
    }

    if (error) {
      const mapped = mapDeleteError(error, status);
      if (mapped === 'timeout') return probeAfterTimeout(expectedUserId, session);
      if (mapped === 'unauthenticated') {
        await clearSessionAndCache();
        return { deleted: false, error: 'unauthenticated' };
      }
      return { deleted: false, error: mapped };
    }

    const row = (Array.isArray(data) ? data[0] : data) as
      | { own_media_paths?: unknown; own_dm_paths?: unknown }
      | null
      | undefined;
    const ownMediaPaths = filterOwnPaths(row?.own_media_paths, expectedUserId);
    const ownDmPaths = filterOwnPaths(row?.own_dm_paths, expectedUserId);

    // Best-effort removal only happens after the DB transaction has committed.
    await bestEffortRemoveOwnMedia(ownMediaPaths, ownDmPaths, expectedUserId, session);
    if (currentSessionVersion() === session && currentUserId() === expectedUserId) {
      await clearSessionAndCache();
    }
    return { deleted: true, error: null };
  } catch (thrown) {
    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { deleted: false, error: 'unauthenticated' };
    }
    const mapped = mapDeleteError(thrown);
    if (mapped === 'timeout') return probeAfterTimeout(expectedUserId, session);
    if (mapped === 'unauthenticated') {
      await clearSessionAndCache();
      return { deleted: false, error: 'unauthenticated' };
    }
    return { deleted: false, error: mapped };
  }
}
