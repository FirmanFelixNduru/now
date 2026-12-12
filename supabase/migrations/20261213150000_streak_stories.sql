-- F5-2 (owner decision): stories count towards the streak, also after they expire.
-- Definer is needed because stories_select hides expired rows even from their author. The function
-- takes no argument and reads only the caller's own rows.
-- A day is a calendar day in Asia/Jakarta. The run ends today, or yesterday if today has nothing yet.
-- Story rows must not be deleted by a future clean-up, or past days stop counting.
-- shortcut: scans all own posts and stories each call, add a cap or cached column if one account
-- passes ~10k of them
create or replace function public.my_streak()
returns table (days int, active_today boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with today as (select (now() at time zone 'Asia/Jakarta')::date as day),
  mine as (
    select p.created_at from public.posts p where p.author_id = (select auth.uid())
    union all
    select s.created_at from public.stories s where s.author_id = (select auth.uid())
  ),
  active as (select distinct (created_at at time zone 'Asia/Jakarta')::date as day from mine),
  -- Consecutive days, newest first, share the same day + row_number.
  runs as (select day, day + (row_number() over (order by day desc))::int as run from active)
  select
    (select count(*)::int from runs
     where run = (select max(day) + 1 from runs)
       and (select max(day) from runs) >= (select day - 1 from today)),
    exists (select 1 from active where day = (select day from today));
$$;
