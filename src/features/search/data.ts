// Search and profile data layer. Contract: docs/contracts/F4-1.md, section 3.
// Never log: queries and usernames are personal data.
import type { AccountLabelKind } from '../../components/ui/AccountLabels';
import { supabase } from '../../lib/supabase';
import { currentUserId } from '../auth/session';
import { toLabels } from '../community/data';
import { SPORTS } from '../onboarding/data';

export type SportId = (typeof SPORTS)[number]['id'];
export type ProfileCard = {
  id: string;
  username: string;
  displayName: string;
  labels: AccountLabelKind[];
  sports: SportId[]; // SPORTS order
  following: boolean;
  blockedByMe: boolean;
};
export type UserProfile = ProfileCard & { bio: string | null };

export const PROFILE_COLUMNS =
  'id, username, display_name, bio, labels, sports, followed_by_me, blocked_by_me';
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 50;
export const SEARCH_DEBOUNCE_MS = 300;

// Trims, drops one leading '@', trims again; null when the length is out of range.
export function normalizeQuery(raw: string): string | null {
  const query = raw.trim().replace(/^@/, '').trim();
  const length = Array.from(query).length;
  return length < SEARCH_MIN || length > SEARCH_MAX ? null : query;
}

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === 'string' ? value : '');

// Rows of the profile_card view; a row without an id or username is dropped.
export function toProfiles(rows: unknown[]): UserProfile[] {
  return (rows as Row[]).flatMap((row) => {
    const id = str(row.id);
    const username = str(row.username);
    if (!id || !username) return [];
    const sports = Array.isArray(row.sports) ? row.sports : [];
    return [
      {
        id,
        username,
        displayName: str(row.display_name),
        bio: str(row.bio) || null,
        labels: toLabels(row.labels),
        // Unknown ids are dropped, and the order is the app's own.
        sports: SPORTS.map((sport) => sport.id).filter((sport) => sports.includes(sport)),
        following: row.followed_by_me === true,
        blockedByMe: row.blocked_by_me === true,
      },
    ];
  });
}

const toCards = (rows: unknown[]): ProfileCard[] =>
  toProfiles(rows).map(({ bio: _bio, ...card }) => card);

export async function fetchProfilePicks(): Promise<{
  profiles: ProfileCard[];
  error: 'network' | null;
}> {
  if (currentUserId() === null) return { profiles: [], error: 'network' };
  const { data, error } = await supabase.rpc('profile_picks');
  if (error || !Array.isArray(data)) return { profiles: [], error: 'network' };
  return { profiles: toCards(data), error: null };
}

export async function searchProfiles(
  query: string,
): Promise<{ profiles: ProfileCard[]; error: 'network' | null }> {
  const q = normalizeQuery(query);
  if (q === null) return { profiles: [], error: null };
  if (currentUserId() === null) return { profiles: [], error: 'network' };
  const { data, error } = await supabase.rpc('search_profiles', { p_query: q });
  if (error || !Array.isArray(data)) return { profiles: [], error: 'network' };
  return { profiles: toCards(data), error: null };
}

export async function fetchProfile(
  username: string,
): Promise<{ profile: UserProfile | null; error: 'network' | 'not_found' | null }> {
  const name = username.toLowerCase();
  if (!/^[a-z0-9._]{3,30}$/.test(name)) return { profile: null, error: 'not_found' };
  if (currentUserId() === null) return { profile: null, error: 'network' };
  const { data, error } = await supabase
    .from('profile_card')
    .select(PROFILE_COLUMNS)
    .eq('username', name)
    .maybeSingle();
  if (error) return { profile: null, error: 'network' };
  // No row: the account does not exist or has blocked this one; the two must look the same.
  const [profile] = data ? toProfiles([data]) : [];
  return profile ? { profile, error: null } : { profile: null, error: 'not_found' };
}
