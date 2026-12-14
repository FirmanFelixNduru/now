// Test double for the search data layer (contract F4-1, sections 2.2, 3.1 and 3.2).
// Follow and block state come from fakeCommunity and fakeSafety, which the screens write to.
import type { AccountLabelKind } from '../../src/components/ui/AccountLabels';
import { currentUserId } from '../../src/features/auth/session';
import type {
  ProfileCard,
  SearchRequestOptions,
  SportId,
  UserProfile,
} from '../../src/features/search/data';
import { onFollow } from './fakeCommunity';
import { blockedIds, blockUser, onBlock } from './fakeSafety';

export type { ProfileCard, SearchRequestOptions, SportId, UserProfile };

// The pure parts of the real layer are reused, so the fake cannot drift from them.
const real = jest.requireActual<typeof import('../../src/features/search/data')>(
  '../../src/features/search/data',
);
export const { normalizeQuery, SEARCH_DEBOUNCE_MS, SEARCH_MIN, SEARCH_MAX, SEARCH_TIMEOUT_MS } =
  real;

const OWN_NAME = 'dina.run';

type Person = [
  username: string,
  displayName: string,
  labels: AccountLabelKind[],
  sports: SportId[],
  bio?: string,
];
// Table order stands for "newest first".
const PEOPLE: Person[] = [
  ['raka.run', 'Raka Pratama', ['coach'], ['running'], 'Pelatih lari 10K.'],
  ['sari.yoga', 'Sari Wulandari', ['coach', 'partner'], ['yoga']],
  ['maya.swim', 'Maya', ['partner'], ['swimming']],
  ['bima.lift', 'Bima Nugroho', [], ['gym', 'calisthenics']],
  ['andi.cycling', 'Andi', [], ['cycling']],
  ['dewi_hike', 'Dewi 100%', [], ['hiking']],
  ['tono.futsal', 'Tono', [], ['futsal']],
];
const idOf = (username: string) => `user-${username}`;

type State = { userId: string; following: Set<string>; blockingMe: Set<string> };
let state: State | null = null;
let nextFails = false;
let nextDelay = 0;

function currentState(): State | null {
  const userId = currentUserId();
  if (userId === null) return null;
  if (state?.userId !== userId) {
    state = { userId, following: new Set([idOf('sari.yoga')]), blockingMe: new Set() };
    // tono.futsal starts blocked; going through fakeSafety lets unblockUser undo it.
    void blockUser(idOf('tono.futsal'));
  }
  return state;
}

onFollow((id, following) => {
  const store = currentState();
  if (following) store?.following.add(id);
  else store?.following.delete(id);
});
// Blocking ends the follow, and unblocking does not restore it.
onBlock((id) => void state?.following.delete(id));

// Test controls, not part of the contract.
export function failNext(): void {
  nextFails = true;
}
export function delay(ms: number): void {
  nextDelay = ms;
}
// The other account blocks the signed-in one.
export function blocksMe(username: string): void {
  currentState()?.blockingMe.add(idOf(username));
}
export function resetSearch(): void {
  state = null;
  nextFails = false;
  nextDelay = 0;
}

// The answer is computed at call time, so a delayed one is a stale one.
function respond<T>(answer: T, failure: T): Promise<T> {
  const result = nextFails ? failure : answer;
  const wait = nextDelay;
  nextFails = false;
  nextDelay = 0;
  return wait
    ? new Promise((resolve) => setTimeout(() => resolve(result), wait))
    : Promise.resolve(result);
}

// Every account this one may see, as profile_card would return it (section 2.4).
function visible(store: State): UserProfile[] {
  return PEOPLE.flatMap(([username, displayName, labels, sports, bio]) => {
    const id = idOf(username);
    const blockedByMe = blockedIds().has(id);
    const blockingMe = store.blockingMe.has(id);
    if (blockingMe && !blockedByMe) return [];
    return [
      {
        id,
        username,
        displayName,
        labels: blockingMe ? [] : [...labels],
        sports: blockingMe ? [] : [...sports],
        bio: bio ?? null,
        following: store.following.has(id),
        blockedByMe,
      },
    ];
  });
}

const toCard = ({ bio: _bio, ...card }: UserProfile): ProfileCard => card;
const offline = () => ({ profiles: [] as ProfileCard[], error: 'network' as 'network' | null });

export function fetchProfilePicks(
  _options?: SearchRequestOptions,
): Promise<{ profiles: ProfileCard[]; error: 'network' | null }> {
  const store = currentState();
  if (!store) return Promise.resolve(offline());
  const profiles = visible(store)
    .filter((profile) => !profile.blockedByMe)
    // A stable sort: labelled accounts first, table order otherwise.
    .sort((a, b) => Number(b.labels.length > 0) - Number(a.labels.length > 0))
    .slice(0, 9)
    .map(toCard);
  return respond({ profiles, error: null }, offline());
}

export function searchProfiles(
  query: string,
  _options?: SearchRequestOptions,
): Promise<{ profiles: ProfileCard[]; error: 'network' | null }> {
  const q = normalizeQuery(query)?.toLowerCase();
  if (q === undefined) return Promise.resolve({ profiles: [], error: null });
  const store = currentState();
  if (!store) return Promise.resolve(offline());
  const rank = ({ username, displayName }: UserProfile) =>
    (username === q ? 4 : 0) +
    (username.startsWith(q) ? 2 : 0) +
    (displayName.toLowerCase().startsWith(q) ? 1 : 0);
  const profiles = visible(store)
    .filter(
      ({ username, displayName }) =>
        username.includes(q) || displayName.toLowerCase().includes(q),
    )
    .sort((a, b) => rank(b) - rank(a) || (a.username < b.username ? -1 : 1))
    .slice(0, 20)
    .map(toCard);
  return respond({ profiles, error: null }, offline());
}

type ProfileAnswer = { profile: UserProfile | null; error: 'network' | 'not_found' | null };

export function fetchProfile(
  username: string,
  _options?: SearchRequestOptions,
): Promise<ProfileAnswer> {
  const name = username.toLowerCase();
  const store = currentState();
  if (!store) return Promise.resolve({ profile: null, error: 'network' });
  const profile: UserProfile | undefined =
    name === OWN_NAME
      ? {
          id: store.userId,
          username: OWN_NAME,
          displayName: 'Dina Run',
          labels: [],
          sports: [],
          bio: null,
          following: false,
          blockedByMe: false,
        }
      : visible(store).find((item) => item.username === name);
  return respond<ProfileAnswer>(
    profile ? { profile, error: null } : { profile: null, error: 'not_found' },
    { profile: null, error: 'network' },
  );
}
