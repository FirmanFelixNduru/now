// F3-1 acceptance criterion 4.
import * as picker from 'expo-image-picker';

import { pickMedia } from '../../src/features/community/pickMedia';

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
  requestMediaLibraryPermissionsAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
}));

const launch = jest.mocked(picker.launchImageLibraryAsync);
const asset = { uri: 'file:///a', width: 40, height: 30, duration: 5000, exif: { GPS: 1 } };
const picked = (extra: object = {}) =>
  ({ canceled: false, assets: [{ ...asset, ...extra }] }) as never;

afterEach(() => {
  expect(picker.launchCameraAsync).not.toHaveBeenCalled();
  expect(picker.requestMediaLibraryPermissionsAsync).not.toHaveBeenCalled();
  expect(picker.requestCameraPermissionsAsync).not.toHaveBeenCalled();
  launch.mockReset();
});

it.each([
  ['photo', ['images'], {}, { kind: 'photo', uri: 'file:///a', width: 40, height: 30 }],
  ['video', ['videos'], {}, { kind: 'video', uri: 'file:///a', durationMs: 5000 }],
  ['video', ['videos'], { duration: undefined }, { kind: 'video', uri: 'file:///a', durationMs: null }],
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
