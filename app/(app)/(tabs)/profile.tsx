// Own profile tab. Contract: docs/contracts/F5-1.md, section 4.1. No bell here (owner decision).
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../../src/components/ui/Button';
import { currentSessionVersion, useSessionVersion } from '../../../src/features/auth/session';
import { HealthCard } from '../../../src/features/health/HealthCard';
import { fetchOwnProfile } from '../../../src/features/profile/data';
import { ProfileHeader } from '../../../src/features/profile/ProfileHeader';
import { ProfilePostList } from '../../../src/features/profile/ProfilePostList';
import { StreakCard } from '../../../src/features/profile/StreakCard';
import { decorative, Failed, Loading } from '../../../src/features/search/parts';
import { colors, pressedOpacity, space, typography } from '../../../src/theme';

type Result = Awaited<ReturnType<typeof fetchOwnProfile>>;

export default function ProfileScreen() {
  const [attempt, setAttempt] = useState(0);
  const session = useSessionVersion();
  // null while loading.
  const [snapshot, setResult] = useState<{ session: number; result: Result } | null>(null);
  const result = snapshot?.session === session ? snapshot.result : null;

  // Reloads on every focus, so saved changes show up.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const apply = (next: Result) => {
        if (cancelled || currentSessionVersion() !== session) return;
        // A failed reload keeps the profile that is already on screen.
        setResult((current) =>
          next.error && current?.session === session && current.result.profile
            ? current : { session, result: next });
      };
      void fetchOwnProfile().then(apply, () => apply({ profile: null, error: 'network' }));
      return () => {
        cancelled = true;
      };
      // `attempt` is only a retry trigger.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attempt, session]),
  );

  const profile = result?.profile;

  let content;
  if (!result) content = <Loading label="Memuat profil" />;
  else if (!profile) {
    content = (
      <Failed
        message="Profil belum bisa dimuat."
        onRetry={() => {
          setResult(null);
          setAttempt((n) => n + 1);
        }}
      />
    );
  } else {
    const blank =
      profile.bio === null && profile.sports.length === 0 && profile.achievements.length === 0;
    content = (
      <ProfilePostList
        key={profile.id}
        userId={profile.id}
        header={
          <View style={styles.profile}>
            <ProfileHeader
              profile={profile}
              achievements={profile.achievements}
              counts={{ followers: profile.followers, following: profile.following }}
            />
            {blank && (
              <Text style={styles.hint}>
                Lengkapi profilmu dengan bio, olahraga favorit, dan pencapaian.
              </Text>
            )}
            <Button
              label="Edit profil"
              variant="secondary"
              onPress={() => router.push('/edit-profile')}
            />
            <StreakCard streak={profile.streak} />
            <HealthCard onChange={() => setAttempt((value) => value + 1)} />
            <Text accessibilityRole="header" style={styles.section}>
              Utasmu
            </Text>
          </View>
        }
      />
    );
  }

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" numberOfLines={1} style={styles.title}>
          {profile ? `@${profile.username}` : 'Profil'}
        </Text>
        {/* Outside the loaded state, so signing out stays reachable when the profile fails. */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Pengaturan"
          onPress={() => router.push('/settings')}
          style={({ pressed }) => [styles.settings, pressed && styles.pressed]}
        >
          <Ionicons name="settings-outline" size={24} color={colors.text} {...decorative} />
        </Pressable>
      </View>
      {content}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingLeft: space.xl,
    paddingRight: space.sm,
    paddingVertical: space.sm,
  },
  title: { ...typography.title, fontWeight: '800', color: colors.text, flex: 1 },
  settings: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: pressedOpacity },
  profile: {
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
    paddingBottom: space.md,
    gap: space.lg,
  },
  hint: { ...typography.body, color: colors.textMuted },
  section: { ...typography.heading, color: colors.text, marginTop: space.sm },
});
