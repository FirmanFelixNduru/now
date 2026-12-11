import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

// Keeps the tabs underneath when "new-post" is opened directly by a deep link.
export const unstable_settings = { anchor: '(tabs)' };

export default function RootLayout() {
  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="new-post" options={{ presentation: 'modal' }} />
      </Stack>
    </>
  );
}
