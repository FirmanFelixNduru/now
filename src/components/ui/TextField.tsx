import Ionicons from '@expo/vector-icons/Ionicons';
import { useState, type ComponentRef, type Ref } from 'react';
import { Platform, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

import { colors, radius, space, typography } from '../../theme';

type TextFieldProps = Omit<TextInputProps, 'style' | 'placeholderTextColor'> & {
  label: string;
  error?: string;
  // Reaches the TextInput through the prop spread, for focus control.
  ref?: Ref<ComponentRef<typeof TextInput>>;
};

export function TextField({
  label,
  error,
  accessibilityHint,
  onFocus,
  onBlur,
  ...inputProps
}: TextFieldProps) {
  const [focused, setFocused] = useState(false);

  return (
    <View>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        // Keeps the platform accent colour out of the caret and selection.
        // On Android `selectionColor` is the highlight; on iOS it also tints the caret.
        selectionColor={Platform.OS === 'android' ? colors.border : colors.text}
        cursorColor={colors.text}
        selectionHandleColor={colors.text}
        {...inputProps}
        accessibilityLabel={label}
        accessibilityHint={error || accessibilityHint}
        placeholderTextColor={colors.textMuted}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          onBlur?.(event);
        }}
        style={[styles.input, inputProps.multiline && styles.multiline, focused && styles.focused]}
      />
      {/* Always mounted so Android announces an error that appears later. */}
      <View accessibilityLiveRegion="polite" collapsable={false}>
        {error ? (
          <View style={styles.errorRow}>
            <Ionicons
              name="alert-circle"
              size={typography.body.fontSize}
              color={colors.text}
              accessible={false}
              importantForAccessibility="no"
            />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  label: { ...typography.label, color: colors.text, marginBottom: space.sm },
  input: {
    ...typography.body,
    minHeight: 52,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    backgroundColor: colors.surface,
    color: colors.text,
  },
  multiline: { minHeight: 88, textAlignVertical: 'top' },
  focused: { borderColor: colors.text },
  errorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs, marginTop: space.xs },
  errorText: { ...typography.caption, color: colors.text, flex: 1 },
});
