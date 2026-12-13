-- F3-5 acceptance criteria 10.1 (private messages, read markers, inbox view, "dm" bucket, message reports).
-- Contract: docs/contracts/F3-5.md. The local database holds seed and owner data, so the fixtures use random
-- ids and usernames, and every count is limited to them. Everything is rolled back.
-- The bucket MIME and size limits are enforced by the Storage API, so here they are checked as settings.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(241);

select set_config('f35.' || k, gen_random_uuid()::text, true) from unnest(array['a', 'b', 'c', 'd', 'e']) k;
select set_config('f35.run', 'q' || substr(md5(gen_random_uuid()::text), 1, 8), true);

create function pg_temp.u(k text) returns uuid language sql as $$ select current_setting('f35.' || k)::uuid $$;
create function pg_temp.ua() returns uuid language sql as $$ select pg_temp.u('a') $$;
create function pg_temp.ub() returns uuid language sql as $$ select pg_temp.u('b') $$;
create function pg_temp.uc() returns uuid language sql as $$ select pg_temp.u('c') $$;
create function pg_temp.ud() returns uuid language sql as $$ select pg_temp.u('d') $$;
create function pg_temp.ue() returns uuid language sql as $$ select pg_temp.u('e') $$;
create function pg_temp.name(k text) returns text language sql as $$ select current_setting('f35.run') || '.' || k $$;
create function pg_temp.path(uid uuid, n text) returns text language sql as $$ select uid::text || '/' || n $$;

create function pg_temp.mk(k text) returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data)
  values (pg_temp.u(k), pg_temp.u(k)::text || '@pgtap.invalid',
    jsonb_build_object('username', pg_temp.name(k), 'display_name', 'Name ' || k))
$$;

-- Acts as a signed-in user until "reset role".
create function pg_temp.act(uid uuid) returns void language sql as $$
  select set_config('request.jwt.claim.sub', uid::text, true),
    set_config('request.jwt.claims',
      json_build_object('sub', uid, 'role', 'authenticated')::text, true),
    set_config('role', 'authenticated', true)
$$;

-- Sends through the client-writable columns.
create function pg_temp.send(k text, recipient uuid, body text default 'hi') returns void language sql as $$
  insert into public.messages (client_key, recipient_id, text) values (k, recipient, body)
$$;

create function pg_temp.send_media(k text, recipient uuid, kind text, mpath text, thumb text default null,
  w int default null, h int default null, dur int default null) returns void language sql as $$
  insert into public.messages (client_key, recipient_id, media_kind, media_path, thumb_path, media_width,
    media_height, media_duration_ms)
  values (k, recipient, kind, mpath, thumb, w, h, dur)
$$;

-- Moves messages of one sender back in time (as postgres; the insert trigger always writes now()).
create function pg_temp.age(sender uuid, k text, ago interval) returns void language sql as $$
  update public.messages set created_at = now() - ago where sender_id = sender and client_key = k
$$;

create function pg_temp.msg(sender uuid, k text) returns uuid language sql as $$
  select id from public.messages where sender_id = sender and client_key = k
$$;

-- Messages between the two users that the current role can see.
create function pg_temp.between_(x uuid, y uuid) returns bigint language sql as $$
  select count(*) from public.messages where sender_id in (x, y) and recipient_id in (x, y)
$$;

create function pg_temp.unread(peer uuid) returns int language sql as $$
  select unread_count from public.dm_threads where peer_id = peer
$$;

create function pg_temp.put(p_name text, p_bucket text default 'dm') returns void language sql as $$
  insert into storage.objects (bucket_id, name) values (p_bucket, p_name)
$$;

create function pg_temp.seen(p_name text, p_bucket text default 'dm') returns bigint language sql as $$
  select count(*) from storage.objects where bucket_id = p_bucket and name = p_name
$$;

create function pg_temp.touched(p_sql text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute format('with t as (%s returning 1) select count(*) from t', p_sql) into n;
  return n;
end $$;

create function pg_temp.report(target uuid, why text default 'spam') returns void language sql as $$
  insert into public.reports (target_kind, target_id, reason) values ('message', target, why)
$$;

select pg_temp.mk(k) from unnest(array['a', 'b', 'c', 'd', 'e']) k;
insert into public.account_labels (user_id, label) values (pg_temp.ua(), 'partner'), (pg_temp.ua(), 'coach');

---------------------------------------------------------------------------
-- 1. RLS and privileges
---------------------------------------------------------------------------
select ok(c.relrowsecurity, '1: RLS enabled on ' || c.relname)
from pg_class c where c.oid in ('public.messages'::regclass, 'public.dm_reads'::regclass) order by c.relname;

select ok('security_invoker=true' = any (c.reloptions), '1: dm_threads is security_invoker')
from pg_class c where c.oid = 'public.dm_threads'::regclass;

select ok(
  not has_table_privilege('anon', t, 'select, insert, update, delete, truncate, references, trigger')
  and not has_any_column_privilege('anon', t, 'select, insert, update, references'),
  '1: anon has no privilege on ' || t)
from unnest(array['public.messages', 'public.dm_reads', 'public.dm_threads']) t;

select is(
  (select coalesce(array_agg(p order by p), '{}') from unnest(array['select', 'insert', 'update', 'delete', 'truncate', 'references', 'trigger']) p
    where has_table_privilege('authenticated', v.t, p)),
  array['select'], '1: authenticated table-level privileges on ' || v.t)
from (values ('public.messages'), ('public.dm_reads'), ('public.dm_threads')) as v(t);

select is(
  (select coalesce(array_agg(a.attname::text order by a.attname::text collate "C"), '{}') from pg_attribute a
    where a.attrelid = v.t::regclass and a.attnum > 0 and not a.attisdropped
      and has_column_privilege('authenticated', v.t, a.attname::text, v.p)),
  v.cols, '1: authenticated ' || v.p || ' columns on ' || v.t)
from (values
  ('public.messages', 'insert', array['client_key', 'media_duration_ms', 'media_height', 'media_kind',
    'media_path', 'media_width', 'recipient_id', 'text', 'thumb_path']),
  ('public.messages', 'update', '{}'::text[]),
  ('public.dm_reads', 'insert', array['peer_id', 'read_at']),
  ('public.dm_reads', 'update', array['read_at']),
  ('public.dm_threads', 'insert', '{}'::text[]),
  ('public.dm_threads', 'update', '{}'::text[])) as v(t, p, cols);

select ok(not has_function_privilege('anon', f, 'execute'), '1: anon cannot execute ' || f)
from unnest(array['public.mark_dm_read(uuid,timestamptz)', 'public.dm_unread_count()']) f;
select ok(has_function_privilege('authenticated', f, 'execute'), '1: authenticated can execute ' || f)
from unnest(array['public.mark_dm_read(uuid,timestamptz)', 'public.dm_unread_count()']) f;
select ok(not has_function_privilege(r, 'private.prepare_message()', 'execute'),
  '1: ' || r || ' cannot execute private.prepare_message()')
from unnest(array['anon', 'authenticated']) r;

select pg_temp.act(pg_temp.ua());
select throws_ok(format('insert into public.messages (client_key, recipient_id, text, %I) values (%L, %L, %L, %L)',
    v.col, 'forged0001', pg_temp.ub(), 'x', v.val),
  '42501', null, '1: client cannot set ' || v.col)
from (values ('id', gen_random_uuid()::text), ('sender_id', pg_temp.uc()::text), ('created_at', '2020-01-01')) as v(col, val);
select throws_ok($$ update public.messages set text = 'edited' $$, '42501', null, '1: messages cannot be updated');
select throws_ok($$ delete from public.messages $$, '42501', null, '1: messages cannot be deleted');
select throws_ok($$ delete from public.dm_reads $$, '42501', null, '1: dm_reads cannot be deleted');
reset role;
set local role anon;
select throws_ok($$ select * from public.messages $$, '42501', null, '1: anon cannot read messages');
select throws_ok($$ select * from public.dm_reads $$, '42501', null, '1: anon cannot read dm_reads');
select throws_ok($$ select * from public.dm_threads $$, '42501', null, '1: anon cannot read dm_threads');
select throws_ok($$ select pg_temp.send('anonkey001', pg_temp.ub()) $$, '42501', null, '1: anon cannot send');
select throws_ok($$ select public.dm_unread_count() $$, '42501', null, '1: anon cannot count unread');
select throws_ok($$ select public.mark_dm_read(pg_temp.ub(), now()) $$, '42501', null, '1: anon cannot mark read');
reset role;

---------------------------------------------------------------------------
-- 2. Sending and validation
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select lives_ok($$ select pg_temp.send('atob000001', pg_temp.ub(), 'first') $$, '2: A sends to B');
select is((select row(sender_id, created_at, text, media_kind)::text from public.messages where client_key = 'atob000001'
    and sender_id = pg_temp.ua()),
  row(pg_temp.ua(), now(), 'first'::text, null::text)::text, '2: sender_id = A and created_at = server time');
select lives_ok($$ select pg_temp.send('atob000002', pg_temp.ub(), repeat('x', 500)) $$, '2: 500 characters accepted');
select throws_ok($$ select pg_temp.send('selfkey001', pg_temp.ua()) $$, '23514', null, '2: message to yourself');
select throws_ok(format('select pg_temp.send(%L, %L, %L)', 'emptykey01', pg_temp.ub(), v.body), '23514', null, '2: ' || v.label)
from (values ('', 'empty text without media'), (E' \n\t ', 'blank text without media')) as v(body, label);
select throws_ok($$ select pg_temp.send('longkey001', pg_temp.ub(), repeat('x', 501)) $$, '23514', null, '2: 501 characters');
select throws_ok(format('select pg_temp.send(%L, %L)', k, pg_temp.ub()), '23514', null, '2: invalid client_key ' || label)
from (values ('short01', '(7 chars)'), (repeat('k', 33), '(33 chars)'), ('UPPERCASE1', '(uppercase)'),
  ('with-dash01', '(dash)'), ('../escape01', '(path characters)')) as v(k, label);
select lives_ok($$ select pg_temp.send(repeat('k', 32), pg_temp.ud()) $$, '2: client_key of 32 characters accepted');
select lives_ok($$ select pg_temp.send('eight008', pg_temp.ud()) $$, '2: client_key of 8 characters accepted');
select throws_ok($$ select pg_temp.send('nobody0001', gen_random_uuid()) $$, '23503', null, '2: recipient does not exist');
select throws_ok($$ select pg_temp.send('atob000001', pg_temp.ub(), 'first') $$, '23505', null, '2: same key twice');
select throws_ok($$ select pg_temp.send('atob000001', pg_temp.ud(), 'other') $$, '23505', null,
  '2: same key to another recipient');
select is((select count(*) from public.messages where sender_id = pg_temp.ua() and client_key = 'atob000001'), 1::bigint,
  '2: resend leaves one row');
reset role;
-- The trigger overrides server-owned columns even for postgres.
select pg_temp.act(pg_temp.uc());
reset role;
select lives_ok($$ insert into public.messages (sender_id, recipient_id, client_key, text, created_at)
  values (pg_temp.ud(), pg_temp.ue(), 'forced0001', 'x', '2020-01-01') $$, '2: postgres insert with forged columns');
select is((select row(sender_id, created_at)::text from public.messages where client_key = 'forced0001'
    and recipient_id = pg_temp.ue()), row(pg_temp.uc(), now())::text,
  '2: trigger overwrites sender_id and created_at for postgres too');
delete from public.messages where sender_id = pg_temp.uc();

-- The same key belongs to another sender.
select pg_temp.act(pg_temp.ub());
select lives_ok($$ select pg_temp.send('atob000001', pg_temp.ua(), 'reply') $$, '2: key is unique per sender only');
reset role;

---------------------------------------------------------------------------
-- 3. Media rule D (A to D)
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ua());
select lives_ok($$ select pg_temp.send_media('photo00001', pg_temp.ud(), 'photo',
  pg_temp.path(pg_temp.ua(), 'photo00001.jpg'), null, 1080, 1350) $$, '3: photo without text');
select lives_ok($$ select pg_temp.send_media('video00001', pg_temp.ud(), 'video',
  pg_temp.path(pg_temp.ua(), 'video00001.mp4'), pg_temp.path(pg_temp.ua(), 'video00001_t.jpg'), 720, 1280, 0) $$,
  '3: mp4 with thumbnail');
select lives_ok($$ select pg_temp.send_media('video00002', pg_temp.ud(), 'video',
  pg_temp.path(pg_temp.ua(), 'video00002.mov')) $$, '3: mov without size, duration or thumbnail');

select throws_ok(
  format('select pg_temp.send_media(%L, %L, %L, %L, %L, %L, %L, %L)', 'bad0000001', pg_temp.ud(), v.kind, v.mpath,
    v.thumb, v.w, v.h, v.dur),
  '23514', null, '3: ' || v.label)
from (values
  ('photo', pg_temp.path(pg_temp.ub(), 'bad0000001.jpg'), null, 1, 1, null::int, 'photo in B''s folder'),
  ('photo', pg_temp.path(pg_temp.ua(), 'other00001.jpg'), null, 1, 1, null, 'photo named after another key'),
  ('photo', pg_temp.path(pg_temp.ua(), 'bad0000001.png'), null, 1, 1, null, 'photo .png'),
  ('photo', pg_temp.path(pg_temp.ua(), 'bad0000001.mp4'), null, 1, 1, null, 'photo with .mp4'),
  ('photo', pg_temp.path(pg_temp.ua(), 'bad0000001.jpg'), null, null, null, null, 'photo without size'),
  ('photo', pg_temp.path(pg_temp.ua(), 'bad0000001.jpg'), null, 1, null, null, 'photo without height'),
  ('photo', pg_temp.path(pg_temp.ua(), 'bad0000001.jpg'), null, 0, 1, null, 'photo width 0'),
  ('photo', pg_temp.path(pg_temp.ua(), 'bad0000001.jpg'), null, 1, 1, 5, 'photo with duration'),
  ('photo', pg_temp.path(pg_temp.ua(), 'bad0000001.jpg'), pg_temp.path(pg_temp.ua(), 'bad0000001_t.jpg'), 1, 1, null,
    'photo with thumbnail'),
  ('video', pg_temp.path(pg_temp.ub(), 'bad0000001.mp4'), null, null, null, null, 'video in B''s folder'),
  ('video', pg_temp.path(pg_temp.ua(), 'other00001.mp4'), null, null, null, null, 'video named after another key'),
  ('video', pg_temp.path(pg_temp.ua(), 'bad0000001.jpg'), null, null, null, null, 'video with .jpg'),
  ('video', pg_temp.path(pg_temp.ua(), 'bad0000001.mp4'), pg_temp.path(pg_temp.ua(), 'other_t.jpg'), null, null, null,
    'thumbnail with another name'),
  ('video', pg_temp.path(pg_temp.ua(), 'bad0000001.mp4'), pg_temp.path(pg_temp.ub(), 'bad0000001_t.jpg'), null, null,
    null, 'thumbnail in B''s folder'),
  ('video', pg_temp.path(pg_temp.ua(), 'bad0000001.mp4'), null, -1, null, null, 'video negative width'),
  ('video', pg_temp.path(pg_temp.ua(), 'bad0000001.mp4'), null, null, null, -1, 'video negative duration'),
  ('audio', pg_temp.path(pg_temp.ua(), 'bad0000001.mp4'), null, null, null, null, 'unknown media kind'),
  ('photo', null, null, 1, 1, null, 'media kind without path'),
  (null, pg_temp.path(pg_temp.ua(), 'bad0000001.jpg'), null, null, null, null, 'path without media kind')
) as v(kind, mpath, thumb, w, h, dur, label);

-- A text message must not carry a thumbnail: it would grant read access to that file.
select throws_ok(format('insert into public.messages (client_key, recipient_id, text, thumb_path) values (%L, %L, %L, %L)',
    'textthumb1', pg_temp.ud(), 'x', v.thumb),
  '23514', null, '3: text message with ' || v.label)
from (values (pg_temp.path(pg_temp.ua(), 'textthumb1_t.jpg'), 'its own thumbnail name'),
  (pg_temp.path(pg_temp.ub(), 'secret01.jpg'), 'B''s file as thumbnail')) as v(thumb, label);
reset role;
select pg_temp.act(pg_temp.ub());
select throws_ok($$ select pg_temp.send_media('photo00001', pg_temp.ud(), 'photo',
  pg_temp.path(pg_temp.ua(), 'photo00001.jpg'), null, 1, 1) $$, '23514', null, '3: B cannot reference A''s file');
reset role;

---------------------------------------------------------------------------
-- 4 and 5. Who reads what, and the inbox
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ue());
select pg_temp.send('etob000001', pg_temp.ub(), 'e one');
select pg_temp.send('etob000002', pg_temp.ub(), 'e two');
reset role;
select pg_temp.age(pg_temp.ua(), 'atob000001', '10 minutes');
select pg_temp.age(pg_temp.ua(), 'atob000002', '5 minutes');
select pg_temp.age(pg_temp.ub(), 'atob000001', '1 minute');
-- Same timestamp on purpose: the higher id wins.
select pg_temp.age(pg_temp.ue(), 'etob000001', '20 minutes');
select pg_temp.age(pg_temp.ue(), 'etob000002', '20 minutes');
select set_config('f35.elast', (select id::text from public.messages where sender_id = pg_temp.ue()
  order by id desc limit 1), true);

select pg_temp.act(pg_temp.ua());
select is(pg_temp.between_(pg_temp.ua(), pg_temp.ub()), 3::bigint, '4: A sees the pair''s messages');
select is((select count(*) from public.messages where sender_id = pg_temp.ue()), 0::bigint,
  '4: A does not see E''s messages to B');
reset role;
select pg_temp.act(pg_temp.ub());
select is(pg_temp.between_(pg_temp.ua(), pg_temp.ub()), 3::bigint, '4: B sees the pair''s messages');
reset role;
select pg_temp.act(pg_temp.uc());
select is((select count(*) from public.messages), 0::bigint, '4: C sees no message');
select is((select count(*) from public.dm_threads), 0::bigint, '4: C has no thread');
select is(public.dm_unread_count(), 0, '4: C has no unread message');
reset role;

select pg_temp.act(pg_temp.ub());
select is((select array_agg(peer_id order by last_at desc) from public.dm_threads),
  array[pg_temp.ua(), pg_temp.ue()], '5: one row per peer, newest first');
select is((select row(peer_username, peer_display_name, peer_labels, last_sender_id, last_text, last_media_kind,
    last_at, unread_count)::text from public.dm_threads where peer_id = pg_temp.ua()),
  row(pg_temp.name('a'), 'Name a'::text, array['coach', 'partner'], pg_temp.ub(), 'reply'::text, null::text,
    now() - interval '1 minute', 2)::text,
  '5: B''s thread with A (latest message is B''s own, 2 unread, labels)');
select is((select row(peer_labels, last_id, unread_count)::text from public.dm_threads where peer_id = pg_temp.ue()),
  row('{}'::text[], current_setting('f35.elast')::uuid, 2)::text, '5: thread with E: no labels, tie broken by id');
select is(public.dm_unread_count(), 4, '5: B has 4 unread');
reset role;
select pg_temp.act(pg_temp.ud());
select is((select row(peer_id, last_sender_id, unread_count)::text from public.dm_threads),
  row(pg_temp.ua(), pg_temp.ua(), 5)::text, '5: D has one thread with 5 unread');
reset role;
select pg_temp.act(pg_temp.ua());
select is((select unread_count from public.dm_threads where peer_id = pg_temp.ud()), 0, '5: own messages are not unread');
reset role;
select pg_temp.age(pg_temp.ua(), k, '1 hour') from unnest(array['photo00001', 'video00002', 'eight008', repeat('k', 32)]) k;
select pg_temp.act(pg_temp.ua());
select is((select row(last_media_kind, last_text)::text from public.dm_threads where peer_id = pg_temp.ud()),
  row('video'::text, ''::text)::text, '5: media kind of the latest message is exposed');
reset role;

---------------------------------------------------------------------------
-- 6. Read markers
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select lives_ok($$ select public.mark_dm_read(pg_temp.ua(), now() - interval '10 minutes') $$,
  '6: B marks up to the first message');
select is(pg_temp.unread(pg_temp.ua()), 1, '6: unread_count 1 left for A');
select is(public.dm_unread_count(), 3, '6: total is 1 from A and 2 from E');
select public.mark_dm_read(pg_temp.ua(), now() - interval '1 hour');
select is((select read_at from public.dm_reads where peer_id = pg_temp.ua()), now() - interval '10 minutes',
  '6: an older value does not move the marker back');
select public.mark_dm_read(pg_temp.ua(), now() + interval '1 day');
select is((select read_at from public.dm_reads where peer_id = pg_temp.ua()), now(), '6: a future value is cut to now()');
select is(pg_temp.unread(pg_temp.ua()), 0, '6: nothing unread from A');
select is(public.dm_unread_count(), 2, '6: E''s messages stay unread');
select is((select user_id from public.dm_reads where peer_id = pg_temp.ua()), pg_temp.ub(), '6: marker belongs to B');
select throws_ok($$ select public.mark_dm_read(pg_temp.ub(), now()) $$, '23514', null, '6: no marker for yourself');
select throws_ok($$ select public.mark_dm_read(gen_random_uuid(), now()) $$, '23503', null, '6: missing peer');
select throws_ok(format('insert into public.dm_reads (user_id, peer_id, read_at) values (%L, %L, now())',
  pg_temp.ua(), pg_temp.uc()), '42501', null, '6: client cannot set user_id');
select throws_ok(format('update public.dm_reads set peer_id = %L', pg_temp.uc()), '42501', null,
  '6: client cannot change peer_id');
reset role;
select pg_temp.act(pg_temp.ua());
select is((select count(*) from public.dm_reads where user_id = pg_temp.ub()), 0::bigint, '6: A does not see B''s marker');
select is(pg_temp.touched(format('update public.dm_reads set read_at = %L where user_id = %L', '2020-01-01', pg_temp.ub())),
  0::bigint, '6: A cannot update B''s marker');
select public.mark_dm_read(pg_temp.ub(), now());
reset role;
select pg_temp.act(pg_temp.ub());
select is((select read_at from public.dm_reads where peer_id = pg_temp.ua()), now(), '6: B''s marker is unchanged');
reset role;

---------------------------------------------------------------------------
-- 12. Report a message
---------------------------------------------------------------------------
select set_config('f35.m1', pg_temp.msg(pg_temp.ua(), 'atob000001')::text, true),
  set_config('f35.m2', pg_temp.msg(pg_temp.ua(), 'atob000002')::text, true),
  set_config('f35.mphoto', pg_temp.msg(pg_temp.ua(), 'photo00001')::text, true),
  set_config('f35.mvideo', pg_temp.msg(pg_temp.ua(), 'video00001')::text, true);

select pg_temp.act(pg_temp.ub());
select lives_ok($$ select pg_temp.report(current_setting('f35.m1')::uuid, 'harassment') $$,
  '12: B (recipient) reports A''s message');
select throws_ok($$ select pg_temp.report(current_setting('f35.m1')::uuid) $$, '23505', null, '12: second report');
select throws_ok($$ select pg_temp.report(gen_random_uuid()) $$, '42501', null, '12: missing message');
select throws_ok($$ select pg_temp.report(pg_temp.msg(pg_temp.ub(), 'atob000001')) $$, '42501', null,
  '12: B cannot report a message B sent');
reset role;
select is((select row(reporter_id, target_user_id, status, reason)::text from public.reports
    where target_id = current_setting('f35.m1')::uuid),
  row(pg_temp.ub(), pg_temp.ua(), 'open'::text, 'harassment'::text)::text, '12: target_user_id = A');
select pg_temp.act(pg_temp.ua());
select throws_ok($$ select pg_temp.report(current_setting('f35.m2')::uuid) $$, '42501', null,
  '12: A cannot report A''s own message');
reset role;
select pg_temp.act(pg_temp.uc());
select throws_ok($$ select pg_temp.report(current_setting('f35.m2')::uuid) $$, '42501', null,
  '12: C cannot report a message between A and B');
reset role;
select pg_temp.act(pg_temp.ud());
select pg_temp.report(current_setting('f35.mphoto')::uuid, 'sexual');
select pg_temp.report(current_setting('f35.mvideo')::uuid, 'dangerous');
reset role;
select is((select row(target_kind, reporter_username, target_username, text, media_path, thumb_path)::text
    from private.report_queue where target_id = current_setting('f35.m1')::uuid),
  row('message'::text, pg_temp.name('b'), pg_temp.name('a'), 'first'::text, null::text, null::text)::text,
  '12: report_queue shows the message text');
select is((select row(media_path, thumb_path)::text from private.report_queue
    where target_id = current_setting('f35.mphoto')::uuid),
  row(pg_temp.path(pg_temp.ua(), 'photo00001.jpg'), null::text)::text, '12: report_queue shows the photo path');
select is((select row(media_path, thumb_path)::text from private.report_queue
    where target_id = current_setting('f35.mvideo')::uuid),
  row(pg_temp.path(pg_temp.ua(), 'video00001.mp4'), pg_temp.path(pg_temp.ua(), 'video00001_t.jpg'))::text,
  '12: report_queue shows the video and thumbnail paths');
select pg_temp.act(pg_temp.ub());
select throws_ok($$ select * from private.report_queue $$, '42501', null, '12: clients cannot read report_queue');
reset role;

---------------------------------------------------------------------------
-- 10. Storage (A to B)
---------------------------------------------------------------------------
select is((select row(public, file_size_limit)::text from storage.buckets where id = 'dm'),
  row(false, 52428800::bigint)::text, '10: bucket dm is private with a 50 MiB limit');
select is((select array_agg(m order by m) from storage.buckets b, unnest(b.allowed_mime_types) m where b.id = 'dm'),
  array['image/jpeg', 'video/mp4', 'video/quicktime'], '10: allowed MIME types are exact');
select ok(not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and cmd in ('UPDATE', 'ALL') and policyname like 'dm\_%'), '10: no update policy for dm');
select ok(not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects'
  and ('anon' = any (roles) or 'public' = any (roles)) and policyname like 'dm\_%'), '10: no dm policy for anon');

select pg_temp.act(pg_temp.ua());
select lives_ok(format('select pg_temp.put(%L)', pg_temp.path(pg_temp.ua(), n)), '10: A uploads A/' || n)
from unnest(array['store00001.jpg', 'store00002.mp4', 'store00002_t.jpg', 'store00003.mov', 'unused0001.jpg']) n;
select throws_ok(format('select pg_temp.put(%L)', v.name), '42501', null, '10: rejected name: ' || v.label)
from (values
  (pg_temp.path(pg_temp.ub(), 'store00001.jpg'), 'B''s folder'),
  (pg_temp.path(pg_temp.ua(), 'x.png'), 'A/x.png'),
  (pg_temp.path(pg_temp.ua(), '../x.jpg'), 'A/../x.jpg'),
  (pg_temp.path(pg_temp.ua(), 'AB.jpg'), 'A/AB.jpg'),
  (pg_temp.path(pg_temp.ua(), 'UPPER00001.jpg'), 'uppercase key'),
  (pg_temp.path(pg_temp.ua(), 'store00001.png'), '.png with a valid key'),
  (pg_temp.path(pg_temp.ua(), 'sub/store00001.jpg'), 'subfolder'),
  ('store00001.jpg', 'no folder')) as v(name, label);
select throws_ok(format('select pg_temp.put(%L, %L)', pg_temp.path(pg_temp.ua(), 'store00009.jpg'), 'media-nope'),
  '42501', null, '10: unknown bucket rejected');
reset role;
set local role anon;
select throws_ok(format('select pg_temp.put(%L)', pg_temp.path(pg_temp.ua(), 'anon000001.jpg')), '42501', null,
  '10: anon cannot upload');
select is(pg_temp.seen(pg_temp.path(pg_temp.ua(), 'store00001.jpg')), 0::bigint, '10: anon sees no object');
reset role;

create temp table dm_files (name text);
insert into dm_files select pg_temp.path(pg_temp.ua(), n)
from unnest(array['store00001.jpg', 'store00002.mp4', 'store00002_t.jpg']) n;
grant select on dm_files to authenticated;

select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(name), 0::bigint, '10: B does not see before the message: ' || split_part(name, '/', 2))
from dm_files order by name;
reset role;

select pg_temp.act(pg_temp.ua());
select pg_temp.send_media('store00001', pg_temp.ub(), 'photo', pg_temp.path(pg_temp.ua(), 'store00001.jpg'), null, 1, 1);
select pg_temp.send_media('store00002', pg_temp.ub(), 'video', pg_temp.path(pg_temp.ua(), 'store00002.mp4'),
  pg_temp.path(pg_temp.ua(), 'store00002_t.jpg'));
reset role;

select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(name), 1::bigint, '10: B sees after the message: ' || split_part(name, '/', 2))
from dm_files order by name;
select is(pg_temp.seen(pg_temp.path(pg_temp.ua(), 'unused0001.jpg')), 0::bigint, '10: B does not see an unsent file');
select is(pg_temp.seen(name, 'media'), 0::bigint, '10: nothing under the media bucket: ' || split_part(name, '/', 2))
from dm_files order by name;
reset role;
select pg_temp.act(pg_temp.uc());
select is(pg_temp.seen(name), 0::bigint, '10: C never sees: ' || split_part(name, '/', 2)) from dm_files order by name;
reset role;

-- Storage blocks direct SQL deletes unless this flag is set; the API sets it, so the test does too.
select set_config('storage.allow_delete_query', 'true', true);
select pg_temp.act(pg_temp.ub());
select is(pg_temp.touched(format('delete from storage.objects where bucket_id = %L and name in (select name from dm_files)',
  'dm')), 0::bigint, '10: B cannot delete A''s objects');
select is(pg_temp.touched(format('update storage.objects set name = name || %L where bucket_id = %L and name in (select name from dm_files)',
  'x', 'dm')), 0::bigint, '10: B cannot update A''s objects');
reset role;
select pg_temp.act(pg_temp.ua());
select is(pg_temp.touched(format('delete from storage.objects where bucket_id = %L and name in (select name from dm_files)',
  'dm')), 0::bigint, '10: A cannot delete referenced objects');
select is(pg_temp.touched(format('update storage.objects set name = %L where bucket_id = %L and name = %L',
  pg_temp.path(pg_temp.ua(), 'moved00001.jpg'), 'dm', pg_temp.path(pg_temp.ua(), 'unused0001.jpg'))), 0::bigint,
  '10: A cannot update (move) own object');
select throws_ok(format('select pg_temp.put(%L)', pg_temp.path(pg_temp.ua(), 'store00001.jpg')), '23505', null,
  '10: a referenced file cannot be uploaded again');
select is(pg_temp.touched(format('delete from storage.objects where bucket_id = %L and name = %L',
  'dm', pg_temp.path(pg_temp.ua(), 'unused0001.jpg'))), 1::bigint, '10: A deletes an unreferenced object');
select pg_temp.send_media('late000001', pg_temp.ub(), 'photo', pg_temp.path(pg_temp.ua(), 'late000001.jpg'), null, 1, 1);
select throws_ok(format('select pg_temp.put(%L)', pg_temp.path(pg_temp.ua(), 'late000001.jpg')), '42501', null,
  '10: a file cannot be uploaded after a message already references it');
reset role;
delete from public.messages where sender_id = pg_temp.ua() and client_key = 'late000001';

---------------------------------------------------------------------------
-- 11. media_referenced and definer functions
---------------------------------------------------------------------------
select ok(private.media_referenced(name), '11: media_referenced knows message file ' || split_part(name, '/', 2))
from dm_files order by name;
select ok(not private.media_referenced(pg_temp.path(pg_temp.ua(), 'unused0001.jpg')), '11: unused name is not referenced');
select is(
  (select array_agg(p.proname::text order by p.proname::text collate "C") from pg_proc p
    where p.pronamespace in ('public'::regnamespace, 'private'::regnamespace) and p.prosecdef
      and has_function_privilege('authenticated', p.oid, 'execute')),
  array['blocked_between', 'delete_my_account', 'has_blocked', 'health_access', 'hidden_reportable', 'is_username_available', 'mark_notifications_read', 'media_referenced', 'my_streak', 'received_reportable',
    'save_onboarding', 'update_profile'],
  '11: definer functions executable by authenticated are exactly the expected list');
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p
    where p.oid in ('public.mark_dm_read(uuid,timestamptz)'::regprocedure, 'public.dm_unread_count()'::regprocedure)
      and not p.prosecdef and p.proconfig = array['search_path=""']),
  array['dm_unread_count', 'mark_dm_read'], '11: both RPCs are invoker with empty search_path');

---------------------------------------------------------------------------
-- 7. Blocks, both directions
---------------------------------------------------------------------------
-- Newest message per direction, captured as postgres because a block hides the rows.
update public.messages set created_at = now() + interval '1 second'
where sender_id = pg_temp.ua() and client_key = 'store00001';
select set_config('f35.newest_ab', pg_temp.msg(pg_temp.ua(), 'store00001')::text, true),
  set_config('f35.newest_ba', (select id::text from public.messages
    where sender_id = pg_temp.ub() and recipient_id = pg_temp.ua() order by created_at desc, id desc limit 1), true);
select ok(p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'],
  '12: received_reportable is definer, stable, with empty search_path')
from pg_proc p where p.oid = 'public.received_reportable()'::regprocedure;
select ok(not has_function_privilege('anon', 'public.received_reportable()', 'execute'),
  '12: anon cannot execute received_reportable');
select ok(p.prosecdef and p.provolatile = 's' and p.proconfig = array['search_path=""'],
  '12: hidden_reportable is definer, stable, with empty search_path')
from pg_proc p where p.oid = 'public.hidden_reportable()'::regprocedure;
select ok(not has_function_privilege('anon', 'public.hidden_reportable()', 'execute'),
  '12: anon cannot execute hidden_reportable');
select pg_temp.act(pg_temp.ub());
select is_empty('select * from public.received_reportable()', '12: nothing listed without a block');
select is_empty('select * from public.hidden_reportable()', '12: nothing hidden without a block');
reset role;
-- E's messages give B an unaffected control thread.
select set_config('f35.pair', (select count(*)::text from public.messages
  where sender_id in (pg_temp.ua(), pg_temp.ub()) and recipient_id in (pg_temp.ua(), pg_temp.ub())), true);
delete from public.dm_reads where user_id in (pg_temp.ua(), pg_temp.ub());

create function pg_temp.blocked_checks(tag text, me uuid, other uuid, k text) returns setof text language plpgsql as $$
begin
  perform pg_temp.act(me);
  return next is(pg_temp.between_(me, other), 0::bigint, tag || ' no messages');
  return next is((select count(*) from public.dm_threads where peer_id = other), 0::bigint, tag || ' no thread');
  return next is((select count(*) from public.messages m where m.sender_id = other), 0::bigint, tag || ' nothing received');
  return next throws_ok(format('select pg_temp.send(%L, %L)', k, other), '42501', null, tag || ' cannot send');
  reset role;
end $$;

select pg_temp.act(pg_temp.ua());
insert into public.blocks (blocked_id) values (pg_temp.ub());
reset role;
select * from pg_temp.blocked_checks('7: A blocks B, as A:', pg_temp.ua(), pg_temp.ub(), 'blocked001');
select * from pg_temp.blocked_checks('7: A blocks B, as B:', pg_temp.ub(), pg_temp.ua(), 'blocked002');
select pg_temp.act(pg_temp.ub());
select is(public.dm_unread_count(), 2, '7: B counts only E''s messages');
select is((select count(*) from public.dm_threads), 1::bigint, '7: B keeps the thread with E');
select is(pg_temp.seen(name), 0::bigint, '7: blocked B does not see the file: ' || split_part(name, '/', 2))
from dm_files order by name;
select lives_ok($$ select pg_temp.report(current_setting('f35.m2')::uuid) $$,
  '12: the blocked recipient can still report a received message');
select is_empty('select * from public.received_reportable()', '12: an account that only blocked B is not listed');
select results_eq('select * from public.hidden_reportable()',
  $$ values (current_setting('f35.newest_ab')::uuid) $$,
  '12: B gets only the last message id from A, who blocked B');
reset role;
select pg_temp.act(pg_temp.ua());
select is(public.dm_unread_count(), 0, '7: blocker A has 0 unread');
select results_eq('select peer_id, message_id from public.received_reportable()',
  $$ values (pg_temp.ub(), current_setting('f35.newest_ba')::uuid) $$,
  '12: blocker A gets the last message received from B');
select is_empty('select * from public.hidden_reportable()', '12: the blocker has nothing in hidden_reportable');
select throws_ok($$ select pg_temp.report(current_setting('f35.m2')::uuid) $$, '42501', null,
  '12: the sender still cannot report during a block');
reset role;
select pg_temp.act(pg_temp.uc());
select throws_ok($$ select pg_temp.report(current_setting('f35.m2')::uuid) $$, '42501', null,
  '12: a third party still cannot report during a block');
reset role;
select is((select count(*) from public.messages
    where sender_id in (pg_temp.ua(), pg_temp.ub()) and recipient_id in (pg_temp.ua(), pg_temp.ub())),
  current_setting('f35.pair')::bigint, '7: the rows are kept');

delete from public.blocks where blocker_id = pg_temp.ua() and blocked_id = pg_temp.ub();
select pg_temp.act(pg_temp.ub());
insert into public.blocks (blocked_id) values (pg_temp.ua());
reset role;
select * from pg_temp.blocked_checks('7: B blocks A, as A:', pg_temp.ua(), pg_temp.ub(), 'blocked003');
select * from pg_temp.blocked_checks('7: B blocks A, as B:', pg_temp.ub(), pg_temp.ua(), 'blocked004');
select pg_temp.act(pg_temp.ua());
select is(public.dm_unread_count(), 0, '7: A has 0 unread while B blocks');
select results_eq('select * from public.hidden_reportable()',
  $$ values (current_setting('f35.newest_ba')::uuid) $$,
  '12: A gets the last message id from B, who blocked A');
select lives_ok($$ select pg_temp.report(message_id) from public.hidden_reportable() $$,
  '12: A can report from hidden_reportable');
reset role;
select pg_temp.act(pg_temp.ub());
select is(public.dm_unread_count(), 2, '7: blocker B counts only E''s messages');
select results_eq('select peer_id, message_id from public.received_reportable()',
  $$ values (pg_temp.ua(), current_setting('f35.newest_ab')::uuid) $$,
  '12: blocker B gets only the last message from A, nothing from unblocked E');
select lives_ok($$ select pg_temp.report(message_id) from public.received_reportable() $$,
  '12: the blocker can report that message');
select is_empty('select * from public.hidden_reportable()', '12: blocker B has nothing in hidden_reportable');
reset role;
-- Mutual block: those accounts belong to received_reportable only.
insert into public.blocks (blocker_id, blocked_id) values (pg_temp.ua(), pg_temp.ub());
select pg_temp.act(pg_temp.ua());
select is_empty('select * from public.hidden_reportable()', '12: mutual block, nothing hidden for A');
reset role;
select pg_temp.act(pg_temp.ub());
select is_empty('select * from public.hidden_reportable()', '12: mutual block, nothing hidden for B');
reset role;
delete from public.blocks where blocker_id = pg_temp.ua() and blocked_id = pg_temp.ub();
select pg_temp.act(pg_temp.ub());
select is(pg_temp.seen(name), 0::bigint, '7: blocker B does not see the file: ' || split_part(name, '/', 2))
from dm_files order by name;
delete from public.blocks where blocked_id = pg_temp.ua();
select is(pg_temp.between_(pg_temp.ua(), pg_temp.ub()), current_setting('f35.pair')::bigint,
  '7: old messages return after unblocking');
select is(pg_temp.seen(name), 1::bigint, '7: files return after unblocking: ' || split_part(name, '/', 2))
from dm_files order by name;
select lives_ok($$ select pg_temp.send('unblock001', pg_temp.ua()) $$, '7: sending works again');
reset role;

---------------------------------------------------------------------------
-- 8. Rate limits, and resend at the limit
---------------------------------------------------------------------------
delete from public.messages where sender_id in (pg_temp.uc(), pg_temp.ud(), pg_temp.ue());

select pg_temp.act(pg_temp.ud());
select lives_ok($$ do $do$ begin
  for n in 1..30 loop perform pg_temp.send('dmin' || lpad(n::text, 6, '0'), pg_temp.ue()); end loop;
end $do$ $$, '8: 30 messages in 60 seconds accepted');
select throws_ok($$ select pg_temp.send('dmin000031', pg_temp.ue()) $$, '54000', 'message_limit', '8: message 31 rejected');
select throws_ok($$ select pg_temp.send('dmin000001', pg_temp.ue()) $$, '23505', null,
  '8: resend of a stored key at the minute limit is 23505');
select throws_ok($$ select pg_temp.send('dmin000030', pg_temp.ue()) $$, '23505', null,
  '8: resend of the 30th key is 23505');
select lives_ok($$ insert into public.messages (client_key, recipient_id, text) values ('dmin000001', pg_temp.ue(), 'x')
  on conflict (sender_id, client_key) do nothing $$, '8: on conflict do nothing for a stored key passes');
select throws_ok($$ insert into public.messages (client_key, recipient_id, text) values ('dmin000032', pg_temp.ue(), 'x')
  on conflict (sender_id, client_key) do nothing $$, '54000', 'message_limit', '8: on conflict cannot bypass the limit');
select throws_ok($$ select pg_temp.send('atob000001', pg_temp.ue()) $$, '54000', 'message_limit',
  '8: another sender''s key does not bypass the limit');
select throws_ok($$ select pg_temp.send('dmin000033', pg_temp.ud()) $$, '23514', null, '8: self message at the limit');
select is((select count(*) from public.messages where sender_id = pg_temp.ud()), 30::bigint, '8: exactly 30 rows stored');
reset role;
select pg_temp.act(pg_temp.ue());
select lives_ok($$ select pg_temp.send('emin000001', pg_temp.ud()) $$, '8: the limit is per sender');
reset role;
-- A block does not free the quota: hidden messages still count.
select pg_temp.act(pg_temp.ue());
insert into public.blocks (blocked_id) values (pg_temp.ud());
reset role;
select pg_temp.act(pg_temp.ud());
select throws_ok($$ select pg_temp.send('dmin000034', pg_temp.uc()) $$, '54000', 'message_limit',
  '8: messages to an account that blocked the sender still count');
reset role;
delete from public.blocks where blocker_id = pg_temp.ue();
select pg_temp.age(pg_temp.ud(), 'dmin000001', '59 seconds');
select pg_temp.act(pg_temp.ud());
select throws_ok($$ select pg_temp.send('dmin000035', pg_temp.ue()) $$, '54000', null, '8: a 59 second old row still counts');
reset role;
select pg_temp.age(pg_temp.ud(), 'dmin000001', '61 seconds');
select pg_temp.act(pg_temp.ud());
select lives_ok($$ select pg_temp.send('dmin000036', pg_temp.ue()) $$, '8: a 61 second old row is not counted');
select throws_ok($$ select pg_temp.send('dmin000037', pg_temp.ue()) $$, '54000', null, '8: limit reached again');
reset role;

-- 500 per 24 hours: 499 old rows are written with the trigger off (rolled back with the test).
delete from public.messages where sender_id = pg_temp.ud();
alter table public.messages disable trigger messages_prepare;
insert into public.messages (sender_id, recipient_id, client_key, text, created_at)
  select pg_temp.ud(), pg_temp.ue(), 'dday' || lpad(n::text, 6, '0'), 'x', now() - interval '2 hours'
  from generate_series(1, 499) n;
alter table public.messages enable trigger messages_prepare;
select pg_temp.act(pg_temp.ud());
select lives_ok($$ select pg_temp.send('dday000500', pg_temp.ue()) $$, '8: message 500 in 24 hours accepted');
select throws_ok($$ select pg_temp.send('dday000501', pg_temp.ue()) $$, '54000', 'message_limit', '8: message 501 rejected');
select throws_ok($$ select pg_temp.send('dday000001', pg_temp.ue()) $$, '23505', null,
  '8: resend of a stored key at the daily limit is 23505');
reset role;
select pg_temp.age(pg_temp.ud(), 'dday000001', '23 hours');
select pg_temp.act(pg_temp.ud());
select throws_ok($$ select pg_temp.send('dday000502', pg_temp.ue()) $$, '54000', null, '8: a 23 hour old row still counts');
reset role;
select pg_temp.age(pg_temp.ud(), 'dday000001', '25 hours');
select pg_temp.act(pg_temp.ud());
select lives_ok($$ select pg_temp.send('dday000503', pg_temp.ue()) $$, '8: a 25 hour old row is not counted');
reset role;

---------------------------------------------------------------------------
-- 9. Deleting an account
---------------------------------------------------------------------------
select pg_temp.act(pg_temp.ub());
select public.mark_dm_read(pg_temp.ua(), now());
select public.mark_dm_read(pg_temp.ue(), now());
reset role;
select pg_temp.act(pg_temp.ua());
select public.mark_dm_read(pg_temp.ub(), now());
reset role;
select ok((select count(*) from public.messages where sender_id = pg_temp.ua()) > 0
  and (select count(*) from public.messages where recipient_id = pg_temp.ua()) > 0,
  '9: A has sent and received messages before deletion');
delete from auth.users where id = pg_temp.ua();
select is((select count(*) from public.messages where sender_id = pg_temp.ua() or recipient_id = pg_temp.ua()), 0::bigint,
  '9: all of A''s messages are gone');
select is((select count(*) from public.dm_reads where user_id = pg_temp.ua() or peer_id = pg_temp.ua()), 0::bigint,
  '9: read markers of and about A are gone');
select is((select count(*) from public.dm_reads where user_id = pg_temp.ub() and peer_id = pg_temp.ue()), 1::bigint,
  '9: other markers stay');
select is((select row(count(*), count(target_username), count(text))::text from private.report_queue
    where target_id = current_setting('f35.m1')::uuid),
  row(1, 0, 0)::text, '9: the report stays after the account is gone');

select * from finish();
rollback;
