-- F3-5, owner decision: the recipient can still report a message they received when a block exists in
-- either direction. The content itself stays hidden.

-- Same body as before; only the "message" lookup changes. It runs as definer (blocks do not apply) and
-- resolves the sender only for the recipient, so target_user_id stays null for everyone else.
create or replace function private.prepare_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The insert policy runs before the CHECK, so an unknown kind would surface as 42501 without this.
  if new.target_kind not in ('post', 'reply', 'story', 'message') then
    raise exception 'report_kind' using errcode = '23514';
  end if;

  new.reporter_id := auth.uid();
  new.status := 'open';
  new.handled_at := null;
  -- Unknown content leaves this null; the insert policy then rejects the row.
  new.target_user_id := case new.target_kind
    when 'post' then (select author_id from public.posts where id = new.target_id)
    when 'reply' then (select author_id from public.replies where id = new.target_id)
    when 'story' then (select author_id from public.stories where id = new.target_id)
    when 'message' then (
      select sender_id from public.messages where id = new.target_id and recipient_id = auth.uid()
    )
  end;

  -- One report at a time per reporter, so parallel requests cannot pass the daily limit.
  perform pg_advisory_xact_lock(hashtextextended(new.reporter_id::text, 0));
  if (
    select count(*) from public.reports
    where reporter_id = new.reporter_id and created_at > now() - interval '24 hours'
  ) >= 20 then
    raise exception 'report_limit' using errcode = '54000';
  end if;
  return new;
end
$$;

drop policy reports_insert on public.reports;
create policy reports_insert on public.reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and case target_kind
      when 'post' then exists (select 1 from public.posts p where p.id = target_id)
      when 'reply' then exists (select 1 from public.replies r where r.id = target_id)
      when 'story' then exists (select 1 from public.stories s where s.id = target_id)
      -- Clients cannot write target_user_id; the trigger sets it only for the recipient.
      when 'message' then target_user_id is not null
      else false
    end
  );

-- For each account the caller has blocked: the id of the last message received from it, so it can
-- still be reported. Ids only. Accounts that only blocked the caller are not listed.
create function public.received_reportable()
returns table (peer_id uuid, message_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct on (m.sender_id) m.sender_id, m.id
  from public.blocks b
  join public.messages m on m.sender_id = b.blocked_id and m.recipient_id = b.blocker_id
  where b.blocker_id = (select auth.uid())
  order by m.sender_id, m.created_at desc, m.id desc
$$;

revoke execute on function public.received_reportable() from public, anon, authenticated;
grant execute on function public.received_reportable() to authenticated;
