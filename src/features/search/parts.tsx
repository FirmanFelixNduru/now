// Pieces shared by the Search tab and the profile screen. Contract: docs/contracts/F4-1.md, section 4.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';

import type { AccountLabelKind } from '../../components/ui/AccountLabels';
import { Button } from '../../components/ui/Button';
import { colors, space, typography } from '../../theme';
import { currentSessionVersion, useSessionVersion } from '../auth/session';
import { setFollowingAuthor } from '../community/data';
import { SPORTS } from '../onboarding/data';
import { unblockUser } from '../safety/data';
import { confirmUnblock } from '../safety/menu';
import type { ProfileCard, SportId } from './data';

export const decorative = { accessible: false, importantForAccessibility: 'no' } as const;

export const sportNames = (sports: readonly SportId[]) =>
  SPORTS.filter(({ id }) => sports.includes(id))
    .map(({ label }) => label)
    .join(' · ');

// Words for screen readers: a pressable hides its children from TalkBack.
export const labelNames = (labels: readonly AccountLabelKind[]) =>
  labels.map((label) => (label === 'coach' ? 'Coach' : 'Partner'));

export function Loading({ label }: { label: string }) {
  return (
    <ActivityIndicator
      accessible
      accessibilityLabel={label}
      color={colors.text}
      style={styles.state}
    />
  );
}

export function Failed({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <View style={styles.state}>
      <View style={styles.errorRow}>
        <Ionicons
          name="alert-circle"
          size={typography.body.fontSize}
          color={colors.text}
          {...decorative}
        />
        <Text accessibilityLiveRegion="polite" style={styles.errorText}>
          {message}
        </Text>
      </View>
      <Button label="Coba lagi" variant="secondary" onPress={onRetry} />
    </View>
  );
}

// Optimistic: the new state shows at once and is taken back when the request fails.
export function FollowButton({
  profile: { id, username, following },
  onChange,
  size = 'md',
}: {
  profile: ProfileCard;
  onChange: (id: string, following: boolean) => void;
  size?: 'md' | 'sm';
}) {
  const pending = useRef(false);

  const toggle = async () => {
    if (pending.current) return;
    pending.current = true;
    const next = !following;
    onChange(id, next);
    const result = await setFollowingAuthor(id, next).catch(() => null);
    pending.current = false;
    if (!result || result.error) {
      onChange(id, !next);
      Alert.alert('Ikuti', 'Belum bisa diperbarui. Coba lagi.');
    }
  };

  return (
    <Button
      size={size}
      variant={size === 'sm' || following ? 'outline' : 'primary'}
      label={following ? 'Mengikuti' : 'Ikuti'}
      accessibilityLabel={`${following ? 'Berhenti mengikuti' : 'Ikuti'} ${username}`}
      onPress={() => void toggle()}
    />
  );
}

export function UnblockButton({
  profile: { id, username },
  onUnblocked,
  size = 'md',
}: {
  profile: ProfileCard;
  onUnblocked: (id: string) => void;
  size?: 'md' | 'sm';
}) {
  const [busySession, setBusySession] = useState<number | null>(null);
  // The ref blocks a second confirmation that arrives before the busy state has rendered.
  const pending = useRef<number | null>(null);
  const session = useSessionVersion();

  const unblock = async () => {
    if (pending.current === session || currentSessionVersion() !== session) return;
    pending.current = session;
    setBusySession(session);
    const done = await unblockUser(id).catch(() => null);
    if (pending.current === session) pending.current = null;
    if (currentSessionVersion() !== session) return;
    setBusySession(null);
    if (done && !done.error) onUnblocked(id);
    else Alert.alert('Buka blokir', 'Belum bisa dibuka. Coba lagi.');
  };

  return (
    <Button
      size={size}
      variant="outline"
      label="Buka blokir"
      accessibilityLabel={`Buka blokir ${username}`}
      loading={busySession === session}
      onPress={() => confirmUnblock(username, () => void unblock())}
    />
  );
}

const styles = StyleSheet.create({
  state: { padding: space.xl, gap: space.md },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  errorText: { ...typography.body, color: colors.text, flex: 1 },
});
