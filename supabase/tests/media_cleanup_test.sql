-- F8-1 acceptance criteria (section 9, DB/pgTAP item 3): stories.media_purged_at,
-- private.* cleanup functions, expired story purge with open-report protection &
-- my_streak / story_replies preservation, orphan listing, and queue completion.
-- Contract: docs/contracts/F8-1.md, sections 2.2, 2.3, 2.5, 6, 9.
-- Uses random IDs/usernames and rolls back so local seed/owner data is untouched.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select no_plan();

select set_config('f81.cln.' || k, gen_random_uuid()::text, true) from unnest(array['a', 'b']) k;
select set_config('f81.cln.run', 'q' || substr(md5(gen_random_uuid()::text), 1, 8), true);

create function pg_temp.u(k text) returns uuid language sql as $$ select current_setting('f81.cln.' || k)::uuid $$;
create function pg_temp.ua() returns uuid language sql as $$ select pg_temp.u('a') $$;
create function pg_temp.ub() returns uuid language sql as $$ select pg_temp.u('b') $$;
create function pg_temp.pa(n text) returns text language sql as $$ select pg_temp.ua()::text || '/' || n $$;

create function pg_temp.mk(k text) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  values (
    pg_temp.u(k),
    pg_temp.u(k)::text || '@pgtap.invalid',
    jsonb_build_object('username', current_setting('f81.cln.run') || '.' || k, 'display_name', 'User ' || k)
  )
$$;

create function pg_temp.act(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid::text, true),
    set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true),
    set_config('role', 'authenticated', true)
$$;

create function pg_temp.streak(uid uuid) returns text language plpgsql as $$
declare
  ans text;
begin
  perform pg_temp.act(uid);
  select count(*) || ':' || min(days) || ':' || bool_and(active_today)::text into ans from public.my_streak();
  reset role;
  return ans;
end $$;

select pg_temp.mk('a');
select pg_temp.mk('b');

---------------------------------------------------------------------------
-- 1. Client write guards on stories.media_purged_at & private.* functions
---------------------------------------------------------------------------
select ok(
  not has_column_privilege(r, 'public.stories', 'media_purged_at', 'insert')
  and not has_column_privilege(r, 'public.stories', 'media_purged_at', 'update'),
  '1: ' || r || ' cannot insert or update stories.media_purged_at'
) from unnest(array['anon', 'authenticated']) r order by r;

select pg_temp.act(pg_temp.ua());
select throws_ok(
  $$ insert into public.stories (text, media_purged_at) values ('', now()) $$,
  '42501', null, '1: authenticated insert with media_purged_at rejected with 42501'
);
select throws_ok(
  $$ insert into public.stories (text) values ('') $$,
  '23514', null, '1: authenticated cannot create empty story without text or media'
);
select throws_ok(
  $$ update public.stories set media_purged_at = now() $$,
  '42501', null, '1: authenticated cannot update stories.media_purged_at'
);
reset role;

-- 5 private.* cleanup functions: empty search_path, revoked from public/anon/authenticated/service_role
select ok(
  (select p.proconfig = array['search_path=""'] from pg_proc p where p.oid = f::regprocedure),
  '1: ' || f || ' has empty search_path'
) from unnest(array[
  'private.list_storage_cleanup_queue(integer)',
  'private.complete_storage_cleanup(bigint[])',
  'private.list_expired_story_media(interval,integer)',
  'private.mark_story_media_purged(uuid[])',
  'private.list_orphan_storage_objects(interval,integer)'
]) f;

select ok(
  not has_function_privilege(r, f, 'execute'),
  '1: ' || r || ' cannot execute ' || f
) from unnest(array['anon', 'authenticated', 'service_role']) r,
  unnest(array[
    'private.list_storage_cleanup_queue(integer)',
    'private.complete_storage_cleanup(bigint[])',
    'private.list_expired_story_media(interval,integer)',
    'private.mark_story_media_purged(uuid[])',
    'private.list_orphan_storage_objects(interval,integer)'
  ]) f order by r, f;

select ok(
  not exists (
    select 1
    from pg_proc p, aclexplode(coalesce(p.proacl, '{}'::aclitem[])) a
    where p.oid = f::regprocedure
      and a.grantee = 0
      and a.privilege_type = 'EXECUTE'
  ),
  '1: public role cannot execute ' || f
) from unnest(array[
  'private.list_storage_cleanup_queue(integer)',
  'private.complete_storage_cleanup(bigint[])',
  'private.list_expired_story_media(interval,integer)',
  'private.mark_story_media_purged(uuid[])',
  'private.list_orphan_storage_objects(interval,integer)'
]) f;

select pg_temp.act(pg_temp.ua());
select throws_ok($$ select * from private.list_storage_cleanup_queue(10) $$, '42501', null, '1: authenticated cannot call list_storage_cleanup_queue');
select throws_ok($$ select private.complete_storage_cleanup(array[1]::bigint[]) $$, '42501', null, '1: authenticated cannot call complete_storage_cleanup');
select throws_ok($$ select * from private.list_expired_story_media(interval '1 hour', 10) $$, '42501', null, '1: authenticated cannot call list_expired_story_media');
select throws_ok($$ select private.mark_story_media_purged(array[gen_random_uuid()]) $$, '42501', null, '1: authenticated cannot call mark_story_media_purged');
select throws_ok($$ select * from private.list_orphan_storage_objects(interval '24 hours', 10) $$, '42501', null, '1: authenticated cannot call list_orphan_storage_objects');
reset role;

---------------------------------------------------------------------------
-- 2. Expired story media listing & purging + open report protection + streak/replies preservation
---------------------------------------------------------------------------
select set_config('f81.cln.s_active', gen_random_uuid()::text, true),
  set_config('f81.cln.s_grace', gen_random_uuid()::text, true),
  set_config('f81.cln.s_photo_only', gen_random_uuid()::text, true),
  set_config('f81.cln.s_reported', gen_random_uuid()::text, true),
  set_config('f81.cln.s_text_only', gen_random_uuid()::text, true);

insert into storage.objects (bucket_id, name) values
  ('media', pg_temp.pa('s_active0001.jpg')),
  ('media', pg_temp.pa('s_grace00001.jpg')),
  ('media', pg_temp.pa('s_photoonly1.jpg')),
  ('media', pg_temp.pa('s_reported01.mp4')),
  ('media', pg_temp.pa('s_reported01_t.jpg'));

-- Create all stories active first so B can reply and report s_reported while active!
-- s_active: today (keeps active_today = true for streak continuity with yesterday's s_photo_only)
insert into public.stories (id, author_id, text, media_kind, media_path, media_width, media_height) values
  (current_setting('f81.cln.s_active')::uuid, pg_temp.ua(), 'active', 'photo', pg_temp.pa('s_active0001.jpg'), 100, 100),
  (current_setting('f81.cln.s_grace')::uuid, pg_temp.ua(), 'grace', 'photo', pg_temp.pa('s_grace00001.jpg'), 100, 100),
  (current_setting('f81.cln.s_photo_only')::uuid, pg_temp.ua(), '', 'photo', pg_temp.pa('s_photoonly1.jpg'), 100, 100);
insert into public.stories (id, author_id, text, media_kind, media_path, thumb_path, media_duration_ms) values
  (current_setting('f81.cln.s_reported')::uuid, pg_temp.ua(), 'reported', 'video', pg_temp.pa('s_reported01.mp4'), pg_temp.pa('s_reported01_t.jpg'), 5000);
insert into public.stories (id, author_id, text) values
  (current_setting('f81.cln.s_text_only')::uuid, pg_temp.ua(), 'text only expired');

-- B replies to s_photo_only (also creates F6-1 notification for A) and reports s_reported while active
select pg_temp.act(pg_temp.ub());
insert into public.story_replies (story_id, text) values (current_setting('f81.cln.s_photo_only')::uuid, 'Keren fotonya!');
insert into public.reports (target_kind, target_id, reason) values ('story', current_setting('f81.cln.s_reported')::uuid, 'harassment');
reset role;

-- Age stories:
-- s_active: created now (active, day 0)
-- s_grace: expired 10 minutes ago (within 1 hour grace)
-- s_photo_only: created 2 days ago (expired 1 day ago, photo-only text = '') -> gives streak with day 0 + day 1?
-- Let's place s_photo_only at yesterday (now - 1 day - 2 hours => expired 2 hours ago) so streak = 2 days (today + yesterday)!
-- And s_grace / s_reported / s_text_only at today or yesterday:
-- Place s_grace at now - 24h10m (expired 10m ago), s_reported at now - 28h (expired 4h ago), s_text_only at now - 30h (expired 6h ago).
-- Place s_photo_only at now - 28h (so created yesterday in WIB? Use exact Asia/Jakarta midnight math for deterministic streak!).
update public.stories
set created_at = (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') + interval '1 second',
    expires_at = now() + interval '23 hours'
where id = current_setting('f81.cln.s_active')::uuid;

update public.stories
set created_at = now() - interval '24 hours 10 minutes',
    expires_at = now() - interval '10 minutes'
where id = current_setting('f81.cln.s_grace')::uuid;

-- Put s_photo_only strictly on day -2 (yesterday = day -1 via a post, or put s_photo_only on day -1 if > 26h ago, else day -2 + post on day -1).
-- To be 100% independent of time-of-day in WIB:
-- Day 0: s_active; Day -1: a post; Day -2: s_photo_only (always >= 25h old, always expired >= 1h ago!)
insert into public.posts (author_id, text, created_at) values (
  pg_temp.ua(),
  'day minus 1',
  (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') - interval '12 hours'
);
update public.stories
set created_at = (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') - interval '36 hours',
    expires_at = (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') - interval '12 hours'
where id in (
  current_setting('f81.cln.s_photo_only')::uuid,
  current_setting('f81.cln.s_reported')::uuid,
  current_setting('f81.cln.s_text_only')::uuid
);
-- Remove s_grace from day -1 interference by placing it at day 0? No, day 0 already has s_active, day -1 already has post!
-- Wait: if s_grace is now - 24h10m, it falls on day -1 (which already has the post), so streak is cleanly 3 days (day 0, day -1, day -2)!
-- And s_photo_only + s_reported + s_text_only are on day -2; let's put s_reported and s_text_only on day -4 so ONLY s_photo_only holds day -2!
update public.stories
set created_at = (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') - interval '90 hours',
    expires_at = (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta') - interval '66 hours'
where id in (
  current_setting('f81.cln.s_reported')::uuid,
  current_setting('f81.cln.s_text_only')::uuid
);

select is(pg_temp.streak(pg_temp.ua()), '1:3:true', '2: streak is 3 days (day 0 s_active, day -1 post, day -2 s_photo_only)');
select is(
  (select count(*) from public.story_replies where story_id = current_setting('f81.cln.s_photo_only')::uuid),
  1::bigint,
  '2: story reply exists on s_photo_only before purge'
);
select is(
  (select count(*) from public.notifications where recipient_id = pg_temp.ua() and kind = 'story_reply'),
  1::bigint,
  '2: F6-1 story_reply notification exists before purge'
);

-- list_expired_story_media(1 hour) must return ONLY s_photo_only among our fixture stories
select is(
  (select array_agg(story_id order by story_id)
   from private.list_expired_story_media(interval '1 hour', 500)
   where story_id in (
     current_setting('f81.cln.s_active')::uuid,
     current_setting('f81.cln.s_grace')::uuid,
     current_setting('f81.cln.s_photo_only')::uuid,
     current_setting('f81.cln.s_reported')::uuid,
     current_setting('f81.cln.s_text_only')::uuid
   )),
  array[current_setting('f81.cln.s_photo_only')::uuid],
  '2: list_expired_story_media skips active, within-grace, open-reported, and text-only stories'
);

-- mark_story_media_purged refuses while storage object still exists (anti-race)
select is(
  private.mark_story_media_purged(array[
    current_setting('f81.cln.s_active')::uuid,
    current_setting('f81.cln.s_photo_only')::uuid,
    current_setting('f81.cln.s_reported')::uuid
  ]),
  0,
  '2: mark_story_media_purged returns 0 while storage objects still exist'
);

-- Constraint rejects marking an active story as purged even by postgres
select throws_ok(
  format(
    'update public.stories set media_kind = null, media_path = null, thumb_path = null, media_width = null, media_height = null, media_duration_ms = null, media_purged_at = now() where id = %L',
    current_setting('f81.cln.s_active')::uuid
  ),
  '23514', null, '2: stories_media_purged_state rejects purging an active story (media_purged_at < expires_at)'
);

-- Simulate Storage API delete of s_photo_only's object (inside rollback test transaction)
select set_config('storage.allow_delete_query', 'true', true);
delete from storage.objects where bucket_id = 'media' and name = pg_temp.pa('s_photoonly1.jpg');

-- Even if we delete s_reported objects prematurely, open report still blocks mark_story_media_purged!
-- Keep s_reported objects until report is dismissed, test s_active + s_photo_only + s_reported now:
select is(
  private.mark_story_media_purged(array[
    current_setting('f81.cln.s_active')::uuid,
    current_setting('f81.cln.s_photo_only')::uuid,
    current_setting('f81.cln.s_reported')::uuid
  ]),
  1,
  '2: mark_story_media_purged purges only s_photo_only after its storage object is gone'
);

-- Second call is idempotent -> 0
select is(
  private.mark_story_media_purged(array[current_setting('f81.cln.s_photo_only')::uuid]),
  0,
  '2: mark_story_media_purged is idempotent on already-purged story'
);

-- Verify s_photo_only row STILL EXISTS with text = '', null media fields, non-null media_purged_at
select is(
  (select row(text, media_kind, media_path, thumb_path, media_width, media_height, media_duration_ms, media_purged_at is not null)::text
   from public.stories where id = current_setting('f81.cln.s_photo_only')::uuid),
  row(''::text, null::text, null::text, null::text, null::int, null::int, null::int, true)::text,
  '2: photo-only story row kept with text = '''', null media columns, and media_purged_at set'
);

-- Streak, story_replies, and F6-1 notification are ALL preserved!
select is(pg_temp.streak(pg_temp.ua()), '1:3:true', '2: my_streak() still counts purged photo-only story day');
select is(
  (select count(*) from public.story_replies where story_id = current_setting('f81.cln.s_photo_only')::uuid),
  1::bigint,
  '2: story_replies preserved after story media purge'
);
select is(
  (select count(*) from public.notifications where recipient_id = pg_temp.ua() and kind = 'story_reply'),
  1::bigint,
  '2: F6-1 story_reply notification preserved after story media purge'
);

-- Dismiss the open report on s_reported -> now eligible in list_expired_story_media
update public.reports set status = 'dismissed', handled_at = now()
where target_kind = 'story' and target_id = current_setting('f81.cln.s_reported')::uuid;

select is(
  (select array_agg(story_id)
   from private.list_expired_story_media(interval '1 hour', 500)
   where story_id = current_setting('f81.cln.s_reported')::uuid),
  array[current_setting('f81.cln.s_reported')::uuid],
  '2: dismissing open report makes expired story eligible for media cleanup'
);

-- Delete only video, keep thumb -> mark_story_media_purged must still wait (returns 0)
delete from storage.objects where bucket_id = 'media' and name = pg_temp.pa('s_reported01.mp4');
select is(
  private.mark_story_media_purged(array[current_setting('f81.cln.s_reported')::uuid]),
  0,
  '2: mark_story_media_purged waits until thumb_path is also removed from storage.objects'
);

-- Delete thumb too -> now mark_story_media_purged succeeds
delete from storage.objects where bucket_id = 'media' and name = pg_temp.pa('s_reported01_t.jpg');
select is(
  private.mark_story_media_purged(array[current_setting('f81.cln.s_reported')::uuid]),
  1,
  '2: mark_story_media_purged succeeds once both video and thumb are removed'
);
select is(
  (select row(media_kind, media_path, thumb_path, media_duration_ms, media_purged_at is not null)::text
   from public.stories where id = current_setting('f81.cln.s_reported')::uuid),
  row(null::text, null::text, null::text, null::int, true)::text,
  '2: dismissed reported story row preserved with all media columns cleared'
);

---------------------------------------------------------------------------
-- 3. list_orphan_storage_objects (media & dm, grace window, references, queue exclusion)
---------------------------------------------------------------------------
insert into storage.objects (bucket_id, name, created_at) values
  ('media', pg_temp.pa('refpost001.jpg'), now() - interval '30 hours'),
  ('media', pg_temp.pa('orphfresh1.jpg'), now() - interval '1 hour'),
  ('media', pg_temp.pa('orphold001.jpg'), now() - interval '30 hours'),
  ('media', pg_temp.pa('orphqueue1.jpg'), now() - interval '30 hours'),
  ('dm', pg_temp.pa('refdm00001.jpg'), now() - interval '30 hours'),
  ('dm', pg_temp.pa('dmfresh001.jpg'), now() - interval '1 hour'),
  ('dm', pg_temp.pa('dmold00001.jpg'), now() - interval '30 hours'),
  ('dm', pg_temp.pa('dmqueue001.jpg'), now() - interval '30 hours');

insert into public.posts (author_id, text, media_kind, media_path, media_width, media_height) values
  (pg_temp.ua(), 'ref', 'photo', pg_temp.pa('refpost001.jpg'), 100, 100);

select pg_temp.act(pg_temp.ua());
insert into public.messages (client_key, recipient_id, text, media_kind, media_path, media_width, media_height) values
  ('refdm00001', pg_temp.ub(), 'dm ref', 'photo', pg_temp.pa('refdm00001.jpg'), 100, 100);
reset role;

insert into private.storage_cleanup_queue (bucket_id, object_path, reason) values
  ('media', pg_temp.pa('orphqueue1.jpg'), 'account_deleted'),
  ('dm', pg_temp.pa('dmqueue001.jpg'), 'account_deleted'),
  ('media', pg_temp.pa('refpost001.jpg'), 'account_deleted');

select is(
  (select array_agg(bucket_id || ':' || object_path order by bucket_id, object_path)
   from private.list_orphan_storage_objects(interval '24 hours', 500)
   where object_path like pg_temp.ua()::text || '/%'),
  array[
    'dm:' || pg_temp.pa('dmold00001.jpg'),
    'media:' || pg_temp.pa('orphold001.jpg')
  ],
  '3: list_orphan_storage_objects selects only unreferenced media/dm objects past grace and not in queue'
);

---------------------------------------------------------------------------
-- 4. list_storage_cleanup_queue & complete_storage_cleanup
---------------------------------------------------------------------------
-- refpost001.jpg is referenced so list_storage_cleanup_queue skips it; only orphqueue1 & dmqueue001 listed
select is(
  (select array_agg(bucket_id || ':' || object_path order by bucket_id, object_path)
   from private.list_storage_cleanup_queue(500)
   where object_path like pg_temp.ua()::text || '/%'),
  array[
    'dm:' || pg_temp.pa('dmqueue001.jpg'),
    'media:' || pg_temp.pa('orphqueue1.jpg')
  ],
  '4: list_storage_cleanup_queue excludes still-referenced objects'
);

select set_config(
  'f81.cln.q_media',
  (select id::text from private.storage_cleanup_queue where bucket_id = 'media' and object_path = pg_temp.pa('orphqueue1.jpg')),
  true
);
select set_config(
  'f81.cln.q_dm',
  (select id::text from private.storage_cleanup_queue where bucket_id = 'dm' and object_path = pg_temp.pa('dmqueue001.jpg')),
  true
);

-- While both objects still exist in storage.objects, complete_storage_cleanup removes 0 rows
select is(
  private.complete_storage_cleanup(array[
    current_setting('f81.cln.q_media')::bigint,
    current_setting('f81.cln.q_dm')::bigint
  ]),
  0,
  '4: complete_storage_cleanup deletes 0 queue rows while objects still exist in storage.objects'
);

-- Delete only the media object -> only the media queue row is deleted, dm queue row stays
delete from storage.objects where bucket_id = 'media' and name = pg_temp.pa('orphqueue1.jpg');
select is(
  private.complete_storage_cleanup(array[
    current_setting('f81.cln.q_media')::bigint,
    current_setting('f81.cln.q_dm')::bigint
  ]),
  1,
  '4: complete_storage_cleanup deletes only the queue row whose object is gone from storage.objects'
);
select is(
  (select count(*) from private.storage_cleanup_queue where id = current_setting('f81.cln.q_media')::bigint),
  0::bigint,
  '4: completed media queue row removed'
);
select is(
  (select count(*) from private.storage_cleanup_queue where id = current_setting('f81.cln.q_dm')::bigint),
  1::bigint,
  '4: unremoved dm object stays in queue'
);

-- Now delete dm object -> complete_storage_cleanup removes remaining queue row
delete from storage.objects where bucket_id = 'dm' and name = pg_temp.pa('dmqueue001.jpg');
select is(
  private.complete_storage_cleanup(array[current_setting('f81.cln.q_dm')::bigint]),
  1,
  '4: complete_storage_cleanup removes dm queue row after object deletion'
);

select * from finish();
rollback;
