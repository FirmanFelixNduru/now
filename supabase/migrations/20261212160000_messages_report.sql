-- F3-5: report a private message. Contract: docs/contracts/F3-5.md, section 4.
-- Only the recipient can report; a message hidden by a block cannot be reported.

alter table public.reports drop constraint reports_target_kind_check;
alter table public.reports add constraint reports_target_kind_check
  check (target_kind in ('post', 'reply', 'story', 'message'));

-- Same body as before plus the "message" kind. Grants are kept by "create or replace".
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
    when 'message' then (select sender_id from public.messages where id = new.target_id)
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

-- Subqueries run with the caller's RLS: hidden content and missing content both fail with 42501.
drop policy reports_insert on public.reports;
create policy reports_insert on public.reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and case target_kind
      when 'post' then exists (select 1 from public.posts p where p.id = target_id)
      when 'reply' then exists (select 1 from public.replies r where r.id = target_id)
      when 'story' then exists (select 1 from public.stories s where s.id = target_id)
      when 'message' then exists (
        select 1 from public.messages m
        where m.id = target_id and m.recipient_id = (select auth.uid())
      )
      else false
    end
  );

-- Same columns as before. For kind "message" the files are in the "dm" bucket, not "media".
create or replace view private.report_queue as
select
  r.id,
  r.target_kind,
  r.target_id,
  r.reason,
  r.created_at,
  reporter.username as reporter_username,
  owner.username as target_username,
  coalesce(p.text, rp.text, s.text, m.text) as text,
  coalesce(p.media_path, s.media_path, m.media_path) as media_path,
  coalesce(p.thumb_path, s.thumb_path, m.thumb_path) as thumb_path,
  count(*) over (partition by r.target_kind, r.target_id) as report_count
from public.reports r
left join public.profiles reporter on reporter.id = r.reporter_id
left join public.profiles owner on owner.id = r.target_user_id
left join public.posts p on r.target_kind = 'post' and p.id = r.target_id
left join public.replies rp on r.target_kind = 'reply' and rp.id = r.target_id
left join public.stories s on r.target_kind = 'story' and s.id = r.target_id
left join public.messages m on r.target_kind = 'message' and m.id = r.target_id
where r.status = 'open'
order by report_count desc, r.created_at;
