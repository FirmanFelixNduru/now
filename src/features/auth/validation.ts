// Client-side rules and messages. Contracts: F1-1 section 3.3, F1-3 section 4.3.
// These are for convenience only; the server enforces them.
import { textLength } from '../community/validation';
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

// Latin small capitals, then Cherokee capitals and small letters shaped like Latin letters.
const SMALL_CAPS = 'ᴀᴃᴄᴅᴆᴇᴊᴋᴌᴍᴎᴏᴑᴘᴙᴛᴜᴠᴡᴢʀʜɪꞮɴʟʏʙɢꜰ';
const SMALL_CAPS_TO = 'abcddejklmnooprtuvwzrhiinlybgf';
const CHEROKEE = 'ᎠᎡᎢᎥᎩᎪᎫᎬᎳᎷᎻᎽᏀᏂᏃᏏᏒᏔᏕᏙᏚᏞᏟᏢᏦᏧᏳᏴꭰꭱꭲꭵꭹꭺꭻꭼꮃꮇꮋꮍꮐꮒꮓꮟꮢꮤꮥꮩꮪꮮꮯꮲꮶꮷᏻᏼ';
const CHEROKEE_TO = 'drtiyajewmhyghzbrwsvslcpkdgbdrtiyajewmhyghzbrwsvslcpkdgb';
const FROM = LOOKALIKES_FROM + SMALL_CAPS + CHEROKEE;
const TO = LOOKALIKES_TO + SMALL_CAPS_TO + CHEROKEE_TO;

// Text direction controls can make a name read as something else.
const BIDI = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/;
const CONTROL = /\p{Cc}/u;
// Whitespace and characters that render as nothing. ZWJ stays allowed next to visible characters.
const BLANK = String.raw`(?:\s|\u0085|\u00AD|\u034F|\u115F|\u1160|\u180E|[\u200B-\u200F]|[\u2060-\u2064]|\u2800|\u3164|\uFEFF|\uFFA0)`;
// Also render as nothing, but emoji end with some of them, so they are never trimmed.
const IGNORABLE = String.raw`[\u17B4\u17B5\u180B-\u180F\u206A-\u206F\uFE00-\uFE0F\uFFF0-\uFFFB\u{1BCA0}-\u{1BCA3}\u{1D173}-\u{1D17A}\u{E0000}-\u{E0FFF}]`;
const UNSEEN = `(?:${BLANK}|${IGNORABLE})`;
const BLANKS = new RegExp(UNSEEN, 'gu');
const LEADING_BLANKS = new RegExp(`^${BLANK}+`);
const TRAILING_BLANKS = new RegExp(`${BLANK}+$`);

const LINE_BREAKS = /\r\n|[\v\f\r\u0085\u2028\u2029]/g;
// Three or more line breaks, with only blanks between them.
const EXTRA_LINES = new RegExp(String.raw`\n(?:(?:(?!\n)${UNSEEN})*\n){2,}`, 'gu');

// Bios may hold line breaks and tabs, but no other control character and no direction control.
export const hasForbiddenBioChar = (text: string) =>
  BIDI.test(text) || /[\u0000-\u0008\u000E-\u001F\u007F-\u0084\u0086-\u009F]/.test(text);
// For single-line fields: direction controls plus newline, tab and the other control characters.
export const hasForbiddenChar = (text: string) => BIDI.test(text) || CONTROL.test(text);
export const hasVisibleChar = (text: string) => text.replace(BLANKS, '') !== '';

// The bio as it is saved; null when nothing visible is left.
export function cleanBio(bio: string | null) {
  const text = (bio ?? '')
    .replace(LINE_BREAKS, '\n')
    .replace(LEADING_BLANKS, '')
    .replace(TRAILING_BLANKS, '')
    .replace(EXTRA_LINES, '\n\n');
  // Control characters are kept, so that the validation and the server still refuse them.
  return hasVisibleChar(text) || hasForbiddenBioChar(text) ? text : null;
}

// mirrors public.has_reserved_word (same steps, same table); the server enforces it.
export function hasReservedWord(text: string) {
  const folded = text
    .replace(/[\u03F2\u03F9]/g, 'c') // Greek lunate sigma; NFKD would turn it into a plain sigma
    .normalize('NFKD') // fullwidth and mathematical letters, and accents split off
    // Accents and invisible characters.
    .replace(/[\u0300-\u036F]|\u00AD|\u034F|\u115F|\u1160|\u180E|[\u200B-\u200F]|[\u2060-\u2064]|\uFEFF|[\u02B0-\u02FF]|\u0640|\u07FA|\uA788/g, '');
  const joined = Array.from(folded, (char) => {
    const index = FROM.indexOf(char);
    return index < 0 ? char : TO[index];
  })
    .join('')
    // Letters of other scripts stay, so they cannot be skipped over to form a word.
    .replace(/[^\p{L}\p{N}]/gu, '')
    .toLowerCase()
    // "badminton" contains "admin" and is allowed.
    .replace(/badminton/g, '');
  return RESERVED_USERNAME_WORDS.some((word) => joined.includes(word));
}

export function nameError(value: string) {
  const name = value.trim();
  if (!hasVisibleChar(name)) return 'Nama belum diisi.';
  if (hasForbiddenChar(name)) return 'Nama memuat karakter yang tidak diizinkan.';
  if (textLength(name) > 50) return 'Nama maksimal 50 karakter.';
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
