-- F3-4 acceptance criteria 10.1 (account labels, blocks, reports). Contract: docs/contracts/F3-4.md.
-- The local database holds seed and owner data, so every count is limited to the fixtures below.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(245);

create function pg_temp.ua() returns uuid language sql as $$ select 'a3400000-0000-4000-a000-00000000000a'::uuid $$;
create function pg_temp.ub() returns uuid language sql as $$ select 'b3400000-0000-4000-a000-00000000000b'::uuid $$;
create function pg_temp.uc() returns uuid language sql as $$ select 'c3400000-0000-4000-a000-00000000000c'::uuid $$;
create function pg_temp.ud() returns uuid language sql as $$ select 'd3400000-0000-4000-a000-00000000000d'::uuid $$;
-- Fixed content ids. Posts: A 1,2; B 11,12; C 21 and 301..322. Stories: A 101, 109 (expired); B 111.
-- Replies: A 201 (on C's post), 202 (on B's post); B 211 (on C's post), 212 (on A's post).
create function pg_temp.id(n int) returns uuid language sql as $$
  select ('f3400000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid
$$;
-- Media path inside a user's folder.
create function pg_temp.path(uid uuid, n text) returns text language sql as $$ select uid::text || '/' || n $$;

create function pg_temp.mk(uid uuid, uname text) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  values (uid, uid::text || '@pgtap.invalid',
    jsonb_build_object('username', uname, 'display_name', uname))
$$;

-- Acts as a signed-in user until "reset role".
create function pg_temp.act(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid::text, true),
    set_config('request.jwt.claims',
      json_build_object('sub', uid, 'role', 'authenticated')::text, true),
    set_config('role', 'authenticated', true)
$$;

-- Files a report through the client-writable columns.
create function pg_temp.report(kind text, target uuid, why text default 'spam') returns void language sql as $$
  insert into public.reports (target_kind, target_id, reason) values (kind, target, why)
$$;

-- Number of rows the caller can delete from a user's blocks.
create function pg_temp.unblock(uid uuid) returns bigint language plpgsql as $$
declare n bigint;
begin
  with d as (delete from public.blocks where blocked_id = uid returning 1) select count(*) into n from d;
  return n;
end $$;

create function pg_temp.seen(p_name text) returns bigint language sql as $$
  select count(*) from storage.objects where bucket_id = 'media' and name = p_name
$$;

-- Every read and write path from "me" to "other" is closed (contract 3.5).
create function pg_temp.closed(tag text, me uuid, other uuid, o_post int, o_story int)
returns setof text language plpgsql as $$
begin
  perform pg_temp.act(me);
  return next is((select count(*) from public.posts where author_id = other), 0::bigint, tag || ' no posts');
  return next is((select count(*) from public.post_list where author_id = other), 0::bigint, tag || ' no post_list rows');
  return next is((select count(*) from public.replies where author_id = other
    and id in (pg_temp.id(201), pg_temp.id(202), pg_temp.id(211), pg_temp.id(212))), 0::bigint,
    tag || ' no replies (also under C''s and own post)');
  return next is((select count(*) from public.stories where author_id = other), 0::bigint, tag || ' no stories');
  return next is((select count(*) from public.story_list where author_id = other), 0::bigint, tag || ' no story_list rows');
  return next throws_ok(format('insert into public.replies (post_id, text) values (%L, %L)', pg_temp.id(o_post), 'x'),
    '42501', null, tag || ' cannot reply');
  return next throws_ok(format('insert into public.likes (post_id) values (%L)', pg_temp.id(o_post)),
    '42501', null, tag || ' cannot like');
  return next throws_ok(format('insert into public.follows (followee_id) values (%L)', other),
    '42501', null, tag || ' cannot follow');
  return next throws_ok(format('insert into public.story_views (story_id) values (%L)', pg_temp.id(o_story)),
    '42501', null, tag || ' cannot mark the story seen');
  return next throws_ok(format('insert into public.story_replies (story_id, text) values (%L, %L)', pg_temp.id(o_story), 'x'),
    '42501', null, tag || ' cannot reply to the story');
  return next is((select count(*) from public.posts where id = pg_temp.id(21)), 1::bigint,
    tag || ' still sees C (control)');
  reset role;
end $$;

-- The same paths are open. Writes to o_post must not exist yet.
create function pg_temp.opened(tag text, me uuid, other uuid, o_post int, o_story int)
returns setof text language plpgsql as $$
begin
  perform pg_temp.act(me);
  return next is((select count(*) from public.posts where author_id = other), 2::bigint, tag || ' posts visible');
  return next is((select count(*) from public.post_list where author_id = other), 2::bigint, tag || ' post_list visible');
  return next is((select count(*) from public.replies where author_id = other
    and id in (pg_temp.id(201), pg_temp.id(202), pg_temp.id(211), pg_temp.id(212))), 2::bigint,
    tag || ' replies visible');
  return next is((select count(*) from public.stories where author_id = other), 1::bigint, tag || ' story visible');
  return next is((select count(*) from public.story_list where author_id = other), 1::bigint, tag || ' story_list visible');
  return next lives_ok(format('insert into public.replies (post_id, text) values (%L, %L)', pg_temp.id(o_post), 'again'),
    tag || ' can reply');
  return next lives_ok(format('insert into public.likes (post_id) values (%L)', pg_temp.id(o_post)), tag || ' can like');
  return next lives_ok(format('insert into public.follows (followee_id) values (%L)', other), tag || ' can follow');
  return next lives_ok(format('insert into public.story_views (story_id) values (%L)', pg_temp.id(o_story)),
    tag || ' can mark the story seen');
  return next lives_ok(format('insert into public.story_replies (story_id, text) values (%L, %L)', pg_temp.id(o_story), 'again ' || tag),
    tag || ' can reply to the story');
  reset role;
end $$;

select pg_temp.mk(pg_temp.ua(), 'safe.a');
select pg_temp.mk(pg_temp.ub(), 'safe.b');
select pg_temp.mk(pg_temp.uc(), 'safe.c');
select pg_temp.mk(pg_temp.ud(), 'safe.d');
insert into public.user_sports (user_id, sport) values
  (pg_temp.ua(), 'running'), (pg_temp.ub(), 'yoga');

insert into public.posts (id, author_id, text, media_kind, media_path, thumb_path, media_width, media_height) values
  (pg_temp.id(1), pg_temp.ua(), 'a1', 'video', pg_temp.path(pg_temp.ua(), 'm.mp4'), pg_temp.path(pg_temp.ua(), 'm_t.jpg'), null, null),
  (pg_temp.id(2), pg_temp.ua(), 'a2', null, null, null, null, null),
  (pg_temp.id(11), pg_temp.ub(), 'b1', 'photo', pg_temp.path(pg_temp.ub(), 'p.jpg'), null, 1, 1),
  (pg_temp.id(12), pg_temp.ub(), 'b2', null, null, null, null, null),
  (pg_temp.id(21), pg_temp.uc(), 'c1', null, null, null, null, null);
insert into public.posts (id, author_id, text)
  select pg_temp.id(n), pg_temp.uc(), 'limit ' || n from generate_series(301, 322) n;
insert into public.stories (id, author_id, text, media_kind, media_path, thumb_path) values
  (pg_temp.id(101), pg_temp.ua(), 'sa', 'video', pg_temp.path(pg_temp.ua(), 's.mp4'), pg_temp.path(pg_temp.ua(), 's_t.jpg'));
insert into public.stories (id, author_id, text) values
  (pg_temp.id(109), pg_temp.ua(), 'sa old'),
  (pg_temp.id(111), pg_temp.ub(), 'sb');
update public.stories set created_at = created_at - interval '25 hours',
  expires_at = expires_at - interval '25 hours' where id = pg_temp.id(109);
insert into public.replies (id, post_id, author_id, text) values
  (pg_temp.id(201), pg_temp.id(21), pg_temp.ua(), 'a on c'),
  (pg_temp.id(202), pg_temp.id(11), pg_temp.ua(), 'a on b'),
  (pg_temp.id(211), pg_temp.id(21), pg_temp.ub(), 'b on c'),
  (pg_temp.id(212), pg_temp.id(1), pg_temp.ub(), 'b on a');
insert into storage.objects (bucket_id, name)
  select 'media', pg_temp.path(u, n) from (values
    (pg_temp.ua(), 'm.mp4'), (pg_temp.ua(), 'm_t.jpg'), (pg_temp.ua(), 's.mp4'), (pg_temp.ua(), 's_t.jpg'),
    (pg_temp.ub(), 'p.jpg')) as v(u, n);

create temp table media_of_a (name text);
insert into media_of_a select pg_temp.path(pg_temp.ua(), n) from unnest(array['m.mp4', 'm_t.jpg', 's.mp4', 's_t.jpg']) n;
grant select on media_of_a to authenticated;

---------------------------------------------------------------------------
-- 1. RLS and privileges
---------------------------------------------------------------------------
select ok(c.relrowsecurity, '1: RLS enabled on ' || c.relname)
from pg_class c where c.oid in ('public.account_labels'::regclass, 'public.blocks'::regclass, 'public.reports'::regclass)
order by c.relname;

select ok(
  not has_table_privilege('anon', t, 'select, insert, update, delete, truncate, references, trigger')
  and not has_any_column_privilege('anon', t, 'select, insert, update, references'),
  '1: anon has no privilege on ' || t)
from unnest(array['public.account_labels', 'public.blocks', 'public.reports']) t;

-- The exact set of table-level privileges and of insertable columns for authenticated.
select is(
  (select coalesce(array_agg(p order by p), '{}') from unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
    where has_table_privilege('authenticated', v.t, p)),
  v.privs, '1: authenticated table privileges on ' || v.t)
from (values
  ('public.account_labels', array['select']),
  ('public.blocks', array['delete', 'select']),
  ('public.reports', '{}'::text[])) as v(t, privs);

select is(
  (select coalesce(array_agg(a.attname::text order by a.attname), '{}') from pg_attribute a
    where a.attrelid = v.t::regclass and a.attnum > 0 and not a.attisdropped
      and has_column_privilege('authenticated', v.t, a.attname::text, p.p)),
  case when p.p = 'insert' then v.ins else v.other end,
  '1: authenticated ' || p.p || ' columns on ' || v.t)
from (values
  ('public.account_labels', '{}'::text[], '{}'::text[]),
  ('public.blocks', array['blocked_id'], '{}'::text[]),
  ('public.reports', array['reason', 'target_id', 'target_kind'], '{}'::text[])) as v(t, ins, other),
  (values ('insert'), ('update')) as p(p)
order by v.t, p.p;

select ok(not has_any_column_privilege('authenticated', 'public.reports', 'select'),
  '1: authenticated cannot select any column of reports');

---------------------------------------------------------------------------
-- 3. Definer functions and private helpers
---------------------------------------------------------------------------
select is(
  (select array_agg(p.proname::text order by p.proname::text collate "C") from pg_proc p
    where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'execute')),
  array['blocked_between', 'delete_my_account', 'has_blocked', 'health_access', 'hidden_reportable', 'is_username_available', 'mark_notifications_read', 'media_referenced', 'my_streak', 'received_reportable',
    'save_onboarding', 'update_profile'],
  '3: definer functions executable by authenticated are exactly the expected list');
select ok(p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'],
  '3: ' || p.proname || ' is definer, stable, with empty search_path')
from pg_proc p where p.pronamespace = 'private'::regnamespace and p.proname in ('blocked_between', 'has_blocked')
order by p.proname;
select ok(not has_function_privilege(r, f, 'execute'), '3: ' || r || ' cannot execute ' || f)
from unnest(array['anon', 'authenticated']) r,
  unnest(array['private.on_block()', 'private.prepare_report()']) f order by r, f;
select ok(not has_function_privilege('anon', f, 'execute'), '3: anon cannot execute ' || f)
from unnest(array['private.blocked_between(uuid,uuid)', 'private.has_blocked(uuid,uuid)']) f;

---------------------------------------------------------------------------
-- 2. Labels are written by the admin only
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select throws_ok(format('insert into public.account_labels (user_id, label) values (%L, %L)', pg_temp.ua(), 'coach'),
  '42501', null, '2: A cannot label self');
select throws_ok(format('insert into public.account_labels (user_id, label) values (%L, %L)', pg_temp.ub(), 'coach'),
  '42501', null, '2: A cannot label B');
reset role;
select lives_ok(format($$ insert into public.account_labels (user_id, label) values (%L, 'partner'), (%L, 'coach') $$,
  pg_temp.ua(), pg_temp.ua()), '2: postgres can label A');
select throws_ok(format('insert into public.account_labels (user_id, label) values (%L, %L)', pg_temp.ua(), 'admin'),
  '23514', null, '2: label admin rejected');
select throws_ok(format('insert into public.account_labels (user_id, label) values (%L, %L)', pg_temp.ua(), 'coach'),
  '23505', null, '2: same label twice rejected');
select pg_temp.act(pg_temp.ua());
select throws_ok($$ update public.account_labels set label = 'partner' $$, '42501', null, '2: A cannot update labels');
select throws_ok($$ delete from public.account_labels $$, '42501', null, '2: A cannot delete labels');
select throws_ok(format($$ insert into public.account_labels (user_id, label) values (%L, 'coach')
  on conflict (user_id, label) do update set label = 'partner' $$, pg_temp.ua()), '42501', null, '2: A cannot upsert labels');
reset role;
set local role anon;
select throws_ok($$ select * from public.account_labels $$, '42501', null, '2: anon cannot read labels');
select throws_ok($$ select * from public.blocks $$, '42501', null, '1: anon cannot read blocks');
select throws_ok($$ select * from public.reports $$, '42501', null, '1: anon cannot read reports');
select throws_ok($$ select pg_temp.report('post', pg_temp.id(1)) $$, '42501', null, '1: anon cannot report');
reset role;

select pg_temp.act(pg_temp.ub());
select is((select array_agg(label order by label) from public.account_labels where user_id = pg_temp.ua()),
  array['coach', 'partner'], '2: B reads A''s labels');
select is((select author_labels from public.post_list where id = pg_temp.id(1)), array['coach', 'partner'],
  '2: post_list.author_labels of A');
select is((select author_labels from public.post_list where id = pg_temp.id(11)), '{}'::text[],
  '2: post_list.author_labels of B is empty');
select is((select author_labels from public.story_list where id = pg_temp.id(101)), array['coach', 'partner'],
  '2: story_list.author_labels of A');
select is((select author_labels from public.story_list where id = pg_temp.id(111)), '{}'::text[],
  '2: story_list.author_labels of B is empty');
reset role;
select ok('security_invoker=true' = any (c.reloptions), '2: ' || c.relname || ' is still security_invoker')
from pg_class c where c.oid in ('public.post_list'::regclass, 'public.story_list'::regclass) order by c.relname;
-- B gets a label too, so that "A still sees B's labels" is meaningful later.
insert into public.account_labels (user_id, label) values (pg_temp.ub(), 'partner');

---------------------------------------------------------------------------
-- Interactions made before any block
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
insert into public.follows (followee_id) values (pg_temp.ub()), (pg_temp.uc());
insert into public.story_replies (story_id, text) values (pg_temp.id(111), 'from a');
reset role;
select pg_temp.act(pg_temp.ub());
insert into public.follows (followee_id) values (pg_temp.ua());
insert into public.likes (post_id) values (pg_temp.id(1));
insert into public.story_replies (story_id, text) values (pg_temp.id(101), 'from b');
reset role;
select pg_temp.act(pg_temp.uc());
insert into public.follows (followee_id) values (pg_temp.ua());
reset role;

---------------------------------------------------------------------------
-- 10. Reports (before any block)
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select lives_ok($$ select pg_temp.report('post', pg_temp.id(1)) $$, '10: B reports A''s post');
select lives_ok($$ select pg_temp.report('reply', pg_temp.id(201), 'harassment') $$, '10: B reports A''s reply');
select lives_ok($$ select pg_temp.report('story', pg_temp.id(101), 'sexual') $$, '10: B reports A''s story');
reset role;
select is((select count(*) from public.reports where reporter_id = pg_temp.ub() and target_user_id = pg_temp.ua()
  and status = 'open' and handled_at is null), 3::bigint, '10: reporter, owner, status and handled_at set by the server');

select pg_temp.act(pg_temp.ub());
select throws_ok(format('insert into public.reports (target_kind, target_id, reason, %I) values (%L, %L, %L, %L)',
    v.col, 'post', pg_temp.id(2), 'spam', v.val),
  '42501', null, '10: client cannot set ' || v.col)
from (values ('status', 'dismissed'), ('target_user_id', pg_temp.uc()::text), ('reporter_id', pg_temp.uc()::text),
  ('handled_at', '2026-01-01'), ('created_at', '2020-01-01'), ('id', pg_temp.id(999)::text)) as v(col, val);
select throws_ok($$ select pg_temp.report('post', pg_temp.id(1), 'other') $$, '23505', null, '10: second report of the post');
select throws_ok($$ select pg_temp.report('reply', pg_temp.id(201)) $$, '23505', null, '10: second report of the reply');
select throws_ok($$ select pg_temp.report('story', pg_temp.id(101)) $$, '23505', null, '10: second report of the story');
select throws_ok($$ select pg_temp.report('post', pg_temp.id(2), 'boring') $$, '23514', null, '10: unknown reason');
select throws_ok($$ select pg_temp.report('account', pg_temp.id(2)) $$, '23514', null, '10: unknown kind (approved: 23514)');
select throws_ok($$ select pg_temp.report(null, pg_temp.id(2)) $$, '42501', null, '10: null kind');
select throws_ok($$ select pg_temp.report('post', null) $$, '42501', null, '10: null target id');
select throws_ok($$ select pg_temp.report('post', pg_temp.id(2), null) $$, '23502', null, '10: null reason');
select throws_ok($$ select pg_temp.report('post', pg_temp.id(11)) $$, '23514', null, '10: own post');
select throws_ok($$ select pg_temp.report('reply', pg_temp.id(211)) $$, '23514', null, '10: own reply');
select throws_ok($$ select pg_temp.report('story', pg_temp.id(111)) $$, '23514', null, '10: own story');
select throws_ok(format('select pg_temp.report(%L, %L)', k, pg_temp.id(999)), '42501', null, '10: missing ' || k)
from unnest(array['post', 'reply', 'story']) k;
select throws_ok($$ select pg_temp.report('post', pg_temp.id(101)) $$, '42501', null, '10: story id reported as post');
select throws_ok($$ select pg_temp.report('story', pg_temp.id(109)) $$, '42501', null, '10: expired story');
select throws_ok($$ select * from public.reports $$, '42501', null, '10: reporter cannot read reports');
select throws_ok($$ insert into public.reports (target_kind, target_id, reason)
  values ('post', pg_temp.id(2), 'spam') returning id $$, '42501', null, '10: insert returning denied');
select throws_ok($$ update public.reports set status = 'dismissed' $$, '42501', null, '10: reporter cannot update reports');
select throws_ok($$ delete from public.reports $$, '42501', null, '10: reporter cannot delete reports');
reset role;
select pg_temp.act(pg_temp.ua());
select throws_ok($$ select * from public.reports $$, '42501', null, '10: reported user cannot read reports');
reset role;

-- The trigger overrides server-owned columns even for postgres (approved deviation).
select pg_temp.act(pg_temp.uc());
reset role;
insert into public.reports (id, reporter_id, target_kind, target_id, target_user_id, reason, status, handled_at)
  values (pg_temp.id(900), pg_temp.ud(), 'post', pg_temp.id(1), pg_temp.ud(), 'spam', 'dismissed', now());
select is((select row(reporter_id, target_user_id, status, handled_at)::text from public.reports where id = pg_temp.id(900)),
  row(pg_temp.uc(), pg_temp.ua(), 'open'::text, null::timestamptz)::text,
  '10: trigger overwrites reporter_id, owner, status and handled_at for postgres too');

-- Daily limit, measured with D.
select pg_temp.act(pg_temp.ud());
select throws_ok($$ insert into public.reports (target_kind, target_id, reason)
  select 'post', pg_temp.id(n), 'spam' from generate_series(301, 321) n $$,
  '54000', 'report_limit', '10: one bulk insert of 21 rows hits the limit');
select lives_ok($$ do $do$ begin
  for n in 301..320 loop perform pg_temp.report('post', pg_temp.id(n)); end loop;
end $do$ $$, '10: 20 reports in 24 hours accepted');
select throws_ok($$ select pg_temp.report('post', pg_temp.id(321)) $$, '54000', 'report_limit', '10: report 21 rejected');
reset role;
select is((select count(*) from public.reports where reporter_id = pg_temp.ud()), 20::bigint, '10: exactly 20 rows stored');
update public.reports set created_at = now() - interval '23 hours'
  where reporter_id = pg_temp.ud() and target_id = pg_temp.id(301);
select pg_temp.act(pg_temp.ud());
select throws_ok($$ select pg_temp.report('post', pg_temp.id(321)) $$, '54000', null, '10: a 23 hour old row still counts');
reset role;
update public.reports set created_at = now() - interval '25 hours'
  where reporter_id = pg_temp.ud() and target_id = pg_temp.id(301);
select pg_temp.act(pg_temp.ud());
select lives_ok($$ select pg_temp.report('post', pg_temp.id(321)) $$, '10: a 25 hour old row is not counted');
select throws_ok($$ select pg_temp.report('post', pg_temp.id(322)) $$, '54000', null, '10: limit reached again');
reset role;
select pg_temp.act(pg_temp.uc());
select lives_ok($$ select pg_temp.report('post', pg_temp.id(2)) $$, '10: the limit is per account');
reset role;

---------------------------------------------------------------------------
-- 12. Storage, before the block (control)
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(name), 1::bigint, '12: B sees A''s object before the block: ' || split_part(name, '/', 2))
from media_of_a order by name;
reset role;
select pg_temp.act(pg_temp.ua());
select is(pg_temp.seen(pg_temp.path(pg_temp.ub(), 'p.jpg')), 1::bigint, '12: A sees B''s object before the block');
reset role;

---------------------------------------------------------------------------
-- 4. A blocks B
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select lives_ok(format('insert into public.blocks (blocked_id) values (%L)', pg_temp.ub()), '4: A blocks B');
select is((select blocker_id from public.blocks where blocked_id = pg_temp.ub()), pg_temp.ua(), '4: blocker_id is A');
select throws_ok(format('insert into public.blocks (blocker_id, blocked_id) values (%L, %L)', pg_temp.ua(), pg_temp.uc()),
  '42501', null, '4: client cannot send blocker_id');
select throws_ok(format('insert into public.blocks (blocked_id, created_at) values (%L, now())', pg_temp.uc()),
  '42501', null, '4: client cannot send created_at');
select throws_ok(format('insert into public.blocks (blocked_id) values (%L)', pg_temp.ub()),
  '23505', null, '4: blocking twice');
select throws_ok(format('insert into public.blocks (blocked_id) values (%L)', pg_temp.ua()),
  '23514', null, '4: A cannot block A');
select throws_ok(format('insert into public.blocks (blocked_id) values (%L)', pg_temp.id(999)),
  '23503', null, '4: blocking a missing user');
select throws_ok($$ update public.blocks set blocked_id = blocked_id $$, '42501', null, '4: blocks cannot be updated');
reset role;
set local role anon;
select throws_ok(format('insert into public.blocks (blocked_id) values (%L)', pg_temp.ub()),
  '42501', null, '4: anon cannot block');
reset role;
select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.blocks where blocker_id = pg_temp.ua()), 0::bigint, '4: B does not see the row');
select is(pg_temp.unblock(pg_temp.ub()), 0::bigint, '4: B cannot delete the row');
reset role;
select pg_temp.act(pg_temp.uc());
select is((select count(*) from public.blocks where blocker_id = pg_temp.ua()), 0::bigint, '4: C does not see the row');
select is(pg_temp.unblock(pg_temp.ub()), 0::bigint, '4: C cannot delete the row');
reset role;
select is((select count(*) from public.blocks where blocker_id = pg_temp.ua() and blocked_id = pg_temp.ub()),
  1::bigint, '4: the row is still there');

---------------------------------------------------------------------------
-- 5. Every path is closed both ways
---------------------------------------------------------------------------
select * from pg_temp.closed('5: B to A:', pg_temp.ub(), pg_temp.ua(), 2, 101);
select * from pg_temp.closed('5: A to B:', pg_temp.ua(), pg_temp.ub(), 12, 111);

select pg_temp.act(pg_temp.uc());
select is((select count(*) from public.posts where author_id in (pg_temp.ua(), pg_temp.ub())), 4::bigint,
  '5: C still sees posts of A and B');
select is((select count(*) from public.replies where id in (pg_temp.id(201), pg_temp.id(211))), 2::bigint,
  '5: C still sees both replies');
reset role;

---------------------------------------------------------------------------
-- 6. Follows removed by the block
---------------------------------------------------------------------------
select is((select count(*) from public.follows where (follower_id, followee_id) in
  ((pg_temp.ua(), pg_temp.ub()), (pg_temp.ub(), pg_temp.ua()))), 0::bigint, '6: A to B and B to A removed');
select is((select count(*) from public.follows where (follower_id, followee_id) in
  ((pg_temp.uc(), pg_temp.ua()), (pg_temp.ua(), pg_temp.uc()))), 2::bigint, '6: follows with C stay');
-- As postgres RLS does not apply, so only the follows_check_block trigger can refuse this.
select throws_ok(format('insert into public.follows (follower_id, followee_id) values (%L, %L)', pg_temp.ub(), pg_temp.ua()),
  '42501', 'follow_blocked', '6: trigger follows_check_block refuses a follow while blocked, even as postgres');

---------------------------------------------------------------------------
-- 7. Old story replies
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select is((select count(*) from public.story_replies where story_id in (pg_temp.id(101), pg_temp.id(111))), 0::bigint,
  '7: A sees no story replies between A and B');
reset role;
select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.story_replies where story_id in (pg_temp.id(101), pg_temp.id(111))), 0::bigint,
  '7: B sees no story replies between A and B');
reset role;
select is((select count(*) from public.story_replies where story_id in (pg_temp.id(101), pg_temp.id(111))), 2::bigint,
  '7: the rows are kept');

---------------------------------------------------------------------------
-- 8. Profiles, sports, labels
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.profiles where id = pg_temp.ua()), 0::bigint, '8: B does not see A''s profile');
select is((select count(*) from public.user_sports where user_id = pg_temp.ua()), 0::bigint, '8: B does not see A''s sports');
select is((select count(*) from public.account_labels where user_id = pg_temp.ua()), 0::bigint, '8: B does not see A''s labels');
select is(public.is_username_available('safe.a'), false, '8: A''s username stays taken for B');
select is((select count(*) from public.profiles where id = pg_temp.ub()), 1::bigint, '8: B still sees own profile');
reset role;
select pg_temp.act(pg_temp.ua());
select is((select username from public.profiles where id = pg_temp.ub()), 'safe.b', '8: A still sees B''s profile');
select is((select p.username from public.blocks b join public.profiles p on p.id = b.blocked_id
  where b.blocked_id = pg_temp.ub()), 'safe.b', '8: A''s block list resolves B''s username');
select is((select count(*) from public.user_sports where user_id = pg_temp.ub()), 1::bigint, '8: A still sees B''s sports');
select is((select count(*) from public.account_labels where user_id = pg_temp.ub()), 1::bigint, '8: A still sees B''s labels');
reset role;
select pg_temp.act(pg_temp.uc());
select is((select count(*) from public.profiles where id in (pg_temp.ua(), pg_temp.ub())), 2::bigint,
  '8: C sees both profiles');
reset role;

---------------------------------------------------------------------------
-- 9. Old likes and replies are kept
---------------------------------------------------------------------------
select is((select like_count from public.posts where id = pg_temp.id(1)), 1, '9: like_count unchanged');
select is((select reply_count from public.posts where id = pg_temp.id(1)), 1, '9: reply_count unchanged');
select is((select count(*) from public.likes where post_id = pg_temp.id(1) and user_id = pg_temp.ub()), 1::bigint,
  '9: B''s like row kept');
select pg_temp.act(pg_temp.ua());
select is((select like_count from public.post_list where id = pg_temp.id(1)), 1, '9: A still reads like_count 1');
select is((select count(*) from public.replies where id = pg_temp.id(212)), 0::bigint, '9: B''s reply hidden from A');
reset role;

---------------------------------------------------------------------------
-- 10. Content hidden by a block cannot be reported, in either direction
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select throws_ok($$ select pg_temp.report('post', pg_temp.id(2)) $$, '42501', null, '10: blocked B cannot report A''s post');
select throws_ok($$ select pg_temp.report('reply', pg_temp.id(202)) $$, '42501', null, '10: blocked B cannot report A''s reply');
select throws_ok($$ select pg_temp.report('story', pg_temp.id(101)) $$, '42501', null, '10: blocked B cannot report A''s story');
reset role;
select pg_temp.act(pg_temp.ua());
select throws_ok($$ select pg_temp.report('post', pg_temp.id(12)) $$, '42501', null, '10: A cannot report blocked B''s post');
reset role;

---------------------------------------------------------------------------
-- 12. Storage while blocked
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(name), 0::bigint, '12: blocked B does not see A''s object: ' || split_part(name, '/', 2))
from media_of_a order by name;
reset role;
select pg_temp.act(pg_temp.ua());
select is(pg_temp.seen(pg_temp.path(pg_temp.ub(), 'p.jpg')), 0::bigint, '12: A does not see blocked B''s object');
select is(pg_temp.seen(pg_temp.path(pg_temp.ua(), 'm.mp4')), 1::bigint, '12: A still sees own object');
reset role;
select pg_temp.act(pg_temp.uc());
select is((select count(*) from storage.objects where bucket_id = 'media' and name in (select name from media_of_a)),
  4::bigint, '12: C sees A''s objects');
reset role;

---------------------------------------------------------------------------
-- 6, 7, 12. Unblocking
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select is(pg_temp.unblock(pg_temp.ub()), 1::bigint, '4: A can unblock');
reset role;
select is((select count(*) from public.follows where (follower_id, followee_id) in
  ((pg_temp.ua(), pg_temp.ub()), (pg_temp.ub(), pg_temp.ua()))), 0::bigint, '6: unblocking does not restore follows');
select pg_temp.act(pg_temp.ua());
select is((select count(*) from public.story_replies where story_id in (pg_temp.id(101), pg_temp.id(111))), 2::bigint,
  '7: A sees the old story replies again');
reset role;
select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.story_replies where story_id in (pg_temp.id(101), pg_temp.id(111))), 2::bigint,
  '7: B sees the old story replies again');
select is((select count(*) from public.profiles where id = pg_temp.ua()), 1::bigint, '8: B sees A''s profile again');
select is((select count(*) from public.user_sports where user_id = pg_temp.ua()), 1::bigint, '8: B sees A''s sports again');
select is((select count(*) from public.account_labels where user_id = pg_temp.ua()), 2::bigint, '8: B sees A''s labels again');
select is(pg_temp.seen(name), 1::bigint, '12: B sees A''s object again: ' || split_part(name, '/', 2))
from media_of_a order by name;
reset role;
select * from pg_temp.opened('6: B to A:', pg_temp.ub(), pg_temp.ua(), 2, 101);
select * from pg_temp.opened('6: A to B:', pg_temp.ua(), pg_temp.ub(), 12, 111);

---------------------------------------------------------------------------
-- Mutual block (approved deviation): both see the profile, everything else stays hidden
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
insert into public.blocks (blocked_id) values (pg_temp.ub());
reset role;
select pg_temp.act(pg_temp.ub());
select lives_ok(format('insert into public.blocks (blocked_id) values (%L)', pg_temp.ua()), 'mutual: B can block A back');
select is((select count(*) from public.blocks where blocker_id in (pg_temp.ua(), pg_temp.ub())), 1::bigint,
  'mutual: B sees only own block row');
reset role;

select * from pg_temp.closed('mutual: B to A:', pg_temp.ub(), pg_temp.ua(), 2, 101);
select * from pg_temp.closed('mutual: A to B:', pg_temp.ua(), pg_temp.ub(), 12, 111);

select pg_temp.act(pg_temp.ua());
select is((select username from public.profiles where id = pg_temp.ub()), 'safe.b', 'mutual: A sees B''s profile');
select is((select count(*) from public.user_sports where user_id = pg_temp.ub()), 0::bigint, 'mutual: A does not see B''s sports');
select is((select count(*) from public.account_labels where user_id = pg_temp.ub()), 0::bigint, 'mutual: A does not see B''s labels');
select is((select count(*) from public.story_replies where story_id in (pg_temp.id(101), pg_temp.id(111))), 0::bigint,
  'mutual: A sees no story replies');
select is(pg_temp.seen(pg_temp.path(pg_temp.ub(), 'p.jpg')), 0::bigint, 'mutual: A does not see B''s media');
reset role;
select pg_temp.act(pg_temp.ub());
select is((select username from public.profiles where id = pg_temp.ua()), 'safe.a', 'mutual: B sees A''s profile');
select is((select count(*) from public.user_sports where user_id = pg_temp.ua()), 0::bigint, 'mutual: B does not see A''s sports');
select is((select count(*) from public.account_labels where user_id = pg_temp.ua()), 0::bigint, 'mutual: B does not see A''s labels');
select is((select count(*) from public.story_replies where story_id in (pg_temp.id(101), pg_temp.id(111))), 0::bigint,
  'mutual: B sees no story replies');
select is(pg_temp.seen(pg_temp.path(pg_temp.ua(), 'm.mp4')), 0::bigint, 'mutual: B does not see A''s media');
reset role;

-- A unblocks, B's block remains: content stays hidden and A loses B's profile.
select pg_temp.act(pg_temp.ua());
select is(pg_temp.unblock(pg_temp.ub()), 1::bigint, 'mutual: A removes own block only');
select is((select count(*) from public.posts where author_id = pg_temp.ub()), 0::bigint, 'mutual: B''s posts stay hidden from A');
select is((select count(*) from public.profiles where id = pg_temp.ub()), 0::bigint, 'mutual: A no longer sees B''s profile');
reset role;
select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.posts where author_id = pg_temp.ua()), 0::bigint, 'mutual: A''s posts stay hidden from B');
select is((select count(*) from public.profiles where id = pg_temp.ua()), 1::bigint, 'mutual: B (still blocking) sees A''s profile');
reset role;

---------------------------------------------------------------------------
-- 11. Admin queue, and reports outliving content and accounts
---------------------------------------------------------------------------
select ok(not has_table_privilege(r, 'private.report_queue', 'select, insert, update, delete')
  and not has_any_column_privilege(r, 'private.report_queue', 'select'),
  '11: ' || r || ' has no privilege on report_queue')
from unnest(array['anon', 'authenticated']) r;
select pg_temp.act(pg_temp.ua());
select throws_ok($$ select * from private.report_queue $$, '42501', null, '11: authenticated cannot read report_queue');
reset role;
set local role anon;
select throws_ok($$ select * from private.report_queue $$, '42501', null, '11: anon cannot read report_queue');
reset role;

-- A's post was reported by B and by C; the reply and the story by B only.
select is((select count(*) from private.report_queue
  where target_id in (pg_temp.id(1), pg_temp.id(201), pg_temp.id(101))), 4::bigint, '11: queue holds the four reports');
select is((select array_agg(distinct report_count) from private.report_queue where target_id = pg_temp.id(1)),
  array[2::bigint], '11: the post has 2 reports');
select is((select array_agg(report_count) from private.report_queue
  where target_id in (pg_temp.id(1), pg_temp.id(201), pg_temp.id(101))), array[2, 2, 1, 1]::bigint[],
  '11: queue ordered by report count');
select is((select row(reporter_username, target_username, text, media_path, thumb_path)::text
  from private.report_queue where target_id = pg_temp.id(101)),
  row('safe.b'::text, 'safe.a'::text, 'sa'::text, pg_temp.path(pg_temp.ua(), 's.mp4'), pg_temp.path(pg_temp.ua(), 's_t.jpg'))::text,
  '11: queue joins usernames, text and media of the story');
select is((select row(reporter_username, target_username, text, media_path)::text
  from private.report_queue where target_id = pg_temp.id(201)),
  row('safe.b'::text, 'safe.a'::text, 'a on c'::text, null::text)::text, '11: queue joins the reply text');
select throws_ok($$ update public.reports set status = 'closed' where target_id = pg_temp.id(101) $$,
  '23514', null, '11: unknown status rejected');
update public.reports set status = 'dismissed', handled_at = now() where target_id = pg_temp.id(101);
select is((select count(*) from private.report_queue where target_id = pg_temp.id(101)), 0::bigint,
  '11: handled reports leave the queue');

delete from public.posts where id = pg_temp.id(1);
select is((select count(*) from public.reports where target_id = pg_temp.id(1)), 2::bigint,
  '11: reports survive the takedown');

delete from auth.users where id = pg_temp.ub();
select is((select count(*) from public.reports where target_id in (pg_temp.id(1), pg_temp.id(201), pg_temp.id(101))
  and reporter_id is null), 3::bigint, '11: deleting the reporter keeps the reports with a null reporter');
select is((select count(*) from public.blocks where blocker_id = pg_temp.ub() or blocked_id = pg_temp.ub()), 0::bigint,
  '11: blocks cascade with the account');
select is((select count(*) from public.account_labels where user_id = pg_temp.ub()), 0::bigint,
  '11: labels cascade with the account');

delete from auth.users where id = pg_temp.ua();
select is((select count(*) from public.reports where target_id in (pg_temp.id(1), pg_temp.id(201), pg_temp.id(101))
  and target_user_id is null), 4::bigint, '11: deleting the reported user keeps the reports with a null owner');

select * from finish();
rollback;
