import { StyleSheet, Text, View } from 'react-native';

// Placeholder screen until the theme (F0-2) and bottom navigation (F0-3) exist.
export default function Index() {
  return (
    <View style={styles.container}>
      <Text accessibilityRole="header" style={styles.title}>
        now
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },
  title: { fontSize: 40, fontWeight: '800', color: '#0A0A0A' },
});
