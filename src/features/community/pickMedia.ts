// Gallery picker. Contracts: docs/contracts/F3-1.md, section 3.3, and F3-3.md, section 5.2.
// No permission request and no camera: the system photo picker needs neither.
import { launchImageLibraryAsync } from 'expo-image-picker';
import { getThumbnailAsync } from 'expo-video-thumbnails';

import type { PostMedia } from './data';
import { MAX_VIDEO_BYTES, shrinkToJpeg } from './upload';

const VIDEO_TYPES = ['video/mp4', 'video/quicktime'];

export async function pickMedia(
  kind: 'photo' | 'video',
): Promise<{ media: PostMedia | null; error: 'picker' | 'unsupported' | null }> {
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
    const { uri, width, height, duration, mimeType, fileSize } = asset;
    if (kind === 'photo') return { media: { kind, uri, width, height }, error: null };
    // shortcut: a missing mimeType passes here; the upload and the server still check type and size.
    if ((mimeType && !VIDEO_TYPES.includes(mimeType)) || (fileSize ?? 0) > MAX_VIDEO_BYTES) {
      return { media: null, error: 'unsupported' };
    }
    // Made once here and re-encoded (no EXIF); a failure only means the tile has no preview image.
    const preview = await getThumbnailAsync(uri, { time: 0 })
      .then((frame) => shrinkToJpeg(frame.uri, 720, 0.7))
      .catch(() => null);
    // The preview is already rotated upright, so its size is preferred over the picker's.
    const size = preview ?? { width, height };
    return {
      media: {
        kind,
        uri,
        durationMs: duration ?? null,
        thumbnailUri: preview?.uri ?? null,
        width: size.width || null,
        height: size.height || null,
      },
      error: null,
    };
  } catch {
    return { media: null, error: 'picker' };
  }
}
