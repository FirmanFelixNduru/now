// F0-3 acceptance criteria 5 to 11 (docs/contracts/F0-3.md, section 5).
import { StyleSheet } from 'react-native';
import { act, fireEvent, renderRouter, screen } from 'expo-router/testing-library';

import RootLayout from '../app/_layout';
import Login from '../app/login';
import AppLayout from '../app/(app)/_layout';
import Blocked from '../app/(app)/blocked';
import DeleteAccount from '../app/(app)/delete-account';
import EditProfile from '../app/(app)/edit-profile';
import Settings from '../app/(app)/settings';
import Conversation from '../app/(app)/messages/[username]';
import Inbox from '../app/(app)/messages/index';
import Report from '../app/(app)/report';
import NewPost from '../app/(app)/new-post';
import Notifications from '../app/(app)/notifications';
import Post from '../app/(app)/post/[id]';
import Story from '../app/(app)/story/[username]';
import User from '../app/(app)/user/[username]';
import Onboarding from '../app/onboarding';
import Privacy from '../app/privacy';
import Register from '../app/register';
import TabsLayout from '../app/(app)/(tabs)/_layout';
import Community from '../app/(app)/(tabs)/community';
import Create from '../app/(app)/(tabs)/create';
import Beranda from '../app/(app)/(tabs)/index';
import Profile from '../app/(app)/(tabs)/profile';
import Search from '../app/(app)/(tabs)/search';
import { signIn, signOut } from '../src/features/auth/session';

jest.mock('../src/features/community/data', () => jest.requireActual('./helpers/fakeCommunity'));
jest.mock('../src/features/messages/data', () => jest.requireActual('./helpers/fakeMessages'));
jest.mock('../src/features/search/data', () => jest.requireActual('./helpers/fakeSearch'));
jest.mock('../src/features/profile/data', () => jest.requireActual('./helpers/fakeProfile'));

const routes = {
  _layout: RootLayout,
  login: Login,
  register: Register,
  onboarding: Onboarding,
  privacy: Privacy,
  '(app)/_layout': AppLayout,
  '(app)/blocked': Blocked,
  '(app)/delete-account': DeleteAccount,
  '(app)/edit-profile': EditProfile,
  '(app)/settings': Settings,
  '(app)/messages/index': Inbox,
  '(app)/messages/[username]': Conversation,
  '(app)/report': Report,
  '(app)/new-post': NewPost,
  '(app)/notifications': Notifications,
  '(app)/post/[id]': Post,
  '(app)/story/[username]': Story,
  '(app)/user/[username]': User,
  '(app)/(tabs)/_layout': TabsLayout,
  '(app)/(tabs)/index': Beranda,
  '(app)/(tabs)/community': Community,
  '(app)/(tabs)/create': Create,
  '(app)/(tabs)/search': Search,
  '(app)/(tabs)/profile': Profile,
};

const TABS = [
  { label: 'Beranda', path: '/', description: 'Instruktur · Coach' },
  { label: 'Community', path: '/community', header: 'Ruang', description: 'Utas terbaru' },
  { label: 'Search', path: '/search', description: 'Raka Pratama' },
  { label: 'Profil', path: '/profile', header: '@rina.run', description: 'Lari pagi, yoga sore.' },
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

  it.each(TABS.slice(1))('switches to $label', async ({ label, header, path, description }) => {
    await start();

    await fireEvent.press(tab(label));

    expect(screen).toHavePathname(path);
    expect(screen.getByRole('header', { name: header ?? label })).toBeTruthy();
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
    expect(screen.getByLabelText('Isi utas')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Batal' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Kirim' })).toBeDisabled();
    expectCreateNotSelected();

    await fireEvent.press(screen.getByRole('button', { name: 'Batal' }));

    expect(screen).toHavePathname('/community');
    expect(screen.getByRole('header', { name: 'Ruang' })).toBeTruthy();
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

// F2-2 acceptance criterion 7.
describe('notifications', () => {
  const NEW = 'Notifikasi, 3 belum dibaca';
  const bell = (name: string) => screen.getByRole('button', { name });
  const header = () => screen.getByRole('header', { name: 'Notifikasi' });
  const back = () => fireEvent.press(screen.getByRole('button', { name: 'Kembali' }));

  async function signInAs(email: string) {
    await act(async () => {
      const done = signIn({ email, password: 'rahasia123' });
      await jest.advanceTimersByTimeAsync(800);
      await done;
    });
  }

  // The store keeps read state per account, so each test uses its own.
  async function freshAccount(email: string) {
    await act(async () => signOut());
    await signInAs(email);
  }

  it('opens from the bell without a tab bar, and returns with the badge cleared', async () => {
    await freshAccount('bell@now.test');
    await start();
    expect(screen.getByText('3')).toBeTruthy();

    await fireEvent.press(bell(NEW));

    expect(screen).toHavePathname('/notifications');
    expect(header()).toBeTruthy();
    expect(screen.queryByRole('button', { name: tabName('Community') })).toBeNull();

    await back();

    expect(screen).toHavePathname('/');
    expect(bell('Notifikasi')).toBeTruthy();
    expect(screen.queryByText('3')).toBeNull();
  });

  it('goes to "/" on "Kembali" after a direct link without history', async () => {
    await freshAccount('link@now.test');
    await start('/notifications');
    expect(screen).toHavePathname('/notifications');
    expect(header()).toBeTruthy();

    await back();

    expect(screen).toHavePathname('/');
    expect(bell('Notifikasi')).toBeTruthy();
  });

  it('sends a signed-out visitor to Login without showing anything', async () => {
    await act(async () => signOut());

    await start('/notifications');

    expect(screen).toHavePathname('/login');
    expect(screen.queryByRole('header', { name: 'Notifikasi' })).toBeNull();
    expect(screen.queryByText('raka.run')).toBeNull();
  });

  it('shows another account its own unread and follow state after signing out', async () => {
    await freshAccount('first@now.test');
    await start();
    await fireEvent.press(bell(NEW));
    await fireEvent.press(screen.getByRole('button', { name: 'Ikuti balik sari.yoga' }));
    expect(screen.getByRole('button', { name: 'Mengikuti sari.yoga' })).toBeTruthy();

    // Signing out while the list is open leaves it for Login.
    await act(async () => signOut());
    expect(screen).toHavePathname('/login');
    expect(screen.queryByText('sari.yoga')).toBeNull();

    await signInAs('second@now.test');

    expect(screen).toHavePathname('/');
    await fireEvent.press(bell(NEW));
    expect(screen.getByRole('header', { name: 'Belum dibaca' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Ikuti balik sari.yoga' })).toBeTruthy();
  });
});

// F3-1 acceptance criterion 8.
describe('community', () => {
  const card = () => screen.getByRole('button', { name: /^Utas dari raka\.run/ });

  it('opens a thread without a tab bar and returns to the feed', async () => {
    await start();
    await fireEvent.press(tab('Community'));

    await fireEvent.press(card());

    expect(screen).toHavePathname('/post/p1');
    expect(screen.getByRole('header', { name: 'Utas' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: tabName('Community') })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Kembali' }));

    expect(screen).toHavePathname('/community');
    expect(card()).toBeTruthy();
  });

  it('shows a post written from "+" in the feed', async () => {
    await start();

    await fireEvent.press(createButton());
    await fireEvent.changeText(screen.getByLabelText('Isi utas'), 'Utas dari tombol tambah');
    await fireEvent.press(screen.getByRole('button', { name: 'Kirim' }));

    expect(screen).toHavePathname('/community');
    expect(screen.getByText('Utas dari tombol tambah')).toBeTruthy();
  });

  it('sends a signed-out visitor of a thread to Login', async () => {
    await act(async () => signOut());

    await start('/post/p1');

    expect(screen).toHavePathname('/login');
    expect(screen.queryByText('raka.run')).toBeNull();
  });
});

// F3-2 acceptance criterion 7.
describe('stories', () => {
  const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
  const tiles = () =>
    screen
      .getAllByRole('button', { name: /^(Tambah story|Story dari )/ })
      .map((node) => node.props.accessibilityLabel);

  // The store keeps stories per account, so each test uses its own.
  beforeEach(async () => {
    await act(async () => signOut());
    await act(async () => {
      const email = `${expect.getState().currentTestName?.replace(/\W/g, '')}@now.test`;
      const done = signIn({ email, password: 'rahasia123' });
      await jest.advanceTimersByTimeAsync(800);
      await done;
    });
  });

  it('opens the viewer from a tile and marks it seen after closing', async () => {
    await start('/community');

    await press(/^Story dari raka\.run, 2 story, belum dilihat/);
    expect(screen).toHavePathname('/story/raka.run');
    expect(screen.queryByRole('button', { name: tabName('Community') })).toBeNull();
    await press('Story berikutnya');
    await press('Tutup story');

    expect(screen).toHavePathname('/community');
    expect(
      screen.getByRole('button', { name: /^Story dari raka\.run, 2 story, sudah dilihat/ }),
    ).toBeTruthy();
  });

  it('puts a new story right after "Ceritamu"', async () => {
    await start('/community');

    await press('Tambah story');
    expect(screen).toHavePathname('/new-post');
    await fireEvent.changeText(screen.getByLabelText('Isi story'), 'Story baruku');
    await press('Kirim');

    expect(screen).toHavePathname('/community');
    expect(tiles().slice(0, 2)).toEqual([
      'Tambah story',
      'Story dari dina.run, 1 story, sudah dilihat',
    ]);
    await press(/^Story dari dina\.run/);
    expect(screen.getByText('Story baruku')).toBeTruthy();
  });

  it('closes to Community after a direct link without history', async () => {
    await start('/story/raka.run');

    await press('Tutup story');

    expect(screen).toHavePathname('/community');
  });

  it.each(['/story/raka.run', '/new-post?type=story'])(
    'sends a signed-out visitor of %s to Login',
    async (url) => {
      await act(async () => signOut());

      await start(url);

      expect(screen).toHavePathname('/login');
      expect(screen.queryByText('raka.run')).toBeNull();
      expect(screen.queryByRole('header', { name: 'Story baru' })).toBeNull();
    },
  );
});

// F4-1 acceptance criteria 11 and 12: the routes around another account's profile.
describe('profiles', () => {
  const card = () => screen.getByRole('button', { name: /^Raka Pratama, @raka\.run/ });
  const back = () => fireEvent.press(screen.getByRole('button', { name: 'Kembali' }));

  it('opens a profile from a pick without a tab bar and returns to Search', async () => {
    await start();
    await fireEvent.press(tab('Search'));

    await fireEvent.press(card());

    expect(screen).toHavePathname('/user/raka.run');
    expect(screen.getByRole('header', { name: '@raka.run' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: tabName('Community') })).toBeNull();

    await back();

    expect(screen).toHavePathname('/search');
    expect(card()).toBeTruthy();
  });

  it('goes to "/search" on "Kembali" after a direct link without history', async () => {
    await start('/user/raka.run');
    expect(screen).toHavePathname('/user/raka.run');

    await back();

    expect(screen).toHavePathname('/search');
  });

  it('replaces the own username with the Profil tab', async () => {
    await start('/user/dina.run');

    expect(screen).toHavePathname('/profile');
    expect(screen.queryByRole('button', { name: 'Ikuti dina.run' })).toBeNull();
  });

  it('sends a signed-out visitor of a profile to Login', async () => {
    await act(async () => signOut());

    await start('/user/raka.run');

    expect(screen).toHavePathname('/login');
    expect(screen.queryByText('Raka Pratama')).toBeNull();
  });
});

// F5-1 acceptance criteria 12 to 14 and 16: the routes around the own profile.
describe('own profile', () => {
  const press = (name: string) => fireEvent.press(screen.getByRole('button', { name }));

  it('opens Pengaturan, the blocked list and back again without a tab bar', async () => {
    await start('/profile');

    await press('Pengaturan');
    expect(screen).toHavePathname('/settings');
    expect(screen.queryByRole('button', { name: tabName('Community') })).toBeNull();
    await press('Akun yang diblokir');
    expect(screen).toHavePathname('/blocked');
    await press('Kembali');
    expect(screen).toHavePathname('/settings');
    await press('Kembali');

    expect(screen).toHavePathname('/profile');
  });

  it('opens Edit profil and returns without asking when nothing changed', async () => {
    await start('/profile');

    await press('Edit profil');
    expect(screen).toHavePathname('/edit-profile');
    await press('Kembali');

    expect(screen).toHavePathname('/profile');
  });

  it.each(['/settings', '/edit-profile'])('goes to "/profile" from a direct link to %s', async (url) => {
    await start(url);

    await press('Kembali');

    expect(screen).toHavePathname('/profile');
  });

  it.each(['/settings', '/edit-profile'])('sends a signed-out visitor of %s to Login', async (url) => {
    await act(async () => signOut());

    await start(url);

    expect(screen).toHavePathname('/login');
    expect(screen.queryByText('Username tidak bisa diubah.')).toBeNull();
  });
});

// F3-5 acceptance criteria 17 to 20: the routes around private messages.
describe('messages', () => {
  const press = (name: string | RegExp) => fireEvent.press(screen.getByRole('button', { name }));
  const row = () => screen.getByRole('button', { name: /^raka\.run, / });

  // The store keeps messages per account, so each test uses its own.
  beforeEach(async () => {
    await act(async () => signOut());
    await act(async () => {
      const email = `${expect.getState().currentTestName?.replace(/\W/g, '')}@now.test`;
      const done = signIn({ email, password: 'rahasia123' });
      await jest.advanceTimersByTimeAsync(800);
      await done;
    });
  });

  it('opens inbox and conversation without a tab bar, and clears the count on return', async () => {
    await start();
    await fireEvent.press(tab('Community'));

    await press('Pesan, 1 belum dibaca');
    expect(screen).toHavePathname('/messages');
    expect(screen.getByRole('header', { name: 'Pesan' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: tabName('Community') })).toBeNull();

    await fireEvent.press(row());
    expect(screen).toHavePathname('/messages/raka.run');
    expect(screen.getByText('Oke, bawa air ya.')).toBeTruthy();

    await press('Kembali');
    expect(screen).toHavePathname('/messages');
    expect(screen.queryByRole('button', { name: /pesan belum dibaca/ })).toBeNull();

    await press('Kembali');
    expect(screen).toHavePathname('/community');
    expect(screen.getByRole('button', { name: 'Pesan' })).toBeTruthy();
  });

  it('opens the conversation from a profile and returns to the profile', async () => {
    await start('/user/raka.run');

    await press('Kirim pesan ke raka.run');
    expect(screen).toHavePathname('/messages/raka.run');

    await press('Kembali');
    expect(screen).toHavePathname('/user/raka.run');
  });

  it('opens a profile from the conversation header', async () => {
    await start('/messages/raka.run');

    await press(/^Profil raka\.run/);

    expect(screen).toHavePathname('/user/raka.run');
  });

  it('goes back to Community and to the inbox after direct links without history', async () => {
    await start('/messages/raka.run');
    await press('Kembali');
    expect(screen).toHavePathname('/messages');
    await press('Kembali');
    expect(screen).toHavePathname('/community');
  });

  it('replaces a conversation with yourself by the inbox', async () => {
    await start('/messages/dina.run');

    expect(screen).toHavePathname('/messages');
  });

  it.each(['/messages', '/messages/raka.run'])('sends a signed-out visitor of %s to Login', async (url) => {
    await act(async () => signOut());

    await start(url);

    expect(screen).toHavePathname('/login');
    expect(screen.queryByText('raka.run')).toBeNull();
    expect(screen.queryByText('Oke, bawa air ya.')).toBeNull();
  });
});

// F1-3 acceptance criterion 8: only these may sit outside the guarded (app) group.
describe('route files', () => {
  const app = `${__dirname}/../app`;

  it('adds nothing next to the public routes and the (app) group', () => {
    expect(readdirSync(app).sort()).toEqual(
      ['(app)', '_layout.tsx', 'login.tsx', 'onboarding.tsx', 'privacy.tsx', 'register.tsx'].sort(),
    );
  });

  it('has every route file in the map the tests render', () => {
    expect(Object.keys(routes).sort()).toEqual(routeFiles(app).sort());
  });

  it('redirects a signed-out visitor of /delete-account to Login while keeping /privacy public', async () => {
    await act(async () => signOut());

    await start('/delete-account');
    expect(screen).toHavePathname('/login');

    await start('/privacy');
    expect(screen).toHavePathname('/privacy');
  });
});
