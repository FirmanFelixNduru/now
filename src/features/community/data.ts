// Community data layer. Contract: docs/contracts/F3-1.md, section 3.1.
// Never log: post text, usernames and media URIs are personal data.
import type { AccountLabelKind } from '../../components/ui/AccountLabels';
import { currentUserId } from '../auth/session';
import { validatePost, validateReply } from './validation';

export type PostMedia =
  | { kind: 'photo'; uri: string | null; width: number; height: number }
  | { kind: 'video'; uri: string | null; durationMs: number | null };
// uri null = seeded dummy media without a file (shown as a grey placeholder).
export type Post = {
  id: string;
  authorUsername: string;
  authorLabels: AccountLabelKind[]; // display-only dummy flags; admin-only in F3-4
  text: string; // trimmed; may be '' when media is set
  media: PostMedia | null;
  createdAt: string; // ISO 8601
  likeCount: number;
  likedByMe: boolean;
  replyCount: number; // always equals the number of stored replies
};
export type Reply = {
  id: string;
  postId: string;
  authorUsername: string;
  authorLabels: AccountLabelKind[];
  text: string;
  createdAt: string;
};
export type CommunityError = 'network' | 'not_found' | 'invalid';
// Stories. Contract: docs/contracts/F3-2.md, section 3.
export type Story = {
  id: string;
  authorUsername: string;
  authorLabels: AccountLabelKind[]; // display-only dummy flags; admin-only in F3-4
  text: string; // trimmed; '' allowed only with media
  media: PostMedia | null;
  createdAt: string; // ISO 8601; expires 24 h later
  seenByMe: boolean;
};
export type StoryGroup = {
  authorUsername: string;
  authorLabels: AccountLabelKind[];
  stories: Story[];
  hasUnseen: boolean;
};
export const STORY_TTL_MS = 24 * 60 * 60 * 1000;

export const OWN_USERNAME = 'dina.run';

type State = {
  userId: string;
  posts: Post[];
  replies: Reply[];
  stories: Story[];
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
      story('s4', 'bima.lift', '', 10, { kind: 'video', uri: null, durationMs: 15_000 }),
      story('s6', 'maya.swim', 'Story kemarin.', 25),
      story('s5', 'maya.swim', 'Renang 1 km pagi ini.', 20),
    ],
    // Newest first.
    posts: [
      {
        id: 'p1',
        authorUsername: 'raka.run',
        authorLabels: ['coach', 'partner'],
        text: 'Program minggu ini untuk persiapan 10K: 3 kali lari santai, 1 kali interval. Jangan lupa istirahat.',
        media: { kind: 'photo', uri: null, width: 318, height: 140 },
        createdAt: minutesAgo(120),
        likeCount: 48,
        likedByMe: false,
        replyCount: 2,
      },
      {
        id: 'p2',
        authorUsername: OWN_USERNAME,
        authorLabels: [],
        text: 'Lari pagi 5 km selesai. Hari ke-12 tanpa putus!',
        media: null,
        createdAt: minutesAgo(240),
        likeCount: 23,
        likedByMe: false,
        replyCount: 2,
      },
      {
        id: 'p3',
        authorUsername: 'sari.yoga',
        authorLabels: ['partner'],
        text: 'Sesi yoga sore, fokus mobilitas pinggul.',
        media: { kind: 'video', uri: null, durationMs: 32_000 },
        createdAt: minutesAgo(26 * 60),
        likeCount: 12,
        likedByMe: true,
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

const copyPost = (post: Post): Post => ({
  ...post,
  authorLabels: [...post.authorLabels],
  media: post.media && { ...post.media },
});
const copyReply = (reply: Reply): Reply => ({
  ...reply,
  authorLabels: [...reply.authorLabels],
});

export function fetchFeed(): Promise<{
  posts: Post[];
  error: 'network' | null;
}> {
  const store = currentState();
  if (!store) return Promise.resolve({ posts: [], error: 'network' });
  return Promise.resolve({ posts: store.posts.map(copyPost), error: null });
}

export function fetchPost(postId: string): Promise<{
  post: Post | null;
  replies: Reply[];
  error: CommunityError | null;
}> {
  const store = currentState();
  const post = store?.posts.find(({ id }) => id === postId);
  if (!store || !post) {
    return Promise.resolve({
      post: null,
      replies: [],
      error: store ? 'not_found' : 'network',
    });
  }
  const replies = store.replies.filter((reply) => reply.postId === postId).map(copyReply);
  return Promise.resolve({ post: copyPost(post), replies, error: null });
}

export function setLiked(
  postId: string,
  liked: boolean,
): Promise<{ post: Post | null; error: CommunityError | null }> {
  const store = currentState();
  const post = store?.posts.find(({ id }) => id === postId);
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

export function createPost(input: {
  text: string;
  media: PostMedia | null;
}): Promise<{ post: Post | null; error: CommunityError | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ post: null, error: 'network' });
  if (validatePost(input)) return Promise.resolve({ post: null, error: 'invalid' });
  const post: Post = {
    id: `local-${++store.created}`,
    authorUsername: OWN_USERNAME,
    authorLabels: [],
    text: input.text.trim(),
    media: input.media && { ...input.media },
    createdAt: new Date().toISOString(),
    likeCount: 0,
    likedByMe: false,
    replyCount: 0,
  };
  store.posts.unshift(post);
  return Promise.resolve({ post: copyPost(post), error: null });
}

export function createReply(
  postId: string,
  text: string,
): Promise<{ reply: Reply | null; error: CommunityError | null }> {
  const store = currentState();
  const post = store?.posts.find(({ id }) => id === postId);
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
    authorUsername: OWN_USERNAME,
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
  for (const story of store.stories.filter(isActive)) {
    byAuthor.set(story.authorUsername, [
      ...(byAuthor.get(story.authorUsername) ?? []),
      copyStory(story),
    ]);
  }
  const rank = (group: StoryGroup) =>
    group.authorUsername === OWN_USERNAME ? 0 : group.hasUnseen ? 1 : 2;
  const latest = (group: StoryGroup) =>
    Math.max(...group.stories.map((story) => Date.parse(story.createdAt)));
  return Array.from(byAuthor, ([authorUsername, stories]) => ({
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
  const story = store.stories.find((item) => item.id === storyId && isActive(item));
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
  const story = store.stories.find((item) => item.id === storyId && isActive(item));
  if (!story) return Promise.resolve({ error: 'not_found' });
  const invalid = story.authorUsername === OWN_USERNAME || validateReply(text) !== null;
  return Promise.resolve({ error: invalid ? 'invalid' : null });
}

export function createStory(input: {
  text: string;
  media: PostMedia | null;
}): Promise<{ story: Story | null; error: CommunityError | null }> {
  const store = currentState();
  if (!store) return Promise.resolve({ story: null, error: 'network' });
  if (validatePost(input)) return Promise.resolve({ story: null, error: 'invalid' });
  const story: Story = {
    id: `local-${++store.created}`,
    authorUsername: OWN_USERNAME,
    authorLabels: [],
    text: input.text.trim(),
    media: input.media && { ...input.media },
    createdAt: new Date().toISOString(),
    seenByMe: true,
  };
  store.stories.push(story);
  return Promise.resolve({ story: copyStory(story), error: null });
}
