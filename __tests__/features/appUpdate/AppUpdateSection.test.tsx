import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Linking from 'expo-linking';

import { AppUpdateSection } from '../../../src/features/appUpdate/AppUpdateSection';
import * as githubReleases from '../../../src/features/appUpdate/githubReleases';

describe('AppUpdateSection', () => {
  const repoSlug = 'FirmanFelixNduru/now';

  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it('renders installed version and handles up-to-date, 404, rate-limit, and network error states', async () => {
    const checkSpy = jest
      .spyOn(githubReleases, 'checkLatestRelease')
      .mockResolvedValueOnce({ status: 'up_to_date', latestTag: 'v1.0.0' })
      .mockResolvedValueOnce({ status: 'not_published' })
      .mockResolvedValueOnce({ status: 'rate_limited' })
      .mockResolvedValueOnce({
        status: 'error',
        message: 'Pembaruan belum bisa diperiksa. Periksa koneksi dan coba lagi.',
      });

    await render(<AppUpdateSection installedVersion="1.0.0" repoSlug={repoSlug} />);

    expect(screen.getByText('Pembaruan aplikasi')).toBeTruthy();
    expect(screen.getByText('Versi terpasang 1.0.0')).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Cek pembaruan' }));
    await waitFor(() => expect(screen.getByText('Aplikasi sudah versi terbaru.')).toBeTruthy());

    await fireEvent.press(screen.getByRole('button', { name: 'Cek pembaruan' }));
    await waitFor(() => expect(screen.getByText('Rilis publik belum tersedia.')).toBeTruthy());

    await fireEvent.press(screen.getByRole('button', { name: 'Cek pembaruan' }));
    await waitFor(() =>
      expect(screen.getByText('Batas permintaan GitHub tercapai. Coba lagi nanti.')).toBeTruthy(),
    );

    await fireEvent.press(screen.getByRole('button', { name: 'Cek pembaruan' }));
    await waitFor(() =>
      expect(
        screen.getByText('Pembaruan belum bisa diperiksa. Periksa koneksi dan coba lagi.'),
      ).toBeTruthy(),
    );

    expect(checkSpy).toHaveBeenCalledTimes(4);
  });

  it('renders formatted release notes, metadata, and opens browser download URL', async () => {
    const downloadUrl = `https://github.com/${repoSlug}/releases/download/v1.0.1/now-online-arm64-v8a.apk`;
    const sha256 = 'b'.repeat(64);

    jest.spyOn(githubReleases, 'checkLatestRelease').mockResolvedValueOnce({
      status: 'update_available',
      release: {
        tagName: 'v1.0.1',
        version: '1.0.1',
        assetName: 'now-online-arm64-v8a.apk',
        downloadUrl,
        sizeBytes: 36 * 1024 * 1024,
        sha256,
        releaseNotes: '## Apa yang baru\n- Perbaikan **performa**',
        publishedAt: '2026-12-14T12:00:00Z',
      },
    });
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValueOnce(true);

    await render(<AppUpdateSection installedVersion="1.0.0" repoSlug={repoSlug} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Cek pembaruan' }));

    await waitFor(() => expect(screen.getByText('Versi 1.0.1 tersedia')).toBeTruthy());
    expect(screen.getByText('Apa yang baru')).toBeTruthy();
    expect(screen.getByText('Ukuran APK 36.0 MiB')).toBeTruthy();
    expect(screen.getByLabelText(`SHA-256 ${sha256}`)).toBeTruthy();

    await fireEvent.press(screen.getByRole('button', { name: 'Unduh pembaruan' }));
    await waitFor(() => expect(openUrlSpy).toHaveBeenCalledWith(downloadUrl));
  });

  it('shows friendly error when opening download URL fails and guards unmount', async () => {
    const downloadUrl = `https://github.com/${repoSlug}/releases/download/v1.0.1/now-online-arm64-v8a.apk`;

    let resolvePending: ((value: githubReleases.ReleaseCheckResult) => void) | undefined;
    jest
      .spyOn(githubReleases, 'checkLatestRelease')
      .mockResolvedValueOnce({
        status: 'update_available',
        release: {
          tagName: 'v1.0.1',
          version: '1.0.1',
          assetName: 'now-online-arm64-v8a.apk',
          downloadUrl,
          sizeBytes: 1024 * 1024,
          sha256: null,
          releaseNotes: '',
          publishedAt: null,
        },
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePending = resolve;
          }),
      );
    jest.spyOn(Linking, 'openURL').mockRejectedValueOnce(new Error('No browser'));

    const { unmount } = await render(
      <AppUpdateSection installedVersion="1.0.0" repoSlug={repoSlug} />,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Cek pembaruan' }));

    await waitFor(() => expect(screen.getByText('Versi 1.0.1 tersedia')).toBeTruthy());
    await fireEvent.press(screen.getByRole('button', { name: 'Unduh pembaruan' }));
    await waitFor(() =>
      expect(screen.getByText('Tautan unduhan belum bisa dibuka. Coba lagi nanti.')).toBeTruthy(),
    );

    // Start a second check and unmount before it resolves.
    await fireEvent.press(screen.getByRole('button', { name: 'Cek pembaruan' }));
    await unmount();
    resolvePending?.({ status: 'up_to_date' });
  });
});
