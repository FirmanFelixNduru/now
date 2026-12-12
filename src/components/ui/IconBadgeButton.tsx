import Ionicons from '@expo/vector-icons/Ionicons';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, pressedOpacity, radius, space, typography } from '../../theme';

// The badge grows with system font size; above this it would cover the icon.
const BADGE_MAX_SCALE = 1.5;

type IconBadgeButtonProps = {
  icon: ComponentProps<typeof Ionicons>['name'];
  // Spoken name of the button, e.g. "Notifikasi". The unread count is appended to it.
  label: string;
  // Unread items. 0 hides the badge; above 99 it reads "99+".
  count: number;
  onPress: () => void;
};

// Sits at the top right of its parent, which must be at least 48 tall so the circle does not
// overlap what follows. The unread mark is a number, not just a colour.
export function IconBadgeButton({ icon, label, count, onPress }: IconBadgeButtonProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={count > 0 ? `${label}, ${count} belum dibaca` : label}
      onPress={onPress}
      style={({ pressed }) => [styles.button, pressed && styles.pressed]}
    >
      <Ionicons
        name={icon}
        size={22}
        color={colors.text}
        accessible={false}
        importantForAccessibility="no"
      />
      {count > 0 && (
        <View style={styles.badge}>
          <Text maxFontSizeMultiplier={BADGE_MAX_SCALE} style={styles.badgeText}>
            {count > 99 ? '99+' : count}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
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
});
