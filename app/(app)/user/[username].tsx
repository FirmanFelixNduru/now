// Another account's profile. Contract: docs/contracts/F4-1.md, section 4.2. F5-1 extends it.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountLabels } from '../../../src/components/ui/AccountLabels';
import { Avatar } from '../../../src/components/ui/Avatar';
import { Button } from '../../../src/components/ui/Button';
import { currentUserId } from '../../../src/features/auth/session';
import { OptionsButton, useBlock } from '../../../src/features/safety/menu';
import { fetchProfile, type UserProfile } from '../../../src/features/search/data';
import {
  decorative,
  Failed,
  FollowButton,
  Loading,
  sportNames,
  UnblockButton,
} from '../../../src/features/search/parts';
import { colors, pressedOpacity, space, typography } from '../../../src/theme';

// A direct deep link has no history to go back to.
const back = () => (router.canGoBack() ? router.back() : router.replace('/search'));

export default function UserScreen() {
  const { username } = useLocalSearchParams<{ username: string }>();

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kembali"
          onPress={back}
          style={({ pressed }) => [styles.back, pressed && styles.pressed]}
        >
          <Ionicons name="chevron-back" size={24} color={colors.text} {...decorative} />
        </Pressable>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
          @{username}
        </Text>
      </View>
      {/* The key resets the state when the route changes to another account. */}
      <Profile key={username} username={username} />
    </SafeAreaView>
  );
}

function Profile({ username }: { username: string }) {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Awaited<ReturnType<typeof fetchProfile>> | null>(null);

  const patch = (changes: Partial<UserProfile>) =>
    setResult(
      (current) =>
        current?.profile ? { ...current, profile: { ...current.profile, ...changes } } : current,
    );
  const block = useBlock(() => patch({ blockedByMe: true, following: false }));
  const reload = () => {
    setResult(null);
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    let cancelled = false;
    const apply = (next: Awaited<ReturnType<typeof fetchProfile>>) => {
      if (!cancelled) setResult(next);
    };
    void fetchProfile(username).then(apply, () => apply({ profile: null, error: 'network' }));
    return () => {
      cancelled = true;
    };
  }, [username, attempt]);

  if (!result) return <Loading label="Memuat profil" />;

  if (result.error === 'network') {
    return <Failed message="Profil belum bisa dimuat." onRetry={reload} />;
  }

  const { profile } = result;
  // One text for every cause, so a block is not revealed.
  if (!profile) {
    return (
      <View style={styles.state}>
        <Text accessibilityLiveRegion="polite" style={styles.muted}>
          Profil tidak ditemukan.
        </Text>
        <Button label="Kembali" variant="secondary" onPress={back} />
      </View>
    );
  }

  if (profile.id === currentUserId()) return <Redirect href="/profile" />;

  if (profile.blockedByMe) {
    return (
      <ScrollView contentContainerStyle={styles.content}>
        <Avatar name={profile.displayName} size={80} />
        <Text style={styles.muted}>@{profile.username}</Text>
        <View style={styles.blocked}>
          <Ionicons
            name="ban"
            size={typography.body.fontSize}
            color={colors.text}
            {...decorative}
          />
          <Text accessibilityLiveRegion="polite" style={styles.body}>
            Kamu memblokir akun ini.
          </Text>
        </View>
        <UnblockButton profile={profile} onUnblocked={reload} />
      </ScrollView>
    );
  }

  const sports = sportNames(profile.sports);

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Avatar name={profile.displayName} size={80} />
      <View style={styles.identity}>
        <Text style={styles.name}>{profile.displayName}</Text>
        <Text style={styles.muted}>@{profile.username}</Text>
        <AccountLabels labels={profile.labels} />
      </View>
      {profile.bio !== null && <Text style={styles.body}>{profile.bio}</Text>}
      {sports !== '' && <Text style={styles.body}>Olahraga favorit: {sports}</Text>}
      <View style={styles.actions}>
        <View style={styles.follow}>
          <FollowButton profile={profile} onChange={(_id, following) => patch({ following })} />
        </View>
        <Button
          label="Kirim pesan"
          accessibilityLabel={`Kirim pesan ke ${profile.username}`}
          variant="secondary"
          onPress={() => router.push(`/messages/${profile.username}`)}
        />
        <OptionsButton
          label={`Opsi profil ${profile.username}`}
          onPress={() =>
            Alert.alert(profile.username, undefined, [
              {
                text: `Blokir ${profile.username}`,
                onPress: () => block(profile.username, profile.id),
              },
              { text: 'Batal', style: 'cancel' },
            ])
          }
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: space.sm,
    paddingRight: space.xl,
  },
  back: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: pressedOpacity },
  title: { ...typography.title, fontWeight: '800', color: colors.text, flexShrink: 1 },
  state: { padding: space.xl, gap: space.md },
  content: { padding: space.xl, gap: space.lg },
  identity: { gap: space.xs },
  name: { ...typography.title, color: colors.text },
  body: { ...typography.body, color: colors.text, flexShrink: 1 },
  muted: { ...typography.body, color: colors.textMuted },
  blocked: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  follow: { flex: 1 },
});
