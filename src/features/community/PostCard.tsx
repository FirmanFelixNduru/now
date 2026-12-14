// One thread in the feed and in the detail screen. Contract: docs/contracts/F3-1.md, section 4.3.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image as ExpoImage } from 'expo-image';
import { useState, type ReactNode } from 'react';
import { Alert, Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { AccountLabels } from '../../components/ui/AccountLabels';
import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { colors, pressedOpacity, radius, space, typography } from '../../theme';
import { currentSessionVersion, currentUserId } from '../auth/session';
import { formatAge } from '../notifications/format';
import { openSafetyMenu, OptionsButton, useBlock } from '../safety/menu';
import {
  isTrustedMediaUri,
  setFollowingAuthor,
  setLiked,
  type Post,
  type PostMedia,
} from './data';
import { VideoPlayer } from './VideoPlayer';

const decorative = {
  accessible: false,
  importantForAccessibility: 'no',
} as const;
// A card can remount during a request, and one author can appear on several pages.
const pendingLikes = new Set<string>();
const pendingFollows = new Set<string>();

// Width over height; null when the size is unknown.
export const mediaRatio = (media: PostMedia) =>
  media.width && media.height ? media.width / media.height : null;

// `box` overrides the full-width layout, e.g. to fit the story stage.
export function MediaView({
  media,
  author,
  box,
  onLongPress,
}: {
  media: PostMedia;
  author: string;
  box?: { width: number; height: number };
  // The play button takes the touch, so a long press on a video has to be handed to it.
  onLongPress?: () => void;
}) {
  if (media.kind === 'video') {
    const total = media.durationMs === null ? null : Math.round(media.durationMs / 1000);
    const minutes = Math.floor((total ?? 0) / 60);
    const seconds = (total ?? 0) % 60;
    const duration = total === null ? '' : `, durasi ${minutes} menit ${seconds} detik`;
    const tile = (
      <>
        <Ionicons name="play-circle" size={40} color={colors.text} {...decorative} />
        <Text style={styles.mediaText}>
          {total === null ? 'Video' : `Video · ${minutes}:${String(seconds).padStart(2, '0')}`}
        </Text>
      </>
    );
    // A video without a trusted file stays a static tile.
    if (media.uri === null || !isTrustedMediaUri(media.uri)) {
      return (
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={`Video dari ${author}${duration}`}
          style={[styles.media, styles.video]}
        >
          {tile}
        </View>
      );
    }
    return (
      <PlayableVideo
        uri={media.uri}
        thumbnailUri={media.thumbnailUri}
        ratio={mediaRatio(media)}
        description={`video dari ${author}${duration}`}
        onLongPress={onLongPress}
      >
        {tile}
      </PlayableVideo>
    );
  }

  const label = `Foto dari ${author}`;
  if (media.uri === null || !isTrustedMediaUri(media.uri)) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        style={[styles.media, styles.placeholder]}
      >
        <Text style={styles.mediaText}>Foto latihan</Text>
      </View>
    );
  }
  return (
    <Image
      accessible
      accessibilityLabel={label}
      source={{ uri: media.uri }}
      resizeMode="cover"
      resizeMethod="resize"
      // A missing size falls back to a square.
      style={[styles.media, { aspectRatio: mediaRatio(media) ?? 1 }, box]}
    />
  );
}

// The player is mounted only after the first press, so nothing loads or plays before that.
function PlayableVideo({
  uri,
  thumbnailUri,
  ratio,
  description,
  onLongPress,
  children,
}: {
  uri: string;
  thumbnailUri: string | null;
  ratio: number | null;
  description: string; // e.g. "video dari raka.run, durasi 0 menit 15 detik"
  onLongPress?: () => void;
  children: ReactNode; // play icon and duration
}) {
  const [playing, setPlaying] = useState(false);
  // Older videos have no stored size: take the shape of the preview image.
  const [previewRatio, setPreviewRatio] = useState<number | null>(null);
  const aspectRatio = ratio ?? previewRatio ?? 16 / 9;
  if (playing) return <VideoPlayer uri={uri} label={description} aspectRatio={aspectRatio} />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Putar ${description}`}
      onPress={() => setPlaying(true)}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.media,
        styles.video,
        { aspectRatio },
        pressed && styles.pressed,
      ]}
    >
      {/* Without a preview image the grey tile shows. */}
      {thumbnailUri !== null && isTrustedMediaUri(thumbnailUri) && (
        <ExpoImage
          accessible={false}
          source={{ uri: thumbnailUri }}
          contentFit="cover"
          onLoad={({ source }) => setPreviewRatio(source.width / source.height || null)}
          style={StyleSheet.absoluteFill}
        />
      )}
      <View style={styles.badge}>{children}</View>
    </Pressable>
  );
}

type PostCardProps = {
  post: Post;
  onOpen?: () => void;
  onLikeChange: (post: Post) => void;
  onFollowChange?: (authorId: string, following: boolean) => void;
  // Enables the report and block menu on other people's threads.
  onBlocked?: (authorId: string) => void;
  // Turns the author name into a button, only on a card that does not open the thread itself.
  onAuthorPress?: () => void;
};

export function PostCard({
  post,
  onOpen,
  onLikeChange,
  onFollowChange,
  onBlocked,
  onAuthorPress,
}: PostCardProps) {
  const block = useBlock((authorId) => onBlocked?.(authorId));
  const { authorUsername: author, authorLabels, text, media, likedByMe, likeCount } = post;
  const viewer = currentUserId();
  const session = currentSessionVersion();
  const [busy, setBusy] = useState(false);
  const [followBusy, setFollowBusy] = useState(false);
  const age = formatAge(post.createdAt, new Date());
  const mediaName = media && (media.kind === 'photo' ? 'Foto' : 'Video');
  // The button hides its children from TalkBack, so its label repeats what they say.
  const labelNames = [
    authorLabels.includes('coach') && 'Coach',
    authorLabels.includes('partner') && 'Partner',
  ]
    .filter(Boolean)
    .join(' dan ');
  const spoken = [
    `Utas dari ${author}, ${age.spoken}. ${text || mediaName}`,
    labelNames && `Label akun: ${labelNames}.`,
    text && mediaName && `${mediaName}.`,
  ]
    .filter(Boolean)
    .join(' ');

  const toggleLike = async () => {
    const key = `${session}:${post.id}`;
    if (pendingLikes.has(key) || viewer === null || currentSessionVersion() !== session) return;
    pendingLikes.add(key);
    setBusy(true);
    const result = await setLiked(post.id, !likedByMe).catch(() => null);
    pendingLikes.delete(key);
    setBusy(false);
    if (currentSessionVersion() !== session) return;
    if (result?.post) onLikeChange(result.post);
    else Alert.alert('Suka', 'Belum bisa diperbarui. Coba lagi.');
  };

  const toggleFollow = async () => {
    const key = `${session}:${post.authorId}`;
    if (pendingFollows.has(key) || !onFollowChange || viewer === null || currentSessionVersion() !== session) return;
    pendingFollows.add(key);
    setFollowBusy(true);
    const next = !post.followingAuthor;
    const result = await setFollowingAuthor(post.authorId, next, viewer).catch(() => null);
    pendingFollows.delete(key);
    setFollowBusy(false);
    if (currentSessionVersion() !== session) return;
    if (result && !result.error) onFollowChange(post.authorId, next);
    else Alert.alert('Ikuti', 'Belum bisa diperbarui. Coba lagi.');
  };
  // The header buttons are absolute, so their measured width keeps the header text clear of them.
  const [followWidth, setFollowWidth] = useState(0);
  const showFollow = !!onFollowChange && post.authorId !== currentUserId();
  const showOptions = !!onBlocked && post.authorId !== currentUserId();
  const showCorner = showFollow || showOptions;
  // The options icon may sit closer to the card edge, which leaves more room for the name.
  const cornerShift = showOptions ? space.lg - space.xs : 0;

  // A playable video sits next to the card's Pressable, not inside it, so TalkBack reaches its button.
  const playable = media?.kind === 'video' && media.uri !== null && isTrustedMediaUri(media.uri);
  const name = (
    <Text numberOfLines={2} style={styles.username}>
      {author}
    </Text>
  );
  const content = (
    <>
      <View
        style={[
          styles.header,
          showCorner && { paddingRight: followWidth - cornerShift + space.sm },
        ]}
      >
        <Avatar name={author} size={44} />
        <View style={styles.author}>
          {onAuthorPress && !onOpen ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Buka profil ${author}`}
              onPress={onAuthorPress}
              style={({ pressed }) => [styles.authorButton, pressed && styles.pressed]}
            >
              {name}
            </Pressable>
          ) : (
            name
          )}
          <View style={styles.meta}>
            <AccountLabels labels={authorLabels} />
            <Text style={styles.age} accessibilityLabel={age.spoken}>
              {age.short}
            </Text>
          </View>
        </View>
      </View>
      {text !== '' && <Text style={styles.text}>{text}</Text>}
      {media && !playable && <MediaView media={media} author={author} />}
    </>
  );

  return (
    <View style={styles.card}>
      {onOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={spoken}
          accessibilityHint="Buka utas"
          onPress={onOpen}
          style={({ pressed }) => [styles.content, pressed && styles.pressed]}
        >
          {content}
        </Pressable>
      ) : (
        <View style={styles.content}>{content}</View>
      )}
      {/* After the card content in reading order, outside the Pressable, so TalkBack reaches it as its own button. */}
      {showCorner && (
        <View
          style={[styles.follow, showOptions && { right: space.xs }]}
          onLayout={(e) => setFollowWidth(e.nativeEvent.layout.width)}
        >
          {showFollow && (
            <Button
              size="sm"
              variant={post.followingAuthor ? 'secondary' : 'outline'}
              label={post.followingAuthor ? 'Mengikuti' : 'Ikuti'}
              accessibilityLabel={`${post.followingAuthor ? 'Berhenti mengikuti' : 'Ikuti'} ${author}`}
              loading={followBusy}
              onPress={() => void toggleFollow()}
            />
          )}
          {showOptions && (
            <OptionsButton
              label={`Opsi utas ${author}`}
              onPress={() =>
                openSafetyMenu(
                  { kind: 'post', id: post.id, author, authorId: post.authorId },
                  block,
                )
              }
            />
          )}
        </View>
      )}
      {media && playable && <MediaView media={media} author={author} />}
      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Suka, ${likeCount}`}
          accessibilityState={{ selected: likedByMe, busy }}
          onPress={() => void toggleLike()}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <Ionicons
            name={likedByMe ? 'heart' : 'heart-outline'}
            size={20}
            color={colors.text}
            {...decorative}
          />
          <Text style={styles.count}>{likeCount}</Text>
        </Pressable>
        {/* Opens the thread from the feed; plain text on the thread screen itself. */}
        <Pressable
          accessible
          disabled={!onOpen}
          accessibilityRole={onOpen ? 'button' : undefined}
          accessibilityLabel={`${post.replyCount} balasan`}
          accessibilityHint={onOpen ? 'Buka utas' : undefined}
          onPress={onOpen}
          style={({ pressed }) => [styles.action, pressed && styles.pressed]}
        >
          <Ionicons name="chatbubble-outline" size={20} color={colors.text} {...decorative} />
          <Text style={styles.count}>{post.replyCount}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    padding: space.lg,
    gap: space.md,
  },
  content: { gap: space.md },
  pressed: { opacity: pressedOpacity },
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  follow: {
    position: 'absolute',
    top: space.lg,
    right: space.lg,
    zIndex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  author: { flex: 1, gap: space.xs },
  // Bottom aligned, so the taller touch target stays next to the line under the name.
  authorButton: {
    minHeight: 44,
    minWidth: 44,
    alignSelf: 'flex-start',
    justifyContent: 'flex-end',
  },
  username: { ...typography.label, fontWeight: '700', color: colors.text },
  meta: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.sm,
  },
  age: { ...typography.caption, color: colors.textMuted },
  text: { ...typography.body, color: colors.text },
  media: {
    width: '100%',
    borderRadius: radius.sm,
    backgroundColor: colors.border,
  },
  placeholder: {
    aspectRatio: 318 / 140,
    alignItems: 'center',
    justifyContent: 'center',
  },
  video: {
    overflow: 'hidden',
    aspectRatio: 16 / 9,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
  },
  // Light plate, so the icon and duration stay readable over any frame.
  badge: {
    alignItems: 'center',
    gap: space.xs,
    padding: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.background,
  },
  mediaText: { ...typography.caption, color: colors.textMuted },
  actions: { flexDirection: 'row', gap: space.lg },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: 44,
    minWidth: 44,
  },
  count: { ...typography.label, color: colors.text },
});
