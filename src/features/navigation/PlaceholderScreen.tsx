import { StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, space, typography } from '../../theme';

// Temporary: removed once F2 to F5 replace the tab screens.
export function PlaceholderScreen({ title, description }: { title: string; description: string }) {
  return (
    <SafeAreaView edges={['top']} style={styles.screen}>
      <Text accessibilityRole="header" style={styles.title}>
        {title}
      </Text>
      <Text style={styles.description}>{description}</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: space.xl,
    paddingTop: space.lg,
    gap: space.sm,
  },
  title: { ...typography.display, color: colors.text },
  description: { ...typography.body, color: colors.textMuted },
});
