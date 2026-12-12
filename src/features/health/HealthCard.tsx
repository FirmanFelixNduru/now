// Smartwatch card on the own profile. Contract: docs/contracts/F5-3.md, section 3.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Card } from '../../components/ui/Card';
import { colors, space, typography } from '../../theme';
import { decorative } from '../search/parts';
import { health, type HealthDay } from './data';

const SAMPLE_NOTE = 'Data contoh. Smartwatch belum terhubung.';
// In the order of Date.getDay().
const DAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const CHART_HEIGHT = 96;

const thousands = (value: number) => `${(value / 1000).toFixed(1).replace('.', ',')}rb`;

export function HealthCard() {
  const [day, setDay] = useState<HealthDay | null>(null);

  useEffect(() => {
    let cancelled = false;
    // A failed read leaves the card out; F7 designs the error state with the real provider.
    void health.today().then(
      (next) => {
        if (!cancelled) setDay(next);
      },
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, []);

  if (!day) return null;

  const stats = [
    { value: day.steps.toLocaleString('id-ID'), label: 'Langkah' },
    { value: String(day.calories), label: 'Kalori (kkal)' },
    { value: String(day.exerciseMinutes), label: 'Exercise (menit)' },
  ];
  const summary = stats.map(({ value, label }) => `${label} ${value}`).join(', ');
  const todayIndex = new Date().getDay();
  const last = day.weekSteps.length - 1;
  const max = Math.max(...day.weekSteps, 1);
  const bars = day.weekSteps.map((steps, index) => ({
    steps,
    isToday: index === last,
    name: DAYS[(todayIndex - (last - index) + 7) % 7]!,
  }));
  const week = bars
    .map(({ steps, isToday, name }) => `${isToday ? 'hari ini' : name} ${steps.toLocaleString('id-ID')}`)
    .join(', ');
  const note = health.isSample ? SAMPLE_NOTE : '';

  return (
    // One element, so a screen reader speaks a single sentence.
    <View accessible accessibilityLabel={`Aktivitas hari ini. ${summary}. Langkah 7 hari terakhir: ${week}. ${note}`.trim()}>
      <Card style={styles.card}>
        <View style={styles.titleRow}>
          <Ionicons name="watch-outline" size={20} color={colors.text} {...decorative} />
          <Text style={styles.title}>Aktivitas hari ini</Text>
        </View>
        <View style={styles.stats}>
          {stats.map(({ value, label }) => (
            <View key={label} style={styles.stat}>
              <Text style={styles.value}>{value}</Text>
              <Text style={styles.muted}>{label}</Text>
            </View>
          ))}
        </View>
        <Text style={styles.muted}>Langkah 7 hari terakhir</Text>
        <View style={styles.chart}>
          {bars.map(({ steps, isToday, name }) => (
            <View key={name} style={styles.column}>
              <Text numberOfLines={1} adjustsFontSizeToFit style={styles.muted}>
                {thousands(steps)}
              </Text>
              <View style={styles.track}>
                <View
                  style={[
                    styles.bar,
                    isToday && styles.barToday,
                    { height: (steps / max) * CHART_HEIGHT },
                  ]}
                />
              </View>
              {/* Today is also bold, so it does not rely on the bar's shade alone. */}
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                style={[styles.muted, isToday && styles.today]}
              >
                {name.slice(0, 3)}
              </Text>
            </View>
          ))}
        </View>
        {note !== '' && <Text style={styles.muted}>{note}</Text>}
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { ...typography.sectionTitle, color: colors.text, flexShrink: 1 },
  // Wraps under large system fonts instead of squeezing the numbers.
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  stat: { flexGrow: 1 },
  value: { ...typography.title, color: colors.text },
  muted: { ...typography.caption, color: colors.textMuted },
  chart: { flexDirection: 'row', gap: space.xs },
  column: { flex: 1, alignItems: 'center', gap: space.xs },
  track: { height: CHART_HEIGHT, alignSelf: 'stretch', justifyContent: 'flex-end' },
  bar: { borderRadius: space.xs, backgroundColor: colors.textMuted },
  barToday: { backgroundColor: colors.text },
  today: { color: colors.text, fontWeight: '700' },
});
