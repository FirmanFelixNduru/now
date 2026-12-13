-- F6-1 audit regressions: initiating-session identity and BEFORE source guards.
-- Synthetic fixtures and every mutation roll back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
create function pg_temp.guard_id(n int) returns uuid language sql as $$
  select ('a6200000-0000-4000-a000-' || lpad(n::text,12,'0'))::uuid
$$;
insert into auth.users(id,email,raw_user_meta_data)
select pg_temp.guard_id(n),pg_temp.guard_id(n)::text || '@pgtap.invalid',
  jsonb_build_object('username','ng' || substr(md5(random()::text),1,8),'display_name','Guard fixture')
from generate_series(1,3) n;
insert into public.posts(id,author_id,text) values(pg_temp.guard_id(10),pg_temp.guard_id(1),'Training');
insert into public.stories(id,author_id,text) values(pg_temp.guard_id(20),pg_temp.guard_id(1),'Run');

select ok(not prosecdef and proconfig=array['search_path=""'],'guard RPC is invoker with empty search path: ' || proname)
from pg_proc where oid in ('public.set_following_for_session(uuid,uuid,boolean)'::regprocedure,
  'public.set_blocking_for_session(uuid,uuid,boolean)'::regprocedure);
select ok(has_function_privilege('authenticated',f,'execute')
  and not has_function_privilege('anon',f,'execute')
  and not has_function_privilege('service_role',f,'execute'), 'guard RPC is authenticated-only: ' || f)
from unnest(array['public.set_following_for_session(uuid,uuid,boolean)',
  'public.set_blocking_for_session(uuid,uuid,boolean)']) f;
select set_config('request.jwt.claim.sub',pg_temp.guard_id(2)::text,true);
set local role authenticated;
select throws_ok($$select public.set_following_for_session(pg_temp.guard_id(3),pg_temp.guard_id(1),true)$$,
  '42501','session_mismatch','stale session cannot follow');
select throws_ok($$select public.set_blocking_for_session(pg_temp.guard_id(3),pg_temp.guard_id(1),true)$$,
  '42501','session_mismatch','stale session cannot block');
reset role;
select is((select count(*) from public.follows where followee_id=pg_temp.guard_id(1)),0::bigint,'mismatched follow stored no source');
select is((select count(*) from public.blocks where blocked_id=pg_temp.guard_id(1)),0::bigint,'mismatched block stored no source');
select is((select count(*) from public.notifications where recipient_id=pg_temp.guard_id(1)),0::bigint,'mismatched follow emitted no notification');

insert into public.follows(follower_id,followee_id) values(pg_temp.guard_id(2),pg_temp.guard_id(1));
insert into public.blocks(blocker_id,blocked_id) values(pg_temp.guard_id(3),pg_temp.guard_id(1));
set local role authenticated;
select throws_ok($$select public.set_following_for_session(pg_temp.guard_id(3),pg_temp.guard_id(1),false)$$,
  '42501','session_mismatch','stale session cannot unfollow');
select throws_ok($$select public.set_blocking_for_session(pg_temp.guard_id(3),pg_temp.guard_id(1),false)$$,
  '42501','session_mismatch','stale session cannot unblock');
reset role;
select is((select count(*) from public.follows where follower_id=pg_temp.guard_id(2) and followee_id=pg_temp.guard_id(1)),1::bigint,'mismatched unfollow leaves source intact');
select is((select count(*) from public.blocks where blocker_id=pg_temp.guard_id(3) and blocked_id=pg_temp.guard_id(1)),1::bigint,'mismatched unblock leaves source intact');

-- Superuser bypasses RLS here: rejection must come from the source BEFORE trigger.
insert into public.blocks(blocker_id,blocked_id) values(pg_temp.guard_id(1),pg_temp.guard_id(2));
-- The story recipient trigger derives sender_id from the JWT even for a superuser.
select set_config('request.jwt.claim.sub',pg_temp.guard_id(2)::text,true);
select throws_ok($$insert into public.likes(post_id,user_id) values(pg_temp.guard_id(10),pg_temp.guard_id(2))$$,
  '42501',null,'BEFORE likes guard rejects recipient blocking actor');
select throws_ok($$insert into public.replies(post_id,author_id,text) values(pg_temp.guard_id(10),pg_temp.guard_id(2),'Hidden')$$,
  '42501',null,'BEFORE replies guard rejects recipient blocking actor');
select throws_ok($$insert into public.story_replies(story_id,sender_id,text) values(pg_temp.guard_id(20),pg_temp.guard_id(2),'Hidden')$$,
  '42501',null,'BEFORE story replies guard rejects recipient blocking actor');
select set_config('request.jwt.claim.sub',pg_temp.guard_id(3)::text,true);
select throws_ok($$insert into public.likes(post_id,user_id) values(pg_temp.guard_id(10),pg_temp.guard_id(3))$$,
  '42501',null,'BEFORE likes guard rejects actor blocking recipient');
select throws_ok($$insert into public.replies(post_id,author_id,text) values(pg_temp.guard_id(10),pg_temp.guard_id(3),'Hidden')$$,
  '42501',null,'BEFORE replies guard rejects actor blocking recipient');
select throws_ok($$insert into public.story_replies(story_id,sender_id,text) values(pg_temp.guard_id(20),pg_temp.guard_id(3),'Hidden')$$,
  '42501',null,'BEFORE story replies guard rejects actor blocking recipient');
select is((select count(*) from public.likes where post_id=pg_temp.guard_id(10)),0::bigint,'blocked likes not stored');
select is((select count(*) from public.replies where post_id=pg_temp.guard_id(10)),0::bigint,'blocked replies not stored');
select is((select count(*) from public.story_replies where story_id=pg_temp.guard_id(20)),0::bigint,'blocked story replies not stored');
select is((select count(*) from public.notifications where recipient_id=pg_temp.guard_id(1)),0::bigint,'blocked sources emitted no notification');
select * from finish();
rollback;
