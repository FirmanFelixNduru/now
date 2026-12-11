// F1-1 acceptance criteria 5 to 15 (docs/contracts/F1-1.md, section 6).
import { router } from 'expo-router';
import {
  act,
  fireEvent,
  renderRouter,
  screen,
  type RenderRouterResult,
} from 'expo-router/testing-library';
import { Alert, StyleSheet, TextInput } from 'react-native';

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
import { fake } from '../helpers/fakeSupabase';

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

const SECRET = 'Sandi-Rahasia-9183';
const NETWORK = 'Tidak dapat terhubung. Periksa internet lalu coba lagi.';
const SERVER = 'Terjadi kendala di server. Coba lagi beberapa saat lagi.';

const CONSOLE = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
let consoleSpies: jest.SpyInstance[] = [];
const focus = (TextInput as unknown as { prototype: { focus: jest.Mock } }).prototype.focus;

beforeEach(() => {
  focus.mockClear();
  consoleSpies = CONSOLE.map((method) => jest.spyOn(console, method));
});

afterEach(async () => {
  // Every test in this file doubles as a check that the password is never logged.
  const logged = consoleSpies.flatMap((spy) => spy.mock.calls);
  await act(async () => session.signOut());
  jest.restoreAllMocks();
  jest.useRealTimers(); // renderRouter switches to fake timers
  expect(logged.map((call) => call.map(String).join(' ')).join('\n')).not.toContain(SECRET);
});

// The router helpers exist on `screen` at runtime but are missing from its type.
const routerScreen = () => screen as unknown as RenderRouterResult;
const start = (initialUrl = '/') => renderRouter(routes, { initialUrl });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const input = (label: string) => screen.getByLabelText(label);
const press = (name: string | RegExp) => fireEvent.press(button(name));
const type = (label: string, value: string) => fireEvent.changeText(input(label), value);
const wait = (ms = 800) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)));
const go = (action: () => void) => act(async () => action());
// The label of the input each focus() call was made on.
const focused = () =>
  focus.mock.contexts.map(
    (context) => (context as { props: { accessibilityLabel: string } }).props.accessibilityLabel,
  );

async function fillLogin(email: string, password = SECRET) {
  await type('Email', email);
  await type('Kata sandi', password);
}

async function fillRegister(values: Record<string, string> = {}) {
  const all = {
    Nama: 'Dina',
    Username: 'dina.run',
    Email: 'dina@now.test',
    'Kata sandi': SECRET,
    ...values,
  };
  for (const [label, value] of Object.entries(all)) await type(label, value);
}

// Neither the router state nor the URL may carry what was typed.
function expectInputNotInRoute() {
  const route = JSON.stringify([
    routerScreen().getRouterState(),
    routerScreen().getSearchParams(),
    routerScreen().getPathnameWithParams(),
  ]);
  expect(route).not.toContain(SECRET);
  expect(route).not.toContain('dina@now.test');
}

const HOME_HEADER = /^Good (Morning|Afternoon|Evening)/;

function expectHome() {
  expect(screen).toHavePathname('/');
  expect(screen.getByRole('header', { name: HOME_HEADER })).toBeTruthy();
  expect(screen.getByRole('button', { name: /^Beranda\b/, selected: true })).toBeTruthy();
}

// A new account lands on onboarding (F1-2), not on Beranda.
function expectOnboarding() {
  expect(screen).toHavePathname('/onboarding');
  expect(screen.getByRole('header', { name: 'Kenalan dulu' })).toBeTruthy();
}

const noTabs = () =>
  expect(
    screen.queryByRole('button', { name: 'Buat utas', includeHiddenElements: true }),
  ).toBeNull();

describe('signed out', () => {
  it('opens Login at "/" (criterion 5)', async () => {
    await start();

    expect(screen).toHavePathname('/login');
    expect(screen.getByRole('header', { name: 'now' })).toBeTruthy();
    expect(screen.getByText('Bagikan olahragamu hari ini.')).toBeTruthy();
    expect(input('Email')).toBeTruthy();
    expect(input('Kata sandi')).toBeTruthy();
    for (const name of ['Masuk', 'Daftar', 'Lupa kata sandi?']) expect(button(name)).toBeTruthy();
    expect(screen.getByText('Belum punya akun?')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    noTabs();
  }, 30_000);

  it.each(['/', '/community', '/search', '/profile', '/create', '/new-post'])(
    'cannot reach %s by a direct link',
    async (url) => {
      await start(url);

      expect(screen).toHavePathname('/login');
      expect(
        screen.queryByRole('header', { name: 'Utas baru', includeHiddenElements: true }),
      ).toBeNull();
      noTabs();
    },
  );

  it.each(['/', '/community', '/new-post'] as const)('cannot push to %s', async (url) => {
    await start();

    await go(() => router.push(url));

    expect(screen).toHavePathname('/login');
    noTabs();
  });
});

describe('input props (criterion 6)', () => {
  const email = {
    keyboardType: 'email-address',
    autoCapitalize: 'none',
    autoCorrect: false,
    autoComplete: 'email',
    textContentType: 'username',
    maxLength: 254,
  };
  const secret = { secureTextEntry: true, autoCapitalize: 'none', autoCorrect: false };
  const next = { returnKeyType: 'next', submitBehavior: 'submit' };

  it('on Login', async () => {
    await start('/login');

    expect(input('Email').props).toMatchObject({ ...email, ...next });
    expect(input('Kata sandi').props).toMatchObject({
      ...secret,
      autoComplete: 'current-password',
      textContentType: 'password',
      returnKeyType: 'done',
    });
    expect(input('Kata sandi').props.maxLength).toBeUndefined();
  });

  it('on Register', async () => {
    await start('/register');

    expect(input('Nama').props).toMatchObject({
      ...next,
      autoCapitalize: 'words',
      autoComplete: 'name',
      textContentType: 'name',
      maxLength: 50,
    });
    expect(input('Username').props).toMatchObject({
      ...next,
      autoCapitalize: 'none',
      autoCorrect: false,
      autoComplete: 'off',
      textContentType: 'none',
      importantForAutofill: 'no',
      maxLength: 30,
    });
    expect(input('Email').props).toMatchObject({ ...email, ...next });
    expect(input('Kata sandi').props).toMatchObject({
      ...secret,
      autoComplete: 'new-password',
      textContentType: 'newPassword',
      passwordRules: 'minlength: 8; maxlength: 72;',
      returnKeyType: 'done',
    });
    expect(input('Kata sandi').props.maxLength).toBeUndefined();
  });
});

describe('Login', () => {
  it('rejects an empty form and focuses Email (criterion 7)', async () => {
    const signIn = jest.spyOn(session, 'signIn');
    await start();

    await press('Masuk');

    expect(screen.getByText('Email belum diisi.')).toBeTruthy();
    expect(screen.getByText('Kata sandi belum diisi.')).toBeTruthy();
    expect(screen).toHavePathname('/login');
    expect(signIn).not.toHaveBeenCalled();
    expect(focused()).toEqual(['Email']);
  });

  it('focuses the password when only it is wrong', async () => {
    await start();
    await type('Email', 'dina@now.test');

    await press('Masuk');

    expect(focused()).toEqual(['Kata sandi']);
  });

  it('is busy, ignores typing, submits once and lands on Beranda (criterion 8)', async () => {
    const signIn = jest.spyOn(session, 'signIn');
    await start();
    await fillLogin('  dina@now.test  ');

    await press('Masuk');

    expect(button('Masuk').props.accessibilityState).toMatchObject({ busy: true });
    // Typing is ignored while waiting, but the inputs stay enabled so Android keeps focus put.
    await fireEvent.changeText(input('Email'), 'lain@now.test');
    expect(input('Email').props.value).toBe('  dina@now.test  ');
    expect(input('Email').props.editable).not.toBe(false);
    expect(input('Kata sandi').props.submitBehavior).toBe('submit');
    await press('Masuk');
    await fireEvent(input('Kata sandi'), 'submitEditing');
    expect(signIn).toHaveBeenCalledTimes(1);
    expect(signIn).toHaveBeenCalledWith({ email: 'dina@now.test', password: SECRET });
    await wait(799);
    expect(screen).toHavePathname('/login');

    await wait(1);

    expectHome();
    expect(router.canGoBack()).toBe(false);
    expectInputNotInRoute();
  });

  it('moves focus with "next" and submits on "done"', async () => {
    await start();
    await fillLogin('dina@now.test');

    await fireEvent(input('Email'), 'submitEditing');
    expect(focused()).toEqual(['Kata sandi']);
    await fireEvent(input('Kata sandi'), 'submitEditing');
    await wait();

    expectHome();
  });

  it.each([
    ['salah@now.test', 'Email atau kata sandi salah.'],
    ['offline@now.test', NETWORK],
  ])('shows the server error for %s and keeps the input (criterion 9)', async (email, message) => {
    await start();
    await fillLogin(email);

    await press('Masuk');
    await wait();

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen).toHavePathname('/login');
    expect(button('Masuk').props.accessibilityState).toMatchObject({ busy: false });
    expect(input('Email').props.value).toBe(email);
    expect(input('Kata sandi').props.value).toBe(SECRET);
    expect(screen.queryByText(new RegExp(SECRET))).toBeNull();
    expectInputNotInRoute();
  });

  it('treats a thrown error as a network error', async () => {
    jest.spyOn(session, 'signIn').mockRejectedValue(new Error(`boom ${SECRET}`));
    await start();
    await fillLogin('dina@now.test');

    await press('Masuk');
    await wait(0);

    expect(screen.getByRole('alert')).toHaveTextContent(NETWORK);
    expect(button('Masuk').props.accessibilityState).toMatchObject({ busy: false });
    expect(screen.queryByText(new RegExp(SECRET))).toBeNull();
  });

  it('clears the error of the edited field and the form error (criterion 10)', async () => {
    await start();
    await press('Masuk');

    await type('Email', 'a');
    expect(screen.queryByText('Email belum diisi.')).toBeNull();
    expect(screen.getByText('Kata sandi belum diisi.')).toBeTruthy();
    await type('Kata sandi', 'a');
    expect(screen.queryByText('Kata sandi belum diisi.')).toBeNull();

    await type('Email', 'salah@now.test');
    await press('Masuk');
    await wait();
    expect(screen.getByRole('alert')).toBeTruthy();
    await type('Kata sandi', 'ab');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('only shows a dialog for "Lupa kata sandi?" (criterion 14)', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    await start();

    await press('Lupa kata sandi?');

    expect(alert.mock.calls).toEqual([
      [
        'Lupa kata sandi',
        'Atur ulang kata sandi belum tersedia.',
      ],
    ]);
    expect(screen).toHavePathname('/login');
  });
});

describe('Register', () => {
  it('opens from "Daftar" and goes back to Login (criterion 11)', async () => {
    await start();

    await press('Daftar');
    expect(screen).toHavePathname('/register');
    expect(screen.getByRole('header', { name: 'Buat akun' })).toBeTruthy();
    expect(screen.getByText('Gabung dengan now.')).toBeTruthy();

    await press('Kembali');
    expect(screen).toHavePathname('/login');
    expect(router.canGoBack()).toBe(false);
  });

  it('goes back to Login after a direct link (criterion 11)', async () => {
    await start('/register');
    expect(screen).toHavePathname('/register');

    await press('Kembali');

    expect(screen).toHavePathname('/login');
  });

  it('rejects an empty form and focuses Nama (criterion 12)', async () => {
    const signUp = jest.spyOn(session, 'signUp');
    await start('/register');

    await press('Daftar');

    for (const field of ['Nama', 'Username', 'Email', 'Kata sandi']) {
      expect(screen.getByText(`${field} belum diisi.`)).toBeTruthy();
    }
    expect(signUp).not.toHaveBeenCalled();
    expect(focused()).toEqual(['Nama']);
  });

  it.each([
    ['Username', 'dina.coach'],
    ['Email', 'bukan-email'],
    ['Kata sandi', 'pendek7'],
  ])('focuses %s when it is the first wrong field', async (label, value) => {
    const signUp = jest.spyOn(session, 'signUp');
    await start('/register');
    await fillRegister({ [label]: value });

    await press('Daftar');

    expect(focused()).toEqual([label]);
    expect(signUp).not.toHaveBeenCalled();
    expect(screen).toHavePathname('/register');
  });

  it('shows the reserved word message without calling signUp (criterion 12)', async () => {
    const signUp = jest.spyOn(session, 'signUp');
    await start('/register');
    await fillRegister({ Username: 'Dina.Coach' });

    await press('Daftar');

    expect(input('Username').props.accessibilityHint).toBe(
      'Username tidak boleh memuat kata coach, partner, admin, official, atau verified.',
    );
    expect(signUp).not.toHaveBeenCalled();
  });

  it.each([
    ['Username', 'sudah.dipakai', 'Username ini sudah dipakai.'],
    ['Username', 'Sudah.Dipakai', 'Username ini sudah dipakai.'],
    ['Email', 'terdaftar@now.test', 'Email ini sudah terdaftar. Silakan masuk.'],
  ])('puts the server error on %s for %s (criterion 12)', async (label, value, message) => {
    await start('/register');
    await fillRegister({ [label]: value });

    await press('Daftar');
    await wait();

    expect(input(label).props.accessibilityHint).toBe(message);
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen).toHavePathname('/register');
    expect(input('Kata sandi').props.value).toBe(SECRET);
    expectInputNotInRoute();

    await type(label, 'x');
    expect(screen.queryByText(message)).toBeNull();
  });

  it('shows the network error at form level', async () => {
    await start('/register');
    await fillRegister({ Email: 'offline@now.test' });

    await press('Daftar');
    await wait();

    expect(screen.getByRole('alert')).toHaveTextContent(NETWORK);
    await type('Nama', 'Dinar');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows a server failure at form level without the server text', async () => {
    fake.nextError('signUp', { error: new Error(`database says ${SECRET}`) });
    await start('/register');
    await fillRegister();

    await press('Daftar');
    await wait();

    expect(screen.getByRole('alert')).toHaveTextContent(SERVER);
    expect(screen).toHavePathname('/register');
    expect(screen.queryByText(/database says/)).toBeNull();
  });

  it('shows the name message without calling signUp (F1-3 criterion 10)', async () => {
    const signUp = jest.spyOn(session, 'signUp');
    await start('/register');
    await fillRegister({ Nama: 'Coach Dina' });

    await press('Daftar');

    expect(input('Nama').props.accessibilityHint).toBe(
      'Nama tidak boleh memuat kata coach, partner, admin, official, atau verified.',
    );
    expect(focused()).toEqual(['Nama']);
    expect(signUp).not.toHaveBeenCalled();
  });

  it('treats a thrown error as a network error', async () => {
    jest.spyOn(session, 'signUp').mockRejectedValue(new Error('boom'));
    await start('/register');
    await fillRegister();

    await press('Daftar');
    await wait(0);

    expect(screen.getByRole('alert')).toHaveTextContent(NETWORK);
    expect(button('Daftar').props.accessibilityState).toMatchObject({ busy: false });
  });

  it('sends normalised values and lands on onboarding (criteria 12 and 13)', async () => {
    const signUp = jest.spyOn(session, 'signUp');
    await start();
    await press('Daftar');
    await fillRegister({
      Nama: '  Dina Lari  ',
      Username: ' Dina.Run ',
      Email: '  dina@now.test ',
      'Kata sandi': `  ${SECRET}  `,
    });
    expect(input('Username').props.value).toBe(' dina.run ');

    await press('Daftar');

    expect(button('Daftar').props.accessibilityState).toMatchObject({ busy: true });
    for (const label of ['Nama', 'Username', 'Email', 'Kata sandi']) {
      expect(input(label).props.editable).not.toBe(false);
    }
    await press('Daftar');
    expect(signUp).toHaveBeenCalledTimes(1);
    expect(signUp).toHaveBeenCalledWith({
      name: 'Dina Lari',
      username: 'dina.run',
      email: 'dina@now.test',
      password: `  ${SECRET}  `,
    });

    await wait();

    expectOnboarding();
    noTabs();
    expect(router.canGoBack()).toBe(false);
    expectInputNotInRoute();
  });

  it('moves focus with "next" and submits on "done"', async () => {
    await start('/register');
    await fillRegister();

    for (const label of ['Nama', 'Username', 'Email']) {
      await fireEvent(input(label), 'submitEditing');
    }
    expect(focused()).toEqual(['Username', 'Email', 'Kata sandi']);
    await fireEvent(input('Kata sandi'), 'submitEditing');
    await wait();

    expectOnboarding();
  });
});

describe('touch targets (criterion 15)', () => {
  it('makes "Lupa kata sandi?" and "Kembali" at least 44 high', async () => {
    await start();
    const forgot = StyleSheet.flatten(button('Lupa kata sandi?').props.style);
    expect(forgot.height ?? forgot.minHeight).toBeGreaterThanOrEqual(44);

    await press('Daftar');
    const back = StyleSheet.flatten(button('Kembali').props.style);
    expect(back.height ?? back.minHeight).toBeGreaterThanOrEqual(44);
    expect(back.width ?? back.minWidth).toBeGreaterThanOrEqual(44);
  });
});

describe('signed in, then a link to a signed-out route', () => {
  async function signInThroughUi() {
    await start();
    await fillLogin('dina@now.test');
    await press('Masuk');
    await wait();
  }

  // Presses Back until there is no history left and records every place visited.
  async function backTrail() {
    const trail = [routerScreen().getPathname()];
    for (let i = 0; i < 10 && router.canGoBack(); i++) {
      await go(() => router.back());
      trail.push(routerScreen().getPathname());
    }
    expect(router.canGoBack()).toBe(false);
    return trail;
  }

  const noSignedOutScreen = () => {
    for (const name of ['now', 'Buat akun']) {
      expect(screen.queryByRole('header', { name, includeHiddenElements: true })).toBeNull();
    }
  };

  it('stays on "/" for push("/login") and push("/register") (criterion 8)', async () => {
    await signInThroughUi();

    await go(() => router.push('/login'));
    expectHome();
    noSignedOutScreen();
    await go(() => router.push('/register'));
    expectHome();
    noSignedOutScreen();
  });

  it.each(['push', 'navigate', 'replace'] as const)(
    'never reaches Login with Back after router.%s',
    async (method) => {
      await signInThroughUi();
      await press(/^Community\b/);

      await go(() => router[method]('/login'));
      await go(() => router[method]('/register'));

      const trail = await backTrail();
      expect(trail).not.toContain('/login');
      expect(trail).not.toContain('/register');
      noSignedOutScreen();
    },
  );

  it('leaves no way back to the tabs after signOut with a stacked copy', async () => {
    await signInThroughUi();
    await go(() => router.push('/login'));

    await go(() => session.signOut());

    expect(screen).toHavePathname('/login');
    expect(await backTrail()).toEqual(['/login']);
    noTabs();
  });
});
