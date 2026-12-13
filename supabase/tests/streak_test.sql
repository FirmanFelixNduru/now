-- F5-2 acceptance criteria 7.1 items 1-7 (my_streak). Item 8 is the other test files.
-- A day is active with at least one post or story, expired stories included; replies and likes do not count.
-- Contract: docs/contracts/F5-2.md. The local database holds seed and owner data, so the fixtures use random
-- ids and usernames. now() is fixed inside the transaction, so every date is relative to it. Rolled back.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(40);

select set_config('f52.' || k, gen_random_uuid()::text, true) from unnest(array['a', 'b']) k;
select set_config('f52.run', 'q' || substr(md5(gen_random_uuid()::text), 1, 8), true);

create function pg_temp.u(k text) returns uuid language sql as $$ select current_setting('f52.' || k)::uuid $$;
create function pg_temp.ua() returns uuid language sql as $$ select pg_temp.u('a') $$;
create function pg_temp.ub() returns uuid language sql as $$ select pg_temp.u('b') $$;

create function pg_temp.mk(k text) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  values (pg_temp.u(k), pg_temp.u(k)::text || '@pgtap.invalid',
    jsonb_build_object('username', current_setting('f52.run') || '.' || k, 'display_name', 'Name ' || k))
$$;

-- Acts as a signed-in user until "reset role".
create function pg_temp.act(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true),
    set_config('request.jwt.claims',
      json_build_object('sub', uid, 'role', 'authenticated')::text, true),
    set_config('role', 'authenticated', true)
$$;

-- Replaces the posts of one account, as postgres.
create function pg_temp.posts_at(k text, at timestamptz[]) returns void language sql as $$
  delete from public.posts where author_id = pg_temp.u(k);
  insert into public.posts (author_id, text, created_at)
  select pg_temp.u(k), 'post', t from unnest(at) t;
$$;

-- One post per entry, that many days before now (Asia/Jakarta has no daylight saving).
create function pg_temp.days_ago(k text, ago int[]) returns void language sql as $$
  select pg_temp.posts_at(k, array(select now() - make_interval(days => d) from unnest(ago) d))
$$;

-- Replaces the stories of one account, as postgres. A story lives 24 hours, so an older one is expired.
create function pg_temp.stories_at(k text, at timestamptz[]) returns void language sql as $$
  delete from public.stories where author_id = pg_temp.u(k);
  insert into public.stories (author_id, text, created_at, expires_at)
  select pg_temp.u(k), 'story', t, t + interval '24 hours' from unnest(at) t;
$$;

create function pg_temp.stories_ago(k text, ago int[]) returns void language sql as $$
  select pg_temp.stories_at(k, array(select now() - make_interval(days => d) from unnest(ago) d))
$$;

-- The whole answer for one caller, as text "rows:days:active_today".
create function pg_temp.streak(uid uuid) returns text language plpgsql as $$
declare
  answer text;
begin
  perform pg_temp.act(uid);
  select count(*) || ':' || min(days) || ':' || bool_and(active_today)::text into answer from public.my_streak();
  reset role;
  return answer;
end
$$;

-- 00:00 today in Asia/Jakarta.
create function pg_temp.midnight() returns timestamptz language sql as $$
  select date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta'
$$;

select pg_temp.mk(k) from unnest(array['a', 'b']) k;

---------------------------------------------------------------------------
-- 1. Function properties
---------------------------------------------------------------------------
select ok(p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'],
  '1: my_streak is definer, stable, with empty search_path')
from pg_proc p where p.oid = 'public.my_streak()'::regprocedure;
select is(pg_get_function_identity_arguments('public.my_streak()'::regprocedure), '',
  '1: no argument, so no other account can be asked for');
select is((select count(*) from pg_proc where proname = 'my_streak'), 2::bigint,
  '1: only legacy and UID-guarded streak signatures');
select is(pg_get_function_result('public.my_streak()'::regprocedure), 'TABLE(days integer, active_today boolean)',
  '1: result columns');
select is(has_function_privilege(r, 'public.my_streak()', 'execute'), r = 'authenticated', '1: execute for ' || r)
from unnest(array['public', 'anon', 'authenticated']) r order by r;
set local role anon;
select throws_ok($$ select * from public.my_streak() $$, '42501', null, '1: anon cannot call my_streak');
reset role;

---------------------------------------------------------------------------
-- 2. No post, one post, several posts today
---------------------------------------------------------------------------
select is(pg_temp.streak(pg_temp.ua()), '1:0:false', '2: no post gives one row (0, false)');
select pg_temp.days_ago('a', array[0]);
select is(pg_temp.streak(pg_temp.ua()), '1:1:true', '2: one post today');
select pg_temp.days_ago('a', array[0, 0, 0]);
select is(pg_temp.streak(pg_temp.ua()), '1:1:true', '2: three posts today are one day');

---------------------------------------------------------------------------
-- 3 and 4. Runs and gaps
---------------------------------------------------------------------------
select pg_temp.days_ago('a', array[0, 1, 2]);
select is(pg_temp.streak(pg_temp.ua()), '1:3:true', '3: today and two days before');
select pg_temp.days_ago('a', array[1, 2]);
select is(pg_temp.streak(pg_temp.ua()), '1:2:false', '3: run ending yesterday');
select pg_temp.days_ago('a', array[1]);
select is(pg_temp.streak(pg_temp.ua()), '1:1:false', '3: yesterday only');
select pg_temp.days_ago('a', array[0, 1, 3, 4]);
select is(pg_temp.streak(pg_temp.ua()), '1:2:true', '4: a gap ends the run');
select pg_temp.days_ago('a', array[2]);
select is(pg_temp.streak(pg_temp.ua()), '1:0:false', '4: last post two days ago');
select pg_temp.days_ago('a', array[2, 3, 4]);
select is(pg_temp.streak(pg_temp.ua()), '1:0:false', '4: a long run that ended two days ago');
select pg_temp.days_ago('a', array[0, 2, 3]);
select is(pg_temp.streak(pg_temp.ua()), '1:1:true', '4: yesterday missing');

---------------------------------------------------------------------------
-- 5. The day changes at 00:00 WIB, whatever the session time zone is
---------------------------------------------------------------------------
select pg_temp.posts_at('a', array[pg_temp.midnight(), pg_temp.midnight() - interval '1 second']);
select is(pg_temp.streak(pg_temp.ua()), '1:2:true', '5: 00:00 WIB is today, one second earlier is yesterday');
set local timezone = 'America/New_York';
select is(pg_temp.streak(pg_temp.ua()), '1:2:true', '5: same answer in another session time zone');
set local timezone = 'UTC';
select pg_temp.posts_at('a', array[pg_temp.midnight() - interval '1 second']);
select is(pg_temp.streak(pg_temp.ua()), '1:1:false', '5: one second before 00:00 WIB counts as yesterday only');

---------------------------------------------------------------------------
-- 6. Other accounts, blocks, no subject
---------------------------------------------------------------------------
select pg_temp.days_ago('a', array[0, 1]);
select pg_temp.days_ago('b', array[1, 2, 3]);
select is(pg_temp.streak(pg_temp.ua()), '1:2:true', '6: B''s posts do not change A');
select is(pg_temp.streak(pg_temp.ub()), '1:3:false', '6: A''s posts do not change B');
insert into public.blocks (blocker_id, blocked_id) values (pg_temp.ua(), pg_temp.ub());
select is(pg_temp.streak(pg_temp.ua()) || ' ' || pg_temp.streak(pg_temp.ub()), '1:2:true 1:3:false',
  '6: A blocks B, both unchanged');
insert into public.blocks (blocker_id, blocked_id) values (pg_temp.ub(), pg_temp.ua());
select is(pg_temp.streak(pg_temp.ua()) || ' ' || pg_temp.streak(pg_temp.ub()), '1:2:true 1:3:false',
  '6: blocks in both directions, both unchanged');
select is(pg_temp.streak(null), '1:0:false', '6: no sub claim gives (0, false)');

---------------------------------------------------------------------------
-- Stories count, also when expired. Replies and likes do not.
---------------------------------------------------------------------------
select pg_temp.days_ago('a', array[]::int[]);
select pg_temp.days_ago('b', array[]::int[]);
delete from public.blocks where blocker_id in (pg_temp.ua(), pg_temp.ub());

select pg_temp.stories_ago('a', array[0]);
select is(pg_temp.streak(pg_temp.ua()), '1:1:true', 'story: a story alone makes today active');

select pg_temp.stories_ago('a', array[2, 3]);
select pg_temp.act(pg_temp.ua());
select is((select count(*) from public.stories where author_id = pg_temp.ua()), 0::bigint,
  'story: RLS hides the expired stories from their author');
reset role;
select pg_temp.days_ago('a', array[1]);
select is(pg_temp.streak(pg_temp.ua()), '1:3:false', 'story: expired stories still count and extend a post run');

select pg_temp.days_ago('a', array[0]);
select pg_temp.stories_ago('a', array[0, 1]);
select is(pg_temp.streak(pg_temp.ua()), '1:2:true', 'story: a post and a story on one day are one day');

select pg_temp.days_ago('a', array[]::int[]);
select pg_temp.stories_at('a', array[pg_temp.midnight(), pg_temp.midnight() - interval '1 second']);
select is(pg_temp.streak(pg_temp.ua()), '1:2:true', 'story: the day changes at 00:00 WIB');

select pg_temp.stories_ago('a', array[]::int[]);
select pg_temp.stories_ago('b', array[0, 1, 2]);
select is(pg_temp.streak(pg_temp.ua()), '1:0:false', 'story: stories of another account do not count');
select is(pg_temp.streak(pg_temp.ub()), '1:3:true', 'story: they count for their author');
select is(pg_temp.streak(null), '1:0:false', 'story: no sub claim still gives (0, false)');

-- A replies to and likes a post of B, today and yesterday.
select pg_temp.stories_ago('b', array[]::int[]);
select pg_temp.days_ago('b', array[0, 1]);
insert into public.replies (post_id, author_id, text, created_at)
select p.id, pg_temp.ua(), 'reply', p.created_at from public.posts p where p.author_id = pg_temp.ub();
insert into public.likes (post_id, user_id, created_at)
select p.id, pg_temp.ua(), p.created_at from public.posts p where p.author_id = pg_temp.ub();
select is(pg_temp.streak(pg_temp.ua()), '1:0:false', 'replies and likes do not count');

---------------------------------------------------------------------------
-- 7. A client cannot choose the date of a post
---------------------------------------------------------------------------
select pg_temp.days_ago('a', array[]::int[]);
select pg_temp.act(pg_temp.ua());
select throws_ok($$ insert into public.posts (text, created_at) values ('backdated', now() - interval '1 day') $$,
  '42501', null, '7: insert with created_at is refused');
select throws_ok($$ insert into public.stories (text, created_at) values ('backdated', now() - interval '1 day') $$,
  '42501', null, '7: a story with created_at is refused');
select throws_ok($$ insert into public.stories (text, expires_at) values ('long', now() + interval '1 year') $$,
  '42501', null, '7: a story with expires_at is refused');
select lives_ok($$ insert into public.posts (text) values ('honest') $$, '7: insert without created_at works');
reset role;
select is(pg_temp.streak(pg_temp.ua()), '1:1:true', '7: the new post is dated today by the server');

select * from finish();
rollback;
