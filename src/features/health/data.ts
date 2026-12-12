// Health data provider. Contract: docs/contracts/F5-3.md, section 2. F7 replaces the dummy with
// Health Connect or HealthKit behind the same interface.
export type HealthDay = {
  steps: number;
  calories: number;
  exerciseMinutes: number;
  // Steps of the last seven days, oldest first; the last one is today.
  weekSteps: number[];
};
export type HealthProvider = { isSample: boolean; today(): Promise<HealthDay> };

export const health: HealthProvider = {
  isSample: true,
  today: () =>
    Promise.resolve({
      steps: 6240,
      calories: 320,
      exerciseMinutes: 35,
      weekSteps: [4120, 7850, 5300, 9010, 3480, 8200, 6240],
    }),
};
