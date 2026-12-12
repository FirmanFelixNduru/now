// One message in a conversation. Contract: docs/contracts/F3-5.md, sections 4 and 6.4.
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, typography } from '../../theme';
import { MediaView } from '../community/PostCard';
import { formatAge } from '../notifications/format';
import type { Message } from './data';

export function MessageBubble({
  message: { id, mine, text, media, createdAt },
  peer,
}: {
  message: Pick<Message, 'id' | 'mine' | 'text' | 'media' | 'createdAt'>;
  peer: string; // username of the other account
}) {
  // An empty createdAt is a draft that has not reached the server yet.
  const age = createdAt ? formatAge(createdAt, new Date()) : null;
  const spoken = [`${mine ? 'Kamu' : peer}${text ? `: ${text}` : ''}`, age?.spoken]
    .filter(Boolean)
    .join(', ');
  // Only the recipient can report a message.
  const report = mine ? undefined : () => router.push(`/report?kind=message&id=${id}`);
  const ink = mine ? styles.mineInk : styles.peerInk;

  const content = (
    <>
      {media && <MediaView media={media} author={mine ? 'kamu' : peer} onLongPress={report} />}
      {/* The accessible element carries the report action, so TalkBack can reach it without a touch long press. */}
      <View
        accessible
        accessibilityLabel={spoken}
        accessibilityActions={
          report ? [{ name: 'longpress', label: 'Laporkan pesan' }] : undefined
        }
        onAccessibilityAction={
          report
            ? ({ nativeEvent }) => {
                if (nativeEvent.actionName === 'longpress') report();
              }
            : undefined
        }
        style={styles.words}
      >
        {text !== '' && <Text style={[styles.text, ink]}>{text}</Text>}
        {age && <Text style={[styles.time, ink]}>{age.short}</Text>}
      </View>
    </>
  );
  // Media fills the bubble, so the bubble needs a definite width then.
  const style = [styles.bubble, mine ? styles.mine : styles.peer, media && styles.withMedia];

  return report ? (
    <Pressable accessible={false} onLongPress={report} style={style}>
      {content}
    </Pressable>
  ) : (
    <View style={style}>{content}</View>
  );
}

const styles = StyleSheet.create({
  bubble: { maxWidth: '75%', padding: space.md, gap: space.sm, borderRadius: radius.md },
  withMedia: { width: '75%' },
  mine: { alignSelf: 'flex-end', backgroundColor: colors.primary },
  peer: { alignSelf: 'flex-start', backgroundColor: colors.surface },
  words: { gap: space.xs, minWidth: 44 },
  text: { ...typography.body },
  time: { ...typography.small, fontWeight: '400', alignSelf: 'flex-end' },
  mineInk: { color: colors.onPrimary },
  peerInk: { color: colors.text },
});
