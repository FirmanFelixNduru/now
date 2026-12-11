// The three onboarding steps. Contract: docs/contracts/F1-2.md, sections 4.4-4.6.
import { Alert, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { Button } from '../../components/ui/Button';
import { Chip } from '../../components/ui/Chip';
import { TextField } from '../../components/ui/TextField';
import { colors, radius, space, typography } from '../../theme';
import {
  AGE_RANGES,
  BIO_MAX_LENGTH,
  GOALS,
  SPORTS,
  TOPICS,
  type OnboardingAnswers,
} from './data';
import { SportTile } from './SportTile';

// What the screen holds while editing: the bio is the raw input text.
export type OnboardingDraft = Omit<OnboardingAnswers, 'bio'> & { bio: string };

type StepProps = {
  value: OnboardingDraft;
  onChange: (patch: Partial<OnboardingDraft>) => void;
};

// Walking the option list keeps the result in list order and free of duplicates.
function toggle<Id extends string>(options: readonly { id: Id }[], selected: Id[], id: Id): Id[] {
  return options
    .map((option) => option.id)
    .filter((option) => selected.includes(option) !== (option === id));
}

function ChipGroup<Id extends string>({
  options,
  selected,
  onToggle,
}: {
  options: readonly { id: Id; label: string }[];
  selected: readonly Id[];
  onToggle: (id: Id) => void;
}) {
  return (
    <View style={styles.chips}>
      {options.map(({ id, label }) => (
        <Chip
          key={id}
          label={label}
          selected={selected.includes(id)}
          onPress={() => onToggle(id)}
        />
      ))}
    </View>
  );
}

export function ProfileStep({ value, onChange }: StepProps) {
  return (
    <View style={styles.profile}>
      <View style={styles.photoRow}>
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          style={styles.photo}
        />
        <Button
          label="Pilih foto"
          variant="secondary"
          onPress={() =>
            Alert.alert('Pilih foto', 'Foto profil bisa dipilih setelah akun tersambung ke server.')
          }
        />
      </View>
      <View>
        <TextField
          label="Bio"
          placeholder="Ceritakan singkat tentang olahragamu"
          value={value.bio}
          onChangeText={(bio) => onChange({ bio })}
          multiline
          maxLength={BIO_MAX_LENGTH}
          accessibilityHint={`Maksimal ${BIO_MAX_LENGTH} karakter.`}
          autoCapitalize="sentences"
        />
        <Text style={styles.counter}>{`${value.bio.length}/${BIO_MAX_LENGTH}`}</Text>
      </View>
      <View>
        <Text style={styles.groupLabel}>Rentang usia</Text>
        <Text style={styles.privacy}>Hanya kamu yang bisa melihatnya.</Text>
        <ChipGroup
          options={AGE_RANGES}
          selected={value.ageRange ? [value.ageRange] : []}
          onToggle={(id) => onChange({ ageRange: value.ageRange === id ? null : id })}
        />
      </View>
    </View>
  );
}

export function SportsStep({ value, onChange }: StepProps) {
  // Large text does not fit two tiles side by side on a 360dp phone.
  const singleColumn = useWindowDimensions().fontScale > 1.3;

  return (
    <View>
      <Text style={styles.subtitle}>Pilih aktivitas yang kamu suka.</Text>
      <View style={styles.grid}>
        {SPORTS.map(({ id, label }) => (
          <View key={id} style={singleColumn ? styles.fullCell : styles.halfCell}>
            <SportTile
              label={label}
              selected={value.sports.includes(id)}
              onPress={() => onChange({ sports: toggle(SPORTS, value.sports, id) })}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

export function InterestsStep({ value, onChange }: StepProps) {
  return (
    <View>
      <Text style={styles.subtitle}>Hanya kamu yang bisa melihatnya.</Text>
      <ChipGroup
        options={GOALS}
        selected={value.goals}
        onToggle={(id) => onChange({ goals: toggle(GOALS, value.goals, id) })}
      />
      <Text accessibilityRole="header" style={styles.topicsTitle}>
        Topik yang diminati
      </Text>
      <ChipGroup
        options={TOPICS}
        selected={value.topics}
        onToggle={(id) => onChange({ topics: toggle(TOPICS, value.topics, id) })}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  profile: { marginTop: space.xxl, gap: space.xxl },
  photoRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.lg },
  photo: {
    width: 72,
    height: 72,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  counter: {
    ...typography.caption,
    color: colors.textMuted,
    textAlign: 'right',
    marginTop: space.xs,
  },
  groupLabel: { ...typography.label, color: colors.text },
  privacy: {
    ...typography.caption,
    color: colors.textMuted,
    marginTop: space.xs,
    marginBottom: space.md,
  },
  subtitle: {
    ...typography.body,
    color: colors.textMuted,
    marginTop: space.sm,
    marginBottom: space.xxl,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  halfCell: { flexBasis: '45%', flexGrow: 1 },
  fullCell: { flexBasis: '100%' },
  topicsTitle: {
    ...typography.title,
    color: colors.text,
    marginTop: space.huge,
    marginBottom: space.lg,
  },
});
