import {
  DEFAULT_APP_UPDATE_REPO,
  parseAppUpdateRepo,
  resolveAppUpdateRepo,
} from '../../../src/features/appUpdate/config';
import {
  checkLatestRelease,
  isSafeReleaseDownloadUrl,
  openReleaseDownload,
  parseReleaseResponse,
} from '../../../src/features/appUpdate/githubReleases';

const REPO = 'FirmanFelixNduru/now';
const SHA256_HEX = 'a'.repeat(64);

function makeAsset(name: string, overrides: Record<string, unknown> = {}) {
  return {
    name,
    state: 'uploaded',
    size: 36_000_000,
    digest: `sha256:${SHA256_HEX}`,
    browser_download_url: `https://github.com/${REPO}/releases/download/v1.0.1/${name}`,
    ...overrides,
  };
}

describe('appUpdate config & githubReleases', () => {
  it('validates repo slug format strictly', () => {
    expect(DEFAULT_APP_UPDATE_REPO).toBe('FirmanFelixNduru/now');
    expect(parseAppUpdateRepo('FirmanFelixNduru/now')).toBe('FirmanFelixNduru/now');
    expect(parseAppUpdateRepo('https://github.com/a/b')).toBeNull();
    expect(parseAppUpdateRepo('../evil')).toBeNull();
    expect(parseAppUpdateRepo('owner/repo/extra')).toBeNull();
    expect(resolveAppUpdateRepo('invalid/repo/slug')).toBe(DEFAULT_APP_UPDATE_REPO);
  });

  it('selects arm64-v8a APK first and extracts metadata', () => {
    const payload = {
      tag_name: 'v1.0.1',
      draft: false,
      prerelease: false,
      body: '## Rilis Baru\n- Perbaikan **cepat**',
      published_at: '2026-12-14T12:00:00Z',
      assets: [
        makeAsset('now-online-x86_64.apk'),
        makeAsset('now-online-universal.apk'),
        makeAsset('now-online-arm64-v8a.apk'),
      ],
    };

    const result = parseReleaseResponse(payload, '1.0.0', REPO);
    expect(result).toEqual({
      status: 'update_available',
      release: {
        tagName: 'v1.0.1',
        version: '1.0.1',
        assetName: 'now-online-arm64-v8a.apk',
        downloadUrl: `https://github.com/${REPO}/releases/download/v1.0.1/now-online-arm64-v8a.apk`,
        sizeBytes: 36_000_000,
        sha256: SHA256_HEX,
        releaseNotes: '## Rilis Baru\n- Perbaikan **cepat**',
        publishedAt: '2026-12-14T12:00:00Z',
      },
    });
  });

  it('rejects draft, prerelease, downgrades, unuploaded assets, and pinned URL mismatches', () => {
    expect(
      parseReleaseResponse({ tag_name: 'v1.0.1', draft: true, prerelease: false, assets: [] }, '1.0.0', REPO),
    ).toEqual({ status: 'not_published' });

    expect(
      parseReleaseResponse({ tag_name: 'v1.0.1', draft: false, prerelease: true, assets: [] }, '1.0.0', REPO),
    ).toEqual({ status: 'not_published' });

    expect(
      parseReleaseResponse({ tag_name: 'v1.0.0', draft: false, prerelease: false, assets: [] }, '1.0.0', REPO),
    ).toEqual({ status: 'up_to_date', latestTag: 'v1.0.0' });

    expect(
      parseReleaseResponse({ tag_name: 'v0.9.9', draft: false, prerelease: false, assets: [] }, '1.0.0', REPO),
    ).toEqual({ status: 'up_to_date', latestTag: 'v0.9.9' });

    expect(
      parseReleaseResponse(
        {
          tag_name: 'v1.0.1',
          draft: false,
          prerelease: false,
          assets: [
            makeAsset('now-online-arm64-v8a.apk', { state: 'starter' }),
            makeAsset('now-online-universal.apk', {
              browser_download_url: `https://evil.example/${REPO}/releases/download/v1.0.1/now-online-universal.apk`,
            }),
            makeAsset('now-online-other.apk', {
              browser_download_url: `https://github.com/${REPO}/releases/download/v1.0.1/now-online-other.apk?token=1`,
            }),
          ],
        },
        '1.0.0',
        REPO,
      ),
    ).toEqual({ status: 'not_published' });
  });

  it('maps HTTP 404, 403/429, and network failures honestly', async () => {
    const fetch404 = jest.fn().mockResolvedValue({ status: 404, ok: false });
    expect(await checkLatestRelease('1.0.0', REPO, { fetchImpl: fetch404 })).toEqual({
      status: 'not_published',
    });

    const fetch429 = jest.fn().mockResolvedValue({ status: 429, ok: false });
    expect(await checkLatestRelease('1.0.0', REPO, { fetchImpl: fetch429 })).toEqual({
      status: 'rate_limited',
    });

    const fetch403 = jest.fn().mockResolvedValue({ status: 403, ok: false });
    expect(await checkLatestRelease('1.0.0', REPO, { fetchImpl: fetch403 })).toEqual({
      status: 'rate_limited',
    });

    const fetchErr = jest.fn().mockRejectedValue(new Error('Network down'));
    const netResult = await checkLatestRelease('1.0.0', REPO, { fetchImpl: fetchErr });
    expect(netResult.status).toBe('error');
  });

  it('enforces strict URL pinning in openReleaseDownload', async () => {
    const validUrl = `https://github.com/${REPO}/releases/download/v1.0.1/now-online-arm64-v8a.apk`;
    expect(isSafeReleaseDownloadUrl(validUrl, REPO)).toBe(true);
    expect(isSafeReleaseDownloadUrl(`${validUrl}?foo=bar`, REPO)).toBe(false);
    expect(isSafeReleaseDownloadUrl('https://evil.example/app.apk', REPO)).toBe(false);

    const openMock = jest.fn().mockResolvedValue(undefined);
    expect(await openReleaseDownload('https://evil.example/app.apk', REPO, openMock)).toBe(false);
    expect(openMock).not.toHaveBeenCalled();

    expect(await openReleaseDownload(validUrl, REPO, openMock)).toBe(true);
    expect(openMock).toHaveBeenCalledWith(validUrl);
  });
});
