import { act, renderHook } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';

import { connectHealth, disconnectHealth, refreshHealth, syncHealth, useHealth } from '../../src/features/health/data';
import * as provider from '../../src/features/health/provider';
import { answer, calls, fake, reset } from '../helpers/recordingSupabase';

jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));
jest.mock('expo-router', () => ({ useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]) }));
jest.mock('../../src/features/health/provider', () => ({ ...jest.requireActual('../../src/features/health/provider'), nativeHealth: jest.fn(), permitted: jest.fn(), requestHealthPermission: jest.fn(), readHealthDays: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));
jest.mock('expo-secure-store', () => ({ isAvailableAsync: jest.fn(async () => true), getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() }));
const mockFiles = new Map<string, string>();
let mockFileWriteFails = false;
jest.mock('expo-file-system', () => ({
  Paths: { document: 'private' },
  File: class {
    path: string;
    constructor(...parts: string[]) { this.path = parts.join('/'); }
    get name() { return this.path.split('/').at(-1)!; }
    get exists() { return mockFiles.has(this.path); }
    async text() { return mockFiles.get(this.path)!; }
    create(options?: { overwrite?: boolean }) {
      if (this.exists && !options?.overwrite) throw new Error('file exists');
      mockFiles.set(this.path, '');
    }
    write(value: string) {
      if (mockFileWriteFails) throw new Error('disk full');
      mockFiles.set(this.path, value);
    }
    delete() { mockFiles.delete(this.path); }
    rename(name: string) {
      const path = this.path.slice(0, this.path.lastIndexOf('/') + 1) + name;
      if (mockFiles.has(path)) throw new Error('destination exists');
      mockFiles.set(path, mockFiles.get(this.path)!);
      mockFiles.delete(this.path);
      this.path = path;
    }
    move(destination: { path: string }) {
      if (mockFiles.has(destination.path)) throw new Error('destination exists');
      mockFiles.set(destination.path, mockFiles.get(this.path)!);
      mockFiles.delete(this.path);
      this.path = destination.path;
    }
  },
}));

const native = { getSdkStatus: jest.fn(async () => 3), SdkAvailabilityStatus: { SDK_AVAILABLE: 3 }, initialize: jest.fn(async () => true) };
const connection = '11111111-1111-4111-8111-111111111111';
let account = 0;
const actions = () => calls.filter(c => c.table === 'rpc:health_access').map(c => (c.ops[0]![1] as { action: string }).action);
const rpcAnswer = (...responses: Parameters<typeof answer> extends [string, ...infer R] ? R : never) => answer('rpc:health_access', ...responses);
const flush = () => act(async () => {});

beforeEach(() => {
  mockFiles.clear();
  mockFileWriteFails = false;
  reset(); fake.reset();
  fake.emit('SIGNED_IN', { user: { id: `health-${++account}` } });
  jest.mocked(SecureStore.getItemAsync).mockReset().mockResolvedValue(null);
  jest.mocked(SecureStore.setItemAsync).mockReset().mockResolvedValue();
  jest.mocked(SecureStore.deleteItemAsync).mockReset().mockResolvedValue();
  jest.mocked(provider.nativeHealth).mockReset().mockReturnValue(native as unknown as provider.Native);
  jest.mocked(provider.permitted).mockReset().mockResolvedValue(true);
  jest.mocked(provider.requestHealthPermission).mockReset().mockResolvedValue(true);
  jest.mocked(provider.readHealthDays).mockReset().mockResolvedValue([{ day: '2026-12-14', steps: 9, calories: 1, exercise_minutes: 0, exercise_sessions: 0 }]);
});

async function connected() {
  rpcAnswer({ data: 1 });
  expect(await connectHealth()).toBe(true);
}

it('never prompts or reads sensors on mount, refocus, or a new account with existing Android permission', async () => {
  const { result } = await renderHook(useHealth);
  await flush();
  expect(result.current.status).toBe('disconnected');
  await act(refreshHealth);
  expect(provider.requestHealthPermission).not.toHaveBeenCalled();
  expect(provider.readHealthDays).not.toHaveBeenCalled();
  expect(actions()).toEqual([]);
  expect(await syncHealth()).toBe(false);
});

it('requires explicit successful permission and persists consent under the current UID', async () => {
  jest.mocked(provider.requestHealthPermission).mockResolvedValueOnce(false);
  expect(await connectHealth()).toBe(false);
  expect(actions()).toEqual([]);
  await connected();
  expect(actions()).toEqual(['connect']);
  expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith(`now.health.health-${account}`, JSON.stringify({ id: connection, mode: 'active' }));
  expect(provider.readHealthDays).not.toHaveBeenCalled();
});

it('acquires a lease and rechecks Android permission before upload; revocation never uploads zeroes', async () => {
  await connected();
  rpcAnswer({ data: 4 }, {});
  jest.mocked(provider.permitted).mockResolvedValueOnce(true).mockResolvedValueOnce(false);
  expect(await syncHealth()).toBe(false);
  expect(actions()).toEqual(['connect', 'lease', 'disconnect']);
  expect(SecureStore.setItemAsync).toHaveBeenCalledWith(`now.health.health-${account}`, JSON.stringify({ id: connection, mode: 'disconnect' }));
});

it('provider errors stop uploads, while a valid batch uses the server lease revision and UID', async () => {
  await connected();
  rpcAnswer({ data: 7 });
  jest.mocked(provider.readHealthDays).mockRejectedValueOnce(new Error('sensor failed'));
  expect(await syncHealth()).toBe(false);
  expect(actions()).toEqual(['connect', 'lease']);
  rpcAnswer({ data: 8 }, { data: 8 });
  expect(await syncHealth()).toBe(true);
  const sync = calls.filter(c => c.table === 'rpc:health_access').at(-1)!;
  expect(sync.ops[0]![1]).toMatchObject({ expected_user_id: `health-${account}`, connection_id: connection, action: 'sync', expected_revision: 8 });
});

it.each([false, true])('keeps failed revocation pending and blocks connect/sync until confirmation (erase=%s)', async erase => {
  await connected();
  rpcAnswer({ error: { message: 'offline' } });
  expect(await disconnectHealth(erase)).toBe(false);
  expect(await connectHealth()).toBe(false);
  expect(await syncHealth()).toBe(false);
  expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith(`now.health.health-${account}`, JSON.stringify({ id: connection, mode: erase ? 'erase' : 'disconnect', ...(erase && { operationId: connection }) }));
  rpcAnswer({});
  await refreshHealth();
  expect(actions()).toEqual(['connect', erase ? 'erase' : 'disconnect', erase ? 'erase' : 'disconnect']);
  expect(SecureStore.deleteItemAsync).toHaveBeenCalled();
});

it('replays a persisted opening consent as revoke without prompting or reading', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(JSON.stringify({ id: connection, mode: 'opening' }));
  await refreshHealth();
  expect(actions()).toEqual(['disconnect']);
  expect(provider.requestHealthPermission).not.toHaveBeenCalled();
});

it.each(['other-account', 'same-account-relogin'])('drops late lease responses after %s', async mode => {
  await connected();
  let release!: () => void;
  rpcAnswer({ data: 1, gate: new Promise<void>(resolve => { release = resolve; }) });
  const work = syncHealth();
  for (let i = 0; i < 10; i++) await Promise.resolve();
  const uid = `health-${account}`;
  fake.emit('SIGNED_OUT', null);
  fake.emit('SIGNED_IN', { user: { id: mode === 'other-account' ? 'other' : uid } });
  release();
  expect(await work).toBe(false);
  expect(actions()).toEqual(['connect', 'lease']);
  expect(provider.readHealthDays).not.toHaveBeenCalled();
});

it('disconnect invalidates an in-flight read and prevents its subsequent upload', async () => {
  await connected();
  let release!: (rows: provider.HealthRow[]) => void;
  jest.mocked(provider.readHealthDays).mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  rpcAnswer({ data: 1 }, {});
  const work = syncHealth();
  for (let i = 0; i < 20; i++) await Promise.resolve();
  expect(await disconnectHealth(true)).toBe(true);
  release([]);
  expect(await work).toBe(false);
  expect(actions()).toEqual(['connect', 'lease', 'erase']);
});

it('revokes a server-stale consent on focus without displaying the retained summary or reconnecting', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(JSON.stringify({ id: connection, mode: 'active' }));
  rpcAnswer({ error: { message: 'stale_health_consent' } }, {});
  const { result } = await renderHook(useHealth);
  await flush();
  expect(result.current.status).toBe('disconnected');
  expect(result.current.rows).toEqual([]);
  expect(actions()).toEqual(['lease', 'disconnect']);
  expect(calls.some(c => c.table === 'health_daily')).toBe(false);
  expect(provider.requestHealthPermission).not.toHaveBeenCalled();
});

it('filters saved summaries by owner and WIB days, without triggering a sensor sync on focus', async () => {
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(JSON.stringify({ id: connection, mode: 'active' }));
  rpcAnswer({ data: 1 });
  answer('health_daily', { data: [{ day: '2026-12-14', steps: 42 }] });
  const { result } = await renderHook(useHealth);
  await flush();
  expect(result.current.status).toBe('connected');
  expect(result.current.rows[0]?.steps).toBe(42);
  const query = calls.find(c => c.table === 'health_daily')!;
  expect(query.ops).toContainEqual(['eq', 'user_id', `health-${account}`]);
  expect(query.ops.some(([op]) => op === 'gte')).toBe(true);
  expect(query.ops.some(([op]) => op === 'lte')).toBe(true);
  expect(actions()).toEqual(['lease']);
  expect(provider.readHealthDays).not.toHaveBeenCalled();
  expect(provider.requestHealthPermission).not.toHaveBeenCalled();
});

it('does not publish an upload response after sign out and sign in to the same UID', async () => {
  await connected();
  let release!: () => void;
  rpcAnswer({ data: 1 });
  const { result } = await renderHook(useHealth);
  // The focus refresh also leases the active connection.
  await flush();
  rpcAnswer({ data: 1 }, { data: 1, gate: new Promise<void>(resolve => { release = resolve; }) });
  let work!: Promise<boolean>;
  await act(async () => { work = syncHealth(); });
  expect(actions().at(-1)).toBe('sync');
  await act(async () => {
    fake.emit('SIGNED_OUT', null);
    fake.emit('SIGNED_IN', { user: { id: `health-${account}` } });
  });
  release();
  await act(async () => { expect(await work).toBe(false); });
  expect(result.current.rows).toEqual([]);
});

it('retries a persisted revocation even when the native bridge is unavailable', async () => {
  jest.mocked(provider.nativeHealth).mockReturnValue(null);
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(JSON.stringify({ id: connection, mode: 'erase', operationId: connection }));
  rpcAnswer({});
  await refreshHealth();
  expect(actions()).toEqual(['erase']);
  expect(SecureStore.deleteItemAsync).toHaveBeenCalled();
  expect(provider.requestHealthPermission).not.toHaveBeenCalled();
});

it('reuses the same erase operation ID after an ambiguous network failure', async () => {
  await connected();
  rpcAnswer({ error: { message: 'offline after commit' } }, {});
  expect(await disconnectHealth(true)).toBe(false);
  await refreshHealth();
  const erases = calls.filter(c => c.table === 'rpc:health_access' && (c.ops[0]![1] as { action: string }).action === 'erase');
  expect(erases).toHaveLength(2);
  const ids = erases.map(c => (c.ops[0]![1] as { operation_id: string }).operation_id);
  expect(ids).toEqual([connection, connection]);
});

it('replays the private revocation journal before old SecureStore consent after storage and RPC failures', async () => {
  await connected();
  jest.mocked(SecureStore.setItemAsync).mockRejectedValue(new Error('store full'));
  rpcAnswer({ error: { message: 'offline' } });
  expect(await disconnectHealth(false)).toBe(false);
  expect(mockFiles.size).toBe(1);
  const journal = [...mockFiles.values()][0]!;
  expect(JSON.parse(journal)).toEqual({ id: connection, mode: 'disconnect' });
  expect(journal).not.toMatch(/steps|calories|token/);
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(JSON.stringify({ id: connection, mode: 'active' }));
  fake.emit('SIGNED_OUT', null);
  fake.emit('SIGNED_IN', { user: { id: `health-${account}` } });
  rpcAnswer({});
  await refreshHealth();
  expect(actions()).toEqual(['connect', 'disconnect', 'disconnect']);
  expect(mockFiles.size).toBe(0);
  expect(provider.readHealthDays).not.toHaveBeenCalled();
});

it('keeps a published erase journal intact across repeated failed retries and reuses its operation ID', async () => {
  await connected();
  jest.mocked(SecureStore.setItemAsync).mockRejectedValue(new Error('store full'));
  rpcAnswer({ error: { message: 'offline' } }, { error: { message: 'offline' } }, {});
  expect(await disconnectHealth(true)).toBe(false);
  const original = [...mockFiles.entries()];
  expect(original).toHaveLength(1);
  expect(JSON.parse(original[0]![1])).toMatchObject({ mode: 'erase', operationId: connection });
  await refreshHealth();
  expect([...mockFiles.entries()]).toEqual(original);
  await refreshHealth();
  const erases = calls.filter(c => c.table === 'rpc:health_access' && (c.ops[0]![1] as { action: string }).action === 'erase');
  expect(erases).toHaveLength(3);
  expect(erases.every(c => (c.ops[0]![1] as { operation_id: string }).operation_id === connection)).toBe(true);
  expect(mockFiles.size).toBe(0);
});

it('does not call erase when both consent stores fail to persist its operation ID', async () => {
  await connected();
  jest.mocked(SecureStore.setItemAsync).mockRejectedValue(new Error('store full'));
  mockFileWriteFails = true;
  expect(await disconnectHealth(true)).toBe(false);
  expect(actions()).toEqual(['connect']);
  expect([...mockFiles.keys()].some(path => path.endsWith('.pending'))).toBe(false);
  expect(await syncHealth()).toBe(false);
});
