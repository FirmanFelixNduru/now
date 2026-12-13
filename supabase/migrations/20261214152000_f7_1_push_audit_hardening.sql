-- F7-1 audit hardening (forward-only):
-- 1. Acquire canonical advisory locks BEFORE UPDATE/INSERT in register_push_token + handle deadlock_detected in bounded loop.
-- 2. Fix ineffective current_user check in SECURITY DEFINER trigger prepare_push_token().
-- 3. Add claimed_at to private.push_outbox so purge_old_push_outbox() checks claim age, not created_at.

alter table private.push_outbox
  add column if not exists claimed_at timestamptz;

create or replace function private.prepare_push_token()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_role text := coalesce(pg_catalog.current_setting('role', true), '');
begin
  if v_uid is not null then
    new.user_id := v_uid;
  elsif v_role not in ('', 'none', 'postgres', 'supabase_admin')
        or session_user = 'authenticator' then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' then
    new.id := old.id;
    new.user_id := old.user_id;
    new.device_id := old.device_id;
    new.created_at := old.created_at;
  else
    new.created_at := clock_timestamp();
  end if;
  new.updated_at := clock_timestamp();

  -- Canonical lock order prevents deadlocks across concurrent registrations and shared-device reclaims.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('push_token_user:' || new.user_id::text, 0)
  );
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('push_token_val:' || new.token, 0)
  );

  -- Reclaim identical FCM tokens left behind by another account or old install on the same phone.
  delete from public.push_tokens pt
  where pt.token = new.token
    and not (pt.user_id = new.user_id and pt.device_id = new.device_id);

  -- Cap at 10 active device tokens per account; skip eviction when upserting an existing (user_id, device_id).
  if tg_op = 'INSERT' and not exists (
    select 1
    from public.push_tokens pt
    where pt.user_id = new.user_id
      and pt.device_id = new.device_id
  ) then
    delete from public.push_tokens
    where id in (
      select pt.id
      from public.push_tokens pt
      where pt.user_id = new.user_id
      order by pt.updated_at desc, pt.id desc
      offset 9
    );
  end if;

  return new;
end;
$$;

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

  -- Serialize per user and token value BEFORE acquiring any heap tuple lock in UPDATE/INSERT.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('push_token_user:' || v_uid::text, 0)
  );
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('push_token_val:' || p_token, 0)
  );

  for v_attempt in 1..3 loop
    begin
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

      insert into public.push_tokens as pt (user_id, device_id, platform, provider, token)
      values (v_uid, p_device_id, p_platform, p_provider, p_token)
      returning pt.device_id, pt.platform, pt.provider, pt.updated_at
      into v_device_id, v_platform, v_provider, v_updated_at;

      return query select v_device_id, v_platform, v_provider, v_updated_at;
      return;
    exception
      when unique_violation or deadlock_detected then
        if v_attempt = 3 then
          raise;
        end if;
    end;
  end loop;
end;
$$;

create or replace function private.claim_push_outbox(p_limit int default 50)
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
set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 100);
  v_rec record;
  v_username text;
  v_tokens text[];
  v_body text;
  v_data jsonb;
  v_reason text;
begin
  for v_rec in
    select
      o.id,
      o.notification_id,
      o.recipient_id,
      o.actor_id,
      o.kind,
      o.category,
      o.post_id,
      n.read_at
    from private.push_outbox o
    join public.notifications n on n.id = o.notification_id
    where o.status = 'pending'
      and o.next_attempt_at <= now()
    order by o.next_attempt_at asc, o.id asc
    limit v_limit
    for update of o skip locked
  loop
    v_reason := null;
    if v_rec.read_at is not null then
      v_reason := 'already_read';
    elsif private.blocked_between(v_rec.actor_id, v_rec.recipient_id) then
      v_reason := 'blocked';
    elsif exists (
      select 1
      from public.notification_settings ns
      where ns.user_id = v_rec.recipient_id
        and ns.category = v_rec.category
        and ns.enabled = false
    ) then
      v_reason := 'disabled_by_setting';
    elsif v_rec.kind in ('like', 'reply')
      and not exists (select 1 from public.posts po where po.id = v_rec.post_id) then
      v_reason := 'target_missing';
    end if;

    if v_reason is null then
      select p.username into v_username
      from public.profiles p
      where p.id = v_rec.actor_id;

      if v_username is null then
        v_reason := 'actor_missing';
      end if;
    end if;

    if v_reason is null then
      select coalesce(array_agg(t.token order by t.updated_at desc, t.id desc), '{}'::text[])
      into v_tokens
      from public.push_tokens t
      where t.user_id = v_rec.recipient_id;

      if cardinality(v_tokens) = 0 then
        v_reason := 'no_tokens';
      end if;
    end if;

    if v_reason is not null then
      update private.push_outbox
      set status = 'canceled',
          claimed_at = null,
          last_error = v_reason
      where id = v_rec.id;
      continue;
    end if;

    case v_rec.kind
      when 'like' then
        v_body := v_username || ' menyukai utasmu.';
        v_data := jsonb_build_object(
          'v', '1',
          'kind', 'like',
          'target', 'post',
          'postId', v_rec.post_id::text
        );
      when 'follow' then
        v_body := v_username || ' mulai mengikutimu.';
        v_data := jsonb_build_object(
          'v', '1',
          'kind', 'follow',
          'target', 'user',
          'username', v_username
        );
      when 'reply' then
        v_body := v_username || ' membalas utasmu.';
        v_data := jsonb_build_object(
          'v', '1',
          'kind', 'reply',
          'target', 'post',
          'postId', v_rec.post_id::text
        );
      when 'story_reply' then
        v_body := v_username || ' membalas story-mu.';
        v_data := jsonb_build_object(
          'v', '1',
          'kind', 'story_reply',
          'target', 'notifications'
        );
    end case;

    update private.push_outbox
    set status = 'processing',
        attempts = attempts + 1,
        claimed_at = now(),
        last_error = null
    where id = v_rec.id;

    outbox_id := v_rec.id;
    kind := v_rec.kind;
    title := 'now';
    body := v_body;
    data_json := v_data;
    tokens := v_tokens;
    return next;
  end loop;
end;
$$;

create or replace function private.complete_push_outbox(
  p_outbox_id bigint,
  p_result text,
  p_error text default null,
  p_invalid_tokens text[] default '{}'::text[]
)
returns boolean
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_updated integer := 0;
  v_err text := case when p_error is null then null else left(p_error, 120) end;
begin
  if p_outbox_id is null or p_result is null or p_result not in ('sent', 'retry', 'dead') then
    raise exception 'invalid_push_completion' using errcode = '22023';
  end if;

  if p_invalid_tokens is not null and cardinality(p_invalid_tokens) > 0 then
    delete from public.push_tokens pt
    where pt.token = any(p_invalid_tokens);
  end if;

  if p_result = 'sent' then
    update private.push_outbox
    set status = 'sent',
        sent_at = now(),
        claimed_at = null,
        last_error = null
    where id = p_outbox_id
      and status = 'processing';
  elsif p_result = 'retry' then
    update private.push_outbox
    set status = case when attempts >= 3 then 'dead' else 'pending' end,
        claimed_at = null,
        next_attempt_at = case
          when attempts >= 3 then next_attempt_at
          when attempts = 1 then now() + interval '1 minute'
          else now() + interval '5 minutes'
        end,
        last_error = v_err
    where id = p_outbox_id
      and status = 'processing';
  else
    update private.push_outbox
    set status = 'dead',
        claimed_at = null,
        last_error = v_err
    where id = p_outbox_id
      and status = 'processing';
  end if;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

create or replace function private.purge_old_push_outbox(
  p_older_than interval default interval '7 days'
)
returns integer
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_deleted integer := 0;
begin
  -- Recover stale processing rows (>15 min since claimed_at) back to pending or dead.
  update private.push_outbox
  set status = case when attempts >= 3 then 'dead' else 'pending' end,
      claimed_at = null,
      next_attempt_at = now(),
      last_error = 'worker_timeout'
  where status = 'processing'
    and coalesce(claimed_at, created_at) < now() - interval '15 minutes';

  delete from private.push_outbox
  where status in ('sent', 'canceled', 'dead')
    and created_at < now() - coalesce(p_older_than, interval '7 days');
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
