-- F5-1: evidence snapshot for account reports. Contract: docs/contracts/F5-1.md, section 2.4.
-- A reported profile can be edited right after the report, so the server keeps what it said then.
-- Clients have no privilege on this column: they can only insert target_kind, target_id and reason.
alter table public.reports add column snapshot jsonb;

-- Same body as 20261212210000, plus the snapshot.
create or replace function private.prepare_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The insert policy runs before the CHECK, so an unknown kind would surface as 42501 without this.
  if new.target_kind not in ('post', 'reply', 'story', 'message', 'profile') then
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
    when 'profile' then (select id from public.profiles where id = new.target_id)
  end;
  -- Always assigned, so a supplied value never survives. Null for every other kind.
  new.snapshot := case when new.target_kind = 'profile' then (
    select jsonb_build_object(
      'display_name', p.display_name,
      'bio', p.bio,
      'achievements', to_jsonb(array(
        select a.title from public.achievements a where a.user_id = p.id order by a.position
      )),
      'sports', to_jsonb(array(
        select s.sport from public.user_sports s where s.user_id = p.id order by s.sport
      ))
    )
    from public.profiles p
    where p.id = new.target_id
  ) end;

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

-- Same as 20261212160000, with snapshot appended.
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
  count(*) over (partition by r.target_kind, r.target_id) as report_count,
  r.snapshot
from public.reports r
left join public.profiles reporter on reporter.id = r.reporter_id
left join public.profiles owner on owner.id = r.target_user_id
left join public.posts p on r.target_kind = 'post' and p.id = r.target_id
left join public.replies rp on r.target_kind = 'reply' and rp.id = r.target_id
left join public.stories s on r.target_kind = 'story' and s.id = r.target_id
left join public.messages m on r.target_kind = 'message' and m.id = r.target_id
where r.status = 'open'
order by report_count desc, r.created_at;
