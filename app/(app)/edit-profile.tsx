// Edit profile. Contract: docs/contracts/F5-1.md, section 4.2.
import Ionicons from '@expo/vector-icons/Ionicons';
import { usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../src/components/ui/Button';
import { TextField } from '../../src/components/ui/TextField';
import { FormError } from '../../src/features/auth/FormError';
import { textLength } from '../../src/features/community/validation';
import { BIO_MAX_LENGTH, SPORTS } from '../../src/features/onboarding/data';
import { SportTile } from '../../src/features/onboarding/SportTile';
import {
  ACHIEVEMENT_MAX,
  ACHIEVEMENTS_MAX,
  fetchOwnProfile,
  saveProfile,
  type OwnProfile,
  type ProfileDraft,
} from '../../src/features/profile/data';
import { backToProfile, ScreenHeader } from '../../src/features/profile/ScreenHeader';
import { validateProfile, type ProfileErrors } from '../../src/features/profile/validation';
import { decorative, Failed, Loading } from '../../src/features/search/parts';
import { colors, pressedOpacity, space, typography } from '../../src/theme';

type Result = Awaited<ReturnType<typeof fetchOwnProfile>>;

export default function EditProfileScreen() {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Result | null>(null);

  useEffect(() => {
    let cancelled = false;
    const apply = (next: Result) => {
      if (!cancelled) setResult(next);
    };
    void fetchOwnProfile().then(apply, () => apply({ profile: null, error: 'network' }));
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <ScreenHeader title="Edit profil" />
      {!result ? (
        <Loading label="Memuat profil" />
      ) : !result.profile ? (
        <Failed
          message="Profil belum bisa dimuat."
          onRetry={() => {
            setResult(null);
            setAttempt((n) => n + 1);
          }}
        />
      ) : (
        <Form profile={result.profile} />
      )}
    </SafeAreaView>
  );
}

// What would be saved, so added blank rows and stray spaces do not count as a change.
const snapshot = ({ displayName, bio, sports, achievements }: ProfileDraft) =>
  JSON.stringify([
    displayName.trim(),
    bio?.trim() ?? '',
    SPORTS.filter(({ id }) => sports.includes(id)).map(({ id }) => id),
    achievements.map((title) => title.trim()).filter(Boolean),
  ]);

type Input = ComponentRef<typeof TextInput>;

// Focusing also scrolls the field into view. The blur comes first because Android's Back closes the
// keyboard but leaves the field focused, and focusing a focused field does nothing.
function reveal(input: Input | null | undefined) {
  input?.blur();
  input?.focus();
}

function Form({ profile }: { profile: OwnProfile }) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [bio, setBio] = useState(profile.bio ?? '');
  const [sports, setSports] = useState(profile.sports);
  // The key keeps each input with its row when one above it is removed.
  const [rows, setRows] = useState(() =>
    profile.achievements.map((title, key) => ({ key, title })),
  );
  const nextKey = useRef(profile.achievements.length);
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [failure, setFailure] = useState<string>();
  const [saving, setSaving] = useState(false);
  // True once the screen may close without asking.
  const [done, setDone] = useState(false);
  // The ref blocks a second press that arrives before the saving state has rendered.
  const pending = useRef(false);
  const nameRef = useRef<Input>(null);
  const bioRef = useRef<Input>(null);
  const rowRefs = useRef(new Map<number, Input>());
  // Large text does not fit two tiles side by side on a 360dp phone.
  const singleColumn = useWindowDimensions().fontScale > 1.3;

  const draft = {
    displayName,
    bio,
    sports,
    achievements: rows.map((row) => row.title),
  };
  const dirty = snapshot(draft) !== snapshot(profile);

  // One guard for "Kembali", the Android back button and the swipe gesture.
  const allowRemove = usePreventRemove((dirty || saving) && !done, ({ repeat }) => {
    if (pending.current) return;
    Alert.alert('Buang perubahan?', undefined, [
      { text: 'Batal', style: 'cancel' },
      {
        text: 'Buang',
        style: 'destructive',
        onPress: () => {
          setDone(true);
          repeat();
        },
      },
    ]);
  });

  const save = async () => {
    if (pending.current) return;
    setFailure(undefined);
    const invalid = validateProfile(draft);
    setErrors(invalid);
    if (invalid.displayName) return reveal(nameRef.current);
    if (invalid.bio) return reveal(bioRef.current);
    if (invalid.achievementIndex !== undefined) {
      const row = rows[invalid.achievementIndex];
      return reveal(row && rowRefs.current.get(row.key));
    }
    pending.current = true;
    setSaving(true);
    const result = await saveProfile(draft).catch(() => ({
      error: 'network' as const,
    }));
    if (!result.error) {
      setDone(true);
      allowRemove();
      backToProfile();
      return;
    }
    pending.current = false;
    setSaving(false);
    setFailure(
      result.error === 'invalid'
        ? 'Profil belum tersimpan. Periksa kembali isiannya.'
        : 'Profil belum tersimpan. Coba lagi.',
    );
  };

  return (
    <KeyboardAvoidingView behavior="padding" style={styles.flex}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
        <View style={styles.username}>
          <Text style={styles.label}>@{profile.username}</Text>
          <Text style={styles.note}>Username tidak bisa diubah.</Text>
        </View>
        <TextField
          ref={nameRef}
          label="Nama tampilan"
          value={displayName}
          onChangeText={(value) => {
            setDisplayName(value);
            setErrors((current) => ({ ...current, displayName: undefined }));
          }}
          maxLength={50}
          editable={!saving}
          autoCapitalize="words"
          error={errors.displayName}
        />
        <View>
          {/* No maxLength: a long paste must not be cut off silently. */}
          <TextField
            ref={bioRef}
            label="Bio"
            placeholder="Ceritakan singkat tentang olahragamu"
            value={bio}
            onChangeText={(value) => {
              setBio(value);
              setErrors((current) => ({ ...current, bio: undefined }));
            }}
            multiline
            editable={!saving}
            autoCapitalize="sentences"
            accessibilityHint={`Maksimal ${BIO_MAX_LENGTH} karakter.`}
            error={errors.bio}
          />
          <Text style={[styles.note, styles.counter]}>
            {`${textLength(bio)}/${BIO_MAX_LENGTH}`}
          </Text>
        </View>

        <Text accessibilityRole="header" style={styles.section}>
          Olahraga favorit
        </Text>
        <View style={styles.grid}>
          {SPORTS.map(({ id, label }) => (
            <View
              key={id}
              style={[singleColumn ? styles.fullCell : styles.halfCell, saving && styles.pressed]}
            >
              <SportTile
                label={label}
                selected={sports.includes(id)}
                onPress={() => {
                  // A change made now would not be part of the save in flight.
                  if (pending.current) return;
                  setSports((current) =>
                    current.includes(id)
                      ? current.filter((sport) => sport !== id)
                      : [...current, id],
                  );
                }}
              />
            </View>
          ))}
        </View>

        <Text accessibilityRole="header" style={styles.section}>
          Pencapaian
        </Text>
        {rows.map((row, index) => (
          <View key={row.key} style={styles.row}>
            <View style={styles.flex}>
              <TextField
                ref={(input) => {
                  if (input) rowRefs.current.set(row.key, input);
                  else rowRefs.current.delete(row.key);
                }}
                label={`Pencapaian ${index + 1}`}
                placeholder="Contoh: JRF Marathon 2025 Finisher"
                value={row.title}
                onChangeText={(title) => {
                  setRows((current) =>
                    current.map((item) => (item.key === row.key ? { ...item, title } : item)),
                  );
                  setErrors((current) => ({
                    ...current,
                    achievements: undefined,
                  }));
                }}
                maxLength={ACHIEVEMENT_MAX}
                editable={!saving}
                autoCapitalize="sentences"
                error={errors.achievementIndex === index ? errors.achievements : undefined}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Hapus pencapaian ${index + 1}`}
              accessibilityState={{ disabled: saving }}
              disabled={saving}
              onPress={() => {
                setRows((current) => current.filter((item) => item.key !== row.key));
                // The indexes shift, so the old row error would point at the wrong field.
                setErrors(({ achievements: _title, achievementIndex: _index, ...rest }) => rest);
              }}
              style={({ pressed }) => [styles.remove, (pressed || saving) && styles.pressed]}
            >
              <Ionicons name="close" size={24} color={colors.text} {...decorative} />
            </Pressable>
          </View>
        ))}
        <Button
          label="Tambah pencapaian"
          variant="outline"
          disabled={saving || rows.length >= ACHIEVEMENTS_MAX}
          onPress={() => {
            const key = nextKey.current++;
            setRows((current) => [...current, { key, title: '' }]);
          }}
        />
        {rows.length >= ACHIEVEMENTS_MAX && (
          <Text accessibilityLiveRegion="polite" style={styles.note}>
            Maksimal {ACHIEVEMENTS_MAX} pencapaian.
          </Text>
        )}

        <FormError message={failure} />
        <Button label="Simpan" loading={saving} onPress={() => void save()} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  body: { padding: space.xl, gap: space.lg },
  username: { gap: space.xs },
  label: { ...typography.label, color: colors.text },
  note: { ...typography.caption, color: colors.textMuted },
  counter: { textAlign: 'right', marginTop: space.xs },
  section: { ...typography.heading, color: colors.text, marginTop: space.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  halfCell: { flexBasis: '45%', flexGrow: 1 },
  fullCell: { flexBasis: '100%' },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  // Level with the input, below its label.
  remove: {
    minWidth: 44,
    minHeight: 44,
    marginTop: space.xxxl,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: pressedOpacity },
});
