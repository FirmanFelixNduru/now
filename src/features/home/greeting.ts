// Contract: docs/contracts/F2-1.md, section 4.2.
export type DayPart = 'Morning' | 'Afternoon' | 'Evening';

// Device local time.
export function dayPart(date: Date): DayPart {
  const hour = date.getHours();
  if (hour >= 4 && hour < 12) return 'Morning';
  if (hour >= 12 && hour < 18) return 'Afternoon';
  return 'Evening';
}
