// Recording stand-in for src/lib/supabase, used by the real community data layer tests (F3-3).
// Auth comes from fakeSupabase; tables and Storage record every call and answer from queues.
import { supabase as auth } from './fakeSupabase';

type Response = {
  data?: unknown;
  error?: unknown;
  status?: number;
  count?: number;
  reject?: unknown;
  gate?: Promise<void>;
};
type Op = [string, ...unknown[]];
export type Call = { table: string; ops: Op[] };

export const BASE = 'http://127.0.0.1:54321';
export const calls: Call[] = [];
// Ordered log of side effects: "insert:posts", "upload", "remove", "sign".
export const events: string[] = [];
export const buckets: string[] = [];
export const signals: AbortSignal[] = [];
const queue: Record<string, Response[]> = {};

export const storage = {
  upload: jest.fn(),
  createSignedUrls: jest.fn(),
  remove: jest.fn(),
};
export const getUser = jest.fn();

export const signedUrl = (path: string, bucket = 'media') =>
  `${BASE}/storage/v1/object/sign/${bucket}/${path}?token=t`;

export function reset() {
  calls.length = 0;
  events.length = 0;
  buckets.length = 0;
  signals.length = 0;
  for (const key of Object.keys(queue)) delete queue[key];
  storage.upload.mockReset().mockImplementation(async () => {
    events.push('upload');
    return { data: {}, error: null };
  });
  storage.createSignedUrls.mockReset().mockImplementation(async (paths: string[]) => {
    events.push('sign');
    // The client signs right after storage.from(bucket), so the last bucket is the right one.
    const bucket = buckets.at(-1);
    const data = paths.map((path) => ({ path, signedUrl: signedUrl(path, bucket), error: null }));
    return { data, error: null };
  });
  storage.remove.mockReset().mockImplementation(async () => {
    events.push('remove');
    return { data: [], error: null };
  });
  getUser.mockReset().mockImplementation(async () => {
    events.push('getUser');
    return { data: { user: null }, error: null };
  });
}

// The next query on `table` resolves with this response.
export const answer = (table: string, ...responses: Response[]) => {
  (queue[table] ??= []).push(...responses);
};

function builder(table: string) {
  const ops: Op[] = [];
  const chain: Record<string, unknown> = {
    then(ok: (value: unknown) => unknown, no: (reason: unknown) => unknown) {
      calls.push({ table, ops });
      events.push(`${ops[0]?.[0]}:${table}`);
      const next = queue[table]?.shift() ?? {};
      return (async () => {
        if (next.gate) await next.gate;
        if ('reject' in next) throw next.reject;
        return { data: null, error: null, status: 200, ...next };
      })().then(ok, no);
    },
  };
  for (const name of ['select', 'insert', 'delete', 'eq', 'in', 'gte', 'lte', 'or', 'order', 'limit', 'setHeader', 'maybeSingle', 'single']) {
    chain[name] = (...args: unknown[]) => {
      ops.push([name, ...args]);
      return chain;
    };
  }
  chain.abortSignal = (signal: AbortSignal) => {
    signals.push(signal);
    return chain;
  };
  return chain;
}

export const supabase = {
  ...auth,
  auth: {
    ...auth.auth,
    getUser: () => getUser(),
  },
  from: (table: string) => builder(table),
  // Recorded as table "rpc:<name>" with one op ['rpc', args?]; queue with answer('rpc:<name>', ...).
  // A following .single() adds the op ['single'] and resolves with the same response.
  rpc: (name: string, ...args: unknown[]) => {
    const table = `rpc:${name}`;
    const ops: Op[] = [['rpc', ...args]];
    calls.push({ table, ops });
    events.push(table);
    const next = queue[table]?.shift();
    const result = (async () => {
      if (next?.gate) await next.gate;
      if (next && 'reject' in next) throw next.reject;
      return { data: null, error: null, status: 200, ...next };
    })();
    const chain = Object.assign(result, {
      single: () => {
        ops.push(['single']);
        return chain;
      },
      limit: (count: number) => {
        ops.push(['limit', count]);
        return chain;
      },
      abortSignal: (signal: AbortSignal) => {
        signals.push(signal);
        return chain;
      },
    });
    return chain;
  },
  storage: {
    from: (bucket: string) => {
      buckets.push(bucket);
      return storage;
    },
  },
};
export { fake } from './fakeSupabase';
