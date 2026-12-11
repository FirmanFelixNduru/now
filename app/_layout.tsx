import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';

import { useNeedsOnboarding, useSignedIn } from '../src/features/auth/session';

// Keeps the tabs underneath when "new-post" is opened directly by a deep link.
export const unstable_settings = { anchor: '(tabs)' };

export default function RootLayout() {
  const signedIn = useSignedIn();
  const onboarding = useNeedsOnboarding();

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Protected
          guard={signedIn && !onboarding}
          redirectTo={signedIn ? '/onboarding' : '/login'}
        >
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="new-post" options={{ presentation: 'modal' }} />
        </Stack.Protected>
        <Stack.Protected
          guard={signedIn && onboarding}
          redirectTo={signedIn ? undefined : '/login'}
        >
          <Stack.Screen name="onboarding" />
        </Stack.Protected>
        <Stack.Protected guard={!signedIn} redirectTo={onboarding ? '/onboarding' : undefined}>
          <Stack.Screen name="login" />
          <Stack.Screen name="register" />
        </Stack.Protected>
      </Stack>
    </>
  );
}
