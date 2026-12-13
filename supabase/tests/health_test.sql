-- F7-2: synthetic accounts only; every fixture and mutation rolls back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

select set_config('f72.' || k, gen_random_uuid()::text, true)
from unnest(array['a', 'b', 'c1', 'c2', 'tombstone', 'eraseop']) k;
create function pg_temp.uid(k text) returns uuid language sql as $$ select current_setting('f72.' || k)::uuid $$;
create function pg_temp.act(k text) returns void language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.uid(k)::text, true),
    set_config('request.jwt.claims', json_build_object('sub', pg_temp.uid(k), 'role', 'authenticated')::text, true),
    set_config('role', 'authenticated', true)
$$;
create function pg_temp.today() returns date language sql as $$ select (clock_timestamp() at time zone 'Asia/Jakarta')::date $$;
create function pg_temp.day(ago int default 0, steps int default 10, calories int default 20, minutes int default 1, sessions int default 1)
returns jsonb language sql as $$ select jsonb_build_object('day', pg_temp.today() - ago, 'steps', steps, 'calories', calories, 'exercise_minutes', minutes, 'exercise_sessions', sessions) $$;
create function pg_temp.access(connection text, operation text, revision int default null, daily jsonb default null)
returns int language sql as $$ select public.health_access(auth.uid(), pg_temp.uid(connection), operation, revision, daily,
  case when operation = 'erase' then pg_temp.uid('eraseop') else null end) $$;

insert into auth.users (id, email, raw_user_meta_data)
select pg_temp.uid(k), pg_temp.uid(k)::text || '@pgtap.invalid',
  jsonb_build_object('username', 'qh' || substr(md5(pg_temp.uid(k)::text), 1, 14), 'display_name', 'QA health')
from unnest(array['a', 'b']) k;

select ok((select relrowsecurity from pg_class where oid = 'public.health_daily'::regclass), 'daily RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'private.health_consents'::regclass), 'consent RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'private.health_erases'::regclass), 'erase operation RLS enabled');
select ok(p.prosecdef and p.proconfig = array['search_path=""'], 'RPC definer has empty search path')
from pg_proc p where p.oid = 'public.health_access(uuid,uuid,text,int,jsonb,uuid)'::regprocedure;
select is(has_function_privilege(r, 'public.health_access(uuid,uuid,text,int,jsonb,uuid)', 'execute'), r = 'authenticated', 'RPC execute restricted: ' || r)
from unnest(array['public', 'anon', 'authenticated', 'service_role']) r;
select is(has_table_privilege(r, 'public.health_daily', privilege), r = 'authenticated' and privilege = 'SELECT', 'daily grant ' || r || ' ' || privilege)
from unnest(array['anon', 'authenticated', 'service_role']) r cross join unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE']) privilege;
select ok(not has_table_privilege('authenticated', 'private.health_consents', 'SELECT,INSERT,UPDATE,DELETE'), 'consents have no client table access');
select ok(not has_table_privilege('authenticated', 'private.health_erases', 'SELECT,INSERT,UPDATE,DELETE'), 'erase operations have no client table access');

set local role anon;
select throws_ok($$select public.health_access(pg_temp.uid('a'), pg_temp.uid('c1'), 'connect')$$, '42501', null, 'anonymous cannot invoke health RPC');
reset role;
select pg_temp.act('a');
select throws_ok($$insert into public.health_daily values (auth.uid(), current_date, 0, 0, 0, 0, now())$$, '42501', null, 'direct insert denied');
select throws_ok($$update public.health_daily set steps = 2$$, '42501', null, 'direct update denied');
select throws_ok($$delete from public.health_daily$$, '42501', null, 'direct delete denied');
select throws_ok($$select * from private.health_consents$$, '42501', null, 'consents cannot be read');
select throws_ok(format('select public.health_access(%L,%L,%L)', pg_temp.uid('b'), pg_temp.uid('c1'), operation), '42501', 'session_mismatch', 'UID mismatch denied: ' || operation)
from unnest(array['connect', 'lease', 'sync', 'disconnect', 'erase']) operation;
select throws_ok($$select public.health_access(auth.uid(), null, 'connect')$$, '22023', 'invalid_health_request', 'null connection rejected');
select throws_ok($$select pg_temp.access('c1', 'unknown')$$, '22023', 'invalid_health_request', 'unknown action rejected');
select throws_ok($$select public.health_access(auth.uid(),pg_temp.uid('c1'),'erase')$$, '22023', 'invalid_health_request', 'erase requires idempotency operation ID');
select throws_ok($$select public.health_access(auth.uid(),pg_temp.uid('c1'),'connect',null,null,pg_temp.uid('eraseop'))$$, '22023', 'invalid_health_request', 'operation ID cannot be supplied for connect');
select is(pg_temp.access('c1', 'connect'), 1, 'first consent starts revision one');
select is(pg_temp.access('c1', 'connect'), 1, 'connect idempotent while active');
select is(pg_temp.access('c1', 'lease'), 1, 'lease gives revision');
select is(pg_temp.access('c1', 'sync', 1, jsonb_build_array(pg_temp.day())), 1, 'valid batch sync');
select is((select count(*) from public.health_daily), 1::bigint, 'own summary visible');
select is((select steps from public.health_daily), 10, 'summary saved');
select throws_ok($$select pg_temp.access('c1','sync',null,jsonb_build_array(pg_temp.day()))$$, '42501', 'stale_health_consent', 'missing lease rejected');
select throws_ok($$select pg_temp.access('c1','sync',2,jsonb_build_array(pg_temp.day()))$$, '42501', 'stale_health_consent', 'wrong revision rejected');
select throws_ok($$select pg_temp.access('c1','sync',1,null)$$, '22023', 'invalid_health_batch', 'null batch rejected');
select throws_ok($$select pg_temp.access('c1','sync',1,'{}')$$, '22023', 'invalid_health_batch', 'object batch rejected');
select throws_ok($$select pg_temp.access('c1','sync',1,'[]')$$, '22023', 'invalid_health_batch', 'empty batch rejected');
select throws_ok($$select pg_temp.access('c1','sync',1,(select jsonb_agg(pg_temp.day()) from generate_series(1,8)))$$, '22023', 'invalid_health_batch', 'oversized batch rejected');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day(7)))$$, '23514', 'invalid_health_day', 'outside seven WIB days rejected');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day(-1)))$$, '23514', 'invalid_health_day', 'future day rejected');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day(),pg_temp.day()))$$, '21000', null, 'duplicate day rejected atomically');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day(0,200001)))$$, '23514', null, 'step maximum enforced');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day(0,-1)))$$, '23514', null, 'negative steps rejected');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day(0,10,25001)))$$, '23514', null, 'calorie maximum enforced');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day(0,10,20,1441)))$$, '23514', null, 'minutes maximum enforced');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day(0,10,20,1,51)))$$, '23514', null, 'session maximum enforced');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day(0,10,20,0,1)))$$, '23514', null, 'sessions require positive duration');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day(0,10,20,1,0)))$$, '23514', null, 'duration requires sessions');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day(1),pg_temp.day(0,200001)))$$, '23514', null, 'invalid row rejects whole batch');
select is((select count(*) from public.health_daily), 1::bigint, 'failed batch writes no valid prefix');
select is((select days from public.my_streak()), 1, 'exercise makes today active');
select is((select active_today from public.my_streak()), true, 'today exercise flagged active');
select is((select days from public.my_streak(auth.uid())), 1, 'guarded streak returns own exercise');
select throws_ok($$select * from public.my_streak(pg_temp.uid('b'))$$, '42501', 'session_mismatch', 'guarded streak rejects another account UID');
select ok(not p.prosecdef and p.proconfig = array['search_path=""'], 'guarded streak is invoker with empty search path')
from pg_proc p where p.oid = 'public.my_streak(uuid)'::regprocedure;

reset role;
select pg_temp.act('b');
select is((select count(*) from public.health_daily), 0::bigint, 'other account sees no health rows');
select is((select days from public.my_streak()), 0, 'other account cannot inherit exercise streak');
select throws_ok($$select pg_temp.access('c1','lease')$$, '42501', 'stale_health_consent', 'UUID alone gives other account no lease');
reset role;
select pg_temp.act('a');
select lives_ok($$select pg_temp.access('c1','disconnect')$$, 'disconnect succeeds');
select throws_ok($$select pg_temp.access('c1','sync',1,jsonb_build_array(pg_temp.day()))$$, '42501', 'stale_health_consent', 'disconnect rejects old upload');
select throws_ok($$select pg_temp.access('c1','connect')$$, '42501', 'stale_health_consent', 'revoked UUID cannot reconnect');
select is((select count(*) from public.health_daily), 1::bigint, 'disconnect preserves summary');
select lives_ok($$select pg_temp.access('tombstone','disconnect')$$, 'disconnect before connect creates tombstone');
select throws_ok($$select pg_temp.access('tombstone','connect')$$, '42501', 'stale_health_consent', 'delayed first connect blocked by tombstone');
select is(pg_temp.access('c2','connect'), 1, 'new opt-in UUID can connect');
select lives_ok($$select pg_temp.access('c1','erase')$$, 'erase using disconnected device succeeds');
select is((select count(*) from public.health_daily), 0::bigint, 'erase removes all own summaries');
select throws_ok($$select pg_temp.access('c2','sync',1,jsonb_build_array(pg_temp.day()))$$, '42501', 'stale_health_consent', 'erase fences other device old lease');
select is(pg_temp.access('c2','lease'), 2, 'other active device obtains new revision after erase');
select is(pg_temp.access('c2','sync',2,jsonb_build_array(pg_temp.day(0,200000,25000,0,0),pg_temp.day(6,1,1,1,1))), 2, 'boundary values and oldest writable day accepted');
select lives_ok($$select pg_temp.access('c1','erase')$$, 'same erase operation can be replayed');
select is((select count(*) from public.health_daily), 2::bigint, 'replayed erase preserves summaries synced after the first erase');
select is(pg_temp.access('c2','lease'), 2, 'replayed erase does not invalidate fresh leases');
select is((select days from public.my_streak()), 0, 'steps and calories alone do not count today');
select is((select active_today from public.my_streak()), false, 'steps alone not active today');
select is(pg_temp.access('c2','sync',2,jsonb_build_array(pg_temp.day(),pg_temp.day(1),pg_temp.day(2))), 2, 'consecutive exercise days');
set local timezone = 'America/New_York';
select is((select days from public.my_streak()), 3, 'health streak uses saved WIB dates regardless session timezone');
select lives_ok($$select public.delete_my_account(auth.uid())$$, 'synthetic account deletion succeeds');
reset role;
select is((select count(*) from public.health_daily where user_id=pg_temp.uid('a')), 0::bigint, 'account deletion cascades health summaries');
select is((select count(*) from private.health_consents where user_id=pg_temp.uid('a')), 0::bigint, 'account deletion cascades consent tombstones');
select is((select count(*) from private.health_erases where user_id=pg_temp.uid('a')), 0::bigint, 'account deletion cascades erase operation IDs');
select is((select count(*) from public.profiles where id=pg_temp.uid('b')), 1::bigint, 'other account survives deletion');
select * from finish();
rollback;
