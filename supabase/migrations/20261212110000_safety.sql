-- F3-4: account labels (admin only), blocks, reports. Contract: docs/contracts/F3-4.md, section 3.

-- Tables. Labels, report status and report ownership are never written by clients.
create table public.account_labels (
  user_id uuid not null references public.profiles (id) on delete cascade,
  label text not null check (label in ('coach', 'partner')),
  created_at timestamptz not null default now(),
  primary key (user_id, label)
);

create table public.blocks (
  blocker_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

-- No foreign key on target_id: a report outlives the content that was taken down.
create table public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid default auth.uid() references public.profiles (id) on delete set null,
  target_kind text not null check (target_kind in ('post', 'reply', 'story')),
  target_id uuid not null,
  target_user_id uuid references public.profiles (id) on delete set null,
  reason text not null check (
    reason in ('not_sport', 'spam', 'harassment', 'sexual', 'dangerous', 'other')
  ),
  status text not null default 'open' check (status in ('open', 'actioned', 'dismissed')),
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  check (reporter_id <> target_user_id)
);

create index blocks_blocked_idx on public.blocks (blocked_id);
create unique index reports_once_key on public.reports (reporter_id, target_kind, target_id);
create index reports_reporter_idx on public.reports (reporter_id, created_at);
create index reports_target_user_idx on public.reports (target_user_id);

-- Functions. Definer is needed because the blocked side cannot read the blocks row.
create or replace function private.blocked_between(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.blocks
    where (blocker_id = a and blocked_id = b) or (blocker_id = b and blocked_id = a)
  )
$$;

create function private.has_blocked(blocker uuid, blocked uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.blocks where blocker_id = blocker and blocked_id = blocked
  )
$$;

-- Unblocking does not bring the follows back.
create function private.on_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.follows
  where (follower_id = new.blocker_id and followee_id = new.blocked_id)
    or (follower_id = new.blocked_id and followee_id = new.blocker_id);
  return null;
end
$$;

create function private.prepare_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- The insert policy runs before the CHECK, so an unknown kind would surface as 42501 without this.
  if new.target_kind not in ('post', 'reply', 'story') then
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

create trigger blocks_remove_follows after insert on public.blocks
  for each row execute function private.on_block();
create trigger reports_prepare before insert on public.reports
  for each row execute function private.prepare_report();

revoke execute on function private.has_blocked(uuid, uuid) from public, anon, authenticated;
revoke execute on function private.on_block() from public, anon, authenticated;
revoke execute on function private.prepare_report() from public, anon, authenticated;
-- Called from policies only; the private schema is not exposed by the API.
grant execute on function private.has_blocked(uuid, uuid) to authenticated;

-- RLS and grants
alter table public.account_labels enable row level security;
alter table public.blocks enable row level security;
alter table public.reports enable row level security;

revoke all on table public.account_labels, public.blocks, public.reports from anon, authenticated;
grant select on table public.account_labels, public.blocks to authenticated;
grant insert (blocked_id) on public.blocks to authenticated;
grant delete on table public.blocks to authenticated;
grant insert (target_kind, target_id, reason) on public.reports to authenticated;

create policy account_labels_select on public.account_labels for select to authenticated
  using (not private.has_blocked(user_id, (select auth.uid())));

create policy blocks_select on public.blocks for select to authenticated
  using (blocker_id = (select auth.uid()));
create policy blocks_insert on public.blocks for insert to authenticated
  with check (blocker_id = (select auth.uid()));
create policy blocks_delete on public.blocks for delete to authenticated
  using (blocker_id = (select auth.uid()));

-- Subqueries run with the caller's RLS: hidden content and missing content both fail with 42501.
create policy reports_insert on public.reports for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and case target_kind
      when 'post' then exists (select 1 from public.posts p where p.id = target_id)
      when 'reply' then exists (select 1 from public.replies r where r.id = target_id)
      when 'story' then exists (select 1 from public.stories s where s.id = target_id)
      else false
    end
  );

-- Block enforcement on tables that did not call private.blocked_between before.
drop policy story_replies_select on public.story_replies;
create policy story_replies_select on public.story_replies for select to authenticated
  using (
    (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()))
    and not private.blocked_between(sender_id, recipient_id)
  );

drop policy profiles_select_signed_in on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or not private.has_blocked(id, (select auth.uid())));

drop policy user_sports_select_signed_in on public.user_sports;
create policy user_sports_select on public.user_sports for select to authenticated
  using (not private.has_blocked(user_id, (select auth.uid())));

-- Views: same columns as before, author_labels appended. Replacing keeps the grants, but
-- security_invoker must be repeated or it is lost.
create or replace view public.post_list with (security_invoker = true) as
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
  ) as following_author,
  coalesce(
    (select array_agg(al.label order by al.label) from public.account_labels al
      where al.user_id = p.author_id),
    '{}'
  ) as author_labels
from public.posts p
join public.profiles pr on pr.id = p.author_id;

create or replace view public.story_list with (security_invoker = true) as
select
  s.*,
  pr.username as author_username,
  (
    s.author_id = (select auth.uid())
    or exists (
      select 1 from public.story_views v
      where v.story_id = s.id and v.viewer_id = (select auth.uid())
    )
  ) as seen_by_me,
  coalesce(
    (select array_agg(al.label order by al.label) from public.account_labels al
      where al.user_id = s.author_id),
    '{}'
  ) as author_labels
from public.stories s
join public.profiles pr on pr.id = s.author_id;

-- For the admin in Studio (role postgres) only; not reachable through the API.
create view private.report_queue as
select
  r.id,
  r.target_kind,
  r.target_id,
  r.reason,
  r.created_at,
  reporter.username as reporter_username,
  owner.username as target_username,
  coalesce(p.text, rp.text, s.text) as text,
  coalesce(p.media_path, s.media_path) as media_path,
  coalesce(p.thumb_path, s.thumb_path) as thumb_path,
  count(*) over (partition by r.target_kind, r.target_id) as report_count
from public.reports r
left join public.profiles reporter on reporter.id = r.reporter_id
left join public.profiles owner on owner.id = r.target_user_id
left join public.posts p on r.target_kind = 'post' and p.id = r.target_id
left join public.replies rp on r.target_kind = 'reply' and rp.id = r.target_id
left join public.stories s on r.target_kind = 'story' and s.id = r.target_id
where r.status = 'open'
order by report_count desc, r.created_at;

revoke all on table private.report_queue from public, anon, authenticated;
