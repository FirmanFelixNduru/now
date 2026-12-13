// Every route in this group needs a signed-in user; the guard is in app/_layout.tsx.
import { Stack } from 'expo-router';

// Keeps the tabs underneath when "new-post" or "notifications" is opened directly by a deep link.
export const unstable_settings = { anchor: '(tabs)' };

export default function AppLayout() {
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="new-post" options={{ presentation: 'modal' }} />
      <Stack.Screen name="notifications" />
      <Stack.Screen name="messages/index" />
      <Stack.Screen name="messages/[username]" />
      <Stack.Screen name="report" options={{ presentation: 'modal' }} />
      <Stack.Screen name="blocked" />
      <Stack.Screen name="edit-profile" />
      <Stack.Screen name="settings" />
      <Stack.Screen name="delete-account" />
      <Stack.Screen name="post/[id]" />
      <Stack.Screen name="user/[username]" />
      <Stack.Screen name="story/[username]" options={{ presentation: 'fullScreenModal' }} />
    </Stack>
  );
}
