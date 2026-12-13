// Shared client idempotency key utility. Contract: docs/contracts/F8-1.md, section 4.1.
export const CLIENT_KEY_PATTERN = /^[a-z0-9]{8,32}$/;

export function isClientKey(value: unknown): value is string {
  return typeof value === 'string' && CLIENT_KEY_PATTERN.test(value);
}

export function newClientKey(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
