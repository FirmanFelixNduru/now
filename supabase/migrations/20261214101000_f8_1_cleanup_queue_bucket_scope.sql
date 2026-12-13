-- F8-1 security-reviewer finding #3: scope reference check per bucket_id in list_storage_cleanup_queue
-- so a legacy file name collision across 'media' and 'dm' buckets cannot strand a queued DM object.
create or replace function private.list_storage_cleanup_queue(p_limit int default 100)
returns table (id bigint, bucket_id text, object_path text)
language sql
stable
set search_path = ''
as $$
  select q.id, q.bucket_id, q.object_path
  from private.storage_cleanup_queue q
  where (
    q.bucket_id = 'media'
    and not exists (
      select 1 from public.posts p where q.object_path in (p.media_path, p.thumb_path)
    )
    and not exists (
      select 1 from public.stories s where q.object_path in (s.media_path, s.thumb_path)
    )
  ) or (
    q.bucket_id = 'dm'
    and not exists (
      select 1 from public.messages m where q.object_path in (m.media_path, m.thumb_path)
    )
  )
  order by q.id
  limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

revoke all on function private.list_storage_cleanup_queue(int)
  from public, anon, authenticated, service_role;
