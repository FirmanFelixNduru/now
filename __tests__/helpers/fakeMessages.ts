// Test double for the direct message data layer (contract F3-5, sections 5.1 and 7).
// Peer ids are 'user-<username>' (as in fakeSearch), so the UUID check of the real layer is not copied.
import { currentUserId } from '../../src/features/auth/session';
import type { PostMedia } from '../../src/features/community/data';
import { validatePost } from '../../src/features/community/validation';
import type { Message, MessageError, Thread } from '../../src/features/messages/data';
import { blockedIds } from './fakeSafety';

export type { Message, MessageError, Thread };

// The pure parts of the real layer are reused, so the fake cannot drift from them.
const real = jest.requireActual<typeof import('../../src/features/messages/data')>(
  '../../src/features/messages/data',
);
export const { newClientKey, MESSAGE_PAGE, THREAD_LIMIT, POLL_MS } = real;

type Labels = Thread['peerLabels'];
const PEOPLE: Record<string, [displayName: string, labels: Labels]> = {
  'raka.run': ['Raka Pratama', ['coach']],
  'sari.yoga': ['Sari Wulandari', ['coach', 'partner']],
  'maya.swim': ['Maya', ['partner']],
  'bima.lift': ['Bima Nugroho', []],
};

type State = {
  userId: string;
  chats: Map<string, Message[]>;
  read: Map<string, string>;
  // Peers that blocked the signed-in account: their thread is hidden.
  blockedMe: Set<string>;
};
let state: State | null = null;
let nextError: MessageError | null = null;
let nextDelay = 0;
let ids = 0;

const nextId = () => `00000000-0000-4000-9000-${String(++ids).padStart(12, '0')}`;
const idOf = (username: string) => `user-${username}`;
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function seed(userId: string): State {
  const message = (
    peer: string,
    mine: boolean,
    text: string,
    minutes: number,
    media: PostMedia | null = null,
  ): Message => ({
    id: nextId(),
    clientKey: newClientKey(),
    senderId: mine ? userId : idOf(peer),
    mine,
    text,
    media,
    createdAt: minutesAgo(minutes),
  });
  const day = 24 * 60;
  return {
    userId,
    blockedMe: new Set(),
    chats: new Map([
      [
        idOf('raka.run'),
        [
          message('raka.run', false, 'Besok long run jam 6?', 30),
          message('raka.run', true, 'Siap, ketemu di GBK.', 25),
          message('raka.run', false, 'Oke, bawa air ya.', 5),
        ],
      ],
      [
        idOf('sari.yoga'),
        [
          message('sari.yoga', false, 'Pose hari ini', day, {
            kind: 'photo',
            uri: null,
            width: 1080,
            height: 1350,
          }),
        ],
      ],
      [idOf('maya.swim'), [message('maya.swim', true, 'Kolam buka jam berapa?', day + 5)]],
    ]),
    // Only raka.run has one unread message.
    read: new Map([
      [idOf('raka.run'), minutesAgo(20)],
      [idOf('sari.yoga'), minutesAgo(day - 1)],
      [idOf('maya.swim'), minutesAgo(day - 1)],
    ]),
  };
}

// null without a session. Another account never sees the previous account's messages.
function currentState(): State | null {
  const userId = currentUserId();
  if (userId === null) return null;
  if (state?.userId !== userId) state = seed(userId);
  return state;
}

// Test controls, not part of the contract. Each one applies to the next call only.
export function failNext(error: MessageError): void {
  nextError = error;
}
export function delay(ms: number): void {
  nextDelay = ms;
}
export function resetMessages(): void {
  state = null;
  nextError = null;
  nextDelay = 0;
}
// A message from the other account arrives.
export function receive(
  username: string,
  text: string,
  over: Partial<Message> = {},
): Message | null {
  const store = currentState();
  if (!store) return null;
  const peerId = idOf(username);
  const message: Message = {
    id: nextId(),
    clientKey: newClientKey(),
    senderId: peerId,
    mine: false,
    text,
    media: null,
    createdAt: new Date().toISOString(),
    ...over,
  };
  store.chats.set(peerId, [...(store.chats.get(peerId) ?? []), message]);
  return message;
}
export function hide(username: string): void {
  currentState()?.blockedMe.add(idOf(username));
}
export function emptyChats(): void {
  currentState()?.chats.clear();
}

// The answer is computed at call time, so a delayed one is a stale one.
function respond<T>(answer: (error: MessageError | null) => T): Promise<T> {
  const error = nextError;
  const wait = nextDelay;
  nextError = null;
  nextDelay = 0;
  const result = answer(error);
  return wait
    ? new Promise((resolve) => setTimeout(() => resolve(result), wait))
    : Promise.resolve(result);
}

const unreadOf = (store: State, peerId: string) => {
  const readUntil = store.read.get(peerId) ?? '';
  return (store.chats.get(peerId) ?? []).filter((item) => !item.mine && item.createdAt > readUntil)
    .length;
};

export function fetchThreads(): Promise<{ threads: Thread[]; error: 'network' | null }> {
  return respond((error) => {
    const store = currentState();
    if (!store || error) return { threads: [], error: 'network' as const };
    const threads = [...store.chats]
      .filter(([peerId]) => !store.blockedMe.has(peerId))
      .flatMap(([peerId, list]): Thread[] => {
        const last = list.at(-1);
        if (!last) return [];
        const username = peerId.replace(/^user-/, '');
        const [displayName, labels] = PEOPLE[username] ?? [username, []];
        return [
          {
            peerId,
            peerUsername: username,
            peerDisplayName: displayName,
            peerLabels: [...labels],
            lastText: last.text,
            lastMediaKind: last.media?.kind ?? null,
            lastMine: last.mine,
            lastAt: last.createdAt,
            unreadCount: unreadOf(store, peerId),
          },
        ];
      })
      .sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1))
      .slice(0, THREAD_LIMIT);
    return { threads, error: null };
  });
}

export function fetchUnreadCount(): Promise<{ count: number; error: 'network' | null }> {
  return respond((error) => {
    const store = currentState();
    if (!store || error) return { count: 0, error: 'network' as const };
    const count = [...store.chats.keys()].reduce((sum, peer) => sum + unreadOf(store, peer), 0);
    return { count, error: null };
  });
}

export function fetchMessages(
  peerId: string,
  page: { before?: string; after?: string } = {},
): Promise<{ messages: Message[]; error: 'network' | null }> {
  return respond((error) => {
    const store = currentState();
    if (!store || error) return { messages: [], error: 'network' as const };
    const { before, after } = page;
    const matching = (store.chats.get(peerId) ?? []).filter(
      (item) =>
        (before === undefined || item.createdAt <= before) &&
        (after === undefined || item.createdAt >= after),
    );
    const messages =
      after === undefined ? matching.slice(-MESSAGE_PAGE) : matching.slice(0, MESSAGE_PAGE);
    return { messages: messages.map((item) => ({ ...item })), error: null };
  });
}

export function sendMessage(draft: {
  peerId: string;
  clientKey: string;
  text: string;
  media: PostMedia | null;
}): Promise<{ message: Message | null; error: MessageError | null }> {
  return respond((failure): { message: Message | null; error: MessageError | null } => {
    const store = currentState();
    if (!store) return { message: null, error: 'network' };
    if (validatePost(draft)) return { message: null, error: 'invalid' };
    if (failure) return { message: null, error: failure };
    const { peerId, clientKey, text, media } = draft;
    const list = store.chats.get(peerId) ?? [];
    const existing = list.find((item) => item.mine && item.clientKey === clientKey);
    if (existing) return { message: { ...existing }, error: null };
    const message: Message = {
      id: nextId(),
      clientKey,
      senderId: store.userId,
      mine: true,
      text: text.trim(),
      media,
      createdAt: new Date().toISOString(),
    };
    store.chats.set(peerId, [...list, message]);
    return { message: { ...message }, error: null };
  });
}

// Accounts blocked through fakeSafety.blockUser that have sent something (received_reportable).
export function fetchReceivedReportable(): Promise<{
  messages: { peerId: string; messageId: string }[];
  error: 'network' | null;
}> {
  return respond((error) => {
    const store = currentState();
    if (!store || error) return { messages: [], error: 'network' as const };
    const messages = [...blockedIds()].flatMap((peerId) => {
      const last = (store.chats.get(peerId) ?? []).findLast((item) => !item.mine);
      return last ? [{ peerId, messageId: last.id }] : [];
    });
    return { messages, error: null };
  });
}

export function fetchHiddenReportable(): Promise<{
  messageIds: string[];
  error: 'network' | null;
}> {
  return respond((error) => {
    const store = currentState();
    if (!store || error) return { messageIds: [], error: 'network' as const };
    const messageIds = [...store.blockedMe].flatMap((peerId) => {
      const last = (store.chats.get(peerId) ?? []).findLast((item) => !item.mine);
      return last ? [last.id] : [];
    });
    return { messageIds, error: null };
  });
}

export function markRead(peerId: string, until: string): Promise<{ error: 'network' | null }> {
  return respond((error) => {
    const store = currentState();
    if (!store || error) return { error: 'network' as const };
    // Never moves backward.
    if (until > (store.read.get(peerId) ?? '')) store.read.set(peerId, until);
    return { error: null };
  });
}
