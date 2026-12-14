// Search tab. Contracts: docs/contracts/F4-1.md, section 4.1 and F4-1-search-session-timeout.md.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import {
  currentSessionVersion,
  currentUserId,
  useSessionVersion,
} from '../../../src/features/auth/session';
import {
  fetchProfilePicks,
  normalizeQuery,
  SEARCH_DEBOUNCE_MS,
  searchProfiles,
  type ProfileCard,
} from '../../../src/features/search/data';
import { Failed, Loading } from '../../../src/features/search/parts';
import { ProfilePicks } from '../../../src/features/search/ProfilePicks';
import { ResultRow } from '../../../src/features/search/ResultRow';
import { SearchField } from '../../../src/features/search/SearchField';
import { colors, space, typography } from '../../../src/theme';

type Loaded = Awaited<ReturnType<typeof searchProfiles>>;
type Results = Loaded & { query: string };

export default function SearchScreen() {
  const sessionVersion = useSessionVersion();
  // Remounting on session change synchronously drops state, refs, and child actions (0 stale frames).
  return <SearchContent key={sessionVersion} />;
}

function SearchContent() {
  const [text, setText] = useState('');
  // The last accepted answer; it stays on screen while a newer word is being searched.
  const [results, setResults] = useState<Results | null>(null);
  const latest = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const activeController = useRef<AbortController | null>(null);
  const textRef = useRef('');
  const query = normalizeQuery(text);

  const cancelActive = useCallback(() => {
    clearTimeout(timer.current);
    latest.current += 1;
    activeController.current?.abort();
    activeController.current = null;
  }, []);

  const run = useCallback((word: string) => {
    clearTimeout(timer.current);
    activeController.current?.abort();
    const controller = new AbortController();
    activeController.current = controller;
    const request = ++latest.current;
    const uid = currentUserId();
    const session = currentSessionVersion();
    const apply = (next: Loaded) => {
      if (activeController.current === controller) activeController.current = null;
      // A late answer to an older request or another account is dropped.
      if (
        request !== latest.current ||
        controller.signal.aborted ||
        currentSessionVersion() !== session ||
        currentUserId() !== uid
      ) {
        return;
      }
      // A failed reload of the same word keeps the list that is already on screen.
      setResults((current) =>
        next.error && current && !current.error && current.query === word
          ? current
          : { ...next, query: word },
      );
    };
    void searchProfiles(word, { signal: controller.signal }).then(apply, () =>
      apply({ profiles: [], error: 'network' }),
    );
  }, []);

  const change = (value: string) => {
    setText(value);
    textRef.current = value;
    const word = normalizeQuery(value);
    if (word === null) {
      cancelActive();
      setResults(null);
      return;
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => run(word), SEARCH_DEBOUNCE_MS);
  };

  const submit = () => {
    const word = normalizeQuery(textRef.current);
    if (word !== null) run(word);
  };

  // Follow and block state may have changed on the profile screen.
  // Leaving the tab aborts any in-flight request; returning re-runs the active word so the screen
  // never stays stuck in a loading state.
  useFocusEffect(
    useCallback(() => {
      const word = normalizeQuery(textRef.current);
      if (word !== null) run(word);
      return () => {
        cancelActive();
      };
    }, [run, cancelActive]),
  );
  useEffect(() => cancelActive, [cancelActive]);

  const patch = (id: string, changes: Partial<ProfileCard>) =>
    setResults(
      (current) =>
        current && {
          ...current,
          profiles: current.profiles.map((item) =>
            item.id === id ? { ...item, ...changes } : item,
          ),
        },
    );

  const answered = results !== null && results.query === query;

  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <Text accessibilityRole="header" style={styles.title}>
        Search
      </Text>
      <SearchField value={text} onChangeText={change} onSubmit={submit} />
      {/* The same rule as normalizeQuery: a lone "@" or spaces count as empty. */}
      {text.trim().replace(/^@/, '').trim() === '' ? (
        <Picks />
      ) : query === null ? (
        <Text accessibilityLiveRegion="polite" style={styles.status}>
          Ketik minimal 2 huruf.
        </Text>
      ) : (
        // The keyboard would otherwise cover the last results.
        <KeyboardAvoidingView behavior="padding" style={styles.flex}>
          <FlatList
            data={results && !results.error ? results.profiles : []}
            keyExtractor={(profile) => profile.id}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.list}
            ListHeaderComponent={answered ? undefined : <Loading label="Mencari" />}
            ListEmptyComponent={
              !answered ? undefined : results.error ? (
                <Failed
                  message="Pencarian gagal."
                  onRetry={() => {
                    setResults(null);
                    run(query);
                  }}
                />
              ) : (
                <Text accessibilityLiveRegion="polite" style={styles.status}>
                  {`Tidak ada hasil untuk "${query}".`}
                </Text>
              )
            }
            renderItem={({ item }) => (
              <ResultRow
                profile={item}
                onFollowingChange={(id, following) => patch(id, { following })}
                onUnblocked={(id) => patch(id, { blockedByMe: false, following: false })}
              />
            )}
          />
        </KeyboardAvoidingView>
      )}
    </SafeAreaView>
  );
}

function Picks() {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Awaited<ReturnType<typeof fetchProfilePicks>> | null>(null);

  // Reloads on every focus; the old cards stay while loading or when the reload fails.
  // Leaving the tab aborts an in-flight load; focusing again starts a fresh load.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const controller = new AbortController();
      const uid = currentUserId();
      const session = currentSessionVersion();
      const apply = (next: Awaited<ReturnType<typeof fetchProfilePicks>>) => {
        if (
          cancelled ||
          controller.signal.aborted ||
          currentSessionVersion() !== session ||
          currentUserId() !== uid
        ) {
          return;
        }
        setResult((current) => (next.error && current && !current.error ? current : next));
      };
      void fetchProfilePicks({ signal: controller.signal }).then(apply, () =>
        apply({ profiles: [], error: 'network' }),
      );
      return () => {
        cancelled = true;
        controller.abort();
      };
      // `attempt` is only a retry trigger.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attempt]),
  );

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.picks}>
      {!result ? (
        <Loading label="Memuat pilihan profil" />
      ) : result.error ? (
        <Failed
          message="Pilihan profil belum bisa dimuat."
          onRetry={() => {
            setResult(null);
            setAttempt((n) => n + 1);
          }}
        />
      ) : result.profiles.length === 0 ? (
        <Text accessibilityLiveRegion="polite" style={styles.status}>
          Belum ada profil untuk ditampilkan.
        </Text>
      ) : (
        <ProfilePicks profiles={result.profiles} />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  title: {
    ...typography.display,
    color: colors.text,
    padding: space.xl,
    paddingTop: space.xxl,
  },
  flex: { flex: 1 },
  status: { ...typography.body, color: colors.textMuted, padding: space.xl },
  list: { paddingVertical: space.sm },
  picks: { paddingVertical: space.lg },
});
