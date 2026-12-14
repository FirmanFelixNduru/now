// Own profile data layer. Contract: docs/contracts/F5-1.md, section 3.1.
// Never log: names, bios and achievements are personal data.
import { supabase } from '../../lib/supabase';
import { UUID } from '../../lib/uuid';
import { currentSessionVersion, currentUserId } from '../auth/session';
import { cleanBio } from '../auth/validation';
import { toPosts, type Post } from '../community/data';
import {
  PROFILE_COLUMNS,
  runSearchRead,
  toProfiles,
  type SearchRequestOptions,
  type SportId,
  type UserProfile,
} from '../search/data';

export const ACHIEVEMENT_MAX = 80;
export const ACHIEVEMENTS_MAX = 10;
export const PROFILE_POSTS_PAGE = 20;

export type PostCursor = { createdAt: string; id: string };
export type Streak = { days: number; activeToday: boolean };
// `following` is the count here, not the "do I follow" flag of UserProfile.
export type OwnProfile = Omit<UserProfile, 'following'> & {
  achievements: string[];
  followers: number;
  following: number;
  streak: Streak;
};
export type ProfileDraft = {
  displayName: string;
  bio: string | null;
  sports: SportId[];
  achievements: string[];
};

type Row = Record<string, unknown>;

const readAchievements = (userId: string) =>
  supabase.from('achievements').select('title').eq('user_id', userId).order('position');

const toTitles = (rows: unknown[]): string[] =>
  (rows as Row[]).flatMap(({ title }) => (typeof title === 'string' ? [title] : []));

const countFollows = (column: 'follower_id' | 'followee_id', userId: string) =>
  supabase.from('follows').select('*', { count: 'exact', head: true }).eq(column, userId);

function toStreak(row: unknown): Streak | null {
  const { days, active_today: activeToday } = (row ?? {}) as Row;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 0) return null;
  return typeof activeToday === 'boolean' ? { days, activeToday } : null;
}

export async function fetchOwnProfile(): Promise<{
  profile: OwnProfile | null;
  error: 'network' | null;
}> {
  const failed = { profile: null, error: 'network' as const };
  const userId = currentUserId();
  const session = currentSessionVersion();
  if (userId === null) return failed;
  const [card, achievements, followers, following, streakRow] = await Promise.all([
    supabase.from('profile_card').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle(),
    readAchievements(userId),
    countFollows('followee_id', userId),
    countFollows('follower_id', userId),
    // The server counts the days, so no date or time zone math happens here.
    supabase.rpc('my_streak', { expected_user_id: userId }).single(),
  ]);
  if (currentSessionVersion() !== session || currentUserId() !== userId) return failed;
  if (card.error || achievements.error || followers.error || following.error) return failed;
  const [profile] = card.data ? toProfiles([card.data]) : [];
  const streak = toStreak(streakRow.data);
  if (streakRow.error || !streak || !profile || !Array.isArray(achievements.data)) return failed;
  return {
    profile: {
      ...profile,
      achievements: toTitles(achievements.data),
      followers: followers.count ?? 0,
      following: following.count ?? 0,
      streak,
    },
    error: null,
  };
}

export async function fetchAchievements(
  userId: string,
  options?: SearchRequestOptions,
): Promise<{ achievements: string[]; error: 'network' | null }> {
  if (currentUserId() === null) return { achievements: [], error: 'network' };
  if (!UUID.test(userId)) return { achievements: [], error: null };
  return runSearchRead(
    async (signal) => {
      const { data, error } = await readAchievements(userId).abortSignal(signal);
      if (error || !Array.isArray(data)) return { achievements: [], error: 'network' as const };
      return { achievements: toTitles(data), error: null };
    },
    { achievements: [], error: 'network' },
    options,
  );
}

export async function fetchProfilePosts(
  userId: string,
  before: PostCursor | null,
): Promise<{ posts: Post[]; next: PostCursor | null; error: 'network' | null }> {
  const me = currentUserId();
  if (me === null) return { posts: [], next: null, error: 'network' };
  if (!UUID.test(userId)) return { posts: [], next: null, error: null };
  const { data, error } = await supabase.rpc('profile_posts', {
    p_author: userId,
    p_before_created_at: before?.createdAt ?? null,
    p_before_id: before?.id ?? null,
  });
  if (error || !Array.isArray(data)) return { posts: [], next: null, error: 'network' };
  const posts = await toPosts(me, data as Row[]);
  const last = posts[PROFILE_POSTS_PAGE - 1];
  const next = last ? { createdAt: last.createdAt, id: last.id } : null;
  return { posts, next, error: null };
}

export async function saveProfile(
  draft: ProfileDraft,
): Promise<{ error: 'network' | 'invalid' | null }> {
  if (currentUserId() === null) return { error: 'network' };
  const { error } = await supabase.rpc('update_profile', {
    p_display_name: draft.displayName.trim(),
    p_bio: cleanBio(draft.bio),
    p_sports: draft.sports,
    p_achievements: draft.achievements.map((title) => title.trim()).filter(Boolean),
  });
  if (!error) return { error: null };
  return { error: ['23514', '23502', '22P02'].includes(error.code) ? 'invalid' : 'network' };
}
