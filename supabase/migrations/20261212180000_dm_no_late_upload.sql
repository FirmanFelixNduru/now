-- F3-5 fix (QA): a message could reference a file that was not uploaded yet, and the sender could
-- upload it later, so the content appeared after the message was received or reported.
-- Refuse an upload to a referenced name, unless the object already exists: that case must still reach
-- the unique key (409 from the Storage API), which the client reads as "uploaded" when it resends.

-- The caller's own "dm" objects. A view, because a policy on storage.objects cannot query its own table
-- (infinite recursion). It runs as its owner and shows nothing that dm_select does not already show.
create view private.own_dm_objects with (security_barrier = true) as
select o.name
from storage.objects o
where o.bucket_id = 'dm' and (storage.foldername(o.name))[1] = (select auth.uid())::text;

revoke all on table private.own_dm_objects from public, anon, authenticated;
grant select on table private.own_dm_objects to authenticated;

drop policy dm_insert_own on storage.objects;
create policy dm_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'dm'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[a-z0-9]{8,32}(\.(jpg|mp4|mov)|_t\.jpg)$'
    and (
      not private.media_referenced(name)
      or exists (select 1 from private.own_dm_objects o where o.name = objects.name)
    )
  );
