-- F8-1 acceptance criteria (section 9, DB/pgTAP item 2): post & story client_key
-- idempotency, deterministic media path constraints, and media_insert_own policy.
-- Contract: docs/contracts/F8-1.md, sections 2.1, 6, 9.
-- Uses random IDs/usernames and rolls back so local seed/owner data is untouched.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select no_plan();

select set_config('f81.idem.' || k, gen_random_uuid()::text, true) from unnest(array['a', 'b']) k;
select set_config('f81.idem.run', 'q' || substr(md5(gen_random_uuid()::text), 1, 8), true);

create function pg_temp.u(k text) returns uuid language sql as $$ select current_setting('f81.idem.' || k)::uuid $$;
create function pg_temp.ua() returns uuid language sql as $$ select pg_temp.u('a') $$;
create function pg_temp.ub() returns uuid language sql as $$ select pg_temp.u('b') $$;
create function pg_temp.pa(n text) returns text language sql as $$ select pg_temp.ua()::text || '/' || n $$;
create function pg_temp.pb(n text) returns text language sql as $$ select pg_temp.ub()::text || '/' || n $$;

create function pg_temp.mk(k text) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  values (
    pg_temp.u(k),
    pg_temp.u(k)::text || '@pgtap.invalid',
    jsonb_build_object('username', current_setting('f81.idem.run') || '.' || k, 'display_name', 'User ' || k)
  )
$$;

create function pg_temp.act(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid::text, true),
    set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true),
    set_config('role', 'authenticated', true)
$$;

create function pg_temp.put(p_name text) returns void language sql as $$
  insert into storage.objects (bucket_id, name) values ('media', p_name)
$$;

select pg_temp.mk('a');
select pg_temp.mk('b');

---------------------------------------------------------------------------
-- 1. Grants and nullability
---------------------------------------------------------------------------
select ok(
  has_column_privilege('authenticated', t, 'client_key', 'insert')
  and not has_column_privilege('authenticated', t, 'client_key', 'update')
  and not has_table_privilege('authenticated', t, 'update, delete')
  and not has_table_privilege('anon', t, 'select, insert, update, delete'),
  '1: client_key grants exact on ' || t
) from unnest(array['public.posts', 'public.stories']) t;

---------------------------------------------------------------------------
-- 2. Legacy inserts without client_key remain valid
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select lives_ok($$ insert into public.posts (text) values ('legacy text 1'), ('legacy text 2') $$,
  '2: posts without client_key succeed (multiple nulls allowed)');
select lives_ok($$ insert into public.stories (text) values ('legacy story 1'), ('legacy story 2') $$,
  '2: stories without client_key succeed (multiple nulls allowed)');
select lives_ok($$ insert into public.posts (text, media_kind, media_path, media_width, media_height)
  values ('', 'photo', pg_temp.pa('legacyname.jpg'), 100, 100) $$,
  '2: legacy post photo without client_key succeeds');
select lives_ok($$ insert into public.stories (text, media_kind, media_path, media_width, media_height)
  values ('', 'photo', pg_temp.pa('legacystory.jpg'), 100, 100) $$,
  '2: legacy story photo without client_key succeeds');
reset role;

---------------------------------------------------------------------------
-- 3. client_key format validation & per-author uniqueness
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select throws_ok(
  format('insert into public.posts (text, client_key) values (%L, %L)', 'x', v.k),
  '23514', null, '3: posts rejects invalid client_key ' || v.label
) from (values
  ('short07', '(7 chars)'),
  (repeat('a', 33), '(33 chars)'),
  ('UPPER123', '(uppercase)'),
  ('with-dash1', '(dash)'),
  ('with_under1', '(underscore)'),
  ('../badkey1', '(path chars)')
) as v(k, label);

select throws_ok(
  format('insert into public.stories (text, client_key) values (%L, %L)', 'x', v.k),
  '23514', null, '3: stories rejects invalid client_key ' || v.label
) from (values
  ('short07', '(7 chars)'),
  (repeat('b', 33), '(33 chars)'),
  ('UPPER123', '(uppercase)'),
  ('with-dash1', '(dash)'),
  ('../badkey1', '(path chars)')
) as v(k, label);

select lives_ok($$ insert into public.posts (text, client_key) values ('min', 'minkey08') $$,
  '3: posts accepts 8-char client_key');
select lives_ok(format('insert into public.posts (text, client_key) values (%L, %L)', 'max', repeat('k', 32)),
  '3: posts accepts 32-char client_key');
select throws_ok($$ insert into public.posts (text, client_key) values ('dup', 'minkey08') $$,
  '23505', null, '3: duplicate (author_id, client_key) on posts raises 23505');

select lives_ok($$ insert into public.stories (text, client_key) values ('min', 'minkey08') $$,
  '3: stories accepts same client_key as post for same author (separate table)');
select lives_ok(format('insert into public.stories (text, client_key) values (%L, %L)', 'max', repeat('k', 32)),
  '3: stories accepts 32-char client_key');
select throws_ok($$ insert into public.stories (text, client_key) values ('dup', 'minkey08') $$,
  '23505', null, '3: duplicate (author_id, client_key) on stories raises 23505');
reset role;

-- Another author B can reuse the exact same client_key on both posts and stories.
select pg_temp.act(pg_temp.ub());
select lives_ok($$ insert into public.posts (text, client_key) values ('b post', 'minkey08') $$,
  '3: another author may reuse same client_key on posts');
select lives_ok($$ insert into public.stories (text, client_key) values ('b story', 'minkey08') $$,
  '3: another author may reuse same client_key on stories');
reset role;

---------------------------------------------------------------------------
-- 4. Deterministic media_path / thumb_path binding when client_key is set
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select lives_ok($$ insert into public.posts (text, client_key, media_kind, media_path, media_width, media_height)
  values ('', 'pphoto0001', 'photo', pg_temp.pa('p_pphoto0001.jpg'), 640, 480) $$,
  '4: post photo matching p_<key>.jpg accepted');
select lives_ok($$ insert into public.posts (text, client_key, media_kind, media_path, thumb_path)
  values ('', 'pvideo0001', 'video', pg_temp.pa('p_pvideo0001.mp4'), pg_temp.pa('p_pvideo0001_t.jpg')) $$,
  '4: post mp4 + thumb matching p_<key> accepted');
select lives_ok($$ insert into public.posts (text, client_key, media_kind, media_path)
  values ('', 'pvideo0002', 'video', pg_temp.pa('p_pvideo0002.mov')) $$,
  '4: post mov matching p_<key>.mov accepted');

select lives_ok($$ insert into public.stories (text, client_key, media_kind, media_path, media_width, media_height)
  values ('', 'sphoto0001', 'photo', pg_temp.pa('s_sphoto0001.jpg'), 640, 480) $$,
  '4: story photo matching s_<key>.jpg accepted');
select lives_ok($$ insert into public.stories (text, client_key, media_kind, media_path, thumb_path)
  values ('', 'svideo0001', 'video', pg_temp.pa('s_svideo0001.mp4'), pg_temp.pa('s_svideo0001_t.jpg')) $$,
  '4: story mp4 + thumb matching s_<key> accepted');
select lives_ok($$ insert into public.stories (text, client_key, media_kind, media_path)
  values ('', 'svideo0002', 'video', pg_temp.pa('s_svideo0002.mov')) $$,
  '4: story mov matching s_<key>.mov accepted');

-- Mismatched post media paths with client_key -> 23514
select throws_ok(
  format(
    'insert into public.posts (text, client_key, media_kind, media_path, thumb_path, media_width, media_height) values (%L, %L, %L, %L, %L, %L, %L)',
    '', 'pbad000001', v.kind, v.mpath, v.thumb, v.w, v.h
  ),
  '23514', null, '4: posts rejects ' || v.label
) from (values
  ('photo', pg_temp.pa('s_pbad000001.jpg'), null::text, 10, 10, 'story prefix s_ in posts'),
  ('photo', pg_temp.pa('p_otherkey01.jpg'), null, 10, 10, 'different key in media_path'),
  ('photo', pg_temp.pa('random0001.jpg'), null, 10, 10, 'non-deterministic name with client_key'),
  ('photo', pg_temp.pb('p_pbad000001.jpg'), null, 10, 10, 'another user folder'),
  ('video', pg_temp.pa('p_pbad000001.mp4'), pg_temp.pa('p_otherkey01_t.jpg'), null, null, 'mismatched thumb_path'),
  ('video', pg_temp.pa('p_pbad000001.mp4'), pg_temp.pa('s_pbad000001_t.jpg'), null, null, 'story prefix in post thumb_path')
) as v(kind, mpath, thumb, w, h, label);

-- Mismatched story media paths with client_key -> 23514
select throws_ok(
  format(
    'insert into public.stories (text, client_key, media_kind, media_path, thumb_path, media_width, media_height) values (%L, %L, %L, %L, %L, %L, %L)',
    '', 'sbad000001', v.kind, v.mpath, v.thumb, v.w, v.h
  ),
  '23514', null, '4: stories rejects ' || v.label
) from (values
  ('photo', pg_temp.pa('p_sbad000001.jpg'), null::text, 10, 10, 'post prefix p_ in stories'),
  ('photo', pg_temp.pa('s_otherkey01.jpg'), null, 10, 10, 'different key in media_path'),
  ('photo', pg_temp.pa('random0001.jpg'), null, 10, 10, 'non-deterministic name with client_key'),
  ('photo', pg_temp.pb('s_sbad000001.jpg'), null, 10, 10, 'another user folder'),
  ('video', pg_temp.pa('s_sbad000001.mp4'), pg_temp.pa('s_otherkey01_t.jpg'), null, null, 'mismatched thumb_path'),
  ('video', pg_temp.pa('s_sbad000001.mp4'), pg_temp.pa('p_sbad000001_t.jpg'), null, null, 'post prefix in story thumb_path')
) as v(kind, mpath, thumb, w, h, label);
reset role;

---------------------------------------------------------------------------
-- 5. Storage media_insert_own: anti-late-upload (42501) vs deterministic retry (23505)
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());

-- Late-upload: path was already referenced by posts/stories in section 4 without uploading first -> 42501
select throws_ok($$ select pg_temp.put(pg_temp.pa('p_pphoto0001.jpg')) $$, '42501', null,
  '5: late-upload of referenced deterministic post photo rejected with 42501');
select throws_ok($$ select pg_temp.put(pg_temp.pa('p_pvideo0001_t.jpg')) $$, '42501', null,
  '5: late-upload of referenced deterministic post thumb rejected with 42501');
select throws_ok($$ select pg_temp.put(pg_temp.pa('s_sphoto0001.jpg')) $$, '42501', null,
  '5: late-upload of referenced deterministic story photo rejected with 42501');

-- Deterministic upload BEFORE insert, then re-upload -> 23505 (Storage API returns HTTP 409)
select lives_ok($$ select pg_temp.put(pg_temp.pa('p_retrykey01.jpg')) $$, '5: initial upload p_retrykey01.jpg');
select lives_ok($$ select pg_temp.put(pg_temp.pa('p_retryvid01.mp4')) $$, '5: initial upload p_retryvid01.mp4');
select lives_ok($$ select pg_temp.put(pg_temp.pa('p_retryvid01_t.jpg')) $$, '5: initial upload p_retryvid01_t.jpg');
select lives_ok($$ select pg_temp.put(pg_temp.pa('s_retrykey01.jpg')) $$, '5: initial upload s_retrykey01.jpg');

-- Retry BEFORE DB insert commits -> 23505
select throws_ok($$ select pg_temp.put(pg_temp.pa('p_retrykey01.jpg')) $$, '23505', null,
  '5: re-upload before DB insert hits unique index 23505');

-- Now commit posts/stories referencing those deterministic paths
insert into public.posts (text, client_key, media_kind, media_path, media_width, media_height)
  values ('', 'retrykey01', 'photo', pg_temp.pa('p_retrykey01.jpg'), 100, 100);
insert into public.posts (text, client_key, media_kind, media_path, thumb_path)
  values ('', 'retryvid01', 'video', pg_temp.pa('p_retryvid01.mp4'), pg_temp.pa('p_retryvid01_t.jpg'));
insert into public.stories (text, client_key, media_kind, media_path, media_width, media_height)
  values ('', 'retrykey01', 'photo', pg_temp.pa('s_retrykey01.jpg'), 100, 100);

-- Retry AFTER DB insert commits -> RLS passes via own_media_objects, hits unique index 23505 (HTTP 409)
select throws_ok($$ select pg_temp.put(pg_temp.pa('p_retrykey01.jpg')) $$, '23505', null,
  '5: re-upload of already-existing referenced post photo returns 23505');
select throws_ok($$ select pg_temp.put(pg_temp.pa('p_retryvid01.mp4')) $$, '23505', null,
  '5: re-upload of already-existing referenced post video returns 23505');
select throws_ok($$ select pg_temp.put(pg_temp.pa('p_retryvid01_t.jpg')) $$, '23505', null,
  '5: re-upload of already-existing referenced post thumb returns 23505');
select throws_ok($$ select pg_temp.put(pg_temp.pa('s_retrykey01.jpg')) $$, '23505', null,
  '5: re-upload of already-existing referenced story photo returns 23505');

-- Legacy non-deterministic referenced name still returns 42501 (storage_test.sql compatibility)
select lives_ok($$ select pg_temp.put(pg_temp.pa('oldname.jpg')) $$, '5: initial upload of legacy name');
insert into public.posts (text, media_kind, media_path, media_width, media_height)
  values ('', 'photo', pg_temp.pa('oldname.jpg'), 100, 100);
select throws_ok($$ select pg_temp.put(pg_temp.pa('oldname.jpg')) $$, '42501', null,
  '5: re-upload of referenced legacy name still fails with 42501');
reset role;

-- B cannot upload into A's deterministic path even when it exists
select pg_temp.act(pg_temp.ub());
select throws_ok($$ select pg_temp.put(pg_temp.pa('p_retrykey01.jpg')) $$, '42501', null,
  '5: B cannot upload into A''s deterministic path');
reset role;

select * from finish();
rollback;
