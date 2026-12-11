// One notification. Contract: docs/contracts/F2-2.md, sections 4.3 and 4.4.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { Avatar } from '../../components/ui/Avatar';
import { Button } from '../../components/ui/Button';
import { colors, space, typography } from '../../theme';
import { setFollowing, type AppNotification } from './data';
import { describeNotification, formatAge } from './format';

type NotificationRowProps = {
  item: AppNotification;
  unread: boolean;
  onFollowingChange: (id: string, following: boolean) => void;
};

// The row itself is not pressable until thread and profile screens exist.
export function NotificationRow({ item, unread, onFollowingChange }: NotificationRowProps) {
  const { kind, actorUsername } = item;
  // shortcut: ages are computed on render only, so an open list does not tick.
  const age = formatAge(item.createdAt, new Date());
  const sentence = describeNotification(item);
  const icon = kind === 'like' ? 'heart' : 'chatbubble';

  return (
    <View style={[styles.row, unread && styles.unread]}>
      <Avatar name={actorUsername} size={44} />
      <Text
        accessibilityLabel={`${unread ? 'Belum dibaca. ' : ''}${sentence} ${age.spoken}`}
        style={styles.text}
      >
        {/* Every sentence starts with the username. */}
        <Text style={styles.username}>{actorUsername}</Text>
        {`${sentence.slice(actorUsername.length)} `}
        <Text style={styles.age}>{age.short}</Text>
      </Text>
      {kind === 'follow' ? (
        <FollowButton item={item} onChange={onFollowingChange} />
      ) : (
        <Ionicons
          name={unread ? icon : `${icon}-outline`}
          size={20}
          color={colors.text}
          accessible={false}
          importantForAccessibility="no"
        />
      )}
    </View>
  );
}

function FollowButton({
  item: { id, actorUsername, followingActor },
  onChange,
}: {
  item: AppNotification;
  onChange: NotificationRowProps['onFollowingChange'];
}) {
  const [pending, setPending] = useState(false);
  const label = followingActor ? 'Mengikuti' : 'Ikuti balik';

  async function toggle() {
    setPending(true);
    const { error } = await setFollowing(id, !followingActor);
    setPending(false);
    if (error) Alert.alert('Notifikasi', 'Belum bisa diperbarui. Coba lagi.');
    else onChange(id, !followingActor);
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
  text: { ...typography.label, fontWeight: '400', color: colors.text, flex: 1, minWidth: 120 },
  username: { fontWeight: '700' },
  age: { color: colors.textMuted },
  action: { flexShrink: 0, marginLeft: 'auto' },
});
