// Settings. Contract: docs/contracts/F5-1.md, section 4.3.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import type { ComponentProps } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { signOut } from '../../src/features/auth/session';
import { ScreenHeader } from '../../src/features/profile/ScreenHeader';
import { decorative } from '../../src/features/search/parts';
import { colors, pressedOpacity, space, typography } from '../../src/theme';

const confirmSignOut = () =>
  Alert.alert('Keluar', 'Keluar dari akun ini?', [
    { text: 'Batal', style: 'cancel' },
    // The route guard in app/_layout.tsx moves to Login.
    { text: 'Keluar', style: 'destructive', onPress: () => void signOut() },
  ]);

export default function SettingsScreen() {
  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <ScreenHeader title="Pengaturan" />
      <ScrollView contentContainerStyle={styles.list}>
        <Row icon="ban-outline" label="Akun yang diblokir" onPress={() => router.push('/blocked')} />
        <Row icon="log-out-outline" label="Keluar" onPress={confirmSignOut} />
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({
  icon,
  label,
  onPress,
}: {
  icon: ComponentProps<typeof Ionicons>['name'];
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.row, pressed && styles.pressed]}
    >
      <Ionicons name={icon} size={24} color={colors.text} {...decorative} />
      <Text style={styles.label}>{label}</Text>
      <Ionicons name="chevron-forward" size={20} color={colors.textMuted} {...decorative} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  list: { paddingVertical: space.sm },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  pressed: { opacity: pressedOpacity },
  label: { ...typography.body, color: colors.text, flex: 1 },
});
