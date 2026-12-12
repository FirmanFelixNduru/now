// Percakapan. Contract: docs/contracts/F3-5.md, section 6.4.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import {
  Alert,
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountLabels } from '../../../src/components/ui/AccountLabels';
import { Avatar } from '../../../src/components/ui/Avatar';
import { Button } from '../../../src/components/ui/Button';
import { currentUserId } from '../../../src/features/auth/session';
import type { PostMedia } from '../../../src/features/community/data';
import { pickMedia } from '../../../src/features/community/pickMedia';
import { MediaView } from '../../../src/features/community/PostCard';
import { TEXT_MAX, textLength, validatePost } from '../../../src/features/community/validation';
import {
  fetchMessages,
  markRead,
  MESSAGE_PAGE,
  newClientKey,
  POLL_MS,
  sendMessage,
  type Message,
  type MessageError,
} from '../../../src/features/messages/data';
import { MessageBubble } from '../../../src/features/messages/MessageBubble';
import { OptionsButton, useBlock } from '../../../src/features/safety/menu';
import { fetchProfile, type UserProfile } from '../../../src/features/search/data';
import {
  decorative,
  Failed,
  labelNames,
  Loading,
  UnblockButton,
} from '../../../src/features/search/parts';
import { colors, pressedOpacity, radius, space, typography } from '../../../src/theme';

// A direct deep link has no history to go back to.
const back = () => (router.canGoBack() ? router.back() : router.replace('/messages'));

export default function ConversationScreen() {
  const { username } = useLocalSearchParams<{ username: string }>();
  // The key resets the state when the route changes to another account.
  return <Conversation key={username} username={username} />;
}

function Conversation({ username }: { username: string }) {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Awaited<ReturnType<typeof fetchProfile>> | null>(null);
  const block = useBlock(() => router.dismissTo('/messages'));
  // Id of the newest message from the other account, for "Laporkan dan blokir".
  const lastIncomingRef = useRef<string | undefined>(undefined);
  const confirmBlock = (author: string, authorId: string) => {
    const id = lastIncomingRef.current;
    block(
      author,
      authorId,
      id ? () => router.push(`/report?kind=message&id=${id}&then=block`) : undefined,
    );
  };
  // Fetches again without showing the loading state.
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);
  const reload = () => {
    setResult(null);
    refresh();
  };

  // Again on every focus: the account may have been blocked or unblocked on its profile.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const apply = (next: Awaited<ReturnType<typeof fetchProfile>>) => {
        if (cancelled) return;
        // A failed refresh keeps the conversation that is already on screen.
        setResult((current) => (next.error === 'network' && current?.profile ? current : next));
      };
      void fetchProfile(username).then(apply, () => apply({ profile: null, error: 'network' }));
      return () => {
        cancelled = true;
      };
      // `attempt` is only a refresh trigger.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [username, attempt]),
  );

  const profile = result?.profile;
  if (profile && profile.id === currentUserId()) return <Redirect href="/messages" />;

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kembali"
          onPress={back}
          style={({ pressed }) => [styles.icon, pressed && styles.pressed]}
        >
          <Ionicons name="chevron-back" size={24} color={colors.text} {...decorative} />
        </Pressable>
        {profile && <PeerHeader profile={profile} />}
        {profile && !profile.blockedByMe && (
          <OptionsButton
            label={`Opsi percakapan ${profile.username}`}
            onPress={() =>
              Alert.alert(profile.username, undefined, [
                {
                  text: `Blokir ${profile.username}`,
                  onPress: () => confirmBlock(profile.username, profile.id),
                },
                { text: 'Batal', style: 'cancel' },
              ])
            }
          />
        )}
      </View>
      {!result ? (
        <Loading label="Memuat percakapan" />
      ) : result.error === 'network' ? (
        <Failed message="Percakapan belum bisa dimuat." onRetry={reload} />
      ) : !profile ? (
        <View style={styles.state}>
          <Text accessibilityLiveRegion="polite" style={styles.muted}>
            Percakapan tidak tersedia.
          </Text>
          <Button label="Kembali" variant="secondary" onPress={back} />
        </View>
      ) : profile.blockedByMe ? (
        <View style={styles.state}>
          <View style={styles.line}>
            <Ionicons
              name="ban"
              size={typography.body.fontSize}
              color={colors.text}
              {...decorative}
            />
            <Text accessibilityLiveRegion="polite" style={styles.body}>
              Kamu memblokir akun ini.
            </Text>
          </View>
          <UnblockButton profile={profile} onUnblocked={reload} />
        </View>
      ) : (
        <Chat
          peerId={profile.id}
          username={profile.username}
          onHidden={refresh}
          lastIncomingRef={lastIncomingRef}
        />
      )}
    </SafeAreaView>
  );
}

function PeerHeader({ profile }: { profile: UserProfile }) {
  const names = labelNames(profile.labels);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        `Profil ${profile.username}`,
        names.length > 0 && `Label akun: ${names.join(' dan ')}`,
      ]
        .filter(Boolean)
        .join(', ')}
      onPress={() => router.push(`/user/${profile.username}`)}
      style={({ pressed }) => [styles.peer, pressed && styles.pressed]}
    >
      <Avatar name={profile.displayName} size={32} />
      <View style={styles.peerName}>
        <Text numberOfLines={1} style={styles.username}>
          {profile.username}
        </Text>
        <AccountLabels labels={profile.labels} />
      </View>
    </Pressable>
  );
}

type Draft = {
  clientKey: string;
  text: string;
  media: PostMedia | null;
  failure: MessageError | null; // null while sending
};

// Oldest first, one entry per id. Server timestamps compare as strings, which keeps microseconds.
function merge(current: Message[], incoming: Message[]): Message[] {
  const known = new Set(current.map((item) => item.id));
  const added = incoming.filter((item) => !known.has(item.id));
  if (added.length === 0) return current;
  return [...current, ...added].sort((a, b) =>
    a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
  );
}

function Chat({
  peerId,
  username,
  onHidden,
  lastIncomingRef,
}: {
  peerId: string;
  username: string;
  onHidden: () => void;
  lastIncomingRef: RefObject<string | undefined>;
}) {
  // null until the first page arrives.
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [text, setText] = useState('');
  const [media, setMedia] = useState<PostMedia | null>(null);
  const [sending, setSending] = useState(false);
  // Refs block a second press or poll that starts before the state has rendered.
  const pending = useRef(false);
  const polling = useRef(false);
  const olderPending = useRef(false);
  // Newest createdAt a fetch returned. A sent message must not move it, or an incoming one
  // written just before it would be skipped.
  const cursor = useRef<string | undefined>(undefined);
  const loaded = useRef(false);
  const readUntil = useRef('');

  const poll = useCallback(async () => {
    if (polling.current) return;
    polling.current = true;
    const after = cursor.current;
    const next = await fetchMessages(peerId, after === undefined ? {} : { after }).catch(
      () => null,
    );
    polling.current = false;
    if (!next || next.error) {
      // A failed poll keeps the list; the next one tries again.
      if (!loaded.current) setFailed(true);
      return;
    }
    // The bound is inclusive, so nothing back means the messages are now hidden (a block).
    if (after !== undefined && next.messages.length === 0) {
      cursor.current = undefined;
      setHasOlder(false);
      setMessages([]);
      onHidden();
      return;
    }
    if (!loaded.current) setHasOlder(next.messages.length === MESSAGE_PAGE);
    loaded.current = true;
    cursor.current = next.messages.at(-1)?.createdAt ?? after;
    setFailed(false);
    setMessages((current) => merge(current ?? [], next.messages));
  }, [peerId, onHidden]);

  useFocusEffect(
    useCallback(() => {
      const tick = () => {
        if (AppState.currentState !== 'background' && AppState.currentState !== 'inactive') {
          void poll();
        }
      };
      void poll();
      const timer = setInterval(tick, POLL_MS);
      return () => clearInterval(timer);
    }, [poll]),
  );

  // Marks what is on screen as read, up to the newest incoming message.
  useEffect(() => {
    const incoming = messages?.findLast((item) => !item.mine);
    lastIncomingRef.current = incoming?.id;
    const until = incoming?.createdAt;
    if (!until || until === readUntil.current) return;
    readUntil.current = until;
    const retryLater = () => {
      readUntil.current = '';
    };
    void markRead(peerId, until).then(({ error }) => {
      if (error) retryLater();
    }, retryLater);
  }, [messages, peerId, lastIncomingRef]);

  const loadOlder = async () => {
    const before = messages?.[0]?.createdAt;
    if (olderPending.current || !before) return;
    olderPending.current = true;
    setLoadingOlder(true);
    const next = await fetchMessages(peerId, { before }).catch(() => null);
    olderPending.current = false;
    setLoadingOlder(false);
    if (!next || next.error) {
      Alert.alert('Pesan', 'Pesan lama belum bisa dimuat. Coba lagi.');
      return;
    }
    setHasOlder(next.messages.length === MESSAGE_PAGE);
    setMessages((current) => merge(current ?? [], next.messages));
  };

  const deliver = async (draft: Draft) => {
    if (pending.current) return;
    pending.current = true;
    setSending(true);
    const { clientKey } = draft;
    const update = (failure: MessageError | null) =>
      setDrafts((current) =>
        current.map((item) => (item.clientKey === clientKey ? { ...item, failure } : item)),
      );
    update(null);
    const sent = await sendMessage({
      peerId,
      clientKey,
      text: draft.text,
      media: draft.media,
    }).catch(() => null);
    pending.current = false;
    setSending(false);
    const message = sent?.message;
    if (message) {
      setDrafts((current) => current.filter((item) => item.clientKey !== clientKey));
      setMessages((current) => merge(current ?? [], [message]));
      return;
    }
    const failure = sent?.error ?? 'network';
    update(failure);
    if (failure === 'limited') {
      Alert.alert('Pesan', 'Kamu mengirim terlalu banyak pesan. Coba lagi nanti.');
    }
  };

  const problem = validatePost({ text, media });

  const send = () => {
    if (pending.current || problem) return;
    const draft: Draft = { clientKey: newClientKey(), text: text.trim(), media, failure: null };
    setDrafts((current) => [...current, draft]);
    setText('');
    setMedia(null);
    void deliver(draft);
  };

  const pick = async (kind: 'photo' | 'video') => {
    const picked = await pickMedia(kind);
    if (picked.error === 'unsupported') {
      Alert.alert('Media', 'Video harus MP4 atau MOV dan maksimal 50 MB.');
    } else if (picked.error) Alert.alert('Media', 'Galeri belum bisa dibuka. Coba lagi.');
    // A cancelled picker keeps the media that is already attached.
    else if (picked.media) setMedia(picked.media);
  };

  const attach = () =>
    Alert.alert('Lampirkan', undefined, [
      { text: 'Foto', onPress: () => void pick('photo') },
      { text: 'Video', onPress: () => void pick('video') },
      { text: 'Batal', style: 'cancel' },
    ]);

  // A send whose answer was lost can come back through polling; drop its draft then.
  const delivered = new Set(messages?.filter((item) => item.mine).map((item) => item.clientKey));
  const waiting = drafts.filter((item) => !delivered.has(item.clientKey));
  // Newest first, for the inverted list.
  const rows = [
    ...waiting.map((draft) => ({ key: draft.clientKey, draft, message: null })).reverse(),
    ...(messages ?? [])
      .map((message) => ({ key: message.id, draft: null, message }))
      .reverse(),
  ];

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.flex}>
      {messages === null && failed ? (
        <View style={styles.flex}>
          <Failed
            message="Percakapan belum bisa dimuat."
            onRetry={() => {
              setFailed(false);
              void poll();
            }}
          />
        </View>
      ) : messages === null ? (
        <View style={styles.flex}>
          <Loading label="Memuat percakapan" />
        </View>
      ) : rows.length === 0 ? (
        <View style={[styles.flex, styles.state]}>
          <Text style={styles.muted}>{`Belum ada pesan. Sapa @${username}.`}</Text>
        </View>
      ) : (
        <FlatList
          inverted
          data={rows}
          keyExtractor={(row) => row.key}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.list}
          // The footer of an inverted list is at the top.
          ListFooterComponent={
            hasOlder ? (
              <Button
                label="Muat pesan sebelumnya"
                variant="outline"
                size="sm"
                loading={loadingOlder}
                onPress={() => void loadOlder()}
              />
            ) : undefined
          }
          renderItem={({ item: { draft, message } }) =>
            draft ? (
              <Outgoing
                draft={draft}
                peer={username}
                onRetry={() => void deliver(draft)}
              />
            ) : (
              <MessageBubble message={message} peer={username} />
            )
          }
        />
      )}

      {textLength(text) > TEXT_MAX && (
        <View style={[styles.line, styles.warning]}>
          <Ionicons name="alert-circle" size={16} color={colors.text} {...decorative} />
          <Text accessibilityLiveRegion="polite" style={styles.caption}>
            Maksimal {TEXT_MAX} karakter.
          </Text>
        </View>
      )}
      {media && (
        <View style={styles.preview}>
          <View style={styles.previewMedia}>
            <MediaView media={media} author="kamu" />
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Hapus lampiran"
            onPress={() => setMedia(null)}
            style={({ pressed }) => [styles.icon, pressed && styles.pressed]}
          >
            <Ionicons name="close" size={24} color={colors.text} {...decorative} />
          </Pressable>
        </View>
      )}
      <View style={styles.composer}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Lampirkan foto atau video"
          onPress={attach}
          style={({ pressed }) => [styles.icon, styles.bottom, pressed && styles.pressed]}
        >
          <Ionicons name="image-outline" size={24} color={colors.text} {...decorative} />
        </Pressable>
        {/* No maxLength: a long paste must not be cut off silently. */}
        <TextInput
          accessibilityLabel="Tulis pesan"
          placeholder="Tulis pesan"
          placeholderTextColor={colors.textMuted}
          selectionColor={colors.text}
          multiline
          value={text}
          onChangeText={setText}
          style={styles.input}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kirim"
          accessibilityState={{ disabled: problem !== null || sending }}
          disabled={problem !== null || sending}
          onPress={send}
          style={({ pressed }) => [
            styles.icon,
            styles.bottom,
            styles.send,
            (problem !== null || sending) && styles.sendOff,
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            name="send"
            size={20}
            color={problem !== null || sending ? colors.textMuted : colors.onPrimary}
            {...decorative}
          />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

function Outgoing({
  draft: { clientKey, text, media, failure },
  peer,
  onRetry,
}: {
  draft: Draft;
  peer: string;
  onRetry: () => void;
}) {
  return (
    <View style={styles.outgoing}>
      <MessageBubble
        message={{ id: clientKey, mine: true, text, media, createdAt: '' }}
        peer={peer}
      />
      {failure === null ? (
        <Text accessibilityLiveRegion="polite" style={[styles.muted, styles.status]}>
          Mengirim…
        </Text>
      ) : (
        <View style={styles.failure}>
          <View style={styles.line}>
            <Ionicons name="alert-circle" size={16} color={colors.text} {...decorative} />
            <Text accessibilityLiveRegion="polite" style={styles.caption}>
              {failure === 'not_found'
                ? 'Pesan tidak bisa dikirim ke akun ini.'
                : 'Gagal terkirim.'}
            </Text>
          </View>
          {failure !== 'not_found' && (
            <Button
              label="Kirim ulang"
              accessibilityLabel="Kirim ulang pesan"
              variant="outline"
              size="sm"
              onPress={onRetry}
            />
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.sm,
  },
  icon: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: pressedOpacity },
  peer: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 44 },
  peerName: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  username: { ...typography.heading, color: colors.text, flexShrink: 1 },
  state: { padding: space.xl, gap: space.md },
  line: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  body: { ...typography.body, color: colors.text, flexShrink: 1 },
  muted: { ...typography.body, color: colors.textMuted },
  caption: { ...typography.caption, color: colors.text, flexShrink: 1 },
  list: { paddingHorizontal: space.xl, paddingVertical: space.md, gap: space.md },
  outgoing: { gap: space.xs },
  status: { ...typography.caption, alignSelf: 'flex-end' },
  failure: { alignItems: 'flex-end', gap: space.xs },
  warning: { paddingHorizontal: space.xl },
  preview: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
  },
  // Small, so the composer stays on screen with a tall photo and the keyboard open.
  previewMedia: { width: '30%' },
  composer: {
    flexDirection: 'row',
    // A very long draft shrinks to the screen and scrolls inside the input.
    flexShrink: 1,
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  bottom: { alignSelf: 'flex-end' },
  input: {
    ...typography.body,
    color: colors.text,
    flex: 1,
    minHeight: 44,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.lg,
    backgroundColor: colors.surface,
  },
  send: { borderRadius: radius.full, backgroundColor: colors.primary },
  sendOff: { backgroundColor: colors.border },
});
