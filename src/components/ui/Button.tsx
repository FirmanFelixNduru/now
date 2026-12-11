import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { colors, pressedOpacity, radius, space, typography } from '../../theme';

type ButtonProps = {
  label: string;
  onPress: () => void;
  variant?: 'primary' | 'secondary';
  disabled?: boolean;
  loading?: boolean;
  accessibilityHint?: string;
};

export function Button({
  label,
  onPress,
  variant = 'primary',
  disabled = false,
  loading = false,
  accessibilityHint,
}: ButtonProps) {
  const inactive = disabled || loading;
  const textColor = disabled
    ? colors.textMuted
    : variant === 'primary'
      ? colors.onPrimary
      : colors.text;

  return (
    // Pressable's own `disabled` prop is not used: it would also announce a
    // loading button as unavailable instead of busy.
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, busy: loading }}
      onPress={inactive ? undefined : onPress}
      style={({ pressed }) => [
        styles.base,
        styles[variant],
        disabled && styles.disabled,
        pressed && !inactive && styles.pressed,
      ]}
    >
      {/* The label stays in the layout while loading so the size does not jump. */}
      <Text style={[styles.label, { color: textColor }, loading && styles.hidden]}>{label}</Text>
      {loading && (
        <View style={styles.spinner}>
          <ActivityIndicator color={textColor} />
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
  },
  primary: { backgroundColor: colors.primary, borderColor: colors.primary },
  secondary: { backgroundColor: colors.background, borderColor: colors.border },
  disabled: { backgroundColor: colors.border, borderColor: colors.border },
  pressed: { opacity: pressedOpacity },
  label: { ...typography.body, fontWeight: '600', textAlign: 'center' },
  hidden: { opacity: 0 },
  spinner: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
