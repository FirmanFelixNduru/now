// Fake notification settings data layer matching src/features/notifications/settings.ts.
// Contract: docs/contracts/F6-2.md, section 5.3.
import { currentSessionVersion, currentUserId } from '../../src/features/auth/session';
import type {
  NotificationCategory,
  NotificationSettings,
  NotificationSettingsError,
  NotificationSettingsReadResult,
  NotificationSettingWriteResult,
} from '../../src/features/notifications/settings';

export type {
  NotificationCategory,
  NotificationSettings,
  NotificationSettingsError,
  NotificationSettingsReadResult,
  NotificationSettingWriteResult,
};

export const NOTIFICATION_CATEGORIES = ['like', 'follow', 'reply'] as const;

export const DEFAULT_NOTIFICATION_SETTINGS: Readonly<NotificationSettings> = Object.freeze({
  like: true,
  follow: true,
  reply: true,
});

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

export const ACCOUNT_A_ID = '11111111-1111-4111-8111-111111111111';
export const ACCOUNT_B_ID = '22222222-2222-4222-8222-222222222222';

type WriteFailure = {
  error: NotificationSettingsError;
  commitBeforeFail: boolean;
  category?: NotificationCategory;
};

type DeferredGate = {
  category?: NotificationCategory;
  promise: Promise<void>;
};

export type ReadCall = { expectedUserId: string };
export type WriteCall = {
  expectedUserId: string;
  category: NotificationCategory;
  enabled: boolean;
};

const store = new Map<string, Partial<NotificationSettings>>();
const readFailures: NotificationSettingsError[] = [];
const writeFailures: WriteFailure[] = [];
const readGates: DeferredGate[] = [];
const writeGates: DeferredGate[] = [];
const readCalls: ReadCall[] = [];
const writeCalls: WriteCall[] = [];

function seedFixtures() {
  store.clear();
  // Account A intentionally has no stored rows (defaults to all true).
  store.set(ACCOUNT_B_ID, { like: true, follow: false, reply: true });
}

seedFixtures();

function snapshotFor(userId: string): NotificationSettings {
  const stored = store.get(userId);
  if (!stored) return { ...DEFAULT_NOTIFICATION_SETTINGS };
  return {
    ...DEFAULT_NOTIFICATION_SETTINGS,
    ...stored,
  };
}

function takeWriteFailure(category: NotificationCategory): WriteFailure | undefined {
  const index = writeFailures.findIndex(
    (entry) => entry.category === undefined || entry.category === category,
  );
  if (index === -1) return undefined;
  return writeFailures.splice(index, 1)[0];
}

function takeWriteGate(category: NotificationCategory): DeferredGate | undefined {
  const index = writeGates.findIndex(
    (entry) => entry.category === undefined || entry.category === category,
  );
  if (index === -1) return undefined;
  return writeGates.splice(index, 1)[0];
}

export async function getNotificationSettings(
  expectedUserId: string,
): Promise<NotificationSettingsReadResult> {
  const session = currentSessionVersion();
  const uid = currentUserId();
  if (!uid) return { settings: null, error: 'unauthenticated' };
  if (expectedUserId !== uid) return { settings: null, error: 'forbidden' };

  readCalls.push({ expectedUserId });
  // Snapshot server state at request start so deferred reads can reproduce stale responses.
  const snapshot = snapshotFor(expectedUserId);
  const failure = readFailures.shift();
  const gate = readGates.shift();

  if (gate) await gate.promise;

  if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
    return { settings: null, error: 'unauthenticated' };
  }
  if (failure) {
    return { settings: null, error: failure };
  }
  return { settings: snapshot, error: null };
}

export async function setNotificationSetting(
  expectedUserId: string,
  category: NotificationCategory,
  enabled: boolean,
): Promise<NotificationSettingWriteResult> {
  const session = currentSessionVersion();
  const uid = currentUserId();
  if (!uid) return { setting: null, error: 'unauthenticated' };
  if (expectedUserId !== uid) return { setting: null, error: 'forbidden' };
  if (!isNotificationCategory(category) || typeof enabled !== 'boolean') {
    return { setting: null, error: 'invalid' };
  }

  writeCalls.push({ expectedUserId, category, enabled });
  const failure = takeWriteFailure(category);
  const gate = takeWriteGate(category);

  if (gate) await gate.promise;

  if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
    return { setting: null, error: 'unauthenticated' };
  }

  if (failure) {
    if (failure.commitBeforeFail) {
      store.set(expectedUserId, { ...store.get(expectedUserId), [category]: enabled });
    }
    return { setting: null, error: failure.error };
  }

  store.set(expectedUserId, { ...store.get(expectedUserId), [category]: enabled });
  return { setting: { category, enabled }, error: null };
}

export const fakeNotificationSettings = {
  reset() {
    readFailures.length = 0;
    writeFailures.length = 0;
    readGates.length = 0;
    writeGates.length = 0;
    readCalls.length = 0;
    writeCalls.length = 0;
    seedFixtures();
  },

  setStored(userId: string, partial: Partial<NotificationSettings>) {
    store.set(userId, { ...store.get(userId), ...partial });
  },

  getStored(userId: string): NotificationSettings {
    return snapshotFor(userId);
  },

  failNextRead(error: NotificationSettingsError) {
    readFailures.push(error);
  },

  failNextWrite(
    error: NotificationSettingsError,
    options: { commitBeforeFail?: boolean; category?: NotificationCategory } = {},
  ) {
    writeFailures.push({
      error,
      commitBeforeFail: options.commitBeforeFail ?? false,
      category: options.category,
    });
  },

  deferNextRead() {
    let release = () => {};
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    readGates.push({ promise });
    return release;
  },

  deferNextWrite(category?: NotificationCategory) {
    let release = () => {};
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    writeGates.push({ category, promise });
    return release;
  },

  getReadCalls(): readonly ReadCall[] {
    return readCalls;
  },

  getWriteCalls(): readonly WriteCall[] {
    return writeCalls;
  },
};
