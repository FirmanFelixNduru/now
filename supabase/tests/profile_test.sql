-- F5-1 acceptance criteria 7.1 items 1-8 (achievements, update_profile, profile_posts, account reports),
-- plus text hygiene (20261213090000) and the report evidence snapshot (20261213100000).
-- Contract: docs/contracts/F5-1.md. The local database holds seed and owner data, so the fixtures use random
-- ids and usernames, and every count is limited to them. Everything is rolled back.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(263);

select set_config('f51.' || k, gen_random_uuid()::text, true) from unnest(array['a', 'b', 'c', 'd']) k;
select set_config('f51.run', 'q' || substr(md5(gen_random_uuid()::text), 1, 8), true);

create function pg_temp.u(k text) returns uuid language sql as $$ select current_setting('f51.' || k)::uuid $$;
create function pg_temp.ua() returns uuid language sql as $$ select pg_temp.u('a') $$;
create function pg_temp.ub() returns uuid language sql as $$ select pg_temp.u('b') $$;
create function pg_temp.uc() returns uuid language sql as $$ select pg_temp.u('c') $$;
create function pg_temp.ud() returns uuid language sql as $$ select pg_temp.u('d') $$;
create function pg_temp.name(k text) returns text language sql as $$ select current_setting('f51.run') || '.' || k $$;

create function pg_temp.mk(k text) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  values (pg_temp.u(k), pg_temp.u(k)::text || '@pgtap.invalid',
    jsonb_build_object('username', pg_temp.name(k), 'display_name', 'Name ' || k))
$$;

-- Acts as a signed-in user until "reset role".
create function pg_temp.act(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true),
    set_config('request.jwt.claims',
      json_build_object('sub', uid, 'role', 'authenticated')::text, true),
    set_config('role', 'authenticated', true)
$$;

-- Everything update_profile may or may not touch, for one account.
create function pg_temp.state(uid uuid) returns text language sql as $$
  select jsonb_build_object(
    'profile', (select to_jsonb(p) from public.profiles p where p.id = uid),
    'sports', (select jsonb_agg(sport order by sport) from public.user_sports where user_id = uid),
    'achievements', (select jsonb_agg(jsonb_build_array(position, title) order by position)
      from public.achievements where user_id = uid))::text
$$;

create function pg_temp.titles(uid uuid) returns text[] language sql as $$
  select coalesce(array_agg(title order by position), '{}') from public.achievements where user_id = uid
$$;

-- A save that is valid except for what the arguments override. The defaults differ from the stored
-- state, so a partial write would show up in pg_temp.state.
create function pg_temp.save(
  name text default 'Changed name',
  bio text default 'changed bio',
  sports text[] default array['gym'],
  achievements text[] default array['changed']
) returns void language sql as $$
  select public.update_profile(name, bio, sports, achievements)
$$;

create function pg_temp.report(target uuid, kind text default 'profile') returns void language sql as $$
  insert into public.reports (target_kind, target_id, reason) values (kind, target, 'spam')
$$;

select pg_temp.mk(k) from unnest(array['a', 'b', 'c', 'd']) k;
insert into public.user_sports (user_id, sport) values (pg_temp.ub(), 'yoga');
insert into public.achievements (user_id, position, title) values (pg_temp.ub(), 0, 'B first');

---------------------------------------------------------------------------
-- 1. achievements: RLS and privileges
---------------------------------------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'public.achievements'::regclass), '1: RLS enabled');
select is(
  (select coalesce(array_agg(p order by p), '{}') from unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
    where has_table_privilege('authenticated', 'public.achievements', p)),
  array['select'], '1: authenticated has table-level select only');
select ok(not has_any_column_privilege('authenticated', 'public.achievements', 'insert, update, references'),
  '1: authenticated has no column-level write privilege');
select ok(
  not has_table_privilege('anon', 'public.achievements', 'select, insert, update, delete, truncate, references, trigger')
  and not has_any_column_privilege('anon', 'public.achievements', 'select, insert, update, references'),
  '1: anon has no privilege');

select pg_temp.act(pg_temp.ua());
select throws_ok(format('insert into public.achievements (user_id, position, title) values (%L, 0, %L)', pg_temp.ua(), 'x'),
  '42501', null, '1: direct insert of own row denied');
select throws_ok(format('insert into public.achievements (user_id, position, title) values (%L, 1, %L)', pg_temp.ub(), 'x'),
  '42501', null, '1: direct insert for another account denied');
select throws_ok($$ update public.achievements set title = 'x' $$, '42501', null, '1: direct update denied');
select throws_ok($$ delete from public.achievements $$, '42501', null, '1: direct delete denied');
reset role;
set local role anon;
select throws_ok($$ select * from public.achievements $$, '42501', null, '1: anon cannot read');
reset role;

---------------------------------------------------------------------------
-- 2. Function properties
---------------------------------------------------------------------------
select ok(p.prosecdef and p.provolatile = 'v' and p.proconfig = array['search_path=""'],
  '2: update_profile is definer, volatile, with empty search_path')
from pg_proc p where p.oid = 'public.update_profile(text,text,text[],text[])'::regprocedure;
select ok(not p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'],
  '2: profile_posts is invoker, stable, with empty search_path')
from pg_proc p where p.oid = 'public.profile_posts(uuid,timestamptz,uuid)'::regprocedure;
select is(has_function_privilege(r, f, 'execute'), r = 'authenticated', '2: execute for ' || r || ' on ' || f)
from unnest(array['public', 'anon', 'authenticated']) r,
  unnest(array['public.update_profile(text,text,text[],text[])', 'public.profile_posts(uuid,timestamptz,uuid)']) f
order by f, r;

set local role anon;
select throws_ok($$ select public.update_profile('x', null, null, null) $$, '42501', null, '2: anon cannot call update_profile');
select throws_ok(format('select * from public.profile_posts(%L)', pg_temp.ua()), '42501', null,
  '2: anon cannot call profile_posts');
reset role;

---------------------------------------------------------------------------
-- 3. Valid saves
---------------------------------------------------------------------------
select set_config('f51.b_before', pg_temp.state(pg_temp.ub()), true);
select set_config('f51.a_created', (select created_at::text from public.profiles where id = pg_temp.ua()), true);

select pg_temp.act(pg_temp.ua());
select lives_ok($$ select public.update_profile('  Rina Saputri  ', '  Lari pagi  ',
  array['yoga', 'running', 'yoga'], array['  Third  ', 'Alpha', 'Zulu', 'Alpha']) $$, '3: valid save');
reset role;
select is((select display_name from public.profiles where id = pg_temp.ua()), 'Rina Saputri', '3: name is trimmed');
select is((select bio from public.profiles where id = pg_temp.ua()), 'Lari pagi', '3: bio is trimmed');
select is((select array_agg(sport order by sport) from public.user_sports where user_id = pg_temp.ua()),
  array['running', 'yoga'], '3: sports stored without duplicates');
select is((select array_agg(position::int order by position) from public.achievements where user_id = pg_temp.ua()),
  array[0, 1, 2, 3], '3: positions are 0..n-1');
select is(pg_temp.titles(pg_temp.ua()), array['Third', 'Alpha', 'Zulu', 'Alpha'],
  '3: achievements keep the input order and are trimmed');
select is((select username from public.profiles where id = pg_temp.ua()), pg_temp.name('a'), '3: username unchanged');
select is((select created_at::text from public.profiles where id = pg_temp.ua()), current_setting('f51.a_created'),
  '3: created_at unchanged');
select is(pg_temp.state(pg_temp.ub()), current_setting('f51.b_before'), '3: B''s rows are untouched');

select set_config('f51.a_saved', pg_temp.state(pg_temp.ua()), true);
select pg_temp.act(pg_temp.ua());
select lives_ok($$ select public.update_profile('  Rina Saputri  ', '  Lari pagi  ',
  array['yoga', 'running', 'yoga'], array['  Third  ', 'Alpha', 'Zulu', 'Alpha']) $$, '3: the same save again');
reset role;
select is(pg_temp.state(pg_temp.ua()), current_setting('f51.a_saved'), '3: the second save gives the same result');

select pg_temp.act(pg_temp.ua());
select lives_ok($$ select pg_temp.save(sports => array['swimming'], achievements => array['Only']) $$,
  '3: a later save replaces the lists');
reset role;
select is((select array_agg(sport) from public.user_sports where user_id = pg_temp.ua()), array['swimming'],
  '3: sports replaced');
select is(pg_temp.titles(pg_temp.ua()), array['Only'], '3: achievements replaced');

select pg_temp.act(pg_temp.ua());
select lives_ok($$ select public.update_profile('Rina', '', '{}', '{}') $$, '3: empty bio and empty arrays');
reset role;
select is((select bio from public.profiles where id = pg_temp.ua()), null, '3: empty bio becomes null');
select is((select count(*) from public.user_sports where user_id = pg_temp.ua())
  + (select count(*) from public.achievements where user_id = pg_temp.ua()), 0::bigint, '3: empty arrays clear both lists');
select pg_temp.act(pg_temp.ua());
select lives_ok($$ select pg_temp.save() $$, '3: refill');
select lives_ok($$ select public.update_profile('Rina', '     ', null, null) $$, '3: blank bio and null arrays');
reset role;
select is((select bio from public.profiles where id = pg_temp.ua()), null, '3: a bio of spaces becomes null');
select is((select count(*) from public.user_sports where user_id = pg_temp.ua())
  + (select count(*) from public.achievements where user_id = pg_temp.ua()), 0::bigint, '3: null arrays clear both lists');

-- Upper limits are accepted.
select pg_temp.act(pg_temp.ua());
select lives_ok($$ select pg_temp.save(name => repeat('n', 50), bio => repeat('b', 150),
  achievements => array_fill(repeat('t', 80), array[10])) $$, '3: 50, 150, 80 characters and 10 achievements accepted');
reset role;
select is((select array_agg(position::int order by position) from public.achievements where user_id = pg_temp.ua()),
  array[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], '3: ten achievements stored');
select pg_temp.act(pg_temp.ua());
select lives_ok($$ select pg_temp.save(name => 'Badminton Lover') $$, '4: "Badminton Lover" accepted');
select lives_ok($$ select pg_temp.save(bio => 'Dilatih coach X', achievements => array['Admin klub lari']) $$,
  '4: reserved words are allowed in bio and achievements');
select lives_ok($$ select public.update_profile('Rina Saputri', 'Lari pagi', array['running', 'yoga'],
  array['First', 'Second']) $$, '4: baseline for the rejection cases');
reset role;

---------------------------------------------------------------------------
-- 4. Rejected saves change nothing
---------------------------------------------------------------------------
select set_config('f51.a_saved', pg_temp.state(pg_temp.ua()), true);

create temp table rejected (tag text, code text, stmt text);
insert into rejected values
  ('null name', '23502', 'select pg_temp.save(name => null)'),
  ('empty name', '23514', $q$select pg_temp.save(name => '')$q$),
  ('name of spaces', '23514', $q$select pg_temp.save(name => '    ')$q$),
  ('name of tabs', '23514', $q$select pg_temp.save(name => E'\t\t')$q$),
  ('name of 51 characters', '23514', $q$select pg_temp.save(name => repeat('n', 51))$q$),
  ('name "Coach Budi"', '23514', $q$select pg_temp.save(name => 'Coach Budi')$q$),
  ('fullwidth Coach', '23514', $q$select pg_temp.save(name => U&'\FF23\FF4F\FF41\FF43\FF48 Budi')$q$),
  ('Cyrillic o in Coach', '23514', $q$select pg_temp.save(name => U&'C\043Each')$q$),
  ('name "Badminton Admin"', '23514', $q$select pg_temp.save(name => 'Badminton Admin')$q$),
  ('bio of 151 characters', '23514', $q$select pg_temp.save(bio => repeat('b', 151))$q$),
  ('unknown sport code', '23514', $q$select pg_temp.save(sports => array['gym', 'chess'])$q$),
  ('null sport element', '23502', $q$select pg_temp.save(sports => array['gym', null])$q$),
  ('empty achievement', '23514', $q$select pg_temp.save(achievements => array['ok', ''])$q$),
  ('achievement of spaces', '23514', $q$select pg_temp.save(achievements => array['ok', '   '])$q$),
  ('achievement of tabs', '23514', $q$select pg_temp.save(achievements => array['ok', E'\t'])$q$),
  ('achievement of 81 characters', '23514', $q$select pg_temp.save(achievements => array['ok', repeat('t', 81)])$q$),
  ('null achievement element', '23502', $q$select pg_temp.save(achievements => array['ok', null])$q$),
  ('11 achievements', '23514', $q$select pg_temp.save(achievements => array_fill('t'::text, array[11]))$q$),
  -- Text hygiene (20261213090000). The same strings are in __tests__/profile/validation.test.ts.
  ('name with an override', '23514', $q$select pg_temp.save(name => U&'Rina \202EhcaoC')$q$),
  ('name with a left-to-right mark', '23514', $q$select pg_temp.save(name => U&'Rina\200E')$q$),
  ('name with an isolate', '23514', $q$select pg_temp.save(name => U&'Ri\2066na')$q$),
  ('name with an Arabic letter mark', '23514', $q$select pg_temp.save(name => U&'Ri\061Cna')$q$),
  ('name with a newline', '23514', $q$select pg_temp.save(name => E'Rina\nDewi')$q$),
  ('name with a tab', '23514', $q$select pg_temp.save(name => E'Rina\tDewi')$q$),
  ('name with a control character', '23514', $q$select pg_temp.save(name => E'Ri\x07na')$q$),
  ('zero width space name', '23514', $q$select pg_temp.save(name => U&'\200B')$q$),
  ('Hangul filler name', '23514', $q$select pg_temp.save(name => U&'\3164')$q$),
  ('invisible mix name', '23514', $q$select pg_temp.save(name => U&'\3164\2800\00A0\2060')$q$),
  ('small capital coach', '23514', $q$select pg_temp.save(name => U&'\1D04\1D0F\1D00\1D04\029C Rina')$q$),
  ('lunate sigma coach', '23514', $q$select pg_temp.save(name => U&'\03F2oach')$q$),
  ('outlined capital coach', '23514', $q$select pg_temp.save(name => U&'\+01CCD8oach')$q$),
  ('variation selector name', '23514', $q$select pg_temp.save(name => U&'\FE0F')$q$),
  ('modifier letter inside coach', '23514', $q$select pg_temp.save(name => U&'Co\02BCach')$q$),
  ('tatweel inside admin', '23514', $q$select pg_temp.save(name => U&'Ad\0640min')$q$),
  ('control character in bio', '23514', $q$select pg_temp.save(bio => U&'a\0001b')$q$),
  ('capital lunate sigma coach', '23514', $q$select pg_temp.save(name => U&'\03F9oach')$q$),
  ('Hangul filler inside coach', '23514', $q$select pg_temp.save(name => U&'co\3164ach')$q$),
  ('zero width space inside coach', '23514', $q$select pg_temp.save(name => U&'co\200Bach')$q$),
  ('Cherokee capital coach', '23514', $q$select pg_temp.save(name => U&'\13DFO\13AA\13DF\13BB')$q$),
  ('Cherokee small coach', '23514', $q$select pg_temp.save(name => U&'\ABAFo\AB7A\ABAF\AB8B')$q$),
  ('achievement with an override', '23514', $q$select pg_temp.save(achievements => array['ok', U&'a\202Eb'])$q$),
  ('achievement with a newline', '23514', $q$select pg_temp.save(achievements => array['ok', E'a\nb'])$q$),
  ('achievement with a tab inside', '23514', $q$select pg_temp.save(achievements => array['ok', E'a\tb'])$q$),
  ('invisible achievement', '23514', $q$select pg_temp.save(achievements => array['ok', U&'\200B\3164'])$q$),
  ('bio with an override', '23514', $q$select pg_temp.save(bio => U&'a\202Eb')$q$),
  ('bio with a trailing mark', '23514', $q$select pg_temp.save(bio => U&'a\200E')$q$),
  ('bio with an isolate first', '23514', $q$select pg_temp.save(bio => U&'\2067a')$q$);
grant select on rejected to authenticated;

-- One assertion for the error, one for the untouched state.
create function pg_temp.rejects() returns setof text language plpgsql as $$
declare r record;
begin
  for r in select * from pg_temp.rejected loop
    perform pg_temp.act(pg_temp.ua());
    return next throws_ok(r.stmt, r.code, null, '4: rejected, ' || r.tag);
    reset role;
    return next is(pg_temp.state(pg_temp.ua()), current_setting('f51.a_saved'), '4: nothing changed, ' || r.tag);
  end loop;
end $$;
select * from pg_temp.rejects();

select pg_temp.act(null);
select throws_ok($$ select pg_temp.save() $$, '42501', null, '4: no session');
reset role;
select is(pg_temp.state(pg_temp.ua()), current_setting('f51.a_saved'), '4: nothing changed without a session');

---------------------------------------------------------------------------
-- 5. No direct writes to profiles and user_sports
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select throws_ok(format('update public.profiles set username = %L where id = %L', pg_temp.name('x'), pg_temp.ua()),
  '42501', null, '5: cannot update username');
select throws_ok(format('update public.profiles set display_name = %L where id = %L', 'Direct', pg_temp.ua()),
  '42501', null, '5: cannot update display_name');
select throws_ok(format('update public.profiles set bio = %L where id = %L', 'Direct', pg_temp.ua()),
  '42501', null, '5: cannot update bio');
select throws_ok(format('insert into public.profiles (id, username, display_name) values (%L, %L, %L)',
  gen_random_uuid(), pg_temp.name('y'), 'Y'), '42501', null, '5: cannot insert a profile');
select throws_ok($$ delete from public.profiles $$, '42501', null, '5: cannot delete a profile');
select throws_ok(format('insert into public.user_sports (user_id, sport) values (%L, %L)', pg_temp.ua(), 'gym'),
  '42501', null, '5: cannot insert a sport');
select throws_ok($$ update public.user_sports set sport = 'gym' $$, '42501', null, '5: cannot update sports');
select throws_ok($$ delete from public.user_sports $$, '42501', null, '5: cannot delete sports');
reset role;
select is(pg_temp.state(pg_temp.ua()), current_setting('f51.a_saved'), '5: nothing changed');

---------------------------------------------------------------------------
-- 6. Achievements and blocks
---------------------------------------------------------------------------
-- What A, B and C read of the achievements of A and B.
create function pg_temp.visible(tag text, a_sees_b bigint, b_sees_a bigint) returns setof text language plpgsql as $$
begin
  perform pg_temp.act(pg_temp.ua());
  return next is((select count(*) from public.achievements where user_id = pg_temp.ub()), a_sees_b, tag || ': A reads B''s');
  return next is((select count(*) from public.achievements where user_id = pg_temp.ua()), 2::bigint, tag || ': A reads own');
  perform pg_temp.act(pg_temp.ub());
  return next is((select count(*) from public.achievements where user_id = pg_temp.ua()), b_sees_a, tag || ': B reads A''s');
  return next is((select count(*) from public.achievements where user_id = pg_temp.ub()), 1::bigint, tag || ': B reads own');
  perform pg_temp.act(pg_temp.uc());
  return next is((select count(*) from public.achievements where user_id in (pg_temp.ua(), pg_temp.ub())), 3::bigint,
    tag || ': C reads both');
  reset role;
end $$;

select * from pg_temp.visible('6: no block', 1, 2);
select pg_temp.act(pg_temp.ua());
insert into public.blocks (blocked_id) values (pg_temp.ub());
reset role;
select * from pg_temp.visible('6: A blocks B', 0, 0);
select pg_temp.act(pg_temp.ub());
insert into public.blocks (blocked_id) values (pg_temp.ua());
reset role;
select * from pg_temp.visible('6: mutual block', 0, 0);
select pg_temp.act(pg_temp.ua());
delete from public.blocks where blocked_id = pg_temp.ub();
reset role;
select * from pg_temp.visible('6: only B blocks A', 0, 0);
select pg_temp.act(pg_temp.ub());
delete from public.blocks where blocked_id = pg_temp.ua();
reset role;
select * from pg_temp.visible('6: unblocked', 1, 2);

---------------------------------------------------------------------------
-- 7. profile_posts
---------------------------------------------------------------------------
-- 25 posts by A. Posts 4..9 share one created_at, so the tie spans the page boundary (rows 17..22).
insert into public.posts (author_id, text) select pg_temp.ua(), 'a ' || n from generate_series(1, 25) n;
insert into public.posts (author_id, text) select pg_temp.uc(), 'c ' || n from generate_series(1, 3) n;
update public.posts set created_at = timestamptz '2026-01-01 00:00:00+00'
  + make_interval(mins => case when split_part(text, ' ', 2)::int between 4 and 9 then 4
    else split_part(text, ' ', 2)::int end)
where author_id in (pg_temp.ua(), pg_temp.uc());
select set_config('f51.expected',
  (select array_agg(id order by created_at desc, id desc)::text from public.posts where author_id = pg_temp.ua()), true);

select pg_temp.act(pg_temp.uc());
select set_config('f51.p1', (select array_agg(r.id order by r.ordinality)::text
  from public.profile_posts(pg_temp.ua()) with ordinality r), true);
select set_config('f51.cursor_at', r.created_at::text, true), set_config('f51.cursor_id', r.id::text, true)
  from public.profile_posts(pg_temp.ua()) with ordinality r where r.ordinality = 20;
select set_config('f51.p2', (select array_agg(r.id order by r.ordinality)::text
  from public.profile_posts(pg_temp.ua(), current_setting('f51.cursor_at')::timestamptz,
    current_setting('f51.cursor_id')::uuid) with ordinality r), true);
select is(cardinality(current_setting('f51.p1')::uuid[]), 20, '7: first page has 20 posts');
select is(cardinality(current_setting('f51.p2')::uuid[]), 5, '7: second page has 5 posts');
select is((current_setting('f51.p1')::uuid[] || current_setting('f51.p2')::uuid[])::text, current_setting('f51.expected'),
  '7: order is created_at desc, id desc, with nothing skipped or repeated');
select is((select count(distinct i) from unnest(current_setting('f51.p1')::uuid[] || current_setting('f51.p2')::uuid[]) i),
  25::bigint, '7: 25 distinct posts');
select is((select array_agg(distinct author_id) from public.profile_posts(pg_temp.ua())), array[pg_temp.ua()],
  '7: only posts of p_author');
select is((select count(*) from public.profile_posts(pg_temp.uc())), 3::bigint, '7: posts of another author');
select is((select count(*) from public.profile_posts(gen_random_uuid())), 0::bigint, '7: unknown author gives no rows');
select is((select count(*) from public.profile_posts(null)), 0::bigint, '7: null author gives no rows');
select is((select count(*) from public.profile_posts(pg_temp.ua(), p_before_created_at => now())), 0::bigint,
  '7: cursor with only created_at gives no rows');
select is((select count(*) from public.profile_posts(pg_temp.ua(), p_before_id => gen_random_uuid())), 0::bigint,
  '7: cursor with only id gives no rows');
reset role;

create function pg_temp.posts_seen(tag text, expect_c_reads_a bigint, expect_a_reads_c bigint)
returns setof text language plpgsql as $$
begin
  perform pg_temp.act(pg_temp.uc());
  return next is((select count(*) from public.profile_posts(pg_temp.ua())), expect_c_reads_a, tag || ': C reads A''s posts');
  perform pg_temp.act(pg_temp.ua());
  return next is((select count(*) from public.profile_posts(pg_temp.uc())), expect_a_reads_c, tag || ': A reads C''s posts');
  return next is((select count(*) from public.profile_posts(pg_temp.ua())), 20::bigint, tag || ': A reads own posts');
  reset role;
end $$;

select pg_temp.act(pg_temp.ua());
insert into public.blocks (blocked_id) values (pg_temp.uc());
reset role;
select * from pg_temp.posts_seen('7: A blocks C', 0, 0);
select pg_temp.act(pg_temp.uc());
insert into public.blocks (blocked_id) values (pg_temp.ua());
reset role;
select * from pg_temp.posts_seen('7: mutual block', 0, 0);
select pg_temp.act(pg_temp.ua());
delete from public.blocks where blocked_id = pg_temp.uc();
reset role;
select * from pg_temp.posts_seen('7: only C blocks A', 0, 0);
select pg_temp.act(pg_temp.uc());
delete from public.blocks where blocked_id = pg_temp.ua();
reset role;
select * from pg_temp.posts_seen('7: unblocked', 20, 3);

---------------------------------------------------------------------------
-- 8. Account reports
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.uc());
select lives_ok($$ select pg_temp.report(pg_temp.ua()) $$, '8: C reports account A');
select throws_ok($$ select pg_temp.report(pg_temp.ua()) $$, '23505', null, '8: reporting the same account again');
select throws_ok($$ select pg_temp.report(pg_temp.uc()) $$, '23514', null, '8: cannot report own account');
select throws_ok($$ select pg_temp.report(gen_random_uuid()) $$, '42501', null, '8: unknown uuid');
select throws_ok(format('select pg_temp.report(%L)', (current_setting('f51.expected')::uuid[])[1]),
  '42501', null, '8: a post id is not an account');
select throws_ok($$ select pg_temp.report(null) $$, '42501', null, '8: null target');
select throws_ok($$ select * from public.reports $$, '42501', null, '8: reporter cannot read reports');
reset role;
select is((select row(target_user_id, target_id, status)::text from public.reports
  where reporter_id = pg_temp.uc() and target_kind = 'profile'),
  row(pg_temp.ua(), pg_temp.ua(), 'open'::text)::text, '8: target_user_id is A');
select is((select count(*) from public.reports where reporter_id = pg_temp.uc()), 1::bigint,
  '8: rejected reports stored nothing');
select is((select row(reporter_username, target_username, coalesce(text, ''), media_path, thumb_path)::text
  from private.report_queue where target_kind = 'profile' and target_id = pg_temp.ua()),
  row(pg_temp.name('c'), pg_temp.name('a'), ''::text, null::text, null::text)::text,
  '8: report_queue shows the reported username, without text or media');

select pg_temp.act(pg_temp.ua());
insert into public.blocks (blocked_id) values (pg_temp.ub());
reset role;
select pg_temp.act(pg_temp.ub());
select throws_ok($$ select pg_temp.report(pg_temp.ua()) $$, '42501', null, '8: B, blocked by A, cannot report A');
reset role;
select pg_temp.act(pg_temp.ua());
select lives_ok($$ select pg_temp.report(pg_temp.ub()) $$, '8: A can report the account A blocked');
reset role;

-- Daily limit, shared with content reports: D files 1 account report and 19 post reports.
select pg_temp.act(pg_temp.ud());
select lives_ok($$ select pg_temp.report(pg_temp.ua()) $$, '8: D reports account A');
select lives_ok($$ select pg_temp.report(i, 'post') from unnest((current_setting('f51.expected')::uuid[])[1:19]) i $$,
  '8: 19 post reports, 20 in total');
select throws_ok($$ select pg_temp.report(pg_temp.uc()) $$, '54000', 'report_limit', '8: account report number 21 rejected');
select throws_ok(format('select pg_temp.report(%L, %L)', (current_setting('f51.expected')::uuid[])[20], 'post'),
  '54000', 'report_limit', '8: the account report counts against content reports');
reset role;
update public.reports set created_at = now() - interval '25 hours'
  where reporter_id = pg_temp.ud() and target_kind = 'profile';
select pg_temp.act(pg_temp.ud());
select lives_ok($$ select pg_temp.report(pg_temp.uc()) $$, '8: a report older than 24 hours is not counted');
reset role;

---------------------------------------------------------------------------
-- 9. Text hygiene: allowed text, bio cleaning, register and onboarding paths
---------------------------------------------------------------------------
select pg_temp.mk(k) from (select set_config('f51.' || k, gen_random_uuid()::text, true), k
  from unnest(array['e', 'f']) k) s;

-- Allowed as a name and as an achievement.
create temp table allowed (tag text, v text);
insert into allowed values
  ('badminton', 'Rina Badminton'),
  ('accents', U&'Jos\00E9 Nguy\1EC5n'),
  ('Greek', U&'\0391\03BD\03B4\03C1\03AD\03B1\03C2'),
  ('ZWJ emoji', U&'Rina \+01F469\200D\+01F4BB');
grant select on allowed to authenticated;
select pg_temp.act(pg_temp.u('e'));
select lives_ok(format('select public.update_profile(%L, null, null, array[%L])', v, v), '9: allowed, ' || tag)
from allowed;
reset role;

-- Bio cleaning; expected values match cleanBio() in the client tests.
create temp table bios (tag text, raw text, saved text);
insert into bios values
  ('blank and invisible only', U&' \000A\0009\200B\2800\3164', null),
  ('edges trimmed', U&'\000A\200B Lari \3164\000A', 'Lari'),
  ('every line break becomes LF', U&'a\000D\000Ab\000Dc\2028d\2029e\0085f', E'a\nb\nc\nd\ne\nf'),
  ('blank lines collapse', E'a\n\n\n\nb', E'a\n\nb'),
  ('invisible blank lines collapse', U&'a\000D\000A\000D\000A \000D\000A\200B\000D\000Ab', E'a\n\nb'),
  ('one blank line stays', E'a\n\nb', E'a\n\nb'),
  ('ZWJ emoji stays', U&'\+01F469\200D\+01F4BB', U&'\+01F469\200D\+01F4BB');
grant select on bios to authenticated;

create function pg_temp.cleaned() returns setof text language plpgsql as $$
declare r record;
begin
  for r in select * from pg_temp.bios loop
    perform pg_temp.act(pg_temp.u('e'));
    perform public.update_profile('Eka', r.raw, null, null);
    reset role;
    return next is((select bio from public.profiles where id = pg_temp.u('e')), r.saved, '9: update_profile, ' || r.tag);
    perform pg_temp.act(pg_temp.u('e'));
    perform public.save_onboarding(r.raw, null, null, null, null);
    reset role;
    return next is((select bio from public.profiles where id = pg_temp.u('e')), r.saved, '9: save_onboarding, ' || r.tag);
  end loop;
end $$;
select * from pg_temp.cleaned();

select pg_temp.act(pg_temp.u('e'));
select throws_ok($$ select public.save_onboarding(U&'a\202Eb', null, null, null, null) $$, '23514', null,
  '9: save_onboarding refuses a direction control');
reset role;

-- Register: the auth trigger creates the profile.
create function pg_temp.register(name text) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  select i, i::text || '@pgtap.invalid',
    jsonb_build_object('username', 'r' || substr(replace(i::text, '-', ''), 1, 16), 'display_name', name)
  from gen_random_uuid() i
$$;

select throws_ok(format('select pg_temp.register(%L)', v), '23514', null, '9: register refuses ' || tag)
from (values
  ('an override', U&'Rina \202EhcaoC'),
  ('a newline', E'Rina\nDewi'),
  ('a tab', E'Rina\tDewi'),
  ('an invisible name', U&'\3164\2800\00A0'),
  ('a zero width space name', U&'\200B'),
  ('small capital coach', U&'\1D04\1D0F\1D00\1D04\029C Rina'),
  ('lunate sigma coach', U&'\03F2oach'),
  ('Cherokee coach', U&'\13DFO\13AA\13DF\13BB'),
  ('Hangul filler coach', U&'co\3164ach')
) t(tag, v);
select lives_ok(format('select pg_temp.register(%L)', v), '9: register accepts ' || tag) from allowed;

---------------------------------------------------------------------------
-- 10. Evidence snapshot on account reports
---------------------------------------------------------------------------
-- Sports and achievements are entered out of alphabetical order on purpose.
select pg_temp.act(pg_temp.u('e'));
select public.update_profile('Eka Target', 'bio before', array['yoga', 'gym'], array['Z first', 'A second']);
reset role;
insert into public.posts (id, author_id, text) values (pg_temp.u('a'), pg_temp.u('f'), 'f post');
select pg_temp.act(pg_temp.u('f'));
select throws_ok(format(
  'insert into public.reports (target_kind, target_id, reason, snapshot) values (%L, %L, %L, %L)',
  'profile', pg_temp.u('e'), 'spam', '{"display_name":"forged"}'),
  '42501', null, '10: a client cannot send a snapshot');
select throws_ok(format(
  'insert into public.reports (target_kind, target_id, reason) values (%L, %L, %L) returning snapshot',
  'profile', pg_temp.u('e'), 'spam'),
  '42501', null, '10: a client cannot get the snapshot back from an insert');
select lives_ok($$ select pg_temp.report(pg_temp.u('e')) $$, '10: F reports E');
select throws_ok($$ select snapshot from public.reports $$, '42501', null, '10: the reporter cannot read snapshot');
select throws_ok($$ select snapshot from private.report_queue $$, '42501', null, '10: nor the queue');
select throws_ok($$ update public.reports set snapshot = '{}' $$, '42501', null, '10: nor change it');
select pg_temp.act(pg_temp.u('e'));
select throws_ok($$ select snapshot from public.reports $$, '42501', null, '10: the target cannot read it');
reset role;

select set_config('f51.snapshot', jsonb_build_object(
  'display_name', 'Eka Target', 'bio', 'bio before',
  'achievements', jsonb_build_array('Z first', 'A second'),
  'sports', jsonb_build_array('gym', 'yoga'))::text, true);
select is((select snapshot from public.reports where reporter_id = pg_temp.u('f') and target_kind = 'profile'),
  current_setting('f51.snapshot')::jsonb, '10: the snapshot holds name, bio, achievements and sports');

select pg_temp.act(pg_temp.u('e'));
select public.update_profile('Clean name', 'clean', null, null);
reset role;
select is((select snapshot from public.reports where reporter_id = pg_temp.u('f') and target_kind = 'profile'),
  current_setting('f51.snapshot')::jsonb, '10: unchanged after the target edits the profile');
select is((select snapshot from private.report_queue
  where target_kind = 'profile' and target_id = pg_temp.u('e')),
  current_setting('f51.snapshot')::jsonb, '10: report_queue shows it');

-- Past the column grant (table owner), a supplied value is still overwritten.
select set_config('request.jwt.claim.sub', pg_temp.u('b')::text, true),
  set_config('request.jwt.claims', json_build_object('sub', pg_temp.u('b'))::text, true);
insert into public.reports (target_kind, target_id, reason, snapshot)
  values ('profile', pg_temp.u('f'), 'spam', '{"forged":true}'),
    ('post', pg_temp.u('a'), 'spam', '{"forged":true}');
select is((select snapshot from public.reports where reporter_id = pg_temp.u('b') and target_id = pg_temp.u('f')),
  jsonb_build_object('display_name', 'Name f', 'bio', null, 'achievements', '[]'::jsonb, 'sports', '[]'::jsonb),
  '10: a supplied value is replaced, empty lists for an empty profile');
select is((select snapshot from public.reports where reporter_id = pg_temp.u('b') and target_id = pg_temp.u('a')),
  null, '10: other report kinds have no snapshot');

---------------------------------------------------------------------------
-- 11. An account can be reported again after the earlier report is handled
---------------------------------------------------------------------------
select pg_temp.mk(k) from (select set_config('f51.' || k, gen_random_uuid()::text, true), k
  from unnest(array['g', 'h']) k) s;
select pg_temp.act(pg_temp.u('g'));
select lives_ok($$ select pg_temp.report(pg_temp.u('h')) $$, '11: first report');
select lives_ok($$ select pg_temp.report((current_setting('f51.expected')::uuid[])[1], 'post') $$, '11: post report');
reset role;
update public.reports set status = 'dismissed', handled_at = now() where reporter_id = pg_temp.u('g');
select pg_temp.act(pg_temp.u('g'));
select lives_ok($$ select pg_temp.report(pg_temp.u('h')) $$, '11: the account can be reported again');
select throws_ok($$ select pg_temp.report(pg_temp.u('h')) $$, '23505', null, '11: only one open report');
select throws_ok($$ select pg_temp.report((current_setting('f51.expected')::uuid[])[1], 'post') $$,
  '23505', null, '11: a handled content report cannot be repeated');
reset role;

select * from finish();
rollback;
