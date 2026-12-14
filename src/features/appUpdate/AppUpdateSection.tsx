// Monochrome Settings section for checking and downloading GitHub Release APK updates.
// Contract: docs/contracts/F8-2-app-update.md §3.3 & docs/DESIGN.md.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { colors, space, typography } from '../../theme';
import { decorative } from '../search/parts';
import { getInstalledAppVersion, resolveAppUpdateRepo } from './config';
import {
  checkLatestRelease,
  openReleaseDownload,
  type ReleaseCheckResult,
} from './githubReleases';
import { parseReleaseNotes, type ReleaseNoteSpan } from './releaseNotes';

function formatApkSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function formatSha256(sha256: string): string {
  if (sha256.length <= 20) return sha256;
  return `${sha256.slice(0, 12)}…${sha256.slice(-8)}`;
}

function renderSpans(spans: ReleaseNoteSpan[]) {
  return spans.map((span, idx) =>
    span.bold ? (
      <Text key={idx} style={styles.noteBold}>
        {span.text}
      </Text>
    ) : (
      <Text key={idx}>{span.text}</Text>
    ),
  );
}

export function AppUpdateSection({
  installedVersion = getInstalledAppVersion(),
  repoSlug = resolveAppUpdateRepo(),
}: {
  installedVersion?: string;
  repoSlug?: string;
}) {
  const [checking, setChecking] = useState(false);
  const [opening, setOpening] = useState(false);
  const [result, setResult] = useState<ReleaseCheckResult | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestSeqRef.current += 1;
      abortRef.current?.abort();
    };
  }, []);

  const handleCheck = async () => {
    const seq = requestSeqRef.current + 1;
    requestSeqRef.current = seq;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setChecking(true);
    setDownloadError(null);

    const nextResult = await checkLatestRelease(installedVersion, repoSlug, {
      signal: controller.signal,
    });

    if (!mountedRef.current || requestSeqRef.current !== seq) {
      return;
    }

    setResult(nextResult);
    setChecking(false);
  };

  const handleDownload = async (downloadUrl: string) => {
    if (opening) return;
    setOpening(true);
    setDownloadError(null);

    const opened = await openReleaseDownload(downloadUrl, repoSlug);
    if (!mountedRef.current) return;

    if (!opened) {
      setDownloadError('Tautan unduhan belum bisa dibuka. Coba lagi nanti.');
    }
    setOpening(false);
  };

  const statusCopy =
    result?.status === 'up_to_date'
      ? 'Aplikasi sudah versi terbaru.'
      : result?.status === 'not_published'
        ? 'Rilis publik belum tersedia.'
        : result?.status === 'rate_limited'
          ? 'Batas permintaan GitHub tercapai. Coba lagi nanti.'
          : result?.status === 'error'
            ? result.message
            : null;

  const notes =
    result?.status === 'update_available' ? parseReleaseNotes(result.release.releaseNotes) : [];

  return (
    <View style={styles.container}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>
        Pembaruan aplikasi
      </Text>
      <Text style={styles.versionText}>Versi terpasang {installedVersion}</Text>

      <View style={styles.actionWrap}>
        <Button
          label="Cek pembaruan"
          variant="secondary"
          loading={checking}
          disabled={checking}
          onPress={() => {
            void handleCheck();
          }}
        />
      </View>

      {statusCopy ? (
        <View style={styles.statusRow}>
          <Ionicons
            name={
              result?.status === 'up_to_date'
                ? 'checkmark-circle-outline'
                : result?.status === 'error'
                  ? 'alert-circle-outline'
                  : 'information-circle-outline'
            }
            size={18}
            color={colors.text}
            {...decorative}
          />
          <Text accessibilityLiveRegion="polite" style={styles.statusText}>
            {statusCopy}
          </Text>
        </View>
      ) : null}

      {result?.status === 'update_available' ? (
        <Card tone="surface" style={styles.releaseCard}>
          <Text style={styles.releaseTitle}>Versi {result.release.version} tersedia</Text>

          {notes.length > 0 ? (
            <View style={styles.notesWrap}>
              {notes.map((block, index) => {
                if (block.type === 'heading') {
                  return (
                    <Text key={index} style={styles.noteHeading}>
                      {renderSpans(block.spans)}
                    </Text>
                  );
                }
                if (block.type === 'bullet') {
                  return (
                    <View key={index} style={styles.bulletRow}>
                      <Text style={styles.bulletMark}>•</Text>
                      <Text style={styles.noteBody}>{renderSpans(block.spans)}</Text>
                    </View>
                  );
                }
                return (
                  <Text key={index} style={styles.noteBody}>
                    {renderSpans(block.spans)}
                  </Text>
                );
              })}
            </View>
          ) : null}

          <View style={styles.metaWrap}>
            <Text style={styles.metaText}>
              Ukuran APK {formatApkSize(result.release.sizeBytes)}
            </Text>
            {result.release.sha256 ? (
              <Text
                accessibilityLabel={`SHA-256 ${result.release.sha256}`}
                style={styles.metaMono}
              >
                SHA-256 {formatSha256(result.release.sha256)}
              </Text>
            ) : null}
          </View>

          <Button
            label="Unduh pembaruan"
            variant="primary"
            loading={opening}
            disabled={opening}
            onPress={() => {
              void handleDownload(result.release.downloadUrl);
            }}
          />

          {downloadError ? (
            <Text accessibilityLiveRegion="polite" style={styles.errorText}>
              {downloadError}
            </Text>
          ) : null}
        </Card>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: space.xl,
    paddingVertical: space.md,
    gap: space.sm,
  },
  sectionTitle: {
    ...typography.sectionTitle,
    color: colors.text,
  },
  versionText: {
    ...typography.caption,
    color: colors.textMuted,
  },
  actionWrap: {
    alignSelf: 'flex-start',
    paddingTop: space.xs,
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
    paddingTop: space.xs,
  },
  statusText: {
    ...typography.caption,
    color: colors.text,
    flex: 1,
  },
  releaseCard: {
    gap: space.sm,
    marginTop: space.xs,
  },
  releaseTitle: {
    ...typography.label,
    fontWeight: '700',
    color: colors.text,
  },
  notesWrap: {
    gap: space.xs,
  },
  noteHeading: {
    ...typography.label,
    fontWeight: '700',
    color: colors.text,
    paddingTop: space.xs,
  },
  bulletRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: space.sm,
  },
  bulletMark: {
    ...typography.caption,
    color: colors.text,
  },
  noteBody: {
    ...typography.caption,
    color: colors.text,
    flex: 1,
  },
  noteBold: {
    fontWeight: '700',
    color: colors.text,
  },
  metaWrap: {
    gap: 2,
    paddingVertical: space.xs,
  },
  metaText: {
    ...typography.caption,
    color: colors.textMuted,
  },
  metaMono: {
    ...typography.small,
    color: colors.textMuted,
    fontFamily: 'monospace',
  },
  errorText: {
    ...typography.caption,
    color: colors.text,
  },
});
