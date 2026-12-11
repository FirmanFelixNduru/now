-- F1-3: profiles, private onboarding data, and RLS. Contract: docs/contracts/F1-3.md, section 3.

-- Mirrors hasReservedWord in src/features/auth/validation.ts.
-- "badminton" contains "admin", so it is removed before the check (owner decision).
create function public.has_reserved_word(t text)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $$
  select replace(lower(regexp_replace(t, '[^A-Za-z0-9]', '', 'g')), 'badminton', '')
    ~ '(coach|partner|admin|official|verified)'
$$;

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique
    check (username ~ '^[a-z0-9._]{3,30}$')
    check (username !~ '(^\.|\.$|\.\.)')
    check (not public.has_reserved_word(username)),
  display_name text not null
    check (char_length(display_name) between 1 and 50)
    -- btrim only strips spaces, so a name of tabs or newlines is rejected here.
    check (display_name ~ '\S')
    check (not public.has_reserved_word(display_name)),
  bio text check (bio is null or char_length(bio) between 1 and 150),
  created_at timestamptz not null default now()
);

-- Separate from profiles because every signed-in user can read profiles.
-- The code lists below: keep in sync with src/features/onboarding/data.ts
create table public.profile_private (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  age_range text check (
    age_range is null or age_range in ('13_17', '18_24', '25_34', '35_44', '45_plus')
  )
);

create table public.user_sports (
  user_id uuid references public.profiles (id) on delete cascade,
  sport text check (
    sport in ('running', 'gym', 'cycling', 'swimming', 'yoga', 'futsal', 'basketball',
      'badminton', 'hiking', 'calisthenics')
  ),
  primary key (user_id, sport)
);

create table public.user_goals (
  user_id uuid references public.profiles (id) on delete cascade,
  goal text check (
    goal in ('get_fitter', 'race_prep', 'build_muscle', 'move_daily', 'sleep_better',
      'reduce_stress')
  ),
  primary key (user_id, goal)
);

create table public.user_topics (
  user_id uuid references public.profiles (id) on delete cascade,
  topic text check (
    topic in ('marathon', 'strength', 'nutrition', 'recovery', 'mobility', 'training_programs')
  ),
  primary key (user_id, topic)
);

-- Clients only read. All writes go through the security definer functions below.
alter table public.profiles enable row level security;
alter table public.profile_private enable row level security;
alter table public.user_sports enable row level security;
alter table public.user_goals enable row level security;
alter table public.user_topics enable row level security;

revoke all on table public.profiles, public.profile_private, public.user_sports,
  public.user_goals, public.user_topics from anon, authenticated;
grant select on table public.profiles, public.profile_private, public.user_sports,
  public.user_goals, public.user_topics to authenticated;

create policy profiles_select_signed_in on public.profiles
  for select to authenticated using (true);

create policy user_sports_select_signed_in on public.user_sports
  for select to authenticated using (true);

create policy profile_private_select_own on public.profile_private
  for select to authenticated using (user_id = (select auth.uid()));

create policy user_goals_select_own on public.user_goals
  for select to authenticated using (user_id = (select auth.uid()));

create policy user_topics_select_own on public.user_topics
  for select to authenticated using (user_id = (select auth.uid()));

-- Only these two metadata keys are read; users can edit their metadata, so nothing else may trust it.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username, display_name)
  values (
    new.id,
    new.raw_user_meta_data ->> 'username',
    btrim(new.raw_user_meta_data ->> 'display_name')
  );
  return new;
end
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create function public.is_username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1 from public.profiles where username = lower(btrim(p_username))
  )
$$;

create function public.save_onboarding(
  p_bio text,
  p_age_range text,
  p_sports text[],
  p_goals text[],
  p_topics text[]
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception using errcode = '42501';
  end if;

  -- Runs first on purpose: the row lock serializes concurrent saves by the same user.
  update public.profiles set bio = nullif(btrim(p_bio), '') where id = v_user_id;

  insert into public.profile_private (user_id, age_range)
  values (v_user_id, p_age_range)
  on conflict (user_id) do update set age_range = excluded.age_range;

  -- unnest of a null array yields no rows, so null means "none".
  delete from public.user_sports where user_id = v_user_id;
  insert into public.user_sports (user_id, sport)
  select distinct v_user_id, code from unnest(p_sports) as code;

  delete from public.user_goals where user_id = v_user_id;
  insert into public.user_goals (user_id, goal)
  select distinct v_user_id, code from unnest(p_goals) as code;

  delete from public.user_topics where user_id = v_user_id;
  insert into public.user_topics (user_id, topic)
  select distinct v_user_id, code from unnest(p_topics) as code;
end
$$;

-- Functions are executable by everyone by default: revoke first, then grant what the app calls.
revoke execute on function public.has_reserved_word(text) from public, anon, authenticated;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.is_username_available(text) from public, anon, authenticated;
revoke execute on function public.save_onboarding(text, text, text[], text[], text[])
  from public, anon, authenticated;

grant execute on function public.is_username_available(text) to anon, authenticated;
grant execute on function public.save_onboarding(text, text, text[], text[], text[]) to authenticated;
