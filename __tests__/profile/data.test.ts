// F5-1 criterion 10: the real profile data layer against the recording Supabase.
import * as data from '../../src/features/profile/data';
import * as rec from '../helpers/recordingSupabase';

jest.mock('../../src/lib/supabase', () => require('../helpers/recordingSupabase'));

const ME = '00000000-0000-4000-8000-000000000009';
const OTHER = '00000000-0000-4000-8000-000000000001';
const COLUMNS = 'id, username, display_name, bio, labels, sports, followed_by_me, blocked_by_me';
const CARD = {
  id: ME,
  username: 'rina.run',
  display_name: 'Rina Saputri',
  bio: 'Lari pagi.',
  labels: ['admin', 'coach'],
  sports: ['yoga', 'chess', 'running'],
  followed_by_me: false,
  blocked_by_me: false,
};
const DRAFT: data.ProfileDraft = {
  displayName: '  Rina Saputri  ',
  bio: '  Lari pagi.  ',
  sports: ['running', 'yoga'],
  achievements: ['  Finisher  ', '', '   ', 'Juara'],
};
const recorded = () => rec.calls.map((call) => [call.table, ...call.ops]);
const STREAK = { days: 6, active_today: false };
const titlesQuery = (id: string) => [
  'achievements',
  ['select', 'title'],
  ['eq', 'user_id', id],
  ['order', 'position'],
];
const countQuery = (column: string) => [
  'follows',
  ['select', '*', { count: 'exact', head: true }],
  ['eq', column, ME],
];
const row = (n: number) => ({
  id: `post-${n}`,
  author_id: OTHER,
  author_username: 'raka.run',
  author_labels: ['coach'],
  text: `Utas ${n}`,
  created_at: `2026-12-01T00:${String(59 - n).padStart(2, '0')}:00.000Z`,
  like_count: 0,
  reply_count: 0,
});

let logs: jest.SpyInstance[];
beforeEach(() => {
  rec.reset();
  rec.fake.reset();
  rec.fake.emit('SIGNED_IN', { user: { id: ME } });
  logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => jest.spyOn(console, m));
});
afterEach(() => {
  logs.forEach((log) => expect(log).not.toHaveBeenCalled());
  jest.restoreAllMocks();
});

it('exports the limits of 3.1', () => {
  expect([data.ACHIEVEMENT_MAX, data.ACHIEVEMENTS_MAX, data.PROFILE_POSTS_PAGE]).toEqual([
    80, 10, 20,
  ]);
});

describe('fetchOwnProfile', () => {
  const answerOthers = () => {
    rec.answer('profile_card', { data: CARD });
    rec.answer('achievements', { data: [] });
  };

  it('reads the card, the achievements, both counts and the streak of the own account', async () => {
    rec.answer('rpc:my_streak', { data: STREAK });
    rec.answer('profile_card', { data: CARD });
    rec.answer('achievements', { data: [{ title: 'Finisher' }, { title: 7 }, { title: null }] });
    rec.answer('follows', { count: 12 }, { count: 30 });

    expect(await data.fetchOwnProfile()).toEqual({
      error: null,
      profile: {
        id: ME,
        username: 'rina.run',
        displayName: 'Rina Saputri',
        bio: 'Lari pagi.',
        labels: ['coach'],
        sports: ['running', 'yoga'],
        blockedByMe: false,
        achievements: ['Finisher'],
        followers: 12,
        following: 30,
        streak: { days: 6, activeToday: false },
      },
    });
    // rpc() is recorded when called, the table queries when awaited.
    expect(recorded()).toEqual([
      ['rpc:my_streak', ['rpc', { expected_user_id: ME }], ['single']],
      ['profile_card', ['select', COLUMNS], ['eq', 'id', ME], ['maybeSingle']],
      titlesQuery(ME),
      countQuery('followee_id'),
      countQuery('follower_id'),
    ]);
  });

  it.each(['other account', 'same account after relogin'])('discards a late private streak for %s', async mode => {
    answerOthers();
    let release!: () => void;
    rec.answer('rpc:my_streak', { data: STREAK, gate: new Promise<void>(resolve => { release = resolve; }) });
    const work = data.fetchOwnProfile();
    rec.fake.emit('SIGNED_OUT', null);
    rec.fake.emit('SIGNED_IN', { user: { id: mode === 'other account' ? OTHER : ME } });
    release();
    expect(await work).toEqual({ profile: null, error: 'network' });
  });

  it.each(['profile_card', 'achievements', 'follows'])('is "network" when %s fails', async (table) => {
    rec.answer('rpc:my_streak', { data: STREAK });
    rec.answer(table, { error: { code: 'XX000' }, status: 500 });
    if (table !== 'profile_card') rec.answer('profile_card', { data: CARD });
    if (table !== 'achievements') rec.answer('achievements', { data: [] });

    expect(await data.fetchOwnProfile()).toEqual({ profile: null, error: 'network' });
  });

  it('is "network" without a profile row', async () => {
    rec.answer('rpc:my_streak', { data: STREAK });
    rec.answer('achievements', { data: [] });

    expect(await data.fetchOwnProfile()).toEqual({ profile: null, error: 'network' });
  });

  it.each([
    { days: 0, active_today: false },
    { days: 1, active_today: true },
  ])('maps the streak %p', async (streak) => {
    answerOthers();
    rec.answer('rpc:my_streak', { data: streak });

    const { profile } = await data.fetchOwnProfile();

    expect(profile?.streak).toEqual({ days: streak.days, activeToday: streak.active_today });
  });

  it.each([
    ['negative days', { data: { days: -1, active_today: false } }],
    ['fractional days', { data: { days: 1.5, active_today: false } }],
    ['text days', { data: { days: '6', active_today: false } }],
    ['no days', { data: { active_today: false } }],
    ['a text active_today', { data: { days: 6, active_today: 'false' } }],
    ['a null active_today', { data: { days: 6, active_today: null } }],
    ['a null row', { data: null }],
    ['an RPC error', { error: { code: '42501' }, status: 403 }],
    ['an RPC error beside a valid row', { data: STREAK, error: { code: 'XX000' }, status: 500 }],
  ])('is "network" with %s from my_streak', async (_name, response) => {
    answerOthers();
    rec.answer('rpc:my_streak', response);

    expect(await data.fetchOwnProfile()).toEqual({ profile: null, error: 'network' });
  });
});

describe('fetchAchievements', () => {
  it('reads one account in order and drops non-string titles', async () => {
    rec.answer('achievements', { data: [{ title: 'A' }, { title: 1 }, { title: 'B' }] });

    expect(await data.fetchAchievements(OTHER)).toEqual({ achievements: ['A', 'B'], error: null });
    expect(recorded()).toEqual([titlesQuery(OTHER)]);
  });

  it('is "network" on an error', async () => {
    rec.answer('achievements', { error: { code: 'XX000' }, status: 500 });

    expect(await data.fetchAchievements(OTHER)).toEqual({ achievements: [], error: 'network' });
  });
});

describe('fetchProfilePosts', () => {
  const rows = (count: number) => Array.from({ length: count }, (_, n) => row(n));

  it('asks for the first page without a cursor and has a next page at exactly 20 rows', async () => {
    rec.answer('rpc:profile_posts', { data: rows(20) });

    const page = await data.fetchProfilePosts(OTHER, null);

    expect(page.error).toBeNull();
    expect(page.posts).toHaveLength(20);
    expect(page.posts[0]).toMatchObject({ id: 'post-0', authorUsername: 'raka.run', media: null });
    expect(page.next).toEqual({ createdAt: row(19).created_at, id: 'post-19' });
    expect(recorded()).toEqual([
      [
        'rpc:profile_posts',
        ['rpc', { p_author: OTHER, p_before_created_at: null, p_before_id: null }],
      ],
    ]);
  });

  it('sends the cursor and ends with fewer than 20 rows', async () => {
    rec.answer('rpc:profile_posts', { data: rows(19) });
    const before = { createdAt: '2026-12-01T00:00:00.000Z', id: 'post-19' };

    const page = await data.fetchProfilePosts(OTHER, before);

    expect(page.next).toBeNull();
    expect(recorded()).toEqual([
      [
        'rpc:profile_posts',
        ['rpc', { p_author: OTHER, p_before_created_at: before.createdAt, p_before_id: 'post-19' }],
      ],
    ]);
  });

  it('is "network" on an error', async () => {
    rec.answer('rpc:profile_posts', { error: { code: 'XX000' }, status: 500 });

    expect(await data.fetchProfilePosts(OTHER, null)).toEqual({
      posts: [],
      next: null,
      error: 'network',
    });
  });
});

describe('saveProfile', () => {
  it('sends trimmed values and leaves out blank achievements', async () => {
    expect(await data.saveProfile(DRAFT)).toEqual({ error: null });

    expect(recorded()).toEqual([
      [
        'rpc:update_profile',
        [
          'rpc',
          {
            p_display_name: 'Rina Saputri',
            p_bio: 'Lari pagi.',
            p_sports: ['running', 'yoga'],
            p_achievements: ['Finisher', 'Juara'],
          },
        ],
      ],
    ]);
  });

  it.each([null, '   '])('sends a null bio for %p', async (bio) => {
    await data.saveProfile({ ...DRAFT, bio });

    expect(rec.calls[0]?.ops[0]?.[1]).toMatchObject({ p_bio: null });
  });

  it.each([
    ['23514', 'invalid'],
    ['23502', 'invalid'],
    ['22P02', 'invalid'],
    ['42501', 'network'],
    ['', 'network'],
  ])('maps the code "%s" to %s', async (code, error) => {
    rec.answer('rpc:update_profile', { error: { code }, status: 400 });

    expect(await data.saveProfile(DRAFT)).toEqual({ error });
  });
});

it('makes no request without a session', async () => {
  rec.fake.reset();

  expect(await data.fetchOwnProfile()).toEqual({ profile: null, error: 'network' });
  expect(await data.fetchAchievements(OTHER)).toEqual({ achievements: [], error: 'network' });
  expect((await data.fetchProfilePosts(OTHER, null)).error).toBe('network');
  expect(await data.saveProfile(DRAFT)).toEqual({ error: 'network' });
  expect(rec.calls).toEqual([]);
});

it('makes no request for an id that is not a UUID', async () => {
  expect(await data.fetchAchievements('user-raka.run')).toEqual({ achievements: [], error: null });
  expect(await data.fetchProfilePosts('user-raka.run', null)).toEqual({
    posts: [],
    next: null,
    error: null,
  });
  expect(rec.calls).toEqual([]);
});
