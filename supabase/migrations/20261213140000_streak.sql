-- F5-2: the caller's own posting streak, computed from public.posts. Nothing is stored.
-- A day is a calendar day in Asia/Jakarta. The run ends today, or yesterday if today has no post yet.
-- shortcut: scans all own posts each call, add a cap or cached column if one account passes ~10k posts
create function public.my_streak()
returns table (days int, active_today boolean)
language sql
stable
security invoker
set search_path = ''
as $$
  with today as (select (now() at time zone 'Asia/Jakarta')::date as day),
  active as (
    select distinct (p.created_at at time zone 'Asia/Jakarta')::date as day
    from public.posts p
    where p.author_id = (select auth.uid())
  ),
  -- Consecutive days, newest first, share the same day + row_number.
  runs as (select day, day + (row_number() over (order by day desc))::int as run from active)
  select
    (select count(*)::int from runs
     where run = (select max(day) + 1 from runs)
       and (select max(day) from runs) >= (select day - 1 from today)),
    exists (select 1 from active where day = (select day from today));
$$;

revoke execute on function public.my_streak() from public, anon, authenticated;
grant execute on function public.my_streak() to authenticated;
