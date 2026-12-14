// Configuration and version helpers for standalone GitHub Releases update checks.
// Contract: docs/contracts/F8-2-app-update.md §3.1.
import Constants from 'expo-constants';

export const DEFAULT_APP_UPDATE_REPO = 'FirmanFelixNduru/now';
const REPO_SLUG_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function parseAppUpdateRepo(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!REPO_SLUG_RE.test(trimmed)) return null;
  const [owner, repo] = trimmed.split('/');
  if (!owner || !repo || owner === '.' || owner === '..' || repo === '.' || repo === '..') {
    return null;
  }
  return trimmed;
}

export function resolveAppUpdateRepo(override?: string | null): string {
  const candidate = override !== undefined ? override : process.env.EXPO_PUBLIC_APP_UPDATE_REPO;
  return parseAppUpdateRepo(candidate) ?? DEFAULT_APP_UPDATE_REPO;
}

export function getInstalledAppVersion(): string {
  const version = Constants.expoConfig?.version;
  if (typeof version === 'string' && version.trim().length > 0) {
    return version.trim();
  }
  return '1.0.0';
}
