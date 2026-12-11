// F1-3 acceptance criterion 6 (docs/contracts/F1-3.md, sections 4.2 and 7.1).
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { act, renderHook } from '@testing-library/react-native';

import * as session from '../../src/features/auth/session';
import { fake, supabase } from '../helpers/fakeSupabase';

const SECRET = 'Sandi-Rahasia-9183';
const EMAIL = 'dina@now.test';
const login = { email: EMAIL, password: SECRET };
const register = { name: 'Dina', username: 'dina.run', ...login };
const userA = { user: { id: 'user-a' } };
const userB = { user: { id: 'user-b' } };

type Snapshot = { ready: boolean; signedIn: boolean; onboarding: boolean };
let seen: Snapshot[] = [];
let unmount: () => Promise<void>;
let consoleSpies: jest.SpyInstance[] = [];

// Every render is one snapshot, so a half-updated state would show up in `seen`.
beforeEach(async () => {
  consoleSpies = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((method) =>
    jest.spyOn(console, method),
  );
  await act(async () => fake.reset());
  seen = [];
  const hook = await renderHook(() => {
    const snapshot = {
      ready: session.useSessionReady(),
      signedIn: session.useSignedIn(),
      onboarding: session.useNeedsOnboarding(),
    };
    seen.push(snapshot);
    return snapshot;
  });
  unmount = async () => void (await hook.unmount());
});

afterEach(async () => {
  const logged = consoleSpies.flatMap((spy) => spy.mock.calls).map((call) => call.join(' '));
  await unmount();
  jest.restoreAllMocks();
  jest.useRealTimers();
  expect(logged).toEqual([]);
});

const state = () => seen[seen.length - 1];
const signedOut = { ready: true, signedIn: false, onboarding: false };
const signedIn = { ready: true, signedIn: true, onboarding: false };
const onboarding = { ready: true, signedIn: true, onboarding: true };
const emit = (event: string, value: typeof userA | null) =>
  act(async () => fake.emit(event, value));

// Runs a data-layer call that waits on the fake's timer.
async function run<T>(call: () => Promise<T>): Promise<T> {
  jest.useFakeTimers();
  let result!: T;
  await act(async () => {
    const pending = call();
    await jest.advanceTimersByTimeAsync(800);
    result = await pending;
  });
  jest.useRealTimers();
  return result;
}

const retryable = new AuthRetryableFetchError('offline', 0);
const api = (code: string, status = 400) => new AuthApiError(`server ${SECRET}`, status, code);

describe('signIn', () => {
  it('signs in without onboarding and sends only email and password', async () => {
    await expect(run(() => session.signIn(login))).resolves.toStrictEqual({ error: null });

    expect(state()).toEqual(signedIn);
    expect(session.currentUserId()).toBe(`user-${EMAIL}`);
    expect(fake.callsTo('signInWithPassword')).toStrictEqual([[login]]);
    expect(seen.some((snapshot) => snapshot.onboarding)).toBe(false);
  });

  it.each([
    ['invalid_credentials', api('invalid_credentials'), 'invalid_credentials'],
    ['a retryable fetch error', retryable, 'network'],
    ['over_request_rate_limit', api('over_request_rate_limit', 429), 'server'],
    ['unexpected_failure', api('unexpected_failure', 500), 'server'],
    ['email_exists (a sign-up code)', api('email_exists'), 'server'],
    ['an error of another kind', new Error(`boom ${SECRET}`), 'server'],
  ])('maps %s', async (_name, error, code) => {
    fake.nextError('signInWithPassword', { error });

    await expect(run(() => session.signIn(login))).resolves.toStrictEqual({ error: code });

    expect(state()).toEqual(signedOut);
    expect(session.currentUserId()).toBeNull();
  });
});

describe('signUp', () => {
  it('checks the username, sends only two metadata keys and goes to onboarding', async () => {
    await expect(run(() => session.signUp(register))).resolves.toStrictEqual({ error: null });

    expect(fake.methods()).toEqual(['is_username_available', 'signUp']);
    expect(fake.callsTo('is_username_available')).toStrictEqual([[{ p_username: 'dina.run' }]]);
    expect(fake.callsTo('signUp')).toStrictEqual([
      [{ ...login, options: { data: { username: 'dina.run', display_name: 'Dina' } } }],
    ]);
    expect(state()).toEqual(onboarding);
    // The guards would show Beranda for this combination.
    expect(seen.filter((snapshot) => snapshot.signedIn && !snapshot.onboarding)).toEqual([]);
  });

  it('does not create an account when the username is taken', async () => {
    await expect(
      run(() => session.signUp({ ...register, username: 'sudah.dipakai' })),
    ).resolves.toStrictEqual({ error: 'username_taken' });

    expect(fake.callsTo('signUp')).toEqual([]);
    expect(state()).toEqual(signedOut);
  });

  it.each([
    ['status 0', 0, 'network'],
    ['a 400', 400, 'server'],
    ['a 500', 500, 'server'],
  ])('maps an RPC error with %s and stops', async (_name, status, code) => {
    fake.nextError('is_username_available', { error: { message: SECRET }, status });

    await expect(run(() => session.signUp(register))).resolves.toStrictEqual({ error: code });

    expect(fake.callsTo('signUp')).toEqual([]);
    expect(state()).toEqual(signedOut);
  });

  it.each([
    ['user_already_exists', api('user_already_exists', 422), 'email_taken'],
    ['email_exists', api('email_exists', 422), 'email_taken'],
    ['a retryable fetch error', retryable, 'network'],
    ['weak_password', api('weak_password', 422), 'server'],
    ['over_request_rate_limit', api('over_request_rate_limit', 429), 'server'],
    ['signup_disabled', api('signup_disabled', 422), 'server'],
    ['email_address_invalid', api('email_address_invalid'), 'server'],
    ['unexpected_failure (username race)', api('unexpected_failure', 500), 'server'],
    ['invalid_credentials (a sign-in code)', api('invalid_credentials'), 'server'],
  ])('maps %s and forgets the pending sign-up', async (_name, error, code) => {
    fake.nextError('signUp', { error });

    await expect(run(() => session.signUp(register))).resolves.toStrictEqual({ error: code });
    expect(state()).toEqual(signedOut);

    await emit('SIGNED_IN', userA);
    expect(state()).toEqual(signedIn);
  });

  it('is a server error when no session comes back', async () => {
    fake.nextError('signUp', { data: { user: userA.user, session: null }, error: null });

    await expect(run(() => session.signUp(register))).resolves.toStrictEqual({ error: 'server' });

    expect(state()).toEqual(signedOut);
  });

  it('forgets the pending sign-up when the request throws', async () => {
    jest.spyOn(supabase.auth, 'signUp').mockRejectedValue(new Error('boom'));

    await act(async () => {
      await expect(session.signUp(register)).rejects.toThrow('boom');
    });
    await emit('SIGNED_IN', userA);

    expect(state()).toEqual(signedIn);
  });
});

describe('auth events', () => {
  it('signs a stored session in without onboarding', async () => {
    await emit('INITIAL_SESSION', userA);

    expect(state()).toEqual(signedIn);
    expect(session.currentUserId()).toBe('user-a');
  });

  it.each(['TOKEN_REFRESHED', 'SIGNED_IN', 'USER_UPDATED'])(
    'keeps onboarding on %s for the same user',
    async (event) => {
      await run(() => session.signUp(register));

      await emit(event, { user: { id: `user-${EMAIL}` } });

      expect(state()).toEqual(onboarding);
    },
  );

  it('does not bring onboarding back on TOKEN_REFRESHED after finishOnboarding', async () => {
    await run(() => session.signUp(register));
    await act(async () => session.finishOnboarding());

    await emit('TOKEN_REFRESHED', { user: { id: `user-${EMAIL}` } });

    expect(state()).toEqual(signedIn);
  });

  it('drops onboarding when another user appears', async () => {
    await run(() => session.signUp(register));

    await emit('SIGNED_IN', userB);

    expect(state()).toEqual(signedIn);
  });

  it('clears everything when the session ends', async () => {
    await run(() => session.signUp(register));

    await emit('SIGNED_OUT', null);

    expect(state()).toEqual(signedOut);
    expect(session.currentUserId()).toBeNull();
  });
});

describe('signOut', () => {
  const signOut = () => act(async () => session.signOut());

  it('only signs out this device', async () => {
    await emit('SIGNED_IN', userA);

    await signOut();

    expect(fake.callsTo('signOut')).toStrictEqual([[{ scope: 'local' }]]);
    expect(state()).toEqual(signedOut);
  });

  it('clears the state when the request returns an error and emits nothing', async () => {
    await run(() => session.signUp(register));
    fake.nextError('signOut', { error: retryable });

    await signOut();

    expect(state()).toEqual(signedOut);
    expect(session.currentUserId()).toBeNull();
  });

  it('never rejects, and clears the state when the request throws', async () => {
    await emit('SIGNED_IN', userA);
    jest.spyOn(supabase.auth, 'signOut').mockRejectedValue(new Error('boom'));

    await act(async () => {
      await expect(session.signOut()).resolves.toBeUndefined();
    });

    expect(state()).toEqual(signedOut);
  });

  it('still clears after a token refresh arrived while it was pending', async () => {
    await emit('SIGNED_IN', userA);
    const release = fake.hold('signOut');
    fake.nextError('signOut', { error: retryable });
    const done = session.signOut();

    await emit('TOKEN_REFRESHED', userA);
    await act(async () => {
      release();
      await done;
    });

    expect(state()).toEqual(signedOut);
  });

  it.each([
    ['another user', userB],
    ['the same user again', userA],
  ])('keeps %s who signed in while it was pending', async (_name, next) => {
    await emit('SIGNED_IN', userA);
    const release = fake.hold('signOut');
    // No SIGNED_OUT from the fake, so only the events below describe what happened meanwhile.
    fake.nextError('signOut', { error: retryable });
    const done = session.signOut();

    await emit('SIGNED_OUT', null);
    await emit('SIGNED_IN', next);
    await act(async () => {
      release();
      await done;
    });

    expect(state()).toEqual(signedIn);
    expect(session.currentUserId()).toBe(next.user.id);
  });
});
