-- F3-4 audit fix: a follow and a block inserted at the same time could both commit, because neither
-- transaction sees the other's uncommitted row. Both sides now take the same lock for the pair; the
-- statement after the lock reads a fresh snapshot (READ COMMITTED).

create or replace function private.on_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(
    least(new.blocker_id, new.blocked_id)::text || greatest(new.blocker_id, new.blocked_id)::text, 0
  ));
  delete from public.follows
  where (follower_id = new.blocker_id and followee_id = new.blocked_id)
    or (follower_id = new.blocked_id and followee_id = new.blocker_id);
  return null;
end
$$;

create function private.check_follow_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(
    least(new.follower_id, new.followee_id)::text || greatest(new.follower_id, new.followee_id)::text, 0
  ));
  -- Same code as the follows_insert policy, which cannot see a block committed during the wait.
  if private.blocked_between(new.follower_id, new.followee_id) then
    raise exception 'follow_blocked' using errcode = '42501';
  end if;
  return new;
end
$$;

revoke execute on function private.check_follow_block() from public, anon, authenticated;

create trigger follows_check_block before insert on public.follows
  for each row execute function private.check_follow_block();
