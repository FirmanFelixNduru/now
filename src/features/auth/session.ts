// Auth data layer. Contract: docs/contracts/F1-1.md, section 3.1.
import { useSyncExternalStore } from 'react';

export type AuthErrorCode = 'invalid_credentials' | 'email_taken' | 'username_taken' | 'network';
export type AuthResult = { error: AuthErrorCode | null };
export type SignInInput = { email: string; password: string };
export type SignUpInput = { name: string; username: string; email: string; password: string };

const DUMMY_DELAY_MS = 800;

// shortcut: in-memory dummy session, lost on reload; F1-3 replaces it with Supabase Auth.
let signedIn = false;
// shortcut: onboarding flag lives in memory only; a reload after Register skips onboarding. F1-3 decides whether to persist it.
let needsOnboarding = false;
const listeners = new Set<() => void>();

// Both flags change before one notification, so the route guards never see a half-updated pair.
function setSession(nextSignedIn: boolean, nextNeedsOnboarding: boolean) {
  signedIn = nextSignedIn;
  needsOnboarding = nextNeedsOnboarding;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const wait = () => new Promise<void>((resolve) => setTimeout(resolve, DUMMY_DELAY_MS));

function succeed(isNewAccount: boolean): AuthResult {
  setSession(true, isNewAccount);
  return { error: null };
}

// The dummy never reads the password.
export async function signIn({ email }: SignInInput): Promise<AuthResult> {
  await wait();
  if (email === 'salah@now.test') return { error: 'invalid_credentials' };
  if (email === 'offline@now.test') return { error: 'network' };
  return succeed(false);
}

export async function signUp({ email, username }: SignUpInput): Promise<AuthResult> {
  await wait();
  if (email === 'terdaftar@now.test') return { error: 'email_taken' };
  if (username === 'sudah.dipakai') return { error: 'username_taken' };
  if (email === 'offline@now.test') return { error: 'network' };
  return succeed(true);
}

export function signOut() {
  setSession(false, false);
}

export function finishOnboarding() {
  setSession(signedIn, false);
}

export function useNeedsOnboarding() {
  return useSyncExternalStore(subscribe, () => needsOnboarding);
}

export function useSignedIn() {
  return useSyncExternalStore(subscribe, () => signedIn);
}
