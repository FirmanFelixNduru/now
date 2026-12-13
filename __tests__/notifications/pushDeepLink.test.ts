// F7-1: Strict allowlist deep-link resolver tests. Contract: docs/contracts/F7-1.md §4.2 & §6.
import { resolveNotificationRoute } from '../../src/features/notifications/pushDeepLink';

const VALID_UUID = '11111111-1111-4111-8111-111111111111';

describe('resolveNotificationRoute (F7-1)', () => {
  it('resolves every allowlisted structured target safely', () => {
    expect(
      resolveNotificationRoute({ v: '1', kind: 'like', target: 'post', postId: VALID_UUID }),
    ).toBe(`/post/${VALID_UUID}`);
    expect(
      resolveNotificationRoute({ v: '1', kind: 'reply', target: 'post', postId: VALID_UUID }),
    ).toBe(`/post/${VALID_UUID}`);
    expect(
      resolveNotificationRoute({ v: '1', kind: 'follow', target: 'user', username: 'raka.run_1' }),
    ).toBe('/user/raka.run_1');
    expect(
      resolveNotificationRoute({ v: '1', kind: 'story_reply', target: 'notifications' }),
    ).toBe('/notifications');
    expect(
      resolveNotificationRoute({ v: '1', target: 'story', username: 'bima_trail' }),
    ).toBe('/story/bima_trail');
    expect(
      resolveNotificationRoute({ v: '1', target: 'messages', username: 'citra.yoga' }),
    ).toBe('/messages/citra.yoga');
  });

  it('rejects external URLs, path traversal, query/fragment injection, malformed IDs, and bad versions', () => {
    const maliciousPayloads: unknown[] = [
      null,
      undefined,
      'https://evil.example',
      [],
      { target: 'notifications' }, // missing v
      { v: '2', target: 'notifications' }, // unsupported version
      { v: 1, target: 'notifications' }, // non-string version
      { v: '1', target: 'url', url: 'https://evil.example' },
      { v: '1', target: 'https://evil.example' },
      { v: '1', target: 'javascript:alert(1)' },
      { v: '1', target: 'post', postId: '../settings' },
      { v: '1', target: 'post', postId: `${VALID_UUID}?foo=bar` },
      { v: '1', target: 'post', postId: 'not-a-uuid' },
      { v: '1', target: 'user', username: '../delete-account' },
      { v: '1', target: 'user', username: 'alice?next=/evil' },
      { v: '1', target: 'user', username: 'alice#frag' },
      { v: '1', target: 'user', username: '.leadingdot' },
      { v: '1', target: 'user', username: 'trailingdot.' },
      { v: '1', target: 'user', username: 'two..dots' },
      { v: '1', target: 'user', username: 'UpperCase' },
      { v: '1', target: 'user', username: 'ab' }, // < 3 chars
      { v: '1', target: 'user', username: 'a'.repeat(31) }, // > 30 chars
      { v: '1', target: 'messages', username: 'intent://scan' },
      { v: '1', target: 'story', username: 'foo/bar' },
      Object.create({ v: '1', target: 'notifications' }), // prototype-inherited keys
    ];

    for (const payload of maliciousPayloads) {
      expect(resolveNotificationRoute(payload)).toBeNull();
    }
  });
});
