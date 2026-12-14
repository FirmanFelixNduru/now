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
  fetchContentAuthorResult,
  fetchReportTarget,
  REPORT_REASONS,
  reportContent,
  type ContentAuthor,
  type ContentAuthorResult,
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

type BlockOutcome = 'failed' | 'lookup_network' | 'unavailable';

function ReportForm({ session }: { session: number }) {
  const { kind, id, then } = useLocalSearchParams<{ kind?: string; id?: string; then?: string }>();
  // Only messages; the block still needs a press on the button that says so.
  const thenBlock = kind === 'message' && then === 'block';
  const validMessageId = thenBlock && typeof id === 'string' && UUID.test(id) ? id : null;
  // Loaded after the report is sent; null hides the block button.
  const [author, setAuthor] = useState<ContentAuthor | null>(null);
  const [blockOutcome, setBlockOutcome] = useState<BlockOutcome | null>(null);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [sending, setSending] = useState(false);
  const [retryingBlock, setRetryingBlock] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<SafetyError | null>(null);
  // The ref blocks a second press that arrives before the sending state has rendered.
  const pending = useRef(false);
  const retryPending = useRef(false);
  // Read-only prefetch for then=block: keeps the server-resolved sender even if the sender blocks
  // while this screen is open (never read from route params, never mutates before pressing submit).
  const prefetchedRef = useRef<{
    id: string;
    session: number;
    promise: Promise<ContentAuthorResult>;
    result: ContentAuthorResult | null;
  } | null>(null);
  const backToMessages = () => router.dismissTo('/messages');
  const block = useBlock(() => router.dismissTo(kind === 'message' ? '/messages' : '/community'));

  useEffect(() => {
    if (!validMessageId) {
      prefetchedRef.current = null;
      return;
    }
    let cancelled = false;
    const promise = fetchContentAuthorResult('message', validMessageId).catch(
      (): ContentAuthorResult => ({ author: null, error: 'network' }),
    );
    const entry = { id: validMessageId, session, promise, result: null as ContentAuthorResult | null };
    prefetchedRef.current = entry;
    void promise.then((result) => {
      if (cancelled || currentSessionVersion() !== session) return;
      if (prefetchedRef.current === entry) entry.result = result;
    });
    return () => {
      cancelled = true;
    };
  }, [validMessageId, session]);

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

  const resolveMessageAuthor = async (): Promise<ContentAuthorResult> => {
    const cached = prefetchedRef.current;
    if (cached && cached.id === id && cached.session === session) {
      const settled = cached.result ?? (await cached.promise);
      if (currentSessionVersion() !== session) return { author: null, error: 'network' };
      if (settled.author || settled.error === 'not_found') return settled;
    }
    return fetchContentAuthorResult('message', id).catch(
      (): ContentAuthorResult => ({ author: null, error: 'network' }),
    );
  };

  const retryBlockLookup = async () => {
    if (retryPending.current || !thenBlock || currentSessionVersion() !== session) return;
    retryPending.current = true;
    setRetryingBlock(true);
    const resolved = await fetchContentAuthorResult('message', id).catch(
      (): ContentAuthorResult => ({ author: null, error: 'network' }),
    );
    if (currentSessionVersion() !== session) return;
    if (resolved.author && resolved.author.userId !== currentUserId()) {
      const blocked = await blockUser(resolved.author.userId).catch(() => null);
      if (currentSessionVersion() !== session) return;
      if (blocked && !blocked.error) {
        retryPending.current = false;
        setRetryingBlock(false);
        backToMessages();
        return;
      }
      setAuthor(resolved.author);
      setBlockOutcome('failed');
    } else if (resolved.author || resolved.error === 'not_found') {
      setAuthor(null);
      setBlockOutcome('unavailable');
    } else {
      setAuthor(null);
      setBlockOutcome('lookup_network');
    }
    retryPending.current = false;
    setRetryingBlock(false);
  };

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
    if (thenBlock) {
      const resolved = await resolveMessageAuthor();
      if (currentSessionVersion() !== session) return;
      if (resolved.author && resolved.author.userId !== currentUserId()) {
        const blocked = await blockUser(resolved.author.userId).catch(() => null);
        if (currentSessionVersion() !== session) return;
        if (blocked && !blocked.error) {
          backToMessages();
          return;
        }
        setAuthor(resolved.author);
        setBlockOutcome('failed');
      } else if (resolved.author || resolved.error === 'not_found') {
        setAuthor(null);
        setBlockOutcome('unavailable');
      } else {
        setAuthor(null);
        setBlockOutcome('lookup_network');
      }
    }
    pending.current = false;
    setSending(false);
    setSent(true);
    if (!thenBlock) {
      const found = await fetchContentAuthor(kind, id).catch(() => null);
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
            {thenBlock && blockOutcome === 'failed' ? (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                Akun belum bisa diblokir.
              </Text>
            ) : thenBlock && blockOutcome === 'lookup_network' ? (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                Akun belum bisa diblokir karena koneksi terganggu.
              </Text>
            ) : thenBlock && blockOutcome === 'unavailable' ? (
              <Text accessibilityLiveRegion="polite" style={styles.text}>
                Pengirim sudah tidak tersedia, sehingga blokir tidak dapat dilanjutkan dari sini.
              </Text>
            ) : null}
            {thenBlock && blockOutcome === 'lookup_network' ? (
              <Button
                label="Coba blokir lagi"
                variant="outline"
                loading={retryingBlock}
                onPress={() => void retryBlockLookup()}
              />
            ) : author && author.userId !== currentUserId() ? (
              <Button
                label={`Blokir ${author.username}`}
                variant="outline"
                onPress={() => block(author.username, author.userId)}
              />
            ) : null}
            <Button
              label={thenBlock ? 'Kembali ke Pesan' : 'Selesai'}
              onPress={thenBlock ? backToMessages : close}
            />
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
