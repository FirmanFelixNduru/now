import 'react-native-url-polyfill/auto';

import { createClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { AppState } from 'react-native';

import { fetchWithTimeout } from './fetchWithTimeout';

// Dot access is required: Expo only inlines EXPO_PUBLIC_* values written this way.
const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const key = process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
if (!url || !key) {
  throw new Error(
    'Missing EXPO_PUBLIC_SUPABASE_URL or EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY; copy .env.example to .env',
  );
}

// The session is stored encrypted (Keychain on iOS, Keystore on Android).
const storage = {
  async getItem(name: string) {
    try {
      return await SecureStore.getItemAsync(name);
    } catch {
      // An unreadable value (for example an invalidated Keystore key) signs the user out.
      await SecureStore.deleteItemAsync(name);
      return null;
    }
  },
  setItem: (name: string, value: string) => SecureStore.setItemAsync(name, value),
  removeItem: (name: string) => SecureStore.deleteItemAsync(name),
};

export const supabase = createClient(url, key, {
  // Covers database, auth and Storage requests.
  global: { fetch: fetchWithTimeout },
  // postgrest-js retries a failed read three more times by default, which turned the 15 s limit into
  // more than a minute before the error showed. Screens have their own "Coba lagi".
  db: { retry: false },
  auth: {
    storage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: 'pkce',
  },
});

// Token refresh only runs while the app is in the foreground.
AppState.addEventListener('change', (state) => {
  if (state === 'active') void supabase.auth.startAutoRefresh();
  else void supabase.auth.stopAutoRefresh();
});
