// Stands in for src/lib/supabase in every test. Contract: docs/contracts/F1-3.md, section 5.4.
// The built-in triggers copy the F1-1 and F1-2 dummy data, so the older screen tests still apply.
import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js';
import { notificationFixtures } from './notificationFixtures';

export const FAKE_DELAY_MS = 800;

export type FakeSession = { user: { id: string } } | null;
type Listener = (event: string, session: FakeSession) => void;
export type FakeMethod =
  | 'signInWithPassword'
  | 'signUp'
  | 'signOut'
  | 'is_username_available'
  | 'save_onboarding'
  | 'my_notifications'
  | 'my_notification_unread_count'
  | 'mark_notifications_read'
  | 'profiles';

type Credentials = { email: string; password: string; options?: { data?: object } };

const listeners = new Set<Listener>();
let current: FakeSession = null;
let emitInitial = true;
let calls: { method: FakeMethod; args: unknown[] }[] = [];
let queued: Partial<Record<FakeMethod, object[]>> = {};
let held: Partial<Record<FakeMethod, Promise<void>>> = {};
let notificationRows = notificationFixtures();

function emit(event: string, session: FakeSession) {
  if (session?.user.id !== current?.user.id) notificationRows = notificationFixtures();
  current = session;
  listeners.forEach((listener) => listener(event, session));
}

const delay = () => new Promise<void>((resolve) => setTimeout(resolve, FAKE_DELAY_MS));

// Records the call, waits, and hands back the response queued for it, if any.
async function request(method: FakeMethod, args: unknown[], wait: boolean) {
  calls.push({ method, args });
  const gate = held[method];
  delete held[method];
  if (wait) await delay();
  await gate;
  return queued[method]?.shift();
}

const offline = () => new AuthRetryableFetchError('fake network failure', 0);
const apiError = (code: string) => new AuthApiError('fake server error', 400, code);
const noSession = { user: null, session: null };

function succeed(email: string) {
  const session = { user: { id: `user-${email}` } };
  emit('SIGNED_IN', session);
  return { data: { user: session.user, session }, error: null };
}

export const supabase = {
  auth: {
    async getSession() {
      return { data: { session: current && { ...current, access_token: 'test-token' } }, error: null };
    },
    onAuthStateChange(listener: Listener) {
      listeners.add(listener);
      // A promise, not queueMicrotask: Jest's fake timers would hold the latter back.
      void Promise.resolve().then(() => {
        if (emitInitial) listener('INITIAL_SESSION', current);
      });
      return { data: { subscription: { unsubscribe: () => void listeners.delete(listener) } } };
    },
    async signInWithPassword(credentials: Credentials) {
      const next = await request('signInWithPassword', [credentials], true);
      if (next) return { data: noSession, error: null, ...next };
      if (credentials.email === 'salah@now.test') {
        return { data: noSession, error: apiError('invalid_credentials') };
      }
      if (credentials.email === 'offline@now.test') return { data: noSession, error: offline() };
      return succeed(credentials.email);
    },
    async signUp(credentials: Credentials) {
      const next = await request('signUp', [credentials], true);
      if (next) return { data: noSession, error: null, ...next };
      if (credentials.email === 'terdaftar@now.test') {
        return { data: noSession, error: apiError('user_already_exists') };
      }
      if (credentials.email === 'offline@now.test') return { data: noSession, error: offline() };
      return succeed(credentials.email);
    },
    // A queued error leaves out SIGNED_OUT, so the caller has to clear its own state.
    async signOut(options?: { scope?: string }) {
      const next = await request('signOut', [options], false);
      if (next) return { error: null, ...next };
      emit('SIGNED_OUT', null);
      return { error: null };
    },
    startAutoRefresh: async () => {},
    stopAutoRefresh: async () => {},
  },
  // Only the chain F2-1 uses: from(table).select(cols).eq(col, val).single().
  from: (table: string) => ({
    select: (cols: string) => ({
      eq: (col: string, val: unknown) => ({
        async single() {
          // No delay, so the older tests do not get slower.
          const next = await request('profiles', [table, cols, col, val], false);
          return { data: { display_name: 'Dina Run' }, error: null, status: 200, ...next };
        },
      }),
    }),
  }),
  rpc(name: Exclude<FakeMethod, 'profiles' | 'signInWithPassword' | 'signUp' | 'signOut'>, args: Record<string, unknown> = {}) {
    const result = (async () => {
    // The username check answers at once, so a whole sign-up still takes FAKE_DELAY_MS.
    const next = await request(name, [args], name === 'save_onboarding');
    if (next) return { data: null, error: null, status: 200, ...next };
    if (name === 'my_notifications') return { data: notificationRows.map((row) => ({ ...row, unreadEventIds: [...row.unreadEventIds] })), error: null };
    if (name === 'my_notification_unread_count') return { data: notificationRows.filter((row) => !row.read).length, error: null };
    if (name === 'mark_notifications_read') {
      notificationRows = notificationRows.map((row) => row.unreadEventIds.every((id) => (args.ids as string[]).includes(id))
        ? { ...row, read: true, unreadEventIds: [] } : row);
      return { data: null, error: null };
    }
    if (name === 'is_username_available') {
      return { data: args.p_username !== 'sudah.dipakai', error: null, status: 200 };
    }
    if (args.p_bio === 'offline') {
      return { data: null, error: { message: 'fake network failure' }, status: 0 };
    }
    return { data: null, error: null, status: 204 };
    })();
    return Object.assign(result, { limit: (_count: number) => result });
  },
  channel: (_topic: string, _options: unknown) => {
    const channel = { on: (_event: string, _filter: unknown, _listener: () => void) => channel,
      subscribe: (_listener: (status: string) => void) => channel };
    return channel;
  },
  removeChannel: async (_channel: unknown) => 'ok',
};

export const fake = {
  // Listeners stay: session.ts subscribes only once, when it is first loaded.
  reset() {
    calls = [];
    queued = {};
    held = {};
    emit('SIGNED_OUT', null);
  },
  // The next call of `method` resolves with these response fields instead of the default.
  nextError(method: FakeMethod, response: object) {
    (queued[method] ??= []).push(response);
  },
  // The next call of `method` stays pending until the returned function is called.
  hold(method: FakeMethod) {
    let release = () => {};
    held[method] = new Promise<void>((resolve) => (release = resolve));
    return release;
  },
  // Only works when called before session.ts is loaded.
  holdInitialSession() {
    emitInitial = false;
  },
  emit,
  callsTo: (method: FakeMethod) => calls.filter((call) => call.method === method).map((c) => c.args),
  methods: () => calls.map((call) => call.method),
};
