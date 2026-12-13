// Delete account screen (two-step explicit confirmation). Contract: docs/contracts/F8-1.md, section 5.3.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, usePreventRemove } from 'expo-router';
import { useRef, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../src/components/ui/Button';
import { Card } from '../../src/components/ui/Card';
import { TextField } from '../../src/components/ui/TextField';
import {
  DELETE_CONFIRM_WORD,
  deleteMyAccount,
  isDeleteConfirmationValid,
  type DeleteAccountError,
} from '../../src/features/auth/deleteAccount';
import { currentSessionVersion, currentUserId } from '../../src/features/auth/session';
import { ScreenHeader } from '../../src/features/profile/ScreenHeader';
import { decorative } from '../../src/features/search/parts';
import { colors, space, typography } from '../../src/theme';

const DELETED_ITEMS = [
  'Akun, profil, bio, olahraga favorit, pencapaian, dan data personalisasi.',
  'Semua utas, balasan, suka, story, pengikut/mengikuti, daftar blokir, notifikasi, dan pengaturan notifikasi.',
  'Semua pesan pribadi (DM) di kedua sisi (hilang untukmu dan lawan bicara).',
  'Semua foto dan video yang pernah kamu unggah.',
] as const;

const ERROR_MESSAGES: Record<Exclude<DeleteAccountError, 'unauthenticated'>, string> = {
  network: 'Akun belum bisa dihapus. Coba lagi.',
  forbidden: 'Akun belum bisa dihapus. Coba lagi.',
  timeout: 'Penghapusan akun habis waktu. Akunmu masih aktif. Coba lagi.',
  uncertain: 'Status penghapusan akun belum bisa dipastikan. Periksa jaringan lalu coba lagi.',
};

const backToSettings = () =>
  router.canGoBack() ? router.back() : router.replace('/settings');

export default function DeleteAccountScreen() {
  const [confirmText, setConfirmText] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const pendingRef = useRef(false);

  const canConfirm = isDeleteConfirmationValid(confirmText);

  // Prevent leaving the screen via hardware back / swipe while deletion is in flight.
  usePreventRemove(deleting, () => {});

  const editConfirm = (value: string) => {
    // Ignore edits while deleting instead of disabling the TextInput (Android focus quirk).
    if (deleting) return;
    setConfirmText(value);
    setErrorMessage(null);
  };

  const performDelete = async () => {
    if (pendingRef.current) return;
    const uid = currentUserId();
    const session = currentSessionVersion();
    if (!uid) return;

    pendingRef.current = true;
    setDeleting(true);
    setErrorMessage(null);

    let result;
    try {
      result = await deleteMyAccount(uid);
    } catch {
      result = { deleted: false, error: 'network' as const };
    }

    if (currentSessionVersion() !== session || currentUserId() !== uid) {
      pendingRef.current = false;
      setDeleting(false);
      return;
    }

    if (result.deleted) {
      // The route guard in app/_layout.tsx moves to /login once signOut completes.
      pendingRef.current = false;
      setDeleting(false);
      return;
    }

    pendingRef.current = false;
    setDeleting(false);
    if (result.error && result.error !== 'unauthenticated') {
      setErrorMessage(ERROR_MESSAGES[result.error]);
    }
  };

  const askFinalConfirmation = () => {
    if (!canConfirm || pendingRef.current) return;
    Alert.alert(
      'Hapus akun secara permanen?',
      'Semua data akun, utas, story, dan pesan pribadimu di kedua sisi akan dihapus dan tidak bisa dikembalikan.',
      [
        { text: 'Batal', style: 'cancel' },
        { text: 'Hapus permanen', style: 'destructive', onPress: () => void performDelete() },
      ],
    );
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <ScreenHeader
        title="Hapus akun"
        onBack={() => {
          if (!deleting) backToSettings();
        }}
        backDisabled={deleting}
      />
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
          <Card tone="surface" style={styles.impactCard}>
            <View style={styles.cardHeader}>
              <Ionicons name="warning-outline" size={22} color={colors.text} {...decorative} />
              <Text accessibilityRole="header" style={styles.cardTitle}>
                Yang akan dihapus permanen
              </Text>
            </View>
            <View style={styles.bulletList}>
              {DELETED_ITEMS.map((item) => (
                <View key={item} style={styles.bulletRow}>
                  <Text style={styles.bulletDot} {...decorative}>
                    •
                  </Text>
                  <Text style={styles.bulletText}>{item}</Text>
                </View>
              ))}
            </View>
          </Card>

          <View style={styles.noteSection}>
            <Text accessibilityRole="header" style={styles.noteTitle}>
              Yang tetap disimpan untuk moderasi
            </Text>
            <Text style={styles.noteBody}>
              Salinan bukti profil pada laporan akun yang pernah masuk tetap disimpan untuk
              pemeriksaan admin hingga laporan ditangani.
            </Text>
          </View>

          <Text style={styles.irreversible}>Tindakan ini tidak dapat dibatalkan.</Text>

          <TextField
            label={`Ketik ${DELETE_CONFIRM_WORD} untuk konfirmasi`}
            placeholder={DELETE_CONFIRM_WORD}
            value={confirmText}
            onChangeText={editConfirm}
            autoCapitalize="characters"
            autoCorrect={false}
            autoComplete="off"
            textContentType="none"
            importantForAutofill="no"
            returnKeyType="done"
            submitBehavior="submit"
            onSubmitEditing={askFinalConfirmation}
          />

          {deleting ? (
            <Text accessibilityLiveRegion="polite" style={styles.statusText}>
              Menghapus akun…
            </Text>
          ) : null}

          {errorMessage ? (
            <View style={styles.errorRow}>
              <Ionicons
                name="alert-circle-outline"
                size={20}
                color={colors.text}
                {...decorative}
              />
              <Text accessibilityLiveRegion="polite" style={styles.errorText}>
                {errorMessage}
              </Text>
            </View>
          ) : null}

          <View style={styles.actions}>
            <Button
              label="Hapus akun secara permanen"
              variant="primary"
              disabled={!canConfirm}
              loading={deleting}
              onPress={askFinalConfirmation}
            />
            <Button
              label="Batal"
              variant="secondary"
              disabled={deleting}
              onPress={backToSettings}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: {
    paddingHorizontal: space.xl,
    paddingTop: space.lg,
    paddingBottom: space.xxl,
    gap: space.lg,
  },
  impactCard: {
    gap: space.md,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  cardTitle: {
    ...typography.heading,
    color: colors.text,
    flexShrink: 1,
  },
  bulletList: {
    gap: space.sm,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  bulletDot: {
    ...typography.body,
    color: colors.text,
  },
  bulletText: {
    ...typography.body,
    color: colors.text,
    flex: 1,
  },
  noteSection: {
    gap: space.xs,
  },
  noteTitle: {
    ...typography.label,
    color: colors.text,
  },
  noteBody: {
    ...typography.body,
    color: colors.textMuted,
  },
  irreversible: {
    ...typography.label,
    color: colors.text,
  },
  statusText: {
    ...typography.caption,
    color: colors.textMuted,
  },
  errorRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  errorText: {
    ...typography.body,
    color: colors.text,
    flex: 1,
  },
  actions: {
    gap: space.md,
    paddingTop: space.sm,
  },
});
