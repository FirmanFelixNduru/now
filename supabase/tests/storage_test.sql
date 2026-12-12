-- F3-3 acceptance criteria 10.1 item 11 (media bucket and storage.objects policies).
-- The bucket MIME and size limits are enforced by the Storage API, so here they are checked as settings.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(42);

create function pg_temp.ua() returns uuid language sql as $$ select 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'::uuid $$;
create function pg_temp.ub() returns uuid language sql as $$ select 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'::uuid $$;
create function pg_temp.pa(n text) returns text language sql as $$ select pg_temp.ua()::text || '/' || n $$;

create function pg_temp.mk(uid uuid, uname text) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  values (uid, uid::text || '@pgtap.invalid',
    jsonb_build_object('username', uname, 'display_name', uname))
$$;

create function pg_temp.act(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid::text, true),
    set_config('request.jwt.claims',
      json_build_object('sub', uid, 'role', 'authenticated')::text, true),
    set_config('role', 'authenticated', true)
$$;

-- Uploads a row to the media bucket as the current role.
create function pg_temp.put(p_name text, p_bucket text default 'media') returns void language sql as $$
  insert into storage.objects (bucket_id, name) values (p_bucket, p_name)
$$;

-- Counts the objects the caller can see with this name.
create function pg_temp.seen(p_name text) returns bigint language sql as $$
  select count(*) from storage.objects where bucket_id = 'media' and name = p_name
$$;

-- Runs a data-modifying statement and returns the number of rows it touched.
create function pg_temp.touched(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute format('with t as (%s returning 1) select count(*) from t', p_sql) into n;
  return n;
end $$;

select pg_temp.mk(pg_temp.ua(), 'alice.t');
select pg_temp.mk(pg_temp.ub(), 'bob.t');
insert into storage.buckets (id, name, public) values ('other', 'other', false);

---------------------------------------------------------------------------
-- Bucket settings
---------------------------------------------------------------------------
select is((select public from storage.buckets where id = 'media'), false, '11: bucket media is private');
select is((select file_size_limit from storage.buckets where id = 'media'), 52428800::bigint,
  '11: size limit is 50 MiB');
select is((select array_agg(m order by m) from storage.buckets b, unnest(b.allowed_mime_types) m where b.id = 'media'),
  array['image/jpeg', 'video/mp4', 'video/quicktime'], '11: allowed MIME types are exact');
select ok(not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and cmd in ('UPDATE', 'ALL') and policyname like 'media%'), '11: no update policy for media');
select ok(not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and 'anon' = any (roles) and policyname like 'media%'), '11: no media policy for anon');

---------------------------------------------------------------------------
-- Insert rules
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select lives_ok($$ select pg_temp.put(pg_temp.ua()::text || '/x.jpg') $$, '11: A uploads A/x.jpg');
select lives_ok($$ select pg_temp.put(pg_temp.ua()::text || '/x.mp4') $$, '11: A uploads A/x.mp4');
select lives_ok($$ select pg_temp.put(pg_temp.ua()::text || '/x.mov') $$, '11: A uploads A/x.mov');
select throws_ok($$ select pg_temp.put(pg_temp.ub()::text || '/x.jpg') $$, '42501', null,
  '11: A cannot upload into B folder');
select throws_ok($$ select pg_temp.put(pg_temp.ua()::text || '/x.png') $$, '42501', null,
  '11: .png name rejected');
select throws_ok($$ select pg_temp.put(pg_temp.ua()::text || '/../x.jpg') $$, '42501', null,
  '11: path with .. rejected');
select throws_ok($$ select pg_temp.put('x.jpg') $$, '42501', null, '11: name without folder rejected');
select throws_ok($$ select pg_temp.put(pg_temp.ua()::text || '/x.jpg', 'other') $$, '42501', null,
  '11: other bucket rejected');
reset role;
select pg_temp.act(pg_temp.ub());
select pg_temp.put(pg_temp.ub()::text || '/b.jpg');
reset role;
set local role anon;
select throws_ok($$ select pg_temp.put('x/y.jpg') $$, '42501', null, '11: anon cannot upload');
reset role;

---------------------------------------------------------------------------
-- Read visibility
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select is(pg_temp.seen(pg_temp.pa('x.jpg')), 1::bigint, '11: A reads own object');
select is((select count(*) from storage.objects where bucket_id = 'media' and name like pg_temp.ub()::text || '/%'),
  0::bigint, '11: A does not see B''s unposted object');
reset role;
select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(pg_temp.pa('x.jpg')), 0::bigint, '11: B does not see A''s unposted object');
reset role;

-- A posts the photo.
select pg_temp.act(pg_temp.ua());
insert into public.posts (text, media_kind, media_path, media_width, media_height)
  values ('', 'photo', pg_temp.pa('x.jpg'), 10, 10);
reset role;
select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(pg_temp.pa('x.jpg')), 1::bigint, '11: B sees the object once posted');
select is(pg_temp.seen(pg_temp.pa('x.mp4')), 0::bigint, '11: B does not see the unposted video');
reset role;

-- Thumbnails follow the same rule.
select pg_temp.act(pg_temp.ua());
select pg_temp.put(pg_temp.pa('v_t.jpg'));
reset role;
select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(pg_temp.pa('v_t.jpg')), 0::bigint, '11: B does not see an unreferenced thumbnail');
reset role;
select pg_temp.act(pg_temp.ua());
insert into public.posts (text, media_kind, media_path, thumb_path)
  values ('', 'video', pg_temp.pa('x.mp4'), pg_temp.pa('v_t.jpg'));
reset role;
select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(pg_temp.pa('v_t.jpg')), 1::bigint, '11: B sees a thumbnail referenced by a post');
select is(pg_temp.seen(pg_temp.pa('x.mp4')), 1::bigint, '11: B sees the posted video');
reset role;

-- Story media: visible while active, hidden after 24 hours.
select pg_temp.act(pg_temp.ua());
select pg_temp.put(pg_temp.pa('s.jpg'));
select pg_temp.put(pg_temp.pa('sv.mp4'));
select pg_temp.put(pg_temp.pa('sv_t.jpg'));
insert into public.stories (text, media_kind, media_path, media_width, media_height)
  values ('', 'photo', pg_temp.pa('s.jpg'), 10, 10);
reset role;
select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(pg_temp.pa('sv_t.jpg')), 0::bigint, '11: B does not see an unreferenced story thumbnail');
select is(pg_temp.seen(pg_temp.pa('s.jpg')), 1::bigint, '11: B sees active story media');
reset role;
select pg_temp.act(pg_temp.ua());
insert into public.stories (text, media_kind, media_path, thumb_path)
  values ('', 'video', pg_temp.pa('sv.mp4'), pg_temp.pa('sv_t.jpg'));
reset role;
select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(pg_temp.pa('sv_t.jpg')), 1::bigint, '11: B sees a thumbnail referenced by an active story');
reset role;
update public.stories set created_at = created_at - interval '25 hours',
  expires_at = expires_at - interval '25 hours';
select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(pg_temp.pa('s.jpg')), 0::bigint, '11: expired story media hidden');
select is(pg_temp.seen(pg_temp.pa('sv.mp4')), 0::bigint, '11: expired story video hidden');
select is(pg_temp.seen(pg_temp.pa('sv_t.jpg')), 0::bigint, '11: expired story thumbnail hidden');
reset role;
select pg_temp.act(pg_temp.ua());
select is(pg_temp.seen(pg_temp.pa('s.jpg')), 1::bigint, '11: author still reads own expired story media');
reset role;

---------------------------------------------------------------------------
-- Update and delete
---------------------------------------------------------------------------
-- Storage blocks direct SQL deletes unless this flag is set; the API sets it, so the test does too.
select set_config('storage.allow_delete_query', 'true', true);
select pg_temp.act(pg_temp.ub());
select is(pg_temp.touched(format('update storage.objects set name = %L where bucket_id = %L and name = %L',
  pg_temp.ub()::text || '/moved.jpg', 'media', pg_temp.pa('x.jpg'))), 0::bigint,
  '11: B cannot update A''s object');
select is(pg_temp.touched(format('delete from storage.objects where bucket_id = %L and name = %L',
  'media', pg_temp.pa('x.jpg'))), 0::bigint, '11: B cannot delete A''s object');
reset role;
select pg_temp.act(pg_temp.ua());
select is(pg_temp.touched(format('update storage.objects set name = %L where bucket_id = %L and name = %L',
  pg_temp.pa('moved.jpg'), 'media', pg_temp.pa('x.mov'))), 0::bigint,
  '11: A cannot update (move) own object');
select is(pg_temp.touched(format('delete from storage.objects where bucket_id = %L and name = %L',
  'media', pg_temp.pa('x.mov'))), 1::bigint, '11: A deletes own object');
reset role;

---------------------------------------------------------------------------
-- Referenced objects are immutable (no replace after posting, no delete)
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select throws_ok($$ select pg_temp.put(pg_temp.pa('x.jpg')) $$, '42501', null, '11: re-upload to posted media path rejected');
select throws_ok($$ select pg_temp.put(pg_temp.pa('v_t.jpg')) $$, '42501', null, '11: re-upload to posted thumbnail path rejected');
select throws_ok($$ select pg_temp.put(pg_temp.pa('s.jpg')) $$, '42501', null, '11: re-upload to expired story media path rejected');
select throws_ok($$ select pg_temp.put(pg_temp.pa('sv_t.jpg')) $$, '42501', null, '11: re-upload to story thumbnail path rejected');
-- Variant without delete: reference the path first, upload afterwards.
insert into public.posts (text, media_kind, media_path, media_width, media_height)
  values ('', 'photo', pg_temp.pa('late.jpg'), 10, 10);
select throws_ok($$ select pg_temp.put(pg_temp.pa('late.jpg')) $$, '42501', null, '11: upload after referencing the path rejected');
select lives_ok($$ select pg_temp.put(pg_temp.pa('fresh.jpg')) $$, '11: upload to an unreferenced path still allowed');
select is(pg_temp.touched(format('delete from storage.objects where bucket_id = %L and name = %L',
  'media', pg_temp.pa('x.jpg'))), 0::bigint, '11: A cannot delete a posted object');
select is(pg_temp.touched(format('delete from storage.objects where bucket_id = %L and name = %L',
  'media', pg_temp.pa('s.jpg'))), 0::bigint, '11: A cannot delete expired story media');
select is(pg_temp.touched(format('delete from storage.objects where bucket_id = %L and name = %L',
  'media', pg_temp.pa('fresh.jpg'))), 1::bigint, '11: A deletes an unreferenced own object');
reset role;

select * from finish();
rollback;
