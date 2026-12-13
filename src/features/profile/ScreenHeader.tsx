// Back button and title of the profile's sub-screens.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, pressedOpacity, space, typography } from '../../theme';
import { decorative } from '../search/parts';

// A direct deep link has no history to go back to.
export const backToProfile = () =>
  router.canGoBack() ? router.back() : router.replace('/profile');

export function ScreenHeader({
  title,
  onBack = backToProfile,
  backDisabled = false,
}: {
  title: string;
  onBack?: () => void;
  backDisabled?: boolean;
}) {
  return (
    <View style={styles.header}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Kembali"
        accessibilityState={{ disabled: backDisabled }}
        disabled={backDisabled}
        onPress={onBack}
        style={({ pressed }) => [
          styles.back,
          backDisabled && styles.pressed,
          pressed && !backDisabled && styles.pressed,
        ]}
      >
        <Ionicons name="chevron-back" size={24} color={colors.text} {...decorative} />
      </Pressable>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: space.sm,
    paddingRight: space.xl,
  },
  back: { minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: pressedOpacity },
  title: { ...typography.title, fontWeight: '800', color: colors.text, flexShrink: 1 },
});
