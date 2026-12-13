// Strict allowlist notification deep-link resolver. Contract: docs/contracts/F7-1.md, section 4.2.
// Never forwards arbitrary URLs or unvalidated parameters to router.push.
import { UUID } from '../../lib/uuid';

export type SafeNotificationRoute =
  | '/notifications'
  | `/post/${string}`
  | `/user/${string}`
  | `/story/${string}`
  | `/messages/${string}`;

// Mirrors PRD section 1 username validation (3-30 lowercase/digits/._, no leading/trailing dot, no "..").
export const SAFE_NOTIFICATION_USERNAME_RE = /^(?!\.)(?!.*\.\.)[a-z0-9._]{3,30}(?<!\.)$/;

function ownString(record: Record<string, unknown>, key: string): string | null {
  if (!Object.prototype.hasOwnProperty.call(record, key)) return null;
  const value = record[key];
  return typeof value === 'string' ? value : null;
}

export function resolveNotificationRoute(data: unknown): SafeNotificationRoute | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  if (ownString(record, 'v') !== '1') return null;

  const target = ownString(record, 'target');
  switch (target) {
    case 'notifications':
      return '/notifications';
    case 'post': {
      const postId = ownString(record, 'postId');
      return postId && UUID.test(postId) ? `/post/${postId}` : null;
    }
    case 'user': {
      const username = ownString(record, 'username');
      return username && SAFE_NOTIFICATION_USERNAME_RE.test(username)
        ? `/user/${username}`
        : null;
    }
    case 'story': {
      const username = ownString(record, 'username');
      return username && SAFE_NOTIFICATION_USERNAME_RE.test(username)
        ? `/story/${username}`
        : null;
    }
    case 'messages': {
      const username = ownString(record, 'username');
      return username && SAFE_NOTIFICATION_USERNAME_RE.test(username)
        ? `/messages/${username}`
        : null;
    }
    default:
      return null;
  }
}
