// F5-1 criterion 11: the profile form rules.
import { cleanBio, validateRegister, hasForbiddenBioChar, hasReservedWord, hasVisibleChar } from '../../src/features/auth/validation';
import type { ProfileDraft } from '../../src/features/profile/data';
import { validateProfile } from '../../src/features/profile/validation';

const DRAFT: ProfileDraft = { displayName: 'Rina', bio: null, sports: [], achievements: [] };
const check = (changes: Partial<ProfileDraft>) => validateProfile({ ...DRAFT, ...changes });
const RESERVED = 'Nama tidak boleh memuat kata coach, partner, admin, official, atau verified.';

it('accepts an empty bio, no sports and no achievements', () => {
  expect(check({})).toEqual({});
});

// One emoji is one character, as in the server's char_length.
it.each(['a', '🏃'])('counts "%s" as one character at every limit', (char) => {
  expect(check({ displayName: char.repeat(50) })).toEqual({});
  expect(check({ displayName: char.repeat(51) })).toEqual({
    displayName: 'Nama maksimal 50 karakter.',
  });
  expect(check({ bio: char.repeat(150) })).toEqual({});
  expect(check({ bio: char.repeat(151) })).toEqual({ bio: 'Bio maksimal 150 karakter.' });
  expect(check({ achievements: [char.repeat(80)] })).toEqual({});
  expect(check({ achievements: ['ok', char.repeat(81), char.repeat(81)] })).toEqual({
    achievements: 'Pencapaian maksimal 80 karakter.',
    achievementIndex: 1,
  });
});

it.each(['', '   ', '\t'])('asks for a name for %p', (displayName) => {
  expect(check({ displayName })).toEqual({ displayName: 'Nama belum diisi.' });
});

// The second one has a Cyrillic "o", the third is fullwidth.
it.each(['Coach Budi', 'Cоach', 'ｃｏａｃｈ', 'Badminton Admin'])(
  'refuses the reserved word in "%s"',
  (displayName) => {
    expect(check({ displayName })).toEqual({ displayName: RESERVED });
  },
);

it('allows "Badminton Lover" as a name, and reserved words in bio and achievements', () => {
  expect(
    check({
      displayName: 'Badminton Lover',
      bio: 'Dilatih coach X',
      achievements: ['Official partner run'],
    }),
  ).toEqual({});
});

// Text hygiene (migration 20261213090000). The same strings are checked in profile_test.sql.
const FORBIDDEN_NAME = 'Nama memuat karakter yang tidak diizinkan.';
const account = { username: 'rina.run', email: 'rina@example.com', password: 'rahasia123' };

it.each([
  ['right-to-left override', 'Rina \u202EhcaoC', FORBIDDEN_NAME],
  ['left-to-right mark', 'Rina\u200E', FORBIDDEN_NAME],
  ['isolate', 'Ri\u2066na', FORBIDDEN_NAME],
  ['Arabic letter mark', 'Ri\u061Cna', FORBIDDEN_NAME],
  ['newline', 'Rina\nDewi', FORBIDDEN_NAME],
  ['tab', 'Rina\tDewi', FORBIDDEN_NAME],
  ['control character', 'Ri\u0007na', FORBIDDEN_NAME],
  ['zero width space only', '\u200B', 'Nama belum diisi.'],
  ['Hangul filler only', '\u3164', 'Nama belum diisi.'],
  ['invisible mix', '\u3164\u2800\u00A0\u2060', 'Nama belum diisi.'],
])('refuses a name with %s, on Register too', (_label, name, message) => {
  expect(check({ displayName: name })).toEqual({ displayName: message });
  expect(validateRegister({ ...account, name })).toEqual({ name: message });
});

it.each([
  ['small capitals', 'ᴄᴏᴀᴄʜ Rina'],
  ['lunate sigma', '\u03F2oach'],
  ['capital lunate sigma', '\u03F9oach'],
  ['Hangul filler inside', 'co\u3164ach'],
  ['zero width space inside', 'co\u200Bach'],
  ['Cherokee capitals', 'ᏟOᎪᏟᎻ'],
  ['Cherokee small letters', '\uABAFo\uAB7A\uABAF\uAB8B'],
])('refuses a "coach" look-alike in %s', (_label, name) => {
  expect(check({ displayName: name })).toEqual({ displayName: RESERVED });
  expect(validateRegister({ ...account, name })).toEqual({ name: RESERVED });
});

it.each([
  'Rina Badminton',
  'José Nguyễn',
  'Ανδρέας',
  'Rina \u{1F469}\u200D\u{1F4BB}',
  '\u{1F3F3}\uFE0F\u200D\u{1F308}',
])('allows "%s" as a name and as an achievement', (text) => {
  expect(check({ displayName: text, bio: text, achievements: [text] })).toEqual({});
});

it.each([
  ['override', 'a\u202Eb'],
  ['newline', 'a\nb'],
  ['tab', 'a\tb'],
])('refuses an achievement with %s and names the row', (_label, title) => {
  expect(check({ achievements: ['ok', title] })).toEqual({
    achievements: 'Pencapaian memuat karakter yang tidak diizinkan.',
    achievementIndex: 1,
  });
});

it('refuses an achievement that shows nothing, and leaves a blank row out', () => {
  expect(check({ achievements: ['\u200B\u3164'] })).toEqual({
    achievements: 'Pencapaian belum diisi.',
    achievementIndex: 0,
  });
  expect(check({ achievements: ['   '] })).toEqual({});
});

it.each(['a\u202Eb', 'a\u200E', '\u2067a'])('refuses a bio with a direction control (%j)', (bio) => {
  expect(check({ bio })).toEqual({ bio: 'Bio memuat karakter yang tidak diizinkan.' });
});

it.each([
  [null, null],
  ['', null],
  [' \n\t\u200B\u2800\u3164', null],
  ['\n\u200B Lari \u3164\n', 'Lari'],
  ['a\r\nb\rc\u2028d\u2029e\u0085f', 'a\nb\nc\nd\ne\nf'],
  ['a\n\n\n\nb', 'a\n\nb'],
  ['a\r\n\r\n \r\n\u200B\r\nb', 'a\n\nb'],
  ['a\n\nb', 'a\n\nb'],
  ['\u{1F469}\u200D\u{1F4BB}', '\u{1F469}\u200D\u{1F4BB}'],
])('cleans the bio %j to %j', (raw, saved) => {
  expect(cleanBio(raw)).toBe(saved);
});

it('counts the bio limit after cleaning', () => {
  expect(check({ bio: `  ${'a'.repeat(150)}\n\u200B` })).toEqual({});
  expect(check({ bio: `${'a'.repeat(74)}\n\n\n\n${'b'.repeat(74)}` })).toEqual({});
});

// F5-1 security re-check.
it('treats more invisible characters as blank, but keeps emoji selectors', () => {
  expect(hasVisibleChar('\uFE0F\u206A\u{E0041}')).toBe(false);
  expect(cleanBio('\uFE0F')).toBeNull();
  expect(cleanBio('a\n\uFE0F\n\uFE0F\nb')).toBe('a\n\nb');
  expect(cleanBio('Suka lari \u2764\uFE0F')).toBe('Suka lari \u2764\uFE0F');
  expect(hasForbiddenBioChar('a\u0001b')).toBe(true);
  expect(hasForbiddenBioChar('a\n\tb')).toBe(false);
  expect(hasReservedWord('Co\u02BCach')).toBe(true);
  expect(hasReservedWord('Ad\u0640min')).toBe(true);
});
