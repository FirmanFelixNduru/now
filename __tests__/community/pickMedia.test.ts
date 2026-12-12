// F3-1 acceptance criterion 4.
import * as picker from 'expo-image-picker';
import * as thumbnails from 'expo-video-thumbnails';

import { pickMedia } from '../../src/features/community/pickMedia';

jest.mock('expo-image-manipulator', () => {
  const image = { width: 40, height: 30, saveAsync: jest.fn() };
  const context = {
    resize: jest.fn().mockReturnThis(),
    renderAsync: jest.fn(),
  };
  return {
    SaveFormat: { JPEG: 'jpeg' },
    ImageManipulator: { manipulate: jest.fn(() => context) },
    __image: image,
    __context: context,
  };
});
jest.mock('expo-video-thumbnails', () => ({ getThumbnailAsync: jest.fn() }));
jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  requestMediaLibraryPermissionsAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
}));

const launch = jest.mocked(picker.launchImageLibraryAsync);
const thumbnail = jest.mocked(thumbnails.getThumbnailAsync);
const asset = {
  uri: 'file:///a',
  width: 40,
  height: 30,
  duration: 5000,
  exif: { GPS: 1 },
};
const picked = (extra: object = {}) =>
  ({ canceled: false, assets: [{ ...asset, ...extra }] }) as never;

const mm = jest.requireMock('expo-image-manipulator');
const frame = (width: number, height: number) => {
  mm.__image.width = width;
  mm.__image.height = height;
};

beforeEach(() => {
  thumbnail.mockReset().mockResolvedValue({ uri: 'file:///thumb.jpg', width: 40, height: 30 });
  frame(40, 30);
  mm.ImageManipulator.manipulate.mockClear();
  mm.__context.resize.mockClear();
  mm.__context.renderAsync.mockReset().mockResolvedValue(mm.__image);
  mm.__image.saveAsync
    .mockReset()
    .mockResolvedValue({ uri: 'file:///preview.jpg', width: 30, height: 40 });
});

afterEach(() => {
  expect(picker.launchCameraAsync).not.toHaveBeenCalled();
  expect(picker.requestMediaLibraryPermissionsAsync).not.toHaveBeenCalled();
  expect(picker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  launch.mockReset();
});

it.each([
  ['photo', ['images'], {}, { kind: 'photo', uri: 'file:///a', width: 40, height: 30 }],
  [
    'video',
    ['videos'],
    {},
    {
      kind: 'video',
      uri: 'file:///a',
      durationMs: 5000,
      thumbnailUri: 'file:///preview.jpg',
      // The upright preview's size wins over the picker's 40 x 30.
      width: 30,
      height: 40,
    },
  ],
  [
    'video',
    ['videos'],
    { duration: undefined },
    {
      kind: 'video',
      uri: 'file:///a',
      durationMs: null,
      thumbnailUri: 'file:///preview.jpg',
      width: 30,
      height: 40,
    },
  ],
] as const)('maps a picked %s without EXIF or base64', async (kind, mediaTypes, extra, media) => {
  launch.mockResolvedValue(picked(extra));

  expect(await pickMedia(kind)).toStrictEqual({ media, error: null });
  expect(launch).toHaveBeenCalledWith({
    mediaTypes,
    allowsMultipleSelection: false,
    exif: false,
    base64: false,
    quality: 1,
  });
});

it('reports nothing on cancel and "picker" on a throw', async () => {
  launch.mockResolvedValue({ canceled: true, assets: null });
  expect(await pickMedia('photo')).toEqual({ media: null, error: null });
  launch.mockRejectedValue(new Error('boom'));
  expect(await pickMedia('video')).toEqual({ media: null, error: 'picker' });
});

it('makes the video preview once, from the first frame', async () => {
  launch.mockResolvedValue(picked());

  await pickMedia('video');

  expect(thumbnail.mock.calls).toEqual([['file:///a', { time: 0 }]]);
});

it('still returns the video when the preview cannot be made', async () => {
  launch.mockResolvedValue(picked());
  thumbnail.mockRejectedValue(new Error('no frame'));

  expect(await pickMedia('video')).toStrictEqual({
    media: {
      kind: 'video',
      uri: 'file:///a',
      durationMs: 5000,
      thumbnailUri: null,
      // Without a preview the picker's own size is kept.
      width: 40,
      height: 30,
    },
    error: null,
  });
});

it('never makes a preview for a photo or a cancelled pick', async () => {
  launch.mockResolvedValue(picked());
  await pickMedia('photo');
  launch.mockResolvedValue({ canceled: true, assets: null });
  await pickMedia('video');

  expect(thumbnail).not.toHaveBeenCalled();
});

it.each([
  ['other MIME type', { mimeType: 'video/webm' }],
  ['over 50 MiB', { mimeType: 'video/mp4', fileSize: 50 * 1024 * 1024 + 1 }],
])('rejects a video that is %s as "unsupported" without a preview', async (_name, extra) => {
  launch.mockResolvedValue(picked(extra));

  expect(await pickMedia('video')).toEqual({ media: null, error: 'unsupported' });
  expect(thumbnail).not.toHaveBeenCalled();
});

it.each(['video/mp4', 'video/quicktime'])('accepts %s of exactly 50 MiB', async (mimeType) => {
  launch.mockResolvedValue(picked({ mimeType, fileSize: 50 * 1024 * 1024 }));

  expect((await pickMedia('video')).error).toBeNull();
});

it.each([
  ['landscape', 1920, 1080, { width: 720 }],
  ['portrait', 1080, 1920, { height: 720 }],
])('shrinks a %s preview to 720 px as JPEG 0.7', async (_name, width, height, resize) => {
  launch.mockResolvedValue(picked());
  frame(width, height);

  await pickMedia('video');

  expect(mm.__context.resize).toHaveBeenCalledWith(resize);
  expect(mm.__image.saveAsync).toHaveBeenCalledWith({ format: 'jpeg', compress: 0.7 });
});

it('does not enlarge a small preview but still re-encodes it', async () => {
  launch.mockResolvedValue(picked());

  await pickMedia('video');

  expect(mm.__context.resize).not.toHaveBeenCalled();
  expect(mm.__image.saveAsync).toHaveBeenCalledTimes(1);
});

it('keeps the video without preview when re-encoding fails', async () => {
  launch.mockResolvedValue(picked());
  mm.__image.saveAsync.mockRejectedValue(new Error('encode'));

  expect(await pickMedia('video')).toMatchObject({
    media: { kind: 'video', thumbnailUri: null },
    error: null,
  });
});

it('stores no size when neither the preview nor the picker knows it', async () => {
  launch.mockResolvedValue(picked({ width: 0, height: 0 }));
  thumbnail.mockRejectedValue(new Error('no frame'));

  expect((await pickMedia('video')).media).toMatchObject({ width: null, height: null });
});
