import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Text, View } from 'react-native';

import { colors, space, typography } from '../../theme';

export function FormError({ message }: { message?: string }) {
  return (
    // Always mounted so Android announces an error that appears later.
    <View accessibilityLiveRegion="polite" collapsable={false}>
      {message ? (
        <View style={styles.row}>
          <Ionicons
            name="alert-circle"
            size={typography.body.fontSize}
            color={colors.text}
            accessible={false}
            importantForAccessibility="no"
          />
          <Text accessibilityRole="alert" style={styles.text}>
            {message}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs, marginTop: space.md },
  text: { ...typography.caption, color: colors.text, flex: 1 },
});
