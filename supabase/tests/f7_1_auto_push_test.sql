-- F7-1-AUTO-PUSH pgTAP tests: service_role RPC wrappers, 12 definer allowlist integrity,
-- private.notify_push_worker & private.dispatch_due_push_outbox security, pg_cron schedule,
-- and safe zero-op trigger behavior when Vault secrets are absent.
begin;
select plan(18);

create function pg_temp.act(uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
  set local role authenticated;
end $$;

create function pg_temp.ua() returns uuid language sql immutable as $$ select 'a2000000-0000-4000-8000-000000000001'::uuid $$;
create function pg_temp.ub() returns uuid language sql immutable as $$ select 'a2000000-0000-4000-8000-000000000002'::uuid $$;

insert into auth.users (id, instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_user_meta_data, created_at, updated_at)
values
  (pg_temp.ua(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'autopush.a@example.test', 'x', now(), '{"username":"autopush.a","display_name":"Auto A"}'::jsonb, now(), now()),
  (pg_temp.ub(), '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
   'autopush.b@example.test', 'x', now(), '{"username":"autopush.b","display_name":"Auto B"}'::jsonb, now(), now());

-- 1. Extensions & pg_cron schedule
select ok(exists(select 1 from pg_extension where extname = 'pg_net'), '1: pg_net extension installed');
select ok(exists(select 1 from pg_extension where extname = 'pg_cron'), '1: pg_cron extension installed');
select ok(exists(select 1 from cron.job where jobname = 'push_outbox_dispatch_due' and schedule = '* * * * *'),
  '1: pg_cron job push_outbox_dispatch_due scheduled every minute');

-- 2. service_*_push_outbox RBAC and SECURITY DEFINER properties
select ok(
  has_function_privilege('service_role', 'public.service_claim_push_outbox(int)', 'execute')
  and has_function_privilege('service_role', 'public.service_complete_push_outbox(bigint,text,text,text[])', 'execute')
  and has_function_privilege('service_role', 'public.service_purge_push_outbox(interval)', 'execute'),
  '2: service_role can execute all three service_*_push_outbox wrappers');

select ok(
  not has_function_privilege('anon', 'public.service_claim_push_outbox(int)', 'execute')
  and not has_function_privilege('anon', 'public.service_complete_push_outbox(bigint,text,text,text[])', 'execute')
  and not has_function_privilege('anon', 'public.service_purge_push_outbox(interval)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_claim_push_outbox(int)', 'execute')
  and not has_function_privilege('authenticated', 'public.service_complete_push_outbox(bigint,text,text,text[])', 'execute')
  and not has_function_privilege('authenticated', 'public.service_purge_push_outbox(interval)', 'execute'),
  '2: anon and authenticated cannot execute service_*_push_outbox wrappers');

select is(
  (select array_agg(p.proname::text order by p.proname)
   from pg_proc p
   where p.oid in (
     'public.service_claim_push_outbox(int)'::regprocedure,
     'public.service_complete_push_outbox(bigint,text,text,text[])'::regprocedure,
     'public.service_purge_push_outbox(interval)'::regprocedure
   )
     and p.prosecdef
     and p.proconfig = array['search_path=""']),
  array['service_claim_push_outbox', 'service_complete_push_outbox', 'service_purge_push_outbox'],
  '2: all three service wrappers are SECURITY DEFINER with empty search_path');

-- 3. 12 SECURITY DEFINER allowlist for authenticated remains untouched
select is(
  (select array_agg(p.proname::text order by p.proname::text collate "C") from pg_proc p
    where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'execute')),
  array['blocked_between', 'delete_my_account', 'has_blocked', 'health_access', 'hidden_reportable', 'is_username_available', 'mark_notifications_read', 'media_referenced', 'my_streak', 'received_reportable',
    'save_onboarding', 'update_profile'],
  '3: 12 authenticated SECURITY DEFINER allowlist remains unchanged');

-- 4. private.notify_push_worker & private.dispatch_due_push_outbox security
select ok(
  not has_function_privilege('anon', 'private.notify_push_worker()', 'execute')
  and not has_function_privilege('authenticated', 'private.notify_push_worker()', 'execute')
  and not has_function_privilege('service_role', 'private.notify_push_worker()', 'execute')
  and not has_function_privilege('anon', 'private.dispatch_due_push_outbox()', 'execute')
  and not has_function_privilege('authenticated', 'private.dispatch_due_push_outbox()', 'execute')
  and not has_function_privilege('service_role', 'private.dispatch_due_push_outbox()', 'execute'),
  '4: private worker triggers/dispatchers are revoked from anon, authenticated, and service_role');

select ok(
  (select p.prosecdef and p.proconfig = array['search_path=""']
   from pg_proc p where p.oid = 'private.notify_push_worker()'::regprocedure)
  and (select p.prosecdef and p.proconfig = array['search_path=""']
   from pg_proc p where p.oid = 'private.dispatch_due_push_outbox()'::regprocedure),
  '4: private.notify_push_worker and dispatch_due_push_outbox are SECURITY DEFINER with empty search_path');

-- 5. Runtime rejection for anon/authenticated and success for service_role
set local role anon;
select throws_ok('select * from public.service_claim_push_outbox(10)', '42501', null, '5: anon blocked from service_claim_push_outbox');
reset role;

select pg_temp.act(pg_temp.ua());
select throws_ok('select * from public.service_claim_push_outbox(10)', '42501', null, '5: authenticated blocked from service_claim_push_outbox');

-- Register token as A, follow A as B -> enqueue succeeds (notify_push_worker is safe zero-op without Vault secrets)
select lives_ok(
  format('select * from public.register_push_token(%L, %L, %L, %L, %L)',
    pg_temp.ua(), 'b2000000-0000-4000-8000-000000000001'::uuid, 'android', 'fcm', 'fcm_auto_tok_' || repeat('z1Y2x3W4', 4)),
  '5: user A registers push token');
reset role;

select pg_temp.act(pg_temp.ub());
select lives_ok(
  format('insert into public.follows (followee_id) values (%L)', pg_temp.ua()),
  '5: user B follows A without error when Vault secrets are absent');
reset role;

select is((select count(*)::int from private.push_outbox where recipient_id = pg_temp.ua()), 1,
  '5: push_outbox row enqueued cleanly');

select set_config('pg_temp.claimed_id',
  (select id::text from private.push_outbox where recipient_id = pg_temp.ua() limit 1), true);

-- Call as service_role
set local role service_role;
select is((select count(*)::int from public.service_claim_push_outbox(10)), 1,
  '5: service_role claims 1 outbox row via wrapper');
select is(public.service_complete_push_outbox(
  current_setting('pg_temp.claimed_id')::bigint,
  'sent', null, '{}'::text[]), true,
  '5: service_role completes outbox row via wrapper');
select is(public.service_purge_push_outbox(interval '7 days'), 0,
  '5: service_role runs service_purge_push_outbox without error');
reset role;

select lives_ok('select private.dispatch_due_push_outbox()',
  '5: dispatch_due_push_outbox is zero-op without error when Vault secrets are absent');

select * from finish();
rollback;
