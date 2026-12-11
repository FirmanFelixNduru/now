// Gallery picker. Contract: docs/contracts/F3-1.md, section 3.3.
// No permission request and no camera: the system photo picker needs neither.
import { launchImageLibraryAsync } from 'expo-image-picker';

import type { PostMedia } from './data';

export async function pickMedia(
  kind: 'photo' | 'video',
): Promise<{ media: PostMedia | null; error: 'picker' | null }> {
  try {
    const result = await launchImageLibraryAsync({
      mediaTypes: kind === 'photo' ? ['images'] : ['videos'],
      allowsMultipleSelection: false,
      exif: false,
      base64: false,
      quality: 1,
    });
    const asset = result.canceled ? undefined : result.assets[0];
    if (!asset) return { media: null, error: null };
    const { uri, width, height, duration } = asset;
    return {
      media:
        kind === 'photo'
          ? { kind, uri, width, height }
          : { kind, uri, durationMs: duration ?? null },
      error: null,
    };
  } catch {
    return { media: null, error: 'picker' };
  }
}
