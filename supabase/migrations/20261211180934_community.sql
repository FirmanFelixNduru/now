-- F3-3: community tables (posts, replies, likes, follows, stories, story views and replies), RLS,
-- server-owned counters and list views. Contract: docs/contracts/F3-3.md, section 3.
-- Check constraints are written so a null column can never make them pass by accident
-- (a check passes on null), hence the "is not distinct from" and "is not null" forms.

create schema private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

-- Stub. F3-4 replaces the body with a check on blocks in both directions; every policy below calls it.
create function private.blocked_between(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select false $$;

-- posts and stories share the media columns (one media item per row) and the same checks.
create table public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  text text not null default '',
  created_at timestamptz not null default now(),
  like_count int not null default 0,
  reply_count int not null default 0,
  media_kind text,
  media_path text,
  thumb_path text,
  media_width int,
  media_height int,
  media_duration_ms int,
  constraint posts_text_len check (char_length(text) <= 500),
  constraint posts_text_or_media check (text ~ '\S' or media_path is not null),
  constraint posts_counts check (like_count >= 0 and reply_count >= 0),
  constraint posts_media_pair check ((media_kind is null) = (media_path is null)),
  constraint posts_media_kind check (media_kind in ('photo', 'video')),
  constraint posts_media_path check (
    media_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$'
    and split_part(media_path, '/', 1) = author_id::text
  ),
  constraint posts_media_photo check (
    media_kind is distinct from 'photo'
    or (media_path ~ '\.jpg$' and media_width > 0 and media_height > 0 and media_duration_ms is null)
  ),
  constraint posts_media_video check (
    media_kind is distinct from 'video'
    or (media_path ~ '\.(mp4|mov)$' and (media_duration_ms is null or media_duration_ms >= 0))
  ),
  constraint posts_thumb_path check (
    thumb_path is null or (
      media_kind is not distinct from 'video'
      and thumb_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.jpg$'
      and split_part(thumb_path, '/', 1) = author_id::text
    )
  )
);

create table public.replies (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  text text not null check (char_length(text) between 1 and 500 and text ~ '\S'),
  created_at timestamptz not null default now()
);

create table public.likes (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table public.follows (
  follower_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  followee_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);

create table public.stories (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  text text not null default '',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours',
  media_kind text,
  media_path text,
  thumb_path text,
  media_width int,
  media_height int,
  media_duration_ms int,
  constraint stories_text_len check (char_length(text) <= 500),
  constraint stories_text_or_media check (text ~ '\S' or media_path is not null),
  constraint stories_media_pair check ((media_kind is null) = (media_path is null)),
  constraint stories_media_kind check (media_kind in ('photo', 'video')),
  constraint stories_media_path check (
    media_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(jpg|mp4|mov)$'
    and split_part(media_path, '/', 1) = author_id::text
  ),
  constraint stories_media_photo check (
    media_kind is distinct from 'photo'
    or (media_path ~ '\.jpg$' and media_width > 0 and media_height > 0 and media_duration_ms is null)
  ),
  constraint stories_media_video check (
    media_kind is distinct from 'video'
    or (media_path ~ '\.(mp4|mov)$' and (media_duration_ms is null or media_duration_ms >= 0))
  ),
  constraint stories_thumb_path check (
    thumb_path is null or (
      media_kind is not distinct from 'video'
      and thumb_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.jpg$'
      and split_part(thumb_path, '/', 1) = author_id::text
    )
  )
);

create table public.story_views (
  story_id uuid not null references public.stories (id) on delete cascade,
  viewer_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (story_id, viewer_id)
);

create table public.story_replies (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories (id) on delete cascade,
  sender_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  text text not null check (char_length(text) between 1 and 500 and text ~ '\S'),
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);

-- Indexes: only what queries, policies or cascades use.
create index posts_feed_idx on public.posts (created_at desc, id desc);
create index posts_author_idx on public.posts (author_id, created_at desc);
create unique index posts_media_path_key on public.posts (media_path) where media_path is not null;
create unique index posts_thumb_path_key on public.posts (thumb_path) where thumb_path is not null;
create index replies_post_idx on public.replies (post_id, created_at, id);
create index replies_author_idx on public.replies (author_id);
create index likes_user_idx on public.likes (user_id);
create index follows_followee_idx on public.follows (followee_id);
create index stories_expires_idx on public.stories (expires_at);
create index stories_author_idx on public.stories (author_id, created_at);
create unique index stories_media_path_key on public.stories (media_path) where media_path is not null;
create unique index stories_thumb_path_key on public.stories (thumb_path) where thumb_path is not null;
create index story_views_viewer_idx on public.story_views (viewer_id);
create index story_replies_story_idx on public.story_replies (story_id);
create index story_replies_recipient_idx on public.story_replies (recipient_id, created_at desc);
create index story_replies_sender_idx on public.story_replies (sender_id);

-- Triggers. Counters and the story reply recipient belong to the server, never the client.
create function private.count_likes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set like_count = like_count + 1 where id = new.post_id;
  else
    update public.posts set like_count = like_count - 1 where id = old.post_id;
  end if;
  return null;
end
$$;

create function private.count_replies()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts set reply_count = reply_count + 1 where id = new.post_id;
  else
    update public.posts set reply_count = reply_count - 1 where id = old.post_id;
  end if;
  return null;
end
$$;

-- A missing story leaves recipient_id null, which fails with 23502.
create function private.set_story_reply_recipient()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.recipient_id := (select author_id from public.stories where id = new.story_id);
  new.sender_id := auth.uid();
  return new;
end
$$;

create trigger likes_count after insert or delete on public.likes
  for each row execute function private.count_likes();
create trigger replies_count after insert or delete on public.replies
  for each row execute function private.count_replies();
create trigger story_replies_recipient before insert on public.story_replies
  for each row execute function private.set_story_reply_recipient();

-- Functions are executable by everyone by default: revoke first, then grant what is needed.
revoke execute on function private.blocked_between(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.count_likes() from public, anon, authenticated;
revoke execute on function private.count_replies() from public, anon, authenticated;
revoke execute on function private.set_story_reply_recipient() from public, anon, authenticated;
-- Called from policies only; the private schema is not exposed by the API.
grant execute on function private.blocked_between(uuid, uuid) to authenticated;

-- RLS
alter table public.posts enable row level security;
alter table public.replies enable row level security;
alter table public.likes enable row level security;
alter table public.follows enable row level security;
alter table public.stories enable row level security;
alter table public.story_views enable row level security;
alter table public.story_replies enable row level security;

-- Grants: no update anywhere; insert only on client-owned columns (the rest comes from defaults or triggers).
revoke all on table public.posts, public.replies, public.likes, public.follows, public.stories,
  public.story_views, public.story_replies from anon, authenticated;
grant select on table public.posts, public.replies, public.likes, public.follows, public.stories,
  public.story_views, public.story_replies to authenticated;
grant insert (text, media_kind, media_path, thumb_path, media_width, media_height, media_duration_ms)
  on public.posts to authenticated;
grant insert (text, media_kind, media_path, thumb_path, media_width, media_height, media_duration_ms)
  on public.stories to authenticated;
grant insert (post_id, text) on public.replies to authenticated;
grant insert (post_id) on public.likes to authenticated;
grant insert (followee_id) on public.follows to authenticated;
grant insert (story_id) on public.story_views to authenticated;
grant insert (story_id, text) on public.story_replies to authenticated;
grant delete on table public.likes, public.follows to authenticated;

-- Policies. Subqueries on posts/stories run with the caller's RLS, so "visible" already means
-- active and (after F3-4) not blocked.
create policy posts_select on public.posts for select to authenticated
  using (not private.blocked_between((select auth.uid()), author_id));
create policy posts_insert on public.posts for insert to authenticated
  with check (author_id = (select auth.uid()));

create policy replies_select on public.replies for select to authenticated
  using (
    exists (select 1 from public.posts p where p.id = post_id)
    and not private.blocked_between((select auth.uid()), author_id)
  );
create policy replies_insert on public.replies for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (select 1 from public.posts p where p.id = post_id)
  );

create policy likes_select on public.likes for select to authenticated
  using (user_id = (select auth.uid()));
create policy likes_insert on public.likes for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.posts p where p.id = post_id)
  );
create policy likes_delete on public.likes for delete to authenticated
  using (user_id = (select auth.uid()));

create policy follows_select on public.follows for select to authenticated
  using (follower_id = (select auth.uid()) or followee_id = (select auth.uid()));
create policy follows_insert on public.follows for insert to authenticated
  with check (
    follower_id = (select auth.uid())
    and not private.blocked_between((select auth.uid()), followee_id)
  );
create policy follows_delete on public.follows for delete to authenticated
  using (follower_id = (select auth.uid()));

create policy stories_select on public.stories for select to authenticated
  using (expires_at > now() and not private.blocked_between((select auth.uid()), author_id));
create policy stories_insert on public.stories for insert to authenticated
  with check (author_id = (select auth.uid()));

create policy story_views_select on public.story_views for select to authenticated
  using (viewer_id = (select auth.uid()));
create policy story_views_insert on public.story_views for insert to authenticated
  with check (
    viewer_id = (select auth.uid())
    and exists (select 1 from public.stories s where s.id = story_id)
  );

create policy story_replies_select on public.story_replies for select to authenticated
  using (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()));
create policy story_replies_insert on public.story_replies for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and recipient_id <> (select auth.uid())
    and exists (
      select 1 from public.stories s where s.id = story_id and s.author_id = recipient_id
    )
  );

-- Views carry the per-user flags. security_invoker keeps the table RLS in force.
-- Account labels are not here yet: F3-4 adds them in this one place.
create view public.post_list with (security_invoker = true) as
select
  p.*,
  pr.username as author_username,
  exists (
    select 1 from public.likes l
    where l.post_id = p.id and l.user_id = (select auth.uid())
  ) as liked_by_me,
  exists (
    select 1 from public.follows f
    where f.follower_id = (select auth.uid()) and f.followee_id = p.author_id
  ) as following_author
from public.posts p
join public.profiles pr on pr.id = p.author_id;

create view public.story_list with (security_invoker = true) as
select
  s.*,
  pr.username as author_username,
  (
    s.author_id = (select auth.uid())
    or exists (
      select 1 from public.story_views v
      where v.story_id = s.id and v.viewer_id = (select auth.uid())
    )
  ) as seen_by_me
from public.stories s
join public.profiles pr on pr.id = s.author_id;

revoke all on table public.post_list, public.story_list from anon, authenticated;
grant select on table public.post_list, public.story_list to authenticated;
