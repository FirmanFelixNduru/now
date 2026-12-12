// Search tab. Contract: docs/contracts/F4-1.md, section 4.1.
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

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
  const [text, setText] = useState('');
  // The last accepted answer; it stays on screen while a newer word is being searched.
  const [results, setResults] = useState<Results | null>(null);
  const latest = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const textRef = useRef('');
  const query = normalizeQuery(text);

  const run = useCallback((word: string) => {
    clearTimeout(timer.current);
    const request = ++latest.current;
    const apply = (next: Loaded) => {
      // A late answer to an older request is dropped.
      if (request !== latest.current) return;
      // A failed reload of the same word keeps the list that is already on screen.
      setResults((current) =>
        next.error && current && !current.error && current.query === word
          ? current
          : { ...next, query: word },
      );
    };
    void searchProfiles(word).then(apply, () => apply({ profiles: [], error: 'network' }));
  }, []);

  const change = (value: string) => {
    setText(value);
    textRef.current = value;
    clearTimeout(timer.current);
    const word = normalizeQuery(value);
    if (word === null) {
      latest.current += 1;
      setResults(null);
      return;
    }
    timer.current = setTimeout(() => run(word), SEARCH_DEBOUNCE_MS);
  };

  const submit = () => {
    const word = normalizeQuery(textRef.current);
    if (word !== null) run(word);
  };

  // Follow and block state may have changed on the profile screen.
  useFocusEffect(
    useCallback(() => {
      const word = normalizeQuery(textRef.current);
      if (word !== null) run(word);
    }, [run]),
  );
  useEffect(() => () => clearTimeout(timer.current), []);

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
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const apply = (next: Awaited<ReturnType<typeof fetchProfilePicks>>) => {
        if (cancelled) return;
        setResult((current) => (next.error && current && !current.error ? current : next));
      };
      void fetchProfilePicks().then(apply, () => apply({ profiles: [], error: 'network' }));
      return () => {
        cancelled = true;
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
