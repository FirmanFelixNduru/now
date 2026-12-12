-- F4-1 acceptance criteria 7.1 (profile_card, search_profiles, profile_picks). Contract: docs/contracts/F4-1.md.
-- The local database holds real accounts. Every fixture username starts with a random prefix, searches use
-- that prefix, and the picks fixtures get controlled created_at values. Everything is rolled back.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select set_config('test.p', 'zq' || substr(md5(random()::text), 1, 5), true);

select plan(83);

create function pg_temp.p() returns text language sql as $$ select current_setting('test.p') $$;
create function pg_temp.u(suffix text) returns text language sql as $$ select pg_temp.p() || suffix $$;
create function pg_temp.id(n int) returns uuid language sql as $$
  select ('a4100000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid
$$;

create function pg_temp.mk(n int, uname text, dname text default null) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  values (pg_temp.id(n), pg_temp.id(n)::text || '@pgtap.invalid',
    jsonb_build_object('username', uname, 'display_name', coalesce(dname, uname)))
$$;

-- Acts as a signed-in user until "reset role".
create function pg_temp.act(n int) returns void language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.id(n)::text, true),
    set_config('request.jwt.claims',
      json_build_object('sub', pg_temp.id(n), 'role', 'authenticated')::text, true),
    set_config('role', 'authenticated', true)
$$;

-- Usernames returned by a search, in result order.
create function pg_temp.found(q text) returns text[] language sql as $$
  select coalesce(array_agg(s.username order by s.ordinality), '{}')
  from public.search_profiles(q) with ordinality as s
$$;

create function pg_temp.picks() returns text[] language sql as $$
  select coalesce(array_agg(s.username order by s.ordinality), '{}')
  from public.profile_picks() with ordinality as s
$$;

-- What "viewer" gets about "uname" from all three surfaces. "expected" is
-- row(blocked_by_me, followed_by_me, labels, sports)::text, or null when the profile must be absent.
-- Picks never hold a profile the viewer blocked.
create function pg_temp.sees(tag text, viewer int, uname text, expected text)
returns setof text language plpgsql as $$
begin
  perform pg_temp.act(viewer);
  return next is((select row(blocked_by_me, followed_by_me, labels, sports)::text
    from public.search_profiles(uname) where username = uname), expected, tag || ' search_profiles');
  return next is((select row(blocked_by_me, followed_by_me, labels, sports)::text
    from public.profile_card where username = uname), expected, tag || ' profile_card');
  return next is((select row(blocked_by_me, followed_by_me, labels, sports)::text
    from public.profile_picks() where username = uname),
    case when expected like '(t,%' then null else expected end, tag || ' profile_picks');
  reset role;
end $$;

---------------------------------------------------------------------------
-- 1. View definition and privileges
---------------------------------------------------------------------------
select ok('security_invoker=true' = any (c.reloptions), '1: profile_card is security_invoker')
from pg_class c where c.oid = 'public.profile_card'::regclass;

select is(
  (select array_agg(a.attname::text || ' ' || format_type(a.atttypid, a.atttypmod) order by a.attnum) from pg_attribute a
    where a.attrelid = 'public.profile_card'::regclass and a.attnum > 0 and not a.attisdropped),
  array['id uuid', 'username text', 'display_name text', 'bio text', 'labels text[]', 'sports text[]',
    'followed_by_me boolean', 'blocked_by_me boolean'],
  '1: profile_card has exactly the columns of contract 2.1');

select ok(
  not has_table_privilege('anon', 'public.profile_card', 'select, insert, update, delete, truncate, references, trigger')
  and not has_any_column_privilege('anon', 'public.profile_card', 'select, insert, update, references'),
  '1: anon has no privilege on profile_card');

select is(
  (select array_agg(p order by p) from unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
    where has_table_privilege('authenticated', 'public.profile_card', p)),
  array['select'], '1: authenticated has only select on profile_card');

select ok(not has_any_column_privilege('authenticated', 'public.profile_card', 'insert, update, references'),
  '1: authenticated has no write privilege on any profile_card column');

---------------------------------------------------------------------------
-- 2. Functions
---------------------------------------------------------------------------
select ok(
  not p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'] and p.proretset
    and p.prorettype = 'public.profile_card'::regtype,
  '2: ' || p.proname || ' is invoker, stable, empty search_path, returns setof profile_card')
from pg_proc p where p.oid in ('public.search_profiles(text)'::regprocedure, 'public.profile_picks()'::regprocedure)
order by p.proname;

select ok(has_function_privilege('authenticated', f, 'execute'), '2: authenticated can execute ' || f)
from unnest(array['public.search_profiles(text)', 'public.profile_picks()']) f;

select ok(not has_function_privilege('anon', f, 'execute'), '2: anon cannot execute ' || f)
from unnest(array['public.search_profiles(text)', 'public.profile_picks()']) f;

-- Grantee 0 is PUBLIC.
select ok(not exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) and p.proacl is not null,
  '2: public cannot execute ' || p.proname)
from pg_proc p where p.oid in ('public.search_profiles(text)'::regprocedure, 'public.profile_picks()'::regprocedure)
order by p.proname;

set local role anon;
select throws_ok($$ select * from public.profile_card $$, '42501', null, '2: anon cannot read profile_card');
select throws_ok($$ select * from public.search_profiles('ab') $$, '42501', null, '2: anon cannot call search_profiles');
select throws_ok($$ select * from public.profile_picks() $$, '42501', null, '2: anon cannot call profile_picks');
reset role;

---------------------------------------------------------------------------
-- 3. Matching, normalization and length limits
---------------------------------------------------------------------------
select pg_temp.mk(1, pg_temp.u('.a'), 'Nm' || pg_temp.p() || ' Alpha');
select pg_temp.mk(2, pg_temp.u('.b'));
-- A display name of exactly 50 characters (the column maximum).
select pg_temp.mk(3, pg_temp.u('.long'), rpad(pg_temp.p() || ' ', 50, 'k'));

select pg_temp.act(2);
select is(pg_temp.found(pg_temp.u('.a')), array[pg_temp.u('.a')], '3: username match');
select is(pg_temp.found(upper(pg_temp.u('.a'))), array[pg_temp.u('.a')], '3: username match ignores case');
select is(pg_temp.found(upper('nm' || pg_temp.p() || ' al')), array[pg_temp.u('.a')],
  '3: display name match ignores case');
select is(pg_temp.found(pg_temp.p() || ' alph'), array[pg_temp.u('.a')], '3: a match in the middle of a display name');
select is(pg_temp.found('@' || pg_temp.u('.a')), array[pg_temp.u('.a')], '3: a leading @ is ignored');
select is(pg_temp.found('  @  ' || pg_temp.u('.a') || '  '), array[pg_temp.u('.a')], '3: spaces around @ are trimmed');
select is(pg_temp.found('@@' || pg_temp.u('.a')), '{}'::text[], '3: only one @ is dropped');
select ok(cardinality(pg_temp.found(left(pg_temp.p(), 2))) > 0, '3: 2 characters are enough');
select is((select count(*) from public.search_profiles(q)), 0::bigint, '3: ' || tag || ' returns no rows')
from (values
  ('1 letter', 'z'),
  ('@ and 1 letter', '@z'),
  ('a padded single letter', '  z  '),
  ('51 characters', rpad(pg_temp.p() || ' ', 51, 'k')),
  ('null', null),
  ('empty string', ''),
  ('spaces', '      '),
  ('a lone @', '@')) as v(tag, q);
select is(pg_temp.found(rpad(pg_temp.p() || ' ', 50, 'k')), array[pg_temp.u('.long')], '3: 50 characters are accepted');
select is(pg_temp.found(' @' || rpad(pg_temp.p() || ' ', 50, 'k') || ' '), array[pg_temp.u('.long')],
  '3: the length limit applies after trimming and dropping @');
reset role;
select pg_temp.act(1);
select is(pg_temp.found(pg_temp.u('.a')), '{}'::text[], '3: the caller is not found by username');
select is(pg_temp.found('nm' || pg_temp.p()), '{}'::text[], '3: the caller is not found by display name');
reset role;

---------------------------------------------------------------------------
-- 4. %, _ and \ are literal
---------------------------------------------------------------------------
select pg_temp.mk(11, pg_temp.u('_z'));
select pg_temp.mk(12, pg_temp.u('9z'));
select pg_temp.mk(13, pg_temp.u('.pct'), pg_temp.p() || '% persen');
select pg_temp.mk(14, pg_temp.u('.bs'), pg_temp.p() || '\q miring');

select pg_temp.act(2);
select is(pg_temp.found(pg_temp.u('_z')), array[pg_temp.u('_z')], '4: _ matches only itself');
select is(pg_temp.found(pg_temp.u('%')), array[pg_temp.u('.pct')], '4: % matches only itself');
select is((select count(*) from public.search_profiles('%%')
  where strpos(username, '%%') = 0 and strpos(display_name, '%%') = 0), 0::bigint, '4: %% is not a wildcard');
select is((select count(*) from public.search_profiles('__')
  where strpos(username, '__') = 0 and strpos(display_name, '__') = 0), 0::bigint, '4: __ is not a wildcard');
select is(pg_temp.found(pg_temp.u('\q')), array[pg_temp.u('.bs')], '4: \ matches itself');
select lives_ok(format('select * from public.search_profiles(%L)', q), '4: no error for ' || q)
from unnest(array['\\', 'ab\', pg_temp.u('\'), '''; --']) q;
reset role;

---------------------------------------------------------------------------
-- 5. Order and limit
---------------------------------------------------------------------------
-- q = <p>or. Exact username, username prefix, display name prefix, then the rest; ties by username.
-- The names are chosen so that plain username order would give a different result.
select pg_temp.mk(21, pg_temp.u('orn'));
select pg_temp.mk(22, pg_temp.u('orm'));
select pg_temp.mk(23, pg_temp.u('or'));
select pg_temp.mk(24, pg_temp.u('d2'), pg_temp.u('or') || ' depan dua');
select pg_temp.mk(25, pg_temp.u('d1'), pg_temp.u('or') || ' depan satu');
select pg_temp.mk(26, 'bb' || pg_temp.u('or'), 'Lain dua');
select pg_temp.mk(27, 'aa' || pg_temp.u('d3'), 'Tengah ' || pg_temp.u('or'));
-- 21 matches for the limit.
select pg_temp.mk(100 + n, pg_temp.u('lim') || lpad(n::text, 2, '0')) from generate_series(21, 1, -1) n;

select pg_temp.act(2);
select is(pg_temp.found(upper(pg_temp.u('or'))),
  array[pg_temp.u('or'), pg_temp.u('orm'), pg_temp.u('orn'), pg_temp.u('d1'), pg_temp.u('d2'),
    'aa' || pg_temp.u('d3'), 'bb' || pg_temp.u('or')],
  '5: exact username, username prefix, display prefix, others; ties by username');
select is(pg_temp.found(pg_temp.u('lim')),
  (select array_agg(pg_temp.u('lim') || lpad(n::text, 2, '0') order by n) from generate_series(1, 20) n),
  '5: 21 matches give the first 20 rows');
reset role;

---------------------------------------------------------------------------
-- 6. Card values, labels, sports, followed_by_me
---------------------------------------------------------------------------
select pg_temp.mk(31, pg_temp.u('lba'), 'Kartu A');
select pg_temp.mk(32, pg_temp.u('lbb'));
select pg_temp.mk(33, pg_temp.u('lbc'));
update public.profiles set bio = 'bio a' where id = pg_temp.id(31);
insert into public.account_labels (user_id, label) values (pg_temp.id(31), 'partner'), (pg_temp.id(31), 'coach');
insert into public.user_sports (user_id, sport) values
  (pg_temp.id(31), 'yoga'), (pg_temp.id(31), 'cycling'), (pg_temp.id(31), 'running');
select pg_temp.act(32);
insert into public.follows (followee_id) values (pg_temp.id(31));
reset role;

select pg_temp.act(32);
select is((select row(c.*)::text from public.profile_card c where c.id = pg_temp.id(31)),
  row(pg_temp.id(31), pg_temp.u('lba'), 'Kartu A'::text, 'bio a'::text, array['coach', 'partner'],
    array['cycling', 'running', 'yoga'], true, false)::text,
  '6: every column of the card for a follower; labels and sports sorted');
select is((select row(s.*)::text from public.search_profiles(pg_temp.u('lba')) s),
  (select row(c.*)::text from public.profile_card c where c.id = pg_temp.id(31)),
  '6: search_profiles returns the same row');
reset role;
select pg_temp.act(33);
select is((select followed_by_me from public.profile_card where id = pg_temp.id(31)), false,
  '6: followed_by_me is false for C although B follows A');
select is((select row(bio, labels, sports)::text from public.profile_card where id = pg_temp.id(32)),
  row(null::text, '{}'::text[], '{}'::text[])::text, '6: no bio, labels or sports gives null and empty arrays');
reset role;

---------------------------------------------------------------------------
-- 7. Blocks (contract 2.4)
---------------------------------------------------------------------------
select pg_temp.mk(41, pg_temp.u('blka'));
select pg_temp.mk(42, pg_temp.u('blkb'));
select pg_temp.mk(43, pg_temp.u('blkc'));
-- Labelled and dated in the future, so they are at the top of the picks whatever else the database holds.
update public.profiles set created_at = now() + interval '10 days'
  where id in (pg_temp.id(41), pg_temp.id(42), pg_temp.id(43));
insert into public.account_labels (user_id, label) values
  (pg_temp.id(41), 'coach'), (pg_temp.id(42), 'partner'), (pg_temp.id(43), 'coach');
insert into public.user_sports (user_id, sport) values (pg_temp.id(41), 'running'), (pg_temp.id(42), 'yoga');
select pg_temp.act(41);
insert into public.follows (followee_id) values (pg_temp.id(42));
reset role;
select pg_temp.act(42);
insert into public.follows (followee_id) values (pg_temp.id(41));
reset role;
select pg_temp.act(43);
insert into public.follows (followee_id) values (pg_temp.id(41));
reset role;

select * from pg_temp.sees('7: before the block, A sees B:', 41, pg_temp.u('blkb'), '(f,t,{partner},{yoga})');

select pg_temp.act(41);
insert into public.blocks (blocked_id) values (pg_temp.id(42));
reset role;
select * from pg_temp.sees('7: A (blocker) sees B:', 41, pg_temp.u('blkb'), '(t,f,{partner},{yoga})');
select * from pg_temp.sees('7: B (blocked) sees A:', 42, pg_temp.u('blka'), null);
select * from pg_temp.sees('7: C sees A:', 43, pg_temp.u('blka'), '(f,t,{coach},{running})');
select * from pg_temp.sees('7: C sees B:', 43, pg_temp.u('blkb'), '(f,f,{partner},{yoga})');

select pg_temp.act(42);
insert into public.blocks (blocked_id) values (pg_temp.id(41));
reset role;
select * from pg_temp.sees('7: mutual, A sees B:', 41, pg_temp.u('blkb'), '(t,f,{},{})');
select * from pg_temp.sees('7: mutual, B sees A:', 42, pg_temp.u('blka'), '(t,f,{},{})');

select pg_temp.act(41);
delete from public.blocks where blocked_id = pg_temp.id(42);
reset role;
select * from pg_temp.sees('7: A unblocked, A sees B:', 41, pg_temp.u('blkb'), null);
select * from pg_temp.sees('7: A unblocked, B (still blocking) sees A:', 42, pg_temp.u('blka'), '(t,f,{coach},{running})');

---------------------------------------------------------------------------
-- 8. Picks
---------------------------------------------------------------------------
-- Viewer V (51) is labelled and the newest of all. L1..L3 (52..54) are labelled but old.
-- X (55) is labelled and newer than them, and V blocks it. N1..N7 (61..67) have no label and are newer
-- than every real account.
select pg_temp.mk(51, pg_temp.u('pkv'));
select pg_temp.mk(52, pg_temp.u('pkl1'));
select pg_temp.mk(53, pg_temp.u('pkl3'));
select pg_temp.mk(54, pg_temp.u('pkl2'));
select pg_temp.mk(55, pg_temp.u('pkx'));
select pg_temp.mk(60 + n, pg_temp.u('pkn') || n) from generate_series(1, 7) n;
update public.profiles set created_at = v.at from (values
  (51, now() + interval '30 days'),
  (52, timestamptz '2000-01-02'),
  (53, timestamptz '2000-01-01'),
  (54, timestamptz '2000-01-01'),
  (55, now() + interval '20 days')) as v(n, at)
where id = pg_temp.id(v.n);
-- N1 is the newest; N6 and N7 are older than the first five.
update public.profiles p set created_at = now() + interval '5 days' - n * interval '1 minute'
  from generate_series(1, 7) n where p.id = pg_temp.id(60 + n);
insert into public.account_labels (user_id, label)
  select pg_temp.id(n), 'coach' from generate_series(51, 55) n;
-- V blocks every other labelled account (rolled back), so the only labelled picks left are L1..L3.
insert into public.blocks (blocker_id, blocked_id)
  select distinct pg_temp.id(51), l.user_id from public.account_labels l
  where l.user_id not in (pg_temp.id(51), pg_temp.id(52), pg_temp.id(53), pg_temp.id(54));
select pg_temp.act(51);
insert into public.follows (followee_id) values (pg_temp.id(52));
reset role;

select pg_temp.act(51);
select is(pg_temp.picks(),
  array[pg_temp.u('pkl1'), pg_temp.u('pkl2'), pg_temp.u('pkl3'), pg_temp.u('pkn1'), pg_temp.u('pkn2'),
    pg_temp.u('pkn3'), pg_temp.u('pkn4'), pg_temp.u('pkn5'), pg_temp.u('pkn6')],
  '8: 9 rows; labelled first, then newest, ties by username; no self, no blocked');
select is((select followed_by_me from public.profile_picks() where username = pg_temp.u('pkl1')), true,
  '8: a followed account stays in the picks');
reset role;

-- For an ordinary viewer on the whole database.
select pg_temp.act(2);
select is((select count(*) from public.profile_picks()), 9::bigint, '8: never more than 9 rows');
select is((select count(*) from (
    select cardinality(s.labels) > 0 as labelled,
      lag(cardinality(s.labels) > 0) over (order by s.ordinality) as previous
    from public.profile_picks() with ordinality s) x
  where labelled and not previous), 0::bigint, '8: no labelled row follows an unlabelled one');
select is((select count(*) from public.profile_picks() where id = pg_temp.id(2)), 0::bigint, '8: the viewer is not picked');
reset role;

select * from finish();
rollback;
