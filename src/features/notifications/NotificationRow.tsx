// One notification. Contracts: docs/contracts/F2-2.md and docs/contracts/F6-1.md.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useLayoutEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { colors, pressedOpacity, space, typography } from '../../theme';
import { currentSessionVersion } from '../auth/session';
import { setFollowing, type AppNotification } from './data';
import { describeNotification, formatAge } from './format';

type NotificationRowProps = {
  item: AppNotification;
  unread: boolean;
};

export function NotificationRow({ item, unread }: NotificationRowProps) {
  const { kind, actorUsername, postId } = item;
  // shortcut: ages are computed on render only, so an open list does not tick.
  const age = formatAge(item.createdAt, new Date());
  const sentence = describeNotification(item);
  const icon = kind === 'like' ? 'heart' : 'chatbubble';
  const label = `${unread ? 'Belum dibaca. ' : ''}${sentence} ${age.spoken}`;
  const target =
    kind === 'follow'
      ? (`/user/${actorUsername}` as const)
      : (kind === 'like' || kind === 'reply') && postId
        ? (`/post/${postId}` as const)
        : null;

  const content = (
    <>
      <Avatar name={actorUsername} size={44} />
      <Text accessibilityLabel={target ? undefined : label} style={styles.text}>
        {/* Every sentence starts with the username. */}
        <Text style={styles.username}>{actorUsername}</Text>
        {`${sentence.slice(actorUsername.length)} `}
        <Text style={styles.age}>{age.short}</Text>
      </Text>
      {kind !== 'follow' && (
        <Ionicons
          name={unread ? icon : `${icon}-outline`}
          size={20}
          color={colors.text}
          accessible={false}
          importantForAccessibility="no"
        />
      )}
    </>
  );

  return (
    <View style={[styles.row, unread && styles.unread]}>
      {target ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={kind === 'follow' ? 'Buka profil' : 'Buka utas'}
          onPress={() => router.push(target)}
          style={({ pressed }) => [styles.content, pressed && styles.pressed]}
        >
          {content}
        </Pressable>
      ) : (
        <View style={styles.content}>{content}</View>
      )}
      {kind === 'follow' && <FollowButton item={item} />}
    </View>
  );
}

function FollowButton({ item: { actorId, actorUsername, followingActor } }: { item: AppNotification }) {
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const mounted = useRef(false);
  const session = currentSessionVersion();
  const label = followingActor ? 'Mengikuti' : 'Ikuti balik';

  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  async function toggle() {
    if (pendingRef.current || currentSessionVersion() !== session) return;
    pendingRef.current = true;
    setPending(true);
    const { error } = await setFollowing(actorId, !followingActor);
    pendingRef.current = false;
    if (!mounted.current || currentSessionVersion() !== session) return;
    setPending(false);
    if (error) Alert.alert('Notifikasi', 'Belum bisa diperbarui. Coba lagi.');
  }

  return (
    <View style={styles.action}>
      <Button
        size="sm"
        variant={followingActor ? 'outline' : 'primary'}
        label={label}
        accessibilityLabel={`${label} ${actorUsername}`}
        loading={pending}
        onPress={() => void toggle()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  // Wraps so that at large font sizes the button drops below instead of crushing the sentence.
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: space.xl,
    backgroundColor: colors.background,
  },
  unread: { backgroundColor: colors.surface },
  content: {
    flex: 1,
    flexBasis: 172,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
  },
  pressed: { opacity: pressedOpacity },
  text: { ...typography.label, fontWeight: '400', color: colors.text, flex: 1 },
  username: { fontWeight: '700' },
  age: { color: colors.textMuted },
  action: { flexShrink: 0, maxWidth: '100%', marginLeft: 'auto' },
});
