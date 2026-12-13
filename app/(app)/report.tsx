// Laporkan konten. Contract: docs/contracts/F3-4.md, section 6.2.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../src/components/ui/Button';
import { currentSessionVersion, currentUserId, useSessionVersion } from '../../src/features/auth/session';
import {
  blockUser,
  fetchContentAuthor,
  fetchReportTarget,
  REPORT_REASONS,
  reportContent,
  type ContentAuthor,
  type ReportKind,
  type ReportReason,
  type SafetyError,
} from '../../src/features/safety/data';
import { KIND_NOUN, useBlock } from '../../src/features/safety/menu';
import { Failed, Loading } from '../../src/features/search/parts';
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
  value === 'post' ||
  value === 'reply' ||
  value === 'story' ||
  value === 'message' ||
  value === 'profile';

export default function ReportScreen() {
  const session = useSessionVersion();
  return <ReportForm key={session} session={session} />;
}

function ReportForm({ session }: { session: number }) {
  const { kind, id, then } = useLocalSearchParams<{ kind?: string; id?: string; then?: string }>();
  // Only messages; the block still needs a press on the button that says so.
  const thenBlock = kind === 'message' && then === 'block';
  // Loaded after the report is sent; null hides the block button.
  const [author, setAuthor] = useState<ContentAuthor | null>(null);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<SafetyError | null>(null);
  // The ref blocks a second press that arrives before the sending state has rendered.
  const pending = useRef(false);
  const block = useBlock(() => router.dismissTo(kind === 'message' ? '/messages' : '/community'));

  // An account report names the account first, so a forged link cannot hide who is reported.
  const profileId = kind === 'profile' && id && UUID.test(id) ? id : null;
  const [attempt, setAttempt] = useState(0);
  const [lookedUp, setLookedUp] = useState<
    (Awaited<ReturnType<typeof fetchReportTarget>> & { id: string }) | null
  >(null);
  // null while loading; a result for another id does not count.
  const target = lookedUp?.id === profileId ? lookedUp : null;

  useEffect(() => {
    if (!profileId) return;
    let cancelled = false;
    void fetchReportTarget(profileId)
      .catch(() => ({ username: null, error: 'network' as const }))
      .then((result) => {
        if (!cancelled) setLookedUp({ ...result, id: profileId });
      });
    return () => {
      cancelled = true;
    };
  }, [profileId, attempt]);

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
    if (pending.current || !reason || currentSessionVersion() !== session) return;
    pending.current = true;
    setSending(true);
    setError(null);
    const result = await reportContent(kind, id, reason).catch(() => null);
    if (currentSessionVersion() !== session) return;
    if (!result || result.error) {
      pending.current = false;
      setSending(false);
      setError(result?.error ?? 'network');
      return;
    }
    // The author is read before blocking, because a block hides the message.
    const lookup = () => fetchContentAuthor(kind, id).catch(() => null);
    if (thenBlock) {
      const found = await lookup();
      if (currentSessionVersion() !== session) return;
      if (found && found.userId !== currentUserId()) {
        const blocked = await blockUser(found.userId).catch(() => null);
        if (currentSessionVersion() !== session) return;
        if (blocked && !blocked.error) {
          router.dismissTo('/messages');
          return;
        }
      }
      setAuthor(found);
    }
    pending.current = false;
    setSending(false);
    setSent(true);
    if (!thenBlock) {
      const found = await lookup();
      if (currentSessionVersion() === session) setAuthor(found);
    }
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.body}>
        <Text accessibilityRole="header" style={styles.title}>
          Laporkan {KIND_NOUN[kind]}
        </Text>
        {target?.username ? <Text style={styles.text}>@{target.username}</Text> : null}
        {profileId && !target?.username ? (
          <>
            {!target ? (
              <Loading label="Memuat profil" />
            ) : target.error === 'network' ? (
              <Failed
                message="Profil belum bisa dimuat."
                onRetry={() => {
                  setLookedUp(null);
                  setAttempt((n) => n + 1);
                }}
              />
            ) : (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                Profil tidak ditemukan.
              </Text>
            )}
            <Button label="Tutup" variant="secondary" onPress={close} />
          </>
        ) : sent ? (
          <>
            <Text accessibilityLiveRegion="polite" style={styles.text}>
              Laporan terkirim. Terima kasih, admin akan meninjaunya.
            </Text>
            {thenBlock && (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                Akun belum bisa diblokir.
              </Text>
            )}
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
              label={thenBlock ? 'Kirim laporan dan blokir' : 'Kirim laporan'}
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
