// F1-3 acceptance criterion 7 (docs/contracts/F1-3.md, sections 4.4 and 7.1).
import { saveOnboarding, type OnboardingAnswers } from '../../src/features/onboarding/data';
import { fake, supabase } from '../helpers/fakeSupabase';

const full: OnboardingAnswers = {
  bio: 'Suka lari pagi',
  ageRange: '18_24',
  sports: ['running', 'swimming'],
  goals: ['get_fitter'],
  topics: ['recovery'],
};
const empty: OnboardingAnswers = { bio: null, ageRange: null, sports: [], goals: [], topics: [] };

beforeEach(() => {
  fake.reset();
  jest.useFakeTimers();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

async function save(answers: OnboardingAnswers) {
  const pending = saveOnboarding(answers);
  await jest.advanceTimersByTimeAsync(800);
  return pending;
}

it.each([
  [
    full,
    {
      p_bio: 'Suka lari pagi',
      p_age_range: '18_24',
      p_sports: ['running', 'swimming'],
      p_goals: ['get_fitter'],
      p_topics: ['recovery'],
    },
  ],
  [empty, { p_bio: null, p_age_range: null, p_sports: [], p_goals: [], p_topics: [] }],
])('calls save_onboarding once with the p_ arguments and no user id', async (answers, args) => {
  const rpc = jest.spyOn(supabase, 'rpc');

  await expect(save(answers)).resolves.toStrictEqual({ error: null });

  expect(rpc.mock.calls).toStrictEqual([['save_onboarding', args]]);
});

it.each([
  ['no connection', 0],
  ['a rejected check constraint', 400],
  ['a missing session', 401],
  ['a server failure', 500],
])('reports "network" for %s', async (_name, status) => {
  fake.nextError('save_onboarding', { error: { message: 'server text' }, status });

  await expect(save(full)).resolves.toStrictEqual({ error: 'network' });
});

it('lets a thrown error reach the screen', async () => {
  jest.spyOn(supabase, 'rpc').mockRejectedValue(new Error('boom'));

  await expect(saveOnboarding(full)).rejects.toThrow('boom');
});
