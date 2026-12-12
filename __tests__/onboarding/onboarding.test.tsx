// F1-2 acceptance criteria 3 to 15 (docs/contracts/F1-2.md, section 6).
import { router } from 'expo-router';
import {
  act,
  fireEvent,
  renderRouter,
  screen,
  within,
  type RenderRouterResult,
} from 'expo-router/testing-library';
import {
  AccessibilityInfo,
  Alert,
  BackHandler,
  Keyboard,
  ScrollView,
  StyleSheet,
} from 'react-native';

import RootLayout from '../../app/_layout';
import Login from '../../app/login';
import AppLayout from '../../app/(app)/_layout';
import NewPost from '../../app/(app)/new-post';
import Onboarding from '../../app/onboarding';
import Register from '../../app/register';
import TabsLayout from '../../app/(app)/(tabs)/_layout';
import Community from '../../app/(app)/(tabs)/community';
import Create from '../../app/(app)/(tabs)/create';
import Beranda from '../../app/(app)/(tabs)/index';
import Profile from '../../app/(app)/(tabs)/profile';
import Search from '../../app/(app)/(tabs)/search';
import * as session from '../../src/features/auth/session';
import * as data from '../../src/features/onboarding/data';

const routes = {
  _layout: RootLayout,
  login: Login,
  register: Register,
  onboarding: Onboarding,
  '(app)/_layout': AppLayout,
  '(app)/new-post': NewPost,
  '(app)/(tabs)/_layout': TabsLayout,
  '(app)/(tabs)/index': Beranda,
  '(app)/(tabs)/community': Community,
  '(app)/(tabs)/create': Create,
  '(app)/(tabs)/search': Search,
  '(app)/(tabs)/profile': Profile,
};

// The project has no Node type definitions, so declare only what is used.
const { inspect } = jest.requireActual<{ inspect: (value: unknown, options: object) => string }>(
  'util',
);

const BIO = 'Bio-Rahasia-7261';
const NETWORK = 'Tidak dapat terhubung. Periksa internet lalu coba lagi.';
const AGES = ['13–17', '18–24', '25–34', '35–44', '45+'];
const SPORTS = [
  'Lari',
  'Gym',
  'Sepeda',
  'Renang',
  'Yoga',
  'Futsal',
  'Basket',
  'Badminton',
  'Hiking',
  'Calisthenics',
];
const GOALS = [
  'Lebih bugar',
  'Persiapan lomba',
  'Bangun otot',
  'Rutin bergerak',
  'Tidur lebih baik',
  'Kurangi stres',
];
const TOPICS = ['Marathon', 'Strength', 'Nutrisi', 'Recovery', 'Mobility', 'Program latihan'];
const EMPTY = { bio: null, ageRange: null, sports: [], goals: [], topics: [] };

const CONSOLE = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
let consoleSpies: jest.SpyInstance[] = [];
type BackListener = Parameters<typeof BackHandler.addEventListener>[1];
let backHandlers: BackListener[] = [];
const announce = AccessibilityInfo.announceForAccessibility as jest.Mock;
const scrollTo = (ScrollView as unknown as { prototype: { scrollTo: jest.Mock } }).prototype
  .scrollTo;

beforeEach(() => {
  announce.mockClear();
  scrollTo.mockClear();
  backHandlers = [];
  // Jest runs as iOS, where BackHandler does nothing, so keep the listeners here.
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    backHandlers.push(handler);
    return {
      remove: () => {
        backHandlers = backHandlers.filter((item) => item !== handler);
      },
    };
  });
  consoleSpies = CONSOLE.map((method) => jest.spyOn(console, method));
});

afterEach(async () => {
  // Every test in this file doubles as a check that the bio is never logged.
  // inspect, not JSON: it also shows Error messages and survives circular values.
  const logged = inspect(
    consoleSpies.flatMap((spy) => spy.mock.calls),
    { depth: Infinity, maxArrayLength: Infinity, maxStringLength: Infinity },
  );
  await act(async () => session.signOut());
  jest.restoreAllMocks();
  jest.useRealTimers(); // renderRouter switches to fake timers
  expect(logged).not.toContain(BIO);
});

// The router helpers exist on `screen` at runtime but are missing from its type.
const routerScreen = () => screen as unknown as RenderRouterResult;
const start = (initialUrl = '/') => renderRouter(routes, { initialUrl });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.press(button(name));
const input = (label: string) => screen.getByLabelText(label);
const type = (label: string, value: string) => fireEvent.changeText(input(label), value);
const wait = (ms = 800) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const go = (action: () => void) => act(async () => action());
const selected = (name: string) => button(name).props.accessibilityState.selected as boolean;
const header = (name: string) => screen.getByRole('header', { name });
const noTabs = () =>
  expect(
    screen.queryByRole('button', { name: 'Buat utas', includeHiddenElements: true }),
  ).toBeNull();

// The screen subscribes after the navigator, so Android would call its listener first.
async function back() {
  const handler = backHandlers[backHandlers.length - 1];
  let handled: unknown;
  await act(async () => {
    handled = handler({ type: 'hardwareBackPress', timeStamp: 0 });
  });
  return handled;
}

// Registers through the data layer, then opens the app: the guard picks the screen.
async function startOnboarding() {
  jest.useFakeTimers();
  const done = session.signUp({
    name: 'Dina',
    username: 'dina.run',
    email: 'dina@now.test',
    password: 'rahasia123',
  });
  await jest.advanceTimersByTimeAsync(800);
  await done;
  await start('/onboarding');
}

async function registerThroughUi() {
  await start();
  await press('Daftar');
  await type('Nama', 'Dina');
  await type('Username', 'dina.run');
  await type('Email', 'dina@now.test');
  await type('Kata sandi', 'rahasia123');
  await press('Daftar');
  await wait();
}

function expectStep(number: number, title: string) {
  expect(screen).toHavePathname('/onboarding');
  expect(screen.getByText(`Langkah ${number} dari 3`)).toBeTruthy();
  expect(header(title)).toBeTruthy();
}

function expectHome() {
  expect(screen).toHavePathname('/');
  expect(screen.getByRole('header', { name: /^Good (Morning|Afternoon|Evening)/ })).toBeTruthy();
}

function expectInputNotInRoute() {
  const route = JSON.stringify([
    routerScreen().getRouterState(),
    routerScreen().getSearchParams(),
    routerScreen().getPathnameWithParams(),
  ]);
  for (const value of [BIO, '18_24', 'running', 'swimming', 'get_fitter', 'recovery']) {
    expect(route).not.toContain(value);
  }
}

async function fillAll(bio: string) {
  await type('Bio', bio);
  await press('18–24');
  await press('Lanjut');
  // Pressed out of list order on purpose.
  await press('Renang');
  await press('Lari');
  await press('Lanjut');
  await press('Lebih bugar');
  await press('Recovery');
}

describe('who sees onboarding (criteria 4 and 5)', () => {
  it('opens after a valid Register, without tabs or history', async () => {
    await registerThroughUi();

    expectStep(1, 'Kenalan dulu');
    noTabs();
    expect(router.canGoBack()).toBe(false);
  }, 30_000);

  it('is skipped by a valid Login', async () => {
    await start();
    await type('Email', 'dina@now.test');
    await type('Kata sandi', 'rahasia123');
    await press('Masuk');
    expect(screen).toHavePathname('/login');
    await wait();

    expectHome();
    expect(
      screen.queryByRole('header', { name: 'Kenalan dulu', includeHiddenElements: true }),
    ).toBeNull();

    await go(() => router.push('/onboarding'));
    expectHome();
  });

  it('cannot be reached without a session', async () => {
    await start('/onboarding');

    expect(screen).toHavePathname('/login');
    expect(screen.queryByText('Langkah 1 dari 3', { includeHiddenElements: true })).toBeNull();

    await go(() => router.push('/onboarding'));
    expect(screen).toHavePathname('/login');
  });

  it('cannot be reopened once finished', async () => {
    await startOnboarding();
    await press('Lewati');
    expectHome();
    expect(router.canGoBack()).toBe(false);

    await go(() => router.push('/onboarding'));

    expectHome();
    expect(
      screen.queryByRole('header', { name: 'Kenalan dulu', includeHiddenElements: true }),
    ).toBeNull();
  });

  it.each(['/', '/community', '/profile', '/new-post', '/login', '/register'] as const)(
    'keeps a new account on onboarding for push(%s)',
    async (url) => {
      await startOnboarding();

      await go(() => router.push(url));

      expect(screen).toHavePathname('/onboarding');
      noTabs();
      for (let i = 0; i < 5 && router.canGoBack(); i++) {
        await go(() => router.back());
        expect(screen).toHavePathname('/onboarding');
      }
    },
  );
});

describe('content (criterion 6)', () => {
  it('shows step 1 empty', async () => {
    await startOnboarding();

    expectStep(1, 'Kenalan dulu');
    expect(button('Pilih foto')).toBeTruthy();
    expect(screen.getByPlaceholderText('Ceritakan singkat tentang olahragamu')).toBeTruthy();
    expect(input('Bio').props.value).toBe('');
    expect(screen.getByText('0/150')).toBeTruthy();
    expect(screen.getByText('Rentang usia')).toBeTruthy();
    expect(screen.getByText('Hanya kamu yang bisa melihatnya.')).toBeTruthy();
    for (const name of AGES) expect(selected(name)).toBe(false);
    expect(button('Lewati').props.accessibilityHint).toBe(
      'Lewati personalisasi dan buka Beranda',
    );
    expect(button('Lanjut')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Selesai' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows steps 2 and 3 with nothing selected, and accepts empty steps', async () => {
    await startOnboarding();

    await press('Lanjut');
    expectStep(2, 'Olahraga pilihanmu');
    expect(screen.getByText('Pilih aktivitas yang kamu suka.')).toBeTruthy();
    for (const name of SPORTS) expect(selected(name)).toBe(false);
    expect(screen.queryByText('Dipilih')).toBeNull();

    await press('Lanjut');
    expectStep(3, 'Wellness goals');
    expect(screen.getByText('Hanya kamu yang bisa melihatnya.')).toBeTruthy();
    expect(header('Topik yang diminati')).toBeTruthy();
    for (const name of [...GOALS, ...TOPICS]) expect(selected(name)).toBe(false);
    expect(button('Selesai')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Lanjut' })).toBeNull();
  });

  it('lists every option in the data layer in contract order', () => {
    const labels = (options: readonly { label: string }[]) => options.map((item) => item.label);
    const ids = (options: readonly { id: string }[]) => options.map((item) => item.id);

    expect(labels(data.AGE_RANGES)).toEqual(AGES);
    expect(labels(data.SPORTS)).toEqual(SPORTS);
    expect(labels(data.GOALS)).toEqual(GOALS);
    expect(labels(data.TOPICS)).toEqual(TOPICS);
    expect(ids(data.AGE_RANGES)).toEqual(['13_17', '18_24', '25_34', '35_44', '45_plus']);
    expect(ids(data.SPORTS)).toEqual([
      'running',
      'gym',
      'cycling',
      'swimming',
      'yoga',
      'futsal',
      'basketball',
      'badminton',
      'hiking',
      'calisthenics',
    ]);
    expect(ids(data.GOALS)).toEqual([
      'get_fitter',
      'race_prep',
      'build_muscle',
      'move_daily',
      'sleep_better',
      'reduce_stress',
    ]);
    expect(ids(data.TOPICS)).toEqual([
      'marathon',
      'strength',
      'nutrition',
      'recovery',
      'mobility',
      'training_programs',
    ]);
    expect(data.BIO_MAX_LENGTH).toBe(150);
  });
});

describe('choosing (criteria 7 and 8)', () => {
  it('keeps one age range at most', async () => {
    await startOnboarding();

    await press('25–34');
    await press('35–44');
    expect(AGES.filter(selected)).toEqual(['35–44']);

    await press('35–44');
    expect(AGES.filter(selected)).toEqual([]);
  });

  it('allows many sports, goals and topics, and unselects them', async () => {
    await startOnboarding();
    await press('Lanjut');

    for (const name of SPORTS) await press(name);
    expect(SPORTS.filter(selected)).toEqual(SPORTS);
    for (const name of SPORTS) {
      expect(within(button(name)).getByText('Dipilih')).toBeTruthy();
    }
    await press('Gym');
    expect(selected('Gym')).toBe(false);
    expect(within(button('Gym')).queryByText('Dipilih')).toBeNull();
    expect(screen.getAllByText('Dipilih')).toHaveLength(SPORTS.length - 1);

    await press('Lanjut');
    for (const name of [...GOALS, ...TOPICS]) await press(name);
    expect([...GOALS, ...TOPICS].filter(selected)).toEqual([...GOALS, ...TOPICS]);
    await press('Bangun otot');
    await press('Nutrisi');
    expect(selected('Bangun otot')).toBe(false);
    expect(selected('Nutrisi')).toBe(false);
    expect([...GOALS, ...TOPICS].filter(selected)).toHaveLength(10);
  });

  it('limits the bio to 150 characters and counts them', async () => {
    await startOnboarding();

    expect(input('Bio').props).toMatchObject({
      multiline: true,
      maxLength: 150,
      accessibilityHint: 'Maksimal 150 karakter.',
      autoCapitalize: 'sentences',
    });
    expect(StyleSheet.flatten(input('Bio').props.style).minHeight).toBeGreaterThanOrEqual(88);

    await type('Bio', 'abc\ndef');
    expect(screen.getByText('7/150')).toBeTruthy();
    await type('Bio', 'a'.repeat(150));
    expect(screen.getByText('150/150')).toBeTruthy();
  });
});

describe('moving between steps (criterion 9)', () => {
  it('goes back with Android Back and keeps the answers', async () => {
    const dismiss = jest.spyOn(Keyboard, 'dismiss');
    await startOnboarding();
    expect(announce).not.toHaveBeenCalled();

    await fillAll('Suka lari');
    expect(announce.mock.calls).toEqual([
      ['Langkah 2 dari 3, Olahraga pilihanmu'],
      ['Langkah 3 dari 3, Wellness goals'],
    ]);
    expect(dismiss).toHaveBeenCalledTimes(2);
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 0, animated: false });

    expect(await back()).toBe(true);
    expectStep(2, 'Olahraga pilihanmu');
    expect(SPORTS.filter(selected)).toEqual(['Lari', 'Renang']);

    expect(await back()).toBe(true);
    expectStep(1, 'Kenalan dulu');
    expect(input('Bio').props.value).toBe('Suka lari');
    expect(AGES.filter(selected)).toEqual(['18–24']);
    expect(announce.mock.calls.slice(2)).toEqual([
      ['Langkah 2 dari 3, Olahraga pilihanmu'],
      ['Langkah 1 dari 3, Kenalan dulu'],
    ]);
    expect(dismiss).toHaveBeenCalledTimes(4);
    expect(scrollTo).toHaveBeenCalledTimes(4);

    expect(await back()).toBe(false);
    expectStep(1, 'Kenalan dulu');

    await press('Lanjut');
    await press('Lanjut');
    expect([...GOALS, ...TOPICS].filter(selected)).toEqual(['Lebih bugar', 'Recovery']);
    expectInputNotInRoute();
  });

  it('removes its Back listener when onboarding ends', async () => {
    await startOnboarding();
    await press('Lanjut');
    const before = backHandlers[backHandlers.length - 1];

    await press('Lewati');

    expect(backHandlers).not.toContain(before);
  });
});

describe('Selesai (criteria 10 and 11)', () => {
  it('saves the answers once, then opens Beranda', async () => {
    const save = jest.spyOn(data, 'saveOnboarding');
    await startOnboarding();
    await fillAll('  Suka lari pagi  ');
    expect(save).not.toHaveBeenCalled();

    await press('Selesai');
    await press('Selesai');

    expect(button('Selesai').props.accessibilityState).toMatchObject({ busy: true });
    expect(save.mock.calls).toEqual([
      [
        {
          bio: 'Suka lari pagi',
          ageRange: '18_24',
          sports: ['running', 'swimming'],
          goals: ['get_fitter'],
          topics: ['recovery'],
        },
      ],
    ]);
    await wait(799);
    expect(screen).toHavePathname('/onboarding');

    await wait(1);

    expectHome();
    expect(router.canGoBack()).toBe(false);
    expectInputNotInRoute();
  });

  it.each(['', '   \n  '])('sends empty answers for the bio %j', async (bio) => {
    const save = jest.spyOn(data, 'saveOnboarding');
    await startOnboarding();
    await type('Bio', bio);
    await press('Lanjut');
    await press('Lanjut');

    await press('Selesai');
    await wait();

    expect(save.mock.calls).toEqual([[EMPTY]]);
    expectHome();
  });

  it('shows the network error, keeps the answers and can retry', async () => {
    await startOnboarding();
    await fillAll('offline');

    await press('Selesai');
    await wait();

    expect(screen.getByRole('alert')).toHaveTextContent(NETWORK);
    expectStep(3, 'Wellness goals');
    expect(button('Selesai').props.accessibilityState).toMatchObject({ busy: false });
    expect([...GOALS, ...TOPICS].filter(selected)).toEqual(['Lebih bugar', 'Recovery']);

    await press('Marathon');
    expect(screen.queryByRole('alert')).toBeNull();

    await back();
    await back();
    expect(input('Bio').props.value).toBe('offline');
    await type('Bio', BIO);
    await press('Lanjut');
    await press('Lanjut');
    await press('Selesai');
    await wait();

    expectHome();
    expectInputNotInRoute();
  });

  it('treats a thrown error as a network error', async () => {
    jest.spyOn(data, 'saveOnboarding').mockRejectedValue(new Error(`boom ${BIO}`));
    await startOnboarding();
    await fillAll(BIO);

    await press('Selesai');
    await wait(0);

    expect(screen.getByRole('alert')).toHaveTextContent(NETWORK);
    expectStep(3, 'Wellness goals');
    expect(button('Selesai').props.accessibilityState).toMatchObject({ busy: false });
    expect(screen.queryByText(new RegExp(BIO))).toBeNull();
    expectInputNotInRoute();

    await press('Lewati');
    expectHome();
  });

  it('runs on a fake that waits 800 ms and fails only for "offline"', async () => {
    jest.useFakeTimers();
    const done = jest.fn();
    void data.saveOnboarding({ ...EMPTY, bio: 'offline' }).then(done);
    await jest.advanceTimersByTimeAsync(799);
    expect(done).not.toHaveBeenCalled();
    await jest.advanceTimersByTimeAsync(1);
    expect(done).toHaveBeenCalledWith({ error: 'network' });

    const ok = data.saveOnboarding({ ...EMPTY, bio: BIO });
    await jest.advanceTimersByTimeAsync(800);
    await expect(ok).resolves.toEqual({ error: null });
  });
});

describe('Lewati and loading (criterion 12)', () => {
  it.each([1, 2, 3])('leaves from step %s without saving', async (step) => {
    const save = jest.spyOn(data, 'saveOnboarding');
    await startOnboarding();
    await type('Bio', BIO);
    for (let i = 1; i < step; i++) await press('Lanjut');

    await press('Lewati');

    expectHome();
    expect(router.canGoBack()).toBe(false);
    expect(save).not.toHaveBeenCalled();
    expectInputNotInRoute();
  });

  it('ignores Lewati, Back and choices while saving', async () => {
    await startOnboarding();
    await fillAll(BIO);
    await press('Selesai');

    await press('Lewati');
    expectStep(3, 'Wellness goals');
    expect(await back()).toBe(true);
    expectStep(3, 'Wellness goals');
    await press('Marathon');
    await press('Lebih bugar');
    expect([...GOALS, ...TOPICS].filter(selected)).toEqual(['Lebih bugar', 'Recovery']);

    await wait();
    expectHome();
  });
});

describe('"Pilih foto" and touch targets (criteria 13 and 14)', () => {
  it('only shows a dialog', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await startOnboarding();

    await press('Pilih foto');

    expect(alert.mock.calls).toEqual([
      ['Pilih foto', 'Foto profil belum bisa dipilih.'],
    ]);
    expectStep(1, 'Kenalan dulu');
  });

  it('makes Lewati, chips and tiles at least 44 high', async () => {
    const height = (name: string) => {
      const style = StyleSheet.flatten(button(name).props.style);
      return style.height ?? style.minHeight;
    };
    await startOnboarding();
    for (const name of ['Lewati', ...AGES]) expect(height(name)).toBeGreaterThanOrEqual(44);
    await press('Lanjut');
    for (const name of ['Lewati', ...SPORTS]) expect(height(name)).toBeGreaterThanOrEqual(44);
    await press('Lanjut');
    for (const name of ['Lewati', ...GOALS, ...TOPICS]) {
      expect(height(name)).toBeGreaterThanOrEqual(44);
    }
  });

  it.each([
    [1, '45%'],
    [1.3, '45%'],
    [1.31, '100%'],
    [2, '100%'],
  ])('lays the sports out for font scale %s with cells of %s', async (fontScale, basis) => {
    const dimensions = require('react-native/Libraries/Utilities/useWindowDimensions');
    jest
      .spyOn(dimensions, 'default')
      .mockReturnValue({ width: 360, height: 800, scale: 3, fontScale });
    await startOnboarding();
    await press('Lanjut');

    for (const name of SPORTS) {
      expect(StyleSheet.flatten(button(name).parent?.props.style).flexBasis).toBe(basis);
    }
  });
});

describe('signing out during onboarding (criterion 15)', () => {
  it('returns to Login, and the next Login skips onboarding', async () => {
    await startOnboarding();
    await type('Bio', BIO);

    await go(() => session.signOut());
    expect(screen).toHavePathname('/login');
    expect(router.canGoBack()).toBe(false);

    await type('Email', 'dina@now.test');
    await type('Kata sandi', 'rahasia123');
    await press('Masuk');
    await wait();

    expectHome();
  });

  it('drops the answers, so the next account starts empty', async () => {
    await registerThroughUi();
    await fillAll(BIO);

    await go(() => session.signOut());
    await press('Daftar');
    await type('Nama', 'Budi');
    await type('Username', 'budi.run');
    await type('Email', 'budi@now.test');
    await type('Kata sandi', 'rahasia123');
    await press('Daftar');
    await wait();

    expectStep(1, 'Kenalan dulu');
    expect(input('Bio').props.value).toBe('');
    expect(AGES.filter(selected)).toEqual([]);
    await press('Lanjut');
    expect(SPORTS.filter(selected)).toEqual([]);
  });

  it('stays on Login when a pending save finishes afterwards', async () => {
    await startOnboarding();
    await press('Lanjut');
    await press('Lanjut');
    await press('Selesai');

    await go(() => session.signOut());
    await wait();

    expect(screen).toHavePathname('/login');
    noTabs();
  });
});

// F1-3 acceptance criterion 9 (the late-save rule of section 4.5).
describe('a save that finishes after the account changed', () => {
  async function registerBudi() {
    await press('Daftar');
    await type('Nama', 'Budi');
    await type('Username', 'budi.run');
    await type('Email', 'budi@now.test');
    await type('Kata sandi', 'rahasia123');
    await press('Daftar');
    await wait();
  }

  it.each<[string, data.SaveResult | Error]>([
    ['succeeds', { error: null }],
    ['returns an error', { error: 'network' }],
    ['throws', new Error('boom')],
  ])('leaves the new account on onboarding when it %s', async (_name, outcome) => {
    let settle = () => {};
    jest.spyOn(data, 'saveOnboarding').mockReturnValue(
      new Promise((resolve, reject) => {
        settle = () => (outcome instanceof Error ? reject(outcome) : resolve(outcome));
      }),
    );
    await registerThroughUi();
    await press('Lanjut');
    await press('Lanjut');
    await press('Selesai');

    await go(() => session.signOut());
    await registerBudi();
    expectStep(1, 'Kenalan dulu');

    await go(() => settle());

    expectStep(1, 'Kenalan dulu');
    expect(screen.queryByRole('alert')).toBeNull();
    noTabs();
  });
});

// F5-1: the server refuses direction controls, so onboarding says so instead of a network error.
it('keeps a bio with direction controls on step 1 and explains why', async () => {
  await startOnboarding();
  await type('Bio', 'Lari \u200Fpagi');
  await press('Lanjut');

  expect(screen.getByText('Bio memuat karakter yang tidak diizinkan.')).toBeTruthy();
  expectStep(1, 'Kenalan dulu');
});
