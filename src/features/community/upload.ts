// Media upload. Contract: docs/contracts/F3-3.md, section 5.3.
// Photos are re-encoded as JPEG (drops EXIF/GPS); videos get their location boxes blanked.
// Never log: paths, URIs and file contents are personal data.
import { File } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';

import { supabase } from '../../lib/supabase';
import { currentUserId } from '../auth/session';
import type { CommunityError, PostMedia } from './data';

export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;
const PHOTO_MAX_SIDE = 1440;

export type StoredMedia = {
  kind: 'photo' | 'video';
  path: string;
  thumbPath: string | null;
  width: number | null;
  height: number | null;
  durationMs: number | null;
};

// Re-encodes from the decoded bitmap, so no metadata survives. Never enlarges.
export async function shrinkToJpeg(uri: string, maxSide: number, compress: number) {
  const loaded = await ImageManipulator.manipulate(uri).renderAsync();
  const resized =
    Math.max(loaded.width, loaded.height) > maxSide
      ? await ImageManipulator.manipulate(loaded)
          .resize(loaded.width >= loaded.height ? { width: maxSide } : { height: maxSide })
          .renderAsync()
      : loaded;
  return resized.saveAsync({ format: SaveFormat.JPEG, compress });
}

const FREE = [0x66, 0x72, 0x65, 0x65]; // "free": players skip it, sizes and offsets stay valid
const LOCATION_BOXES = new Set(['udta', 'meta', 'uuid']);

// Pure. Blanks udta/meta/uuid at the top level and directly inside moov; null when moov is missing.
export function scrubVideoMetadata(bytes: Uint8Array): Uint8Array | null {
  const out = bytes.slice();
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  let foundMoov = false;
  const walk = (start: number, end: number, insideMoov: boolean) => {
    let at = start;
    while (at + 8 <= end) {
      let size = view.getUint32(at);
      let header = 8;
      if (size === 1) {
        if (at + 16 > end) break;
        size = view.getUint32(at + 8) * 2 ** 32 + view.getUint32(at + 12);
        header = 16;
      } else if (size === 0) {
        size = end - at;
      }
      if (size < header || at + size > end) break;
      const name = String.fromCharCode(...out.subarray(at + 4, at + 8));
      if (LOCATION_BOXES.has(name)) out.set(FREE, at + 4);
      else if (name === 'moov' && !insideMoov) {
        foundMoov = true;
        walk(at + header, at + size, true);
      }
      at += size;
    }
  };
  walk(0, out.length, false);
  return foundMoov ? out : null;
}

// Storage can answer HTTP 400 with the real code only in the body's `statusCode`, so both are read.
const statuses = (error: unknown) => {
  const { status, statusCode } = (error ?? {}) as { status?: unknown; statusCode?: unknown };
  return [Number(status), Number(statusCode)];
};
const rejected = (error: unknown): CommunityError =>
  statuses(error).some((code) => code === 413 || code === 415) ? 'invalid' : 'network';

type Result = { stored: StoredMedia | null; error: CommunityError | null };

// `target` names the files itself, so a resend finds what the earlier attempt already stored.
export async function uploadMedia(
  media: PostMedia,
  target?: { bucket: 'media' | 'dm'; base: string },
): Promise<Result> {
  const userId = currentUserId();
  if (userId === null) return { stored: null, error: 'network' };
  if (media.uri === null) return { stored: null, error: 'invalid' };
  const base =
    target?.base ?? `${userId}/${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  const bucket = supabase.storage.from(target?.bucket ?? 'media');
  // "Already exists" only counts as done for a named target; random names never collide.
  const failed = (error: unknown) => !!error && !(target && statuses(error).includes(409));

  try {
    if (media.kind === 'photo') {
      const photo = await shrinkToJpeg(media.uri, PHOTO_MAX_SIDE, 0.8);
      const bytes = await new File(photo.uri).bytes();
      const path = `${base}.jpg`;
      const { error } = await bucket.upload(path, bytes, {
        contentType: 'image/jpeg',
        upsert: false,
      });
      if (failed(error)) return { stored: null, error: rejected(error) };
      const { width, height } = photo;
      return {
        stored: { kind: 'photo', path, thumbPath: null, width, height, durationMs: null },
        error: null,
      };
    }

    const file = new File(media.uri);
    if (file.size > MAX_VIDEO_BYTES) return { stored: null, error: 'invalid' };
    const clean = scrubVideoMetadata(await file.bytes());
    // A video whose location cannot be removed is never uploaded.
    if (!clean || clean.byteLength > MAX_VIDEO_BYTES) return { stored: null, error: 'invalid' };
    const mov = media.uri.split('?')[0]?.toLowerCase().endsWith('.mov') ?? false;
    const path = `${base}.${mov ? 'mov' : 'mp4'}`;
    const { error } = await bucket.upload(path, clean, {
      contentType: mov ? 'video/quicktime' : 'video/mp4',
      upsert: false,
    });
    if (failed(error)) return { stored: null, error: rejected(error) };

    // The preview is optional: any failure leaves the tile grey.
    let thumbPath: string | null = null;
    if (media.thumbnailUri !== null) {
      const candidate = `${base}_t.jpg`;
      try {
        const preview = await new File(media.thumbnailUri).bytes();
        const { error: previewError } = await bucket.upload(candidate, preview, {
          contentType: 'image/jpeg',
          upsert: false,
        });
        if (!failed(previewError)) thumbPath = candidate;
      } catch {
        // Keep thumbPath null.
      }
    }
    return {
      stored: {
        kind: 'video',
        path,
        thumbPath,
        width: media.width || null,
        height: media.height || null,
        durationMs: media.durationMs,
      },
      error: null,
    };
  } catch {
    // Unreadable or undecodable local file.
    return { stored: null, error: 'invalid' };
  }
}
