// GitHub Releases API client with strict URL pinning, asset selection, and SemVer checks.
// Contract: docs/contracts/F8-2-app-update.md §3.2 & §4.
import * as Linking from 'expo-linking';

import { parseAppUpdateRepo } from './config';
import { truncateReleaseNotes } from './releaseNotes';
import { compareSemVer, parseReleaseTag, parseSemVer } from './semver';

const REQUEST_TIMEOUT_MS = 10_000;
const APK_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}\.apk$/;
const SHA256_DIGEST_RE = /^sha256:([a-fA-F0-9]{64})$/;

export interface ReleaseUpdate {
  tagName: string;
  version: string;
  assetName: string;
  downloadUrl: string;
  sizeBytes: number;
  sha256: string | null;
  releaseNotes: string;
  publishedAt: string | null;
}

export type ReleaseCheckResult =
  | { status: 'update_available'; release: ReleaseUpdate }
  | { status: 'up_to_date'; latestTag?: string }
  | { status: 'not_published' }
  | { status: 'rate_limited' }
  | { status: 'error'; message: string };

interface RawGitHubAsset {
  name?: unknown;
  state?: unknown;
  size?: unknown;
  digest?: unknown;
  browser_download_url?: unknown;
}

interface RawGitHubRelease {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  body?: unknown;
  published_at?: unknown;
  assets?: unknown;
}

function selectPreferredApkAsset(
  assets: RawGitHubAsset[],
  repoSlug: string,
  tagName: string,
): { name: string; downloadUrl: string; sizeBytes: number; sha256: string | null } | null {
  const validAssets: {
    name: string;
    downloadUrl: string;
    sizeBytes: number;
    sha256: string | null;
  }[] = [];

  for (const asset of assets) {
    if (!asset || typeof asset !== 'object') continue;
    if (asset.state !== 'uploaded') continue;
    if (typeof asset.name !== 'string' || !APK_NAME_RE.test(asset.name)) continue;
    if (typeof asset.size !== 'number' || !Number.isFinite(asset.size) || asset.size <= 0) {
      continue;
    }

    const expectedUrl = `https://github.com/${repoSlug}/releases/download/${tagName}/${asset.name}`;
    if (asset.browser_download_url !== expectedUrl) continue;

    const digestMatch =
      typeof asset.digest === 'string' ? SHA256_DIGEST_RE.exec(asset.digest.trim()) : null;

    validAssets.push({
      name: asset.name,
      downloadUrl: expectedUrl,
      sizeBytes: asset.size,
      sha256: digestMatch ? digestMatch[1].toLowerCase() : null,
    });
  }

  if (validAssets.length === 0) return null;

  const arm64 = validAssets.find((item) => item.name.toLowerCase().includes('arm64-v8a'));
  if (arm64) return arm64;

  const universal = validAssets.find((item) => item.name.toLowerCase().includes('universal'));
  if (universal) return universal;

  const nonX86 = validAssets.find((item) => !item.name.toLowerCase().includes('x86_64'));
  return nonX86 ?? validAssets[0];
}

export function parseReleaseResponse(
  payload: unknown,
  installedVersion: string,
  repoSlug: string,
): ReleaseCheckResult {
  const validRepo = parseAppUpdateRepo(repoSlug);
  const installed = parseSemVer(installedVersion);
  if (!validRepo || !installed) {
    return { status: 'error', message: 'Konfigurasi versi atau repositori tidak valid.' };
  }

  if (!payload || typeof payload !== 'object') {
    return { status: 'error', message: 'Respons rilis tidak valid.' };
  }

  const raw = payload as RawGitHubRelease;
  if (raw.draft === true || raw.prerelease === true) {
    return { status: 'not_published' };
  }

  if (typeof raw.tag_name !== 'string') {
    return { status: 'not_published' };
  }

  const tagName = raw.tag_name.trim();
  const candidateSemVer = parseReleaseTag(tagName);
  if (!candidateSemVer) {
    return { status: 'not_published' };
  }

  if (compareSemVer(candidateSemVer, installed) <= 0) {
    return { status: 'up_to_date', latestTag: tagName };
  }

  const rawAssets = Array.isArray(raw.assets) ? (raw.assets as RawGitHubAsset[]) : [];
  const selectedAsset = selectPreferredApkAsset(rawAssets, validRepo, tagName);
  if (!selectedAsset) {
    return { status: 'not_published' };
  }

  const publishedAt =
    typeof raw.published_at === 'string' && raw.published_at.trim()
      ? raw.published_at.trim()
      : null;

  return {
    status: 'update_available',
    release: {
      tagName,
      version: tagName.slice(1),
      assetName: selectedAsset.name,
      downloadUrl: selectedAsset.downloadUrl,
      sizeBytes: selectedAsset.sizeBytes,
      sha256: selectedAsset.sha256,
      releaseNotes: truncateReleaseNotes(typeof raw.body === 'string' ? raw.body : ''),
      publishedAt,
    },
  };
}

export async function checkLatestRelease(
  installedVersion: string,
  repoSlug: string,
  options?: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<ReleaseCheckResult> {
  const validRepo = parseAppUpdateRepo(repoSlug);
  if (!validRepo) {
    return { status: 'error', message: 'Konfigurasi repositori pembaruan tidak valid.' };
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const controller = new AbortController();

  const onExternalAbort = () => controller.abort();
  if (options?.signal) {
    if (options.signal.aborted) {
      return { status: 'error', message: 'Pemeriksaan pembaruan dibatalkan.' };
    }
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(`https://api.github.com/repos/${validRepo}/releases/latest`, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      },
      signal: controller.signal,
    });

    if (response.status === 404) {
      return { status: 'not_published' };
    }
    if (response.status === 403 || response.status === 429) {
      return { status: 'rate_limited' };
    }
    if (!response.ok) {
      return {
        status: 'error',
        message: 'Pembaruan belum bisa diperiksa. Coba lagi nanti.',
      };
    }

    const payload: unknown = await response.json();
    return parseReleaseResponse(payload, installedVersion, validRepo);
  } catch {
    return {
      status: 'error',
      message: 'Pembaruan belum bisa diperiksa. Periksa koneksi dan coba lagi.',
    };
  } finally {
    clearTimeout(timer);
    if (options?.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function isSafeReleaseDownloadUrl(downloadUrl: string, repoSlug: string): boolean {
  const validRepo = parseAppUpdateRepo(repoSlug);
  if (!validRepo || typeof downloadUrl !== 'string') return false;

  const prefix = `https://github.com/${validRepo}/releases/download/`;
  if (!downloadUrl.startsWith(prefix)) return false;

  const remainder = downloadUrl.slice(prefix.length);
  if (!remainder || remainder.includes('?') || remainder.includes('#') || remainder.includes('..')) {
    return false;
  }

  const segments = remainder.split('/');
  if (segments.length !== 2) return false;

  const [tag, fileName] = segments;
  if (!parseReleaseTag(tag)) return false;
  if (!APK_NAME_RE.test(fileName)) return false;

  return true;
}

export async function openReleaseDownload(
  downloadUrl: string,
  repoSlug: string,
  openUrlImpl: (url: string) => Promise<unknown> = Linking.openURL,
): Promise<boolean> {
  if (!isSafeReleaseDownloadUrl(downloadUrl, repoSlug)) {
    return false;
  }
  try {
    await openUrlImpl(downloadUrl);
    return true;
  } catch {
    return false;
  }
}
