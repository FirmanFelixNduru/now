-- F6-2: notification settings schema, RLS, column grants, RPC validation, cascade, and F6-1 regression.
-- Synthetic fixtures only. All changes roll back at the end of the transaction.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

create function pg_temp.id(n int) returns uuid language sql as $$
  select ('a6200000-0000-4000-a000-' || lpad(n::text, 12, '0'))::uuid
$$;

create function pg_temp.act(n int) returns void language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.id(n)::text, true),
    set_config('request.jwt.claims', json_build_object('sub', pg_temp.id(n), 'role', 'authenticated')::text, true),
    set_config('role', 'authenticated', true)
$$;

insert into auth.users(id, email, raw_user_meta_data)
select pg_temp.id(n), pg_temp.id(n)::text || '@pgtap.invalid',
  jsonb_build_object('username', 'ns' || substr(md5(random()::text || n::text), 1, 8), 'display_name', 'Settings fixture ' || n)
from generate_series(1, 3) n;

-- Give user 2 official Coach and Partner labels to verify labeled accounts have no extra access.
insert into public.account_labels(user_id, label) values
  (pg_temp.id(2), 'coach'),
  (pg_temp.id(2), 'partner');

-- 1. RLS, minimal table/column grants, and RPC security properties.
select ok(
  (select relrowsecurity from pg_class where oid = 'public.notification_settings'::regclass),
  'notification_settings RLS is enabled'
);

select ok(
  has_table_privilege('authenticated', 'public.notification_settings', 'select'),
  'authenticated has SELECT on notification_settings'
);
select ok(
  not has_table_privilege('authenticated', 'public.notification_settings', 'delete,truncate,references,trigger'),
  'authenticated has no DELETE/TRUNCATE/REFERENCES/TRIGGER on notification_settings'
);
select ok(
  has_column_privilege('authenticated', 'public.notification_settings', 'user_id', 'insert')
  and has_column_privilege('authenticated', 'public.notification_settings', 'category', 'insert')
  and has_column_privilege('authenticated', 'public.notification_settings', 'enabled', 'insert'),
  'authenticated has INSERT on (user_id, category, enabled)'
);
select ok(
  has_column_privilege('authenticated', 'public.notification_settings', 'enabled', 'update')
  and not has_column_privilege('authenticated', 'public.notification_settings', 'user_id', 'update')
  and not has_column_privilege('authenticated', 'public.notification_settings', 'category', 'update'),
  'authenticated has UPDATE only on enabled column'
);
select ok(
  not has_table_privilege('anon', 'public.notification_settings', 'select,insert,update,delete')
  and not has_column_privilege('anon', 'public.notification_settings', 'enabled', 'select,insert,update'),
  'anon has no privileges on notification_settings'
);
select ok(
  not exists (
    select 1
    from pg_class c, aclexplode(coalesce(c.relacl, '{}'::aclitem[])) a
    where c.oid = 'public.notification_settings'::regclass
      and a.grantee = 0
  ),
  'public role has no privileges on notification_settings'
);

select ok(
  (select not prosecdef and provolatile = 'v' and proconfig = array['search_path=""']
   from pg_proc
   where oid = 'public.set_notification_setting(uuid,text,boolean)'::regprocedure),
  'set_notification_setting is SECURITY INVOKER, volatile, with empty search_path'
);
select ok(
  has_function_privilege('authenticated', 'public.set_notification_setting(uuid,text,boolean)', 'execute'),
  'authenticated can execute set_notification_setting'
);
select ok(
  not has_function_privilege('anon', 'public.set_notification_setting(uuid,text,boolean)', 'execute'),
  'anon cannot execute set_notification_setting'
);
select ok(
  not has_function_privilege('service_role', 'public.set_notification_setting(uuid,text,boolean)', 'execute'),
  'service_role cannot execute set_notification_setting'
);
select ok(
  not exists (
    select 1
    from pg_proc p, aclexplode(coalesce(p.proacl, '{}'::aclitem[])) a
    where p.oid = 'public.set_notification_setting(uuid,text,boolean)'::regprocedure
      and a.grantee = 0
      and a.privilege_type = 'EXECUTE'
  ),
  'public role cannot execute set_notification_setting'
);

-- 2. Account without rows reads empty (client normalizes to all true).
select pg_temp.act(1);
select is(
  (select count(*) from public.notification_settings where user_id = pg_temp.id(1)),
  0::bigint,
  'account without rows returns 0 rows on SELECT'
);

-- 3. Insert, update, idempotency, category independence, and sequential writes via RPC.
select results_eq(
  $$ select category, enabled from public.set_notification_setting(pg_temp.id(1), 'like', false) $$,
  $$ values ('like'::text, false) $$,
  'RPC inserts like=false and returns stored row'
);
select results_eq(
  $$ select category, enabled from public.set_notification_setting(pg_temp.id(1), 'follow', false) $$,
  $$ values ('follow'::text, false) $$,
  'RPC inserts follow=false and returns stored row'
);
select results_eq(
  $$ select category, enabled from public.set_notification_setting(pg_temp.id(1), 'reply', true) $$,
  $$ values ('reply'::text, true) $$,
  'RPC inserts reply=true and returns stored row'
);

-- Idempotent write with same value.
select results_eq(
  $$ select category, enabled from public.set_notification_setting(pg_temp.id(1), 'like', false) $$,
  $$ values ('like'::text, false) $$,
  'RPC write with same value is idempotent'
);
select is(
  (select count(*) from public.notification_settings where user_id = pg_temp.id(1)),
  3::bigint,
  'idempotent write keeps exact row count'
);

-- Two different categories do not overwrite each other.
select results_eq(
  $$ select category, enabled from public.set_notification_setting(pg_temp.id(1), 'follow', true) $$,
  $$ values ('follow'::text, true) $$,
  'RPC updates follow=true'
);
select results_eq(
  $$ select category, enabled from public.notification_settings where user_id = pg_temp.id(1) order by category $$,
  $$ values ('follow'::text, true), ('like'::text, false), ('reply'::text, true) $$,
  'updating follow does not overwrite like or reply'
);

-- Sequential writes on the same category persist the final value.
select public.set_notification_setting(pg_temp.id(1), 'reply', false);
select public.set_notification_setting(pg_temp.id(1), 'reply', true);
select public.set_notification_setting(pg_temp.id(1), 'reply', false);
select is(
  (select enabled from public.notification_settings where user_id = pg_temp.id(1) and category = 'reply'),
  false,
  'sequential writes on same category keep final value'
);

-- 4. Direct column UPDATE (user_id, category) and direct DELETE denied.
select throws_ok(
  $$ update public.notification_settings set user_id = pg_temp.id(2) where category = 'like' $$,
  '42501',
  null,
  'direct UPDATE on user_id is denied'
);
select throws_ok(
  $$ update public.notification_settings set category = 'follow' where category = 'like' $$,
  '42501',
  null,
  'direct UPDATE on category is denied'
);
select throws_ok(
  $$ delete from public.notification_settings where category = 'like' $$,
  '42501',
  null,
  'direct DELETE on notification_settings is denied'
);

-- 5. RPC parameter validation (session_mismatch, invalid_notification_setting, unauthenticated).
select throws_ok(
  $$ select * from public.set_notification_setting(pg_temp.id(2), 'like', true) $$,
  '42501',
  'session_mismatch',
  'RPC rejects different p_user_id'
);
select throws_ok(
  $$ select * from public.set_notification_setting(null, 'like', true) $$,
  '42501',
  'session_mismatch',
  'RPC rejects null p_user_id'
);
select throws_ok(
  $$ select * from public.set_notification_setting(pg_temp.id(1), 'dm', true) $$,
  '22023',
  'invalid_notification_setting',
  'RPC rejects unknown category'
);
select throws_ok(
  $$ select * from public.set_notification_setting(pg_temp.id(1), null, true) $$,
  '22023',
  'invalid_notification_setting',
  'RPC rejects null category'
);
select throws_ok(
  $$ select * from public.set_notification_setting(pg_temp.id(1), 'like', null) $$,
  '22023',
  'invalid_notification_setting',
  'RPC rejects null enabled'
);

-- Authenticated role with NULL auth.uid() is rejected as unauthenticated.
reset role;
select set_config('request.jwt.claim.sub', '', true),
  set_config('request.jwt.claims', '{}', true),
  set_config('role', 'authenticated', true);
select throws_ok(
  $$ select * from public.set_notification_setting(pg_temp.id(1), 'like', true) $$,
  '42501',
  'unauthenticated',
  'RPC rejects null auth.uid()'
);
reset role;

-- 6. Cross-account access (including Coach/Partner labeled account) and anon denied.
select pg_temp.act(2);
select is(
  (select count(*) from public.notification_settings),
  0::bigint,
  'labeled Coach/Partner account sees 0 rows of another account'
);
select throws_ok(
  $$ insert into public.notification_settings(user_id, category, enabled) values (pg_temp.id(1), 'like', true) $$,
  '42501',
  null,
  'other account cannot direct INSERT for another user'
);
update public.notification_settings set enabled = true where user_id = pg_temp.id(1);
select throws_ok(
  $$ delete from public.notification_settings where user_id = pg_temp.id(1) $$,
  '42501',
  null,
  'other account cannot direct DELETE'
);
select throws_ok(
  $$ select * from public.set_notification_setting(pg_temp.id(1), 'like', true) $$,
  '42501',
  'session_mismatch',
  'other account (Coach/Partner) cannot call RPC for another user'
);
reset role;

-- Verify user 1 like remained false after user 2 attempted direct UPDATE.
select is(
  (select enabled from public.notification_settings where user_id = pg_temp.id(1) and category = 'like'),
  false,
  'other account direct UPDATE does not alter owner row'
);

set local role anon;
select throws_ok(
  $$ select * from public.notification_settings $$,
  '42501',
  null,
  'anon direct SELECT denied'
);
select throws_ok(
  $$ insert into public.notification_settings(user_id, category, enabled) values (pg_temp.id(1), 'like', true) $$,
  '42501',
  null,
  'anon direct INSERT denied'
);
select throws_ok(
  $$ update public.notification_settings set enabled = true $$,
  '42501',
  null,
  'anon direct UPDATE denied'
);
select throws_ok(
  $$ delete from public.notification_settings $$,
  '42501',
  null,
  'anon direct DELETE denied'
);
select throws_ok(
  $$ select * from public.set_notification_setting(pg_temp.id(1), 'like', true) $$,
  '42501',
  null,
  'anon RPC execute denied'
);
reset role;

-- 7. F6-1 regression: turning off all three settings keeps the Home bell fully intact.
select pg_temp.act(1);
select public.set_notification_setting(pg_temp.id(1), 'like', false);
select public.set_notification_setting(pg_temp.id(1), 'follow', false);
select public.set_notification_setting(pg_temp.id(1), 'reply', false);
select is(
  (select count(*) from public.notification_settings where user_id = pg_temp.id(1) and enabled = false),
  3::bigint,
  'recipient has all three notification categories disabled'
);
reset role;

insert into public.posts(id, author_id, text) values (pg_temp.id(10), pg_temp.id(1), 'F6-2 regression post');
insert into public.stories(id, author_id, text) values (pg_temp.id(20), pg_temp.id(1), 'F6-2 regression story');

select pg_temp.act(2);
insert into public.likes(post_id) values (pg_temp.id(10));
insert into public.follows(followee_id) values (pg_temp.id(1));
insert into public.replies(post_id, text) values (pg_temp.id(10), 'Balasan utas saat semua sakelar mati');
insert into public.story_replies(story_id, text) values (pg_temp.id(20), repeat('z', 500));
reset role;

select pg_temp.act(3);
insert into public.likes(post_id) values (pg_temp.id(10));
reset role;

-- Expire the story past 24 hours to verify full story reply still remains readable.
update public.stories
set created_at = now() - interval '3 days',
    expires_at = now() - interval '2 days'
where id = pg_temp.id(20);

select pg_temp.act(1);
select is(
  public.my_notification_unread_count(),
  4,
  'F6-1 regression: unread bell count is still 4 with all settings disabled'
);
select is(
  (select count(*) from public.my_notifications()),
  4::bigint,
  'F6-1 regression: my_notifications still returns 4 display rows'
);
select is(
  (select "othersCount" from public.my_notifications() where kind = 'like'),
  1,
  'F6-1 regression: two likes still collapse into one group row'
);
select is(
  (select cardinality("unreadEventIds") from public.my_notifications() where kind = 'like'),
  2,
  'F6-1 regression: like group carries both unread event ids'
);
select is(
  (select excerpt from public.my_notifications() where kind = 'story_reply'),
  repeat('z', 500),
  'F6-1 regression: expired story reply still returns full 500 characters'
);

select lives_ok(
  $$ select public.mark_notifications_read(array(
       select unnest("unreadEventIds") from public.my_notifications()
     )) $$,
  'F6-1 regression: mark_notifications_read works with all settings disabled'
);
select is(
  public.my_notification_unread_count(),
  0,
  'F6-1 regression: unread bell count becomes 0 after mark_notifications_read'
);
reset role;

-- 8. ON DELETE CASCADE when owner account is deleted.
delete from auth.users where id = pg_temp.id(1);
select is(
  (select count(*) from public.notification_settings where user_id = pg_temp.id(1)),
  0::bigint,
  'ON DELETE CASCADE removes notification_settings when account is deleted'
);

select * from finish();
rollback;
