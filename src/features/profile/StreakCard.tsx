// Streak card on the own profile. Contract: docs/contracts/F5-2.md, section 4.1.
import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';

import { Card } from '../../components/ui/Card';
import { colors, space, typography } from '../../theme';
import { decorative } from '../search/parts';
import type { Streak } from './data';

export function StreakCard({ streak: { days, activeToday } }: { streak: Streak }) {
  const status = activeToday
    ? 'Hari ini sudah tercatat.'
    : days > 0
      ? 'Belum ada utas, story, atau olahraga hari ini. Posting atau sinkronkan latihan sebelum hari berganti pukul 00.00 WIB.'
      : 'Posting utas, story, atau sinkronkan olahraga hari ini untuk memulai streak.';

  return (
    // One element, so a screen reader speaks a single sentence.
    <View accessible accessibilityLabel={`Streak ${days} hari. ${status}`}>
      <Card style={styles.card}>
        <View style={styles.titleRow}>
          <Ionicons name="flame-outline" size={20} color={colors.text} {...decorative} />
          <Text style={styles.title}>Streak</Text>
        </View>
        <Text style={styles.days}>{`${days} hari`}</Text>
        <Text style={styles.status}>{status}</Text>
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.xs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { ...typography.sectionTitle, color: colors.text, flexShrink: 1 },
  days: { ...typography.display, color: colors.text },
  status: { ...typography.body, color: colors.textMuted },
});
