// Another account's profile. Contracts: docs/contracts/F4-1.md, section 4.2 and F5-1.md, section 4.4.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Avatar } from '../../../src/components/ui/Avatar';
import { Button } from '../../../src/components/ui/Button';
import { currentUserId } from '../../../src/features/auth/session';
import { fetchAchievements } from '../../../src/features/profile/data';
import { ProfileHeader } from '../../../src/features/profile/ProfileHeader';
import { ProfilePostList } from '../../../src/features/profile/ProfilePostList';
import { OptionsButton, useBlock } from '../../../src/features/safety/menu';
import { fetchProfile, type UserProfile } from '../../../src/features/search/data';
import {
  decorative,
  Failed,
  FollowButton,
  Loading,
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

const report = (id: string) => router.push(`/report?kind=profile&id=${id}`);

type Result = Awaited<ReturnType<typeof fetchProfile>> & { achievements: string[] };

// Achievements are only asked for with a server id, and only for an account that will be shown.
async function load(username: string): Promise<Result> {
  const found = await fetchProfile(username);
  const { profile } = found;
  if (!profile || profile.blockedByMe || profile.id === currentUserId()) {
    return { ...found, achievements: [] };
  }
  const { achievements, error } = await fetchAchievements(profile.id);
  return error ? { profile: null, error, achievements } : { ...found, achievements };
}

function Profile({ username }: { username: string }) {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Result | null>(null);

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
    const apply = (next: Result) => {
      if (!cancelled) setResult(next);
    };
    void load(username).then(apply, () =>
      apply({ profile: null, error: 'network', achievements: [] }),
    );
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
        <Button label="Laporkan akun" variant="outline" onPress={() => report(profile.id)} />
      </ScrollView>
    );
  }

  return (
    <ProfilePostList
      userId={profile.id}
      header={
        <View style={styles.profile}>
          <ProfileHeader profile={profile} achievements={result.achievements} />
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
                // Android alerts allow no more than three buttons.
                Alert.alert(profile.username, undefined, [
                  { text: 'Laporkan akun', onPress: () => report(profile.id) },
                  {
                    text: `Blokir ${profile.username}`,
                    onPress: () => block(profile.username, profile.id),
                  },
                  { text: 'Batal', style: 'cancel' },
                ])
              }
            />
          </View>
          <Text accessibilityRole="header" style={styles.section}>
            Utas
          </Text>
        </View>
      }
    />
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
  profile: {
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
    paddingBottom: space.md,
    gap: space.lg,
  },
  section: { ...typography.heading, color: colors.text, marginTop: space.sm },
  body: { ...typography.body, color: colors.text, flexShrink: 1 },
  muted: { ...typography.body, color: colors.textMuted },
  blocked: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  follow: { flex: 1 },
});
