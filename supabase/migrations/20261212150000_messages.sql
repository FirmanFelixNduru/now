-- F3-5: private messages between two accounts, read markers, inbox view and the private "dm" bucket.
-- Contract: docs/contracts/F3-5.md, sections 2 and 3.

-- sender_id and created_at belong to the server; messages are never updated.
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  client_key text not null,
  text text not null default '',
  media_kind text,
  media_path text,
  thumb_path text,
  media_width int,
  media_height int,
  media_duration_ms int,
  created_at timestamptz not null default now(),
  constraint messages_once_key unique (sender_id, client_key),
  constraint messages_not_self check (sender_id <> recipient_id),
  constraint messages_client_key check (client_key ~ '^[a-z0-9]{8,32}$'),
  constraint messages_text_len check (char_length(text) <= 500),
  constraint messages_text_or_media check (text ~ '\S' or media_path is not null),
  constraint messages_media_pair check ((media_kind is null) = (media_path is null)),
  constraint messages_media_kind check (media_kind in ('photo', 'video')),
  -- The path is fixed by sender and key, so a message can only reference its own files.
  constraint messages_media_photo check (
    media_kind is distinct from 'photo'
    or (
      media_path is not distinct from sender_id::text || '/' || client_key || '.jpg'
      and media_width is not null and media_width > 0
      and media_height is not null and media_height > 0
      and media_duration_ms is null
    )
  ),
  constraint messages_media_video check (
    media_kind is distinct from 'video'
    or (
      media_path in (
        sender_id::text || '/' || client_key || '.mp4',
        sender_id::text || '/' || client_key || '.mov'
      )
      and (media_width is null or media_width > 0)
      and (media_height is null or media_height > 0)
      and (media_duration_ms is null or media_duration_ms >= 0)
    )
  ),
  -- Also covers text-only rows: any thumb_path grants read access to that file.
  constraint messages_thumb_path check (
    thumb_path is null or (
      media_kind is not distinct from 'video'
      and thumb_path = sender_id::text || '/' || client_key || '_t.jpg'
    )
  )
);

-- Private read marker per pair: only its owner reads it, so the sender gets no read receipt.
create table public.dm_reads (
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  peer_id uuid not null references public.profiles (id) on delete cascade,
  read_at timestamptz not null,
  primary key (user_id, peer_id),
  check (user_id <> peer_id)
);

-- shortcut: a conversation is read by scanning the caller's own messages; add an index on
-- (least(sender_id, recipient_id), greatest(sender_id, recipient_id), created_at) when one account
-- passes ~10k messages
create index messages_sender_idx on public.messages (sender_id, created_at);
create index messages_recipient_idx on public.messages (recipient_id, created_at);
create index dm_reads_peer_idx on public.dm_reads (peer_id);

-- Definer so that messages to a blocked account (hidden by RLS) still count toward the limits.
create function private.prepare_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.sender_id := auth.uid();
  new.created_at := now();
  -- The insert policy runs before the CHECK, so a message to yourself would surface as 42501 without this.
  if new.recipient_id = new.sender_id then
    raise exception 'message_self' using errcode = '23514';
  end if;

  -- One message at a time per sender, so parallel requests cannot pass the limits.
  perform pg_advisory_xact_lock(hashtextextended(new.sender_id::text, 0));
  if (
    select count(*) from public.messages
    where sender_id = new.sender_id and created_at > now() - interval '60 seconds'
  ) >= 30 or (
    select count(*) from public.messages
    where sender_id = new.sender_id and created_at > now() - interval '24 hours'
  ) >= 500 then
    raise exception 'message_limit' using errcode = '54000';
  end if;
  return new;
end
$$;

revoke execute on function private.prepare_message() from public, anon, authenticated;

create trigger messages_prepare before insert on public.messages
  for each row execute function private.prepare_message();

-- Same signature and grants as before; message files are now "referenced" too.
-- shortcut: seq scan on messages, add partial indexes on media_path and thumb_path when uploads slow down
create or replace function private.media_referenced(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.posts p where p_name in (p.media_path, p.thumb_path))
    or exists (select 1 from public.stories s where p_name in (s.media_path, s.thumb_path))
    or exists (select 1 from public.messages m where p_name in (m.media_path, m.thumb_path))
$$;

-- RLS and grants
alter table public.messages enable row level security;
alter table public.dm_reads enable row level security;

revoke all on table public.messages, public.dm_reads from anon, authenticated;
grant select on table public.messages, public.dm_reads to authenticated;
grant insert (client_key, recipient_id, text, media_kind, media_path, thumb_path, media_width,
  media_height, media_duration_ms) on public.messages to authenticated;
grant insert (peer_id, read_at) on public.dm_reads to authenticated;
grant update (read_at) on public.dm_reads to authenticated;

create policy messages_select on public.messages for select to authenticated
  using (
    (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()))
    and not private.blocked_between(sender_id, recipient_id)
  );
create policy messages_insert on public.messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and recipient_id <> (select auth.uid())
    and not private.blocked_between((select auth.uid()), recipient_id)
  );

create policy dm_reads_select on public.dm_reads for select to authenticated
  using (user_id = (select auth.uid()));
create policy dm_reads_insert on public.dm_reads for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy dm_reads_update on public.dm_reads for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- One row per peer, built from the messages the caller can see (RLS, so blocks apply).
create view public.dm_threads with (security_invoker = true) as
with last as (
  select distinct on (peer_id) *
  from (
    select
      m.*,
      case when m.sender_id = (select auth.uid()) then m.recipient_id else m.sender_id end as peer_id
    from public.messages m
  ) t
  order by peer_id, created_at desc, id desc
)
select
  l.peer_id,
  pr.username as peer_username,
  pr.display_name as peer_display_name,
  coalesce(
    (select array_agg(al.label order by al.label) from public.account_labels al
      where al.user_id = l.peer_id),
    '{}'
  ) as peer_labels,
  l.id as last_id,
  l.sender_id as last_sender_id,
  l.text as last_text,
  l.media_kind as last_media_kind,
  l.created_at as last_at,
  (
    select count(*)::int from public.messages m
    where m.sender_id = l.peer_id
      and m.recipient_id = (select auth.uid())
      and m.created_at > coalesce(
        (select r.read_at from public.dm_reads r
          where r.user_id = (select auth.uid()) and r.peer_id = l.peer_id),
        '-infinity'
      )
  ) as unread_count
from last l
join public.profiles pr on pr.id = l.peer_id;

revoke all on table public.dm_threads from anon, authenticated;
grant select on table public.dm_threads to authenticated;

-- The marker never moves backward and never passes the server clock.
create function public.mark_dm_read(p_peer uuid, p_until timestamptz)
returns void
language sql
volatile
security invoker
set search_path = ''
as $$
  insert into public.dm_reads (peer_id, read_at)
  values (p_peer, least(p_until, now()))
  on conflict (user_id, peer_id)
  do update set read_at = greatest(public.dm_reads.read_at, excluded.read_at)
$$;

create function public.dm_unread_count()
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
  select count(*)::int
  from public.messages m
  where m.recipient_id = (select auth.uid())
    and m.created_at > coalesce(
      (select r.read_at from public.dm_reads r
        where r.user_id = (select auth.uid()) and r.peer_id = m.sender_id),
      '-infinity'
    )
$$;

revoke execute on function public.mark_dm_read(uuid, timestamptz) from public, anon, authenticated;
revoke execute on function public.dm_unread_count() from public, anon, authenticated;
grant execute on function public.mark_dm_read(uuid, timestamptz) to authenticated;
grant execute on function public.dm_unread_count() to authenticated;

-- Private bucket, separate from "media" so the media_* policies never apply to message files.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('dm', 'dm', false, 52428800, array['image/jpeg', 'video/mp4', 'video/quicktime']);

create policy dm_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'dm'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and name ~ '^[0-9a-f-]{36}/[a-z0-9]{8,32}(\.(jpg|mp4|mov)|_t\.jpg)$'
  );

-- Own folder, or a file referenced by a message the caller can see (messages RLS applies).
create policy dm_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'dm'
    and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or exists (
        select 1 from public.messages m
        where objects.name in (m.media_path, m.thumb_path)
      )
    )
  );

-- Only files no message uses yet. No update policy on purpose: no overwrite, upsert, or move.
create policy dm_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'dm'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not private.media_referenced(name)
  );
