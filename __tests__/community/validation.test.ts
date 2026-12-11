// F3-1 acceptance criterion 2.
import { textLength, validatePost, validateReply } from '../../src/features/community/validation';

const photo = { kind: 'photo', uri: null, width: 1, height: 1 } as const;

it.each([
  ['empty string', '', null, 'empty'],
  ['spaces only', '   ', null, 'empty'],
  ['photo without text', '', photo, null],
  ['500 characters', 'a'.repeat(500), null, null],
  ['501 characters', 'a'.repeat(501), null, 'too_long'],
  ['501 characters with a photo', 'a'.repeat(501), photo, 'too_long'],
  ['500 emoji', '\u{1F3C3}'.repeat(500), null, null],
  ['501 emoji', '\u{1F3C3}'.repeat(501), null, 'too_long'],
  ['edge spaces', `  ${'a'.repeat(500)}\n `, null, null],
])('validatePost: %s', (_name, text, media, expected) => {
  expect(validatePost({ text, media })).toBe(expected);
});

it('validates replies and counts code points', () => {
  expect(validateReply('')).toBe('empty');
  expect(validateReply('ok')).toBeNull();
  expect(validateReply('a'.repeat(501))).toBe('too_long');
  expect(textLength(' \u{1F3C3}a ')).toBe(2);
});
