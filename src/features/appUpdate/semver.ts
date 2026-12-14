// Pure SemVer parser and overflow-safe comparator for release tags.
// Contract: docs/contracts/F8-2-app-update.md §3.2.

export interface SemVer {
  major: string;
  minor: string;
  patch: string;
  preRelease: string[];
}

const SEMVER_RE =
  /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const DIGITS_ONLY_RE = /^\d+$/;

function isValidNumericToken(token: string): boolean {
  return DIGITS_ONLY_RE.test(token) && (token.length === 1 || !token.startsWith('0'));
}

function compareNumericStrings(a: string, b: string): number {
  const normA = a.replace(/^0+/, '') || '0';
  const normB = b.replace(/^0+/, '') || '0';
  if (normA.length !== normB.length) {
    return normA.length < normB.length ? -1 : 1;
  }
  if (normA === normB) return 0;
  return normA < normB ? -1 : 1;
}

export function parseSemVer(raw: string): SemVer | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = SEMVER_RE.exec(trimmed);
  if (!match) return null;

  const [, major, minor, patch, preRaw] = match;
  if (!isValidNumericToken(major) || !isValidNumericToken(minor) || !isValidNumericToken(patch)) {
    return null;
  }

  const preRelease = preRaw ? preRaw.split('.') : [];
  for (const ident of preRelease) {
    if (!ident) return null;
    if (DIGITS_ONLY_RE.test(ident) && !isValidNumericToken(ident)) {
      return null;
    }
  }

  return { major, minor, patch, preRelease };
}

export function parseReleaseTag(tagName: string): SemVer | null {
  if (typeof tagName !== 'string') return null;
  const trimmed = tagName.trim();
  if (!trimmed.startsWith('v')) return null;
  return parseSemVer(trimmed.slice(1));
}

export function compareSemVer(a: SemVer, b: SemVer): number {
  const majorCmp = compareNumericStrings(a.major, b.major);
  if (majorCmp !== 0) return majorCmp;

  const minorCmp = compareNumericStrings(a.minor, b.minor);
  if (minorCmp !== 0) return minorCmp;

  const patchCmp = compareNumericStrings(a.patch, b.patch);
  if (patchCmp !== 0) return patchCmp;

  const aPre = a.preRelease;
  const bPre = b.preRelease;
  if (aPre.length === 0 && bPre.length === 0) return 0;
  if (aPre.length === 0) return 1;
  if (bPre.length === 0) return -1;

  const len = Math.min(aPre.length, bPre.length);
  for (let i = 0; i < len; i += 1) {
    const segA = aPre[i];
    const segB = bPre[i];
    if (segA === segB) continue;

    const aIsNum = DIGITS_ONLY_RE.test(segA);
    const bIsNum = DIGITS_ONLY_RE.test(segB);
    if (aIsNum && bIsNum) {
      const cmp = compareNumericStrings(segA, segB);
      if (cmp !== 0) return cmp;
    } else if (aIsNum !== bIsNum) {
      return aIsNum ? -1 : 1;
    } else {
      return segA < segB ? -1 : 1;
    }
  }

  if (aPre.length === bPre.length) return 0;
  return aPre.length < bPre.length ? -1 : 1;
}

export function isNewerReleaseTag(installedVersion: string, candidateTag: string): boolean {
  const installed = parseSemVer(installedVersion);
  const candidate = parseReleaseTag(candidateTag);
  if (!installed || !candidate) return false;
  return compareSemVer(candidate, installed) > 0;
}
