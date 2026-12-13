// Monochrome in-app Privacy Policy screen. Contract: docs/contracts/F8-1.md §5.1 & §5.2.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Card } from '../src/components/ui/Card';
import { useNeedsOnboarding, useSignedIn } from '../src/features/auth/session';
import { PRIVACY_SECTIONS, PRIVACY_UPDATED_LABEL, type PrivacySection } from '../src/features/privacy/content';
import { ScreenHeader } from '../src/features/profile/ScreenHeader';
import { decorative } from '../src/features/search/parts';
import { colors, space, typography } from '../src/theme';

export default function PrivacyScreen() {
  const signedIn = useSignedIn();
  const onboarding = useNeedsOnboarding();

  const handleBack = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    if (signedIn && !onboarding) {
      router.replace('/settings');
      return;
    }
    router.replace(signedIn ? '/onboarding' : '/login');
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <ScreenHeader title="Kebijakan privasi" onBack={handleBack} />
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.updatedRow}>
          <Text style={styles.updated}>{PRIVACY_UPDATED_LABEL}</Text>
        </View>
        {PRIVACY_SECTIONS.map((section) => (
          <SectionBlock key={section.id} section={section} />
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

function SectionBlock({ section }: { section: PrivacySection }) {
  if (section.highlight) {
    return (
      <Card tone="surface" style={styles.highlightCard}>
        <View style={styles.highlightHeader}>
          <Ionicons
            name="information-circle-outline"
            size={22}
            color={colors.text}
            {...decorative}
          />
          <Text accessibilityRole="header" style={styles.highlightTitle}>
            {section.title}
          </Text>
        </View>
        <SectionBody section={section} />
      </Card>
    );
  }

  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        {section.title}
      </Text>
      <SectionBody section={section} />
    </View>
  );
}

function SectionBody({ section }: { section: PrivacySection }) {
  return (
    <>
      {section.paragraphs.map((paragraph, index) => (
        <Text key={index} style={styles.paragraph}>
          {paragraph}
        </Text>
      ))}
      {section.bullets?.length ? (
        <View style={styles.bulletList}>
          {section.bullets.map((bullet, index) => (
            <View key={index} style={styles.bulletRow}>
              <Text {...decorative} style={styles.bulletMark}>
                {'\u2022'}
              </Text>
              <Text style={styles.bulletText}>{bullet}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
    paddingBottom: space.xxxl,
    gap: space.xxl,
  },
  updatedRow: {
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    paddingBottom: space.md,
  },
  updated: {
    ...typography.caption,
    color: colors.textMuted,
  },
  section: {
    gap: space.sm,
  },
  sectionTitle: {
    ...typography.heading,
    color: colors.text,
  },
  highlightCard: {
    gap: space.sm,
  },
  highlightHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
  },
  highlightTitle: {
    ...typography.heading,
    color: colors.text,
    flex: 1,
  },
  paragraph: {
    ...typography.body,
    color: colors.text,
  },
  bulletList: {
    gap: space.sm,
    paddingTop: space.xs,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  bulletMark: {
    ...typography.body,
    color: colors.text,
  },
  bulletText: {
    ...typography.body,
    color: colors.text,
    flex: 1,
  },
});
