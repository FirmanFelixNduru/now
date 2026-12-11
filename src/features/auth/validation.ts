// Client-side rules and messages. Contracts: F1-1 section 3.3, F1-3 section 4.3.
// These are for convenience only; the server enforces them.
import type { AuthErrorCode } from './session';

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

export const RESERVED_USERNAME_WORDS = ['coach', 'partner', 'admin', 'official', 'verified'] as const;

export const AUTH_ERROR_MESSAGES: Record<AuthErrorCode, string> = {
  invalid_credentials: 'Email atau kata sandi salah.',
  network: 'Tidak dapat terhubung. Periksa internet lalu coba lagi.',
  email_taken: 'Email ini sudah terdaftar. Silakan masuk.',
  username_taken: 'Username ini sudah dipakai.',
  server: 'Terjadi kendala di server. Coba lagi beberapa saat lagi.',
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
  // The server hashes with bcrypt, which is limited to 72 bytes, not 72 characters.
  if (new TextEncoder().encode(password).length > 72) return 'Kata sandi maksimal 72 karakter.';
}

// Letters of other alphabets that look like the Latin letter at the same position below.
const LOOKALIKES_FROM = 'авгекмнорстухіјѕԁԛԝһӏѵАВЕКМНОРСТУХІЈЅԀԚԜҺӀѴαεικνορτυχΑΒΕΖΗΙΚΜΝΟΡΤΥΧıɑɡօո';
const LOOKALIKES_TO = 'abrekmhopctyxijsdqwhlvabekmhopctyxijsdqwhivaeikvoptuxabezhikmnoptyxiagon';

// mirrors public.has_reserved_word (same steps, same table); the server enforces it.
export function hasReservedWord(text: string) {
  const folded = text
    .normalize('NFKD') // fullwidth and mathematical letters, and accents split off
    .replace(/[\u0300-\u036F\u00AD\u034F\u200B-\u200F\u2060\uFEFF]/g, ''); // accents, invisibles
  const joined = Array.from(folded, (char) => {
    const index = LOOKALIKES_FROM.indexOf(char);
    return index < 0 ? char : LOOKALIKES_TO[index];
  })
    .join('')
    // Letters of other scripts stay, so they cannot be skipped over to form a word.
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase()
    // "badminton" contains "admin" and is allowed.
    .replace(/badminton/g, '');
  return RESERVED_USERNAME_WORDS.some((word) => joined.includes(word));
}

function nameError(value: string) {
  const name = value.trim();
  if (!name) return 'Nama belum diisi.';
  if (name.length > 50) return 'Nama maksimal 50 karakter.';
  if (hasReservedWord(name)) {
    return 'Nama tidak boleh memuat kata coach, partner, admin, official, atau verified.';
  }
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
  if (hasReservedWord(username)) {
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
