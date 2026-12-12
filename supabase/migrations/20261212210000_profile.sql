-- F5-1: achievements, profile editing, posts of one account, account reports.
-- Contract: docs/contracts/F5-1.md, section 2.

-- Order is the position; there is no created_at.
create table public.achievements (
  user_id uuid not null references public.profiles (id) on delete cascade,
  position smallint not null check (position between 0 and 9),
  title text not null check (char_length(title) between 1 and 80 and title ~ '\S'),
  primary key (user_id, position)
);

-- Clients only read. All writes go through update_profile.
alter table public.achievements enable row level security;
revoke all on table public.achievements from anon, authenticated;
grant select on table public.achievements to authenticated;

-- A block in either direction hides them.
create policy achievements_select on public.achievements for select to authenticated
  using (not private.blocked_between((select auth.uid()), user_id));

-- The only write path for a profile. Any failure rolls back the whole save.
create function public.update_profile(
  p_display_name text,
  p_bio text,
  p_sports text[],
  p_achievements text[]
)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception using errcode = '42501';
  end if;
  if cardinality(p_achievements) > 10 then
    raise exception 'achievement_limit' using errcode = '23514';
  end if;

  -- Runs first on purpose: the row lock serializes concurrent saves by the same user.
  update public.profiles
  set display_name = btrim(p_display_name), bio = nullif(btrim(p_bio), '')
  where id = v_user_id;

  -- unnest of a null array yields no rows, so null means "none".
  delete from public.user_sports where user_id = v_user_id;
  insert into public.user_sports (user_id, sport)
  select distinct v_user_id, code from unnest(p_sports) as code;

  delete from public.achievements where user_id = v_user_id;
  insert into public.achievements (user_id, position, title)
  select v_user_id, a.ord - 1, btrim(a.title)
  from unnest(p_achievements) with ordinality as a (title, ord);
end
$$;

-- Invoker: the posts policy applies, so a block in either direction returns no rows.
create function public.profile_posts(
  p_author uuid,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns setof public.post_list
language sql
stable
security invoker
set search_path = ''
as $$
  select * from public.post_list
  where author_id = p_author
    -- A half cursor returns nothing.
    and num_nulls(p_before_created_at, p_before_id) <> 1
    and (p_before_created_at is null or (created_at, id) < (p_before_created_at, p_before_id))
  order by created_at desc, id desc
  limit 20
$$;

revoke execute on function public.update_profile(text, text, text[], text[])
  from public, anon, authenticated;
revoke execute on function public.profile_posts(uuid, timestamptz, uuid)
  from public, anon, authenticated;
grant execute on function public.update_profile(text, text, text[], text[]) to authenticated;
grant execute on function public.profile_posts(uuid, timestamptz, uuid) to authenticated;

-- Account reports.
alter table public.reports drop constraint reports_target_kind_check;
alter table public.reports add constraint reports_target_kind_check
  check (target_kind in ('post', 'reply', 'story', 'message', 'profile'));

-- Same body as 20261212190000, plus the "profile" kind.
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
      -- Caller's RLS: an account that blocked the reporter is not visible.
      when 'profile' then exists (select 1 from public.profiles p where p.id = target_id)
      else false
    end
  );
