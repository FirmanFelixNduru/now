-- A photo must have a size. The first version let null width/height pass because
-- (null > 0) is null and a null check result is accepted.
alter table public.posts drop constraint posts_media_photo;
alter table public.posts add constraint posts_media_photo check (
  media_kind is distinct from 'photo'
  or (
    media_path ~ '\.jpg$'
    and coalesce(media_width, 0) > 0
    and coalesce(media_height, 0) > 0
    and media_duration_ms is null
  )
);

alter table public.stories drop constraint stories_media_photo;
alter table public.stories add constraint stories_media_photo check (
  media_kind is distinct from 'photo'
  or (
    media_path ~ '\.jpg$'
    and coalesce(media_width, 0) > 0
    and coalesce(media_height, 0) > 0
    and media_duration_ms is null
  )
);
