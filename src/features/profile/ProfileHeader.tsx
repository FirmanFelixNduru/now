// Identity block shared by the Profile tab and another account's profile (F5-1, section 4).
import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';

import { AccountLabels } from '../../components/ui/AccountLabels';
import { Avatar } from '../../components/ui/Avatar';
import { colors, space, typography } from '../../theme';
import type { UserProfile } from '../search/data';
import { decorative, sportNames } from '../search/parts';

type ProfileHeaderProps = {
  profile: Pick<UserProfile, 'username' | 'displayName' | 'labels' | 'sports' | 'bio'>;
  achievements: string[];
  // Only shown on the own profile.
  counts?: { followers: number; following: number };
};

export function ProfileHeader({ profile, achievements, counts }: ProfileHeaderProps) {
  const sports = sportNames(profile.sports);
  return (
    <View style={styles.header}>
      <Avatar name={profile.displayName} size={80} />
      <View style={styles.identity}>
        <Text style={styles.name}>{profile.displayName}</Text>
        <Text style={styles.muted}>@{profile.username}</Text>
        <AccountLabels labels={profile.labels} />
      </View>
      {counts && (
        <Text style={styles.body}>
          {`${counts.followers} pengikut · ${counts.following} mengikuti`}
        </Text>
      )}
      {profile.bio !== null && <Text style={styles.body}>{profile.bio}</Text>}
      {sports !== '' && <Text style={styles.body}>Olahraga favorit: {sports}</Text>}
      {achievements.length > 0 && (
        <View style={styles.achievements}>
          <Text accessibilityRole="header" style={styles.section}>
            Pencapaian
          </Text>
          {achievements.map((title, index) => (
            <View key={index} style={styles.achievement}>
              <Ionicons
                name="trophy-outline"
                size={typography.body.fontSize}
                color={colors.text}
                {...decorative}
              />
              <Text style={[styles.body, styles.flex]}>{title}</Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  header: { gap: space.lg },
  identity: { gap: space.xs },
  name: { ...typography.title, color: colors.text },
  muted: { ...typography.body, color: colors.textMuted },
  body: { ...typography.body, color: colors.text },
  achievements: { gap: space.sm },
  section: { ...typography.sectionTitle, color: colors.text },
  achievement: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  flex: { flex: 1 },
});
