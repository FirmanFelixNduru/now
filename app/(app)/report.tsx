// Laporkan konten. Contract: docs/contracts/F3-4.md, section 6.2.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../src/components/ui/Button';
import { currentUserId } from '../../src/features/auth/session';
import {
  fetchContentAuthor,
  REPORT_REASONS,
  reportContent,
  type ContentAuthor,
  type ReportKind,
  type ReportReason,
  type SafetyError,
} from '../../src/features/safety/data';
import { KIND_NOUN, useBlock } from '../../src/features/safety/menu';
import { UUID } from '../../src/lib/uuid';
import { colors, pressedOpacity, space, typography } from '../../src/theme';

// A direct deep link has no history to go back to.
const close = () => (router.canGoBack() ? router.back() : router.replace('/community'));

const ERRORS: Record<SafetyError, string> = {
  not_found: 'Konten ini sudah tidak tersedia.',
  limited: 'Kamu sudah mengirim banyak laporan hari ini. Coba lagi besok.',
  network: 'Laporan belum terkirim. Coba lagi.',
  invalid: 'Laporan belum terkirim. Coba lagi.',
};

const isKind = (value: unknown): value is ReportKind =>
  value === 'post' || value === 'reply' || value === 'story';

export default function ReportScreen() {
  const { kind, id } = useLocalSearchParams<{ kind?: string; id?: string }>();
  // Loaded after the report is sent; null hides the block button.
  const [author, setAuthor] = useState<ContentAuthor | null>(null);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<SafetyError | null>(null);
  // The ref blocks a second press that arrives before the sending state has rendered.
  const pending = useRef(false);
  const block = useBlock(() => router.dismissTo('/community'));

  if (!isKind(kind) || typeof id !== 'string' || !UUID.test(id)) {
    return (
      <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
        <View style={styles.body}>
          <Text style={styles.text}>Konten tidak ditemukan.</Text>
          <Button label="Tutup" variant="secondary" onPress={close} />
        </View>
      </SafeAreaView>
    );
  }

  const send = async () => {
    if (pending.current || !reason) return;
    pending.current = true;
    setSending(true);
    setError(null);
    const result = await reportContent(kind, id, reason).catch(() => null);
    pending.current = false;
    setSending(false);
    if (!result || result.error) {
      setError(result?.error ?? 'network');
      return;
    }
    setSent(true);
    setAuthor(await fetchContentAuthor(kind, id).catch(() => null));
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.body}>
        <Text accessibilityRole="header" style={styles.title}>
          Laporkan {KIND_NOUN[kind]}
        </Text>
        {sent ? (
          <>
            <Text accessibilityLiveRegion="polite" style={styles.text}>
              Laporan terkirim. Terima kasih, admin akan meninjaunya.
            </Text>
            {author && author.userId !== currentUserId() ? (
              <Button
                label={`Blokir ${author.username}`}
                variant="outline"
                onPress={() => block(author.username, author.userId)}
              />
            ) : null}
            <Button label="Selesai" onPress={close} />
          </>
        ) : (
          <>
            <View accessibilityRole="radiogroup">
              {REPORT_REASONS.map((item) => {
                const checked = reason === item.reason;
                return (
                  <Pressable
                    key={item.reason}
                    accessibilityRole="radio"
                    accessibilityState={{ checked, disabled: sending }}
                    disabled={sending}
                    onPress={() => setReason(item.reason)}
                    style={({ pressed }) => [styles.option, pressed && styles.pressed]}
                  >
                    <Ionicons
                      name={checked ? 'radio-button-on' : 'radio-button-off'}
                      size={24}
                      color={colors.text}
                      accessible={false}
                      importantForAccessibility="no"
                    />
                    <Text style={[styles.text, styles.optionText]}>{item.label}</Text>
                  </Pressable>
                );
              })}
            </View>
            {error && (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                {ERRORS[error]}
              </Text>
            )}
            <Button
              label="Kirim laporan"
              disabled={!reason}
              loading={sending}
              onPress={() => void send()}
            />
            <Button label="Batal" variant="outline" onPress={close} />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  body: { padding: space.xl, gap: space.md },
  title: { ...typography.title, fontWeight: '800', color: colors.text },
  text: { ...typography.body, color: colors.text },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 48 },
  optionText: { flex: 1 },
  pressed: { opacity: pressedOpacity },
});
