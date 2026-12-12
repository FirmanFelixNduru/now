// Test double for the safety data layer (contract F3-4, sections 5.2 and 5.3).
// Fake ids ('user-<username>', 'p1') are not UUIDs, so the UUID checks of the real layer are not copied.
import { currentUserId } from '../../src/features/auth/session';

export type ReportKind = 'post' | 'reply' | 'story' | 'message' | 'profile';
export type ReportReason =
  | 'not_sport'
  | 'spam'
  | 'harassment'
  | 'sexual'
  | 'dangerous'
  | 'other';
export const REPORT_REASONS: { reason: ReportReason; label: string }[] = [
  { reason: 'not_sport', label: 'Bukan tentang olahraga' },
  { reason: 'spam', label: 'Spam atau penipuan' },
  { reason: 'harassment', label: 'Pelecehan atau ujaran kebencian' },
  { reason: 'sexual', label: 'Konten seksual' },
  { reason: 'dangerous', label: 'Kekerasan atau berbahaya' },
  { reason: 'other', label: 'Lainnya' },
];
export type SafetyError = 'network' | 'not_found' | 'invalid' | 'limited';
export type BlockedUser = { userId: string; username: string; blockedAt: string };
export type ContentAuthor = { userId: string; username: string };

type State = {
  userId: string;
  blocked: BlockedUser[];
  // Authors blocked through blockUser; fakeCommunity hides their content. The seeded
  // bima.lift row is only a list entry, so the community dummy stays complete by default.
  hidden: Set<string>;
  reports: { kind: ReportKind; id: string; reason: ReportReason }[];
};

let state: State | null = null;
let nextError: SafetyError | null = null;
const blockListeners: ((userId: string) => void)[] = [];
// fakeCommunity owns the content, so it registers how to look up an author.
let findAuthor: (kind: ReportKind, id: string) => ContentAuthor | null = () => null;

// null without a session. Another account never sees the previous account's state.
function currentState(): State | null {
  const userId = currentUserId();
  if (userId === null) return null;
  if (state?.userId !== userId) {
    state = {
      userId,
      blocked: [
        {
          userId: 'user-bima.lift',
          username: 'bima.lift',
          blockedAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        },
      ],
      hidden: new Set(),
      reports: [],
    };
  }
  return state;
}

function takeError(): SafetyError | null {
  const error = nextError;
  nextError = null;
  return error;
}

// Test controls, not part of the contract.
export function failNext(error: SafetyError): void {
  nextError = error;
}
export function resetSafety(): void {
  state = null;
  nextError = null;
}
export function sentReports(): State['reports'] {
  return (currentState()?.reports ?? []).map((report) => ({ ...report }));
}
export function blockedIds(): ReadonlySet<string> {
  return currentState()?.hidden ?? new Set<string>();
}
export function onBlock(listener: (userId: string) => void): void {
  blockListeners.push(listener);
}

export function onContentAuthor(finder: typeof findAuthor): void {
  findAuthor = finder;
}

export function fetchContentAuthor(kind: ReportKind, id: string): Promise<ContentAuthor | null> {
  if (!currentState() || takeError() || kind === 'profile') return Promise.resolve(null);
  return Promise.resolve(findAuthor(kind, id));
}

export function reportContent(
  kind: ReportKind,
  id: string,
  reason: ReportReason,
): Promise<{ error: SafetyError | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ error: 'network' });
  if (
    !['post', 'reply', 'story', 'message', 'profile'].includes(kind) ||
    !REPORT_REASONS.some((item) => item.reason === reason)
  ) {
    return Promise.resolve({ error: 'invalid' });
  }
  if (!id) return Promise.resolve({ error: 'not_found' });
  const failure = takeError();
  if (failure) return Promise.resolve({ error: failure });
  // A repeated report of the same item succeeds without a second record.
  if (store.reports.some((report) => report.kind === kind && report.id === id)) {
    return Promise.resolve({ error: null });
  }
  if (store.reports.length >= 20) return Promise.resolve({ error: 'limited' });
  store.reports.push({ kind, id, reason });
  return Promise.resolve({ error: null });
}

export function blockUser(userId: string): Promise<{ error: SafetyError | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ error: 'network' });
  if (!userId) return Promise.resolve({ error: 'not_found' });
  if (userId === store.userId) return Promise.resolve({ error: 'invalid' });
  const failure = takeError();
  if (failure) return Promise.resolve({ error: failure });
  if (!store.blocked.some((user) => user.userId === userId)) {
    store.blocked.unshift({
      userId,
      username: userId.replace(/^user-/, ''),
      blockedAt: new Date().toISOString(),
    });
  }
  store.hidden.add(userId);
  for (const listener of blockListeners) listener(userId);
  return Promise.resolve({ error: null });
}

export function unblockUser(userId: string): Promise<{ error: SafetyError | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ error: 'network' });
  const failure = takeError();
  if (failure) return Promise.resolve({ error: failure });
  store.blocked = store.blocked.filter((user) => user.userId !== userId);
  store.hidden.delete(userId);
  return Promise.resolve({ error: null });
}

export function fetchBlockedUsers(): Promise<{
  users: BlockedUser[];
  error: 'network' | null;
}> {
  const store = currentState();
  if (!store || takeError()) return Promise.resolve({ users: [], error: 'network' });
  return Promise.resolve({ users: store.blocked.map((user) => ({ ...user })), error: null });
}
