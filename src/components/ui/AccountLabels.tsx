import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, typography } from '../../theme';

export type AccountLabelKind = 'coach' | 'partner';

type AccountLabelsProps = {
  labels: readonly AccountLabelKind[];
  inverse?: boolean; // for dark backgrounds, e.g. the story viewer
};

// Display order is fixed: Coach, then Partner. Both pills share one style.
const KINDS = [
  { kind: 'coach', text: 'Coach', icon: 'ribbon' },
  { kind: 'partner', text: 'Partner', icon: 'link' },
] as const;

export function AccountLabels({ labels, inverse = false }: AccountLabelsProps) {
  const ink = inverse ? colors.primary : colors.onPrimary;
  const shown = KINDS.filter(({ kind }) => labels.includes(kind));
  if (shown.length === 0) return null;

  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={`Label akun: ${shown.map(({ text }) => text).join(' dan ')}`}
      style={styles.group}
    >
      {shown.map(({ kind, text, icon }) => (
        <View key={kind} style={[styles.pill, inverse && styles.pillInverse]}>
          <Ionicons
            name={icon}
            size={typography.small.fontSize}
            color={ink}
            accessible={false}
            importantForAccessibility="no"
          />
          <Text numberOfLines={1} style={[styles.text, { color: ink }]}>
            {text}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingVertical: space.xs,
    paddingHorizontal: space.sm,
    borderRadius: radius.full,
    backgroundColor: colors.primary,
  },
  pillInverse: { backgroundColor: colors.onPrimary },
  text: { ...typography.small },
});
