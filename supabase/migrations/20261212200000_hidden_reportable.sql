-- F3-5, owner decision: the inbox shows an "unavailable conversation" row when the sender blocked
-- first, and the recipient can report from it. For each account that blocked the caller and that the
-- caller has not blocked (those are in received_reportable), return the id of the last message received
-- from it. Ids only: no peer, time or content.
create function public.hidden_reportable()
returns table (message_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (m.sender_id) m.id
  from public.blocks b
  join public.messages m on m.sender_id = b.blocker_id and m.recipient_id = b.blocked_id
  where b.blocked_id = (select auth.uid())
    and not private.has_blocked((select auth.uid()), b.blocker_id)
  order by m.sender_id, m.created_at desc, m.id desc
$$;

revoke execute on function public.hidden_reportable() from public, anon, authenticated;
grant execute on function public.hidden_reportable() to authenticated;
