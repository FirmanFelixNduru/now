import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AccountLabels, type AccountLabelKind } from '../src/components/ui/AccountLabels';
import { Avatar } from '../src/components/ui/Avatar';
import { Button } from '../src/components/ui/Button';
import { Card } from '../src/components/ui/Card';
import { Chip } from '../src/components/ui/Chip';
import { TextField } from '../src/components/ui/TextField';
import { cardGradients, colors, space, typography } from '../src/theme';

// Temporary component gallery for testing F0-2 on a real phone.
// Remove it when the bottom navigation replaces this screen (F0-3).

const noop = () => {};
const SPORTS = ['Lari', 'Gym', 'Yoga'];
const LABELS: { name: string; labels: AccountLabelKind[] }[] = [
  { name: 'Raka', labels: ['coach'] },
  { name: 'Sari', labels: ['partner'] },
  { name: 'Bima', labels: ['coach', 'partner'] },
];
const PROFILE_TONES = ['terracotta', 'mauve', 'teal', 'mustard', 'brick'] as const;

export default function Index() {
  const [sport, setSport] = useState('Lari');
  const featured = cardGradients.instructorFeatured;
  const instructor = cardGradients.instructor;

  return (
    <SafeAreaView style={styles.screen}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <Text accessibilityRole="header" style={styles.title}>
          now
        </Text>

        <Text style={styles.heading}>Tombol</Text>
        <Button label="Masuk" onPress={noop} />
        <Button label="Daftar" variant="secondary" onPress={noop} />
        <Button label="Nonaktif" disabled onPress={noop} />
        <Button label="Memuat" loading onPress={noop} />

        <Text style={styles.heading}>Isian</Text>
        <TextField label="Nama" placeholder="Nama kamu" />
        <TextField label="Email" placeholder="nama@contoh.com" error="Email belum diisi" />

        <Text style={styles.heading}>Chip</Text>
        <View style={styles.row}>
          {SPORTS.map((item) => (
            <Chip key={item} label={item} selected={sport === item} onPress={() => setSport(item)} />
          ))}
        </View>

        <Text style={styles.heading}>Avatar</Text>
        <View style={styles.row}>
          <Avatar name="Raka Pratama" size={32} />
          <Avatar name="Raka Pratama" />
          <Avatar name="Raka Pratama" size={80} />
          <Avatar name="Raka Pratama" uri="https://invalid.invalid/foto.jpg" />
        </View>

        <Text style={styles.heading}>Label akun</Text>
        {LABELS.map(({ name, labels }) => (
          <View key={name} style={styles.row}>
            <Text style={styles.body}>{name}</Text>
            <AccountLabels labels={labels} />
          </View>
        ))}

        <Text style={styles.heading}>Kartu</Text>
        <Card>
          <Text style={styles.body}>Kartu netral</Text>
        </Card>
        <Card tone="instructorFeatured" style={styles.cardContent}>
          <Text style={[typography.title, { color: featured.text }]}>Raka Pratama</Text>
          <AccountLabels labels={['coach']} />
          <Text style={[typography.label, { color: featured.textMuted }]}>
            Lari · Sertifikasi Pelatih Lari Level 1
          </Text>
        </Card>
        <View style={styles.grid}>
          {[
            ['Sari Wulandari', 'Yoga'],
            ['Bima Nugroho', 'Gym'],
          ].map(([name, text]) => (
            <Card key={name} tone="instructor" style={styles.gridItem}>
              <Text style={[typography.heading, { color: instructor.text }]}>{name}</Text>
              <Text style={[typography.label, { color: instructor.textMuted }]}>{text}</Text>
            </Card>
          ))}
        </View>
        {PROFILE_TONES.map((tone) => (
          <Card key={tone} tone={tone}>
            <Text style={[typography.heading, { color: cardGradients[tone].text }]}>Sari Wulandari</Text>
            <Text style={[typography.label, { color: cardGradients[tone].textMuted }]}>
              1.240 pengikut
            </Text>
          </Card>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: {
    paddingHorizontal: space.xl,
    paddingTop: space.lg,
    paddingBottom: space.huge,
    gap: space.md,
  },
  title: { ...typography.display, color: colors.text },
  heading: { ...typography.heading, color: colors.text, marginTop: space.lg },
  body: { ...typography.body, color: colors.text },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  cardContent: { gap: space.sm, alignItems: 'flex-start' },
  grid: { flexDirection: 'row', gap: space.md },
  gridItem: { flex: 1 },
});
