// Story viewer. Contract: docs/contracts/F3-2.md, sections 4.3 and 4.6.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountLabels } from '../../../src/components/ui/AccountLabels';
import { Avatar } from '../../../src/components/ui/Avatar';
import { Button } from '../../../src/components/ui/Button';
import {
  fetchStories,
  isTrustedMediaUri,
  markStorySeen,
  sendStoryReply,
  type StoryGroup,
} from '../../../src/features/community/data';
import { currentUserId } from '../../../src/features/auth/session';
import { MediaView, mediaRatio } from '../../../src/features/community/PostCard';
import { StoryVideo } from '../../../src/features/community/StoryVideo';
import { TEXT_MAX, validateReply } from '../../../src/features/community/validation';
import { formatAge } from '../../../src/features/notifications/format';
import { openSafetyMenu, OptionsButton, useBlock } from '../../../src/features/safety/menu';
import { colors, pressedOpacity, radius, space, typography } from '../../../src/theme';

// A direct deep link has no history to go back to.
const close = () => (router.canGoBack() ? router.back() : router.replace('/community'));

export default function StoryScreen() {
  const { username } = useLocalSearchParams<{ username: string }>();

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <StatusBar style="light" />
      {/* The key resets the position when the route changes to another author. */}
      <Loader key={username} username={username} />
    </SafeAreaView>
  );
}

// The group is loaded once, so a story that expires while open stays until the viewer closes.
function Loader({ username }: { username: string }) {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Awaited<ReturnType<typeof fetchStories>> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const apply = (next: Awaited<ReturnType<typeof fetchStories>>) => {
      if (!cancelled) setResult(next);
    };
    void fetchStories(username).then(apply, () => apply({ group: null, error: 'network' }));
    return () => {
      cancelled = true;
    };
  }, [username, attempt]);

  if (!result) {
    return (
      <ActivityIndicator
        accessible
        accessibilityLabel="Memuat story"
        color={colors.onPrimary}
        style={styles.state}
      />
    );
  }

  if (result.group) return <Viewer group={result.group} />;

  const missing = result.error === 'not_found';
  return (
    <View style={styles.state}>
      <Text accessibilityLiveRegion="polite" style={styles.stateText}>
        {missing ? 'Story tidak tersedia.' : 'Story belum bisa dimuat.'}
      </Text>
      {!missing && (
        <Button
          label="Coba lagi"
          variant="secondary"
          onPress={() => {
            setResult(null);
            setAttempt((n) => n + 1);
          }}
        />
      )}
      <Button label="Tutup" variant="secondary" onPress={close} />
    </View>
  );
}

// No timer and no auto-advance: only a tap moves between stories.
function Viewer({ group }: { group: StoryGroup }) {
  const { authorUsername: author, authorLabels, stories } = group;
  const [index, setIndex] = useState(() =>
    Math.max(
      stories.findIndex((story) => !story.seenByMe),
      0,
    ),
  );
  const story = stories[index];
  const storyId = story?.id;
  // Drafts are kept per story while the viewer is open.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sentId, setSentId] = useState<string | null>(null);
  // The ref blocks a second send that arrives before the sending state has rendered.
  const pending = useRef(false);
  const block = useBlock(close);
  // The space left for photo or video, measured so that media never overflows it.
  const [stage, setStage] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    // A failure only affects the tile edge, so it stays silent.
    if (storyId) void markStorySeen(storyId).catch(() => {});
  }, [storyId]);

  // TalkBack stays on the tap zone, so say which story is now showing.
  const position = `Story ${index + 1} dari ${stories.length}`;
  const spokenText = story?.text ?? '';
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(`${position}. ${spokenText}`.trim());
  }, [position, spokenText]);

  if (!story) return null;
  const { text, media } = story;
  const age = formatAge(story.createdAt, new Date());
  const last = index === stories.length - 1;
  const draft = drafts[story.id] ?? '';
  const problem = validateReply(draft);

  const setDraft = (id: string, value: string) => {
    setDrafts((current) => ({ ...current, [id]: value }));
    setSentId(null);
  };

  const send = async () => {
    if (pending.current || problem) return;
    pending.current = true;
    const id = story.id;
    setSendingId(id);
    const result = await sendStoryReply(id, draft).catch(() => null);
    pending.current = false;
    setSendingId(null);
    if (!result || result.error) {
      Alert.alert('Balasan', 'Belum bisa dikirim. Coba lagi.');
      return;
    }
    setDraft(id, '');
    setSentId(id);
  };

  const zones = (
    <>
      {index > 0 && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Story sebelumnya"
          onPress={() => setIndex(index - 1)}
          style={styles.previous}
        />
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Story berikutnya"
        accessibilityHint={last && !draft.trim() ? 'Menutup story' : undefined}
        // An unsent reply keeps the viewer open; the close button still leaves.
        onPress={() => {
          if (!last) setIndex(index + 1);
          else if (!draft.trim()) close();
        }}
        style={styles.next}
      />
    </>
  );
  // Full width, or the full height when that would not fit.
  const fit = (ratio: number) => {
    if (!stage) return undefined;
    const width = Math.min(stage.width, stage.height * ratio);
    return { width, height: width / ratio };
  };
  const videoUri =
    media?.kind === 'video' && media.uri !== null && isTrustedMediaUri(media.uri)
      ? media.uri
      : null;

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.flex}>
      <View
        accessible
        accessibilityRole="text"
        accessibilityLabel={position}
        style={styles.segments}
      >
        {stories.map((item, i) => (
          <View key={item.id} style={[styles.segment, i <= index && styles.segmentDone]} />
        ))}
      </View>
      <View style={styles.header}>
        <Avatar name={author} size={32} />
        <View style={styles.author}>
          <Text style={styles.username}>{author}</Text>
          <AccountLabels labels={authorLabels} inverse />
          <Text accessibilityLabel={age.spoken} style={styles.age}>
            {age.short}
          </Text>
        </View>
        {group.authorId !== currentUserId() && (
          <OptionsButton
            label={`Opsi story ${author}`}
            color={colors.onPrimary}
            onPress={() =>
              openSafetyMenu(
                { kind: 'story', id: story.id, author, authorId: group.authorId },
                block,
              )
            }
          />
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tutup story"
          onPress={close}
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Ionicons
            name="close"
            size={24}
            color={colors.onPrimary}
            accessible={false}
            importantForAccessibility="no"
          />
        </Pressable>
      </View>
      {/* The key starts every story at the top. With the keyboard open, a tap here only closes it
          (the default keyboardShouldPersistTaps), so typing never changes the story by accident. */}
      <ScrollView key={story.id} contentContainerStyle={media ? styles.mediaBody : styles.body}>
        <View
          style={[styles.stage, media && styles.mediaStage]}
          onLayout={({ nativeEvent: { layout } }) =>
            setStage({ width: layout.width, height: layout.height })
          }
        >
          {media?.kind === 'video' && videoUri !== null ? (
            <StoryVideo
              key={story.id}
              uri={videoUri}
              thumbnailUri={media.thumbnailUri}
              ratio={mediaRatio(media)}
              fit={fit}
              label={`video dari ${author}`}
            >
              {zones}
            </StoryVideo>
          ) : (
            <>
              {media ? (
                <MediaView
                  media={media}
                  author={author}
                  box={media.kind === 'photo' ? fit(mediaRatio(media) ?? 1) : undefined}
                />
              ) : (
                <View style={styles.textCard}>
                  <Text style={styles.cardText}>{text}</Text>
                </View>
              )}
              {zones}
            </>
          )}
        </View>
        {media && text !== '' && (
          <ScrollView style={styles.captionScroll}>
            <Text style={styles.caption}>{text}</Text>
          </ScrollView>
        )}
      </ScrollView>
      {/* Below the scroll area, so the tap zones never cover the reply box. */}
      {group.authorId !== currentUserId() && (
        <View style={styles.reply}>
          {problem === 'too_long' && (
            <Text accessibilityLiveRegion="polite" style={styles.note}>
              Balasan maksimal {TEXT_MAX} karakter.
            </Text>
          )}
          {sentId === story.id && (
            <Text accessibilityLiveRegion="polite" style={styles.note}>
              Balasan terkirim.
            </Text>
          )}
          <View style={styles.composer}>
            <TextInput
              accessibilityLabel="Tulis balasan story"
              placeholder={`Balas ${author}`}
              placeholderTextColor={colors.borderStrong}
              selectionColor={colors.onPrimary}
              multiline
              submitBehavior="blurAndSubmit"
              returnKeyType="send"
              onSubmitEditing={() => void send()}
              editable={sendingId !== story.id}
              value={draft}
              onChangeText={(value) => setDraft(story.id, value)}
              style={styles.input}
            />
            {draft.trim() !== '' && (
              <View style={styles.send}>
                <Button
                  label="Kirim"
                  variant="secondary"
                  size="sm"
                  disabled={problem !== null}
                  loading={sendingId === story.id}
                  onPress={() => void send()}
                />
              </View>
            )}
          </View>
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.primary },
  flex: { flex: 1 },
  state: {
    flex: 1,
    justifyContent: 'center',
    padding: space.xl,
    gap: space.md,
  },
  stateText: {
    ...typography.body,
    color: colors.onPrimary,
    textAlign: 'center',
  },
  segments: {
    flexDirection: 'row',
    gap: space.xs,
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
  },
  segment: { flex: 1, height: 2, backgroundColor: colors.textMuted },
  segmentDone: { backgroundColor: colors.onPrimary },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingLeft: space.xl,
    paddingRight: space.sm,
    paddingTop: space.sm,
  },
  author: {
    flex: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
  },
  username: { ...typography.label, fontWeight: '700', color: colors.onPrimary },
  age: { ...typography.caption, color: colors.onPrimary },
  close: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: pressedOpacity },
  body: { flexGrow: 1, padding: space.xl, gap: space.md },
  stage: { flexGrow: 1, justifyContent: 'center' },
  // Media stories fill the screen width and never scroll; only a long caption does.
  mediaBody: { flex: 1, paddingVertical: space.md, gap: space.md },
  mediaStage: { flex: 1, minHeight: '50%', alignItems: 'center', overflow: 'hidden' },
  captionScroll: { flexGrow: 0, flexShrink: 1 },
  textCard: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: space.xxl,
    borderRadius: radius.md,
    backgroundColor: colors.background,
  },
  cardText: { ...typography.title, color: colors.text },
  previous: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    width: '33.3%',
  },
  next: { position: 'absolute', top: 0, bottom: 0, right: 0, width: '66.7%' },
  caption: { ...typography.body, color: colors.onPrimary, paddingHorizontal: space.xl },
  // A very long draft shrinks to the screen and scrolls inside the input.
  reply: {
    flexShrink: 1,
    gap: space.xs,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  note: { ...typography.caption, color: colors.onPrimary },
  composer: { flexDirection: 'row', flexShrink: 1, gap: space.sm },
  input: {
    ...typography.body,
    color: colors.onPrimary,
    flex: 1,
    minHeight: 44,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  send: { alignSelf: 'flex-end', flexShrink: 0 },
});
