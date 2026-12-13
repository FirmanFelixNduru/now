import { SplashScreen, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';

import { useNeedsOnboarding, useSessionReady, useSignedIn } from '../src/features/auth/session';
import { usePushDeepLink } from '../src/features/notifications/usePushDeepLink';

export const unstable_settings = { anchor: '(app)' };

// Held until the stored session is read, so Login does not flash for a signed-in user.
void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const ready = useSessionReady();
  const signedIn = useSignedIn();
  const onboarding = useNeedsOnboarding();

  usePushDeepLink();

  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);

  if (!ready) return null;

  return (
    <>
      <StatusBar style="dark" />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Protected
          guard={signedIn && !onboarding}
          redirectTo={signedIn ? '/onboarding' : '/login'}
        >
          <Stack.Screen name="(app)" />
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
        <Stack.Screen name="privacy" />
      </Stack>
    </>
  );
}
