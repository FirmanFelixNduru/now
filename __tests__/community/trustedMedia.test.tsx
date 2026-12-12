// F3-3 acceptance criterion 19 (docs/contracts/F3-3.md, section 10.2).
import { render, screen } from '@testing-library/react-native';

import { MediaView } from '../../src/features/community/PostCard';
import { isTrustedMediaUri } from '../../src/features/community/data';

const BASE = 'http://127.0.0.1:54321';
const SIGNED = `${BASE}/storage/v1/object/sign/media/u/a.jpg?token=t`;
const images = () => screen.container.queryAll((node) => node.type === 'Image');
const play = () => screen.queryByRole('button', { name: /^Putar video/ });

beforeAll(() => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = BASE;
});

describe('isTrustedMediaUri', () => {
  it.each([
    ['file:///data/user/0/cache/a.jpg', true],
    [SIGNED, true],
    ['https://contoh.com/a.mp4', false],
    [`${BASE}/storage/v1/object/public/media/u/a.jpg`, false],
    [`${BASE}/storage/v1/object/authenticated/media/u/a.jpg`, false],
    [`${BASE}/storage/v1/object/sign/other/u/a.jpg`, false],
    [`${BASE}.evil.test/storage/v1/object/sign/media/u/a.jpg`, false],
    ['http://evil.test/storage/v1/object/sign/media/u/a.jpg', false],
    ['javascript:alert(1)', false],
    ['content://media/external/1', false],
    ['data:image/png;base64,AAAA', false],
    ['FILE:///a.jpg', false],
    ['', false],
  ])('%s is %s', (uri, trusted) => {
    expect(isTrustedMediaUri(uri)).toBe(trusted);
  });

  it('trusts no signed URL when the project URL is unset', () => {
    const saved = process.env.EXPO_PUBLIC_SUPABASE_URL;
    delete process.env.EXPO_PUBLIC_SUPABASE_URL;
    expect(isTrustedMediaUri(SIGNED)).toBe(false);
    expect(isTrustedMediaUri('file:///a.jpg')).toBe(true);
    process.env.EXPO_PUBLIC_SUPABASE_URL = saved;
  });
});

describe('MediaView', () => {
  const photo = (uri: string | null) => ({ kind: 'photo', uri, width: 4, height: 3 }) as const;
  const video = (uri: string | null) =>
    ({ kind: 'video', uri, durationMs: 5000, thumbnailUri: 'http://evil.test/t.jpg' }) as const;

  it.each([SIGNED, 'file:///a.jpg'])('draws a photo from %s', async (uri) => {
    await render(<MediaView media={photo(uri)} author="raka.run" />);
    expect(images()).toHaveLength(1);
  });

  it.each([
    ['null', null],
    ['a foreign host', 'https://contoh.com/a.jpg'],
    ['a public Storage URL', `${BASE}/storage/v1/object/public/media/u/a.jpg`],
    ['javascript:', 'javascript:alert(1)'],
  ])('keeps a photo with %s as a static tile without Image', async (_n, uri) => {
    await render(<MediaView media={photo(uri)} author="raka.run" />);
    expect(images()).toHaveLength(0);
    expect(screen.getByLabelText('Foto dari raka.run')).toBeTruthy();
  });

  it.each([
    ['null', null],
    ['a foreign host', 'https://contoh.com/a.mp4'],
    ['a public Storage URL', `${BASE}/storage/v1/object/public/media/u/a.mp4`],
    ['javascript:', 'javascript:alert(1)'],
  ])('keeps a video with %s as a static tile: no player, no preview image', async (_n, uri) => {
    await render(<MediaView media={video(uri)} author="raka.run" />);
    expect(play()).toBeNull();
    expect(images()).toHaveLength(0);
    expect(screen.getByLabelText(/^Video dari raka.run/)).toBeTruthy();
  });

  it('never loads an untrusted preview image inside a trusted video tile', async () => {
    await render(<MediaView media={video(`${BASE}/storage/v1/object/sign/media/u/v.mp4?token=t`)} author="raka.run" />);
    expect(play()).toBeTruthy();
    expect(JSON.stringify(screen.toJSON())).not.toContain('evil.test');
  });
});
