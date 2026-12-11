import { Pressable, StyleSheet, Text } from 'react-native';

import { colors, pressedOpacity, radius, space, typography } from '../../theme';

type SportTileProps = {
  label: string;
  selected: boolean;
  onPress: () => void;
};

export function SportTile({ label, selected, onPress }: SportTileProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [styles.tile, selected && styles.selected, pressed && styles.pressed]}
    >
      <Text style={[styles.label, selected && styles.selectedText]}>{label}</Text>
      {selected && <Text style={[styles.status, styles.selectedText]}>Dipilih</Text>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tile: {
    minHeight: 72,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    alignContent: 'center',
    justifyContent: 'space-between',
    columnGap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  selected: { backgroundColor: colors.primary, borderColor: colors.primary },
  pressed: { opacity: pressedOpacity },
  label: { ...typography.body, fontWeight: '600', color: colors.text, flexShrink: 1 },
  status: { ...typography.small },
  selectedText: { color: colors.onPrimary },
});
