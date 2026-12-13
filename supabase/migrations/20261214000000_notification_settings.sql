create table public.notification_settings (
  user_id uuid not null references public.profiles (id) on delete cascade,
  category text not null check (category in ('like', 'follow', 'reply')),
  enabled boolean not null,
  primary key (user_id, category)
);

alter table public.notification_settings enable row level security;

revoke all on table public.notification_settings from public, anon, authenticated;
grant select on table public.notification_settings to authenticated;
grant insert (user_id, category, enabled) on table public.notification_settings to authenticated;
grant update (enabled) on table public.notification_settings to authenticated;

create policy notification_settings_select on public.notification_settings
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy notification_settings_insert on public.notification_settings
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy notification_settings_update on public.notification_settings
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function public.set_notification_setting(
  p_user_id uuid,
  p_category text,
  p_enabled boolean
)
returns table (category text, enabled boolean)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id <> v_uid then
    raise exception 'session_mismatch' using errcode = '42501';
  end if;
  if p_category is null
     or p_category not in ('like', 'follow', 'reply')
     or p_enabled is null then
    raise exception 'invalid_notification_setting' using errcode = '22023';
  end if;

  return query
  insert into public.notification_settings as ns (user_id, category, enabled)
  values (v_uid, p_category, p_enabled)
  on conflict on constraint notification_settings_pkey do update
    set enabled = excluded.enabled
  returning ns.category, ns.enabled;
end;
$$;

revoke all on function public.set_notification_setting(uuid, text, boolean) from public, anon, authenticated, service_role;
grant execute on function public.set_notification_setting(uuid, text, boolean) to authenticated;
