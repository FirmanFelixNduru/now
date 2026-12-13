-- F8-1 acceptance criteria (section 9, DB/pgTAP item 1): delete_my_account RPC,
-- authorization, full cascade (including both-sided DM), reports.snapshot preservation,
-- and private.storage_cleanup_queue isolation & peer-path handling.
-- Contract: docs/contracts/F8-1.md, sections 2.3, 2.4, 6, 9.
-- Uses random IDs/usernames and rolls back so local seed/owner data is untouched.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select no_plan();

select set_config('f81.del.' || k, gen_random_uuid()::text, true) from unnest(array['a', 'b', 'c', 'd']) k;
select set_config('f81.del.run', 'q' || substr(md5(gen_random_uuid()::text), 1, 8), true);

create function pg_temp.u(k text) returns uuid language sql as $$ select current_setting('f81.del.' || k)::uuid $$;
create function pg_temp.ua() returns uuid language sql as $$ select pg_temp.u('a') $$;
create function pg_temp.ub() returns uuid language sql as $$ select pg_temp.u('b') $$;
create function pg_temp.uc() returns uuid language sql as $$ select pg_temp.u('c') $$;
create function pg_temp.ud() returns uuid language sql as $$ select pg_temp.u('d') $$;
create function pg_temp.uname(k text) returns text language sql as $$ select current_setting('f81.del.run') || '.' || k $$;
create function pg_temp.path(uid uuid, n text) returns text language sql as $$ select uid::text || '/' || n $$;

create function pg_temp.mk(k text) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  values (
    pg_temp.u(k),
    pg_temp.u(k)::text || '@pgtap.invalid',
    jsonb_build_object('username', pg_temp.uname(k), 'display_name', 'User ' || k)
  )
$$;

create function pg_temp.act(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', coalesce(uid::text, ''), true),
    set_config('request.jwt.claims',
      case when uid is null then '' else json_build_object('sub', uid, 'role', 'authenticated')::text end, true),
    set_config('role', 'authenticated', true)
$$;

select pg_temp.mk(k) from unnest(array['a', 'b', 'c', 'd']) k;

-- Give B official Coach + Partner labels to prove labeled accounts cannot delete other accounts.
insert into public.account_labels (user_id, label) values
  (pg_temp.ua(), 'coach'),
  (pg_temp.ub(), 'coach'),
  (pg_temp.ub(), 'partner');

---------------------------------------------------------------------------
-- 1. Function security attributes & storage_cleanup_queue privileges
---------------------------------------------------------------------------
select ok(
  (select p.prosecdef and p.provolatile = 'v' and p.proconfig = array['search_path=""']
   from pg_proc p
   where p.oid = 'public.delete_my_account(uuid)'::regprocedure),
  '1: delete_my_account is SECURITY DEFINER, volatile, with empty search_path'
);
select is(
  (select count(*) from pg_proc where proname = 'delete_my_account'),
  1::bigint,
  '1: single delete_my_account overload'
);
select is(
  pg_get_function_result('public.delete_my_account(uuid)'::regprocedure),
  'TABLE(own_media_paths text[], own_dm_paths text[])',
  '1: delete_my_account returns own_media_paths and own_dm_paths'
);
select ok(
  has_function_privilege('authenticated', 'public.delete_my_account(uuid)', 'execute'),
  '1: authenticated can execute delete_my_account'
);
select ok(
  not has_function_privilege(r, 'public.delete_my_account(uuid)', 'execute'),
  '1: ' || r || ' cannot execute delete_my_account'
) from unnest(array['anon', 'service_role']) r order by r;
select ok(
  not exists (
    select 1
    from pg_proc p, aclexplode(coalesce(p.proacl, '{}'::aclitem[])) a
    where p.oid = 'public.delete_my_account(uuid)'::regprocedure
      and a.grantee = 0
      and a.privilege_type = 'EXECUTE'
  ),
  '1: public role cannot execute delete_my_account'
);

select ok(
  (select relrowsecurity from pg_class where oid = 'private.storage_cleanup_queue'::regclass),
  '1: RLS enabled on private.storage_cleanup_queue'
);
select ok(
  not has_table_privilege(r, 'private.storage_cleanup_queue', 'select, insert, update, delete, truncate, references, trigger')
  and not has_any_column_privilege(r, 'private.storage_cleanup_queue', 'select, insert, update, references'),
  '1: ' || r || ' has no privilege on private.storage_cleanup_queue'
) from unnest(array['anon', 'authenticated', 'service_role']) r order by r;
select ok(
  not exists (
    select 1
    from pg_class c, aclexplode(coalesce(c.relacl, '{}'::aclitem[])) a
    where c.oid = 'private.storage_cleanup_queue'::regclass
      and a.grantee = 0
  ),
  '1: public role has no privilege on private.storage_cleanup_queue'
);

set local role anon;
select throws_ok($$ select * from private.storage_cleanup_queue $$, '42501', null, '1: anon cannot read storage_cleanup_queue');
select throws_ok(format('select * from public.delete_my_account(%L)', pg_temp.ua()), '42501', null, '1: anon cannot call delete_my_account');
reset role;

select pg_temp.act(pg_temp.ua());
select throws_ok($$ select * from private.storage_cleanup_queue $$, '42501', null, '1: authenticated cannot read storage_cleanup_queue');
reset role;

---------------------------------------------------------------------------
-- 2. Authorization checks (unauthenticated, null, mismatch, labeled peer)
---------------------------------------------------------------------------
select pg_temp.act(null);
select throws_ok(
  format('select * from public.delete_my_account(%L)', pg_temp.ua()),
  '42501',
  'unauthenticated',
  '2: rejects null auth.uid() with unauthenticated'
);
reset role;

select pg_temp.act(pg_temp.ua());
select throws_ok(
  $$ select * from public.delete_my_account(null) $$,
  '42501',
  'session_mismatch',
  '2: rejects null p_user_id with session_mismatch'
);
select throws_ok(
  format('select * from public.delete_my_account(%L)', pg_temp.ub()),
  '42501',
  'session_mismatch',
  '2: A cannot delete B'
);
reset role;

select pg_temp.act(pg_temp.ub());
select throws_ok(
  format('select * from public.delete_my_account(%L)', pg_temp.ua()),
  '42501',
  'session_mismatch',
  '2: Coach/Partner B cannot delete A'
);
reset role;

select is((select count(*) from auth.users where id = pg_temp.ua()), 1::bigint, '2: A still exists after rejected attempts');

---------------------------------------------------------------------------
-- 3. Populate full data graph for A, B, C, D across all 19 tables + storage + reports
---------------------------------------------------------------------------
update public.profiles set bio = 'Pelari pagi A' where id = pg_temp.ua();
update public.profiles set bio = 'Pelari sore D' where id = pg_temp.ud();

insert into public.profile_private (user_id, age_range) values
  (pg_temp.ua(), '25_34'),
  (pg_temp.ub(), '18_24');
insert into public.user_sports (user_id, sport) values
  (pg_temp.ua(), 'running'),
  (pg_temp.ua(), 'swimming'),
  (pg_temp.ud(), 'yoga');
insert into public.user_goals (user_id, goal) values (pg_temp.ua(), 'get_fitter');
insert into public.user_topics (user_id, topic) values (pg_temp.ua(), 'marathon');
insert into public.achievements (user_id, position, title) values
  (pg_temp.ua(), 1, 'Finisher 10K 2026'),
  (pg_temp.ud(), 1, 'Yoga 30 Hari');

select pg_temp.act(pg_temp.ua());
select * from public.set_notification_setting(pg_temp.ua(), 'like', false);
select * from public.set_notification_setting(pg_temp.ua(), 'reply', false);
reset role;

-- Blocks and follows
select pg_temp.act(pg_temp.ua());
insert into public.blocks (blocked_id) values (pg_temp.ud());
insert into public.follows (followee_id) values (pg_temp.ub());
reset role;
select pg_temp.act(pg_temp.ub());
insert into public.follows (followee_id) values (pg_temp.ua());
reset role;

-- Storage objects for A and B (media & dm)
insert into storage.objects (bucket_id, name) values
  ('media', pg_temp.path(pg_temp.ua(), 'p_postphoto1.jpg')),
  ('media', pg_temp.path(pg_temp.ua(), 'p_postvideo1.mp4')),
  ('media', pg_temp.path(pg_temp.ua(), 'p_postvideo1_t.jpg')),
  ('media', pg_temp.path(pg_temp.ua(), 's_storypho01.jpg')),
  ('media', pg_temp.path(pg_temp.ua(), 'aorphan01.jpg')),
  ('media', pg_temp.path(pg_temp.ub(), 'bpostpho01.jpg')),
  ('dm', pg_temp.path(pg_temp.ua(), 'admphoto01.jpg')),
  ('dm', pg_temp.path(pg_temp.ua(), 'admorphn01.jpg')),
  ('dm', pg_temp.path(pg_temp.ub(), 'bdmphoto01.jpg')),
  ('dm', pg_temp.path(pg_temp.ub(), 'bdmvideo01.mp4')),
  ('dm', pg_temp.path(pg_temp.ub(), 'bdmvideo01_t.jpg')),
  ('dm', pg_temp.path(pg_temp.ub(), 'bdmtoc0001.jpg'));

-- Posts & stories
select set_config('f81.del.pa', gen_random_uuid()::text, true),
  set_config('f81.del.pa2', gen_random_uuid()::text, true),
  set_config('f81.del.pb', gen_random_uuid()::text, true),
  set_config('f81.del.sa', gen_random_uuid()::text, true),
  set_config('f81.del.sb', gen_random_uuid()::text, true);

insert into public.posts (id, author_id, text, client_key, media_kind, media_path, media_width, media_height) values
  (current_setting('f81.del.pa')::uuid, pg_temp.ua(), 'Post A foto', 'postphoto1', 'photo', pg_temp.path(pg_temp.ua(), 'p_postphoto1.jpg'), 800, 600),
  (current_setting('f81.del.pb')::uuid, pg_temp.ub(), 'Post B foto', null, 'photo', pg_temp.path(pg_temp.ub(), 'bpostpho01.jpg'), 800, 600);
insert into public.posts (id, author_id, text, client_key, media_kind, media_path, thumb_path) values
  (current_setting('f81.del.pa2')::uuid, pg_temp.ua(), 'Post A video', 'postvideo1', 'video', pg_temp.path(pg_temp.ua(), 'p_postvideo1.mp4'), pg_temp.path(pg_temp.ua(), 'p_postvideo1_t.jpg'));

insert into public.stories (id, author_id, text, client_key, media_kind, media_path, media_width, media_height) values
  (current_setting('f81.del.sa')::uuid, pg_temp.ua(), 'Story A', 'storypho01', 'photo', pg_temp.path(pg_temp.ua(), 's_storypho01.jpg'), 800, 600);
insert into public.stories (id, author_id, text) values
  (current_setting('f81.del.sb')::uuid, pg_temp.ub(), 'Story B');

-- Replies, likes, story_views, story_replies (also triggers notifications on both sides)
select pg_temp.act(pg_temp.ua());
insert into public.likes (post_id) values (current_setting('f81.del.pb')::uuid);
insert into public.replies (post_id, text) values (current_setting('f81.del.pb')::uuid, 'Balasan A di post B');
insert into public.story_views (story_id) values (current_setting('f81.del.sb')::uuid);
insert into public.story_replies (story_id, text) values (current_setting('f81.del.sb')::uuid, 'Mantap B');
reset role;

select pg_temp.act(pg_temp.ub());
insert into public.likes (post_id) values (current_setting('f81.del.pa')::uuid);
insert into public.replies (post_id, text) values (current_setting('f81.del.pa')::uuid, 'Balasan B di post A');
insert into public.story_views (story_id) values (current_setting('f81.del.sa')::uuid);
insert into public.story_replies (story_id, text) values (current_setting('f81.del.sa')::uuid, 'Mantap A');
reset role;

-- DM messages in both directions (A<->B) + control message B->C, and dm_reads on both sides
select pg_temp.act(pg_temp.ua());
insert into public.messages (client_key, recipient_id, text, media_kind, media_path, media_width, media_height) values
  ('admphoto01', pg_temp.ub(), 'Halo B', 'photo', pg_temp.path(pg_temp.ua(), 'admphoto01.jpg'), 600, 400);
select public.mark_dm_read(pg_temp.ub(), now());
reset role;

select pg_temp.act(pg_temp.ub());
insert into public.messages (client_key, recipient_id, text, media_kind, media_path, media_width, media_height) values
  ('bdmphoto01', pg_temp.ua(), 'Halo balik A', 'photo', pg_temp.path(pg_temp.ub(), 'bdmphoto01.jpg'), 600, 400);
insert into public.messages (client_key, recipient_id, text, media_kind, media_path, thumb_path) values
  ('bdmvideo01', pg_temp.ua(), 'Video B ke A', 'video', pg_temp.path(pg_temp.ub(), 'bdmvideo01.mp4'), pg_temp.path(pg_temp.ub(), 'bdmvideo01_t.jpg'));
insert into public.messages (client_key, recipient_id, text, media_kind, media_path, media_width, media_height) values
  ('bdmtoc0001', pg_temp.uc(), 'Kontrol B ke C', 'photo', pg_temp.path(pg_temp.ub(), 'bdmtoc0001.jpg'), 600, 400);
select public.mark_dm_read(pg_temp.ua(), now());
reset role;

-- Reports:
-- (r1) C reports A's profile (snapshot captured)
-- (r2) A reports B's post (reporter will be deleted)
-- (r3) C reports D's profile (both target D and reporter C will be deleted later)
select pg_temp.act(pg_temp.uc());
insert into public.reports (target_kind, target_id, reason) values
  ('profile', pg_temp.ua(), 'harassment'),
  ('profile', pg_temp.ud(), 'spam');
reset role;
select pg_temp.act(pg_temp.ua());
insert into public.reports (target_kind, target_id, reason) values
  ('post', current_setting('f81.del.pb')::uuid, 'spam');
reset role;

select set_config(
  'f81.del.snap_a',
  (select snapshot::text from public.reports where target_kind = 'profile' and target_id = pg_temp.ua()),
  true
);
select set_config(
  'f81.del.snap_d',
  (select snapshot::text from public.reports where target_kind = 'profile' and target_id = pg_temp.ud()),
  true
);

select is((select like_count from public.posts where id = current_setting('f81.del.pb')::uuid), 1, '3: B post starts with like_count = 1');
select is((select reply_count from public.posts where id = current_setting('f81.del.pb')::uuid), 1, '3: B post starts with reply_count = 1');
select ok((select count(*) from public.notifications where actor_id = pg_temp.ua()) > 0, '3: A has actor notifications before deletion');
select ok((select count(*) from public.notifications where recipient_id = pg_temp.ua()) > 0, '3: A has recipient notifications before deletion');
select ok(current_setting('f81.del.snap_a') like '%Pelari pagi A%' and current_setting('f81.del.snap_a') like '%Finisher 10K 2026%', '3: profile report snapshot captured for A');

---------------------------------------------------------------------------
-- 4. Execute delete_my_account(A) and verify return value, full cascade, queue, reports
---------------------------------------------------------------------------
create temp table del_ret (own_media_paths text[], own_dm_paths text[]);
grant insert, select on del_ret to authenticated;

select pg_temp.act(pg_temp.ua());
insert into del_ret select * from public.delete_my_account(pg_temp.ua());
reset role;

select is(
  (select array(select x from unnest(own_media_paths) x order by x collate "C") from del_ret),
  array[
    pg_temp.path(pg_temp.ua(), 'aorphan01.jpg'),
    pg_temp.path(pg_temp.ua(), 'p_postphoto1.jpg'),
    pg_temp.path(pg_temp.ua(), 'p_postvideo1.mp4'),
    pg_temp.path(pg_temp.ua(), 'p_postvideo1_t.jpg'),
    pg_temp.path(pg_temp.ua(), 's_storypho01.jpg')
  ],
  '4: return own_media_paths contains only A media files'
);
select is(
  (select array(select x from unnest(own_dm_paths) x order by x collate "C") from del_ret),
  array[
    pg_temp.path(pg_temp.ua(), 'admorphn01.jpg'),
    pg_temp.path(pg_temp.ua(), 'admphoto01.jpg')
  ],
  '4: return own_dm_paths contains only A dm files (never B peer paths)'
);

-- Verify complete deletion across all user-owned and peer-linked tables
select is((select count(*) from auth.users where id = pg_temp.ua()), 0::bigint, '4: auth.users row removed');
select is((select count(*) from public.profiles where id = pg_temp.ua()), 0::bigint, '4: profiles row removed');
select is((select count(*) from public.profile_private where user_id = pg_temp.ua()), 0::bigint, '4: profile_private row removed');
select is((select count(*) from public.user_sports where user_id = pg_temp.ua()), 0::bigint, '4: user_sports rows removed');
select is((select count(*) from public.user_goals where user_id = pg_temp.ua()), 0::bigint, '4: user_goals rows removed');
select is((select count(*) from public.user_topics where user_id = pg_temp.ua()), 0::bigint, '4: user_topics rows removed');
select is((select count(*) from public.achievements where user_id = pg_temp.ua()), 0::bigint, '4: achievements rows removed');
select is((select count(*) from public.account_labels where user_id = pg_temp.ua()), 0::bigint, '4: account_labels rows removed');
select is((select count(*) from public.blocks where blocker_id = pg_temp.ua() or blocked_id = pg_temp.ua()), 0::bigint, '4: blocks rows removed');
select is((select count(*) from public.follows where follower_id = pg_temp.ua() or followee_id = pg_temp.ua()), 0::bigint, '4: follows rows removed');
select is((select count(*) from public.posts where author_id = pg_temp.ua()), 0::bigint, '4: posts rows removed');
select is((select count(*) from public.replies where author_id = pg_temp.ua() or post_id in (current_setting('f81.del.pa')::uuid, current_setting('f81.del.pa2')::uuid)), 0::bigint, '4: replies rows removed');
select is((select count(*) from public.likes where user_id = pg_temp.ua() or post_id = current_setting('f81.del.pa')::uuid), 0::bigint, '4: likes rows removed');
select is((select count(*) from public.stories where author_id = pg_temp.ua()), 0::bigint, '4: stories rows removed');
select is((select count(*) from public.story_views where viewer_id = pg_temp.ua() or story_id = current_setting('f81.del.sa')::uuid), 0::bigint, '4: story_views rows removed');
select is((select count(*) from public.story_replies where sender_id = pg_temp.ua() or story_id = current_setting('f81.del.sa')::uuid), 0::bigint, '4: story_replies rows removed');
select is((select count(*) from public.notifications where actor_id = pg_temp.ua() or recipient_id = pg_temp.ua()), 0::bigint, '4: notifications removed for both actor and recipient');
select is((select count(*) from public.notification_settings where user_id = pg_temp.ua()), 0::bigint, '4: notification_settings removed');
select is((select count(*) from public.messages where sender_id = pg_temp.ua() or recipient_id = pg_temp.ua()), 0::bigint, '4: messages removed on both sides (A->B and B->A)');
select is((select count(*) from public.dm_reads where user_id = pg_temp.ua() or peer_id = pg_temp.ua()), 0::bigint, '4: dm_reads removed on both sides');

-- Verify B's post counters decremented and B<->C control message stayed intact
select is((select like_count from public.posts where id = current_setting('f81.del.pb')::uuid), 0, '4: B post like_count decremented to 0');
select is((select reply_count from public.posts where id = current_setting('f81.del.pb')::uuid), 0, '4: B post reply_count decremented to 0');
select is((select count(*) from public.messages where sender_id = pg_temp.ub() and recipient_id = pg_temp.uc()), 1::bigint, '4: control message B->C stayed intact');

-- Verify private.storage_cleanup_queue recorded all A files AND B's DM files sent to A (but NOT B's media or B->C DM)
select is(
  (select array_agg(bucket_id || ':' || object_path order by (bucket_id || ':' || object_path) collate "C")
   from private.storage_cleanup_queue
   where object_path like pg_temp.ua()::text || '/%' or object_path like pg_temp.ub()::text || '/%'),
  (select array_agg(x order by x collate "C")
   from unnest(array[
     'dm:' || pg_temp.path(pg_temp.ua(), 'admorphn01.jpg'),
     'dm:' || pg_temp.path(pg_temp.ua(), 'admphoto01.jpg'),
     'dm:' || pg_temp.path(pg_temp.ub(), 'bdmphoto01.jpg'),
     'dm:' || pg_temp.path(pg_temp.ub(), 'bdmvideo01.mp4'),
     'dm:' || pg_temp.path(pg_temp.ub(), 'bdmvideo01_t.jpg'),
     'media:' || pg_temp.path(pg_temp.ua(), 'aorphan01.jpg'),
     'media:' || pg_temp.path(pg_temp.ua(), 'p_postphoto1.jpg'),
     'media:' || pg_temp.path(pg_temp.ua(), 'p_postvideo1.mp4'),
     'media:' || pg_temp.path(pg_temp.ua(), 'p_postvideo1_t.jpg'),
     'media:' || pg_temp.path(pg_temp.ua(), 's_storypho01.jpg')
   ]) x),
  '4: cleanup queue holds all A files plus B->A DM files, and excludes B media & B->C DM'
);
select ok(
  (select bool_and(reason = 'account_deleted')
   from private.storage_cleanup_queue
   where object_path like pg_temp.ua()::text || '/%' or object_path like pg_temp.ub()::text || '/%'),
  '4: all queued entries have reason account_deleted'
);

-- Calling delete_my_account again with stale JWT for already-deleted A fails with unauthenticated
select pg_temp.act(pg_temp.ua());
select throws_ok(
  format('select * from public.delete_my_account(%L)', pg_temp.ua()),
  '42501',
  'unauthenticated',
  '4: second call after A is deleted raises unauthenticated'
);
reset role;

---------------------------------------------------------------------------
-- 5. Reports and reports.snapshot survive target, reporter, and dual deletion
---------------------------------------------------------------------------
select is(
  (select row(reporter_id, target_user_id, snapshot::text)::text
   from public.reports
   where target_kind = 'profile' and target_id = pg_temp.ua()),
  row(pg_temp.uc(), null::uuid, current_setting('f81.del.snap_a'))::text,
  '5: profile report against A survives with target_user_id = null and intact snapshot'
);
select is(
  (select row(reporter_username, target_username, snapshot::text)::text
   from private.report_queue
   where target_kind = 'profile' and target_id = pg_temp.ua()),
  row(pg_temp.uname('c'), null::text, current_setting('f81.del.snap_a'))::text,
  '5: profile report against A remains visible in private.report_queue with snapshot'
);
select is(
  (select row(reporter_id, target_user_id)::text
   from public.reports
   where target_kind = 'post' and target_id = current_setting('f81.del.pb')::uuid),
  row(null::uuid, pg_temp.ub())::text,
  '5: report filed by deleted A survives with reporter_id = null'
);
select is(
  (select count(*) from private.report_queue where target_kind = 'post' and target_id = current_setting('f81.del.pb')::uuid),
  1::bigint,
  '5: report filed by deleted A remains visible in private.report_queue'
);

-- Delete both target D and reporter C via delete_my_account
select pg_temp.act(pg_temp.ud());
select lives_ok(format('select * from public.delete_my_account(%L)', pg_temp.ud()), '5: D deletes own account');
reset role;

select pg_temp.act(pg_temp.uc());
select lives_ok(format('select * from public.delete_my_account(%L)', pg_temp.uc()), '5: C deletes own account');
reset role;

select is(
  (select row(reporter_id, target_user_id, snapshot::text)::text
   from public.reports
   where target_kind = 'profile' and target_id = pg_temp.ud()),
  row(null::uuid, null::uuid, current_setting('f81.del.snap_d'))::text,
  '5: report survives when both target D and reporter C are deleted, snapshot intact'
);
select is(
  (select row(reporter_username, target_username, snapshot::text)::text
   from private.report_queue
   where target_kind = 'profile' and target_id = pg_temp.ud()),
  row(null::text, null::text, current_setting('f81.del.snap_d'))::text,
  '5: report with both parties deleted remains in private.report_queue with snapshot'
);

select * from finish();
rollback;
