// Criterion 16, as far as Jest can show it. Jest does no layout, so clipping at the largest
// system font size still has to be checked on a phone.
import { act, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';

import Beranda from '../../app/(app)/(tabs)/index';
import Community from '../../app/(app)/(tabs)/community';
import NewPost from '../../app/(app)/new-post';
import Post from '../../app/(app)/post/[id]';
import Story from '../../app/(app)/story/[username]';
import Notifications from '../../app/(app)/notifications';
import Profile from '../../app/(app)/(tabs)/profile';
import Login from '../../app/login';
import Onboarding from '../../app/onboarding';
import Register from '../../app/register';
import { AccountLabels } from '../../src/components/ui/AccountLabels';
import { Avatar } from '../../src/components/ui/Avatar';
import { Button } from '../../src/components/ui/Button';
import { Card } from '../../src/components/ui/Card';
import { Chip } from '../../src/components/ui/Chip';
import { TextField } from '../../src/components/ui/TextField';
import { StoryStrip } from '../../src/features/community/StoryStrip';
import { PlaceholderScreen } from '../../src/features/navigation/PlaceholderScreen';
import { SportTile } from '../../src/features/onboarding/SportTile';
import {
  InterestsStep,
  ProfileStep,
  SportsStep,
  type OnboardingDraft,
} from '../../src/features/onboarding/steps';
import { cardGradients } from '../../src/theme';
import { fake } from '../helpers/fakeSupabase';

jest.mock('../../src/features/community/data', () => jest.requireActual('../helpers/fakeCommunity'));
jest.mock('@expo/vector-icons/Ionicons', () => {
  const { createElement } = require('react');
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: (props: { name: string }) =>
      createElement(View, { ...props, testID: `icon-${props.name}` }),
  };
});

let mockParams: Record<string, string> = { id: 'p1' };

// The screens render without a navigator here, so the router hooks they use are stubbed.
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useIsFocused: () => true,
  useFocusEffect: (effect: () => void) => require('react').useEffect(effect, [effect]),
  useLocalSearchParams: () => mockParams,
  usePreventRemove: () => () => {},
}));

// The project has no Node type definitions, so declare only what this scan needs.
declare const __dirname: string;
const { readdirSync, readFileSync, statSync } = jest.requireActual<{
  readdirSync: (path: string) => string[];
  readFileSync: (path: string, encoding: 'utf8') => string;
  statSync: (path: string) => { isDirectory: () => boolean };
}>('fs');
const { join } = jest.requireActual<{ join: (...parts: string[]) => string }>('path');

const root = join(__dirname, '..', '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sources(path) : [path];
  });
}

const hidden = { includeHiddenElements: true };
type Node = (typeof screen.container);

const hasText = (node: Node) =>
  node.queryAll((child) => child.type === 'Text' || child.type === 'TextInput').length > 0;

it('never turns font scaling off in app or src', () => {
  const files = [...sources(join(root, 'app')), ...sources(join(root, 'src'))];
  expect(files.length).toBeGreaterThan(0);
  const offenders = files.filter((file) =>
    /allowFontScaling\s*[=:]\s*\{?\s*false/.test(readFileSync(file, 'utf8')),
  );

  expect(offenders).toEqual([]);
});

const noop = () => {};
const TONES = ['surface', ...(Object.keys(cardGradients) as (keyof typeof cardGradients)[])] as const;

const draft: OnboardingDraft = {
  bio: 'Suka lari pagi',
  ageRange: '18_24',
  sports: ['running', 'calisthenics'],
  goals: ['get_fitter'],
  topics: ['recovery'],
};

// Every base component in every state (except the avatar circle below), plus the F0-3, F1-1 and
// F1-2 screens. Beranda (F2-1) needs a session and has its own test below.
const everything = (
  <>
    <Button label="Masuk" onPress={noop} />
    <Button label="Daftar" variant="secondary" onPress={noop} />
    <Button label="Nonaktif" disabled onPress={noop} />
    <Button label="Memuat" loading onPress={noop} />
    <Button label="Ikuti balik" size="sm" onPress={noop} />
    <Button label="Mengikuti" size="sm" variant="outline" onPress={noop} />
    <TextField label="Nama" placeholder="Nama kamu" />
    <TextField label="Email" error="Email belum diisi" />
    <TextField label="Bio" multiline />
    <Chip label="Lari" selected onPress={noop} />
    <Chip label="Gym" selected={false} onPress={noop} />
    <Avatar name="Raka" />
    <Avatar name="Raka" uri="https://invalid.invalid/foto.jpg" />
    <AccountLabels labels={['coach', 'partner']} />
    {TONES.map((tone) => (
      <Card key={tone} tone={tone}>
        <Text>{tone}</Text>
      </Card>
    ))}
    <Card onPress={noop} accessibilityLabel="Buka profil">
      <Text>Buka profil</Text>
    </Card>
    <PlaceholderScreen title="Judul" description="Deskripsi" />
    <NewPost />
    <Profile />
    <Login />
    <Register />
    <Onboarding />
    <ProfileStep value={draft} onChange={noop} />
    <SportsStep value={draft} onChange={noop} />
    <InterestsStep value={draft} onChange={noop} />
    <SportTile label="Calisthenics" selected onPress={noop} />
    <SportTile label="Badminton" selected={false} onPress={noop} />
  </>
);

function expectNoFixedTextHeight(minNodes = 20) {
  const nodes = screen.container.queryAll(
    (node) => node.type === 'Text' || node.type === 'TextInput' || hasText(node),
  );
  expect(nodes.length).toBeGreaterThan(minNodes);

  const offenders = nodes
    // Avatar circles are fixed squares; they are covered by the next test.
    .filter((node) => node.props.importantForAccessibility !== 'no-hide-descendants')
    .map((node) => ({ type: node.type, style: StyleSheet.flatten(node.props.style) ?? {} }))
    .filter(({ style }) => style.height !== undefined || style.maxHeight !== undefined);

  expect(offenders).toEqual([]);
  expect(
    screen.container.queryAll((node) => node.props.allowFontScaling === false),
  ).toHaveLength(0);
}

it('gives no text, or container of text, a fixed or maximum height', async () => {
  await render(everything);

  expectNoFixedTextHeight();
}, 30000); // the first render can be slow on a cold cache

// F2-1 criterion 6.
it('gives no text on a loaded Beranda a fixed or maximum height', async () => {
  fake.emit('SIGNED_IN', { user: { id: 'user-a' } });
  await render(<Beranda />);
  await act(async () => {});
  expect(screen.getByText('Dina.')).toBeTruthy();
  expect(screen.getByText('Maya')).toBeTruthy();

  expectNoFixedTextHeight();
}, 30000);

// F2-2 criterion 8.
it('gives no text on a loaded Notifikasi a fixed or maximum height', async () => {
  fake.emit('SIGNED_IN', { user: { id: 'user-a' } });
  await render(<Notifications />);
  await act(async () => {});
  expect(screen.getByText('raka.run')).toBeTruthy();
  expect(screen.getByText('andi.cycling')).toBeTruthy();

  expectNoFixedTextHeight();
}, 30000);

// F3-1 criterion 9.
it.each([
  ['feed', Community, 'Sesi yoga sore, fokus mobilitas pinggul.'],
  ['thread', Post, 'Interval berapa menit?'],
  ['new post', NewPost, 'Utas baru'],
])('gives no text on the %s screen a fixed or maximum height', async (_name, Screen, text) => {
  fake.emit('SIGNED_IN', { user: { id: 'user-a' } });
  await render(<Screen />);
  await act(async () => {});
  expect(screen.getByText(text)).toBeTruthy();

  expectNoFixedTextHeight();
}, 30000);

// F3-2 criterion 8.
it.each([
  ['story strip', StoryStrip, {}, 'Ceritamu'],
  ['story viewer', Story, { username: 'raka.run' }, 'raka.run'],
  ['text story', Story, { username: 'maya.swim' }, 'Renang 1 km pagi ini.'],
  ['new story', NewPost, { type: 'story' }, 'Story baru'],
] as const)('gives no text on the %s a fixed or maximum height', async (_n, Screen, params, text) => {
  mockParams = params;
  fake.emit('SIGNED_IN', { user: { id: 'user-story' } });
  await render(<Screen />);
  await act(async () => {});
  expect(screen.getByText(text)).toBeTruthy();

  expectNoFixedTextHeight(5);
}, 30000);

it.each([32, 40, 44, 48, 64, 80] as const)(
  'keeps the avatar initial inside the %s circle at the capped font scale',
  async (size) => {
    await render(<Avatar name="raka" size={size} />);

    const initial = screen.getByText('R', hidden);
    const { fontSize } = StyleSheet.flatten(initial.props.style);
    expect(initial.props.maxFontSizeMultiplier).toBeDefined();
    // 1.2 approximates the system font's natural line height.
    expect(fontSize * initial.props.maxFontSizeMultiplier * 1.2).toBeLessThanOrEqual(size);
  },
);
