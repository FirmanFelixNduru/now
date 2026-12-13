// Notification settings data layer. Contract: docs/contracts/F6-2.md, section 3.
// Never log UIDs, preferences, or raw server error messages.
import { supabase } from '../../lib/supabase';
import { UUID } from '../../lib/uuid';
import { currentSessionVersion, currentUserId } from '../auth/session';

export const NOTIFICATION_CATEGORIES = ['like', 'follow', 'reply'] as const;
export type NotificationCategory = (typeof NOTIFICATION_CATEGORIES)[number];
export type NotificationSettings = Record<NotificationCategory, boolean>;

export const DEFAULT_NOTIFICATION_SETTINGS: Readonly<NotificationSettings> = Object.freeze({
  like: true,
  follow: true,
  reply: true,
});

export type NotificationSettingsError =
  | 'invalid'
  | 'unauthenticated'
  | 'forbidden'
  | 'network'
  | 'timeout';

export type NotificationSettingsReadResult = {
  settings: NotificationSettings | null;
  error: NotificationSettingsError | null;
};

export type NotificationSettingWriteResult = {
  setting: { category: NotificationCategory; enabled: boolean } | null;
  error: NotificationSettingsError | null;
};

const INVALID_CODES = new Set(['22023', '22P02', '23502', '23514']);
const UNAUTH_CODES = new Set(['PGRST301', 'PGRST302']);

export function isNotificationCategory(value: unknown): value is NotificationCategory {
  return (
    typeof value === 'string' &&
    (NOTIFICATION_CATEGORIES as readonly string[]).includes(value)
  );
}

export function normalizeNotificationSettings(rows: readonly unknown[]): NotificationSettings {
  const next: NotificationSettings = { ...DEFAULT_NOTIFICATION_SETTINGS };
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const record = row as { category?: unknown; enabled?: unknown };
    if (isNotificationCategory(record.category) && typeof record.enabled === 'boolean') {
      next[record.category] = record.enabled;
    }
  }
  return next;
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

function mapSettingsError(error: unknown, status?: number): NotificationSettingsError {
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
  if (INVALID_CODES.has(code)) {
    return 'invalid';
  }
  return 'network';
}

function validateSessionUser(expectedUserId: string): NotificationSettingsError | null {
  const uid = currentUserId();
  if (!uid) return 'unauthenticated';
  if (typeof expectedUserId !== 'string' || !UUID.test(expectedUserId)) return 'invalid';
  if (expectedUserId !== uid) return 'forbidden';
  return null;
}

export async function getNotificationSettings(
  expectedUserId: string,
): Promise<NotificationSettingsReadResult> {
  const session = currentSessionVersion();
  const validationError = validateSessionUser(expectedUserId);
  if (validationError) return { settings: null, error: validationError };

  try {
    const { data, error, status } = await supabase
      .from('notification_settings')
      .select('category, enabled')
      .eq('user_id', expectedUserId);

    // Discard any response if the active session changed while the read was in flight.
    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { settings: null, error: 'unauthenticated' };
    }
    if (error) return { settings: null, error: mapSettingsError(error, status) };
    if (!Array.isArray(data)) return { settings: null, error: 'network' };

    return { settings: normalizeNotificationSettings(data), error: null };
  } catch (thrown) {
    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { settings: null, error: 'unauthenticated' };
    }
    return { settings: null, error: mapSettingsError(thrown) };
  }
}

export async function setNotificationSetting(
  expectedUserId: string,
  category: NotificationCategory,
  enabled: boolean,
): Promise<NotificationSettingWriteResult> {
  const session = currentSessionVersion();
  const validationError = validateSessionUser(expectedUserId);
  if (validationError) return { setting: null, error: validationError };
  if (!isNotificationCategory(category) || typeof enabled !== 'boolean') {
    return { setting: null, error: 'invalid' };
  }

  try {
    const { data, error, status } = await supabase.rpc('set_notification_setting', {
      p_user_id: expectedUserId,
      p_category: category,
      p_enabled: enabled,
    });

    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { setting: null, error: 'unauthenticated' };
    }
    if (error) return { setting: null, error: mapSettingsError(error, status) };

    const row = Array.isArray(data) ? data[0] : data;
    if (
      !row ||
      typeof row !== 'object' ||
      (row as { category?: unknown }).category !== category ||
      (row as { enabled?: unknown }).enabled !== enabled
    ) {
      return { setting: null, error: 'network' };
    }

    return { setting: { category, enabled }, error: null };
  } catch (thrown) {
    if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
      return { setting: null, error: 'unauthenticated' };
    }
    return { setting: null, error: mapSettingsError(thrown) };
  }
}
