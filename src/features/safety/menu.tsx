// Report and block entry points. Contract: docs/contracts/F3-4.md, section 6.1.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useRef } from 'react';
import { Alert, Pressable, StyleSheet } from 'react-native';

import { colors, pressedOpacity } from '../../theme';
import { currentSessionVersion } from '../auth/session';
import { blockUser, type ReportKind } from './data';

export const KIND_NOUN: Record<ReportKind, string> = {
  post: 'utas',
  reply: 'balasan',
  story: 'story',
  message: 'pesan',
  profile: 'akun',
};

// Asks first, then blocks; presses while a block is pending are ignored.
export function useBlock(onBlocked: (authorId: string) => void) {
  const pending = useRef<number | null>(null);
  const session = currentSessionVersion();

  const run = async (authorId: string) => {
    if (pending.current === session || currentSessionVersion() !== session) return;
    pending.current = session;
    const result = await blockUser(authorId).catch(() => null);
    if (pending.current === session) pending.current = null;
    if (currentSessionVersion() !== session) return;
    if (result && !result.error) onBlocked(authorId);
    else Alert.alert('Blokir', 'Belum bisa diblokir. Coba lagi.');
  };

  // `onReport` adds a third choice; Android alerts allow no more than three buttons.
  return (author: string, authorId: string, onReport?: () => void) => {
    if (pending.current === session || currentSessionVersion() !== session) return;
    Alert.alert(
      `Blokir ${author}?`,
      `Kalian tidak akan saling melihat utas, balasan, story, dan pesan, dan berhenti saling mengikuti. ${author} tidak diberi tahu.`,
      [
        { text: 'Batal', style: 'cancel' },
        { text: 'Blokir', style: 'destructive', onPress: () => void run(authorId) },
        ...(onReport ? [{
          text: 'Laporkan dan blokir',
          onPress: () => {
            if (currentSessionVersion() === session) onReport();
          },
        }] : []),
      ],
    );
  };
}

export function confirmUnblock(username: string, onConfirm: () => void) {
  const session = currentSessionVersion();
  Alert.alert(
    `Buka blokir ${username}?`,
    'Kalian bisa saling melihat utas, story, dan pesan lagi. Follow sebelumnya tidak kembali.',
    [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Buka blokir',
        onPress: () => {
          if (currentSessionVersion() === session) onConfirm();
        },
      },
    ],
  );
}

export function openSafetyMenu(
  target: { kind: ReportKind; id: string; author: string; authorId: string },
  block: (author: string, authorId: string) => void,
) {
  const { kind, id, author, authorId } = target;
  Alert.alert(author, undefined, [
    {
      text: `Laporkan ${KIND_NOUN[kind]}`,
      onPress: () => router.push(`/report?kind=${kind}&id=${id}`),
    },
    {
      text: kind === 'post' ? `Blokir ${author}` : 'Blokir',
      onPress: () => block(author, authorId),
    },
    { text: 'Batal', style: 'cancel' },
  ]);
}

export function OptionsButton({
  label,
  onPress,
  color = colors.text,
}: {
  label: string;
  onPress: () => void;
  color?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Ionicons
        name="ellipsis-horizontal"
        size={24}
        color={color}
        accessible={false}
        importantForAccessibility="no"
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: pressedOpacity },
});
