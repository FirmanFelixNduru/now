// Detail utas. Contract: docs/contracts/F3-1.md, section 4.4.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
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
import { createReply, fetchPost, type Reply } from '../../../src/features/community/data';
import { PostCard } from '../../../src/features/community/PostCard';
import { TEXT_MAX, validateReply } from '../../../src/features/community/validation';
import { formatAge } from '../../../src/features/notifications/format';
import { currentUserId } from '../../../src/features/auth/session';
import { openSafetyMenu, OptionsButton, useBlock } from '../../../src/features/safety/menu';
import { colors, pressedOpacity, radius, space, typography } from '../../../src/theme';

// A direct deep link has no history to go back to.
const back = () => (router.canGoBack() ? router.back() : router.replace('/community'));

export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kembali"
          onPress={back}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <Ionicons
            name="chevron-back"
            size={24}
            color={colors.text}
            accessible={false}
            importantForAccessibility="no"
          />
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>
          Utas
        </Text>
      </View>
      {/* The key resets the thread and the draft when the route changes to another post. */}
      <Thread key={id} postId={id} />
    </SafeAreaView>
  );
}

function Thread({ postId }: { postId: string }) {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Awaited<ReturnType<typeof fetchPost>> | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  // The ref blocks a second press that arrives before the sending state has rendered.
  const pending = useRef(false);
  const postAuthorId = result?.post?.authorId;
  // Blocking the thread author leaves the screen; blocking a replier reloads the thread.
  const removeAuthor = (authorId: string) => {
    if (authorId === postAuthorId) {
      back();
      return;
    }
    setResult(
      (current) =>
        current && {
          ...current,
          replies: current.replies.filter((reply) => reply.authorId !== authorId),
        },
    );
    setAttempt((n) => n + 1);
  };
  const block = useBlock(removeAuthor);

  useEffect(() => {
    let cancelled = false;
    const apply = (next: Awaited<ReturnType<typeof fetchPost>>) => {
      if (!cancelled) setResult(next);
    };
    void fetchPost(postId).then(apply, () => apply({ post: null, replies: [], error: 'network' }));
    return () => {
      cancelled = true;
    };
  }, [postId, attempt]);

  if (!result) {
    return (
      <ActivityIndicator
        accessible
        accessibilityLabel="Memuat utas"
        color={colors.text}
        style={styles.state}
      />
    );
  }

  const { post, replies, error } = result;

  if (error === 'not_found') {
    return <Text style={[styles.state, styles.muted]}>Utas tidak ditemukan.</Text>;
  }

  if (error || !post) {
    return (
      <View style={styles.state}>
        <View style={styles.errorRow}>
          <Ionicons
            name="alert-circle"
            size={typography.body.fontSize}
            color={colors.text}
            accessible={false}
            importantForAccessibility="no"
          />
          <Text accessibilityLiveRegion="polite" style={styles.errorText}>
            Utas belum bisa dimuat.
          </Text>
        </View>
        <Button
          label="Coba lagi"
          variant="secondary"
          onPress={() => {
            setResult(null);
            setAttempt((n) => n + 1);
          }}
        />
      </View>
    );
  }

  const problem = validateReply(draft);

  const send = async () => {
    if (pending.current) return;
    pending.current = true;
    setSending(true);
    const sent = await createReply(postId, draft).catch(() => null);
    pending.current = false;
    setSending(false);
    const reply = sent?.reply;
    if (!reply) {
      Alert.alert('Balasan', 'Belum bisa dikirim. Coba lagi.');
      return;
    }
    setDraft('');
    setResult((current) =>
      current?.post
        ? {
            ...current,
            post: { ...current.post, replyCount: current.post.replyCount + 1 },
            replies: [...current.replies, reply],
          }
        : current,
    );
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.flex}>
      <FlatList
        data={replies}
        keyExtractor={(reply) => reply.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.list}
        ListHeaderComponent={
          <View style={styles.post}>
            <PostCard
              post={post}
              onAuthorPress={() => router.push(`/user/${post.authorUsername}`)}
              onBlocked={removeAuthor}
              onLikeChange={(next) => setResult((current) => current && { ...current, post: next })}
              onFollowChange={(_authorId, following) =>
                setResult(
                  (current) =>
                    current?.post
                      ? { ...current, post: { ...current.post, followingAuthor: following } }
                      : current,
                )
              }
            />
          </View>
        }
        ListEmptyComponent={<Text style={[styles.state, styles.muted]}>Belum ada balasan.</Text>}
        renderItem={({ item }) => <ReplyRow reply={item} block={block} />}
      />
      {problem === 'too_long' && (
        <View style={styles.warning}>
          <Ionicons name="alert-circle" size={16} color={colors.text} accessible={false} />
          <Text accessibilityLiveRegion="polite" style={styles.tooLong}>
            Balasan maksimal {TEXT_MAX} karakter.
          </Text>
        </View>
      )}
      <View style={styles.composer}>
        <TextInput
          accessibilityLabel="Tulis balasan"
          placeholder={`Balas ${post.authorUsername}`}
          placeholderTextColor={colors.textMuted}
          selectionColor={colors.text}
          multiline
          editable={!sending}
          value={draft}
          onChangeText={setDraft}
          style={styles.input}
        />
        <View style={styles.send}>
          <Button
            label="Kirim"
            size="sm"
            disabled={problem !== null}
            loading={sending}
            onPress={() => void send()}
          />
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

function ReplyRow({
  reply,
  block,
}: {
  reply: Reply;
  block: (author: string, authorId: string) => void;
}) {
  const age = formatAge(reply.createdAt, new Date());
  return (
    <View style={styles.reply}>
      <Avatar name={reply.authorUsername} size={32} />
      <View style={styles.replyBody}>
        <View style={styles.meta}>
          <Text style={styles.username}>{reply.authorUsername}</Text>
          <AccountLabels labels={reply.authorLabels} />
          <Text accessibilityLabel={age.spoken} style={styles.age}>
            {age.short}
          </Text>
        </View>
        <Text style={styles.text}>{reply.text}</Text>
      </View>
      {reply.authorId !== currentUserId() && (
        <OptionsButton
          label={`Opsi balasan ${reply.authorUsername}`}
          onPress={() =>
            openSafetyMenu(
              {
                kind: 'reply',
                id: reply.id,
                author: reply.authorUsername,
                authorId: reply.authorId,
              },
              block,
            )
          }
        />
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
    paddingLeft: space.sm,
    paddingRight: space.xl,
  },
  back: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: pressedOpacity },
  title: {
    ...typography.title,
    fontWeight: '800',
    color: colors.text,
    flexShrink: 1,
  },
  list: { paddingBottom: space.xl },
  post: { paddingHorizontal: space.xl, paddingVertical: space.md },
  reply: {
    flexDirection: 'row',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.xl,
  },
  replyBody: { flex: 1, gap: space.xs },
  meta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
  },
  username: { ...typography.label, fontWeight: '700', color: colors.text },
  age: { ...typography.caption, color: colors.textMuted },
  text: { ...typography.body, color: colors.text },
  warning: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingLeft: space.xl },
  tooLong: {
    ...typography.caption,
    color: colors.text,
    flexShrink: 1,
    paddingRight: space.xl,
  },
  composer: {
    flexDirection: 'row',
    // A very long draft shrinks to the screen and scrolls inside the input.
    flexShrink: 1,
    gap: space.sm,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  input: {
    ...typography.body,
    color: colors.text,
    flex: 1,
    minHeight: 44,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
  },
  send: { alignSelf: 'flex-end', flexShrink: 0 },
  state: { padding: space.xl, gap: space.md },
  muted: { ...typography.body, color: colors.textMuted },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  errorText: { ...typography.body, color: colors.text, flex: 1 },
});
