// One large card, then a two-column grid. Contract: docs/contracts/F4-1.md, section 4.1.
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';

import { AccountLabels } from '../../components/ui/AccountLabels';
import { Avatar } from '../../components/ui/Avatar';
import { Card } from '../../components/ui/Card';
import { cardGradients, space, typography } from '../../theme';
import type { ProfileCard } from './data';
import { labelNames, sportNames } from './parts';

const TONES = ['terracotta', 'mauve', 'teal', 'mustard', 'brick'] as const;

export function ProfilePicks({ profiles }: { profiles: ProfileCard[] }) {
  return (
    <View style={styles.grid}>
      {profiles.map((profile, index) => {
        const featured = index === 0;
        const tone = TONES[index % TONES.length];
        const { text, textMuted } = cardGradients[tone];
        const sports = sportNames(profile.sports);
        const { username, displayName, labels } = profile;
        return (
          <Card
            key={profile.id}
            tone={tone}
            style={[styles.card, featured ? styles.featured : styles.tile]}
            onPress={() => router.push(`/user/${username}`)}
            accessibilityLabel={[displayName, `@${username}`, ...labelNames(labels), sports]
              .filter(Boolean)
              .join(', ')}
            accessibilityHint="Buka profil"
          >
            <Avatar name={displayName} size={featured ? 80 : 48} />
            <View style={styles.info}>
              <Text
                numberOfLines={2}
                style={[featured ? styles.featuredName : styles.name, { color: text }]}
              >
                {displayName}
              </Text>
              <Text numberOfLines={1} style={[styles.meta, { color: textMuted }]}>
                @{username}
              </Text>
              <AccountLabels labels={labels} />
              {sports !== '' && (
                <Text numberOfLines={1} style={[styles.meta, { color: textMuted }]}>
                  {sports}
                </Text>
              )}
            </View>
          </Card>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: space.md,
    paddingHorizontal: space.xl,
  },
  card: { justifyContent: 'space-between', gap: space.lg },
  featured: { width: '100%', minHeight: 220 },
  tile: { width: '48%', minHeight: 180 },
  info: { gap: space.xs },
  featuredName: { ...typography.display },
  name: { ...typography.heading },
  meta: { ...typography.caption },
});
