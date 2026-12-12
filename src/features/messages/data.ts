// Direct message data layer on local Supabase. Contract: docs/contracts/F3-5.md, section 5.1.
// Never log: messages, usernames and media URLs are personal data.
import type { AccountLabelKind } from '../../components/ui/AccountLabels';
import { supabase } from '../../lib/supabase';
import { UUID } from '../../lib/uuid';
import { currentUserId } from '../auth/session';
import { signMedia, toLabels, toMedia, type PostMedia } from '../community/data';
import { uploadMedia, type StoredMedia } from '../community/upload';
import { validatePost } from '../community/validation';

export type MessageError = 'network' | 'not_found' | 'invalid' | 'limited';
export type Message = {
  id: string;
  clientKey: string;
  senderId: string;
  mine: boolean;
  text: string;
  media: PostMedia | null;
  createdAt: string; // ISO 8601; passed around as the server sent it, never rebuilt through Date
};
export type Thread = {
  peerId: string;
  peerUsername: string;
  peerDisplayName: string;
  peerLabels: AccountLabelKind[];
  lastText: string;
  lastMediaKind: 'photo' | 'video' | null;
  lastMine: boolean;
  lastAt: string;
  unreadCount: number;
};
export const MESSAGE_PAGE = 50;
export const THREAD_LIMIT = 50;
export const POLL_MS = 5000;

export function newClientKey(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const COLUMNS =
  'id, sender_id, client_key, text, media_kind, media_path, thumb_path, media_width, media_height, media_duration_ms, created_at';

const toMessage = (me: string, row: Row, media: PostMedia | null): Message => ({
  id: str(row.id),
  clientKey: str(row.client_key),
  senderId: str(row.sender_id),
  mine: row.sender_id === me,
  text: str(row.text),
  media,
  createdAt: str(row.created_at),
});

export async function fetchThreads(): Promise<{ threads: Thread[]; error: 'network' | null }> {
  const me = currentUserId();
  if (me === null) return { threads: [], error: 'network' };
  const { data, error } = await supabase
    .from('dm_threads')
    .select('*')
    .order('last_at', { ascending: false })
    .limit(THREAD_LIMIT);
  if (error || !Array.isArray(data)) return { threads: [], error: 'network' };
  const threads = (data as Row[]).flatMap((row): Thread[] => {
    const peerId = str(row.peer_id);
    const peerUsername = str(row.peer_username);
    if (!peerId || !peerUsername) return [];
    const kind = row.last_media_kind;
    return [
      {
        peerId,
        peerUsername,
        peerDisplayName: str(row.peer_display_name),
        peerLabels: toLabels(row.peer_labels),
        lastText: str(row.last_text),
        lastMediaKind: kind === 'photo' || kind === 'video' ? kind : null,
        lastMine: row.last_sender_id === me,
        lastAt: str(row.last_at),
        unreadCount: typeof row.unread_count === 'number' ? row.unread_count : 0,
      },
    ];
  });
  return { threads, error: null };
}

export async function fetchUnreadCount(): Promise<{ count: number; error: 'network' | null }> {
  if (currentUserId() === null) return { count: 0, error: 'network' };
  const { data, error } = await supabase.rpc('dm_unread_count');
  if (error) return { count: 0, error: 'network' };
  return { count: typeof data === 'number' ? data : 0, error: null };
}

// Always oldest first.
export async function fetchMessages(
  peerId: string,
  page: { before?: string; after?: string } = {},
): Promise<{ messages: Message[]; error: 'network' | null }> {
  const me = currentUserId();
  if (me === null) return { messages: [], error: 'network' };
  if (!UUID.test(peerId)) return { messages: [], error: null };
  const { before, after } = page;
  const ascending = after !== undefined;
  // With "sender differs from recipient" and RLS, the two filters are exactly this pair.
  let query = supabase
    .from('messages')
    .select(COLUMNS)
    .in('sender_id', [me, peerId])
    .in('recipient_id', [me, peerId]);
  // Inclusive bounds: rows sharing a timestamp are not lost, and the screen drops repeats by id.
  if (after !== undefined) query = query.gte('created_at', after);
  if (before !== undefined) query = query.lte('created_at', before);
  const { data, error } = await query
    .order('created_at', { ascending })
    .order('id', { ascending })
    .limit(MESSAGE_PAGE);
  if (error || !Array.isArray(data)) return { messages: [], error: 'network' };
  const rows = data as Row[];
  if (!ascending) rows.reverse();
  const urls = await signMedia(
    'dm',
    rows.flatMap((row) => [row.media_path, row.thumb_path]),
    me,
  );
  return { messages: rows.map((row) => toMessage(me, row, toMedia(row, urls))), error: null };
}

function mapError(error: { code?: string }, status: number): MessageError {
  if (status === 0) return 'network';
  const code = error.code ?? '';
  if (code === '23514' || code === '22001') return 'invalid';
  if (['42501', '23503', '23502'].includes(code)) return 'not_found';
  return code === '54000' ? 'limited' : 'network';
}

export async function sendMessage(draft: {
  peerId: string;
  clientKey: string;
  text: string;
  media: PostMedia | null;
}): Promise<{ message: Message | null; error: MessageError | null }> {
  const me = currentUserId();
  if (me === null) return { message: null, error: 'network' };
  const { peerId, clientKey, text, media } = draft;
  if (!UUID.test(peerId)) return { message: null, error: 'not_found' };
  if (validatePost(draft)) return { message: null, error: 'invalid' };
  let stored: StoredMedia | null = null;
  if (media) {
    // The key names the files, so a resend reuses them; a failed insert keeps them for that.
    const uploaded = await uploadMedia(media, { bucket: 'dm', base: `${me}/${clientKey}` });
    if (!uploaded.stored) return { message: null, error: uploaded.error ?? 'network' };
    stored = uploaded.stored;
  }
  const inserted = await supabase
    .from('messages')
    .insert({
      client_key: clientKey,
      recipient_id: peerId,
      text: text.trim(),
      media_kind: stored?.kind ?? null,
      media_path: stored?.path ?? null,
      thumb_path: stored?.thumbPath ?? null,
      media_width: stored?.width ?? null,
      media_height: stored?.height ?? null,
      media_duration_ms: stored?.durationMs ?? null,
    })
    .select(COLUMNS)
    .single();
  let row = inserted.data as Row | null;
  if (inserted.error) {
    // 23505: an earlier attempt was stored although its answer never arrived.
    if (inserted.error.code !== '23505') {
      return { message: null, error: mapError(inserted.error, inserted.status) };
    }
    const found = await supabase
      .from('messages')
      .select(COLUMNS)
      .eq('sender_id', me)
      .eq('client_key', clientKey)
      .single();
    row = found.data as Row | null;
  }
  // The local draft media is shown, so nothing is downloaded again.
  return row
    ? { message: toMessage(me, row, media), error: null }
    : { message: null, error: 'network' };
}

export async function markRead(
  peerId: string,
  until: string,
): Promise<{ error: 'network' | null }> {
  if (currentUserId() === null) return { error: 'network' };
  const { error } = await supabase.rpc('mark_dm_read', { p_peer: peerId, p_until: until });
  return { error: error ? 'network' : null };
}

// The last message received from each account the caller blocked: ids only, so it can still be reported.
export async function fetchReceivedReportable(): Promise<{
  messages: { peerId: string; messageId: string }[];
  error: 'network' | null;
}> {
  if (currentUserId() === null) return { messages: [], error: 'network' };
  const { data, error } = await supabase.rpc('received_reportable');
  if (error || !Array.isArray(data)) return { messages: [], error: 'network' };
  const messages = (data as Row[]).flatMap((row) => {
    const peerId = str(row.peer_id);
    const messageId = str(row.message_id);
    return peerId && messageId ? [{ peerId, messageId }] : [];
  });
  return { messages, error: null };
}

// Received messages the caller can no longer see but may still report: ids only, nothing about who sent them.
export async function fetchHiddenReportable(): Promise<{
  messageIds: string[];
  error: 'network' | null;
}> {
  if (currentUserId() === null) return { messageIds: [], error: 'network' };
  const { data, error } = await supabase.rpc('hidden_reportable');
  if (error || !Array.isArray(data)) return { messageIds: [], error: 'network' };
  const messageIds = (data as Row[]).map((row) => str(row.message_id)).filter(Boolean);
  return { messageIds, error: null };
}
