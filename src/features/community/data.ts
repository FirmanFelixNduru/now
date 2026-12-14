// Community data layer on local Supabase. Contract: docs/contracts/F3-3.md, section 5.
// Never log: post text, usernames, paths and media URLs are personal data.
import { isAuthRetryableFetchError } from '@supabase/supabase-js';

import type { AccountLabelKind } from '../../components/ui/AccountLabels';
import { isClientKey } from '../../lib/clientKey';
import { supabase } from '../../lib/supabase';
import { UUID } from '../../lib/uuid';
import { currentSessionVersion, currentUserId, subscribeToSession } from '../auth/session';
import { uploadMedia, type StoredMedia } from './upload';
import { validatePost, validateReply } from './validation';

export type PostMedia =
  | { kind: 'photo'; uri: string | null; width: number; height: number }
  | {
      kind: 'video';
      uri: string | null;
      durationMs: number | null;
      thumbnailUri: string | null;
      // Display size; missing or null for videos stored before sizes were recorded.
      width?: number | null;
      height?: number | null;
    };
// uri/thumbnailUri: local file:// (draft) or a signed Storage URL; null = unavailable (grey tile).
export type Post = {
  id: string;
  authorId: string;
  authorUsername: string;
  authorLabels: AccountLabelKind[];
  text: string; // trimmed; may be '' when media is set
  media: PostMedia | null;
  createdAt: string; // ISO 8601
  likeCount: number;
  likedByMe: boolean;
  followingAuthor: boolean;
  replyCount: number;
};
export type Reply = {
  id: string;
  postId: string;
  authorId: string;
  authorUsername: string;
  authorLabels: AccountLabelKind[];
  text: string;
  createdAt: string;
};
export type CommunityError = 'network' | 'not_found' | 'invalid';
export type Story = {
  id: string;
  authorId: string;
  authorUsername: string;
  authorLabels: AccountLabelKind[];
  text: string;
  media: PostMedia | null;
  createdAt: string; // ISO 8601; expires 24 h later
  seenByMe: boolean;
};
export type StoryGroup = {
  authorId: string;
  authorUsername: string;
  authorLabels: AccountLabelKind[];
  stories: Story[];
  hasUnseen: boolean;
};
export const STORY_TTL_MS = 24 * 60 * 60 * 1000;

// Only local drafts and this project's signed URLs may reach Image or VideoPlayer.
export function isTrustedMediaUri(uri: string): boolean {
  const base = process.env.EXPO_PUBLIC_SUPABASE_URL?.replace(/\/+$/, '');
  return (
    uri.startsWith('file://') ||
    (!!base &&
      ['media', 'dm'].some((bucket) => uri.startsWith(`${base}/storage/v1/object/sign/${bucket}/`)))
  );
}

type Row = Record<string, unknown>;
type Failure = { code?: string } | null;
const str = (value: unknown) => (typeof value === 'string' ? value : '');
const num = (value: unknown) => (typeof value === 'number' ? value : 0);

function mapError(error: NonNullable<Failure>, status: number): CommunityError {
  if (status === 0) return 'network';
  if (error.code === '23514' || error.code === '22001') return 'invalid';
  if (['42501', '23503', '23502', 'PGRST116'].includes(error.code ?? '')) return 'not_found';
  return 'network';
}

// Module state is tied to the account and session generation; another account or new session never sees it.
const URL_TTL_S = 3600;
const URL_REFRESH_MS = 10 * 60_000;
let scopeUser: string | null = null;
let scopeSession = -1;
const urlCache = new Map<string, { url: string; expiresAt: number }>();
let ownName: string | null = null;

export function clearCommunityCache(): void {
  scopeUser = null;
  scopeSession = -1;
  urlCache.clear();
  ownName = null;
}

subscribeToSession(() => {
  const uid = currentUserId();
  const session = currentSessionVersion();
  if (uid === null || scopeUser !== uid || scopeSession !== session) {
    clearCommunityCache();
  }
});

function scope(userId: string) {
  const session = currentSessionVersion();
  if (scopeUser === userId && scopeSession === session) return;
  scopeUser = userId;
  scopeSession = session;
  urlCache.clear();
  ownName = null;
}

// One createSignedUrls call per result; a failed item simply has no URL.
export async function signMedia(
  bucket: 'media' | 'dm',
  paths: unknown[],
  userId = currentUserId(),
  onDenied?: () => void,
): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  if (userId === null || userId !== currentUserId()) return urls;
  scope(userId);
  const missing: string[] = [];
  const now = Date.now();
  for (const path of new Set(paths)) {
    if (typeof path !== 'string' || path === '') continue;
    const hit = urlCache.get(`${bucket}:${path}`);
    if (hit && hit.expiresAt - now >= URL_REFRESH_MS) urls.set(path, hit.url);
    else missing.push(path);
  }
  if (missing.length === 0) return urls;
  const session = currentSessionVersion();
  const { data, error } = await supabase.storage.from(bucket).createSignedUrls(missing, URL_TTL_S);
  if (error && ([401, 403].includes(error.status ?? 0) || [401, 403].includes(Number(error.statusCode)))) {
    onDenied?.();
  }
  for (const item of data ?? []) {
    if (item.error || !item.path || !item.signedUrl) continue;
    urls.set(item.path, item.signedUrl);
    if (scopeUser === userId && scopeSession === session && currentSessionVersion() === session) {
      urlCache.set(`${bucket}:${item.path}`, { url: item.signedUrl, expiresAt: now + URL_TTL_S * 1000 });
    }
  }
  return urls;
}

export function toMedia(row: Row, urls: Map<string, string>): PostMedia | null {
  const uri = urls.get(str(row.media_path)) ?? null;
  if (row.media_kind === 'photo') {
    return { kind: 'photo', uri, width: num(row.media_width), height: num(row.media_height) };
  }
  if (row.media_kind === 'video') {
    return {
      kind: 'video',
      uri,
      durationMs: typeof row.media_duration_ms === 'number' ? row.media_duration_ms : null,
      thumbnailUri: urls.get(str(row.thumb_path)) ?? null,
      width: num(row.media_width) || null,
      height: num(row.media_height) || null,
    };
  }
  return null;
}

// Accepts `author_labels` from the views and the embedded `account_labels` rows. Order is fixed.
export function toLabels(value: unknown): AccountLabelKind[] {
  if (!Array.isArray(value)) return [];
  const names = value.map((item) => (typeof item === 'string' ? item : (item as Row | null)?.label));
  return (['coach', 'partner'] as const).filter((kind) => names.includes(kind));
}

export async function toPosts(userId: string, rows: Row[], onDenied?: () => void): Promise<Post[]> {
  const urls = await signMedia(
    'media',
    rows.flatMap((row) => [row.media_path, row.thumb_path]),
    userId,
    onDenied,
  );
  return rows.map((row) => ({
    id: str(row.id),
    authorId: str(row.author_id),
    authorUsername: str(row.author_username),
    authorLabels: toLabels(row.author_labels),
    text: str(row.text),
    media: toMedia(row, urls),
    createdAt: str(row.created_at),
    likeCount: num(row.like_count),
    likedByMe: row.liked_by_me === true,
    followingAuthor: row.following_author === true,
    replyCount: num(row.reply_count),
  }));
}

async function toStories(userId: string, rows: Row[]): Promise<Story[]> {
  const urls = await signMedia(
    'media',
    rows.flatMap((row) => [row.media_path, row.thumb_path]),
    userId,
  );
  return rows.map((row) => ({
    id: str(row.id),
    authorId: str(row.author_id),
    authorUsername: str(row.author_username),
    authorLabels: toLabels(row.author_labels),
    text: str(row.text),
    media: toMedia(row, urls),
    createdAt: str(row.created_at),
    seenByMe: row.seen_by_me === true,
  }));
}

// The embedded profile can arrive as an object or a one-item array.
const embedded = (value: unknown) =>
  (Array.isArray(value) ? value[0] : value) as Row | null | undefined;
const toReply = (row: Row): Reply => ({
  id: str(row.id),
  postId: str(row.post_id),
  authorId: str(row.author_id),
  authorUsername: str(embedded(row.author)?.username),
  authorLabels: toLabels(embedded(row.author)?.account_labels),
  text: str(row.text),
  createdAt: str(row.created_at),
});
const REPLY_COLUMNS =
  'id, post_id, author_id, text, created_at, author:profiles!author_id(username, account_labels(label))';

export type FeedCursor = Pick<Post, 'createdAt' | 'id'>;
type FeedError = 'network' | 'session' | 'server';
export type FeedPage = { posts: Post[]; next: FeedCursor | null; error: FeedError | null };

const FEED_PAGE_SIZE = 50;
// Keep sub-millisecond precision and restrict the alphabet used in the PostgREST filter.
const FEED_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const feedFailed = (error: FeedError): FeedPage => ({ posts: [], next: null, error });

export async function fetchFeed(before: FeedCursor | null = null): Promise<FeedPage> {
  const userId = currentUserId();
  const session = currentSessionVersion();
  const isCurrent = () => currentUserId() === userId && currentSessionVersion() === session;
  if (userId === null) return feedFailed('session');
  if (before && (!UUID.test(before.id) || !FEED_TIMESTAMP.test(before.createdAt))) {
    return feedFailed('server');
  }
  const { data: auth, error: authError } = await supabase.auth.getSession();
  if (!isCurrent()) return feedFailed('session');
  if (isAuthRetryableFetchError(authError)) return feedFailed('network');
  if (authError || auth.session?.user.id !== userId || !auth.session.access_token) return feedFailed('session');
  scope(userId);
  const query = supabase
    .from('post_list')
    .select('*')
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(FEED_PAGE_SIZE + 1)
    .setHeader('Authorization', `Bearer ${auth.session.access_token}`);
  if (before) {
    const { createdAt, id } = before;
    query.or(`created_at.lt.${createdAt},and(created_at.eq.${createdAt},id.lt.${id})`);
  }
  const { data, error, status } = await query;
  if (!isCurrent() || status === 401 || status === 403 ||
      ['42501', 'PGRST301', 'PGRST302', 'PGRST303'].includes(error?.code ?? '')) {
    return feedFailed('session');
  }
  if (error || !Array.isArray(data)) return feedFailed(status === 0 ? 'network' : 'server');
  let mediaDenied = false;
  const posts = await toPosts(userId, data.slice(0, FEED_PAGE_SIZE) as Row[], () => { mediaDenied = true; });
  if (!isCurrent() || mediaDenied) return feedFailed('session');
  const last = posts.at(-1);
  const next = last && data.length > FEED_PAGE_SIZE ? { createdAt: last.createdAt, id: last.id } : null;
  return { posts, next, error: null };
}

async function readPost(userId: string, id: string, authorization?: string) {
  const query = supabase
    .from('post_list')
    .select('*')
    .eq('id', id)
    .maybeSingle();
  if (authorization) query.setHeader('Authorization', authorization);
  const { data, error, status } = await query;
  if (error) return { post: null, error: mapError(error, status) };
  if (!data) return { post: null, error: 'not_found' as const };
  const [post] = await toPosts(userId, [data as Row]);
  return { post: post ?? null, error: null };
}

export async function fetchPost(postId: string): Promise<{
  post: Post | null;
  replies: Reply[];
  error: CommunityError | null;
}> {
  const userId = currentUserId();
  if (userId === null) return { post: null, replies: [], error: 'network' };
  if (!UUID.test(postId)) return { post: null, replies: [], error: 'not_found' };
  scope(userId);
  const found = await readPost(userId, postId);
  if (!found.post) return { post: null, replies: [], error: found.error ?? 'not_found' };
  const { data, error, status } = await supabase
    .from('replies')
    .select(REPLY_COLUMNS)
    .eq('post_id', postId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(200);
  if (error || !Array.isArray(data)) {
    return { post: null, replies: [], error: error ? mapError(error, status) : 'network' };
  }
  return { post: found.post, replies: (data as Row[]).map(toReply), error: null };
}

export async function setLiked(
  postId: string,
  liked: boolean,
): Promise<{ post: Post | null; error: CommunityError | null }> {
  const userId = currentUserId();
  const session = currentSessionVersion();
  const stale = { post: null, error: 'network' } as const;
  if (userId === null) return { post: null, error: 'network' };
  const { data: auth, error: authError } = await supabase.auth.getSession();
  if (currentSessionVersion() !== session || authError || auth.session?.user.id !== userId || !auth.session.access_token) return stale;
  // Keep the initiating identity if the SDK refreshes or changes its default token during the request.
  const authorization = `Bearer ${auth.session.access_token}`;
  scope(userId);
  const query = liked
    ? supabase.from('likes').insert({ post_id: postId })
    : supabase.from('likes').delete().eq('post_id', postId);
  const { error, status } = await query.setHeader('Authorization', authorization);
  if (currentSessionVersion() !== session) return stale;
  // 23505: already liked, which is the state the caller asked for.
  if (error && error.code !== '23505') return { post: null, error: mapError(error, status) };
  const { data: refreshed, error: refreshError } = await supabase.auth.getSession();
  if (currentSessionVersion() !== session || refreshError || refreshed.session?.user.id !== userId ||
      !refreshed.session.access_token) return stale;
  const result = await readPost(userId, postId, `Bearer ${refreshed.session.access_token}`);
  return currentSessionVersion() === session ? result : stale;
}

// Uploads first, inserts second; deterministic clientKey lets retries reuse media (409) and recover 23505.
async function createItem(
  table: 'posts' | 'stories',
  view: 'post_list' | 'story_list',
  input: { text: string; media: PostMedia | null; clientKey?: string },
): Promise<{ row: Row | null; userId: string; error: CommunityError | null }> {
  const session = currentSessionVersion();
  const userId = currentUserId();
  if (userId === null) return { row: null, userId: '', error: 'network' };
  if (validatePost(input)) return { row: null, userId, error: 'invalid' };
  if (input.clientKey !== undefined && !isClientKey(input.clientKey)) {
    return { row: null, userId, error: 'invalid' };
  }
  scope(userId);
  let stored: StoredMedia | null = null;
  if (input.media) {
    const prefix = table === 'posts' ? 'p' : 's';
    const uploaded =
      input.clientKey !== undefined
        ? await uploadMedia(input.media, {
            bucket: 'media',
            base: `${userId}/${prefix}_${input.clientKey}`,
          })
        : await uploadMedia(input.media);
    if (currentSessionVersion() !== session || currentUserId() !== userId) {
      return { row: null, userId, error: 'network' };
    }
    if (!uploaded.stored) return { row: null, userId, error: uploaded.error ?? 'network' };
    stored = uploaded.stored;
  }
  const payload: Record<string, unknown> = {
    text: input.text.trim(),
    media_kind: stored?.kind ?? null,
    media_path: stored?.path ?? null,
    thumb_path: stored?.thumbPath ?? null,
    media_width: stored?.width ?? null,
    media_height: stored?.height ?? null,
    media_duration_ms: stored?.durationMs ?? null,
  };
  if (input.clientKey !== undefined) payload.client_key = input.clientKey;

  const inserted = await supabase.from(table).insert(payload).select('id').single();
  if (currentSessionVersion() !== session || currentUserId() !== userId) {
    return { row: null, userId, error: 'network' };
  }

  let id = inserted.data ? str((inserted.data as Row).id) : '';
  if (inserted.error?.code === '23505' && input.clientKey !== undefined) {
    const found = await supabase
      .from(table)
      .select('id')
      .eq('author_id', userId)
      .eq('client_key', input.clientKey)
      .maybeSingle();
    if (currentSessionVersion() !== session || currentUserId() !== userId) {
      return { row: null, userId, error: 'network' };
    }
    id = found.data ? str((found.data as Row).id) : '';
    if (!id) {
      const error = found.error ? mapError(found.error, found.status) : 'network';
      return { row: null, userId, error };
    }
  } else if (inserted.error || !id) {
    const error = inserted.error ? mapError(inserted.error, inserted.status) : 'network';
    // Keep media on network/timeout errors when clientKey is set so retries can reuse it via 409.
    const shouldRemove =
      stored !== null && (input.clientKey === undefined || error === 'invalid' || error === 'not_found');
    if (shouldRemove && stored) {
      const orphans = [stored.path, stored.thumbPath].filter((path): path is string => !!path);
      await supabase.storage.from('media').remove(orphans).catch(() => null);
    }
    return { row: null, userId, error };
  }

  const { data } = await supabase.from(view).select('*').eq('id', id).maybeSingle();
  if (currentSessionVersion() !== session || currentUserId() !== userId) {
    return { row: null, userId, error: 'network' };
  }
  return data
    ? { row: data as Row, userId, error: null }
    : { row: null, userId, error: 'network' };
}

export async function createPost(input: {
  text: string;
  media: PostMedia | null;
  clientKey?: string;
}): Promise<{ post: Post | null; error: CommunityError | null }> {
  const { row, userId, error } = await createItem('posts', 'post_list', input);
  if (!row) return { post: null, error };
  return { post: (await toPosts(userId, [row]))[0] ?? null, error: null };
}

export async function createReply(
  postId: string,
  text: string,
): Promise<{ reply: Reply | null; error: CommunityError | null }> {
  const userId = currentUserId();
  if (userId === null) return { reply: null, error: 'network' };
  if (validateReply(text)) return { reply: null, error: 'invalid' };
  const { data, error, status } = await supabase
    .from('replies')
    .insert({ post_id: postId, text: text.trim() })
    .select(REPLY_COLUMNS)
    .single();
  if (error) return { reply: null, error: mapError(error, status) };
  if (!data) return { reply: null, error: 'network' };
  return { reply: toReply(data as Row), error: null };
}

// Own group first, then unseen, then seen; the newest story decides the order inside each.
function groupStories(userId: string, stories: Story[]): StoryGroup[] {
  const byAuthor = new Map<string, Story[]>();
  for (const story of stories) {
    byAuthor.set(story.authorId, [...(byAuthor.get(story.authorId) ?? []), story]);
  }
  const rank = (group: StoryGroup) =>
    group.authorId === userId ? 0 : group.hasUnseen ? 1 : 2;
  const latest = (group: StoryGroup) =>
    Math.max(...group.stories.map((story) => Date.parse(story.createdAt)));
  return Array.from(byAuthor, ([authorId, items]) => ({
    authorId,
    authorUsername: items[0]?.authorUsername ?? '',
    authorLabels: items[0]?.authorLabels ?? [],
    stories: items,
    hasUnseen: items.some((story) => !story.seenByMe),
  })).sort((a, b) => rank(a) - rank(b) || latest(b) - latest(a));
}

export async function fetchStoryGroups(): Promise<{
  groups: StoryGroup[];
  error: 'network' | null;
}> {
  const userId = currentUserId();
  if (userId === null) return { groups: [], error: 'network' };
  scope(userId);
  const { data, error } = await supabase
    .from('story_list')
    .select('*')
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(500);
  if (error || !Array.isArray(data)) return { groups: [], error: 'network' };
  return { groups: groupStories(userId, await toStories(userId, data as Row[])), error: null };
}

export async function fetchStories(
  authorUsername: string,
): Promise<{ group: StoryGroup | null; error: CommunityError | null }> {
  const userId = currentUserId();
  if (userId === null) return { group: null, error: 'network' };
  scope(userId);
  const { data, error, status } = await supabase
    .from('story_list')
    .select('*')
    .eq('author_username', authorUsername)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true });
  if (error || !Array.isArray(data)) {
    return { group: null, error: error ? mapError(error, status) : 'network' };
  }
  const group = groupStories(userId, await toStories(userId, data as Row[]))[0] ?? null;
  return { group, error: group ? null : 'not_found' };
}

export async function markStorySeen(storyId: string): Promise<{ error: CommunityError | null }> {
  if (currentUserId() === null) return { error: 'network' };
  const { error, status } = await supabase.from('story_views').insert({ story_id: storyId });
  if (error && error.code !== '23505') return { error: mapError(error, status) };
  return { error: null };
}

export async function sendStoryReply(
  storyId: string,
  text: string,
): Promise<{ error: CommunityError | null }> {
  if (currentUserId() === null) return { error: 'network' };
  if (validateReply(text)) return { error: 'invalid' };
  const { error, status } = await supabase
    .from('story_replies')
    .insert({ story_id: storyId, text: text.trim() });
  return { error: error ? mapError(error, status) : null };
}

export async function createStory(input: {
  text: string;
  media: PostMedia | null;
  clientKey?: string;
}): Promise<{ story: Story | null; error: CommunityError | null }> {
  const { row, userId, error } = await createItem('stories', 'story_list', input);
  if (!row) return { story: null, error };
  return { story: (await toStories(userId, [row]))[0] ?? null, error: null };
}

export async function fetchOwnUsername(): Promise<{
  username: string | null;
  error: 'network' | null;
}> {
  const session = currentSessionVersion();
  const userId = currentUserId();
  if (userId === null) return { username: null, error: 'network' };
  scope(userId);
  if (ownName) return { username: ownName, error: null };
  const { data, error } = await supabase
    .from('profiles')
    .select('username')
    .eq('id', userId)
    .maybeSingle();
  const username = data ? str((data as Row).username) : '';
  if (error || !username) return { username: null, error: 'network' };
  if (scopeUser === userId && scopeSession === session && currentSessionVersion() === session) {
    ownName = username;
  }
  return { username, error: null };
}

export async function setFollowingAuthor(
  authorId: string,
  following: boolean,
  expectedUserId?: string,
): Promise<{ error: CommunityError | null }> {
  const userId = currentUserId();
  if (userId === null || (expectedUserId !== undefined && expectedUserId !== userId)) {
    return { error: 'network' };
  }
  const { error, status } = expectedUserId !== undefined
    ? await supabase.rpc('set_following_for_session', {
        expected_user_id: expectedUserId,
        target_user_id: authorId,
        following,
      })
    : following
      ? await supabase.from('follows').insert({ followee_id: authorId })
      : await supabase.from('follows').delete().eq('follower_id', userId).eq('followee_id', authorId);
  if (expectedUserId !== undefined && error?.code === '42501' && error.message === 'session_mismatch') {
    return { error: 'network' };
  }
  if (expectedUserId !== undefined && error?.code === '22023') return { error: 'invalid' };
  if (error && error.code !== '23505') return { error: mapError(error, status) };
  return { error: null };
}
