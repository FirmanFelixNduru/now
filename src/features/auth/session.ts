// Auth data layer. Contract: docs/contracts/F1-3.md, section 4.2.
// Never log, and never pass server error text on to the screens.
import { isAuthApiError, isAuthRetryableFetchError } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';

import { supabase } from '../../lib/supabase';

export type AuthErrorCode =
  | 'invalid_credentials'
  | 'email_taken'
  | 'username_taken'
  | 'network'
  | 'server';
export type AuthResult = { error: AuthErrorCode | null };
export type SignInInput = { email: string; password: string };
export type SignUpInput = { name: string; username: string; email: string; password: string };

let ready = false;
let userId: string | null = null;
// shortcut: in memory only, so closing the app during onboarding skips it (F1-3, question 1).
let needsOnboarding = false;
let pendingSignUp = false;
let userChanges = 0;
const listeners = new Set<() => void>();
const beforeSignOutHandlers = new Set<(uid: string) => Promise<void>>();
const BEFORE_SIGN_OUT_BUDGET_MS = 2500;

// All values change before one notification, so the route guards never see a half-updated set.
function setSession(nextUserId: string | null, nextNeedsOnboarding: boolean) {
  if (nextUserId !== userId) userChanges += 1;
  ready = true;
  userId = nextUserId;
  needsOnboarding = nextNeedsOnboarding;
  listeners.forEach((listener) => listener());
}

// Only update state here: calling Supabase from inside this callback can deadlock the client.
supabase.auth.onAuthStateChange((_event, session) => {
  const id = session?.user.id ?? null;
  setSession(id, id !== null && (id === userId ? needsOnboarding : pendingSignUp));
});

export function subscribeToSession(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function registerBeforeSignOut(handler: (uid: string) => Promise<void>) {
  beforeSignOutHandlers.add(handler);
  return () => {
    beforeSignOutHandlers.delete(handler);
  };
}

function authError(error: unknown, known: Record<string, AuthErrorCode>): AuthResult {
  if (isAuthRetryableFetchError(error)) return { error: 'network' };
  return { error: (isAuthApiError(error) && known[error.code ?? '']) || 'server' };
}

export async function signIn({ email, password }: SignInInput): Promise<AuthResult> {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (!error) return { error: null };
  return authError(error, { invalid_credentials: 'invalid_credentials' });
}

export async function signUp({ name, username, email, password }: SignUpInput): Promise<AuthResult> {
  const check = await supabase.rpc('is_username_available', { p_username: username });
  if (check.error) return { error: check.status === 0 ? 'network' : 'server' };
  if (check.data === false) return { error: 'username_taken' };

  // The SIGNED_IN event fires before signUp resolves, so the flag has to be set beforehand.
  pendingSignUp = true;
  try {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { username, display_name: name } },
    });
    if (error) {
      return authError(error, { user_already_exists: 'email_taken', email_exists: 'email_taken' });
    }
    // No session means email confirmation is switched on, which the app does not support.
    return { error: data.session ? null : 'server' };
  } finally {
    pendingSignUp = false;
  }
}

export async function signOut(): Promise<void> {
  const before = userChanges;
  const activeUserId = userId;
  if (activeUserId && beforeSignOutHandlers.size > 0) {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const work = Promise.allSettled(
      Array.from(beforeSignOutHandlers, (handler) =>
        Promise.resolve().then(() => handler(activeUserId)),
      ),
    ).then(() => undefined);
    const budget = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, BEFORE_SIGN_OUT_BUDGET_MS);
    });
    await Promise.race([work, budget]);
    if (timer !== null) clearTimeout(timer);
  }
  if (userChanges !== before) return;
  try {
    await supabase.auth.signOut({ scope: 'local' });
  } catch {
    // The state is cleared below.
  }
  // If the user already changed (SIGNED_OUT, or a new sign-in while the request was pending),
  // clearing again would wipe the newer session.
  if (userChanges === before) setSession(null, false);
}

export function finishOnboarding() {
  setSession(userId, false);
}

export function currentUserId() {
  return userId;
}

export function currentSessionVersion() {
  return userChanges;
}

export function useSessionVersion() {
  return useSyncExternalStore(subscribeToSession, currentSessionVersion);
}

export function useNeedsOnboarding() {
  return useSyncExternalStore(subscribeToSession, () => needsOnboarding);
}

export function useSignedIn() {
  return useSyncExternalStore(subscribeToSession, () => userId !== null);
}

export function useSessionReady() {
  return useSyncExternalStore(subscribeToSession, () => ready);
}
