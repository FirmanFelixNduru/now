import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';

import { colors, radius, space, typography } from '../../theme';

export type AccountLabelKind = 'coach' | 'partner';

type AccountLabelsProps = {
  labels: readonly AccountLabelKind[];
};

// Display order is fixed: Coach, then Partner. Both pills share one style.
const KINDS = [
  { kind: 'coach', text: 'Coach', icon: 'ribbon' },
  { kind: 'partner', text: 'Partner', icon: 'link' },
] as const;

export function AccountLabels({ labels }: AccountLabelsProps) {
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
        <View key={kind} style={styles.pill}>
          <Ionicons
            name={icon}
            size={typography.small.fontSize}
            color={colors.onPrimary}
            accessible={false}
            importantForAccessibility="no"
          />
          <Text numberOfLines={1} style={styles.text}>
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
  text: { ...typography.small, color: colors.onPrimary },
});
