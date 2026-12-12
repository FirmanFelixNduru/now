// Contract: docs/contracts/F4-1.md, section 4.1. Moves to components/ui when a second screen needs it.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

import { colors, pressedOpacity, radius, space, typography } from '../../theme';
import { SEARCH_MAX } from './data';
import { decorative } from './parts';

export function SearchField({
  value,
  onChangeText,
  onSubmit,
}: {
  value: string;
  onChangeText: (value: string) => void;
  onSubmit: () => void;
}) {
  return (
    <View style={styles.field}>
      <Ionicons name="search" size={20} color={colors.textMuted} {...decorative} />
      <TextInput
        accessibilityLabel="Cari profil"
        placeholder="Cari nama atau username"
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.text}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        maxLength={SEARCH_MAX}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        style={styles.input}
      />
      {value !== '' && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Hapus pencarian"
          onPress={() => onChangeText('')}
          style={({ pressed }) => [styles.clear, pressed && styles.pressed]}
        >
          <Ionicons name="close-circle" size={20} color={colors.textMuted} {...decorative} />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 48,
    marginHorizontal: space.xl,
    paddingLeft: space.lg,
    borderRadius: radius.sm,
    borderWidth: 1,
    // An input edge needs 3:1 against the page.
    borderColor: colors.borderStrong,
  },
  input: { ...typography.body, color: colors.text, flex: 1, minHeight: 44, paddingVertical: space.sm },
  clear: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: pressedOpacity },
});
