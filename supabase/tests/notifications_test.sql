-- F6-1: source events, RLS, grouping, snapshot acknowledgements and source lifecycle.
-- Synthetic fixtures only. All changes, including broadcasts, roll back.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();
create function pg_temp.id(n int) returns uuid language sql as $$
  select ('a6100000-0000-4000-a000-' || lpad(n::text,12,'0'))::uuid
$$;
create function pg_temp.act(n int) returns void language sql as $$
  select set_config('request.jwt.claim.sub', pg_temp.id(n)::text, true),
    set_config('request.jwt.claims', json_build_object('sub',pg_temp.id(n),'role','authenticated')::text,true),
    set_config('role','authenticated',true)
$$;
insert into auth.users(id,email,raw_user_meta_data)
select pg_temp.id(n),pg_temp.id(n)::text || '@pgtap.invalid',
  jsonb_build_object('username','nt' || substr(md5(random()::text),1,8),'display_name','Notification fixture')
from generate_series(1,4) n;
insert into public.posts(id,author_id,text) values(pg_temp.id(10),pg_temp.id(1),'Training');
insert into public.stories(id,author_id,text) values(pg_temp.id(20),pg_temp.id(1),'Run');

select ok((select relrowsecurity from pg_class where oid='public.notifications'::regclass),'notification RLS enabled');
select ok(not has_table_privilege('authenticated','public.notifications','insert,update,delete'),'client has no notification write grants');
select ok(not has_function_privilege('anon',f,'execute'),'anon cannot call ' || f)
from unnest(array['public.my_notifications(timestamptz,text)','public.my_notification_unread_count()','public.mark_notifications_read(uuid[])']) f;
select ok(not has_function_privilege('authenticated',p.oid,'execute'),'client cannot call private trigger ' || p.proname)
from pg_proc p where p.pronamespace='private'::regnamespace and p.proname in
  ('record_notification','notify_follow_change','invalidate_notifications','notify_notification_changes','notify_block_change');
select ok(not prosecdef and proconfig=array['search_path=""'],'read RPC uses invoker and empty search path: ' || proname)
from pg_proc where oid in ('public.my_notifications(timestamptz,text)'::regprocedure,'public.my_notification_unread_count()'::regprocedure);

select pg_temp.act(2);
insert into public.likes(post_id) values(pg_temp.id(10));
insert into public.follows(followee_id) values(pg_temp.id(1));
insert into public.replies(post_id,text) values(pg_temp.id(10),repeat('r',150));
insert into public.story_replies(story_id,text) values(pg_temp.id(20),repeat('s',500));
select is((select count(*) from public.notifications),0::bigint,'actor cannot read recipient events');
select is_empty('select * from public.my_notifications()','actor RPC cannot read recipient events');
select is(public.my_notification_unread_count(),0,'actor badge excludes recipient events');
select throws_ok($$ insert into public.notifications(kind,actor_id,recipient_id,created_at) values('follow',pg_temp.id(2),pg_temp.id(1),now()) $$,'42501',null,'client cannot forge events');
select throws_ok($$ update public.notifications set read_at=now() $$,'42501',null,'direct acknowledgement denied');
select throws_ok($$ delete from public.notifications $$,'42501',null,'client cannot delete events');
reset role;
select is((select count(*) from public.notifications where recipient_id=pg_temp.id(1)),4::bigint,'four source triggers record correct recipient');
select is((select created_at from public.notifications where reply_id=(select id from public.replies where text=repeat('r',150))),
  (select created_at from public.replies where id=(select id from public.replies where text=repeat('r',150))),'event preserves source time');

select pg_temp.act(3);
insert into public.likes(post_id) values(pg_temp.id(10));
select is_empty('select * from public.my_notifications()','third user sees no private story reply');
select is(public.my_notification_unread_count(),0,'third user badge empty');
reset role;
select pg_temp.act(1);
insert into public.likes(post_id) values(pg_temp.id(10));
insert into public.replies(post_id,text) values(pg_temp.id(10),'Own reply');
select is((select count(*) from public.notifications),5::bigint,'self interactions produce no notification');
select is((select count(*) from public.my_notifications()),4::bigint,'two likes collapse into one display row');
select is(public.my_notification_unread_count(),4,'badge counts display rows, not events');
select is((select "othersCount" from public.my_notifications() where kind='like'),1,'like group has one other visible actor');
select is((select cardinality("unreadEventIds") from public.my_notifications() where kind='like'),2,'like snapshot contains both event ids');
select is((select char_length(excerpt) from public.my_notifications() where kind='reply'),100,'reply excerpt limited to 100 characters');
select is((select excerpt from public.my_notifications() where kind='story_reply'),repeat('s',500),'story reply returns full 500 characters');
select is((select "postId" from public.my_notifications() where kind='reply'),pg_temp.id(10),'reply resolves post navigation target');
select is((select "postId" from public.my_notifications() where kind='story_reply'),null::uuid,'story has no navigation target');
select throws_ok($$ select public.mark_notifications_read(null) $$,'22023','invalid_notification_ids','null snapshot rejected');
select throws_ok($$ select public.mark_notifications_read(array[null]::uuid[]) $$,'22023','invalid_notification_ids','null event id rejected');
select throws_ok($$ select public.mark_notifications_read(array[[pg_temp.id(1)]]) $$,'22023','invalid_notification_ids','multidimensional snapshot rejected');
select lives_ok($$ select public.mark_notifications_read('{}') $$,'empty snapshot accepted');
select lives_ok($$ select public.mark_notifications_read(array[pg_temp.id(999)]) $$,'unknown snapshot id accepted without disclosure');
create temp table snapshot as select id from public.notifications;
grant select on snapshot to authenticated;
reset role;
-- A third like arrives after the recipient fetched its snapshot.
select pg_temp.act(4);
insert into public.likes(post_id) values(pg_temp.id(10));
reset role;
select pg_temp.act(1);
select public.mark_notifications_read(array(select id from snapshot));
select is(public.my_notification_unread_count(),1,'new like after fetch remains unread');
select is((select cardinality("unreadEventIds") from public.my_notifications() where kind='like'),1,'ack only covers snapshot ids');
create temp table first_read as select id,read_at from public.notifications where read_at is not null;
select public.mark_notifications_read(array(select id from snapshot));
select is((select count(*) from public.notifications n join first_read r using(id) where n.read_at<>r.read_at),0::bigint,'repeated acknowledgement preserves first timestamp');
select public.mark_notifications_read(array(select id from public.notifications));
select is(public.my_notification_unread_count(),0,'all visible snapshots read');
reset role;

-- Equal timestamps are ordered using notification ids before grouping.
update public.notifications set created_at='2026-12-01' where kind='like' and actor_id in(pg_temp.id(2),pg_temp.id(3));
update public.notifications set created_at='2026-11-30' where kind='like' and actor_id=pg_temp.id(4);
select pg_temp.act(1);
select is((select "actorId" from public.my_notifications() where kind='like'),
  (select actor_id from public.notifications where kind='like' order by created_at desc,id desc limit 1),'equal-time representative deterministic');
select is((select count(*) from public.my_notifications((select "createdAt" from public.my_notifications() limit 1),(select id from public.my_notifications() limit 1))),3::bigint,'keyset cursor excludes first row');
insert into public.blocks(blocked_id) values(pg_temp.id(2));
select is((select count(*) from public.my_notifications()),1::bigint,'block hides actor follow, reply and story text');
select is((select "othersCount" from public.my_notifications() where kind='like'),1,'blocked actor removed before grouping');
select ok((select "actorId"<>pg_temp.id(2) from public.my_notifications() where kind='like'),'blocked actor never represents group');
reset role;
select is((select count(*) from public.notifications where kind='follow' and actor_id=pg_temp.id(2)),0::bigint,'block deletes follow event');
select pg_temp.act(1);
delete from public.blocks where blocked_id=pg_temp.id(2);
select is((select count(*) from public.my_notifications()),3::bigint,'unblock restores likes and replies but not follow');
select is(public.my_notification_unread_count(),0,'unblock preserves read state');
reset role;
select pg_temp.act(2);
insert into public.blocks(blocked_id) values(pg_temp.id(1));
reset role;
select pg_temp.act(1);
select is((select count(*) from public.my_notifications()),1::bigint,'reverse-direction block hides same private data');
reset role;
select pg_temp.act(2);
delete from public.blocks where blocked_id=pg_temp.id(1);
delete from public.likes where post_id=pg_temp.id(10);
insert into public.likes(post_id) values(pg_temp.id(10));
reset role;
select pg_temp.act(1);
select is(public.my_notification_unread_count(),1,'relike creates new unread event');
select ok(not exists(select 1 from public.notifications n join snapshot s using(id) where n.kind='like' and n.actor_id=pg_temp.id(2)),'relike uses new event id');
reset role;
select pg_temp.act(2);
insert into public.follows(followee_id) values(pg_temp.id(1));
delete from public.follows where followee_id=pg_temp.id(1);
reset role;
select is((select count(*) from public.notifications where kind='follow' and recipient_id=pg_temp.id(1)),0::bigint,'unfollow removes event');
select pg_temp.act(2);
insert into public.follows(followee_id) values(pg_temp.id(1));
reset role;
select pg_temp.act(1);
select ok((select not read from public.my_notifications() where kind='follow'),'refollow creates unread event');
select ok((select not "followingActor" from public.my_notifications() where kind='follow'),'follow-back reflects current relation');
insert into public.follows(followee_id) values(pg_temp.id(2));
select ok((select "followingActor" from public.my_notifications() where kind='follow'),'follow-back updates relation');
reset role;

-- Expired story media remains hidden while its private reply remains readable.
update public.stories set created_at=now()-interval '3 days',expires_at=now()-interval '2 days' where id=pg_temp.id(20);
select pg_temp.act(1);
select is((select excerpt from public.my_notifications() where kind='story_reply'),repeat('s',500),'expired story retains private reply text');
reset role;
delete from public.story_replies where id=(select id from public.story_replies where text=repeat('s',500));
delete from public.replies where id=(select id from public.replies where text=repeat('r',150));
select pg_temp.act(1);
select is((select count(*) from public.my_notifications() where kind in('reply','story_reply')),0::bigint,'moderation deletes dependent reply notifications');
reset role;
delete from public.posts where id=pg_temp.id(10);
select is((select count(*) from public.notifications where kind='like' and recipient_id=pg_temp.id(1)),0::bigint,'post moderation cascades like events');
delete from auth.users where id=pg_temp.id(2);
select is((select count(*) from public.notifications where actor_id=pg_temp.id(2) or recipient_id=pg_temp.id(2)),0::bigint,'account deletion cascades actor and recipient events');
set local role anon;
select throws_ok('select * from public.notifications','42501',null,'anonymous direct read denied');
select throws_ok('select * from public.my_notifications()','42501',null,'anonymous RPC denied');
select throws_ok('select public.my_notification_unread_count()','42501',null,'anonymous badge denied');
select throws_ok($$ select public.mark_notifications_read('{}') $$,'42501',null,'anonymous acknowledgement denied');
reset role;
select * from finish();
rollback;
