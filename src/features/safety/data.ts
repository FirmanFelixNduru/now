// Report and block data layer. Contracts: docs/contracts/F3-4.md, section 5.2 and F5-1.md, section 3.3.
// Never log: usernames and report reasons are personal data.
import { supabase } from '../../lib/supabase';
import { UUID } from '../../lib/uuid';
import { currentSessionVersion, currentUserId } from '../auth/session';
import { refreshNotifications } from '../notifications/data';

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

function mapError(error: { code?: string }, status?: number): SafetyError {
  if (status === 0) return 'network';
  const code = error.code ?? '';
  if (['23514', '22P02'].includes(code)) return 'invalid';
  if (['42501', '23503', '23502'].includes(code)) return 'not_found';
  return code === '54000' ? 'limited' : 'network';
}

export async function reportContent(
  kind: ReportKind,
  id: string,
  reason: ReportReason,
): Promise<{ error: SafetyError | null }> {
  if (currentUserId() === null) return { error: 'network' };
  if (
    !['post', 'reply', 'story', 'message', 'profile'].includes(kind) ||
    !REPORT_REASONS.some((item) => item.reason === reason)
  ) {
    return { error: 'invalid' };
  }
  if (!UUID.test(id)) return { error: 'not_found' };
  // No .select(): clients cannot read reports.
  const { error, status } = await supabase
    .from('reports')
    .insert({ target_kind: kind, target_id: id, reason });
  // 23505: already reported, which is what the caller asked for.
  return { error: error && error.code !== '23505' ? mapError(error, status) : null };
}

// The account named on the report screen. No row: gone or not visible to this account.
export async function fetchReportTarget(
  userId: string,
): Promise<{ username: string | null; error: 'network' | 'not_found' | null }> {
  if (currentUserId() === null) return { username: null, error: 'network' };
  if (!UUID.test(userId)) return { username: null, error: 'not_found' };
  const { data, error } = await supabase
    .from('profile_card')
    .select('username')
    .eq('id', userId)
    .maybeSingle();
  if (error) return { username: null, error: 'network' };
  const username = (data as { username?: unknown } | null)?.username;
  return typeof username === 'string' && username !== ''
    ? { username, error: null }
    : { username: null, error: 'not_found' };
}

export function blockUser(userId: string): Promise<{ error: SafetyError | null }> {
  return setBlocking(userId, true);
}

export function unblockUser(userId: string): Promise<{ error: SafetyError | null }> {
  return setBlocking(userId, false);
}

async function setBlocking(userId: string, blocking: boolean): Promise<{ error: SafetyError | null }> {
  const me = currentUserId();
  if (me === null) return { error: 'network' };
  if (!UUID.test(userId)) return { error: blocking ? 'not_found' : 'invalid' };
  const session = currentSessionVersion();
  const { error, status } = await supabase.rpc('set_blocking_for_session', {
    expected_user_id: me,
    target_user_id: userId,
    blocking,
  });
  if (currentSessionVersion() !== session) return { error: 'network' };
  if (error?.code === '42501' && error.message === 'session_mismatch') return { error: 'network' };
  if (error?.code === '22023') return { error: 'invalid' };
  if (error && (error.code !== '23505' || !blocking)) return { error: mapError(error, status) };
  refreshNotifications();
  return { error: null };
}

export async function fetchBlockedUsers(): Promise<{
  users: BlockedUser[];
  error: 'network' | null;
}> {
  if (currentUserId() === null) return { users: [], error: 'network' };
  const { data, error } = await supabase
    .from('blocks')
    .select('blocked_id, created_at, blocked:profiles!blocked_id(username)')
    .order('created_at', { ascending: false })
    .limit(200);
  if (error || !Array.isArray(data)) return { users: [], error: 'network' };
  const users = (data as Record<string, unknown>[]).flatMap((row) => {
    // The embedded profile can arrive as an object or a one-item array.
    const profile = (Array.isArray(row.blocked) ? row.blocked[0] : row.blocked) as
      | { username?: unknown }
      | null
      | undefined;
    const username = profile?.username;
    return typeof username === 'string' && username !== ''
      ? [{ userId: String(row.blocked_id), username, blockedAt: String(row.created_at) }]
      : [];
  });
  return { users, error: null };
}

export type ContentAuthor = { userId: string; username: string };
export type ContentAuthorResult = {
  author: ContentAuthor | null;
  error: 'network' | 'not_found' | null;
};

// The author comes from the server, never from route parameters: a link must not pick who gets blocked.
export async function fetchContentAuthorResult(
  kind: ReportKind,
  id: string,
): Promise<ContentAuthorResult> {
  // An account report offers no block button: blocking lives in the profile options.
  if (kind === 'profile' || !UUID.test(id)) return { author: null, error: 'not_found' };
  if (currentUserId() === null) return { author: null, error: 'network' };
  const session = currentSessionVersion();
  // Replies and messages carry no username column, so the profile is embedded.
  const embedded = kind === 'reply' || kind === 'message';
  const query =
    kind === 'reply'
      ? supabase.from('replies').select('author_id, author:profiles!author_id(username)')
      : kind === 'message'
        ? supabase.from('messages').select('author_id:sender_id, author:profiles!sender_id(username)')
        : supabase
            .from(kind === 'post' ? 'post_list' : 'story_list')
            .select('author_id, author_username');
  const { data, error, status } = await query.eq('id', id).maybeSingle();
  if (currentSessionVersion() !== session) return { author: null, error: 'network' };
  if (error) {
    return {
      author: null,
      error: mapError(error, status) === 'not_found' ? 'not_found' : 'network',
    };
  }
  if (!data) return { author: null, error: 'not_found' };
  const row = data as Record<string, unknown>;
  const profile = (Array.isArray(row.author) ? row.author[0] : row.author) as
    | { username?: unknown }
    | null
    | undefined;
  const username = embedded ? profile?.username : row.author_username;
  return typeof row.author_id === 'string' && typeof username === 'string' && username !== ''
    ? { author: { userId: row.author_id, username }, error: null }
    : { author: null, error: 'not_found' };
}

export async function fetchContentAuthor(
  kind: ReportKind,
  id: string,
): Promise<ContentAuthor | null> {
  return (await fetchContentAuthorResult(kind, id)).author;
}
