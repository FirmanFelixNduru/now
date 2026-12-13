// Utas baru. Contracts: docs/contracts/F3-1.md, section 4.5, and F3-2.md, section 4.4.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import {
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

import { Avatar } from '../../src/components/ui/Avatar';
import { Button } from '../../src/components/ui/Button';
import { currentSessionVersion } from '../../src/features/auth/session';
import {
  createPost,
  createStory,
  fetchOwnUsername,
  type PostMedia,
} from '../../src/features/community/data';
import { pickMedia } from '../../src/features/community/pickMedia';
import { MediaView } from '../../src/features/community/PostCard';
import { TEXT_MAX, textLength, validatePost } from '../../src/features/community/validation';
import { newClientKey } from '../../src/lib/clientKey';
import { colors, pressedOpacity, radius, space, typography } from '../../src/theme';

// A direct deep link has no history to go back to.
const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

const MODES = {
  post: { tab: 'Utas', title: 'Utas baru', note: 'Utas tetap tampil di profilmu.' },
  story: { tab: 'Story', title: 'Story baru', note: 'Story hilang setelah 24 jam.' },
} as const;

export default function NewPostScreen() {
  const { type } = useLocalSearchParams<{ type?: string }>();
  // Switching the mode keeps the draft: both kinds hold the same text and media.
  const [mode, setMode] = useState<keyof typeof MODES>(type === 'story' ? 'story' : 'post');
  const { tab: noun, title, note } = MODES[mode];
  const [text, setText] = useState('');
  const [media, setMedia] = useState<PostMedia | null>(null);
  const [sending, setSending] = useState(false);
  // null until the profile loads; the name is simply left out meanwhile.
  const [ownName, setOwnName] = useState<string | null>(null);
  // True once the screen may close without asking.
  const [done, setDone] = useState(false);
  // The ref blocks a second press that arrives before the sending state has rendered.
  const pending = useRef(false);
  // Idempotency key for the current draft: preserved on failure/timeout, rotated on edit or success.
  const clientKeyRef = useRef<string>(newClientKey());
  const length = textLength(text);
  const problem = validatePost({ text, media });
  useEffect(() => {
    let cancelled = false;
    void fetchOwnUsername().then(
      ({ username }) => {
        if (!cancelled) setOwnName(username);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const hasDraft = text.trim() !== '' || media !== null;

  // One guard for "Batal", the Android back button and the swipe gesture.
  const allowRemove = usePreventRemove(hasDraft && !done, ({ repeat }) => {
    if (pending.current) return;
    Alert.alert(`Buang ${noun.toLowerCase()} ini?`, undefined, [
      { text: 'Lanjut menulis', style: 'cancel' },
      {
        text: 'Buang',
        style: 'destructive',
        onPress: () => {
          setDone(true);
          repeat();
        },
      },
    ]);
  });

  const updateText = (next: string) => {
    if (sending) return;
    setText(next);
    clientKeyRef.current = newClientKey();
  };

  const updateMode = (next: keyof typeof MODES) => {
    if (sending || next === mode) return;
    setMode(next);
    clientKeyRef.current = newClientKey();
  };

  const updateMedia = (next: PostMedia | null) => {
    if (sending) return;
    setMedia(next);
    clientKeyRef.current = newClientKey();
  };

  const send = async () => {
    if (pending.current) return;
    const session = currentSessionVersion();
    const clientKey = clientKeyRef.current;
    pending.current = true;
    setSending(true);
    const create = mode === 'story' ? createStory : createPost;
    const result = await create({ text, media, clientKey }).catch(() => null);
    if (currentSessionVersion() !== session) {
      pending.current = false;
      setSending(false);
      return;
    }
    if (result && !result.error) {
      clientKeyRef.current = newClientKey();
      setDone(true);
      allowRemove();
      router.dismissTo('/community');
      return;
    }
    pending.current = false;
    setSending(false);
    Alert.alert(noun, 'Belum bisa dikirim. Coba lagi.');
  };

  const pick = async (kind: 'photo' | 'video') => {
    const result = await pickMedia(kind);
    if (result.error === 'unsupported') {
      Alert.alert('Media', 'Video harus MP4 atau MOV dan maksimal 50 MB.');
    } else if (result.error) Alert.alert('Media', 'Galeri belum bisa dibuka. Coba lagi.');
    // A cancelled picker keeps the media that is already attached.
    else if (result.media) updateMedia(result.media);
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.side}>
          <Pressable
            accessibilityRole="button"
            onPress={close}
            style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
          >
            <Text style={styles.cancelText}>Batal</Text>
          </Pressable>
        </View>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <View style={[styles.side, styles.sideEnd]}>
          <Button
            label="Kirim"
            size="sm"
            disabled={problem !== null}
            loading={sending}
            onPress={() => void send()}
          />
        </View>
      </View>
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
          <View accessibilityRole="tablist" style={styles.tabs}>
            {(['post', 'story'] as const).map((key) => (
              <Pressable
                key={key}
                accessibilityRole="tab"
                accessibilityState={{ selected: mode === key, disabled: sending }}
                disabled={sending}
                onPress={() => updateMode(key)}
                style={({ pressed }) => [
                  styles.tab,
                  mode === key && styles.tabSelected,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={[styles.tabText, mode === key && styles.tabTextSelected]}>
                  {MODES[key].tab}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.note}>{note}</Text>
          {sending && (
            <Text accessibilityLiveRegion="polite" style={styles.note}>
              Mengirim…
            </Text>
          )}
          <View style={styles.author}>
            <Avatar name={ownName ?? ''} size={40} />
            {ownName !== null && <Text style={styles.username}>{ownName}</Text>}
          </View>
          {/* No maxLength: a long paste must not be cut off silently. */}
          <TextInput
            accessibilityLabel={`Isi ${noun.toLowerCase()}`}
            placeholder="Gimana olahragamu hari ini?"
            placeholderTextColor={colors.textMuted}
            selectionColor={colors.text}
            multiline
            editable={!sending}
            value={text}
            onChangeText={updateText}
            style={styles.input}
          />
          <Text style={[styles.note, length > TEXT_MAX && styles.over]}>
            {length}/{TEXT_MAX}
          </Text>
          {problem === 'too_long' && (
            <View style={styles.warning}>
              <Ionicons name="alert-circle" size={16} color={colors.text} accessible={false} />
              <Text accessibilityLiveRegion="polite" style={[styles.note, styles.over]}>
                {noun} maksimal {TEXT_MAX} karakter.
              </Text>
            </View>
          )}
          {media && (
            <View style={styles.preview}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Hapus media"
                disabled={sending}
                onPress={() => updateMedia(null)}
                style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
              >
                <Ionicons
                  name="close"
                  size={24}
                  color={colors.text}
                  accessible={false}
                  importantForAccessibility="no"
                />
              </Pressable>
              <MediaView media={media} author={ownName ?? 'kamu'} />
            </View>
          )}
          <View style={styles.pickers}>
            <Button
              label="Tambah foto"
              variant="outline"
              size="sm"
              disabled={sending}
              onPress={() => void pick('photo')}
            />
            <Button
              label="Tambah video"
              variant="outline"
              size="sm"
              disabled={sending}
              onPress={() => void pick('video')}
            />
          </View>
          <Text style={styles.note}>
            Konten hanya seputar olahraga. Konten lain bisa dilaporkan dan diturunkan.
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  // The title gives way first, so large fonts do not squeeze Batal and Kirim.
  side: { alignItems: 'flex-start' },
  sideEnd: { alignItems: 'flex-end' },
  warning: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  cancel: { minHeight: 48, minWidth: 48, justifyContent: 'center' },
  pressed: { opacity: pressedOpacity },
  cancelText: { ...typography.body, color: colors.text },
  title: {
    ...typography.heading,
    color: colors.text,
    flex: 1,
    textAlign: 'center',
  },
  body: { padding: space.xl, gap: space.md },
  tabs: { flexDirection: 'row', gap: space.sm },
  tab: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: space.sm,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.borderStrong,
  },
  tabSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
  tabText: { ...typography.label, color: colors.text },
  tabTextSelected: { color: colors.onPrimary },
  author: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  username: {
    ...typography.label,
    fontWeight: '700',
    color: colors.text,
    flexShrink: 1,
  },
  input: {
    ...typography.body,
    color: colors.text,
    minHeight: 120,
    textAlignVertical: 'top',
  },
  note: { ...typography.caption, color: colors.textMuted },
  over: { color: colors.text },
  preview: { gap: space.xs },
  remove: {
    alignSelf: 'flex-end',
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pickers: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
