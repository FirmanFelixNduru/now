// F1-3 acceptance criterion 8: nothing is rendered before the stored session has been read.
// A file of its own, because the session store is only "not ready" until its first auth event.
import { act, renderRouter, screen } from 'expo-router/testing-library';

import { fake } from './helpers/fakeSupabase';

// The real exports cannot be spied on, so the two calls the app makes are replaced here.
const mockPrevent = jest.fn(async () => {});
const mockHide = jest.fn();
jest.mock('expo-router/build/views/Splash', () => ({
  ...jest.requireActual('expo-router/build/views/Splash'),
  preventAutoHideAsync: () => mockPrevent(),
  hide: () => mockHide(),
}));

const HOME_HEADER = /^Good (Morning|Afternoon|Evening)/;

afterAll(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('keeps the splash up, then opens Beranda for a stored session without showing Login', async () => {
  // Must happen before the session store is loaded, hence require instead of import.
  fake.holdInitialSession();
  const routes = {
    _layout: require('../app/_layout').default,
    login: require('../app/login').default,
    register: require('../app/register').default,
    onboarding: require('../app/onboarding').default,
    '(app)/_layout': require('../app/(app)/_layout').default,
    '(app)/new-post': require('../app/(app)/new-post').default,
    '(app)/(tabs)/_layout': require('../app/(app)/(tabs)/_layout').default,
    '(app)/(tabs)/index': require('../app/(app)/(tabs)/index').default,
    '(app)/(tabs)/community': require('../app/(app)/(tabs)/community').default,
    '(app)/(tabs)/create': require('../app/(app)/(tabs)/create').default,
    '(app)/(tabs)/search': require('../app/(app)/(tabs)/search').default,
    '(app)/(tabs)/profile': require('../app/(app)/(tabs)/profile').default,
  };
  expect(mockPrevent).toHaveBeenCalledTimes(1);

  await renderRouter(routes, { initialUrl: '/' });

  expect(screen.queryAllByRole('header', { includeHiddenElements: true })).toEqual([]);
  expect(screen.queryAllByRole('button', { includeHiddenElements: true })).toEqual([]);
  expect(mockHide).not.toHaveBeenCalled();

  await act(async () => fake.emit('INITIAL_SESSION', { user: { id: 'user-a' } }));

  expect(screen).toHavePathname('/');
  expect(screen.getByRole('header', { name: HOME_HEADER })).toBeTruthy();
  expect(screen.queryByRole('header', { name: 'now', includeHiddenElements: true })).toBeNull();
  expect(mockHide).toHaveBeenCalled();
}, 30_000);
