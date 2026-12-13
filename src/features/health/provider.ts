import { Platform, TurboModuleRegistry } from 'react-native';

export type Native = typeof import('react-native-health-connect');
export type HealthRow = {
  day: string;
  steps: number;
  calories: number;
  exercise_minutes: number;
  exercise_sessions: number;
};

const permissions = [
  { accessType: 'read', recordType: 'Steps' },
  { accessType: 'read', recordType: 'TotalCaloriesBurned' },
  { accessType: 'read', recordType: 'ExerciseSession' },
] as const;
const DAY = 86_400_000;
const WIB = 7 * 3_600_000;

export function nativeHealth(): Native | null {
  if (Platform.OS !== 'android' || !TurboModuleRegistry.get('HealthConnect')) return null;
  // The package uses getEnforcing during import, so only load it after checking the bridge.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('react-native-health-connect') as Native;
}

export async function permitted(native: Native) {
  const granted = await native.getGrantedPermissions();
  return permissions.every((item) => granted.some(
    (permission) => permission.accessType === item.accessType && permission.recordType === item.recordType,
  ));
}

export async function requestHealthPermission(native: Native) {
  await native.requestPermission([...permissions]);
  return permitted(native);
}

export function wibDays(now: number) {
  const midnight = Math.floor((now + WIB) / DAY) * DAY - WIB;
  return Array.from({ length: 7 }, (_, index) => {
    const from = midnight - (6 - index) * DAY;
    return {
      day: new Date(from + WIB).toISOString().slice(0, 10),
      from,
      to: Math.min(from + DAY, now),
    };
  });
}

type Session = { startTime: string; endTime: string; metadata?: { id?: string } };

export function countSessions(sessions: readonly Session[], from: number, to: number) {
  const ids = new Set<string>();
  const ranges: [number, number][] = [];
  for (const session of sessions) {
    const start = Math.max(from, Date.parse(session.startTime));
    const end = Math.min(to, Date.parse(session.endTime));
    const id = session.metadata?.id;
    if (!(start < end) || (id && ids.has(id))) continue;
    if (id) ids.add(id);
    ranges.push([start, end]);
  }
  ranges.sort(([a], [b]) => a - b);
  let count = 0;
  let end = -Infinity;
  for (const [start, finish] of ranges) {
    if (start >= end) count++;
    end = Math.max(end, finish);
  }
  return count;
}

function integer(value: number | undefined, max: number, round = Math.round) {
  if (value === undefined) return 0;
  if (!Number.isFinite(value) || value < 0 || value > max) throw new Error('health_metric_out_of_range');
  return round(value);
}

const timeRange = (from: number, to: number) => ({
  operator: 'between' as const,
  startTime: new Date(from).toISOString(),
  endTime: new Date(to).toISOString(),
});

export async function readHealthDays(native: Native, guard: () => void, now = Date.now()) {
  const days = wibDays(now).filter(({ from, to }) => from < to);
  const sessionRange = timeRange(days[0]!.from, now);
  const sessions: Session[] = [];
  const tokens = new Set<string>();
  let pageToken: string | undefined;
  do {
    guard();
    const page = await native.readRecords('ExerciseSession', { timeRangeFilter: sessionRange, pageToken });
    sessions.push(...page.records);
    pageToken = page.pageToken;
    if (pageToken && tokens.has(pageToken)) throw new Error('health_session_page_loop');
    if (pageToken) tokens.add(pageToken);
  } while (pageToken);

  const result: HealthRow[] = [];
  for (const { day, from, to } of days) {
    guard();
    const timeRangeFilter = timeRange(from, to);
    const [steps, calories, exercise] = await Promise.all([
      native.aggregateRecord({ recordType: 'Steps', timeRangeFilter }),
      native.aggregateRecord({ recordType: 'TotalCaloriesBurned', timeRangeFilter }),
      native.aggregateRecord({ recordType: 'ExerciseSession', timeRangeFilter }),
    ]);
    const minutes = integer(exercise.EXERCISE_DURATION_TOTAL?.inSeconds, 86400, (seconds) => Math.ceil(seconds / 60));
    const count = countSessions(sessions, from, to);
    if (minutes > 0 && count === 0) throw new Error('health_session_count_unavailable');
    result.push({
      day,
      steps: integer(steps.COUNT_TOTAL, 200000),
      calories: integer(calories.ENERGY_TOTAL?.inKilocalories, 25000),
      exercise_minutes: minutes,
      exercise_sessions: minutes ? integer(count, 50) : 0,
    });
  }
  guard();
  return result;
}
