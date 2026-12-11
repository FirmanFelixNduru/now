// Beranda. Contract: docs/contracts/F2-1.md, section 5.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../../../src/components/ui/Button';
import { Card } from '../../../src/components/ui/Card';
import { fetchInstructors, fetchMyFirstName, type Instructor } from '../../../src/features/home/data';
import { dayPart } from '../../../src/features/home/greeting';
import { useUnreadCount } from '../../../src/features/notifications/data';
import { cardGradients, colors, pressedOpacity, radius, space, typography } from '../../../src/theme';

// The 44pt greeting and 52pt name are already large; above this, words break mid-way.
const POSTER_MAX_SCALE = 1.5;

export default function BerandaScreen() {
  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View>
          <Greeting />
          <NotificationBell />
        </View>
        <Instructors />
      </ScrollView>
    </SafeAreaView>
  );
}

function Greeting() {
  // undefined while loading, null when it could not be read.
  const [firstName, setFirstName] = useState<string | null>();

  useEffect(() => {
    let cancelled = false;
    void fetchMyFirstName().then((result) => {
      if (!cancelled) setFirstName(result.firstName);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // shortcut: computed on render only, so a screen left open across 12:00 keeps the old greeting until it re-renders.
  const part = dayPart(new Date());

  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={firstName ? `Good ${part}, ${firstName}` : `Good ${part}`}
    >
      <Text maxFontSizeMultiplier={POSTER_MAX_SCALE} style={styles.greeting}>
        {`Good\n${part}${firstName === null ? '.' : ','}`}
      </Text>
      {firstName === null ? null : (
        // A blank line while loading keeps the layout from jumping.
        <Text numberOfLines={2} maxFontSizeMultiplier={POSTER_MAX_SCALE} style={styles.greeting}>
          {firstName ? `${firstName}.` : ' '}
        </Text>
      )}
    </View>
  );
}

// Sits at the top right, beside the short "Good" line. The unread mark is a number, not just a colour.
function NotificationBell() {
  const count = useUnreadCount();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? `Notifikasi, ${count} belum dibaca` : 'Notifikasi'}
      onPress={() => router.push('/notifications')}
      style={({ pressed }) => [styles.bell, pressed && styles.pressed]}
    >
      <Ionicons
        name="notifications-outline"
        size={22}
        color={colors.text}
        accessible={false}
        importantForAccessibility="no"
      />
      {count > 0 && (
        <View style={styles.badge}>
          <Text maxFontSizeMultiplier={POSTER_MAX_SCALE} style={styles.badgeText}>
            {count > 99 ? '99+' : count}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

function Instructors() {
  const [attempt, setAttempt] = useState(0);
  // null while loading.
  const [result, setResult] = useState<Awaited<ReturnType<typeof fetchInstructors>> | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetchInstructors().then((next) => {
      if (!cancelled) setResult(next);
    });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (!result) {
    return (
      <Card style={[styles.below, styles.loading]}>
        <ActivityIndicator accessible accessibilityLabel="Memuat instruktur" color={colors.text} />
      </Card>
    );
  }

  if (result.error) {
    return (
      <View style={[styles.below, styles.error]}>
        <View style={styles.errorRow}>
          <Ionicons
            name="alert-circle"
            size={typography.body.fontSize}
            color={colors.text}
            accessible={false}
            importantForAccessibility="no"
          />
          <Text accessibilityLiveRegion="polite" style={styles.errorText}>
            Instruktur belum bisa dimuat.
          </Text>
        </View>
        <Button
          label="Coba lagi"
          variant="secondary"
          onPress={() => {
            setResult(null);
            setAttempt((n) => n + 1);
          }}
        />
      </View>
    );
  }

  const [featured, ...others] = result.instructors;
  if (!featured) {
    return <Text style={[styles.below, styles.empty]}>Belum ada instruktur.</Text>;
  }

  return (
    <>
      <FeaturedCard instructor={featured} />
      {others.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.row}
          contentContainerStyle={styles.rowContent}
        >
          {others.map(({ id, name, sport }) => (
            <Card key={id} tone="instructor" style={styles.smallCard}>
              <View accessible accessibilityLabel={`Instruktur ${name}, ${sport}`}>
                <Text numberOfLines={2} style={styles.smallName}>
                  {name}
                </Text>
                <Text style={styles.smallSport}>{sport}</Text>
              </View>
            </Card>
          ))}
        </ScrollView>
      )}
    </>
  );
}

function FeaturedCard({ instructor }: { instructor: Instructor }) {
  const { name, sport, certification, labels } = instructor;
  const kind = `Instruktur${labels.includes('coach') ? ' · Coach' : ''}${
    labels.includes('partner') ? ' · Partner' : ''
  }`;
  // FINAL 1 puts the first name on its own line at every width. The label keeps one sentence.
  const [first, ...rest] = name.trim().split(/\s+/);
  const posterName = rest.length > 0 ? `${first}\n${rest.join(' ')}` : first;

  return (
    <Card tone="instructorFeatured" style={[styles.below, styles.featured]}>
      <View
        accessible
        accessibilityLabel={`${kind}, ${name}, ${sport}, ${certification}`}
        style={styles.featuredContent}
      >
        <Text style={styles.featuredKind}>{kind}</Text>
        <View style={styles.featuredBottom}>
          <Text
            // Room for a long first or last name to wrap; the card grows with it.
            numberOfLines={4}
            maxFontSizeMultiplier={POSTER_MAX_SCALE}
            style={styles.featuredName}
          >
            {posterName}
          </Text>
          <Text style={styles.featuredDetail}>{`${sport} · ${certification}`}</Text>
        </View>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: { paddingHorizontal: space.xl, paddingTop: space.sm, paddingBottom: space.xxl },
  greeting: { ...typography.greeting, color: colors.text },
  bell: {
    position: 'absolute',
    top: 0,
    right: 0,
    // min, not fixed: nothing in the layout grows it, and text is never clipped.
    minWidth: 48,
    minHeight: 48,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    // Inside the top right corner of the circle, as in Figma.
    top: 0,
    right: 0,
    minWidth: 20,
    minHeight: 20,
    paddingHorizontal: space.xs,
    borderRadius: radius.full,
    borderWidth: 2,
    borderColor: colors.background,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { ...typography.small, fontWeight: '700', color: colors.onPrimary },
  pressed: { opacity: pressedOpacity },
  below: { marginTop: space.huge },
  loading: { minHeight: 360, borderRadius: radius.lg, justifyContent: 'center' },
  error: { gap: space.md },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs },
  errorText: { ...typography.body, color: colors.text, flex: 1 },
  empty: { ...typography.body, color: colors.textMuted },
  featured: {
    minHeight: 360,
    borderRadius: radius.lg,
    padding: space.xl,
    justifyContent: 'space-between',
  },
  // The single accessible wrapper fills the card, so it has to spread the two groups itself.
  featuredContent: { flexGrow: 1, justifyContent: 'space-between', gap: space.xl },
  featuredKind: {
    ...typography.caption,
    fontWeight: '700',
    color: cardGradients.instructorFeatured.text,
  },
  featuredBottom: { gap: space.sm },
  featuredName: { ...typography.featuredName, color: cardGradients.instructorFeatured.text },
  featuredDetail: {
    ...typography.label,
    fontWeight: '400',
    color: cardGradients.instructorFeatured.text,
  },
  // The row bleeds past the screen padding so cards scroll off the edge.
  row: { marginTop: space.md, marginHorizontal: -space.xl },
  rowContent: { paddingHorizontal: space.xl, gap: space.md },
  smallCard: { width: 150, minHeight: 130, padding: space.md },
  smallName: { ...typography.body, fontWeight: '700', color: cardGradients.instructor.text },
  smallSport: { ...typography.caption, color: cardGradients.instructor.text },
});
