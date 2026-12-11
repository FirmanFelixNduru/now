// F2-1 acceptance criterion 3 (docs/contracts/F2-1.md, section 9.1).
import * as homeData from '../../src/features/home/data';
import { fetchInstructors, fetchMyFirstName } from '../../src/features/home/data';
import { fake, supabase } from '../helpers/fakeSupabase';

const signedIn = () => fake.emit('SIGNED_IN', { user: { id: 'user-a' } });
const failed = { firstName: null, error: 'network' };
const CONSOLE = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;

beforeEach(() => fake.reset());
afterEach(() => jest.restoreAllMocks());

describe('fetchMyFirstName', () => {
  it('reads only the signed-in row, once, and keeps the first word', async () => {
    const spies = CONSOLE.map((method) => jest.spyOn(console, method));
    signedIn();
    fake.nextError('profiles', { data: { display_name: ' Dina  Run ' } });

    await expect(fetchMyFirstName()).resolves.toStrictEqual({ firstName: 'Dina', error: null });

    expect(fake.callsTo('profiles')).toStrictEqual([['profiles', 'display_name', 'id', 'user-a']]);
    spies.forEach((spy) => expect(spy).not.toHaveBeenCalled());
  });

  it.each([
    ['status 0', { data: null, error: { message: 'offline' }, status: 0 }],
    ['status 500', { data: null, error: { message: 'boom' }, status: 500 }],
    ['status 401 without access', { data: null, error: { code: '42501' }, status: 401 }],
    ['no visible row', { data: null, error: { code: 'PGRST116' }, status: 406 }],
    ['data null', { data: null }],
    ['an error next to data', { error: { message: 'boom' }, status: 500 }],
    ['a missing column', { data: {} }],
    ['a name that is not text', { data: { display_name: 42 } }],
    ['an empty name', { data: { display_name: '' } }],
    ['a blank name', { data: { display_name: '   ' } }],
  ])('returns a network error for %s', async (_case, response) => {
    signedIn();
    fake.nextError('profiles', response);

    await expect(fetchMyFirstName()).resolves.toStrictEqual(failed);
  });

  it('does not call the server without a session', async () => {
    const from = jest.spyOn(supabase, 'from');

    await expect(fetchMyFirstName()).resolves.toStrictEqual(failed);

    expect(from).not.toHaveBeenCalled();
  });
});

it('returns the four dummy instructors in display order', async () => {
  const coach = (id: string, name: string, sport: string, certification: string) => ({
    id,
    name,
    sport,
    certification,
    labels: ['coach'],
  });

  await expect(fetchInstructors()).resolves.toStrictEqual({
    instructors: [
      coach('dummy-1', 'Nizar Monza', 'Lari', 'Pelatih Lari Level 1'),
      coach('dummy-2', 'Sari', 'Yoga', 'Instruktur Yoga 200 Jam'),
      coach('dummy-3', 'Bima', 'Gym', 'Personal Trainer Level 2'),
      coach('dummy-4', 'Maya', 'Renang', 'Pelatih Renang Level 1'),
    ],
    error: null,
  });
});

// F2-2 criterion 4: the count now comes from the notification data layer.
it('no longer exports a notification count', () => {
  expect(homeData).not.toHaveProperty('unreadNotificationCount');
});
