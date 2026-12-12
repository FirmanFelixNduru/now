-- F3-3 acceptance criteria 10.1 items 1-10 (community tables, RLS, triggers, views).
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(225);

-- Fixed ids so the policies and paths can be written inline.
create function pg_temp.ua() returns uuid language sql as $$ select 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid $$;
create function pg_temp.ub() returns uuid language sql as $$ select 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid $$;
create function pg_temp.uc() returns uuid language sql as $$ select 'cccccccc-cccc-cccc-cccc-cccccccccccc'::uuid $$;
-- Path inside a user's folder.
create function pg_temp.pa(n text) returns text language sql as $$ select pg_temp.ua()::text || '/' || n $$;
create function pg_temp.pb(n text) returns text language sql as $$ select pg_temp.ub()::text || '/' || n $$;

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

-- Inserts a post or story row through the client-writable columns.
create function pg_temp.ins(tbl text, p_text text, kind text, path text, thumb text,
  w int, h int, d int) returns void language plpgsql as $$
begin
  execute format(
    'insert into public.%I (text, media_kind, media_path, thumb_path, media_width, media_height, media_duration_ms) values ($1,$2,$3,$4,$5,$6,$7)',
    tbl) using p_text, kind, path, thumb, w, h, d;
end $$;

-- Deletes every row the caller may delete and returns how many went.
create function pg_temp.del(tbl text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute format('with d as (delete from public.%I returning 1) select count(*) from d', tbl) into n;
  return n;
end $$;

create temp table app_tables (name text);
insert into app_tables values ('posts'), ('replies'), ('likes'), ('follows'), ('stories'),
  ('story_views'), ('story_replies');
create temp table app_views (name text);
insert into app_views values ('post_list'), ('story_list');
create temp table media_tables (name text);
insert into media_tables values ('posts'), ('stories');
grant select on app_tables, app_views, media_tables to anon, authenticated;

select pg_temp.mk(pg_temp.ua(), 'alice.t');
select pg_temp.mk(pg_temp.ub(), 'bob.t');
select pg_temp.mk(pg_temp.uc(), 'cara.t');

-- Fixed rows made as the table owner: a post and a story for A, a post for B.
insert into public.posts (id, author_id, text) values
  ('11111111-1111-1111-1111-111111111111', pg_temp.ua(), 'p1'),
  ('22222222-2222-2222-2222-222222222222', pg_temp.ub(), 'p2');
insert into public.stories (id, author_id, text) values
  ('51111111-1111-1111-1111-111111111111', pg_temp.ua(), 's1');

---------------------------------------------------------------------------
-- 1. RLS, privileges
---------------------------------------------------------------------------
select ok(c.relrowsecurity, '1: RLS enabled on ' || t.name)
from app_tables t join pg_class c on c.oid = ('public.' || t.name)::regclass order by t.name;

select ok(
  not has_table_privilege('anon', 'public.' || name, 'select')
  and not has_any_column_privilege('anon', 'public.' || name, 'select')
  and not has_any_column_privilege('anon', 'public.' || name, 'insert')
  and not has_any_column_privilege('anon', 'public.' || name, 'update')
  and not has_table_privilege('anon', 'public.' || name, 'delete'),
  '1: anon has no privilege on ' || name)
from (select name from app_tables union all select name from app_views) x order by name;

select ok(not has_any_column_privilege('authenticated', 'public.' || name, 'update')
  and not has_table_privilege('authenticated', 'public.' || name, 'update'),
  '1: authenticated has no update on ' || name)
from app_tables order by name;

select ok(not has_table_privilege('authenticated', 'public.' || name, 'delete'),
  '1: authenticated has no delete on ' || name)
from app_tables where name not in ('likes', 'follows') order by name;

select ok(has_table_privilege('authenticated', 'public.' || name, 'delete'),
  '1: authenticated can delete on ' || name)
from app_tables where name in ('likes', 'follows') order by name;

select ok(not has_any_column_privilege('authenticated', 'public.' || name, 'insert')
  and not has_any_column_privilege('authenticated', 'public.' || name, 'update')
  and not has_table_privilege('authenticated', 'public.' || name, 'delete')
  and has_table_privilege('authenticated', 'public.' || name, 'select'),
  '1: authenticated can only select view ' || name)
from app_views order by name;

select ok(not has_column_privilege('authenticated', 'public.' || t || '', c, 'insert'),
  '1: server-owned column not insertable: ' || t || '.' || c)
from (values
  ('posts', 'id'), ('posts', 'author_id'), ('posts', 'created_at'), ('posts', 'like_count'),
  ('posts', 'reply_count'),
  ('replies', 'id'), ('replies', 'author_id'), ('replies', 'created_at'),
  ('likes', 'user_id'), ('likes', 'created_at'),
  ('follows', 'follower_id'), ('follows', 'created_at'),
  ('stories', 'id'), ('stories', 'author_id'), ('stories', 'created_at'),
  ('stories', 'expires_at'),
  ('story_views', 'viewer_id'), ('story_views', 'created_at'),
  ('story_replies', 'id'), ('story_replies', 'sender_id'), ('story_replies', 'recipient_id'),
  ('story_replies', 'created_at')
) as v(t, c) order by t, c;

select ok(has_column_privilege('authenticated', 'public.' || t, c, 'insert'),
  '1: client column insertable: ' || t || '.' || c)
from (values
  ('posts', 'text'), ('posts', 'media_kind'), ('posts', 'media_path'), ('posts', 'thumb_path'),
  ('posts', 'media_width'), ('posts', 'media_height'), ('posts', 'media_duration_ms'),
  ('stories', 'text'), ('stories', 'thumb_path'),
  ('replies', 'post_id'), ('replies', 'text'), ('likes', 'post_id'),
  ('follows', 'followee_id'), ('story_views', 'story_id'),
  ('story_replies', 'story_id'), ('story_replies', 'text')
) as v(t, c) order by t, c;

select pg_temp.act(pg_temp.ua());
select throws_ok(
  $$ insert into public.posts (text, like_count) values ('x', 5) $$, '42501', null,
  '1: insert posts.like_count denied');
select throws_ok(
  format($$ insert into public.posts (text, author_id) values ('x', %L) $$, pg_temp.ub()), '42501', null,
  '1: insert posts.author_id denied');
select throws_ok(
  $$ insert into public.stories (text, expires_at) values ('x', now() + interval '99 days') $$,
  '42501', null, '1: insert stories.expires_at denied');
select throws_ok(
  $$ insert into public.story_replies (story_id, text, recipient_id)
     values ('51111111-1111-1111-1111-111111111111', 'x', gen_random_uuid()) $$,
  '42501', null, '1: insert story_replies.recipient_id denied');
select throws_ok(
  format($$ insert into public.story_replies (story_id, text, sender_id)
     values ('51111111-1111-1111-1111-111111111111', 'x', %L) $$, pg_temp.ub()),
  '42501', null, '1: insert story_replies.sender_id denied');
select throws_ok(
  $$ update public.posts set text = 'edited' $$, '42501', null, '1: update posts denied');
select throws_ok(
  $$ delete from public.posts $$, '42501', null, '1: delete posts denied');
reset role;

set local role anon;
select throws_ok($$ select * from public.post_list $$, '42501', null, '1: anon cannot read post_list');
select throws_ok($$ select * from public.story_list $$, '42501', null, '1: anon cannot read story_list');
select throws_ok($$ select * from public.posts $$, '42501', null, '1: anon cannot read posts');
select throws_ok($$ insert into public.posts (text) values ('x') $$, '42501', null,
  '1: anon cannot insert posts');
reset role;

---------------------------------------------------------------------------
-- 2. posts and stories (shared media rules)
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select lives_ok($$ insert into public.posts (text) values ('hello') $$, '2: A creates a post');
select is((select author_id from public.posts where text = 'hello'), pg_temp.ua(),
  '2: author_id is A');
select is((select like_count + reply_count from public.posts where text = 'hello'), 0,
  '2: counts start at 0');
select lives_ok($$ insert into public.posts (text) values (repeat(E'\U0001F600', 500)) $$,
  '2: 500 emoji accepted');
reset role;

select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.posts where text = 'hello'), 1::bigint,
  '2: B can read A''s post');
reset role;

select pg_temp.act(pg_temp.ua());
select throws_ok(format('select pg_temp.ins(%L, %L, null, null, null, null, null, null)', t.name, repeat('a', 501)),
  '23514', null, '2: 501 chars rejected in ' || t.name)
from media_tables t order by t.name;
select throws_ok(format('select pg_temp.ins(%L, %L, null, null, null, null, null, null)', t.name, '   '),
  '23514', null, '2: blank text without media rejected in ' || t.name)
from media_tables t order by t.name;

-- Rows: description, kind, path, thumb, w, h, d.
create temp table bad_media (descr text, kind text, path text, thumb text, w int, h int, d int);
insert into bad_media values
  ('media in B folder', 'photo', pg_temp.pb('x1.jpg'), null, 1, 1, null),
  ('path with ..', 'photo', pg_temp.ua()::text || '/../x2.jpg', null, 1, 1, null),
  ('path without folder', 'photo', 'x3.jpg', null, 1, 1, null),
  ('photo as .mp4', 'photo', pg_temp.pa('x4.mp4'), null, 1, 1, null),
  ('photo without size', 'photo', pg_temp.pa('x5.jpg'), null, null, null, null),
  ('photo zero width', 'photo', pg_temp.pa('x6.jpg'), null, 0, 5, null),
  ('photo with duration', 'photo', pg_temp.pa('x7.jpg'), null, 1, 1, 100),
  ('video as .jpg', 'video', pg_temp.pa('x8.jpg'), null, null, null, null),
  ('video negative duration', 'video', pg_temp.pa('x9.mp4'), null, null, null, -1),
  ('unknown kind', 'gif', pg_temp.pa('x10.jpg'), null, 1, 1, null),
  ('kind without path', 'photo', null, null, 1, 1, null),
  ('path without kind', null, pg_temp.pa('x11.jpg'), null, null, null, null),
  ('png path', 'photo', pg_temp.pa('x12.png'), null, 1, 1, null),
  ('thumb in B folder', 'video', pg_temp.pa('x13.mp4'), pg_temp.pb('t13.jpg'), null, null, null),
  ('thumb on photo', 'photo', pg_temp.pa('x14.jpg'), pg_temp.pa('t14.jpg'), 1, 1, null),
  ('thumb on text-only', null, null, pg_temp.pa('t15.jpg'), null, null, null),
  ('thumb .png', 'video', pg_temp.pa('x16.mp4'), pg_temp.pa('t16.png'), null, null, null),
  ('thumb .mp4', 'video', pg_temp.pa('x17.mp4'), pg_temp.pa('t17.mp4'), null, null, null),
  ('thumb with ..', 'video', pg_temp.pa('x18.mp4'), pg_temp.ua()::text || '/../t18.jpg', null, null, null);
grant select on bad_media to authenticated;

select throws_ok(
  format('select pg_temp.ins(%L, %L, %L, %L, %L, %L, %L, %L)', t.name, 'x', b.kind, b.path, b.thumb, b.w, b.h, b.d),
  '23514', null, '2: ' || t.name || ' rejects ' || b.descr)
from media_tables t, bad_media b order by t.name, b.descr;

select lives_ok(format('select pg_temp.ins(%L, %L, %L, %L, null, 10, 10, null)', t.name, '', 'photo',
  pg_temp.pa('ok1.jpg')), '2: ' || t.name || ' accepts photo without text')
from media_tables t order by t.name;
select lives_ok(format('select pg_temp.ins(%L, %L, %L, %L, null, null, null, null)', t.name, 'v', 'video',
  pg_temp.pa('ok2.mp4')), '2: ' || t.name || ' accepts video without duration')
from media_tables t order by t.name;
select lives_ok(format('select pg_temp.ins(%L, %L, %L, %L, %L, null, null, 0)', t.name, 'v', 'video',
  pg_temp.pa('ok3.mov'), pg_temp.pa('ok3_t.jpg')), '2: ' || t.name || ' accepts video with thumb')
from media_tables t order by t.name;
select throws_ok(format('select pg_temp.ins(%L, %L, %L, %L, %L, null, null, 0)', t.name, 'v', 'video',
  pg_temp.pa('ok4.mp4'), pg_temp.pa('ok3_t.jpg')), '23505', null,
  '2: ' || t.name || ' rejects duplicate thumb_path')
from media_tables t order by t.name;
select throws_ok(format('select pg_temp.ins(%L, %L, %L, %L, null, 10, 10, null)', t.name, '', 'photo',
  pg_temp.pa('ok1.jpg')), '23505', null, '2: ' || t.name || ' rejects duplicate media_path')
from media_tables t order by t.name;
reset role;

---------------------------------------------------------------------------
-- 3. replies
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select lives_ok($$ insert into public.replies (post_id, text) values ('11111111-1111-1111-1111-111111111111', 'r1') $$,
  '3: B replies to A''s post');
select throws_ok($$ insert into public.replies (post_id, text) values ('11111111-1111-1111-1111-111111111111', '') $$,
  '23514', null, '3: empty reply rejected');
select throws_ok($$ insert into public.replies (post_id, text) values ('11111111-1111-1111-1111-111111111111', repeat('a', 501)) $$,
  '23514', null, '3: 501 char reply rejected');
select throws_ok($$ insert into public.replies (post_id, text) values ('11111111-1111-1111-1111-111111111111', '  ') $$,
  '23514', null, '3: blank reply rejected');
select throws_ok($$ insert into public.replies (post_id, text) values (gen_random_uuid(), 'x') $$,
  '42501', null, '3: reply to a missing post rejected');
select throws_ok($$ update public.replies set text = 'edit' $$, '42501', null, '3: B cannot update replies');
select throws_ok($$ delete from public.replies $$, '42501', null, '3: B cannot delete replies');
reset role;
select is((select reply_count from public.posts where id = '11111111-1111-1111-1111-111111111111'), 1,
  '3: reply_count is 1');
select pg_temp.act(pg_temp.ua());
select is((select count(*) from public.replies where post_id = '11111111-1111-1111-1111-111111111111'), 1::bigint, '3: A reads the reply');
reset role;

---------------------------------------------------------------------------
-- 4. likes
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select lives_ok($$ insert into public.likes (post_id) values ('11111111-1111-1111-1111-111111111111') $$,
  '4: B likes A''s post');
select is((select like_count from public.posts where id = '11111111-1111-1111-1111-111111111111'), 1,
  '4: like_count is 1');
select is((select liked_by_me from public.post_list where id = '11111111-1111-1111-1111-111111111111'), true,
  '4: liked_by_me true for B');
select throws_ok($$ insert into public.likes (post_id) values ('11111111-1111-1111-1111-111111111111') $$,
  '23505', null, '4: second like is a duplicate');
select is((select like_count from public.posts where id = '11111111-1111-1111-1111-111111111111'), 1,
  '4: like_count stays 1');
select throws_ok($$ insert into public.likes (post_id) values (gen_random_uuid()) $$, '42501', null,
  '4: like on a missing post rejected');
reset role;
select pg_temp.act(pg_temp.ua());
select is((select liked_by_me from public.post_list where id = '11111111-1111-1111-1111-111111111111'), false,
  '4: liked_by_me false for A');
select is((select count(*) from public.likes where post_id = '11111111-1111-1111-1111-111111111111'), 0::bigint, '4: A does not see B''s like');
select is(pg_temp.del('likes'), 0::bigint,
  '4: A deletes 0 rows of B''s likes');
reset role;
select pg_temp.act(pg_temp.ub());
select is(pg_temp.del('likes'), 1::bigint,
  '4: B deletes own like');
reset role;
select is((select like_count from public.posts where id = '11111111-1111-1111-1111-111111111111'), 0,
  '4: like_count back to 0');

---------------------------------------------------------------------------
-- 5. follows
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select lives_ok(format($$ insert into public.follows (followee_id) values (%L) $$, pg_temp.ub()),
  '5: A follows B');
select throws_ok(format($$ insert into public.follows (followee_id) values (%L) $$, pg_temp.ua()),
  '23514', null, '5: A cannot follow A');
select throws_ok(format($$ insert into public.follows (followee_id) values (%L) $$, pg_temp.ub()),
  '23505', null, '5: duplicate follow');
select throws_ok($$ insert into public.follows (followee_id) values (gen_random_uuid()) $$,
  '23503', null, '5: follow of a missing user rejected');
select is((select following_author from public.post_list where id = '22222222-2222-2222-2222-222222222222'), true,
  '5: following_author true for A on B''s post');
reset role;
select pg_temp.act(pg_temp.uc());
select is((select count(*) from public.follows where follower_id in (pg_temp.ua(), pg_temp.ub(), pg_temp.uc())), 0::bigint, '5: C sees no follows');
select is((select following_author from public.post_list where id = '22222222-2222-2222-2222-222222222222'), false,
  '5: following_author false for C');
reset role;
select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.follows where follower_id in (pg_temp.ua(), pg_temp.ub(), pg_temp.uc())), 1::bigint, '5: B sees the follow');
select is(pg_temp.del('follows'), 0::bigint,
  '5: B cannot remove A''s follow');
reset role;
select pg_temp.act(pg_temp.ua());
select is(pg_temp.del('follows'), 1::bigint,
  '5: A unfollows');
select is((select following_author from public.post_list where id = '22222222-2222-2222-2222-222222222222'), false,
  '5: following_author false after unfollow');
reset role;

---------------------------------------------------------------------------
-- 6. stories and 24 hour expiry
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select is((select expires_at - created_at from public.stories where text = 's1'), interval '24 hours',
  '6: expires_at defaults to 24 hours');
reset role;
select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.stories where id = '51111111-1111-1111-1111-111111111111'), 1::bigint,
  '6: active story readable by B');
reset role;
update public.stories set created_at = created_at - interval '25 hours',
  expires_at = expires_at - interval '25 hours'
  where id = '51111111-1111-1111-1111-111111111111';
select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.stories where id = '51111111-1111-1111-1111-111111111111'), 0::bigint,
  '6: expired story hidden from B');
select is((select count(*) from public.story_list where id = '51111111-1111-1111-1111-111111111111'), 0::bigint,
  '6: expired story hidden in story_list');
reset role;
select pg_temp.act(pg_temp.ua());
select is((select count(*) from public.stories where id = '51111111-1111-1111-1111-111111111111'), 0::bigint,
  '6: expired story hidden from its author');
reset role;

-- Fresh story for the remaining checks.
insert into public.stories (id, author_id, text) values
  ('52222222-2222-2222-2222-222222222222', pg_temp.ua(), 's2');
-- Expired story kept for the rejection cases.

---------------------------------------------------------------------------
-- 7. story_views
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select lives_ok($$ insert into public.story_views (story_id) values ('52222222-2222-2222-2222-222222222222') $$,
  '7: B marks A''s story seen');
select is((select seen_by_me from public.story_list where id = '52222222-2222-2222-2222-222222222222'), true,
  '7: seen_by_me true for B');
select throws_ok($$ insert into public.story_views (story_id) values ('52222222-2222-2222-2222-222222222222') $$,
  '23505', null, '7: duplicate view');
select throws_ok($$ insert into public.story_views (story_id) values ('51111111-1111-1111-1111-111111111111') $$,
  '42501', null, '7: view on expired story rejected');
select throws_ok($$ insert into public.story_views (story_id) values (gen_random_uuid()) $$,
  '42501', null, '7: view on missing story rejected');
reset role;
select pg_temp.act(pg_temp.uc());
select is((select seen_by_me from public.story_list where id = '52222222-2222-2222-2222-222222222222'), false,
  '7: seen_by_me false for C');
reset role;
select pg_temp.act(pg_temp.ua());
select is((select count(*) from public.story_views where story_id = '51111111-1111-1111-1111-111111111111'), 0::bigint, '7: A does not see B''s view row');
select is((select seen_by_me from public.story_list where id = '52222222-2222-2222-2222-222222222222'), true,
  '7: own story is seen_by_me');
select throws_ok($$ update public.story_views set story_id = story_id $$, '42501', null, '7: no update');
select throws_ok($$ delete from public.story_views $$, '42501', null, '7: no delete');
reset role;

---------------------------------------------------------------------------
-- 8. story_replies
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select lives_ok($$ insert into public.story_replies (story_id, text) values ('52222222-2222-2222-2222-222222222222', 'nice') $$,
  '8: B replies to A''s story');
select is((select recipient_id from public.story_replies where text = 'nice'), pg_temp.ua(),
  '8: recipient_id is the story author');
select is((select sender_id from public.story_replies where text = 'nice'), pg_temp.ub(),
  '8: sender_id is B');
select throws_ok($$ insert into public.story_replies (story_id, text) values ('52222222-2222-2222-2222-222222222222', '') $$,
  '23514', null, '8: empty story reply rejected');
select throws_ok($$ insert into public.story_replies (story_id, text) values ('52222222-2222-2222-2222-222222222222', repeat('a', 501)) $$,
  '23514', null, '8: 501 char story reply rejected');
select throws_ok($$ insert into public.story_replies (story_id, text) values ('52222222-2222-2222-2222-222222222222', '  ') $$,
  '23514', null, '8: blank story reply rejected');
select throws_ok($$ insert into public.story_replies (story_id, text) values ('51111111-1111-1111-1111-111111111111', 'late') $$,
  '42501', null, '8: reply to expired story rejected');
select throws_ok($$ insert into public.story_replies (story_id, text) values (gen_random_uuid(), 'x') $$,
  '42501', null, '8: reply to missing story rejected');
select throws_ok($$ update public.story_replies set text = 'e' $$, '42501', null, '8: no update');
select throws_ok($$ delete from public.story_replies $$, '42501', null, '8: no delete');
reset role;
select pg_temp.act(pg_temp.ua());
select throws_ok($$ insert into public.story_replies (story_id, text) values ('52222222-2222-2222-2222-222222222222', 'self') $$,
  '42501', null, '8: A cannot reply to own story');
select is((select count(*) from public.story_replies where story_id = '52222222-2222-2222-2222-222222222222'), 1::bigint, '8: A (recipient) reads the reply');
reset role;
select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.story_replies where story_id = '52222222-2222-2222-2222-222222222222'), 1::bigint, '8: B (sender) reads the reply');
reset role;
select pg_temp.act(pg_temp.uc());
select is((select count(*) from public.story_replies where story_id = '52222222-2222-2222-2222-222222222222'), 0::bigint, '8: C reads nothing');
reset role;

---------------------------------------------------------------------------
-- 9. block hook and private functions
---------------------------------------------------------------------------
select ok(has_function_privilege('authenticated', 'private.blocked_between(uuid,uuid)', 'execute'),
  '9: authenticated can execute blocked_between');
select ok(not has_function_privilege('anon', 'private.blocked_between(uuid,uuid)', 'execute'),
  '9: anon cannot execute blocked_between');
select ok(not has_schema_privilege('anon', 'private', 'usage'), '9: anon has no usage on schema private');
select ok(not has_function_privilege('authenticated', f, 'execute'), '9: authenticated cannot execute ' || f)
from unnest(array['private.count_likes()', 'private.count_replies()',
  'private.set_story_reply_recipient()']) as f order by f;
select ok(not has_function_privilege('anon', f, 'execute'), '9: anon cannot execute ' || f)
from unnest(array['private.count_likes()', 'private.count_replies()',
  'private.set_story_reply_recipient()']) as f order by f;
set local role anon;
select throws_ok($$ select private.blocked_between(gen_random_uuid(), gen_random_uuid()) $$, '42501', null,
  '9: anon call of blocked_between fails');
reset role;
select is((select private.blocked_between(pg_temp.ua(), pg_temp.ub())), false, '9: stub returns false');

create or replace function private.blocked_between(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$ select true $$;

select pg_temp.act(pg_temp.ub());
select is((select count(*) from public.posts where author_id = pg_temp.ua()), 0::bigint,
  '9: blocked B sees no posts of A');
select is((select count(*) from public.replies where post_id = '11111111-1111-1111-1111-111111111111'), 0::bigint, '9: blocked B sees no replies');
select is((select count(*) from public.stories where author_id = pg_temp.ua()), 0::bigint,
  '9: blocked B sees no stories of A');
select throws_ok($$ insert into public.replies (post_id, text) values ('11111111-1111-1111-1111-111111111111', 'x') $$,
  '42501', null, '9: blocked B cannot reply');
select throws_ok($$ insert into public.likes (post_id) values ('11111111-1111-1111-1111-111111111111') $$,
  '42501', null, '9: blocked B cannot like');
select throws_ok(format($$ insert into public.follows (followee_id) values (%L) $$, pg_temp.ua()),
  '42501', null, '9: blocked B cannot follow');
select throws_ok($$ insert into public.story_replies (story_id, text) values ('52222222-2222-2222-2222-222222222222', 'x') $$,
  '42501', null, '9: blocked B cannot reply to the story');
reset role;

create or replace function private.blocked_between(a uuid, b uuid)
returns boolean language sql stable security definer set search_path = '' as $$ select false $$;

---------------------------------------------------------------------------
-- 10. deleting a user removes their rows and fixes counters
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
insert into public.likes (post_id) values ('22222222-2222-2222-2222-222222222222');
insert into public.replies (post_id, text) values ('22222222-2222-2222-2222-222222222222', 'from A');
insert into public.story_views (story_id) values ('52222222-2222-2222-2222-222222222222');
insert into public.follows (followee_id) values (pg_temp.ub());
reset role;
select is((select like_count * 10 + reply_count from public.posts where id = '22222222-2222-2222-2222-222222222222'), 11,
  '10: B''s post has 1 like and 1 reply from A');
select pg_temp.act(pg_temp.uc());
insert into public.follows (followee_id) values (pg_temp.ua());
reset role;

delete from auth.users where id = pg_temp.ua();

select is((select like_count * 10 + reply_count from public.posts where id = '22222222-2222-2222-2222-222222222222'), 0,
  '10: B''s post counters drop after A is deleted');
select is((select count(*) from public.posts where author_id = pg_temp.ua()), 0::bigint, '10: posts of A gone');
select is((select count(*) from public.replies where author_id = pg_temp.ua()
  or post_id = '11111111-1111-1111-1111-111111111111'), 0::bigint, '10: replies of A gone');
select is((select count(*) from public.likes where user_id = pg_temp.ua()), 0::bigint, '10: likes of A gone');
select is((select count(*) from public.follows where follower_id = pg_temp.ua()
  or followee_id = pg_temp.ua()), 0::bigint, '10: follows of A gone');
select is((select count(*) from public.stories where author_id = pg_temp.ua()), 0::bigint, '10: stories of A gone');
select is((select count(*) from public.story_views where viewer_id = pg_temp.ua()), 0::bigint,
  '10: story views of A gone');
select is((select count(*) from public.story_replies where sender_id = pg_temp.ua()
  or recipient_id = pg_temp.ua()), 0::bigint, '10: story replies of A gone');

select * from finish();
rollback;
