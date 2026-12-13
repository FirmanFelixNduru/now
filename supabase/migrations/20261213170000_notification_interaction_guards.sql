create function private.check_notification_interaction_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  actor uuid;
  recipient uuid;
begin
  if tg_table_name = 'story_replies' then
    actor := new.sender_id;
    recipient := new.recipient_id;
  else
    if tg_table_name = 'likes' then
      actor := new.user_id;
    else
      actor := new.author_id;
    end if;
    select p.author_id into recipient from public.posts p where p.id = new.post_id;
  end if;

  if actor is null or recipient is null or actor = recipient then
    return new;
  end if;

  -- Match check_follow_block and on_block, then recheck after a concurrent block can commit.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    least(actor, recipient)::text || greatest(actor, recipient)::text, 0
  ));
  if private.blocked_between(actor, recipient) then
    raise exception 'new row violates row-level security policy for table "%"', tg_table_name
      using errcode = '42501';
  end if;
  return new;
end
$$;

revoke execute on function private.check_notification_interaction_block()
  from public, anon, authenticated, service_role;

create trigger likes_validate_block before insert on public.likes
  for each row execute function private.check_notification_interaction_block();
create trigger replies_validate_block before insert on public.replies
  for each row execute function private.check_notification_interaction_block();
-- PostgreSQL runs same-event triggers by name, so story_replies_recipient runs first.
create trigger story_replies_validate_block before insert on public.story_replies
  for each row execute function private.check_notification_interaction_block();

create function public.set_following_for_session(expected_user_id uuid, target_user_id uuid, following boolean)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if expected_user_id is null or expected_user_id is distinct from auth.uid() then
    raise exception 'session_mismatch' using errcode = '42501';
  end if;
  if target_user_id is null or following is null then
    raise exception 'invalid_follow_request' using errcode = '22023';
  end if;

  if following then
    insert into public.follows (followee_id) values (target_user_id)
    on conflict (follower_id, followee_id) do nothing;
  else
    delete from public.follows
    where follower_id = expected_user_id and followee_id = target_user_id;
  end if;
end
$$;

create function public.set_blocking_for_session(expected_user_id uuid, target_user_id uuid, blocking boolean)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if expected_user_id is null or expected_user_id is distinct from auth.uid() then
    raise exception 'session_mismatch' using errcode = '42501';
  end if;
  if target_user_id is null or blocking is null then
    raise exception 'invalid_block_request' using errcode = '22023';
  end if;

  if blocking then
    insert into public.blocks (blocked_id) values (target_user_id)
    on conflict (blocker_id, blocked_id) do nothing;
  else
    delete from public.blocks
    where blocker_id = expected_user_id and blocked_id = target_user_id;
  end if;
end
$$;

revoke execute on function public.set_following_for_session(uuid, uuid, boolean),
  public.set_blocking_for_session(uuid, uuid, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_following_for_session(uuid, uuid, boolean),
  public.set_blocking_for_session(uuid, uuid, boolean) to authenticated;
