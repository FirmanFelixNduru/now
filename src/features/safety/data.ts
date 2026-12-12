// Report and block data layer. Contract: docs/contracts/F3-4.md, section 5.2.
// Never log: usernames and report reasons are personal data.
import { supabase } from '../../lib/supabase';
import { UUID } from '../../lib/uuid';
import { currentUserId } from '../auth/session';

export type ReportKind = 'post' | 'reply' | 'story' | 'message';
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
    !['post', 'reply', 'story', 'message'].includes(kind) ||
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

export async function blockUser(userId: string): Promise<{ error: SafetyError | null }> {
  if (currentUserId() === null) return { error: 'network' };
  if (!UUID.test(userId)) return { error: 'not_found' };
  const { error, status } = await supabase.from('blocks').insert({ blocked_id: userId });
  return { error: error && error.code !== '23505' ? mapError(error, status) : null };
}

export async function unblockUser(userId: string): Promise<{ error: SafetyError | null }> {
  const me = currentUserId();
  if (me === null) return { error: 'network' };
  const { error, status } = await supabase
    .from('blocks')
    .delete()
    .eq('blocker_id', me)
    .eq('blocked_id', userId);
  return { error: error ? mapError(error, status) : null };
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

// The author comes from the server, never from route parameters: a link must not pick who gets blocked.
export async function fetchContentAuthor(
  kind: ReportKind,
  id: string,
): Promise<ContentAuthor | null> {
  if (currentUserId() === null || !UUID.test(id)) return null;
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
  const { data, error } = await query.eq('id', id).maybeSingle();
  if (error || !data) return null;
  const row = data as Record<string, unknown>;
  const profile = (Array.isArray(row.author) ? row.author[0] : row.author) as
    | { username?: unknown }
    | null
    | undefined;
  const username = embedded ? profile?.username : row.author_username;
  return typeof row.author_id === 'string' && typeof username === 'string' && username !== ''
    ? { userId: row.author_id, username }
    : null;
}
