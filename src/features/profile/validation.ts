// Profile form rules. Contract: docs/contracts/F5-1.md, section 3.2.
// These are for convenience only; the server enforces them.
import {
  cleanBio,
  hasForbiddenBioChar,
  hasForbiddenChar,
  hasVisibleChar,
  nameError,
  type FieldErrors,
} from '../auth/validation';
import { textLength } from '../community/validation';
import { BIO_MAX_LENGTH } from '../onboarding/data';
import { ACHIEVEMENT_MAX, type ProfileDraft } from './data';

export type ProfileErrors = FieldErrors<'displayName' | 'bio' | 'achievements'> & {
  achievementIndex?: number; // row of the first title that is rejected
};

// An empty object means the draft is valid.
export function validateProfile(draft: ProfileDraft): ProfileErrors {
  const errors: ProfileErrors = {};
  const name = nameError(draft.displayName);
  if (name) errors.displayName = name;
  if (hasForbiddenBioChar(draft.bio ?? '')) {
    errors.bio = 'Bio memuat karakter yang tidak diizinkan.';
  } else if (textLength(cleanBio(draft.bio) ?? '') > BIO_MAX_LENGTH) {
    errors.bio = `Bio maksimal ${BIO_MAX_LENGTH} karakter.`;
  }
  for (const [index, raw] of draft.achievements.entries()) {
    const title = raw.trim();
    if (!title) continue; // blank rows are left out on save
    const message = !hasVisibleChar(title)
      ? 'Pencapaian belum diisi.'
      : hasForbiddenChar(title)
        ? 'Pencapaian memuat karakter yang tidak diizinkan.'
        : textLength(title) > ACHIEVEMENT_MAX
          ? `Pencapaian maksimal ${ACHIEVEMENT_MAX} karakter.`
          : undefined;
    if (message) {
      errors.achievements = message;
      errors.achievementIndex = index;
      break;
    }
  }
  return errors;
}
