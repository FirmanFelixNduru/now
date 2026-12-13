-- F8-1 (local free scope): account deletion RPC, post/story upload idempotency,
-- expired story media purge markers, and internal storage cleanup queue/helpers.
-- Contract: docs/contracts/F8-1.md, section 2.

-------------------------------------------------------------------------------
-- 2.1 Post & story idempotency (client_key) and media_insert_own update
-------------------------------------------------------------------------------

alter table public.posts add column client_key text;
alter table public.stories add column client_key text;

alter table public.posts add constraint posts_client_key
  check (client_key is null or client_key ~ '^[a-z0-9]{8,32}$');
alter table public.stories add constraint stories_client_key
  check (client_key is null or client_key ~ '^[a-z0-9]{8,32}$');

create unique index posts_once_key
  on public.posts (author_id, client_key)
  where client_key is not null;

create unique index stories_once_key
  on public.stories (author_id, client_key)
  where client_key is not null;

-- When client_key is provided, media and thumbnail paths are bound deterministically
-- to (author_id, prefix, client_key). Prefixes p_ (posts) and s_ (stories) avoid
-- name collisions in the shared private "media" bucket.
alter table public.posts add constraint posts_client_key_media check (
  client_key is null
  or (
    (
      media_path is null
      or (media_kind = 'photo' and media_path = author_id::text || '/p_' || client_key || '.jpg')
      or (media_kind = 'video' and media_path in (
        author_id::text || '/p_' || client_key || '.mp4',
        author_id::text || '/p_' || client_key || '.mov'
      ))
    )
    and (
      thumb_path is null
      or thumb_path = author_id::text || '/p_' || client_key || '_t.jpg'
    )
  )
);

alter table public.stories add constraint stories_client_key_media check (
  client_key is null
  or (
    (
      media_path is null
      or (media_kind = 'photo' and media_path = author_id::text || '/s_' || client_key || '.jpg')
      or (media_kind = 'video' and media_path in (
        author_id::text || '/s_' || client_key || '.mp4',
        author_id::text || '/s_' || client_key || '.mov'
      ))
    )
    and (
      thumb_path is null
      or thumb_path = author_id::text || '/s_' || client_key || '_t.jpg'
    )
  )
);

grant insert (client_key) on public.posts to authenticated;
grant insert (client_key) on public.stories to authenticated;

-- Caller's own "media" objects. A view avoids infinite recursion inside storage.objects RLS,
-- following the same pattern as private.own_dm_objects.
create view private.own_media_objects with (security_barrier = true) as
select o.name
from storage.objects o
where o.bucket_id = 'media' and (storage.foldername(o.name))[1] = (select auth.uid())::text;

revoke all on table private.own_media_objects from public, anon, authenticated;
grant select on table private.own_media_objects to authenticated;

drop policy media_insert_own on storage.objects;
create policy media_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$'
    and (
      not private.media_referenced(name)
      or (
        name ~ '^[0-9a-f-]{36}/[ps]_[a-z0-9]{8,32}(\.(jpg|mp4|mov)|_t\.jpg)$'
        and exists (select 1 from private.own_media_objects o where o.name = objects.name)
      )
    )
  );

-------------------------------------------------------------------------------
-- 2.2 Expired story media purge marker (server-owned column on public.stories)
-------------------------------------------------------------------------------

-- No INSERT or UPDATE grant on media_purged_at for authenticated or anon.
alter table public.stories add column media_purged_at timestamptz;

alter table public.stories drop constraint stories_text_or_media;
alter table public.stories add constraint stories_text_or_media
  check (text ~ '\S' or media_path is not null or media_purged_at is not null);

alter table public.stories add constraint stories_media_purged_state check (
  media_purged_at is null
  or (
    media_kind is null
    and media_path is null
    and thumb_path is null
    and media_width is null
    and media_height is null
    and media_duration_ms is null
    and media_purged_at >= expires_at
  )
);

-- Small partial index for scanning expired stories whose media has not been purged yet.
create index stories_media_cleanup_idx
  on public.stories (expires_at)
  where media_purged_at is null and (media_path is not null or thumb_path is not null);

-------------------------------------------------------------------------------
-- 2.3 Storage cleanup queue (private.storage_cleanup_queue)
-------------------------------------------------------------------------------

create table private.storage_cleanup_queue (
  id bigint generated always as identity primary key,
  bucket_id text not null check (bucket_id in ('media', 'dm')),
  object_path text not null check (
    object_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$'
  ),
  reason text not null check (reason in ('account_deleted', 'story_expired', 'orphan')),
  created_at timestamptz not null default now(),
  constraint storage_cleanup_queue_once unique (bucket_id, object_path)
);

create index storage_cleanup_queue_created_idx
  on private.storage_cleanup_queue (created_at, id);

alter table private.storage_cleanup_queue enable row level security;

revoke all on table private.storage_cleanup_queue from public, anon, authenticated, service_role;
revoke all on sequence private.storage_cleanup_queue_id_seq from public, anon, authenticated, service_role;

-------------------------------------------------------------------------------
-- 2.4 Account deletion RPC (public.delete_my_account)
-------------------------------------------------------------------------------

create or replace function public.delete_my_account(p_user_id uuid)
returns table (own_media_paths text[], own_dm_paths text[])
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_own_media text[] := '{}'::text[];
  v_own_dm text[] := '{}'::text[];
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id <> v_uid then
    raise exception 'session_mismatch' using errcode = '42501';
  end if;

  -- Lock the user row to serialize duplicate calls and verify the account still exists.
  perform 1 from auth.users where id = v_uid for update;
  if not found then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;

  -- Enqueue every storage object associated with the account:
  -- (1) all objects in the user's own folder in media and dm buckets (posted, expired, orphans),
  -- (2) all media/thumbnails referenced by the user's posts and stories,
  -- (3) all DM media/thumbnails on both sides of conversations that will cascade-delete.
  with doomed as (
    select o.bucket_id, o.name as object_path
    from storage.objects o
    where o.bucket_id in ('media', 'dm')
      and (storage.foldername(o.name))[1] = v_uid::text
    union
    select 'media'::text, p.path
    from (
      select media_path as path from public.posts where author_id = v_uid
      union all
      select thumb_path from public.posts where author_id = v_uid
      union all
      select media_path from public.stories where author_id = v_uid
      union all
      select thumb_path from public.stories where author_id = v_uid
    ) p
    where p.path is not null
    union
    select 'dm'::text, m.path
    from (
      select media_path as path from public.messages where sender_id = v_uid or recipient_id = v_uid
      union all
      select thumb_path from public.messages where sender_id = v_uid or recipient_id = v_uid
    ) m
    where m.path is not null
  )
  insert into private.storage_cleanup_queue (bucket_id, object_path, reason)
  select d.bucket_id, d.object_path, 'account_deleted'
  from doomed d
  where d.object_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$'
  on conflict on constraint storage_cleanup_queue_once do nothing;

  -- Return ONLY a bounded list of paths from the user's own folder (max 200 per bucket)
  -- for best-effort client cleanup after commit; never return peer paths.
  select coalesce(array_agg(t.name), '{}'::text[])
  into v_own_media
  from (
    select o.name
    from storage.objects o
    where o.bucket_id = 'media'
      and (storage.foldername(o.name))[1] = v_uid::text
    order by o.created_at desc nulls last, o.name
    limit 200
  ) t;

  select coalesce(array_agg(t.name), '{}'::text[])
  into v_own_dm
  from (
    select o.name
    from storage.objects o
    where o.bucket_id = 'dm'
      and (storage.foldername(o.name))[1] = v_uid::text
    order by o.created_at desc nulls last, o.name
    limit 200
  ) t;

  -- Delete the user in auth.users: cascades to auth sessions/identities/tokens, public.profiles,
  -- profile_private, user_sports, user_goals, user_topics, achievements, account_labels, blocks,
  -- follows, posts, replies, likes, stories, story_views, story_replies, messages (both sides),
  -- dm_reads (both sides), notifications (actor & recipient), and notification_settings.
  -- public.reports uses ON DELETE SET NULL on reporter_id and target_user_id, keeping reports
  -- and reports.snapshot intact for moderation.
  delete from auth.users where id = v_uid;

  return query select v_own_media, v_own_dm;
end;
$$;

revoke all on function public.delete_my_account(uuid) from public, anon, authenticated, service_role;
grant execute on function public.delete_my_account(uuid) to authenticated;

-------------------------------------------------------------------------------
-- 2.5 Internal media cleanup functions (private.*, postgres-only)
-------------------------------------------------------------------------------

create or replace function private.list_storage_cleanup_queue(p_limit int default 100)
returns table (id bigint, bucket_id text, object_path text)
language sql
stable
set search_path = ''
as $$
  select q.id, q.bucket_id, q.object_path
  from private.storage_cleanup_queue q
  where not private.media_referenced(q.object_path)
  order by q.id
  limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

create or replace function private.complete_storage_cleanup(p_ids bigint[])
returns integer
language sql
volatile
set search_path = ''
as $$
  with deleted as (
    delete from private.storage_cleanup_queue q
    where p_ids is not null
      and q.id = any(p_ids)
      and not exists (
        select 1
        from storage.objects o
        where o.bucket_id = q.bucket_id
          and o.name = q.object_path
      )
    returning 1
  )
  select count(*)::integer from deleted;
$$;

create or replace function private.list_expired_story_media(
  p_grace interval default interval '1 hour',
  p_limit int default 100
)
returns table (story_id uuid, media_path text, thumb_path text)
language sql
stable
set search_path = ''
as $$
  select s.id as story_id, s.media_path, s.thumb_path
  from public.stories s
  where s.media_purged_at is null
    and (s.media_path is not null or s.thumb_path is not null)
    and s.expires_at <= now() - greatest(coalesce(p_grace, interval '1 hour'), interval '0 seconds')
    and not exists (
      select 1
      from public.reports r
      where r.target_kind = 'story'
        and r.target_id = s.id
        and r.status = 'open'
    )
  order by s.expires_at, s.id
  limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

create or replace function private.mark_story_media_purged(p_story_ids uuid[])
returns integer
language sql
volatile
set search_path = ''
as $$
  with updated as (
    update public.stories s
    set media_kind = null,
        media_path = null,
        thumb_path = null,
        media_width = null,
        media_height = null,
        media_duration_ms = null,
        media_purged_at = greatest(now(), s.expires_at)
    where p_story_ids is not null
      and s.id = any(p_story_ids)
      and s.expires_at <= now()
      and s.media_purged_at is null
      and (s.media_path is not null or s.thumb_path is not null)
      and not exists (
        select 1
        from public.reports r
        where r.target_kind = 'story'
          and r.target_id = s.id
          and r.status = 'open'
      )
      and (
        s.media_path is null
        or not exists (
          select 1
          from storage.objects o
          where o.bucket_id = 'media'
            and o.name = s.media_path
        )
      )
      and (
        s.thumb_path is null
        or not exists (
          select 1
          from storage.objects o
          where o.bucket_id = 'media'
            and o.name = s.thumb_path
        )
      )
    returning 1
  )
  select count(*)::integer from updated;
$$;

create or replace function private.list_orphan_storage_objects(
  p_grace interval default interval '24 hours',
  p_limit int default 100
)
returns table (bucket_id text, object_path text)
language sql
stable
set search_path = ''
as $$
  select o.bucket_id, o.name as object_path
  from storage.objects o
  where o.bucket_id in ('media', 'dm')
    and o.name ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$'
    and o.created_at <= now() - greatest(coalesce(p_grace, interval '24 hours'), interval '0 seconds')
    and (
      (
        o.bucket_id = 'media'
        and not exists (select 1 from public.posts p where o.name in (p.media_path, p.thumb_path))
        and not exists (select 1 from public.stories s where o.name in (s.media_path, s.thumb_path))
      )
      or (
        o.bucket_id = 'dm'
        and not exists (select 1 from public.messages m where o.name in (m.media_path, m.thumb_path))
      )
    )
    and not exists (
      select 1
      from private.storage_cleanup_queue q
      where q.bucket_id = o.bucket_id
        and q.object_path = o.name
    )
  order by o.created_at, o.bucket_id, o.name
  limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

revoke all on function private.list_storage_cleanup_queue(int) from public, anon, authenticated, service_role;
revoke all on function private.complete_storage_cleanup(bigint[]) from public, anon, authenticated, service_role;
revoke all on function private.list_expired_story_media(interval, int) from public, anon, authenticated, service_role;
revoke all on function private.mark_story_media_purged(uuid[]) from public, anon, authenticated, service_role;
revoke all on function private.list_orphan_storage_objects(interval, int) from public, anon, authenticated, service_role;
