create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  actor_id uuid not null references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null,
  read_at timestamptz,
  post_id uuid,
  reply_id uuid references public.replies (id) on delete cascade,
  story_reply_id uuid references public.story_replies (id) on delete cascade,
  foreign key (post_id, actor_id) references public.likes (post_id, user_id) on delete cascade,
  check (actor_id <> recipient_id),
  check (
    (kind = 'like' and post_id is not null and reply_id is null and story_reply_id is null)
    or (kind = 'follow' and post_id is null and reply_id is null and story_reply_id is null)
    or (kind = 'reply' and post_id is null and reply_id is not null and story_reply_id is null)
    or (kind = 'story_reply' and post_id is null and reply_id is null and story_reply_id is not null)
  )
);

create unique index notifications_like_idx on public.notifications (post_id, actor_id) where kind = 'like';
create unique index notifications_follow_idx on public.notifications (actor_id, recipient_id) where kind = 'follow';
create unique index notifications_reply_idx on public.notifications (reply_id) where kind = 'reply';
create unique index notifications_story_reply_idx on public.notifications (story_reply_id) where kind = 'story_reply';
create index notifications_recipient_created_idx on public.notifications (recipient_id, created_at desc, id desc);
create index notifications_recipient_actor_idx on public.notifications (recipient_id, actor_id);

alter table public.notifications enable row level security;
revoke all on public.notifications from public, anon, authenticated;
grant select on public.notifications to authenticated;
create policy notifications_select_own on public.notifications
  for select to authenticated
  using (
    recipient_id = (select auth.uid())
    and not private.blocked_between(recipient_id, actor_id)
  );

create policy notifications_receive_broadcast on realtime.messages
  for select to authenticated
  using (
    extension = 'broadcast'
    and topic = (select realtime.topic())
    and topic = 'notifications:' || (select auth.uid())::text
  );

create policy notifications_server_broadcast_only on realtime.messages
  as restrictive for insert to anon, authenticated
  with check (topic not like 'notifications:%');

create function private.invalidate_notifications(recipient uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Keep the payload empty. realtime.send injects an ID into JSON objects.
  insert into realtime.messages (topic, extension, event, payload, private)
  values ('notifications:' || recipient::text, 'broadcast', 'invalidate', '{}'::jsonb, true);
exception
  when check_violation then
    -- A missing daily Realtime partition must not roll back the source interaction.
    raise warning 'Notification broadcast unavailable (%).', sqlstate;
end
$$;

-- Keep already sent story replies, including replies temporarily hidden by a block.
-- Installing the source trigger also locks story_replies against concurrent writes.
create function private.record_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid;
  recipient uuid;
  notification_post_id uuid;
  notification_reply_id uuid;
  notification_story_reply_id uuid;
begin
  case tg_argv[0]
    when 'like' then
      actor := new.user_id;
      recipient := (select author_id from public.posts where id = new.post_id);
      notification_post_id := new.post_id;
    when 'follow' then
      actor := new.follower_id;
      recipient := new.followee_id;
    when 'reply' then
      actor := new.author_id;
      recipient := (select author_id from public.posts where id = new.post_id);
      notification_reply_id := new.id;
    when 'story_reply' then
      actor := new.sender_id;
      recipient := new.recipient_id;
      notification_story_reply_id := new.id;
  end case;

  if recipient is null or actor = recipient then
    return null;
  end if;

  -- Match the lock in check_follow_block and on_block, then take a fresh visibility snapshot.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    least(actor, recipient)::text || greatest(actor, recipient)::text, 0
  ));
  if private.blocked_between(actor, recipient) then
    return null;
  end if;

  insert into public.notifications (kind, actor_id, recipient_id, created_at, post_id, reply_id, story_reply_id)
  values (tg_argv[0], actor, recipient, new.created_at,
    notification_post_id, notification_reply_id, notification_story_reply_id)
  on conflict do nothing;
  return null;
end
$$;

create function private.notify_follow_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  follower uuid;
  followee uuid;
begin
  if tg_op = 'DELETE' then
    follower := old.follower_id;
    followee := old.followee_id;
    delete from public.notifications
    where kind = 'follow' and actor_id = follower and recipient_id = followee;
  else
    follower := new.follower_id;
    followee := new.followee_id;
  end if;

  -- A follow can also change the follower's existing Ikuti balik buttons.
  if not private.blocked_between(follower, followee) and exists (
    select 1 from public.notifications
    where kind = 'follow' and recipient_id = follower and actor_id = followee
  ) then
    perform private.invalidate_notifications(follower);
  end if;
  return null;
end
$$;

revoke execute on function private.record_notification(), private.notify_follow_change(),
  private.invalidate_notifications(uuid)
  from public, anon, authenticated;

create trigger likes_notify after insert on public.likes
  for each row execute function private.record_notification('like');
create trigger follows_notify after insert on public.follows
  for each row execute function private.record_notification('follow');
create trigger replies_notify after insert on public.replies
  for each row execute function private.record_notification('reply');
create trigger story_replies_notify after insert on public.story_replies
  for each row execute function private.record_notification('story_reply');
create trigger follows_notify_relationship after insert or delete on public.follows
  for each row execute function private.notify_follow_change();

insert into public.notifications (kind, actor_id, recipient_id, created_at, story_reply_id)
select 'story_reply', sender_id, recipient_id, created_at, id
from public.story_replies
on conflict do nothing;

create function private.notify_notification_changes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.invalidate_notifications(changed.recipient_id)
  from (
    select distinct n.recipient_id from changed_notifications n
    where not private.blocked_between(n.recipient_id, n.actor_id)
  ) changed;
  return null;
end
$$;

create trigger notifications_invalidate_insert after insert on public.notifications
  referencing new table as changed_notifications
  for each statement execute function private.notify_notification_changes();
create trigger notifications_invalidate_update after update on public.notifications
  referencing new table as changed_notifications
  for each statement execute function private.notify_notification_changes();
create trigger notifications_invalidate_delete after delete on public.notifications
  referencing old table as changed_notifications
  for each statement execute function private.notify_notification_changes();

create function private.notify_block_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  blocker uuid;
  blocked uuid;
begin
  if tg_op = 'INSERT' then
    blocker := new.blocker_id;
    blocked := new.blocked_id;
  else
    blocker := old.blocker_id;
    blocked := old.blocked_id;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    least(blocker, blocked)::text || greatest(blocker, blocked)::text, 0
  ));

  if not private.has_blocked(blocked, blocker) then
    perform private.invalidate_notifications(affected.recipient_id)
    from (
      select distinct n.recipient_id from public.notifications n
      where (n.recipient_id, n.actor_id) in ((blocker, blocked), (blocked, blocker))
    ) affected;
  end if;
  return null;
end
$$;

-- The alphabetical trigger order signals visibility before blocks_remove_follows deletes follows.
create trigger blocks_notify_visibility after insert or delete on public.blocks
  for each row execute function private.notify_block_change();

revoke execute on function private.notify_notification_changes(), private.notify_block_change()
  from public, anon, authenticated;

create function public.my_notifications(
  before_created_at timestamptz default null,
  before_id text default null
)
returns table (
  id text,
  kind text,
  "actorId" uuid,
  "actorUsername" text,
  "othersCount" integer,
  excerpt text,
  "postId" uuid,
  "createdAt" timestamptz,
  read boolean,
  "followingActor" boolean,
  "unreadEventIds" uuid[]
)
language sql
stable
security invoker
set search_path = ''
as $$
  with grouped as (
    select case when n.kind = 'like' then 'like:' || n.post_id::text else n.id::text end as display_id,
      (array_agg(n.id order by n.created_at desc, n.id desc))[1] as representative_id,
      (count(*) - 1)::integer as others_count,
      coalesce(array_agg(n.id order by n.created_at desc, n.id desc)
        filter (where n.read_at is null), '{}'::uuid[]) as unread_event_ids
    from public.notifications n
    where n.recipient_id = (select auth.uid())
    group by 1
  )
  select g.display_id, n.kind, n.actor_id, p.username, g.others_count,
    coalesce(left(r.text, 100), sr.text), coalesce(n.post_id, r.post_id), n.created_at,
    cardinality(g.unread_event_ids) = 0,
    n.kind = 'follow' and exists (
      select 1 from public.follows f where f.follower_id = n.recipient_id and f.followee_id = n.actor_id
    ),
    g.unread_event_ids
  from grouped g
  join public.notifications n on n.id = g.representative_id
  join public.profiles p on p.id = n.actor_id
  left join public.replies r on r.id = n.reply_id
  left join public.story_replies sr on sr.id = n.story_reply_id
  where (before_created_at is null and before_id is null)
    or (n.created_at, g.display_id) < (before_created_at, before_id)
  order by n.created_at desc, g.display_id desc
$$;

create function public.my_notification_unread_count()
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
  select count(distinct (n.kind, coalesce(n.post_id, n.id)))::integer
  from public.notifications n
  where n.recipient_id = (select auth.uid()) and n.read_at is null
$$;

create function public.mark_notifications_read(ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  recipient uuid := auth.uid();
begin
  if ids is null or array_ndims(ids) > 1 or array_position(ids, null) is not null then
    raise exception 'invalid_notification_ids' using errcode = '22023';
  end if;

  update public.notifications n
  set read_at = statement_timestamp()
  where n.id = any(ids) and n.recipient_id = recipient and n.read_at is null
    and not private.blocked_between(recipient, n.actor_id);
end
$$;

revoke execute on function public.my_notifications(timestamptz, text), public.my_notification_unread_count(),
  public.mark_notifications_read(uuid[]) from public, anon, authenticated;
grant execute on function public.my_notifications(timestamptz, text), public.my_notification_unread_count(),
  public.mark_notifications_read(uuid[]) to authenticated;
