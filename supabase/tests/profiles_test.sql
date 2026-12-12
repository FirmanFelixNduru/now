-- F1-3 acceptance criteria 7.1.5 (a-h), 7.1.4, and the badminton exception (contract 3.2).
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(163);

-- Inserts an auth user the way Auth does, which fires on_auth_user_created.
create function pg_temp.mk_user(meta jsonb, uid uuid default gen_random_uuid())
returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  values (uid, uid::text || '@pgtap.invalid', meta)
$$;

create function pg_temp.mk(p_username text, p_name text) returns void language sql as $$
  select pg_temp.mk_user(jsonb_build_object('username', p_username, 'display_name', p_name))
$$;

-- Everything stored for one user, as one comparable value.
create function pg_temp.snapshot(uid uuid) returns text language sql as $$
  select jsonb_build_object(
    'bio', (select bio from public.profiles where id = uid),
    'age', (select age_range from public.profile_private where user_id = uid),
    'sports', (select array_agg(sport order by sport) from public.user_sports where user_id = uid),
    'goals', (select array_agg(goal order by goal) from public.user_goals where user_id = uid),
    'topics', (select array_agg(topic order by topic) from public.user_topics where user_id = uid)
  )::text
$$;

-- Both claim settings, so auth.uid() works with every version of the function.
create function pg_temp.claim(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true),
    set_config('request.jwt.claims',
      case when uid is null then ''
      else json_build_object('sub', uid, 'role', 'authenticated')::text end, true)
$$;

create temp table app_tables (name text);
insert into app_tables values
  ('profiles'), ('profile_private'), ('user_sports'), ('user_goals'), ('user_topics');
grant select on app_tables to anon, authenticated;

create temp table snap (who text primary key, value text);

---------------------------------------------------------------------------
-- a. RLS and table privileges
---------------------------------------------------------------------------
select ok(c.relrowsecurity, 'a: RLS enabled on ' || t.name)
from app_tables t
join pg_class c on c.oid = ('public.' || t.name)::regclass
order by t.name;

select ok(
  not has_table_privilege('anon', 'public.' || name, 'select')
  and not has_any_column_privilege('anon', 'public.' || name, 'select'),
  'a: anon has no select on ' || name)
from app_tables order by name;

select ok(
  not has_table_privilege(r, 'public.' || name, 'insert')
  and not has_table_privilege(r, 'public.' || name, 'update')
  and not has_table_privilege(r, 'public.' || name, 'delete')
  and not has_table_privilege(r, 'public.' || name, 'truncate')
  and not has_any_column_privilege(r, 'public.' || name, 'insert')
  and not has_any_column_privilege(r, 'public.' || name, 'update'),
  'a: ' || r || ' has no write privilege on ' || name)
from app_tables, unnest(array['anon', 'authenticated']) as r
order by r, name;

set local role authenticated;

select throws_ok(format('insert into public.%I default values', name), '42501', null,
  'a: authenticated insert fails on ' || name)
from app_tables order by name;

select throws_ok(
  format('update public.%I set %I = %I', name,
    case when name = 'profiles' then 'id' else 'user_id' end,
    case when name = 'profiles' then 'id' else 'user_id' end),
  '42501', null, 'a: authenticated update fails on ' || name)
from app_tables order by name;

select throws_ok(format('delete from public.%I', name), '42501', null,
  'a: authenticated delete fails on ' || name)
from app_tables order by name;

set local role anon;

select throws_ok(format('select * from public.%I', name), '42501', null,
  'a: anon select fails on ' || name)
from app_tables order by name;

select throws_ok(format('insert into public.%I default values', name), '42501', null,
  'a: anon insert fails on ' || name)
from app_tables order by name;

reset role;

---------------------------------------------------------------------------
-- b. Trigger reads only username and display_name
---------------------------------------------------------------------------
select lives_ok($$
  select pg_temp.mk_user(
    '{"username":"dina.run","display_name":" Dina ","role":"admin","labels":["coach"],"bio":"x"}',
    '00000000-0000-0000-0000-00000000000a')
$$, 'b: sign up with extra metadata succeeds');

select results_eq($$
  select username, display_name, bio from public.profiles
  where id = '00000000-0000-0000-0000-00000000000a'
$$, $$ values ('dina.run', 'Dina', null::text) $$,
  'b: one profile row, trimmed name, extra keys ignored');

select is(
  (select count(*) from public.profile_private
     where user_id = '00000000-0000-0000-0000-00000000000a')
  + (select count(*) from public.user_sports
     where user_id = '00000000-0000-0000-0000-00000000000a')
  + (select count(*) from public.user_goals
     where user_id = '00000000-0000-0000-0000-00000000000a')
  + (select count(*) from public.user_topics
     where user_id = '00000000-0000-0000-0000-00000000000a'),
  0::bigint, 'b: no other data created');

---------------------------------------------------------------------------
-- c. Username and display name rules
---------------------------------------------------------------------------
insert into snap
select 'counts', (select count(*) from auth.users)::text || '/' ||
  (select count(*) from public.profiles)::text;

select throws_ok(format('select pg_temp.mk(%L, %L)', u, 'Valid Name'), '23514', null,
  'c: username rejected: ' || quote_literal(u))
from unnest(array[
  '', 'Dina.Run', 'ab', repeat('a', 31), '.dina', 'dina.', 'di..na', 'dina run',
  'coach', 'dina.coach', 'co.ach', 'admin_1', 'official.now', 'verifiedrun', 'partnerlari'
]) as u;

select throws_ok($$ select pg_temp.mk_user('{"display_name":"Valid Name"}') $$,
  '23502', null, 'c: missing username rejected');

select throws_ok($$ select pg_temp.mk_user(null) $$,
  '23502', null, 'c: missing metadata rejected');

select throws_ok(format('select pg_temp.mk(%L, %L)', 'valid.user', n), '23514', null,
  'c: display name rejected: ' || quote_literal(translate(n, E'\t\n', 'TN')))
from unnest(array[
  '', '   ', E'\t\n', repeat('a', 51), 'Coach Dina', 'C.o.a.c.h', 'dina admin', 'PARTNER'
]) as n;

select throws_ok($$ select pg_temp.mk_user('{"username":"valid.user"}') $$,
  '23502', null, 'c: missing display name rejected');

select throws_ok($$ select pg_temp.mk('dina.run', 'Other') $$,
  '23505', null, 'c: duplicate username rejected');

select is(
  (select count(*) from auth.users)::text || '/' || (select count(*) from public.profiles)::text,
  (select value from snap where who = 'counts'),
  'c: rejected sign ups leave neither auth user nor profile');

select lives_ok($$ select pg_temp.mk('dina_99', 'Dina Run') $$,
  'c: dina_99 / Dina Run accepted');
select lives_ok($$ select pg_temp.mk('fifty.chars', repeat('a', 50)) $$,
  'c: 50 character name accepted');
select lives_ok($$ select pg_temp.mk('abc', 'A') $$,
  'c: shortest username and name accepted');
select lives_ok($$ select pg_temp.mk(repeat('b', 30), 'Valid Name') $$,
  'c: 30 character username accepted');

-- Badminton exception (contract 3.2)
select lives_ok(format('select pg_temp.mk(%L, %L)', u, 'Valid Name'),
  'badminton: username accepted: ' || u)
from unnest(array['badminton.sby', 'badminton.pgtap', 'bad.minton_1']) as u;

select lives_ok(format('select pg_temp.mk(%L, %L)', 'bm.name' || i, n),
  'badminton: display name accepted: ' || n)
from unnest(array['Klub Badminton', 'BADMINTON', 'Badminton Badminton'])
  with ordinality as t(n, i);

select throws_ok(format('select pg_temp.mk(%L, %L)', u, 'Valid Name'), '23514', null,
  'badminton: username rejected: ' || u)
from unnest(array[
  'badminton.admin', 'adminton', 'admbadmintonin', 'coach.badminton', 'cobadmintonach'
]) as u;

select throws_ok(format('select pg_temp.mk(%L, %L)', 'bm.reject', n), '23514', null,
  'badminton: display name rejected: ' || n)
from unnest(array[
  'Coach Badminton', 'Badminton Admin', 'Adminton', 'AdmBadmintonIn', 'adm badminton in'
]) as n;

---------------------------------------------------------------------------
-- d. is_username_available
---------------------------------------------------------------------------
set local role anon;
select is(public.is_username_available('Dina.Run '), false,
  'd: anon sees taken username regardless of case and spaces');
select is(public.is_username_available('nama.lain'), true, 'd: anon sees free username');

set local role authenticated;
select is(public.is_username_available('dina.run'), false, 'd: authenticated can call it');
reset role;

---------------------------------------------------------------------------
-- e. save_onboarding
---------------------------------------------------------------------------
select pg_temp.mk_user('{"username":"budi.gym","display_name":"Budi"}',
  '00000000-0000-0000-0000-00000000000b');

select pg_temp.claim('00000000-0000-0000-0000-00000000000b');
set local role authenticated;
select lives_ok($$
  select public.save_onboarding('bio B', '25_34', array['gym'], array['build_muscle'],
    array['strength'])
$$, 'e: user B saves');
reset role;
insert into snap values ('b', pg_temp.snapshot('00000000-0000-0000-0000-00000000000b'));

select pg_temp.claim('00000000-0000-0000-0000-00000000000a');
set local role authenticated;
select lives_ok($$
  select public.save_onboarding('  Pagi lari  ', '18_24', array['running', 'yoga', 'running'],
    array['race_prep', 'race_prep'], array['marathon', 'recovery', 'marathon'])
$$, 'e: user A saves with duplicates');
reset role;

select is(
  pg_temp.snapshot('00000000-0000-0000-0000-00000000000a')::jsonb,
  '{"bio":"Pagi lari","age":"18_24","sports":["running","yoga"],"goals":["race_prep"],
    "topics":["marathon","recovery"]}'::jsonb,
  'e: data stored, bio trimmed, duplicates removed');

set local role authenticated;
select lives_ok($$
  select public.save_onboarding('Bio baru', '35_44', array['cycling'],
    array['move_daily', 'sleep_better'], array['nutrition'])
$$, 'e: second call succeeds');
reset role;

select is(
  pg_temp.snapshot('00000000-0000-0000-0000-00000000000a')::jsonb,
  '{"bio":"Bio baru","age":"35_44","sports":["cycling"],"goals":["move_daily","sleep_better"],
    "topics":["nutrition"]}'::jsonb,
  'e: second call replaces content');

insert into snap values ('a', pg_temp.snapshot('00000000-0000-0000-0000-00000000000a'));

set local role authenticated;
select throws_ok($$
  select public.save_onboarding('berubah', '13_17', array['gym'], array['fly'], array['mobility'])
$$, '23514', null, 'e: invalid goal rejected');
select throws_ok($$
  select public.save_onboarding('berubah', '99', array['gym'], array['get_fitter'], null)
$$, '23514', null, 'e: invalid age range rejected');
select throws_ok($$
  select public.save_onboarding('berubah', '13_17', array['chess'], null, null)
$$, '23514', null, 'e: invalid sport rejected');
select throws_ok($$
  select public.save_onboarding('berubah', '13_17', array['gym'], null, array['gossip'])
$$, '23514', null, 'e: invalid topic rejected');
select throws_ok($$
  select public.save_onboarding(repeat('a', 151), '13_17', null, null, null)
$$, '23514', null, 'e: 151 character bio rejected');
select throws_ok($$
  select public.save_onboarding('berubah', '13_17', array[null]::text[], null, null)
$$, '23502', null, 'e: null array element rejected');
reset role;

select is(pg_temp.snapshot('00000000-0000-0000-0000-00000000000a'),
  (select value from snap where who = 'a'),
  'e: all of A data unchanged after failed saves');
select is(pg_temp.snapshot('00000000-0000-0000-0000-00000000000b'),
  (select value from snap where who = 'b'),
  'e: B rows untouched by A');

-- Signed-in role without a subject
select pg_temp.claim(null);
set local role authenticated;
select throws_ok($$ select public.save_onboarding('x', null, null, null, null) $$,
  '42501', null, 'e: authenticated without user id rejected');

set local role anon;
select throws_ok($$ select public.save_onboarding('x', null, null, null, null) $$,
  '42501', null, 'e: anon rejected');
reset role;

-- A forged user id in the claims must not help anon either.
select pg_temp.claim('00000000-0000-0000-0000-00000000000a');
set local role anon;
select throws_ok($$ select public.save_onboarding('x', null, null, null, null) $$,
  '42501', null, 'e: anon with a subject claim rejected');
reset role;

-- Empty answers are valid and clear the data.
select pg_temp.mk_user('{"username":"kosong","display_name":"Kosong"}',
  '00000000-0000-0000-0000-00000000000c');
select pg_temp.claim('00000000-0000-0000-0000-00000000000c');
set local role authenticated;
select public.save_onboarding('isi', '45_plus', array['gym'], array['get_fitter'],
  array['strength']);
select lives_ok($$ select public.save_onboarding('   ', null, '{}', null, '{}') $$,
  'e: empty answers accepted');
reset role;
select is(
  pg_temp.snapshot('00000000-0000-0000-0000-00000000000c')::jsonb,
  '{"bio":null,"age":null,"sports":null,"goals":null,"topics":null}'::jsonb,
  'e: empty answers stored as nothing');

---------------------------------------------------------------------------
-- f. What user B can read
---------------------------------------------------------------------------
select pg_temp.claim('00000000-0000-0000-0000-00000000000b');
set local role authenticated;

select is((select auth.uid()), '00000000-0000-0000-0000-00000000000b'::uuid,
  'f: acting as B');
select results_eq($$
  select username from public.profiles where id = '00000000-0000-0000-0000-00000000000a'
$$, $$ values ('dina.run') $$, 'f: B reads A profile');
select results_eq($$
  select sport from public.user_sports where user_id = '00000000-0000-0000-0000-00000000000a'
$$, $$ values ('cycling') $$, 'f: B reads A sports');
select is_empty($$
  select * from public.profile_private where user_id = '00000000-0000-0000-0000-00000000000a'
$$, 'f: B cannot read A age range');
select is_empty($$
  select * from public.user_goals where user_id = '00000000-0000-0000-0000-00000000000a'
$$, 'f: B cannot read A goals');
select is_empty($$
  select * from public.user_topics where user_id = '00000000-0000-0000-0000-00000000000a'
$$, 'f: B cannot read A topics');
select results_eq($$ select age_range from public.profile_private $$,
  $$ values ('25_34') $$, 'f: B reads only own age range');
select results_eq($$ select goal from public.user_goals $$,
  $$ values ('build_muscle') $$, 'f: B reads only own goals');
select results_eq($$ select topic from public.user_topics $$,
  $$ values ('strength') $$, 'f: B reads only own topics');
reset role;

---------------------------------------------------------------------------
-- g. Internal functions are not callable by clients
---------------------------------------------------------------------------
select ok(not has_function_privilege(r, f, 'execute'),
  'g: ' || r || ' cannot execute ' || f)
from unnest(array['anon', 'authenticated']) as r,
  unnest(array['public.has_reserved_word(text)', 'public.handle_new_user()']) as f
order by r, f;

set local role anon;
select throws_ok($$ select public.has_reserved_word('x') $$, '42501', null,
  'g: anon call to has_reserved_word fails');
select throws_ok($$ select public.handle_new_user() $$, '42501', null,
  'g: anon call to handle_new_user fails');
set local role authenticated;
select throws_ok($$ select public.has_reserved_word('x') $$, '42501', null,
  'g: authenticated call to has_reserved_word fails');
select throws_ok($$ select public.handle_new_user() $$, '42501', null,
  'g: authenticated call to handle_new_user fails');
reset role;

---------------------------------------------------------------------------
-- Criterion 4: user metadata is trusted only by the insert trigger
---------------------------------------------------------------------------
select results_eq($$
  select p.proname::text collate "default" from pg_proc p
  where p.pronamespace = 'public'::regnamespace
    and p.prosrc ~ '(raw_user_meta_data|user_metadata)'
$$, $$ values ('handle_new_user') $$, '4: only handle_new_user reads user metadata');
select is_empty($$
  select policyname from pg_policies
  where schemaname = 'public'
    and coalesce(qual, '') || coalesce(with_check, '') ~ '(meta_data|metadata|auth\.jwt)'
$$, '4: no policy reads user metadata');

---------------------------------------------------------------------------
-- h. Deleting the auth user removes everything
---------------------------------------------------------------------------
select lives_ok($$ delete from auth.users where id = '00000000-0000-0000-0000-00000000000a' $$,
  'h: delete auth user A');
select is((select count(*) from public.profiles
  where id = '00000000-0000-0000-0000-00000000000a'), 0::bigint, 'h: profile removed');
select is((select count(*) from public.profile_private
  where user_id = '00000000-0000-0000-0000-00000000000a'), 0::bigint, 'h: private row removed');
select is((select count(*) from public.user_sports
  where user_id = '00000000-0000-0000-0000-00000000000a'), 0::bigint, 'h: sports removed');
select is((select count(*) from public.user_goals
  where user_id = '00000000-0000-0000-0000-00000000000a'), 0::bigint, 'h: goals removed');
select is((select count(*) from public.user_topics
  where user_id = '00000000-0000-0000-0000-00000000000a'), 0::bigint, 'h: topics removed');
select is(pg_temp.snapshot('00000000-0000-0000-0000-00000000000b'),
  (select value from snap where who = 'b'), 'h: B data survives');

-- Any table added later without RLS fails here.
select is_empty(
  $$ select relname from pg_class
     where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and not relrowsecurity $$,
  'a: every table in public has RLS enabled');

-- Look-alike imitations of the account labels.
select ok(public.has_reserved_word(U&'\+000421\+00043e\+000430\+000441h Dina'), 'lookalike rejected: Cyrillic');
select ok(public.has_reserved_word(U&'\+00ff23\+00ff4f\+00ff41\+00ff43\+00ff48 Dina'), 'lookalike rejected: fullwidth');
select ok(public.has_reserved_word(U&'\+01d402\+01d428\+01d41a\+01d41c\+01d421'), 'lookalike rejected: mathematical');
select ok(public.has_reserved_word(U&'C\+0000f6ach'), 'lookalike rejected: accented');
select ok(public.has_reserved_word(U&'co\+00200bach'), 'lookalike rejected: zero-width');
select ok(public.has_reserved_word(U&'\+000391D\+00039c\+000399\+00039d'), 'lookalike rejected: Greek capitals');
select ok(public.has_reserved_word(U&'P\+000430rtner'), 'lookalike rejected: one Cyrillic letter');
select ok(public.has_reserved_word(U&'Off\+000131cial'), 'lookalike rejected: dotless i');
select ok(public.has_reserved_word(U&'Verif\+0000eded'), 'lookalike rejected: accented i');
select ok(not public.has_reserved_word(U&'Jos\+0000e9'), 'ordinary name 1 accepted');
select ok(not public.has_reserved_word(U&'Zo\+0000eb M\+0000fcller'), 'ordinary name 2 accepted');
select ok(not public.has_reserved_word(U&'Nguy\+001ec5n Th\+001ecb \+0000c1nh'), 'ordinary name 3 accepted');
select ok(not public.has_reserved_word(U&'\+000414\+00043c\+000438\+000442\+000440\+000438\+000439'), 'ordinary name 4 accepted');
select ok(not public.has_reserved_word(U&'\+000391\+0003bd\+0003b4\+0003c1\+0003ad\+0003b1\+0003c2'), 'ordinary name 5 accepted');
select ok(not public.has_reserved_word(U&'\+000645\+00062d\+000645\+00062f'), 'ordinary name 6 accepted');
select ok(not public.has_reserved_word(U&'\+007530\+004e2d'), 'ordinary name 7 accepted');
select ok(not public.has_reserved_word(U&'Adi Nugraha'), 'ordinary name 8 accepted');
select ok(not public.has_reserved_word(U&'Co\+000436ach'), 'ordinary name 9 accepted');
select throws_ok(
  $$ select pg_temp.mk('lookalike', U&'\+000421\+00043E\+000430\+000441h Dina') $$,
  '23514', null, 'lookalike display name cannot sign up');

select * from finish();
rollback;
