// Test double for the community data layer (contract F3-3, section 7). Moved as-is from the F3-1/F3-2 dummy.
import type { AccountLabelKind } from '../../src/components/ui/AccountLabels';
import { currentUserId } from '../../src/features/auth/session';
import type {
  CommunityError,
  Post as BasePost,
  PostMedia,
  Reply as BaseReply,
  Story as BaseStory,
  StoryGroup as BaseStoryGroup,
} from '../../src/features/community/data';
import { validatePost, validateReply } from '../../src/features/community/validation';
import { isClientKey } from '../../src/lib/clientKey';
import { blockedIds, onBlock, onContentAuthor } from './fakeSafety';

type Post = BasePost & { authorId: string; followingAuthor: boolean };
type Reply = BaseReply & { authorId: string };
type Story = BaseStory & { authorId: string };
type StoryGroup = BaseStoryGroup & { authorId: string };
const idOf = (username: string) => `user-${username}`;

export const STORY_TTL_MS = 24 * 60 * 60 * 1000;

// The signed-in account is the author of its own dummy items; its username is fixed here.
const OWN_NAME = 'dina.run';

type State = {
  userId: string;
  posts: Post[];
  replies: Reply[];
  stories: Story[];
  postByClientKey: Map<string, Post>;
  storyByClientKey: Map<string, Story>;
  created: number;
};

// shortcut: in-memory dummy posts per account; F3-3 replaces this with posts, likes, replies and Storage.
function dummyState(userId: string): State {
  const now = Date.now();
  const minutesAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  const reply = (
    id: string,
    postId: string,
    authorUsername: string,
    text: string,
    minutes: number,
    authorLabels: AccountLabelKind[] = [],
  ): Reply => ({
    id,
    postId,
    authorId: idOf(authorUsername),
    authorUsername,
    authorLabels,
    text,
    createdAt: minutesAgo(minutes),
  });

  const story = (
    id: string,
    authorUsername: string,
    text: string,
    hours: number,
    media: PostMedia | null = null,
    authorLabels: AccountLabelKind[] = [],
    seenByMe = false,
  ): Story => ({
    id,
    authorId: idOf(authorUsername),
    authorUsername,
    authorLabels,
    text,
    media,
    createdAt: minutesAgo(hours * 60),
    seenByMe,
  });

  return {
    userId,
    created: 0,
    postByClientKey: new Map<string, Post>(),
    storyByClientKey: new Map<string, Story>(),
    // shortcut: in-memory dummy stories per account, expiry filtered on read; the Supabase phase replaces this with stories and story_views.
    // Oldest first per author.
    stories: [
      story(
        's1',
        'raka.run',
        'Latihan interval pagi ini bareng tim. Siap buat race bulan depan.',
        3,
        { kind: 'photo', uri: null, width: 318, height: 140 },
        ['coach', 'partner'],
      ),
      story('s2', 'raka.run', 'Pendinginan 10 menit, jangan dilewat.', 1, null, [
        'coach',
        'partner',
      ]),
      story('s3', 'sari.yoga', 'Matras baru, semangat baru.', 5, null, ['partner'], true),
      story('s4', 'bima.lift', '', 10, {
        kind: 'video',
        uri: null,
        durationMs: 15_000,
        thumbnailUri: null,
      }),
      story('s6', 'maya.swim', 'Story kemarin.', 25),
      story('s5', 'maya.swim', 'Renang 1 km pagi ini.', 20),
    ],
    // Newest first.
    posts: [
      {
        id: 'p1',
        authorId: idOf('raka.run'),
        authorUsername: 'raka.run',
        authorLabels: ['coach', 'partner'],
        text: 'Program minggu ini untuk persiapan 10K: 3 kali lari santai, 1 kali interval. Jangan lupa istirahat.',
        media: { kind: 'photo', uri: null, width: 318, height: 140 },
        createdAt: minutesAgo(120),
        likeCount: 48,
        likedByMe: false,
        followingAuthor: false,
        replyCount: 2,
      },
      {
        id: 'p2',
        authorId: userId,
        authorUsername: OWN_NAME,
        authorLabels: [],
        text: 'Lari pagi 5 km selesai. Hari ke-12 tanpa putus!',
        media: null,
        createdAt: minutesAgo(240),
        likeCount: 23,
        likedByMe: false,
        followingAuthor: false,
        replyCount: 2,
      },
      {
        id: 'p3',
        authorId: idOf('sari.yoga'),
        authorUsername: 'sari.yoga',
        authorLabels: ['partner'],
        text: 'Sesi yoga sore, fokus mobilitas pinggul.',
        media: {
          kind: 'video',
          uri: null,
          durationMs: 32_000,
          thumbnailUri: null,
        },
        createdAt: minutesAgo(26 * 60),
        likeCount: 12,
        likedByMe: true,
        followingAuthor: false,
        replyCount: 0,
      },
    ],
    // Oldest first.
    replies: [
      reply('r1', 'p1', 'sari.yoga', 'Siap, mulai Senin!', 90),
      reply('r2', 'p1', 'maya.swim', 'Interval berapa menit?', 60),
      reply('r3', 'p2', 'bima.lift', 'Pace-nya stabil, mantap!', 60),
      reply('r4', 'p2', 'raka.run', 'Besok recovery run saja ya.', 30, ['coach']),
    ],
  };
}

let state: State | null = null;

// null without a session. Another account never sees the previous account's state.
function currentState(): State | null {
  const userId = currentUserId();
  if (userId === null) return null;
  if (state?.userId !== userId) state = dummyState(userId);
  return state;
}

// Blocking ends the follow, and unblocking does not restore it.
onBlock((authorId) => {
  for (const post of currentState()?.posts ?? []) {
    if (post.authorId === authorId) post.followingAuthor = false;
  }
});

const isVisible = (item: { authorId: string }) => !blockedIds().has(item.authorId);
const findPost = (store: State | null, postId: string) =>
  store?.posts.find((post) => post.id === postId && isVisible(post));

onContentAuthor((kind, id) => {
  const store = currentState();
  const items = kind === 'post' ? store?.posts : kind === 'reply' ? store?.replies : store?.stories;
  const item = items?.find((entry) => entry.id === id && isVisible(entry));
  return item ? { userId: item.authorId, username: item.authorUsername } : null;
});

const copyPost = (post: Post): Post => ({
  ...post,
  authorLabels: [...post.authorLabels],
  media: post.media && { ...post.media },
});
const copyReply = (reply: Reply): Reply => ({
  ...reply,
  authorLabels: [...reply.authorLabels],
});

export function fetchFeed(): Promise<import('../../src/features/community/data').FeedPage> {
  const store = currentState();
  if (!store) return Promise.resolve({ posts: [], next: null, error: 'session' });
  return Promise.resolve({ posts: store.posts.filter(isVisible).map(copyPost), next: null, error: null });
}

export function fetchPost(postId: string): Promise<{
  post: Post | null;
  replies: Reply[];
  error: CommunityError | null;
}> {
  const store = currentState();
  const post = findPost(store, postId);
  if (!store || !post) {
    return Promise.resolve({
      post: null,
      replies: [],
      error: store ? 'not_found' : 'network',
    });
  }
  const replies = store.replies
    .filter((reply) => reply.postId === postId && isVisible(reply))
    .map(copyReply);
  return Promise.resolve({ post: copyPost(post), replies, error: null });
}

export function setLiked(
  postId: string,
  liked: boolean,
): Promise<{ post: Post | null; error: CommunityError | null }> {
  const store = currentState();
  const post = findPost(store, postId);
  if (!post)
    return Promise.resolve({
      post: null,
      error: store ? 'not_found' : 'network',
    });
  if (post.likedByMe !== liked) {
    post.likedByMe = liked;
    post.likeCount += liked ? 1 : -1;
  }
  return Promise.resolve({ post: copyPost(post), error: null });
}

export function clearCommunityCache(): void {
  // No-op in memory double; real module clears signed URL and username caches.
}

export function createPost(input: {
  text: string;
  media: PostMedia | null;
  clientKey?: string;
}): Promise<{ post: Post | null; error: CommunityError | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ post: null, error: 'network' });
  if (validatePost(input)) return Promise.resolve({ post: null, error: 'invalid' });
  if (input.clientKey !== undefined) {
    if (!isClientKey(input.clientKey)) return Promise.resolve({ post: null, error: 'invalid' });
    const existing = store.postByClientKey.get(input.clientKey);
    if (existing) return Promise.resolve({ post: copyPost(existing), error: null });
  }
  const post: Post = {
    id: `local-${++store.created}`,
    authorId: store.userId,
    authorUsername: OWN_NAME,
    authorLabels: [],
    text: input.text.trim(),
    media: input.media && { ...input.media },
    createdAt: new Date().toISOString(),
    likeCount: 0,
    likedByMe: false,
    followingAuthor: false,
    replyCount: 0,
  };
  store.posts.unshift(post);
  if (input.clientKey !== undefined) store.postByClientKey.set(input.clientKey, post);
  return Promise.resolve({ post: copyPost(post), error: null });
}

export function createReply(
  postId: string,
  text: string,
): Promise<{ reply: Reply | null; error: CommunityError | null }> {
  const store = currentState();
  const post = findPost(store, postId);
  if (!store || !post) {
    return Promise.resolve({
      reply: null,
      error: store ? 'not_found' : 'network',
    });
  }
  if (validateReply(text)) return Promise.resolve({ reply: null, error: 'invalid' });
  const reply: Reply = {
    id: `local-${++store.created}`,
    postId,
    authorId: store.userId,
    authorUsername: OWN_NAME,
    authorLabels: [],
    text: text.trim(),
    createdAt: new Date().toISOString(),
  };
  store.replies.push(reply);
  post.replyCount += 1;
  return Promise.resolve({ reply: copyReply(reply), error: null });
}

const copyStory = (story: Story): Story => ({
  ...story,
  authorLabels: [...story.authorLabels],
  media: story.media && { ...story.media },
});

const isActive = (story: Story) => Date.now() < Date.parse(story.createdAt) + STORY_TTL_MS;

// Own group first, then unseen, then seen; the newest story decides the order inside each.
function storyGroups(store: State): StoryGroup[] {
  const byAuthor = new Map<string, Story[]>();
  // Stored oldest first, and new stories are appended.
  for (const story of store.stories.filter((item) => isActive(item) && isVisible(item))) {
    byAuthor.set(story.authorUsername, [
      ...(byAuthor.get(story.authorUsername) ?? []),
      copyStory(story),
    ]);
  }
  const rank = (group: StoryGroup) =>
    group.authorId === store.userId ? 0 : group.hasUnseen ? 1 : 2;
  const latest = (group: StoryGroup) =>
    Math.max(...group.stories.map((story) => Date.parse(story.createdAt)));
  return Array.from(byAuthor, ([authorUsername, stories]) => ({
    authorId: stories[0]?.authorId ?? idOf(authorUsername),
    authorUsername,
    authorLabels: [...(stories[0]?.authorLabels ?? [])],
    stories,
    hasUnseen: stories.some((story) => !story.seenByMe),
  })).sort((a, b) => rank(a) - rank(b) || latest(b) - latest(a));
}

export function fetchStoryGroups(): Promise<{
  groups: StoryGroup[];
  error: 'network' | null;
}> {
  const store = currentState();
  if (!store) return Promise.resolve({ groups: [], error: 'network' });
  return Promise.resolve({ groups: storyGroups(store), error: null });
}

export function fetchStories(
  authorUsername: string,
): Promise<{ group: StoryGroup | null; error: CommunityError | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ group: null, error: 'network' });
  const group = storyGroups(store).find((item) => item.authorUsername === authorUsername) ?? null;
  return Promise.resolve({ group, error: group ? null : 'not_found' });
}

export function markStorySeen(storyId: string): Promise<{ error: CommunityError | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ error: 'network' });
  const story = store.stories.find(
    (item) => item.id === storyId && isActive(item) && isVisible(item),
  );
  if (!story) return Promise.resolve({ error: 'not_found' });
  story.seenByMe = true;
  return Promise.resolve({ error: null });
}

// Only the author would receive a reply, so the dummy checks it and stores nothing.
export function sendStoryReply(
  storyId: string,
  text: string,
): Promise<{ error: CommunityError | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ error: 'network' });
  const story = store.stories.find(
    (item) => item.id === storyId && isActive(item) && isVisible(item),
  );
  if (!story) return Promise.resolve({ error: 'not_found' });
  const invalid = story.authorId === store.userId || validateReply(text) !== null;
  return Promise.resolve({ error: invalid ? 'invalid' : null });
}

export function createStory(input: {
  text: string;
  media: PostMedia | null;
  clientKey?: string;
}): Promise<{ story: Story | null; error: CommunityError | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ story: null, error: 'network' });
  if (validatePost(input)) return Promise.resolve({ story: null, error: 'invalid' });
  if (input.clientKey !== undefined) {
    if (!isClientKey(input.clientKey)) return Promise.resolve({ story: null, error: 'invalid' });
    const existing = store.storyByClientKey.get(input.clientKey);
    if (existing) return Promise.resolve({ story: copyStory(existing), error: null });
  }
  const story: Story = {
    id: `local-${++store.created}`,
    authorId: store.userId,
    authorUsername: OWN_NAME,
    authorLabels: [],
    text: input.text.trim(),
    media: input.media && { ...input.media },
    createdAt: new Date().toISOString(),
    seenByMe: true,
  };
  store.stories.push(story);
  if (input.clientKey !== undefined) store.storyByClientKey.set(input.clientKey, story);
  return Promise.resolve({ story: copyStory(story), error: null });
}

export function fetchOwnUsername(): Promise<{
  username: string | null;
  error: 'network' | null;
}> {
  if (currentUserId() === null) return Promise.resolve({ username: null, error: 'network' });
  return Promise.resolve({ username: OWN_NAME, error: null });
}

// fakeSearch keeps follow state for accounts that have no dummy post.
const followListeners: ((authorId: string, following: boolean) => void)[] = [];
export function onFollow(listener: (typeof followListeners)[number]): void {
  followListeners.push(listener);
}

export function setFollowingAuthor(
  authorId: string,
  following: boolean,
): Promise<{ error: CommunityError | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ error: 'network' });
  if (blockedIds().has(authorId)) return Promise.resolve({ error: 'not_found' });
  for (const post of store.posts) {
    if (post.authorId === authorId) post.followingAuthor = following;
  }
  for (const listener of followListeners) listener(authorId, following);
  return Promise.resolve({ error: null });
}

export function isTrustedMediaUri(uri: string): boolean {
  return (
    uri.startsWith('file://') || uri.startsWith('https://fake.test/storage/v1/object/sign/media/')
  );
}
