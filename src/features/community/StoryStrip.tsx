// Story tiles above the feed. Contract: docs/contracts/F3-2.md, section 4.2.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';

import { AccountLabels } from '../../components/ui/AccountLabels';
import { Button } from '../../components/ui/Button';
import { colors, pressedOpacity, radius, space, typography } from '../../theme';
import { fetchStoryGroups, type StoryGroup } from './data';

type Result = Awaited<ReturnType<typeof fetchStoryGroups>>;

// The tile button hides its children from TalkBack, so its label repeats what they say.
function spokenLabel({ authorUsername, authorLabels, stories, hasUnseen }: StoryGroup) {
  const names = [
    authorLabels.includes('coach') && 'Coach',
    authorLabels.includes('partner') && 'Partner',
  ]
    .filter(Boolean)
    .join(' dan ');
  const status = hasUnseen ? 'belum dilihat' : 'sudah dilihat';
  const base = `Story dari ${authorUsername}, ${stories.length} story, ${status}`;
  return names ? `${base}. Label akun: ${names}` : base;
}

export function StoryStrip() {
  const [attempt, setAttempt] = useState(0);
  // The tile grows with the system font, so the label pills stay inside it.
  const { fontScale } = useWindowDimensions();
  const tileSize = { width: 82 * Math.max(1, fontScale) };
  // null while loading.
  const [result, setResult] = useState<Result | null>(null);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      const apply = (next: Result) => {
        if (cancelled) return;
        // A failed reload keeps the tiles that are already on screen.
        setResult((current) => (next.error && current && !current.error ? current : next));
      };
      void fetchStoryGroups().then(apply, () => apply({ groups: [], error: 'network' }));
      return () => {
        cancelled = true;
      };
      // `attempt` is only a retry trigger.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [attempt]),
  );

  return (
    <View style={styles.strip}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Tambah story"
          onPress={() => router.push('/new-post?type=story')}
          style={({ pressed }) => [styles.tile, tileSize, pressed && styles.pressed]}
        >
          <Ionicons
            name="add"
            size={24}
            color={colors.text}
            accessible={false}
            importantForAccessibility="no"
          />
          <Text style={styles.name}>Ceritamu</Text>
        </Pressable>
        {result?.groups.map((group) => (
          <Pressable
            key={group.authorUsername}
            accessibilityRole="button"
            accessibilityLabel={spokenLabel(group)}
            accessibilityHint="Buka story"
            onPress={() => router.push(`/story/${group.authorUsername}`)}
            style={({ pressed }) => [
              styles.tile,
              tileSize,
              group.hasUnseen && styles.unseen,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.name}>{group.authorUsername}</Text>
            <View style={styles.labels}>
              <AccountLabels labels={group.authorLabels} />
            </View>
          </Pressable>
        ))}
      </ScrollView>
      {result?.error && (
        <View style={styles.error}>
          <Text accessibilityLiveRegion="polite" style={styles.errorText}>
            Story belum bisa dimuat.
          </Text>
          <Button
            label="Coba lagi"
            variant="secondary"
            size="sm"
            onPress={() => {
              setResult(null);
              setAttempt((n) => n + 1);
            }}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { marginBottom: space.xxl, gap: space.sm },
  row: { paddingHorizontal: space.xl, gap: space.sm },
  tile: {
    minHeight: 140,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    padding: space.sm,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: colors.border,
  },
  unseen: { borderColor: colors.text },
  pressed: { opacity: pressedOpacity },
  name: { ...typography.caption, fontWeight: '600', color: colors.text, textAlign: 'center' },
  // The "Partner" pill is wider than the padded tile, so the labels may use the padding.
  labels: { alignSelf: 'stretch', alignItems: 'center', marginHorizontal: -space.sm },
  error: { paddingHorizontal: space.xl, gap: space.sm },
  errorText: { ...typography.body, color: colors.text },
});
