import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { colors, pressedOpacity, space, typography } from '../../src/theme';

// A direct deep link has no history to go back to.
const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

export default function NewPostScreen() {
  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.screen}>
      <View style={styles.header}>
        <View style={styles.side}>
          <Pressable
            accessibilityRole="button"
            onPress={close}
            style={({ pressed }) => [styles.cancel, pressed && styles.pressed]}
          >
            <Text style={styles.cancelText}>Batal</Text>
          </Pressable>
        </View>
        <Text accessibilityRole="header" style={styles.title}>
          Utas baru
        </Text>
        {/* Balances the left side so the title stays centred. */}
        <View style={styles.side} />
      </View>
      <Text style={styles.body}>Form utas baru akan tersedia di sini.</Text>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  side: { flex: 1, alignItems: 'flex-start' },
  cancel: { minHeight: 48, minWidth: 48, justifyContent: 'center' },
  pressed: { opacity: pressedOpacity },
  cancelText: { ...typography.body, color: colors.text },
  title: { ...typography.heading, color: colors.text, flexShrink: 1, textAlign: 'center' },
  body: { ...typography.body, color: colors.textMuted, padding: space.xl },
});
