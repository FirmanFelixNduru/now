// Search and profile data layer. Contracts: docs/contracts/F4-1.md, section 3 and F4-1-search-session-timeout.md.
// Never log: queries and usernames are personal data.
import type { AccountLabelKind } from '../../components/ui/AccountLabels';
import { REQUEST_TIMEOUT_MS } from '../../lib/fetchWithTimeout';
import { supabase } from '../../lib/supabase';
import { currentSessionVersion, currentUserId, subscribeToSession } from '../auth/session';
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
export type SearchRequestOptions = { signal?: AbortSignal; timeoutMs?: number };

export const PROFILE_COLUMNS =
  'id, username, display_name, bio, labels, sports, followed_by_me, blocked_by_me';
export const SEARCH_MIN = 2;
export const SEARCH_MAX = 50;
export const SEARCH_DEBOUNCE_MS = 300;
export const SEARCH_TIMEOUT_MS = REQUEST_TIMEOUT_MS;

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

const STALE: unique symbol = Symbol('stale');

// Bounds total wait across both session refresh and PostgREST query without aborting the global
// auth refresh or signing out on transient failures. Drops results if the session changes in flight.
export async function runSearchRead<T>(
  run: (signal: AbortSignal) => Promise<T>,
  fallback: T,
  options?: SearchRequestOptions,
): Promise<T> {
  const uid = currentUserId();
  const sessionVersion = currentSessionVersion();
  const callerSignal = options?.signal;
  const timeoutMs = options?.timeoutMs ?? SEARCH_TIMEOUT_MS;
  if (uid === null || callerSignal?.aborted || timeoutMs <= 0) return fallback;

  const controller = new AbortController();
  let settleStale: ((value: typeof STALE) => void) | null = null;
  let finished = false;

  const abortAsStale = () => {
    if (finished) return;
    finished = true;
    if (!controller.signal.aborted) controller.abort();
    settleStale?.(STALE);
  };

  const budget = new Promise<typeof STALE>((resolve) => {
    settleStale = resolve;
  });

  const onCallerAbort = () => abortAsStale();
  callerSignal?.addEventListener('abort', onCallerAbort);

  const unsubscribe = subscribeToSession(() => {
    if (currentUserId() !== uid || currentSessionVersion() !== sessionVersion) {
      abortAsStale();
    }
  });

  const timer = setTimeout(abortAsStale, timeoutMs);

  const query: Promise<T | typeof STALE> = Promise.resolve()
    .then<T | typeof STALE>(() =>
      finished ||
      controller.signal.aborted ||
      currentUserId() !== uid ||
      currentSessionVersion() !== sessionVersion
        ? STALE
        : run(controller.signal),
    )
    .catch(() => STALE);

  try {
    const outcome = await Promise.race([query, budget]);
    if (
      outcome === STALE ||
      controller.signal.aborted ||
      currentUserId() !== uid ||
      currentSessionVersion() !== sessionVersion
    ) {
      return fallback;
    }
    return outcome;
  } finally {
    finished = true;
    clearTimeout(timer);
    callerSignal?.removeEventListener('abort', onCallerAbort);
    unsubscribe();
  }
}

export async function fetchProfilePicks(options?: SearchRequestOptions): Promise<{
  profiles: ProfileCard[];
  error: 'network' | null;
}> {
  return runSearchRead(
    async (signal) => {
      const { data, error } = await supabase.rpc('profile_picks').abortSignal(signal);
      if (error || !Array.isArray(data)) return { profiles: [], error: 'network' as const };
      return { profiles: toCards(data), error: null };
    },
    { profiles: [], error: 'network' },
    options,
  );
}

export async function searchProfiles(
  query: string,
  options?: SearchRequestOptions,
): Promise<{ profiles: ProfileCard[]; error: 'network' | null }> {
  const q = normalizeQuery(query);
  if (q === null) return { profiles: [], error: null };
  return runSearchRead(
    async (signal) => {
      const { data, error } = await supabase
        .rpc('search_profiles', { p_query: q })
        .abortSignal(signal);
      if (error || !Array.isArray(data)) return { profiles: [], error: 'network' as const };
      return { profiles: toCards(data), error: null };
    },
    { profiles: [], error: 'network' },
    options,
  );
}

export async function fetchProfile(
  username: string,
  options?: SearchRequestOptions,
): Promise<{ profile: UserProfile | null; error: 'network' | 'not_found' | null }> {
  const name = username.toLowerCase();
  if (!/^[a-z0-9._]{3,30}$/.test(name)) return { profile: null, error: 'not_found' };
  return runSearchRead(
    async (signal) => {
      const { data, error } = await supabase
        .from('profile_card')
        .select(PROFILE_COLUMNS)
        .eq('username', name)
        .abortSignal(signal)
        .maybeSingle();
      if (error) return { profile: null, error: 'network' as const };
      // No row: the account does not exist or has blocked this one; the two must look the same.
      const [profile] = data ? toProfiles([data]) : [];
      return profile ? { profile, error: null } : { profile: null, error: 'not_found' as const };
    },
    { profile: null, error: 'network' },
    options,
  );
}
