// Onboarding data layer. Contract: docs/contracts/F1-2.md, section 3.2.
// Answers are private: never log, persist, or put them in route params.

export const AGE_RANGES = [
  { id: '13_17', label: '13–17' },
  { id: '18_24', label: '18–24' },
  { id: '25_34', label: '25–34' },
  { id: '35_44', label: '35–44' },
  { id: '45_plus', label: '45+' },
] as const;

export const SPORTS = [
  { id: 'running', label: 'Lari' },
  { id: 'gym', label: 'Gym' },
  { id: 'cycling', label: 'Sepeda' },
  { id: 'swimming', label: 'Renang' },
  { id: 'yoga', label: 'Yoga' },
  { id: 'futsal', label: 'Futsal' },
  { id: 'basketball', label: 'Basket' },
  { id: 'badminton', label: 'Badminton' },
  { id: 'hiking', label: 'Hiking' },
  { id: 'calisthenics', label: 'Calisthenics' },
] as const;

export const GOALS = [
  { id: 'get_fitter', label: 'Lebih bugar' },
  { id: 'race_prep', label: 'Persiapan lomba' },
  { id: 'build_muscle', label: 'Bangun otot' },
  { id: 'move_daily', label: 'Rutin bergerak' },
  { id: 'sleep_better', label: 'Tidur lebih baik' },
  { id: 'reduce_stress', label: 'Kurangi stres' },
] as const;

export const TOPICS = [
  { id: 'marathon', label: 'Marathon' },
  { id: 'strength', label: 'Strength' },
  { id: 'nutrition', label: 'Nutrisi' },
  { id: 'recovery', label: 'Recovery' },
  { id: 'mobility', label: 'Mobility' },
  { id: 'training_programs', label: 'Program latihan' },
] as const;

export const BIO_MAX_LENGTH = 150;

export type OnboardingAnswers = {
  bio: string | null; // trimmed; null when empty
  ageRange: (typeof AGE_RANGES)[number]['id'] | null;
  sports: (typeof SPORTS)[number]['id'][]; // list order, no duplicates
  goals: (typeof GOALS)[number]['id'][];
  topics: (typeof TOPICS)[number]['id'][];
};

export type SaveResult = { error: 'network' | null };

const DUMMY_DELAY_MS = 800;

// shortcut: dummy discards the answers; F1-3 writes profiles, user_sports, user_goals, user_topics.
export async function saveOnboarding(answers: OnboardingAnswers): Promise<SaveResult> {
  await new Promise<void>((resolve) => setTimeout(resolve, DUMMY_DELAY_MS));
  return { error: answers.bio === 'offline' ? 'network' : null };
}
