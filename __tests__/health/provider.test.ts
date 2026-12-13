import { Platform, TurboModuleRegistry } from 'react-native';

import { countSessions, nativeHealth, permitted, readHealthDays, requestHealthPermission, wibDays, type Native } from '../../src/features/health/provider';

const mockBridgeLoaded = jest.fn();
jest.mock('react-native-health-connect', () => { mockBridgeLoaded(); return {}; });

const NOW = Date.parse('2026-12-14T03:15:00Z');
function provider() {
  return {
    getGrantedPermissions: jest.fn(async () => ['Steps', 'TotalCaloriesBurned', 'ExerciseSession'].map(recordType => ({ accessType: 'read', recordType }))),
    requestPermission: jest.fn(async () => []),
    readRecords: jest.fn(async () => ({ records: [], pageToken: undefined as string | undefined })),
    aggregateRecord: jest.fn(async (_: unknown): Promise<Record<string, unknown>> => ({})),
  };
}
const typed = (value: ReturnType<typeof provider>) => value as unknown as Native;
const session = (id: string, startTime: string, endTime: string) => ({ metadata: { id }, startTime, endTime });

afterEach(() => jest.restoreAllMocks());

it.each(['ios', 'web', 'android'] as const)('does not import the native package without a bridge on %s', os => {
  jest.replaceProperty(Platform, 'OS', os);
  jest.spyOn(TurboModuleRegistry, 'get').mockReturnValue(null);
  expect(nativeHealth()).toBeNull();
  expect(mockBridgeLoaded).not.toHaveBeenCalled();
});

it('requires every read permission; write permissions do not substitute for read', async () => {
  const native = provider();
  expect(await permitted(typed(native))).toBe(true);
  native.getGrantedPermissions.mockResolvedValue([{ accessType: 'write', recordType: 'Steps' }]);
  expect(await permitted(typed(native))).toBe(false);
  expect(await requestHealthPermission(typed(native))).toBe(false);
  expect(native.requestPermission).toHaveBeenCalledWith([
    { accessType: 'read', recordType: 'Steps' },
    { accessType: 'read', recordType: 'TotalCaloriesBurned' },
    { accessType: 'read', recordType: 'ExerciseSession' },
  ]);
});

it('uses seven WIB calendar days with exclusive midnight boundaries and a clipped present day', () => {
  const days = wibDays(NOW);
  expect(days).toHaveLength(7);
  expect(days[0]).toEqual({ day: '2026-12-08', from: Date.parse('2026-12-07T17:00:00Z'), to: Date.parse('2026-12-08T17:00:00Z') });
  expect(days[6]).toEqual({ day: '2026-12-14', from: Date.parse('2026-12-13T17:00:00Z'), to: NOW });
  expect(wibDays(Date.parse('2026-12-13T16:59:59Z'))[6]!.day).toBe('2026-12-13');
  expect(wibDays(Date.parse('2026-12-13T17:00:00Z'))[6]!.day).toBe('2026-12-14');
});

it('deduplicates IDs and overlapping imports, clips cross-midnight sessions, and rejects malformed intervals', () => {
  const boundary = Date.parse('2026-12-13T17:00:00Z');
  const sessions = [
    session('a', '2026-12-13T16:30:00Z', '2026-12-13T17:30:00Z'),
    session('a', '2026-12-13T18:00:00Z', '2026-12-13T19:00:00Z'),
    session('b', '2026-12-13T17:10:00Z', '2026-12-13T17:40:00Z'),
    session('bad', 'invalid', 'invalid'),
    session('reverse', '2026-12-13T20:00:00Z', '2026-12-13T19:00:00Z'),
  ];
  expect(countSessions(sessions, boundary - 86400000, boundary)).toBe(1);
  expect(countSessions(sessions, boundary, NOW)).toBe(1);
  expect(countSessions([session('edge', '2026-12-13T16:00:00Z', '2026-12-13T17:00:00Z')], boundary, NOW)).toBe(0);
});

it('uses provider aggregates rather than adding records, pages sessions, and rounds positive seconds up', async () => {
  const native = provider();
  const exercise = session('a', '2026-12-13T16:59:00Z', '2026-12-13T17:01:00Z');
  native.readRecords.mockResolvedValueOnce({ records: [exercise] as never[], pageToken: 'next' }).mockResolvedValueOnce({ records: [exercise] as never[], pageToken: undefined });
  native.aggregateRecord.mockImplementation(async (input: unknown) => {
    const { recordType, timeRangeFilter } = input as { recordType: string; timeRangeFilter: { startTime: string } };
    if (recordType === 'Steps') return { COUNT_TOTAL: 123 };
    if (recordType === 'TotalCaloriesBurned') return { ENERGY_TOTAL: { inKilocalories: 45.2 } };
    return { EXERCISE_DURATION_TOTAL: { inSeconds: timeRangeFilter.startTime >= '2026-12-12T17:00:00.000Z' ? 1 : 0 } };
  });
  const rows = await readHealthDays(typed(native), jest.fn(), NOW);
  expect(rows).toHaveLength(7);
  expect(native.aggregateRecord).toHaveBeenCalledTimes(21);
  expect(native.readRecords.mock.calls[1]).toBeDefined();
  expect(rows[6]).toEqual({ day: '2026-12-14', steps: 123, calories: 45, exercise_minutes: 1, exercise_sessions: 1 });
});

it('reports successful empty ranges as zero and never invents exercise duration', async () => {
  const native = provider();
  native.readRecords.mockResolvedValue({ records: [session('a', '2026-12-14T00:00:00Z', '2026-12-14T01:00:00Z')] as never[], pageToken: undefined });
  const rows = await readHealthDays(typed(native), jest.fn(), NOW);
  expect(rows.every(row => row.exercise_minutes === 0 && row.exercise_sessions === 0 && row.steps === 0)).toBe(true);
});

it('rejects provider failures, out of range metrics, looping pages, and invalidated sessions', async () => {
  const native = provider();
  native.aggregateRecord.mockRejectedValueOnce(new Error('provider failed'));
  await expect(readHealthDays(typed(native), jest.fn(), NOW)).rejects.toThrow('provider failed');
  native.aggregateRecord.mockResolvedValue({ COUNT_TOTAL: 200001 });
  await expect(readHealthDays(typed(native), jest.fn(), NOW)).rejects.toThrow('health_metric_out_of_range');
  native.readRecords.mockResolvedValue({ records: [], pageToken: 'same' });
  await expect(readHealthDays(typed(native), jest.fn(), NOW)).rejects.toThrow('health_session_page_loop');
  await expect(readHealthDays(typed(native), () => { throw new Error('stale'); }, NOW)).rejects.toThrow('stale');
});
