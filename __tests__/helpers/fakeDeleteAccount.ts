// Test double matching src/features/auth/deleteAccount.ts. Contract: docs/contracts/F8-1.md §5.5.
import { currentSessionVersion, currentUserId, signOut } from '../../src/features/auth/session';
import type { DeleteAccountError, DeleteAccountResult } from '../../src/features/auth/deleteAccount';
import { UUID } from '../../src/lib/uuid';

export type { DeleteAccountError, DeleteAccountResult };

export const DELETE_CONFIRM_WORD = 'HAPUS';

export function isDeleteConfirmationValid(input: string): boolean {
  return input.trim().toUpperCase() === DELETE_CONFIRM_WORD;
}

type PlannedOutcome =
  | { kind: 'succeed' }
  | { kind: 'fail'; error: DeleteAccountError };

export type DeleteCall = { expectedUserId: string };

const outcomes: PlannedOutcome[] = [];
const gates: Promise<void>[] = [];
const calls: DeleteCall[] = [];
let delayMs = 0;

export async function deleteMyAccount(expectedUserId: string): Promise<DeleteAccountResult> {
  const session = currentSessionVersion();
  const uid = currentUserId();
  if (!uid) return { deleted: false, error: 'unauthenticated' };
  if (typeof expectedUserId !== 'string' || !UUID.test(expectedUserId) || expectedUserId !== uid) {
    return { deleted: false, error: 'forbidden' };
  }

  calls.push({ expectedUserId });
  const planned = outcomes.shift() ?? { kind: 'succeed' as const };
  const gate = gates.shift();

  if (delayMs > 0) {
    await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
  }
  if (gate) await gate;

  if (currentSessionVersion() !== session || currentUserId() !== expectedUserId) {
    return { deleted: false, error: 'unauthenticated' };
  }

  if (planned.kind === 'fail') {
    if (planned.error === 'unauthenticated') {
      await signOut();
    }
    return { deleted: false, error: planned.error };
  }

  await signOut();
  return { deleted: true, error: null };
}

export const fakeDeleteAccount = {
  reset() {
    outcomes.length = 0;
    gates.length = 0;
    calls.length = 0;
    delayMs = 0;
  },

  succeed() {
    outcomes.push({ kind: 'succeed' });
  },

  fail(error: DeleteAccountError) {
    outcomes.push({ kind: 'fail', error });
  },

  delay(ms: number) {
    delayMs = ms;
  },

  deferNext() {
    let release = () => {};
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    gates.push(promise);
    return release;
  },

  get calls(): readonly DeleteCall[] {
    return calls;
  },
};
