-- F3-3 security fix: a posted media object must not be replaceable.
-- Refuse uploads to, and deletes of, any name a post or story (expired included) already references.
-- The helper is SECURITY DEFINER so the check ignores posts/stories RLS (the uploader may not see the row).

create function private.media_referenced(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.posts p where p_name in (p.media_path, p.thumb_path))
    or exists (select 1 from public.stories s where p_name in (s.media_path, s.thumb_path))
$$;

revoke execute on function private.media_referenced(text) from public, anon, authenticated;
grant execute on function private.media_referenced(text) to authenticated;

drop policy media_insert_own on storage.objects;
create policy media_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$'
    and not private.media_referenced(name)
  );

-- Deleting a referenced file would break the post, so it is refused too.
drop policy media_delete_own on storage.objects;
create policy media_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not private.media_referenced(name)
  );
