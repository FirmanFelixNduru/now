import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button } from '../src/components/ui/Button';
import { FormError } from '../src/features/auth/FormError';
import { currentUserId, finishOnboarding } from '../src/features/auth/session';
import { AUTH_ERROR_MESSAGES, cleanBio, hasForbiddenBioChar } from '../src/features/auth/validation';
import { saveOnboarding, type SaveResult } from '../src/features/onboarding/data';
import {
  InterestsStep,
  ProfileStep,
  SportsStep,
  type OnboardingDraft,
} from '../src/features/onboarding/steps';
import { colors, pressedOpacity, space, typography } from '../src/theme';

const STEPS = [
  { title: 'Kenalan dulu', Content: ProfileStep },
  { title: 'Olahraga pilihanmu', Content: SportsStep },
  { title: 'Wellness goals', Content: InterestsStep },
];

export default function OnboardingScreen() {
  const [step, setStep] = useState(0);
  // Answers live only here and are gone once the route guard removes the screen.
  const [draft, setDraft] = useState<OnboardingDraft>({
    bio: '',
    ageRange: null,
    sports: [],
    goals: [],
    topics: [],
  });
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const { title, Content } = STEPS[step];
  const last = step === STEPS.length - 1;

  const goTo = (next: number) => {
    Keyboard.dismiss();
    scrollRef.current?.scrollTo({ y: 0, animated: false });
    setError(undefined);
    setStep(next);
    // The content changes in place, so a screen reader has to be told.
    AccessibilityInfo.announceForAccessibility(
      `Langkah ${next + 1} dari ${STEPS.length}, ${STEPS[next].title}`,
    );
  };

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (loading) return true;
      // On the first step the default applies: there is no history, so the app closes.
      if (step === 0) return false;
      goTo(step - 1);
      return true;
    });
    return () => subscription.remove();
  });

  const change = (patch: Partial<OnboardingDraft>) => {
    if (loading) return;
    setDraft((current) => ({ ...current, ...patch }));
    setError(undefined);
  };

  // The server refuses direction controls, which can come along with pasted text.
  const next = () => {
    if (step === 0 && hasForbiddenBioChar(draft.bio)) {
      setError('Bio memuat karakter yang tidak diizinkan.');
    } else goTo(step + 1);
  };

  const skip = () => {
    if (!loading) finishOnboarding();
  };

  const save = async () => {
    if (loading) return;
    setLoading(true);
    setError(undefined);
    const owner = currentUserId();
    let result: SaveResult;
    try {
      result = await saveOnboarding({ ...draft, bio: cleanBio(draft.bio) });
    } catch {
      result = { error: 'network' };
    } finally {
      setLoading(false);
    }
    // A save that finishes after the account changed must not touch the new account's onboarding.
    if (currentUserId() !== owner) return;
    // On success the route guard in app/_layout.tsx moves to Beranda.
    if (result.error) setError(AUTH_ERROR_MESSAGES[result.error]);
    else finishOnboarding();
  };

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <ScrollView
          ref={scrollRef}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
        >
          <View style={styles.topRow}>
            <Text style={styles.stepCount}>{`Langkah ${step + 1} dari ${STEPS.length}`}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityHint="Lewati personalisasi dan buka Beranda"
              onPress={skip}
              // 44 plus the slop meets Android's 48dp touch target.
              hitSlop={space.xs}
              style={({ pressed }) => [styles.skip, pressed && styles.pressed]}
            >
              <Text style={styles.skipLabel}>Lewati</Text>
            </Pressable>
          </View>
          <View
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            style={styles.progress}
          >
            {STEPS.map((item, index) => (
              <View key={item.title} style={[styles.bar, index <= step && styles.barFilled]} />
            ))}
          </View>
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          <Content value={draft} onChange={change} />
          <FormError message={error} />
          <View style={styles.filler} />
          <Button
            label={last ? 'Selesai' : 'Lanjut'}
            onPress={last ? () => void save() : next}
            loading={loading}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    paddingTop: space.sm,
    paddingHorizontal: space.xl,
    paddingBottom: space.xxl,
  },
  topRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  stepCount: { ...typography.label, fontWeight: '400', color: colors.textMuted, flexShrink: 1 },
  skip: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  skipLabel: { ...typography.label, color: colors.text },
  pressed: { opacity: pressedOpacity },
  progress: { flexDirection: 'row', gap: space.xs },
  bar: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.border },
  barFilled: { backgroundColor: colors.primary },
  title: { ...typography.display, color: colors.text, marginTop: space.xxxl },
  filler: { flexGrow: 1, marginTop: space.xxl },
});
