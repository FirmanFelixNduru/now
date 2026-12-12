// One search result. Contract: docs/contracts/F4-1.md, section 4.1.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AccountLabels } from '../../components/ui/AccountLabels';
import { Avatar } from '../../components/ui/Avatar';
import { colors, pressedOpacity, space, typography } from '../../theme';
import type { ProfileCard } from './data';
import { decorative, FollowButton, labelNames, UnblockButton } from './parts';

export function ResultRow({
  profile,
  onFollowingChange,
  onUnblocked,
}: {
  profile: ProfileCard;
  onFollowingChange: (id: string, following: boolean) => void;
  onUnblocked: (id: string) => void;
}) {
  const { username, displayName, labels, blockedByMe } = profile;
  return (
    // The button sits next to the row's Pressable, not inside it, so TalkBack reaches it.
    <View style={styles.row}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[
          displayName,
          `@${username}`,
          ...labelNames(labels),
          ...(blockedByMe ? ['Diblokir'] : []),
        ].join(', ')}
        accessibilityHint="Buka profil"
        onPress={() => router.push(`/user/${username}`)}
        style={({ pressed }) => [styles.open, pressed && styles.pressed]}
      >
        <Avatar name={displayName} size={44} />
        <View style={styles.info}>
          <View style={styles.title}>
            <Text numberOfLines={1} style={styles.username}>
              {username}
            </Text>
            <AccountLabels labels={labels} />
          </View>
          {blockedByMe ? (
            <View style={styles.blocked}>
              <Ionicons
                name="ban"
                size={typography.caption.fontSize}
                color={colors.textMuted}
                {...decorative}
              />
              <Text style={styles.muted}>Diblokir</Text>
            </View>
          ) : (
            <Text numberOfLines={1} style={styles.muted}>
              {displayName}
            </Text>
          )}
        </View>
      </Pressable>
      <View style={styles.action}>
        {blockedByMe ? (
          <UnblockButton profile={profile} size="sm" onUnblocked={onUnblocked} />
        ) : (
          <FollowButton profile={profile} size="sm" onChange={onFollowingChange} />
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Wraps so that at large font sizes the button drops below instead of crushing the name.
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  open: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    flex: 1,
    minWidth: 180,
    minHeight: 56,
  },
  pressed: { opacity: pressedOpacity },
  info: { flex: 1, gap: space.xs },
  title: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  username: { ...typography.label, fontWeight: '700', color: colors.text, flexShrink: 1 },
  blocked: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  muted: { ...typography.caption, color: colors.textMuted },
  action: { flexShrink: 0, marginLeft: 'auto' },
});
