-- F7-1-AUTO-PUSH: Automatic 100%-free push delivery via pg_net + pg_cron + service_role RPC wrappers.
-- Contract: docs/contracts/F7-1-auto-push.md
-- Forward-only migration: keeps the 12 authenticated SECURITY DEFINER functions unchanged.

create extension if not exists pg_net;
create extension if not exists pg_cron;

-- 1. service_role-only RPC wrappers for Edge Function access over PostgREST (never executable by anon/authenticated).
create or replace function public.service_claim_push_outbox(p_limit int default 50)
returns table (
  outbox_id bigint,
  kind text,
  title text,
  body text,
  data_json jsonb,
  tokens text[]
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if coalesce(pg_catalog.current_setting('role', true), '') <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return query select * from private.claim_push_outbox(p_limit);
end;
$$;

create or replace function public.service_complete_push_outbox(
  p_outbox_id bigint,
  p_result text,
  p_error text default null,
  p_invalid_tokens text[] default '{}'::text[]
)
returns boolean
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if coalesce(pg_catalog.current_setting('role', true), '') <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return private.complete_push_outbox(p_outbox_id, p_result, p_error, p_invalid_tokens);
end;
$$;

create or replace function public.service_purge_push_outbox(
  p_older_than interval default interval '7 days'
)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if coalesce(pg_catalog.current_setting('role', true), '') <> 'service_role'
     and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return private.purge_old_push_outbox(p_older_than);
end;
$$;

revoke all on function public.service_claim_push_outbox(int)
  from public, anon, authenticated, service_role;
revoke all on function public.service_complete_push_outbox(bigint, text, text, text[])
  from public, anon, authenticated, service_role;
revoke all on function public.service_purge_push_outbox(interval)
  from public, anon, authenticated, service_role;

grant execute on function public.service_claim_push_outbox(int) to service_role;
grant execute on function public.service_complete_push_outbox(bigint, text, text, text[]) to service_role;
grant execute on function public.service_purge_push_outbox(interval) to service_role;

-- 2. Non-blocking instant worker trigger via pg_net (zero-op in local/test when Vault secrets are absent).
create or replace function private.notify_push_worker()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  begin
    select ds.decrypted_secret into v_url
    from vault.decrypted_secrets ds
    where ds.name = 'push_dispatch_url'
    limit 1;

    select ds.decrypted_secret into v_secret
    from vault.decrypted_secrets ds
    where ds.name = 'push_dispatch_secret'
    limit 1;

    if v_url is null
       or v_secret is null
       or char_length(v_secret) < 32
       or v_url !~ '^https://[a-z0-9]{10,40}\.supabase\.co/functions/v1/push-dispatch$' then
      return null;
    end if;

    perform net.http_post(
      url := v_url,
      body := '{}'::jsonb,
      params := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-push-dispatch-secret', v_secret
      ),
      timeout_milliseconds := 15000
    );
  exception
    when others then
      -- Never fail user like/follow/reply transactions on HTTP or Vault errors.
      null;
  end;

  return null;
end;
$$;

revoke all on function private.notify_push_worker()
  from public, anon, authenticated, service_role;

drop trigger if exists push_outbox_notify_worker on private.push_outbox;
create trigger push_outbox_notify_worker
  after insert on private.push_outbox
  for each row execute function private.notify_push_worker();

-- 3. Periodic sweep & retry dispatcher (only invokes Edge Function when due rows exist).
create or replace function private.dispatch_due_push_outbox()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
begin
  begin
    perform private.purge_old_push_outbox(interval '7 days');

    if not exists (
      select 1
      from private.push_outbox o
      where o.status = 'pending'
        and o.next_attempt_at <= now()
    ) then
      return;
    end if;

    select ds.decrypted_secret into v_url
    from vault.decrypted_secrets ds
    where ds.name = 'push_dispatch_url'
    limit 1;

    select ds.decrypted_secret into v_secret
    from vault.decrypted_secrets ds
    where ds.name = 'push_dispatch_secret'
    limit 1;

    if v_url is null
       or v_secret is null
       or char_length(v_secret) < 32
       or v_url !~ '^https://[a-z0-9]{10,40}\.supabase\.co/functions/v1/push-dispatch$' then
      return;
    end if;

    perform net.http_post(
      url := v_url,
      body := '{}'::jsonb,
      params := '{}'::jsonb,
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-push-dispatch-secret', v_secret
      ),
      timeout_milliseconds := 15000
    );
  exception
    when others then
      null;
  end;
end;
$$;

revoke all on function private.dispatch_due_push_outbox()
  from public, anon, authenticated, service_role;

do $$
begin
  if exists (select 1 from cron.job where jobname = 'push_outbox_dispatch_due') then
    perform cron.unschedule('push_outbox_dispatch_due');
  end if;

  perform cron.schedule(
    'push_outbox_dispatch_due',
    '* * * * *',
    'select private.dispatch_due_push_outbox();'
  );
end;
$$;
