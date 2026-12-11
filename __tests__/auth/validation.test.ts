// F1-1 acceptance criterion 4 (docs/contracts/F1-1.md, section 3.3).
import {
  AUTH_ERROR_MESSAGES,
  RESERVED_USERNAME_WORDS,
  validateLogin,
  validateRegister,
} from '../../src/features/auth/validation';

const EMAIL_EMPTY = 'Email belum diisi.';
const EMAIL_FORMAT = 'Format email belum benar, contoh: nama@email.com.';
const PASSWORD_EMPTY = 'Kata sandi belum diisi.';
const PASSWORD_MIN = 'Kata sandi minimal 8 karakter.';
const PASSWORD_MAX = 'Kata sandi maksimal 72 karakter.';
const NAME_EMPTY = 'Nama belum diisi.';
const NAME_MAX = 'Nama maksimal 50 karakter.';
const USER_EMPTY = 'Username belum diisi.';
const USER_CHARS = 'Username hanya boleh berisi huruf kecil, angka, titik (.), dan garis bawah (_).';
const USER_LENGTH = 'Username harus 3–30 karakter.';
const USER_DOTS = 'Username tidak boleh diawali atau diakhiri titik, atau berisi dua titik berurutan.';
const USER_RESERVED = 'Username tidak boleh memuat kata coach, partner, admin, official, atau verified.';

const valid = { name: 'Dina', username: 'dina.run', email: 'dina@now.test', password: 'rahasia123' };

type Field = keyof typeof valid;
type Case = [string, string | undefined];

const register = (field: Field, value: string) =>
  validateRegister({ ...valid, [field]: value })[field];

it('returns an empty object for valid forms', () => {
  expect(validateRegister(valid)).toStrictEqual({});
  expect(validateLogin({ email: 'dina@now.test', password: 'x' })).toStrictEqual({});
});

it('reports every empty field', () => {
  expect(validateLogin({ email: '', password: '' })).toStrictEqual({
    email: EMAIL_EMPTY,
    password: PASSWORD_EMPTY,
  });
  expect(validateRegister({ name: '', username: '', email: '', password: '' })).toStrictEqual({
    name: NAME_EMPTY,
    username: USER_EMPTY,
    email: EMAIL_EMPTY,
    password: PASSWORD_EMPTY,
  });
});

const emails: Case[] = [
  ['', EMAIL_EMPTY],
  ['  ', EMAIL_EMPTY],
  ['dina', EMAIL_FORMAT],
  ['dina@now', EMAIL_FORMAT],
  ['@now.test', EMAIL_FORMAT],
  ['dina @now.test', EMAIL_FORMAT],
  ['dina@@now.test', EMAIL_FORMAT],
  ['dina@now.test', undefined],
  ['  Dina@Now.Test  ', undefined],
];

it.each(emails)('email %j on both forms gives %j', (value, message) => {
  expect(register('email', value)).toBe(message);
  expect(validateLogin({ email: value, password: 'x' }).email).toBe(message);
});

it.each<Case>([
  ['', PASSWORD_EMPTY],
  ['a', undefined],
  [' ', undefined],
  ['a'.repeat(200), undefined],
])('login password %j gives %j', (password, message) => {
  expect(validateLogin({ email: valid.email, password }).password).toBe(message);
});

it.each<Case>([
  ['', PASSWORD_EMPTY],
  ['a'.repeat(7), PASSWORD_MIN],
  ['a'.repeat(8), undefined],
  [' '.repeat(8), undefined], // never trimmed
  ['a'.repeat(72), undefined],
  ['a'.repeat(73), PASSWORD_MAX],
])('register password %j gives %j', (value, message) => {
  expect(register('password', value)).toBe(message);
});

it.each<Case>([
  ['', NAME_EMPTY],
  ['   ', NAME_EMPTY],
  ['D', undefined],
  ['a'.repeat(50), undefined],
  [`  ${'a'.repeat(50)}  `, undefined],
  ['a'.repeat(51), NAME_MAX],
])('name %j gives %j', (value, message) => {
  expect(register('name', value)).toBe(message);
});

it.each<Case>([
  ['', USER_EMPTY],
  ['   ', USER_EMPTY],
  ['Dina Run', USER_CHARS],
  ['Dina', USER_CHARS],
  ['dina-run', USER_CHARS],
  ['diná', USER_CHARS],
  ['a!', USER_CHARS], // the character rule comes before the length rule
  ['ab', USER_LENGTH],
  ['.a', USER_LENGTH], // the length rule comes before the dot rule
  ['a'.repeat(31), USER_LENGTH],
  ['.dina', USER_DOTS],
  ['dina.', USER_DOTS],
  ['di..na', USER_DOTS],
  ['.admin', USER_DOTS], // the dot rule comes before the reserved words
  ['coach', USER_RESERVED],
  ['dina.coach', USER_RESERVED],
  ['co.ach', USER_RESERVED],
  ['c_o_a_c_h', USER_RESERVED],
  ['admin_1', USER_RESERVED],
  ['official.now', USER_RESERVED],
  ['verifiedrun', USER_RESERVED],
  ['partnerlari', USER_RESERVED],
  ['abc', undefined],
  ['a'.repeat(30), undefined],
  ['dina.run', undefined],
  ['_dina_', undefined],
  [' dina.run ', undefined],
])('username %j gives %j', (value, message) => {
  expect(register('username', value)).toBe(message);
});

it('has the reserved words and server messages from the contract', () => {
  expect(RESERVED_USERNAME_WORDS).toEqual(['coach', 'partner', 'admin', 'official', 'verified']);
  expect(AUTH_ERROR_MESSAGES).toStrictEqual({
    invalid_credentials: 'Email atau kata sandi salah.',
    network: 'Tidak dapat terhubung. Periksa internet lalu coba lagi.',
    email_taken: 'Email ini sudah terdaftar. Silakan masuk.',
    username_taken: 'Username ini sudah dipakai.',
  });
});
