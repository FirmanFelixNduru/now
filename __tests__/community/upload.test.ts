// F3-3 acceptance criteria 17 and 18a (docs/contracts/F3-3.md, sections 5.3 and 10.2).
import { File } from 'expo-file-system';

import { scrubVideoMetadata, uploadMedia } from '../../src/features/community/upload';
import { boxes, box, concat, filled } from '../helpers/mp4';
import * as rec from '../helpers/recordingSupabase';

jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));
jest.mock('expo-file-system', () => ({ File: jest.fn() }));
jest.mock('expo-image-manipulator', () => {
  const image = { width: 0, height: 0, saveAsync: jest.fn() };
  const context = { resize: jest.fn(), renderAsync: jest.fn() };
  return {
    SaveFormat: { JPEG: 'jpeg' },
    ImageManipulator: { manipulate: jest.fn(() => context) },
    __image: image,
    __context: context,
  };
});

const mm = jest.requireMock('expo-image-manipulator');
const MiB = 1024 * 1024;
const UID = '5d0b3a52-9c1e-4a77-8d0e-0f4b8b6f1a01';
const PATH = /^[0-9a-f-]{36}\/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$/;
const files = new Map<string, { size?: number; data?: Uint8Array; fail?: boolean }>();
const goodVideo = concat(box('ftyp', filled(4, 1)), box('moov', box('udta', filled(4, 2))), box('mdat', filled(8, 3)));

const photo = (uri = 'file:///p.heic') => ({ kind: 'photo', uri, width: 10, height: 10 }) as const;
const video = (uri = 'file:///v.mp4', thumbnailUri: string | null = null) =>
  ({ kind: 'video', uri, durationMs: 9000, thumbnailUri }) as const;
const loaded = (width: number, height: number) => {
  mm.__image.width = width;
  mm.__image.height = height;
};

beforeEach(() => {
  rec.reset();
  rec.fake.reset();
  rec.fake.emit('SIGNED_IN', { user: { id: UID } });
  files.clear();
  jest.mocked(File).mockReset().mockImplementation(((uri: string) => ({
    uri,
    get size() {
      return files.get(uri)?.size ?? files.get(uri)?.data?.length ?? 3;
    },
    bytes: async () => {
      const entry = files.get(uri);
      if (entry?.fail) throw new Error('unreadable');
      return entry?.data ?? goodVideo;
    },
  })) as never);
  loaded(4000, 3000);
  mm.__context.resize.mockReset().mockReturnValue(mm.__context);
  mm.__context.renderAsync.mockReset().mockResolvedValue(mm.__image);
  mm.__image.saveAsync.mockReset().mockResolvedValue({ uri: 'file:///out.jpg', width: 1440, height: 1080 });
});

describe('photo', () => {
  it.each([
    ['landscape', 4000, 3000, { width: 1440 }],
    ['portrait', 3000, 4000, { height: 1440 }],
    ['square', 2000, 2000, { width: 1440 }],
  ])('shrinks a %s photo to 1440 px and saves JPEG 0.8', async (_n, w, h, resize) => {
    loaded(w, h);

    const { stored, error } = await uploadMedia(photo());

    expect(error).toBeNull();
    expect(mm.__context.resize).toHaveBeenCalledWith(resize);
    expect(mm.__image.saveAsync).toHaveBeenCalledWith({ format: 'jpeg', compress: 0.8 });
    expect(stored).toMatchObject({ kind: 'photo', thumbPath: null, width: 1440, height: 1080 });
    expect(stored?.path).toMatch(PATH);
    expect(stored?.path.startsWith(`${UID}/`)).toBe(true);
    expect(stored?.path.endsWith('.jpg')).toBe(true);
    expect(rec.storage.upload).toHaveBeenCalledWith(stored?.path, expect.anything(), {
      contentType: 'image/jpeg',
      upsert: false,
    });
    expect(rec.buckets).toEqual(['media']);
  });

  it('never enlarges a small photo but still re-encodes it', async () => {
    loaded(800, 600);

    await uploadMedia(photo());

    expect(mm.__context.resize).not.toHaveBeenCalled();
    expect(mm.__image.saveAsync).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no session', 'none'],
    ['a missing uri', 'uri'],
  ])('refuses without upload on %s', async (_n, mode) => {
    if (mode === 'none') rec.fake.emit('SIGNED_OUT', null);
    const result = await uploadMedia(mode === 'uri' ? { ...photo(), uri: null } : photo());

    expect(result).toEqual({ stored: null, error: mode === 'none' ? 'network' : 'invalid' });
    expect(rec.storage.upload).not.toHaveBeenCalled();
  });

  it('reports "invalid" when the image cannot be decoded', async () => {
    mm.__context.renderAsync.mockRejectedValue(new Error('decode'));

    expect(await uploadMedia(photo())).toEqual({ stored: null, error: 'invalid' });
    expect(rec.storage.upload).not.toHaveBeenCalled();
  });

  it.each([
    ['status 413', { status: 413 }, 'invalid'],
    ['statusCode "415"', { statusCode: '415' }, 'invalid'],
    ['status 500', { status: 500 }, 'network'],
    ['no status', { message: 'offline' }, 'network'],
  ])('maps a rejected upload with %s to %s', async (_n, failure, code) => {
    rec.storage.upload.mockResolvedValue({ data: null, error: failure });

    expect(await uploadMedia(photo())).toEqual({ stored: null, error: code });
  });
});

describe('video', () => {
  it('refuses a video over 50 MiB without reading or uploading it', async () => {
    files.set('file:///v.mp4', { size: 50 * MiB + 1 });
    const bytes = jest.fn();
    jest.mocked(File).mockImplementation((() => ({ size: 50 * MiB + 1, bytes })) as never);

    expect(await uploadMedia(video())).toEqual({ stored: null, error: 'invalid' });
    expect(bytes).not.toHaveBeenCalled();
    expect(rec.storage.upload).not.toHaveBeenCalled();
  });

  it('accepts a video of exactly 50 MiB size', async () => {
    files.set('file:///v.mp4', { size: 50 * MiB, data: goodVideo });

    expect((await uploadMedia(video())).error).toBeNull();
  });

  it.each([
    ['.mp4', 'file:///v.mp4', 'video/mp4', '.mp4'],
    ['.MOV', 'file:///v.MOV?x=1', 'video/quicktime', '.mov'],
    ['no extension', 'file:///clip', 'video/mp4', '.mp4'],
  ])('uploads a %s video as %s with the location boxes blanked', async (_n, uri, type, ext) => {
    const { stored, error } = await uploadMedia(video(uri));

    expect(error).toBeNull();
    expect(stored).toMatchObject({ kind: 'video', thumbPath: null, durationMs: 9000, width: null });
    expect(stored?.path).toMatch(PATH);
    expect(stored?.path.endsWith(ext)).toBe(true);
    const [path, sent, options] = rec.storage.upload.mock.calls[0];
    expect(path).toBe(stored?.path);
    expect(options).toEqual({ contentType: type, upsert: false });
    const moov = boxes(sent).find((item) => item.name === 'moov')!;
    expect(boxes(sent, moov.at + 8, moov.at + moov.size).map((item) => item.name)).toEqual(['free']);
  });

  it('never uploads a video without a moov box', async () => {
    files.set('file:///v.mp4', { data: concat(box('ftyp'), box('mdat', filled(4, 1))) });

    expect(await uploadMedia(video())).toEqual({ stored: null, error: 'invalid' });
    expect(rec.storage.upload).not.toHaveBeenCalled();
  });

  it('reports "invalid" for an unreadable video', async () => {
    files.set('file:///v.mp4', { fail: true });

    expect(await uploadMedia(video())).toEqual({ stored: null, error: 'invalid' });
  });
});

describe('video size', () => {
  it.each([
    ['the picked size', { width: 1080, height: 1920 }, { width: 1080, height: 1920 }],
    ['null for an unknown size', { width: null, height: null }, { width: null, height: null }],
    ['null for a zero size', { width: 0, height: 0 }, { width: null, height: null }],
  ])('stores %s', async (_n, size, expected) => {
    const { stored } = await uploadMedia({ ...video(), ...size });

    expect(stored).toMatchObject(expected);
  });
});

describe('video preview (criterion 18a)', () => {
  it('uploads the preview to <base>_t.jpg after the video', async () => {
    const { stored } = await uploadMedia(video('file:///v.mp4', 'file:///t.jpg'));

    const calls = rec.storage.upload.mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls[0][0]).toBe(stored?.path);
    expect(calls[1][0]).toBe(stored?.path.replace(/\.mp4$/, '_t.jpg'));
    expect(calls[1][2]).toEqual({ contentType: 'image/jpeg', upsert: false });
    expect(stored?.thumbPath).toBe(calls[1][0]);
    expect(stored?.thumbPath).toMatch(PATH);
  });

  it('keeps the video with thumbPath null when the preview upload fails', async () => {
    rec.storage.upload
      .mockResolvedValueOnce({ data: {}, error: null })
      .mockResolvedValueOnce({ data: null, error: { status: 500 } });

    const { stored, error } = await uploadMedia(video('file:///v.mp4', 'file:///t.jpg'));

    expect(error).toBeNull();
    expect(stored).toMatchObject({ kind: 'video', thumbPath: null });
  });

  it('keeps the video with thumbPath null when the preview cannot be read', async () => {
    files.set('file:///t.jpg', { fail: true });

    const { stored, error } = await uploadMedia(video('file:///v.mp4', 'file:///t.jpg'));

    expect(error).toBeNull();
    expect(stored?.thumbPath).toBeNull();
    expect(rec.storage.upload).toHaveBeenCalledTimes(1);
  });

  it('makes no preview upload without thumbnailUri', async () => {
    await uploadMedia(video());

    expect(rec.storage.upload).toHaveBeenCalledTimes(1);
  });
});

describe('scrubVideoMetadata', () => {
  const GPS = filled(6, 0xa9);
  const names = (data: Uint8Array, start?: number, end?: number) =>
    boxes(data, start, end).map((item) => item.name);
  const insideMoov = (data: Uint8Array) => {
    const moov = boxes(data).find((item) => item.name === 'moov')!;
    return names(data, moov.at + moov.header, moov.at + moov.size);
  };

  it('turns udta, meta and uuid at the top level and inside moov into free', () => {
    const data = concat(
      box('ftyp', filled(4, 1)),
      box('uuid', GPS),
      box('meta', GPS),
      box('moov', concat(box('mvhd', filled(4, 4)), box('udta', GPS), box('meta', GPS), box('uuid', GPS), box('trak', box('udta', GPS)))),
      box('udta', GPS),
      box('mdat', filled(32, 9)),
    );

    const out = scrubVideoMetadata(data)!;

    expect(names(out)).toEqual(['ftyp', 'free', 'free', 'moov', 'free', 'mdat']);
    expect(insideMoov(out)).toEqual(['mvhd', 'free', 'free', 'free', 'trak']);
    // Only the four type bytes of each blanked box change.
    expect(out.length).toBe(data.length);
    expect(boxes(out).map(({ at, size }) => [at, size])).toEqual(boxes(data).map(({ at, size }) => [at, size]));
  });

  it('leaves mdat and the length untouched and does not mutate the input', () => {
    const data = concat(box('ftyp'), box('moov', box('udta', GPS)), box('mdat', filled(64, 7)));
    const copy = data.slice();
    const out = scrubVideoMetadata(data)!;
    const before = boxes(data).find((item) => item.name === 'mdat')!;

    expect(data).toEqual(copy);
    expect(out.slice(before.at)).toEqual(data.slice(before.at));
    expect(out.length).toBe(data.length);
  });

  it('handles moov at the end of the file', () => {
    const data = concat(box('ftyp'), box('mdat', filled(16, 7)), box('moov', box('udta', GPS)));

    expect(insideMoov(scrubVideoMetadata(data)!)).toEqual(['free']);
  });

  it('handles 64-bit box sizes', () => {
    const data = concat(
      box('ftyp'),
      box('mdat', filled(16, 7), { wide: true }),
      box('moov', concat(box('udta', GPS, { wide: true }), box('trak')), { wide: true }),
      box('uuid', GPS, { wide: true }),
    );

    const out = scrubVideoMetadata(data)!;

    expect(names(out)).toEqual(['ftyp', 'mdat', 'moov', 'free']);
    expect(insideMoov(out)).toEqual(['free', 'trak']);
  });

  it('treats a size of 0 as "to the end"', () => {
    const data = concat(box('ftyp'), box('moov', box('udta', GPS)), box('mdat', filled(16, 7), { toEnd: true }));

    const out = scrubVideoMetadata(data)!;

    expect(names(out)).toEqual(['ftyp', 'moov', 'mdat']);
    expect(insideMoov(out)).toEqual(['free']);
  });

  it.each([
    ['empty', new Uint8Array(0)],
    ['no moov', concat(box('ftyp'), box('mdat', filled(8, 1)))],
    ['moov cut short', concat(box('ftyp'), box('moov', filled(40, 1)).slice(0, 20))],
    ['only a nested moov', concat(box('ftyp'), box('free', box('moov')))],
  ])('returns null for %s', (_n, data) => {
    expect(scrubVideoMetadata(data)).toBeNull();
  });
});

describe('F8-1: deterministic target & 409 idempotency', () => {
  it('accepts bucket "media" with deterministic base and treats HTTP 409 as success for photos', async () => {
    rec.storage.upload.mockResolvedValueOnce({ data: null, error: { statusCode: '409' } });
    const base = `${UID}/p_abcd1234`;

    const { stored, error } = await uploadMedia(photo(), { bucket: 'media', base });

    expect(error).toBeNull();
    expect(rec.buckets).toEqual(['media']);
    expect(stored).toMatchObject({ kind: 'photo', path: `${base}.jpg`, thumbPath: null });
    expect(rec.storage.upload).toHaveBeenCalledWith(`${base}.jpg`, expect.anything(), {
      contentType: 'image/jpeg',
      upsert: false,
    });
  });

  it('treats HTTP 409 as success for deterministic video and thumbnail uploads', async () => {
    rec.storage.upload
      .mockResolvedValueOnce({ data: null, error: { status: 409 } })
      .mockResolvedValueOnce({ data: null, error: { statusCode: '409' } });
    const base = `${UID}/s_vidkey01`;

    const { stored, error } = await uploadMedia(video('file:///v.mp4', 'file:///t.jpg'), {
      bucket: 'media',
      base,
    });

    expect(error).toBeNull();
    expect(rec.buckets).toEqual(['media']);
    expect(stored).toMatchObject({
      kind: 'video',
      path: `${base}.mp4`,
      thumbPath: `${base}_t.jpg`,
    });
  });

  it('still treats HTTP 409 as network error when no deterministic target is supplied', async () => {
    rec.storage.upload.mockResolvedValueOnce({ data: null, error: { status: 409 } });

    expect(await uploadMedia(photo())).toEqual({ stored: null, error: 'network' });
  });
});
