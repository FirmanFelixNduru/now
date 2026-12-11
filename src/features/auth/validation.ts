// Client-side rules and messages. Contract: docs/contracts/F1-1.md, section 3.3.
// These are for convenience only; the server has to enforce them (F1-3).
import type { AuthErrorCode } from './session';

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

export const RESERVED_USERNAME_WORDS = ['coach', 'partner', 'admin', 'official', 'verified'] as const;

export const AUTH_ERROR_MESSAGES: Record<AuthErrorCode, string> = {
  invalid_credentials: 'Email atau kata sandi salah.',
  network: 'Tidak dapat terhubung. Periksa internet lalu coba lagi.',
  email_taken: 'Email ini sudah terdaftar. Silakan masuk.',
  username_taken: 'Username ini sudah dipakai.',
};

function emailError(value: string) {
  const email = value.trim();
  if (!email) return 'Email belum diisi.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return 'Format email belum benar, contoh: nama@email.com.';
  }
}

function newPasswordError(password: string) {
  if (!password) return 'Kata sandi belum diisi.';
  if (password.length < 8) return 'Kata sandi minimal 8 karakter.';
  if (password.length > 72) return 'Kata sandi maksimal 72 karakter.';
}

function nameError(value: string) {
  const name = value.trim();
  if (!name) return 'Nama belum diisi.';
  if (name.length > 50) return 'Nama maksimal 50 karakter.';
}

function usernameError(value: string) {
  const username = value.trim();
  if (!username) return 'Username belum diisi.';
  if (!/^[a-z0-9._]+$/.test(username)) {
    return 'Username hanya boleh berisi huruf kecil, angka, titik (.), dan garis bawah (_).';
  }
  if (username.length < 3 || username.length > 30) return 'Username harus 3–30 karakter.';
  if (username.startsWith('.') || username.endsWith('.') || username.includes('..')) {
    return 'Username tidak boleh diawali atau diakhiri titik, atau berisi dua titik berurutan.';
  }
  // shortcut: substring check only (no look-alikes such as c0ach); F1-3 enforces this on the server.
  const joined = username.replace(/[._]/g, '');
  if (RESERVED_USERNAME_WORDS.some((word) => joined.includes(word))) {
    return 'Username tidak boleh memuat kata coach, partner, admin, official, atau verified.';
  }
}

// Leaves out the fields that passed, so an empty object means the form is valid.
function failed<K extends string>(results: Record<K, string | undefined>): FieldErrors<K> {
  return Object.fromEntries(Object.entries(results).filter(([, message]) => message)) as FieldErrors<K>;
}

export function validateLogin(v: { email: string; password: string }) {
  return failed({
    email: emailError(v.email),
    password: v.password ? undefined : 'Kata sandi belum diisi.',
  });
}

export function validateRegister(v: {
  name: string;
  username: string;
  email: string;
  password: string;
}) {
  return failed({
    name: nameError(v.name),
    username: usernameError(v.username),
    email: emailError(v.email),
    password: newPasswordError(v.password),
  });
}
