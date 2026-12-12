-- F4-1: profile cards, name search and picks. Contract: docs/contracts/F4-1.md, section 2.
-- Everything runs as the caller, so the existing RLS (including blocks) applies unchanged.

create view public.profile_card with (security_invoker = true) as
select
  p.id,
  p.username,
  p.display_name,
  p.bio,
  coalesce(
    (select array_agg(l.label order by l.label) from public.account_labels l where l.user_id = p.id),
    '{}'
  ) as labels,
  coalesce(
    (select array_agg(s.sport order by s.sport) from public.user_sports s where s.user_id = p.id),
    '{}'
  ) as sports,
  exists (
    select 1 from public.follows f
    where f.follower_id = (select auth.uid()) and f.followee_id = p.id
  ) as followed_by_me,
  exists (
    select 1 from public.blocks b
    where b.blocker_id = (select auth.uid()) and b.blocked_id = p.id
  ) as blocked_by_me
from public.profiles p;

revoke all on table public.profile_card from anon, authenticated;
grant select on table public.profile_card to authenticated;

-- %, _ and \ in the query are escaped, so they match only themselves.
-- shortcut: seq scan on profiles, add pg_trgm GIN on username/display_name when profiles exceed ~10k
create function public.search_profiles(p_query text)
returns setof public.profile_card
language sql
stable
security invoker
set search_path = ''
as $$
  with input as (
    select btrim(regexp_replace(btrim(p_query), '^@', '')) as q
  ),
  term as (
    select q, replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') as esc
    from input
    -- A null query fails this test too.
    where char_length(q) between 2 and 50
  )
  select c.*
  from term t
  join public.profile_card c
    on c.username ilike '%' || t.esc || '%' escape '\'
    or c.display_name ilike '%' || t.esc || '%' escape '\'
  where c.id <> (select auth.uid())
  order by
    c.username = lower(t.q) desc,
    c.username ilike t.esc || '%' escape '\' desc,
    c.display_name ilike t.esc || '%' escape '\' desc,
    c.username
  limit 20
$$;

create function public.profile_picks()
returns setof public.profile_card
language sql
stable
security invoker
set search_path = ''
as $$
  select c.*
  from public.profile_card c
  join public.profiles p on p.id = c.id
  where c.id <> (select auth.uid()) and not c.blocked_by_me
  order by cardinality(c.labels) > 0 desc, p.created_at desc, c.username
  limit 9
$$;

revoke execute on function public.search_profiles(text) from public, anon, authenticated;
revoke execute on function public.profile_picks() from public, anon, authenticated;
grant execute on function public.search_profiles(text) to authenticated;
grant execute on function public.profile_picks() to authenticated;
