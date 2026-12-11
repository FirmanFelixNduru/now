// F2-1 acceptance criterion 2 (docs/contracts/F2-1.md, section 9.1).
import { dayPart } from '../../src/features/home/greeting';

it.each([
  [0, 0, 'Evening'],
  [3, 59, 'Evening'],
  [4, 0, 'Morning'],
  [11, 59, 'Morning'],
  [12, 0, 'Afternoon'],
  [17, 59, 'Afternoon'],
  [18, 0, 'Evening'],
  [23, 59, 'Evening'],
] as const)('at %i:%i local time it is %s', (hour, minute, part) => {
  expect(dayPart(new Date(2026, 11, 11, hour, minute))).toBe(part);
});
