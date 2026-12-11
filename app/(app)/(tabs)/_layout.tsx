import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Tabs, type BottomTabNavigationOptions } from 'expo-router/js-tabs';
import { type ComponentProps } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { colors, pressedOpacity, radius, space, typography } from '../../../src/theme';

type IconName = ComponentProps<typeof Ionicons>['name'];

// The active tab differs by icon shape (filled vs outline), not only by colour.
function tabOptions(title: string, active: IconName, inactive: IconName): BottomTabNavigationOptions {
  return {
    title,
    // The navigator's `color` is typed wider than Ionicons accepts, so use the same tokens.
    tabBarIcon: ({ focused }) => (
      <Ionicons
        name={focused ? active : inactive}
        size={24}
        color={focused ? colors.text : colors.textMuted}
      />
    ),
  };
}

// The middle slot is an action, not a tab, so the default tab props are dropped on purpose.
function CreateButton() {
  return (
    <View style={styles.slot}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Buat utas"
        hitSlop={space.xs}
        onPress={() => router.push('/new-post')}
        style={({ pressed }) => [styles.create, pressed && styles.pressed]}
      >
        <Ionicons name="add" size={24} color={colors.onPrimary} />
      </Pressable>
    </View>
  );
}

export default function TabsLayout() {
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      // Phones without a bottom inset still need some room under the labels.
      safeAreaInsets={{ bottom: Math.max(insets.bottom, space.sm) }}
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.text,
        tabBarInactiveTintColor: colors.textMuted,
        // No `height` here: a custom height would drop the bottom safe area inset.
        tabBarStyle: {
          backgroundColor: colors.background,
          borderTopColor: colors.border,
          borderTopWidth: 1,
        },
        tabBarLabelStyle: styles.label,
      }}
    >
      <Tabs.Screen name="index" options={tabOptions('Beranda', 'home', 'home-outline')} />
      <Tabs.Screen name="community" options={tabOptions('Community', 'people', 'people-outline')} />
      <Tabs.Screen name="create" options={{ tabBarButton: () => <CreateButton /> }} />
      <Tabs.Screen name="search" options={tabOptions('Search', 'search', 'search-outline')} />
      <Tabs.Screen name="profile" options={tabOptions('Profil', 'person', 'person-outline')} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  // Takes back most of the item's built-in side padding so "Community" fits on a 360dp screen.
  label: { ...typography.small, marginHorizontal: -space.xs },
  slot: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  create: {
    width: 52,
    height: 44,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: { opacity: pressedOpacity },
});
