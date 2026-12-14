// Test double for the profile data layer (contract F5-1, sections 3.1 and 3.4).
import type { AccountLabelKind } from '../../src/components/ui/AccountLabels';
import { hasReservedWord } from '../../src/features/auth/validation';
import { currentUserId } from '../../src/features/auth/session';
import type { Post } from '../../src/features/community/data';
import { textLength } from '../../src/features/community/validation';
import { BIO_MAX_LENGTH, SPORTS } from '../../src/features/onboarding/data';
import type { OwnProfile, PostCursor, ProfileDraft } from '../../src/features/profile/data';
import type { SearchRequestOptions } from '../../src/features/search/data';

export type { OwnProfile, PostCursor, ProfileDraft };

// The limits of the real layer are reused, so the fake cannot drift from them.
const real = jest.requireActual<typeof import('../../src/features/profile/data')>(
  '../../src/features/profile/data',
);
export const { ACHIEVEMENT_MAX, ACHIEVEMENTS_MAX, PROFILE_POSTS_PAGE } = real;

const BASE_TIME = Date.UTC(2026, 11, 1);

function textPosts(
  authorId: string,
  authorUsername: string,
  authorLabels: AccountLabelKind[],
  count: number,
): Post[] {
  // Newest first: "ke-N" counts down.
  return Array.from({ length: count }, (_, index) => {
    const n = count - index;
    return {
      id: `${authorUsername}-post-${n}`,
      authorId,
      authorUsername,
      authorLabels,
      text: `Latihan hari ke-${n}`,
      media: null,
      createdAt: new Date(BASE_TIME + n * 60_000).toISOString(),
      likeCount: 0,
      likedByMe: false,
      followingAuthor: false,
      replyCount: 0,
    };
  });
}

type State = { own: OwnProfile; posts: Map<string, Post[]>; achievements: Map<string, string[]> };
let state: (State & { userId: string }) | null = null;
let nextFails = false;
let nextDelay = 0;

function currentState() {
  const session = currentUserId();
  if (session === null) return null;
  if (state?.userId !== session) {
    state = {
      userId: session,
      own: {
        id: session,
        username: 'rina.run',
        displayName: 'Rina Saputri',
        labels: [],
        sports: ['running', 'yoga'],
        bio: 'Lari pagi, yoga sore.',
        blockedByMe: false,
        achievements: ['JRF Marathon 2025 Finisher', 'Bali Half Marathon 2024'],
        followers: 12,
        following: 30,
        streak: { days: 6, activeToday: false },
      },
      posts: new Map([
        [session, textPosts(session, 'rina.run', [], 25)],
        ['user-raka.run', textPosts('user-raka.run', 'raka.run', ['coach'], 3)],
      ]),
      achievements: new Map([['user-raka.run', ['Jakarta Marathon 2024 Finisher']]]),
    };
  }
  return state;
}

// Test controls, not part of the contract.
export function failNext(): void {
  nextFails = true;
}
export function delay(ms: number): void {
  nextDelay = ms;
}
export function reset(): void {
  state = null;
  nextFails = false;
  nextDelay = 0;
}
// Replaces parts of the own profile, or its threads, for empty and edge states.
export function setOwn(changes: Partial<OwnProfile>, posts?: Post[]): void {
  const store = currentState();
  if (!store) return;
  store.own = { ...store.own, ...changes };
  if (posts) store.posts.set(store.userId, posts);
}

// The answer is computed at call time, so a delayed one is a stale one.
function respond<T>(answer: () => T, failure: T): Promise<T> {
  const result = nextFails ? failure : answer();
  const wait = nextDelay;
  nextFails = false;
  nextDelay = 0;
  return wait
    ? new Promise((resolve) => setTimeout(() => resolve(result), wait))
    : Promise.resolve(result);
}

export function fetchOwnProfile(): Promise<{
  profile: OwnProfile | null;
  error: 'network' | null;
}> {
  const failed = { profile: null, error: 'network' as const };
  const store = currentState();
  if (!store) return Promise.resolve(failed);
  return respond<{ profile: OwnProfile | null; error: 'network' | null }>(
    () => ({ profile: { ...store.own }, error: null }),
    failed,
  );
}

export function fetchAchievements(
  userId: string,
  _options?: SearchRequestOptions,
): Promise<{ achievements: string[]; error: 'network' | null }> {
  const failed = { achievements: [] as string[], error: 'network' as const };
  const store = currentState();
  if (!store) return Promise.resolve(failed);
  return respond<{ achievements: string[]; error: 'network' | null }>(
    () => ({
      achievements: [
        ...(userId === store.userId
          ? store.own.achievements
          : (store.achievements.get(userId) ?? [])),
      ],
      error: null,
    }),
    failed,
  );
}

type PostsAnswer = { posts: Post[]; next: PostCursor | null; error: 'network' | null };

export function fetchProfilePosts(userId: string, before: PostCursor | null): Promise<PostsAnswer> {
  const failed: PostsAnswer = { posts: [], next: null, error: 'network' };
  const store = currentState();
  if (!store) return Promise.resolve(failed);
  return respond<PostsAnswer>(() => {
    const all = store.posts.get(userId) ?? [];
    const start = before ? all.findIndex((post) => post.id === before.id) + 1 : 0;
    const posts = all.slice(start, start + PROFILE_POSTS_PAGE);
    const last = posts[PROFILE_POSTS_PAGE - 1];
    return {
      posts,
      next: last ? { createdAt: last.createdAt, id: last.id } : null,
      error: null,
    };
  }, failed);
}

// The rules of update_profile (section 2.3), applied to the values the real layer would send.
export function saveProfile(
  draft: ProfileDraft,
): Promise<{ error: 'network' | 'invalid' | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ error: 'network' });
  const displayName = draft.displayName.trim();
  const bio = draft.bio?.trim() || null;
  const achievements = draft.achievements.map((title) => title.trim()).filter(Boolean);
  const invalid =
    !displayName ||
    textLength(displayName) > 50 ||
    hasReservedWord(displayName) ||
    textLength(bio ?? '') > BIO_MAX_LENGTH ||
    achievements.length > ACHIEVEMENTS_MAX ||
    achievements.some((title) => textLength(title) > ACHIEVEMENT_MAX) ||
    draft.sports.some((sport) => !SPORTS.some(({ id }) => id === sport));
  return respond<{ error: 'network' | 'invalid' | null }>(
    () => {
      if (invalid) return { error: 'invalid' };
      const sports = SPORTS.map(({ id }) => id).filter((id) => draft.sports.includes(id));
      store.own = { ...store.own, displayName, bio, sports, achievements };
      return { error: null };
    },
    { error: 'network' },
  );
}
