-- F3-3 migration 2: private "media" bucket shared by posts and stories.
-- Objects live at <author uuid>/<name>.(jpg|mp4|mov), the same shape the posts/stories CHECKs require.
-- The MIME limit checks the Content-Type header only, not file contents (see contract section 9).

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', false, 52428800, array['image/jpeg', 'video/mp4', 'video/quicktime']);

-- Upload only into your own folder with a well-formed name.
create policy media_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$'
  );

-- Read needed for signed URLs: own folder, or a file referenced by a post/story the caller can see
-- (the subqueries run under posts/stories RLS, so expired stories stop being readable).
create policy media_select_visible on storage.objects
  for select to authenticated
  using (
    bucket_id = 'media'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (
        select 1 from public.posts p
        where objects.name in (p.media_path, p.thumb_path)
      )
      or exists (
        select 1 from public.stories s
        where objects.name in (s.media_path, s.thumb_path)
      )
    )
  );

-- Delete only from your own folder (cleanup of uploads that were never used).
create policy media_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'media'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- No update policy on purpose: no overwrite, upsert, or move.
