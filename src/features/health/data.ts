import { useFocusEffect } from 'expo-router';
import { randomUUID } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { supabase } from '../../lib/supabase';
import { UUID } from '../../lib/uuid';
import { currentSessionVersion, currentUserId, useSessionVersion } from '../auth/session';
import { nativeHealth, permitted, readHealthDays, requestHealthPermission, wibDays, type HealthRow, type Native } from './provider';

type Flag = { id: string | null; mode: 'opening' | 'active' | 'disconnect' | 'erase'; operationId?: string };
type ViewState = {
  status: 'loading' | 'disconnected' | 'unsupported' | 'unavailable' | 'denied' | 'connected' | 'pending' | 'error';
  busy: boolean;
  rows: HealthRow[];
  days?: string[];
  canDisconnect?: boolean;
};
type Scope = { uid: string; session: number; operation: number; flag: Flag | null; view: ViewState };
type Action = 'connect' | 'lease' | 'sync' | 'disconnect' | 'erase';

const initial: ViewState = { status: 'loading', busy: false, rows: [] };
const listeners = new Set<() => void>();
const storage = new Map<string, Promise<void>>();
let scope: Scope | null = null;
const key = (uid: string) => 'now.health.' + uid;

function active() {
  const uid = currentUserId();
  const session = currentSessionVersion();
  if (!uid) return null;
  if (scope?.session !== session) scope = { uid, session, operation: 0, flag: null, view: initial };
  return scope;
}

const current = (owner: Scope, operation: number) =>
  scope === owner && currentSessionVersion() === owner.session && owner.operation === operation;

function display(owner: Scope, operation: number, view: ViewState) {
  if (!current(owner, operation)) return;
  owner.view = { ...view, canDisconnect: owner.flag?.mode === 'active' };
  listeners.forEach((listener) => listener());
}

function save(uid: string, flag: Flag | null) {
  const previous = storage.get(uid) ?? Promise.resolve();
  const work = previous.then(() => flag
    ? SecureStore.setItemAsync(key(uid), JSON.stringify(flag))
    : SecureStore.deleteItemAsync(key(uid)));
  const barrier = work.catch(() => {});
  storage.set(uid, barrier);
  void barrier.then(() => { if (storage.get(uid) === barrier) storage.delete(uid); });
  return work;
}

const revocationFile = (uid: string) => new File(Paths.document, key(uid) + '.pending');

function parseFlag(raw: string | null): Flag | null {
  if (!raw) return null;
  const flag = JSON.parse(raw) as Flag;
  if (!flag || !['opening', 'active', 'disconnect', 'erase'].includes(flag.mode)
      || (flag.id === null ? flag.mode !== 'erase' : !UUID.test(flag.id))
      || (flag.mode === 'erase' && !UUID.test(flag.operationId ?? ''))) {
    throw new Error('invalid_local_consent');
  }
  return flag;
}

async function load(uid: string): Promise<Flag | null> {
  await storage.get(uid);
  const pending = revocationFile(uid);
  if (pending.exists) {
    const flag = parseFlag(await pending.text());
    if (flag?.mode !== 'erase' && flag?.mode !== 'disconnect') throw new Error('invalid_pending_revocation');
    return flag;
  }
  return parseFlag(await SecureStore.getItemAsync(key(uid)));
}

async function journalRevocation(uid: string, flag: Flag, stillCurrent: () => boolean) {
  const journal = revocationFile(uid);
  if (journal.exists) {
    const saved = parseFlag(await journal.text());
    if (!saved || saved.id !== flag.id || saved.mode !== flag.mode || saved.operationId !== flag.operationId) {
      throw new Error('different_pending_revocation');
    }
    return;
  }
  if (!stillCurrent()) throw new Error('stale_health_operation');
  const pending = new File(Paths.document, key(uid) + '.pending.tmp');
  pending.create({ overwrite: true });
  pending.write(JSON.stringify(flag));
  pending.rename(journal.name);
}

async function rpc(owner: Scope, connection: string | null, action: Action, revision?: number, rows?: HealthRow[], operationId?: string) {
  const response = await supabase.rpc('health_access', {
    expected_user_id: owner.uid,
    connection_id: connection,
    action,
    expected_revision: revision,
    daily: rows,
    operation_id: operationId,
  });
  if (response.error) throw new Error(response.error.message === 'stale_health_consent' ? 'stale_health_consent' : 'health_sync_failed');
  return response.data as number | null;
}

async function available(native: Native) {
  return (await native.getSdkStatus()) === native.SdkAvailabilityStatus.SDK_AVAILABLE && await native.initialize();
}

async function finishRevocation(owner: Scope, operation: number, flag: Flag) {
  if (!current(owner, operation)) return false;
  const action = flag.mode === 'erase' ? 'erase' : 'disconnect';
  const pending: Flag = {
    id: flag.id, mode: action,
    ...(action === 'erase' && { operationId: flag.operationId ?? randomUUID() }),
  };
  owner.flag = pending;
  display(owner, operation, { status: 'pending', busy: true, rows: [] });
  try {
    const journal = revocationFile(owner.uid);
    try {
      await save(owner.uid, pending);
    } catch {
      try {
        await journalRevocation(owner.uid, pending, () => current(owner, operation));
      } catch {
        // Fail closed if the store can remove the old consent but cannot update it.
        if (!current(owner, operation)) return false;
        await save(owner.uid, null).catch(() => {});
        // An erase cannot be retried safely across restart without its operation ID.
        if (action === 'erase') throw new Error('erase_marker_not_saved');
      }
    }
    if (!current(owner, operation)) return false;
    await rpc(owner, pending.id, action, undefined, undefined, pending.operationId);
    if (!current(owner, operation)) return false;
    await save(owner.uid, null);
    if (!current(owner, operation)) return false;
    if (journal.exists) journal.delete();
    owner.flag = null;
    display(owner, operation, { status: 'disconnected', busy: false, rows: [] });
    return true;
  } catch {
    display(owner, operation, { status: 'pending', busy: false, rows: [] });
    return false;
  }
}

export async function refreshHealth() {
  const owner = active();
  if (!owner || owner.view.busy) return;
  const operation = ++owner.operation;
  try {
    const native = nativeHealth();
    const flag = owner.flag ?? (native || await SecureStore.isAvailableAsync() ? await load(owner.uid) : null);
    if (!current(owner, operation)) return;
    owner.flag = flag;
    if (flag && flag.mode !== 'active') {
      await finishRevocation(owner, operation, flag);
      return;
    }
    const status = !native ? 'unsupported' : !(await available(native)) ? 'unavailable' : 'disconnected';
    if (!current(owner, operation)) return;
    if (!native || status === 'unavailable' || !flag) {
      display(owner, operation, { status, busy: false, rows: [] });
      return;
    }
    if (!await permitted(native)) {
      await finishRevocation(owner, operation, flag);
      return;
    }
    if (!current(owner, operation)) return;
    try {
      await rpc(owner, flag.id, 'lease');
    } catch (error) {
      if (error instanceof Error && error.message === 'stale_health_consent') {
        await finishRevocation(owner, operation, flag);
        return;
      }
      throw error;
    }
    if (!current(owner, operation)) return;
    const days = wibDays(Date.now());
    const { data, error } = await supabase.from('health_daily')
      .select('day,steps,calories,exercise_minutes,exercise_sessions')
      .eq('user_id', owner.uid).gte('day', days[0]!.day).lte('day', days[6]!.day)
      .order('day');
    if (error) throw error;
    if (!current(owner, operation)) return;
    if (!await permitted(native)) {
      await finishRevocation(owner, operation, flag);
      return;
    }
    display(owner, operation, {
      status: 'connected', busy: false, rows: (data ?? []) as HealthRow[], days: days.map(({ day }) => day),
    });
  } catch {
    display(owner, operation, { status: 'error', busy: false, rows: [] });
  }
}

export async function connectHealth() {
  const owner = active();
  if (!owner || owner.view.busy || owner.flag) return false;
  const operation = ++owner.operation;
  display(owner, operation, { status: 'loading', busy: true, rows: [] });
  try {
    const native = nativeHealth();
    const status = !native ? 'unsupported' : !(await available(native)) ? 'unavailable' : null;
    if (!current(owner, operation)) return false;
    if (!native || status) {
      display(owner, operation, { status: status ?? 'unsupported', busy: false, rows: [] });
      return false;
    }
    if (!await requestHealthPermission(native)) {
      display(owner, operation, { status: 'denied', busy: false, rows: [] });
      return false;
    }
    if (!current(owner, operation)) return false;
    const id = randomUUID();
    owner.flag = { id, mode: 'opening' };
    await save(owner.uid, owner.flag);
    if (!current(owner, operation)) return false;
    await rpc(owner, id, 'connect');
    if (!current(owner, operation)) return false;
    await save(owner.uid, { id, mode: 'active' });
    if (!current(owner, operation)) return false;
    owner.flag = { id, mode: 'active' };
    display(owner, operation, { status: 'connected', busy: false, rows: [] });
    return true;
  } catch {
    display(owner, operation, { status: owner.flag ? 'pending' : 'error', busy: false, rows: [] });
    return false;
  }
}

export async function syncHealth() {
  const owner = active();
  if (!owner || owner.view.busy || owner.flag?.mode !== 'active' || !owner.flag.id) return false;
  const flag = owner.flag;
  const operation = ++owner.operation;
  let native: Native | null = null;
  const guard = () => {
    if (!current(owner, operation)) throw new Error('stale_health_operation');
  };
  display(owner, operation, { ...owner.view, busy: true });
  try {
    native = nativeHealth();
    if (!native || !await available(native)) throw new Error('health_provider_unavailable');
    if (!await permitted(native)) {
      await finishRevocation(owner, operation, flag);
      return false;
    }
    guard();
    const revision = await rpc(owner, flag.id, 'lease');
    guard();
    if (revision === null) throw new Error('no_health_lease');
    const now = Date.now();
    const rows = await readHealthDays(native, guard, now);
    if (!await permitted(native)) {
      await finishRevocation(owner, operation, flag);
      return false;
    }
    guard();
    await rpc(owner, flag.id, 'sync', revision, rows);
    guard();
    if (!await permitted(native)) {
      await finishRevocation(owner, operation, flag);
      return false;
    }
    guard();
    display(owner, operation, {
      status: 'connected', busy: false, rows, days: wibDays(now).map(({ day }) => day),
    });
    return true;
  } catch {
    if (native && current(owner, operation) && !await permitted(native).catch(() => true)) {
      await finishRevocation(owner, operation, flag);
      return false;
    }
    display(owner, operation, { status: 'error', busy: false, rows: [] });
    return false;
  }
}

export async function disconnectHealth(erase: boolean) {
  const owner = active();
  if (!owner) return false;
  if (owner.flag?.mode === 'disconnect' || owner.flag?.mode === 'erase') return false;
  const operation = ++owner.operation;
  return finishRevocation(owner, operation, { id: owner.flag?.id ?? null, mode: erase ? 'erase' : 'disconnect' });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useHealth() {
  const session = useSessionVersion();
  useFocusEffect(useCallback(() => {
    if (currentSessionVersion() === session) void refreshHealth();
  }, [session]));
  useEffect(() => {
    const change = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshHealth();
    });
    return () => change.remove();
  }, []);
  return useSyncExternalStore(subscribe, () => scope?.session === session ? scope.view : initial);
}
