// F8-1 acceptance criteria: shared clientKey utility and re-export from messages/data.ts.
import { newClientKey as messagesNewClientKey } from '../../src/features/messages/data';
import { CLIENT_KEY_PATTERN, isClientKey, newClientKey } from '../../src/lib/clientKey';

describe('clientKey utility (F8-1)', () => {
  it('generates lowercase alphanumeric keys matching ^[a-z0-9]{8,32}$ and unique across calls', () => {
    const generated = new Set<string>();
    for (let i = 0; i < 200; i += 1) {
      const key = newClientKey();
      expect(key).toMatch(CLIENT_KEY_PATTERN);
      expect(isClientKey(key)).toBe(true);
      generated.add(key);
    }
    expect(generated.size).toBe(200);
  });

  it.each([
    ['8 chars min', 'abcd1234', true],
    ['32 chars max', 'a'.repeat(32), true],
    ['7 chars too short', 'abc1234', false],
    ['33 chars too long', 'a'.repeat(33), false],
    ['uppercase rejected', 'Abcd1234', false],
    ['dash rejected', 'abcd-1234', false],
    ['underscore rejected', 'abcd_1234', false],
    ['path traversal rejected', '../abc1234', false],
    ['empty string rejected', '', false],
    ['null rejected', null, false],
    ['number rejected', 12345678, false],
  ])('isClientKey(%s) -> %s', (_label, value, expected) => {
    expect(isClientKey(value)).toBe(expected);
  });

  it('re-exports the exact same newClientKey function from messages/data.ts', () => {
    expect(messagesNewClientKey).toBe(newClientKey);
    expect(messagesNewClientKey()).toMatch(CLIENT_KEY_PATTERN);
  });
});
