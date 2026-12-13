create table public.health_daily (
  user_id uuid not null references public.profiles(id) on delete cascade,
  day date not null,
  steps int not null check (steps between 0 and 200000),
  calories int not null check (calories between 0 and 25000),
  exercise_minutes int not null check (exercise_minutes between 0 and 1440),
  exercise_sessions int not null check (exercise_sessions between 0 and 50),
  synced_at timestamptz not null default now(),
  primary key (user_id, day),
  check ((exercise_minutes = 0) = (exercise_sessions = 0))
);
alter table public.health_daily enable row level security;
revoke all on public.health_daily from public, anon, authenticated, service_role;
grant select on public.health_daily to authenticated;
create policy health_daily_read_own on public.health_daily for select to authenticated
  using (user_id = (select auth.uid()));

create table private.health_consents (
  user_id uuid not null references public.profiles(id) on delete cascade,
  id uuid not null,
  active boolean not null,
  revision int not null default 1,
  primary key (user_id, id)
);
alter table private.health_consents enable row level security;
revoke all on private.health_consents from public, anon, authenticated, service_role;

create table private.health_erases (
  user_id uuid not null references public.profiles(id) on delete cascade,
  id uuid not null,
  primary key (user_id, id)
);
alter table private.health_erases enable row level security;
revoke all on private.health_erases from public, anon, authenticated, service_role;

create function public.health_access(
  expected_user_id uuid, connection_id uuid, action text,
  expected_revision int default null, daily jsonb default null, operation_id uuid default null
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := auth.uid();
  current_revision int;
  today date;
begin
  if caller is null or caller is distinct from expected_user_id then
    raise exception 'session_mismatch' using errcode = '42501';
  end if;
  if action is null or action not in ('connect', 'lease', 'sync', 'disconnect', 'erase')
      or (connection_id is null and action <> 'erase')
      or ((action = 'erase') <> (operation_id is not null)) then
    raise exception 'invalid_health_request' using errcode = '22023';
  end if;

  -- A single account row fences writes against revocation, erasure and account deletion.
  perform 1 from public.profiles where id = caller for update;
  if not found then
    raise exception 'health_account_unavailable' using errcode = '42501';
  end if;

  if action in ('disconnect', 'erase') then
    if action = 'erase' then
      insert into private.health_erases (user_id, id) values (caller, operation_id)
      on conflict do nothing;
      if not found then
        return null;
      end if;
    end if;
    if connection_id is not null then
      insert into private.health_consents (user_id, id, active)
      values (caller, connection_id, false)
      on conflict (user_id, id) do update set active = false;
    end if;
    if action = 'erase' then
      update private.health_consents set revision = revision + 1
      where user_id = caller and active;
      delete from public.health_daily where user_id = caller;
    end if;
    return null;
  end if;

  if action = 'connect' then
    insert into private.health_consents (user_id, id, active)
    values (caller, connection_id, true) on conflict (user_id, id) do nothing;
  end if;
  select c.revision into current_revision
  from private.health_consents c
  where c.user_id = caller and c.id = connection_id and c.active;
  if current_revision is null or (action = 'sync' and expected_revision is distinct from current_revision) then
    raise exception 'stale_health_consent' using errcode = '42501';
  end if;
  if action <> 'sync' then
    return current_revision;
  end if;

  if jsonb_typeof(daily) is distinct from 'array' then
    raise exception 'invalid_health_batch' using errcode = '22023';
  end if;
  if jsonb_array_length(daily) not between 1 and 7 then
    raise exception 'invalid_health_batch' using errcode = '22023';
  end if;
  today := (clock_timestamp() at time zone 'Asia/Jakarta')::date;
  if exists (select 1 from jsonb_to_recordset(daily) as r(day date)
             where r.day is null or r.day not between today - 6 and today) then
    raise exception 'invalid_health_day' using errcode = '23514';
  end if;
  insert into public.health_daily (user_id, day, steps, calories, exercise_minutes, exercise_sessions)
  select caller, r.day, r.steps, r.calories, r.exercise_minutes, r.exercise_sessions
  from jsonb_to_recordset(daily) as r(day date, steps int, calories int, exercise_minutes int, exercise_sessions int)
  on conflict (user_id, day) do update set
    steps = excluded.steps,
    calories = excluded.calories,
    exercise_minutes = excluded.exercise_minutes,
    exercise_sessions = excluded.exercise_sessions,
    synced_at = clock_timestamp();
  return current_revision;
end
$$;
revoke execute on function public.health_access(uuid, uuid, text, int, jsonb, uuid) from public, anon, authenticated, service_role;
grant execute on function public.health_access(uuid, uuid, text, int, jsonb, uuid) to authenticated;

create or replace function public.my_streak()
returns table (days int, active_today boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with today as (select (now() at time zone 'Asia/Jakarta')::date as day),
  active as (
    select (p.created_at at time zone 'Asia/Jakarta')::date as day
    from public.posts p where p.author_id = (select auth.uid())
    union
    select (s.created_at at time zone 'Asia/Jakarta')::date
    from public.stories s where s.author_id = (select auth.uid())
    union
    select h.day from public.health_daily h
    where h.user_id = (select auth.uid()) and h.exercise_sessions > 0 and h.exercise_minutes > 0
  ),
  runs as (select day, day + (row_number() over (order by day desc))::int as run from active)
  select
    (select count(*)::int from runs
     where run = (select max(day) + 1 from runs)
       and (select max(day) from runs) >= (select day - 1 from today)),
    exists (select 1 from active where day = (select day from today));
$$;

create function public.my_streak(expected_user_id uuid)
returns table (days int, active_today boolean)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if expected_user_id is null or expected_user_id is distinct from auth.uid() then
    raise exception 'session_mismatch' using errcode = '42501';
  end if;
  return query select * from public.my_streak();
end
$$;
revoke execute on function public.my_streak(uuid) from public, anon, authenticated, service_role;
grant execute on function public.my_streak(uuid) to authenticated;
