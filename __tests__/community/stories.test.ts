// F3-2 acceptance criterion 2 and the data part of section 4.6.
import {
  createStory,
  fetchFeed,
  fetchStories,
  fetchStoryGroups,
  markStorySeen,
  sendStoryReply,
} from '../../src/features/community/data';
import { fake, supabase } from '../helpers/fakeSupabase';

const NOW = new Date(2026, 11, 11, 9, 0);
const HOUR = 3_600_000;
const SEED = ['raka.run:s1,s2', 'bima.lift:s4', 'maya.swim:s5', 'sari.yoga:s3'];
const photo = { kind: 'photo', uri: 'file:///a.jpg', width: 4, height: 3 } as const;
const signIn = (id: string) => fake.emit('SIGNED_IN', { user: { id } });
const groups = async () => (await fetchStoryGroups()).groups;
const shape = async () =>
  (await groups()).map((g) => `${g.authorUsername}:${g.stories.map((s) => s.id).join()}`);

let from: jest.SpyInstance;
let logs: jest.SpyInstance[];

beforeEach(async () => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  from = jest.spyOn(supabase, 'from');
  logs = (['log', 'info', 'warn', 'error', 'debug', 'trace'] as const).map((method) =>
    jest.spyOn(console, method),
  );
  fake.reset();
  signIn('user-reset');
  await fetchStoryGroups();
  signIn('user-a');
});

afterEach(() => {
  expect(from).not.toHaveBeenCalled();
  logs.forEach((log) => expect(log).not.toHaveBeenCalled());
  jest.restoreAllMocks();
  jest.useRealTimers();
});

it('returns the active dummy groups in order, as copies', async () => {
  expect(await shape()).toEqual(SEED);
  const [first] = await groups();
  expect(first).toMatchObject({ authorLabels: ['coach', 'partner'], hasUnseen: true });

  first.authorLabels.length = 0;
  first.stories[0].seenByMe = true;
  first.stories[0].media = null;
  const [again] = await groups();
  expect(again.authorLabels).toEqual(['coach', 'partner']);
  expect(again.stories[0]).toMatchObject({ seenByMe: false, media: { kind: 'photo' } });
});

it.each([
  [4 * HOUR - 1, SEED],
  [4 * HOUR + 1, ['raka.run:s1,s2', 'bima.lift:s4', 'sari.yoga:s3']],
  [21 * HOUR + 1, ['raka.run:s2']],
  [24 * HOUR, []],
])('drops stories that are 24 h old (%s ms later)', async (later, expected) => {
  await groups();
  jest.setSystemTime(NOW.getTime() + later);

  expect(await shape()).toEqual(expected);
});

it('marks a story seen once and for all', async () => {
  for (let i = 0; i < 2; i++) {
    expect(await markStorySeen('s4')).toEqual({ error: null });
    expect((await shape()).map((s) => s.split(':')[0])).toEqual([
      'raka.run',
      'maya.swim',
      'sari.yoga',
      'bima.lift',
    ]);
    expect((await fetchStories('bima.lift')).group?.hasUnseen).toBe(false);
  }
  for (const id of ['s6', 'x']) {
    expect(await markStorySeen(id)).toEqual({ error: 'not_found' });
  }
});

it('creates a trimmed, unlabelled, seen story that comes first', async () => {
  const { story, error } = await createStory({ text: '  Pagi  ', media: null });

  expect(error).toBeNull();
  expect(story).toMatchObject({
    text: 'Pagi',
    authorUsername: 'dina.run',
    authorLabels: [],
    seenByMe: true,
    createdAt: NOW.toISOString(),
  });
  expect(await shape()).toEqual([`dina.run:${story?.id}`, ...SEED]);
  expect((await createStory({ text: '', media: photo })).error).toBeNull();
  expect((await groups())[0].stories).toHaveLength(2);
});

it.each(['', '   ', 'a'.repeat(501)])('rejects an invalid story (%#)', async (text) => {
  expect(await createStory({ text, media: null })).toEqual({ story: null, error: 'invalid' });
  expect(await shape()).toEqual(SEED);
});

it('returns one author, or not_found', async () => {
  expect((await fetchStories('raka.run')).group?.stories).toHaveLength(2);
  expect(await fetchStories('x')).toEqual({ group: null, error: 'not_found' });
});

it('never shows one account what another did', async () => {
  await createStory({ text: 'Rahasia A', media: photo });
  await markStorySeen('s4');

  signIn('user-b');

  expect(await shape()).toEqual(SEED);
  expect((await fetchStories('bima.lift')).group?.hasUnseen).toBe(true);
  expect((await fetchStories('dina.run')).error).toBe('not_found');
});

it('answers network to everything without a session', async () => {
  fake.emit('SIGNED_OUT', null);

  expect(await fetchStoryGroups()).toEqual({ groups: [], error: 'network' });
  expect(await fetchStories('raka.run')).toEqual({ group: null, error: 'network' });
  expect(await markStorySeen('s1')).toEqual({ error: 'network' });
  expect(await createStory({ text: 'x', media: null })).toEqual({ story: null, error: 'network' });
  expect(await sendStoryReply('s1', 'x')).toEqual({ error: 'network' });
});

it.each([
  ['s1', 'Mantap!', null],
  ['s1', 'a'.repeat(500), null],
  ['s1', '', 'invalid'],
  ['s1', '   ', 'invalid'],
  ['s1', 'a'.repeat(501), 'invalid'],
  ['s6', 'Halo', 'not_found'],
  ['x', 'Halo', 'not_found'],
])('answers a reply to %s (%#)', async (id, text, error) => {
  const before = [await groups(), await fetchFeed()];

  expect(await sendStoryReply(id, text)).toEqual({ error });
  // A reply is not stored anywhere that can be read back.
  expect([await groups(), await fetchFeed()]).toEqual(before);
});

it('refuses a reply to an own or just expired story', async () => {
  const { story } = await createStory({ text: 'Punyaku', media: null });
  expect(await sendStoryReply(story?.id ?? '', 'Halo')).toEqual({ error: 'invalid' });

  jest.setSystemTime(NOW.getTime() + 21 * HOUR);
  expect(await sendStoryReply('s1', 'Halo')).toEqual({ error: 'not_found' });
});
