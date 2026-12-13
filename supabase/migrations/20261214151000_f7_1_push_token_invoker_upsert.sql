-- F7-1 forward fix: keep register_push_token SECURITY INVOKER without granting SELECT on token.
-- Avoids ON CONFLICT DO UPDATE reading excluded.token, which PostgreSQL checks against SELECT privilege.

create or replace function public.register_push_token(
  p_user_id uuid,
  p_device_id uuid,
  p_platform text,
  p_provider text,
  p_token text
)
returns table (device_id uuid, platform text, provider text, updated_at timestamptz)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_device_id uuid;
  v_platform text;
  v_provider text;
  v_updated_at timestamptz;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id <> v_uid then
    raise exception 'session_mismatch' using errcode = '42501';
  end if;
  if p_device_id is null
     or p_platform is null
     or p_platform not in ('android', 'ios')
     or p_provider is null
     or p_provider not in ('fcm')
     or p_token is null
     or char_length(p_token) not between 32 and 512
     or p_token !~ '^[A-Za-z0-9_.:-]+$' then
    raise exception 'invalid_push_token' using errcode = '22023';
  end if;

  loop
    update public.push_tokens pt
    set platform = p_platform,
        provider = p_provider,
        token = p_token
    where pt.user_id = v_uid
      and pt.device_id = p_device_id
    returning pt.device_id, pt.platform, pt.provider, pt.updated_at
    into v_device_id, v_platform, v_provider, v_updated_at;

    if found then
      return query select v_device_id, v_platform, v_provider, v_updated_at;
      return;
    end if;

    begin
      insert into public.push_tokens as pt (user_id, device_id, platform, provider, token)
      values (v_uid, p_device_id, p_platform, p_provider, p_token)
      returning pt.device_id, pt.platform, pt.provider, pt.updated_at
      into v_device_id, v_platform, v_provider, v_updated_at;

      return query select v_device_id, v_platform, v_provider, v_updated_at;
      return;
    exception
      when unique_violation then
        -- Concurrent insert for the same (user_id, device_id): retry UPDATE once.
    end;
  end loop;
end;
$$;
