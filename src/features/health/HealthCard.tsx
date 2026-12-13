import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { colors, space, typography } from '../../theme';
import { currentSessionVersion } from '../auth/session';
import { decorative } from '../search/parts';
import { connectHealth, disconnectHealth, refreshHealth, syncHealth, useHealth } from './data';
import type { HealthRow } from './provider';

const DAYS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const CHART_HEIGHT = 96;
const copy = {
  loading: 'Memeriksa sambungan Health Connect.',
  disconnected: 'Hubungkan Health Connect untuk ringkasan aktivitas pribadi.',
  unsupported: 'Health Connect hanya tersedia di build Android yang mendukungnya.',
  unavailable: 'Health Connect belum tersedia atau perlu diperbarui di perangkat ini.',
  denied: 'Izin baca Health Connect belum lengkap.',
  connected: 'Terhubung ke Health Connect.',
  pending: 'Sambungan dihentikan di aplikasi. Tunggu konfirmasi server atau coba lagi.',
  error: 'Health Connect belum bisa diperbarui. Coba lagi.',
};

function HealthActions({ view, settings, onChange }: {
  view: ReturnType<typeof useHealth>;
  settings?: boolean;
  onChange?: () => void;
}) {
  const session = currentSessionVersion();
  const { status, busy } = view;
  const done = (operation: () => Promise<boolean>) => {
    if (currentSessionVersion() !== session) return;
    void operation().then((ok) => {
      if (ok && currentSessionVersion() === session) onChange?.();
    });
  };
  const consent = () => Alert.alert(
    'Hubungkan Health Connect',
    'Dengan persetujuanmu, now membaca langkah, kalori total, dan sesi olahraga untuk ringkasan Profil pribadi dan streak. Ringkasan tersimpan privat dan dapat dihapus di Pengaturan.',
    [
      { text: 'Batal', style: 'cancel' },
      { text: 'Kebijakan privasi', onPress: () => {
        if (currentSessionVersion() === session) router.push('/privacy');
      } },
      { text: 'Setuju dan lanjut', onPress: () => done(connectHealth) },
    ],
  );
  const disconnect = (connected: boolean) => Alert.alert(
    connected ? 'Putuskan sambungan?' : 'Hapus ringkasan kesehatan?',
    connected
      ? 'Pembacaan berhenti di perangkat ini. Kamu bisa menyimpan atau menghapus ringkasan di server. Izin sistem dikelola di pengaturan Health Connect.'
      : 'Ringkasan di server dan kontribusinya pada streak akan terhapus. Data Health Connect di perangkat tetap ada.',
    [
      { text: 'Batal', style: 'cancel' },
      ...(connected ? [{ text: 'Simpan ringkasan', onPress: () => done(() => disconnectHealth(false)) }] : []),
      { text: 'Hapus ringkasan', style: 'destructive', onPress: () => done(() => disconnectHealth(true)) },
    ],
  );

  return (
    <>
      <Text accessibilityLiveRegion="polite" style={styles.muted}>{busy && status === 'connected' ? 'Menyinkronkan aktivitas…' : copy[status]}</Text>
      {(status === 'disconnected' || status === 'denied') && (
        <Button label="Hubungkan Health Connect" variant="secondary" onPress={consent} disabled={busy} />
      )}
      {status === 'connected' && (
        <Button label="Sinkronkan Health Connect" variant="secondary" loading={busy} onPress={() => done(syncHealth)} />
      )}
      {(status === 'error' || status === 'pending') && (
        <Button label="Coba lagi Health Connect" variant="secondary" loading={busy}
          onPress={() => { if (currentSessionVersion() === session) void refreshHealth(); }} />
      )}
      {settings && (view.canDisconnect || status === 'connected') && (
        <Button label="Putuskan sambungan" variant="secondary" onPress={() => disconnect(true)} />
      )}
      {settings && !view.canDisconnect && status !== 'connected' && status !== 'loading' && status !== 'pending' && (
        <Button label="Hapus ringkasan kesehatan" variant="secondary" disabled={busy} onPress={() => disconnect(false)} />
      )}
    </>
  );
}

export function HealthSettingsSection() {
  const view = useHealth();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.title}>Smartwatch &amp; Health Connect</Text>
      <HealthActions view={view} settings />
    </View>
  );
}

export function HealthCard({ onChange }: { onChange?: () => void }) {
  const view = useHealth();
  const days = view.days;
  const day = days && view.rows.find((row) => row.day === days[6]);
  return (
    <Card style={styles.card}>
      <View style={styles.titleRow}>
        <Ionicons name="watch-outline" size={20} color={colors.text} {...decorative} />
        <Text accessibilityRole="header" style={styles.title}>Aktivitas hari ini</Text>
      </View>
      {view.status === 'connected' && day && days && <HealthChart today={day} rows={view.rows} days={days} />}
      {view.status === 'connected' && !day && <Text style={styles.muted}>Belum ada ringkasan hari ini.</Text>}
      <HealthActions view={view} onChange={onChange} />
    </Card>
  );
}

function HealthChart({ today, rows, days }: { today: HealthRow; rows: HealthRow[]; days: string[] }) {
  const stats = [
    [today.steps, 'Langkah'], [today.calories, 'Kalori (kkal)'],
    [today.exercise_minutes, 'Olahraga (menit)'], [today.exercise_sessions, 'Sesi olahraga'],
  ] as const;
  const bars = days.map((day) => ({
    name: DAYS[new Date(day + 'T00:00:00Z').getUTCDay()]!,
    steps: rows.find((row) => row.day === day)?.steps ?? null,
  }));
  const max = Math.max(1, ...bars.map(({ steps }) => steps ?? 0));
  const value = (steps: number | null) => steps === null ? 'belum ada' : steps.toLocaleString('id-ID');
  return (
    <View accessible accessibilityLabel={
      stats.map(([amount, label]) => label + ' ' + value(amount)).join(', ') +
      '. Langkah 7 hari terakhir. ' + bars.map(({ name, steps }) => name + ' ' + value(steps)).join(', ')
    }>
      <View style={styles.stats}>
        {stats.map(([amount, label]) => (
          <View key={label} style={styles.stat}>
            <Text style={styles.value}>{value(amount)}</Text><Text style={styles.muted}>{label}</Text>
          </View>
        ))}
      </View>
      <Text style={styles.muted}>Langkah 7 hari terakhir</Text>
      <View style={styles.chart}>
        {bars.map(({ name, steps }, index) => (
          <View key={name} style={styles.column}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.muted}>{steps === null ? '–' : value(steps)}</Text>
            <View style={styles.track}>
              <View style={[styles.bar, index === 6 && styles.last, { height: ((steps ?? 0) / max) * CHART_HEIGHT }]} />
            </View>
            <Text numberOfLines={1} adjustsFontSizeToFit style={styles.muted}>{name}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.sm },
  section: { gap: space.sm },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  title: { ...typography.sectionTitle, color: colors.text, flexShrink: 1 },
  stats: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  stat: { flexGrow: 1 },
  value: { ...typography.title, color: colors.text },
  muted: { ...typography.caption, color: colors.textMuted },
  chart: { flexDirection: 'row', gap: space.xs },
  column: { flex: 1, alignItems: 'center', gap: space.xs },
  track: { height: CHART_HEIGHT, alignSelf: 'stretch', justifyContent: 'flex-end' },
  bar: { borderRadius: space.xs, backgroundColor: colors.textMuted },
  last: { backgroundColor: colors.text },
});
