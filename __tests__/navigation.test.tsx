// F0-3 acceptance criteria 5 to 11 (docs/contracts/F0-3.md, section 5).
import { StyleSheet } from 'react-native';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';

import RootLayout from '../app/_layout';
import Login from '../app/login';
import AppLayout from '../app/(app)/_layout';
import NewPost from '../app/(app)/new-post';
import Onboarding from '../app/onboarding';
import Register from '../app/register';
import TabsLayout from '../app/(app)/(tabs)/_layout';
import Community from '../app/(app)/(tabs)/community';
import Create from '../app/(app)/(tabs)/create';
import Beranda from '../app/(app)/(tabs)/index';
import Profile from '../app/(app)/(tabs)/profile';
import Search from '../app/(app)/(tabs)/search';
import { signIn, signOut } from '../src/features/auth/session';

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

const TABS = [
  { label: 'Beranda', path: '/', description: 'Instruktur · Coach' },
  { label: 'Community', path: '/community', description: 'Utas dan story dari komunitas akan tampil di sini.' },
  { label: 'Search', path: '/search', description: 'Cari nama dan buka profil di sini.' },
  { label: 'Profil', path: '/profile', description: 'Bio, streak, dan utasmu akan tampil di sini.' },
];

const HOME_HEADER = /^Good (Morning|Afternoon|Evening)/;
const hidden = { includeHiddenElements: true };
const tabName = (label: string) => new RegExp(`^${label}\\b`);
const tab = (label: string) => screen.getByRole('button', { name: tabName(label) });
const createButton = () => screen.getByRole('button', { name: 'Buat utas', ...hidden });

function expectOnlySelected(active: string) {
  for (const { label } of TABS) {
    expect(screen.getByRole('button', { name: tabName(label), selected: label === active })).toBeTruthy();
  }
}

function expectCreateNotSelected() {
  const { props } = createButton();
  expect(props.accessibilityState?.selected).not.toBe(true);
  expect(props['aria-selected']).not.toBe(true);
}

const start = (initialUrl = '/') => renderRouter(routes, { initialUrl });

// The project has no Node type definitions, so declare only what the route scan needs.
declare const __dirname: string;
const { readdirSync, statSync } = jest.requireActual<{
  readdirSync: (path: string) => string[];
  statSync: (path: string) => { isDirectory: () => boolean };
}>('fs');

function routeFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = `${dir}/${name}`;
    return statSync(path).isDirectory()
      ? routeFiles(path, `${prefix}${name}/`)
      : [`${prefix}${name.replace(/\.tsx?$/, '')}`];
  });
}

// The tabs are behind the F1-1 route guard, so every test starts signed in.
beforeEach(async () => {
  jest.useFakeTimers();
  const done = signIn({ email: 'dina@now.test', password: 'rahasia123' });
  await jest.advanceTimersByTimeAsync(800);
  await done;
});

afterEach(async () => {
  await act(async () => signOut());
  jest.useRealTimers(); // renderRouter switches to fake timers
});

describe('tab bar', () => {
  it('opens Beranda with the five slots in order', async () => {
    await start();

    expect(screen).toHavePathname('/');
    expect(screen.getByRole('header', { name: HOME_HEADER })).toBeTruthy();
    expect(screen.getByText(TABS[0].description)).toBeTruthy();

    const slots = screen
      .getAllByRole('button')
      .map((node) => String(node.props.accessibilityLabel ?? '').split(',')[0]);
    // The first button belongs to the Beranda content (F2-1), the rest are the tab bar.
    expect(slots).toEqual(['Notifikasi', 'Beranda', 'Community', 'Buat utas', 'Search', 'Profil']);
    for (const { label } of TABS) {
      expect(screen.getAllByText(label).length).toBeGreaterThan(0);
    }
  }, 30_000); // the first render can be slow on a cold cache

  it('marks only Beranda as selected at start', async () => {
    await start();

    expectOnlySelected('Beranda');
    expectCreateNotSelected();
  });

  it.each(TABS.slice(1))('switches to $label', async ({ label, path, description }) => {
    await start();

    await fireEvent.press(tab(label));

    expect(screen).toHavePathname(path);
    expect(screen.getByRole('header', { name: label })).toBeTruthy();
    expect(screen.getByText(description)).toBeTruthy();
    expectOnlySelected(label);
    expectCreateNotSelected();
  });
});

describe('new post slot', () => {
  it('opens "Utas baru" and returns to the same tab on "Batal"', async () => {
    await start();
    await fireEvent.press(tab('Community'));

    await fireEvent.press(createButton());

    expect(screen).toHavePathname('/new-post');
    expect(screen.getByRole('header', { name: 'Utas baru' })).toBeTruthy();
    expect(screen.getByText('Form utas baru akan tersedia di sini.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Batal' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Kirim' })).toBeNull();
    expectCreateNotSelected();

    await fireEvent.press(screen.getByRole('button', { name: 'Batal' }));

    expect(screen).toHavePathname('/community');
    expect(screen.getByRole('header', { name: 'Community' })).toBeTruthy();
    expect(screen.queryByRole('header', { name: 'Utas baru' })).toBeNull();
    expectOnlySelected('Community');
    expectCreateNotSelected();
  });

  it('goes to "/" on "Batal" after a direct link without history', async () => {
    await start('/new-post');
    expect(screen).toHavePathname('/new-post');

    await fireEvent.press(screen.getByRole('button', { name: 'Batal' }));

    expect(screen).toHavePathname('/');
    expect(screen.getByRole('header', { name: HOME_HEADER })).toBeTruthy();
  });

  it('gives "Buat utas" and "Batal" a touch target of at least 44', async () => {
    await start();

    const create = StyleSheet.flatten(createButton().props.style);
    expect(create.width ?? create.minWidth).toBeGreaterThanOrEqual(44);
    expect(create.height ?? create.minHeight).toBeGreaterThanOrEqual(44);

    await fireEvent.press(createButton());

    const cancel = StyleSheet.flatten(screen.getByRole('button', { name: 'Batal' }).props.style);
    expect(cancel.height ?? cancel.minHeight).toBeGreaterThanOrEqual(44);
  });
});

// F1-3 acceptance criterion 8: only these may sit outside the guarded (app) group.
describe('route files', () => {
  const app = `${__dirname}/../app`;

  it('adds nothing next to the public routes and the (app) group', () => {
    expect(readdirSync(app).sort()).toEqual(
      ['(app)', '_layout.tsx', 'login.tsx', 'onboarding.tsx', 'register.tsx'].sort(),
    );
  });

  it('has every route file in the map the tests render', () => {
    expect(Object.keys(routes).sort()).toEqual(routeFiles(app).sort());
  });
});
