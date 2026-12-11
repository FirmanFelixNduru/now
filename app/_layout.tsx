import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { useSignedIn } from '../src/features/auth/session';

// Keeps the tabs underneath when "new-post" is opened directly by a deep link.
export const unstable_settings = { anchor: '(tabs)' };

export default function RootLayout() {
  const signedIn = useSignedIn();

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Protected guard={signedIn} redirectTo="/login">
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="new-post" options={{ presentation: 'modal' }} />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="login" />
          <Stack.Screen name="register" />
        </Stack.Protected>
      </Stack>
    </>
  );
}
