-- F7-1 pgTAP tests: push_tokens RLS/grants/limits/reclaim, RPC SECURITY INVOKER,
-- private.push_outbox triggers, F6-2 suppression, bidirectional block cancellation,
-- privacy-minimized payloads, retry/dead/invalid-token purge, claimed_at recovery,
-- already_read/no_tokens/blocked claim cancellations, unfollow/unlike/delete_my_account cascade.
begin;
select plan(99);

create function pg_temp.act(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

create function pg_temp.ua() returns uuid language sql immutable as $$ select 'a1000000-0000-4000-8000-000000000001'::uuid $$;
create function pg_temp.ub() returns uuid language sql immutable as $$ select 'a1000000-0000-4000-8000-000000000002'::uuid $$;
create function pg_temp.uc() returns uuid language sql immutable as $$ select 'a1000000-0000-4000-8000-000000000003'::uuid $$;
create function pg_temp.dev(n int) returns uuid language sql immutable as $$
  select ('b1000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid
$$;
create function pg_temp.tok(tag text) returns text language sql immutable as $$
  select 'fcm_tok_' || tag || '_' || repeat('a1B2c3D4', 5)
$$;

create function pg_temp.mk(uid uuid, uname text) returns void language plpgsql as $$
begin
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
  values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    uname || '@example.test', 'x', now(), jsonb_build_object('username', uname, 'display_name', 'User ' || uname), now(), now());
end $$;

select pg_temp.mk(pg_temp.ua(), 'push.a');
select pg_temp.mk(pg_temp.ub(), 'push.b');
select pg_temp.mk(pg_temp.uc(), 'push.c');

---------------------------------------------------------------------------
-- 1. Schema, RLS, minimal column grants, and SECURITY INVOKER guarantees
---------------------------------------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'public.push_tokens'::regclass),
  '1: push_tokens has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'private.push_outbox'::regclass),
  '1: private.push_outbox has RLS enabled');
select ok(not has_table_privilege('anon', 'public.push_tokens', 'select')
  and not has_table_privilege('anon', 'public.push_tokens', 'insert')
  and not has_table_privilege('anon', 'public.push_tokens', 'update')
  and not has_table_privilege('anon', 'public.push_tokens', 'delete'),
  '1: anon has zero privileges on public.push_tokens');
select ok(has_column_privilege('authenticated', 'public.push_tokens', 'device_id', 'select'),
  '1: authenticated can select device_id on public.push_tokens');
select ok(not has_column_privilege('authenticated', 'public.push_tokens', 'token', 'select'),
  '1: authenticated CANNOT select raw token column on public.push_tokens');
select ok(not has_table_privilege('authenticated', 'private.push_outbox', 'select')
  and not has_table_privilege('anon', 'private.push_outbox', 'select'),
  '1: clients have zero privileges on private.push_outbox');

select is(
  (select array_agg(p.proname::text order by p.proname)
   from pg_proc p
   where p.oid in (
     'public.register_push_token(uuid,uuid,text,text,text)'::regprocedure,
     'public.revoke_push_token(uuid,uuid)'::regprocedure
   )
     and not p.prosecdef
     and p.provolatile = 'v'
     and p.proconfig = array['search_path=""']),
  array['register_push_token', 'revoke_push_token'],
  '1: both push token RPCs are SECURITY INVOKER, volatile, with empty search_path');

select ok(has_function_privilege('authenticated', 'public.register_push_token(uuid,uuid,text,text,text)', 'execute')
  and has_function_privilege('authenticated', 'public.revoke_push_token(uuid,uuid)', 'execute')
  and not has_function_privilege('anon', 'public.register_push_token(uuid,uuid,text,text,text)', 'execute')
  and not has_function_privilege('anon', 'public.revoke_push_token(uuid,uuid)', 'execute'),
  '1: push token RPCs executable only by authenticated');

select ok(not exists (
  select 1 from pg_proc p
  where p.pronamespace = 'private'::regnamespace
    and p.proname in (
      'prepare_push_token', 'enqueue_push_outbox', 'cancel_push_outbox_on_block',
      'preview_push_outbox', 'claim_push_outbox', 'complete_push_outbox', 'purge_old_push_outbox'
    )
    and (
      has_function_privilege('authenticated', p.oid, 'execute')
      or has_function_privilege('anon', p.oid, 'execute')
    )
), '1: all private push functions are revoked from anon and authenticated');

---------------------------------------------------------------------------
-- 2. RPC validation, RLS isolation, and raw token non-selectability
---------------------------------------------------------------------------
set local role anon;
select throws_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ua(), pg_temp.dev(1), 'android', 'fcm', pg_temp.tok('anon')),
  '42501', null, '2: anon cannot execute register_push_token');
reset role;

select pg_temp.act(pg_temp.ua());
select throws_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ub(), pg_temp.dev(1), 'android', 'fcm', pg_temp.tok('mismatch')),
  '42501', 'session_mismatch', '2: register rejects mismatched p_user_id');
select throws_ok(
  format('select * from public.register_push_token(%L, null, %L, %L, %L)',
    pg_temp.ua(), 'android', 'fcm', pg_temp.tok('nulldev')),
  '22023', 'invalid_push_token', '2: register rejects null device_id');
select throws_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ua(), pg_temp.dev(1), 'web', 'fcm', pg_temp.tok('badplat')),
  '22023', 'invalid_push_token', '2: register rejects invalid platform');
select throws_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ua(), pg_temp.dev(1), 'android', 'expo', pg_temp.tok('badprov')),
  '22023', 'invalid_push_token', '2: register rejects non-fcm provider');
select throws_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ua(), pg_temp.dev(1), 'android', 'fcm', 'too_short'),
  '22023', 'invalid_push_token', '2: register rejects token shorter than 32 chars');
select throws_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ua(), pg_temp.dev(1), 'android', 'fcm', repeat('a', 513)),
  '22023', 'invalid_push_token', '2: register rejects token longer than 512 chars');
select throws_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ua(), pg_temp.dev(1), 'android', 'fcm', pg_temp.tok('bad') || ' space'),
  '22023', 'invalid_push_token', '2: register rejects token with whitespace');

select is(
  (select row(device_id, platform, provider)::text
   from public.register_push_token(pg_temp.ua(), pg_temp.dev(1), 'android', 'fcm', pg_temp.tok('a1'))),
  row(pg_temp.dev(1), 'android'::text, 'fcm'::text)::text,
  '2: A registers device 1 via RPC');

select throws_ok('select token from public.push_tokens', '42501', null,
  '2: A cannot SELECT raw token column directly');
select is((select count(*) from public.push_tokens), 1::bigint,
  '2: A sees 1 metadata row in push_tokens');

select lives_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ua(), pg_temp.dev(1), 'android', 'fcm', pg_temp.tok('a1_rot')),
  '2: A rotates token on existing device 1 via upsert');
select is((select count(*) from public.push_tokens), 1::bigint,
  '2: upsert keeps exactly 1 row for device 1');
reset role;

select is((select token from public.push_tokens where user_id = pg_temp.ua() and device_id = pg_temp.dev(1)),
  pg_temp.tok('a1_rot'), '2: rotated token persisted on server');

select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.push_tokens), 0::bigint,
  '2: B cannot see A push_tokens rows via RLS');
select is((select public.revoke_push_token(pg_temp.ub(), pg_temp.dev(1))), false,
  '2: B revoking A device_id returns false and affects nothing');
select throws_ok(
  format('select public.revoke_push_token(%L, %L)', pg_temp.ua(), pg_temp.dev(1)),
  '42501', 'session_mismatch', '2: B cannot call revoke_push_token for A');
reset role;

---------------------------------------------------------------------------
-- 3. 10-token cap per account & upsert non-eviction guard
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select lives_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ua(), pg_temp.dev(n), 'android', 'fcm', pg_temp.tok('cap_' || n)),
  '3: A registers device ' || n)
from generate_series(2, 10) n;

select is((select count(*) from public.push_tokens), 10::bigint,
  '3: A has exactly 10 active device tokens');

select lives_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ua(), pg_temp.dev(5), 'android', 'fcm', pg_temp.tok('cap_5_rot')),
  '3: upserting existing device 5 at cap succeeds');
select is((select count(*) from public.push_tokens), 10::bigint,
  '3: count stays 10 after upserting existing device 5');
select ok(exists (select 1 from public.push_tokens where device_id = pg_temp.dev(1)),
  '3: oldest device 1 was NOT evicted during upsert of existing device 5');

select lives_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ua(), pg_temp.dev(11), 'android', 'fcm', pg_temp.tok('cap_11')),
  '3: registering 11th distinct device succeeds');
select is((select count(*) from public.push_tokens), 10::bigint,
  '3: cap enforces at most 10 active devices');
select ok(not exists (select 1 from public.push_tokens where device_id = pg_temp.dev(1)),
  '3: oldest device 1 evicted when 11th distinct device registered');
select ok(exists (select 1 from public.push_tokens where device_id = pg_temp.dev(11)),
  '3: 11th device is present');
reset role;

---------------------------------------------------------------------------
-- 4. Shared-device atomic token reclaim (anti-cross-account leakage)
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select lives_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ub(), pg_temp.dev(21), 'android', 'fcm', pg_temp.tok('cap_11')),
  '4: B registers identical FCM token from shared phone');
reset role;

select is((select count(*) from public.push_tokens where user_id = pg_temp.ua() and token = pg_temp.tok('cap_11')),
  0::bigint, '4: A row holding shared token was reclaimed automatically');
select is((select count(*) from public.push_tokens where user_id = pg_temp.ub() and token = pg_temp.tok('cap_11')),
  1::bigint, '4: B now exclusively owns the shared token');

delete from public.push_tokens where user_id in (pg_temp.ua(), pg_temp.ub());
select pg_temp.act(pg_temp.ua());
select * from public.register_push_token(pg_temp.ua(), pg_temp.dev(100), 'android', 'fcm', pg_temp.tok('a_main'));
reset role;

---------------------------------------------------------------------------
-- 5. Outbox enqueue, zero-token skip, anti-leakage payload, retry 1..3 -> dead, purge
---------------------------------------------------------------------------
insert into public.posts (id, author_id, text) values
  ('c1000000-0000-4000-8000-000000000001', pg_temp.ua(), 'A training post'),
  ('c1000000-0000-4000-8000-000000000002', pg_temp.ub(), 'B training post');
insert into public.stories (id, author_id, text) values
  ('d1000000-0000-4000-8000-000000000001', pg_temp.ua(), 'A morning run');

select pg_temp.act(pg_temp.ua());
insert into public.likes (post_id) values ('c1000000-0000-4000-8000-000000000002');
reset role;
select is((select count(*) from public.notifications where recipient_id = pg_temp.ub()), 1::bigint,
  '5: F6-1 still created when recipient has no push token');
select is((select count(*) from private.push_outbox where recipient_id = pg_temp.ub()), 0::bigint,
  '5: no push_outbox row created when recipient has no push token');

select pg_temp.act(pg_temp.ub());
insert into public.likes (post_id) values ('c1000000-0000-4000-8000-000000000001');
insert into public.follows (followee_id) values (pg_temp.ua());
insert into public.replies (post_id, text) values
  ('c1000000-0000-4000-8000-000000000001', 'SENSITIVE_REPLY_TEXT_DO_NOT_LEAK');
insert into public.story_replies (story_id, text) values
  ('d1000000-0000-4000-8000-000000000001', 'TOP_SECRET_STORY_REPLY_PRIVATE');
reset role;

select is((select count(*) from private.push_outbox where recipient_id = pg_temp.ua()), 4::bigint,
  '5: all 4 notification kinds enqueue into private.push_outbox');
select is(
  (select row(pending_count, eligible_count, stale_count, target_token_count)::text
   from private.preview_push_outbox(100)),
  row(4, 4, 0, 4)::text,
  '5: preview_push_outbox reports exact aggregate counts without mutating rows');

create temp table claimed_jobs as
select * from private.claim_push_outbox(50);

select is((select count(*) from claimed_jobs), 4::bigint,
  '5: claim_push_outbox claims all 4 due jobs');
select is((select count(*) from claimed_jobs where title <> 'now'), 0::bigint,
  '5: all push payloads use title "now"');
select is((select body from claimed_jobs where kind = 'like'), 'push.b menyukai utasmu.',
  '5: like push body is generic Indonesian');
select is((select body from claimed_jobs where kind = 'follow'), 'push.b mulai mengikutimu.',
  '5: follow push body is generic Indonesian');
select is((select body from claimed_jobs where kind = 'reply'), 'push.b membalas utasmu.',
  '5: reply push body omits reply text');
select is((select body from claimed_jobs where kind = 'story_reply'), 'push.b membalas story-mu.',
  '5: story_reply push body omits private story reply text');
select ok(not exists (
  select 1 from claimed_jobs
  where body ilike '%SENSITIVE_REPLY%'
     or body ilike '%TOP_SECRET_STORY%'
     or data_json::text ilike '%SENSITIVE_REPLY%'
     or data_json::text ilike '%TOP_SECRET_STORY%'
), '5: no private reply or story_reply text leaks into push body or data_json');
select ok(not exists (
  select 1 from claimed_jobs
  where data_json ? 'recipient_id' or data_json ? 'actor_id'
), '5: data_json never exposes recipient_id or actor_id');
select is((select data_json->>'target' from claimed_jobs where kind = 'like'), 'post',
  '5: like deep-link targets post');
select is((select data_json->>'postId' from claimed_jobs where kind = 'reply'),
  'c1000000-0000-4000-8000-000000000001', '5: reply deep-link carries postId');
select is((select data_json->>'target' from claimed_jobs where kind = 'follow'), 'user',
  '5: follow deep-link targets user');
select is((select data_json->>'username' from claimed_jobs where kind = 'follow'), 'push.b',
  '5: follow deep-link carries actor username');
select is((select data_json->>'target' from claimed_jobs where kind = 'story_reply'), 'notifications',
  '5: story_reply deep-link targets private notifications list');

-- Complete like -> sent; follow -> retry 1 (+1m) -> retry 2 (+5m) -> retry 3 (dead).
select ok(private.complete_push_outbox(
  (select outbox_id from claimed_jobs where kind = 'like'), 'sent', null, '{}'::text[]),
  '5: complete_push_outbox marks like job sent');
select is((select status from private.push_outbox where id = (select outbox_id from claimed_jobs where kind = 'like')),
  'sent', '5: sent job status is sent');

select ok(private.complete_push_outbox(
  (select outbox_id from claimed_jobs where kind = 'follow'), 'retry', 'temporary_503', '{}'::text[]),
  '5: retry attempt 1 succeeds');
select is((select status from private.push_outbox where id = (select outbox_id from claimed_jobs where kind = 'follow')),
  'pending', '5: retry attempt 1 returns to pending');
select ok((select next_attempt_at > now() from private.push_outbox where id = (select outbox_id from claimed_jobs where kind = 'follow')),
  '5: retry attempt 1 sets future next_attempt_at');

-- Fast-forward follow to due -> attempt 2 -> retry (+5m).
update private.push_outbox set next_attempt_at = now() - interval '1 second'
where id = (select outbox_id from claimed_jobs where kind = 'follow');
select is((select count(*) from private.claim_push_outbox(50) where kind = 'follow'), 1::bigint,
  '5: follow claimed for attempt 2');
select ok(private.complete_push_outbox(
  (select outbox_id from claimed_jobs where kind = 'follow'), 'retry', 'temporary_503', '{}'::text[]),
  '5: retry attempt 2 succeeds');
select is((select status from private.push_outbox where id = (select outbox_id from claimed_jobs where kind = 'follow')),
  'pending', '5: retry attempt 2 returns to pending');
select ok((select next_attempt_at > now() + interval '4 minutes' from private.push_outbox where id = (select outbox_id from claimed_jobs where kind = 'follow')),
  '5: retry attempt 2 schedules ~5 minute backoff');

-- Fast-forward follow to due -> attempt 3 -> retry transitions to dead.
update private.push_outbox set next_attempt_at = now() - interval '1 second'
where id = (select outbox_id from claimed_jobs where kind = 'follow');
select is((select count(*) from private.claim_push_outbox(50) where kind = 'follow'), 1::bigint,
  '5: follow claimed for attempt 3');
select ok(private.complete_push_outbox(
  (select outbox_id from claimed_jobs where kind = 'follow'), 'retry', 'permanent_503', '{}'::text[]),
  '5: retry attempt 3 completes');
select is((select status from private.push_outbox where id = (select outbox_id from claimed_jobs where kind = 'follow')),
  'dead', '5: attempt 3 retry transitions job to dead');

-- purge_old_push_outbox uses claimed_at (NOT created_at): recently claimed old row stays processing; stale claimed_at recovers.
update private.push_outbox
set created_at = now() - interval '30 minutes', claimed_at = now()
where id = (select outbox_id from claimed_jobs where kind = 'story_reply');
select is(private.purge_old_push_outbox(interval '7 days'), 0,
  '5: purge_old_push_outbox does not touch recent rows');
select is((select status from private.push_outbox where id = (select outbox_id from claimed_jobs where kind = 'story_reply')),
  'processing', '5: recently claimed row with old created_at stays processing');
update private.push_outbox
set claimed_at = now() - interval '20 minutes'
where id = (select outbox_id from claimed_jobs where kind = 'story_reply');
select lives_ok('select private.purge_old_push_outbox(interval ''7 days'')',
  '5: purge_old_push_outbox recovers stale processing row');
select is((select status from private.push_outbox where id = (select outbox_id from claimed_jobs where kind = 'story_reply')),
  'pending', '5: stale claimed_at row recovered to pending');

-- Mark reply dead + remove UNREGISTERED invalid token.
select ok(private.complete_push_outbox(
  (select outbox_id from claimed_jobs where kind = 'reply'), 'dead', 'UNREGISTERED', array[pg_temp.tok('a_main')]),
  '5: complete_push_outbox marks dead and deletes invalid token');
select is((select count(*) from public.push_tokens where user_id = pg_temp.ua()), 0::bigint,
  '5: UNREGISTERED invalid token automatically purged from push_tokens');

-- With 0 tokens remaining for A, claiming the recovered story_reply cancels with no_tokens.
select is((select count(*) from private.claim_push_outbox(50) where kind = 'story_reply'), 0::bigint,
  '5: claim cancels pending job when recipient has no active tokens');
select is((select last_error from private.push_outbox where id = (select outbox_id from claimed_jobs where kind = 'story_reply')),
  'no_tokens', '5: canceled outbox records no_tokens');

-- Purge deletes terminal rows older than p_older_than.
update private.push_outbox set created_at = now() - interval '10 days'
where id = (select outbox_id from claimed_jobs where kind = 'like');
select is(private.purge_old_push_outbox(interval '7 days'), 1,
  '5: purge_old_push_outbox deletes 10-day-old sent row');

---------------------------------------------------------------------------
-- 6. F6-2 toggle suppression, already_read cancellation, unfollow cascade
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select * from public.register_push_token(pg_temp.ua(), pg_temp.dev(101), 'android', 'fcm', pg_temp.tok('a_main_2'));
select * from public.set_notification_setting(pg_temp.ua(), 'like', false);
select * from public.set_notification_setting(pg_temp.ua(), 'reply', false);
reset role;

select pg_temp.act(pg_temp.uc());
insert into public.likes (post_id) values ('c1000000-0000-4000-8000-000000000001');
insert into public.replies (post_id, text) values ('c1000000-0000-4000-8000-000000000001', 'c reply');
insert into public.story_replies (story_id, text) values ('d1000000-0000-4000-8000-000000000001', 'c story reply');
insert into public.follows (followee_id) values (pg_temp.ua());
reset role;

select is((select count(*) from public.notifications where recipient_id = pg_temp.ua() and actor_id = pg_temp.uc()),
  4::bigint, '6: F6-1 still records all 4 notifications from C even when like & reply push toggles are false');
select is((select count(*) from private.push_outbox where recipient_id = pg_temp.ua() and actor_id = pg_temp.uc()),
  1::bigint, '6: only follow (enabled=true) enqueued into push_outbox; like/reply/story_reply suppressed');

-- Unfollow cascades deletion of pending follow outbox row.
select pg_temp.act(pg_temp.uc());
delete from public.follows where followee_id = pg_temp.ua();
reset role;
select is((select count(*) from private.push_outbox where recipient_id = pg_temp.ua() and actor_id = pg_temp.uc() and kind = 'follow'),
  0::bigint, '6: unfollow cascades deletion of pending follow push_outbox row');

-- Re-follow, then disable follow toggle AFTER enqueue -> claim cancels with disabled_by_setting.
select pg_temp.act(pg_temp.uc());
insert into public.follows (followee_id) values (pg_temp.ua());
reset role;
select pg_temp.act(pg_temp.ua());
select * from public.set_notification_setting(pg_temp.ua(), 'follow', false);
reset role;
select is((select count(*) from private.claim_push_outbox(50) where kind = 'follow'), 0::bigint,
  '6: follow job canceled at claim time when toggle disabled after enqueue');
select is((select last_error from private.push_outbox where recipient_id = pg_temp.ua() and actor_id = pg_temp.uc() and kind = 'follow'),
  'disabled_by_setting', '6: canceled outbox row records disabled_by_setting');

-- Mark notification read before claim -> claim cancels with already_read.
select pg_temp.act(pg_temp.ua());
select * from public.set_notification_setting(pg_temp.ua(), 'like', true);
reset role;
select pg_temp.act(pg_temp.uc());
delete from public.likes where post_id = 'c1000000-0000-4000-8000-000000000001';
insert into public.likes (post_id) values ('c1000000-0000-4000-8000-000000000001');
reset role;
select pg_temp.act(pg_temp.ua());
select public.mark_notifications_read(array[(
  select n.id from public.notifications n
  where n.recipient_id = pg_temp.ua() and n.actor_id = pg_temp.uc() and n.kind = 'like'
)]);
reset role;
select is((select count(*) from private.claim_push_outbox(50) where kind = 'like'), 0::bigint,
  '6: claim cancels already-read notification');
select is((select last_error from private.push_outbox where recipient_id = pg_temp.ua() and actor_id = pg_temp.uc() and kind = 'like'),
  'already_read', '6: canceled outbox records already_read');

---------------------------------------------------------------------------
-- 7. Bidirectional block cancellation, unlike cascade, revoke & delete_my_account
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.uc());
delete from public.likes where post_id = 'c1000000-0000-4000-8000-000000000001';
insert into public.likes (post_id) values ('c1000000-0000-4000-8000-000000000001');
reset role;
select is((select count(*) from private.push_outbox where recipient_id = pg_temp.ua() and actor_id = pg_temp.uc() and kind = 'like' and status = 'pending'),
  1::bigint, '7: fresh like enqueues pending outbox row');
select pg_temp.act(pg_temp.uc());
delete from public.likes where post_id = 'c1000000-0000-4000-8000-000000000001';
reset role;
select is((select count(*) from private.push_outbox where recipient_id = pg_temp.ua() and actor_id = pg_temp.uc() and kind = 'like'),
  0::bigint, '7: unlike cascades deletion of pending push_outbox row');

-- Reverse block (actor C blocks recipient A) deletes pending outbox row too.
select pg_temp.act(pg_temp.uc());
insert into public.likes (post_id) values ('c1000000-0000-4000-8000-000000000001');
insert into public.blocks (blocked_id) values (pg_temp.ua());
reset role;
select is((select count(*) from private.push_outbox where recipient_id = pg_temp.ua() and actor_id = pg_temp.uc() and status = 'pending'),
  0::bigint, '7: actor blocking recipient deletes pending push_outbox rows');
delete from public.blocks where blocker_id = pg_temp.uc() and blocked_id = pg_temp.ua();

-- Forward block (recipient A blocks actor C) deletes pending outbox row.
select pg_temp.act(pg_temp.uc());
delete from public.likes where post_id = 'c1000000-0000-4000-8000-000000000001';
insert into public.likes (post_id) values ('c1000000-0000-4000-8000-000000000001');
reset role;
select pg_temp.act(pg_temp.ua());
insert into public.blocks (blocked_id) values (pg_temp.uc());
reset role;
select is((select count(*) from private.push_outbox where recipient_id = pg_temp.ua() and actor_id = pg_temp.uc() and status = 'pending'),
  0::bigint, '7: recipient blocking actor deletes pending push_outbox rows');

-- Revoke RPC idempotency & delete_my_account cascade.
select pg_temp.act(pg_temp.ua());
select is((select public.revoke_push_token(pg_temp.ua(), pg_temp.dev(101))), true,
  '7: revoke_push_token removes A active device');
select is((select public.revoke_push_token(pg_temp.ua(), pg_temp.dev(101))), false,
  '7: second revoke_push_token call is idempotent');
select * from public.register_push_token(pg_temp.ua(), pg_temp.dev(102), 'android', 'fcm', pg_temp.tok('a_delete'));
select * from public.delete_my_account(pg_temp.ua());
reset role;

select is((select count(*) from public.push_tokens where user_id = pg_temp.ua()), 0::bigint,
  '7: delete_my_account cascades deletion of all push_tokens');
select is((select count(*) from private.push_outbox where recipient_id = pg_temp.ua() or actor_id = pg_temp.ua()),
  0::bigint, '7: delete_my_account cascades deletion of all push_outbox rows');

select * from finish();
rollback;
