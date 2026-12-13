-- F7-1: Push token registry, privacy-safe push outbox, and internal dispatch helpers.
-- Contract: docs/contracts/F7-1.md, section 2.
-- Forward-only migration: keeps the 12 authenticated SECURITY DEFINER functions unchanged.

create table public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  device_id uuid not null,
  platform text not null check (platform in ('android', 'ios')),
  provider text not null check (provider in ('fcm')),
  token text not null check (
    char_length(token) between 32 and 512
    and token ~ '^[A-Za-z0-9_.:-]+$'
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_tokens_user_device_key unique (user_id, device_id),
  constraint push_tokens_token_key unique (token)
);

create index push_tokens_user_updated_idx
  on public.push_tokens (user_id, updated_at asc, id asc);

alter table public.push_tokens enable row level security;

revoke all on table public.push_tokens from public, anon, authenticated, service_role;
-- Clients can never SELECT raw device push tokens back from the server.
grant select (id, user_id, device_id, platform, provider, created_at, updated_at)
  on table public.push_tokens to authenticated;
grant insert (user_id, device_id, platform, provider, token)
  on table public.push_tokens to authenticated;
grant update (platform, provider, token)
  on table public.push_tokens to authenticated;
grant delete on table public.push_tokens to authenticated;

create policy push_tokens_select_own on public.push_tokens
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy push_tokens_insert_own on public.push_tokens
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy push_tokens_update_own on public.push_tokens
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy push_tokens_delete_own on public.push_tokens
  for delete to authenticated
  using (user_id = (select auth.uid()));

create function private.prepare_push_token()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is not null then
    new.user_id := v_uid;
  elsif current_user not in ('postgres', 'supabase_admin') then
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

revoke all on function private.prepare_push_token() from public, anon, authenticated, service_role;

create trigger push_tokens_prepare
  before insert or update on public.push_tokens
  for each row execute function private.prepare_push_token();

create function public.register_push_token(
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

  return query
  insert into public.push_tokens as pt (user_id, device_id, platform, provider, token)
  values (v_uid, p_device_id, p_platform, p_provider, p_token)
  on conflict on constraint push_tokens_user_device_key do update
    set platform = excluded.platform,
        provider = excluded.provider,
        token = excluded.token
  returning pt.device_id, pt.platform, pt.provider, pt.updated_at;
end;
$$;

create function public.revoke_push_token(
  p_user_id uuid,
  p_device_id uuid
)
returns boolean
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_removed integer := 0;
begin
  if v_uid is null then
    raise exception 'unauthenticated' using errcode = '42501';
  end if;
  if p_user_id is null or p_user_id <> v_uid then
    raise exception 'session_mismatch' using errcode = '42501';
  end if;
  if p_device_id is null then
    raise exception 'invalid_push_token' using errcode = '22023';
  end if;

  delete from public.push_tokens pt
  where pt.user_id = v_uid
    and pt.device_id = p_device_id;
  get diagnostics v_removed = row_count;
  return v_removed > 0;
end;
$$;

revoke all on function public.register_push_token(uuid, uuid, text, text, text)
  from public, anon, authenticated, service_role;
revoke all on function public.revoke_push_token(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.register_push_token(uuid, uuid, text, text, text) to authenticated;
grant execute on function public.revoke_push_token(uuid, uuid) to authenticated;

-- Internal delivery queue (private schema, never exposed via PostgREST).
create table private.push_outbox (
  id bigint generated always as identity primary key,
  notification_id uuid not null unique references public.notifications (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('like', 'follow', 'reply', 'story_reply')),
  category text not null check (category in ('like', 'follow', 'reply')),
  post_id uuid,
  status text not null default 'pending' check (status in ('pending', 'processing', 'sent', 'canceled', 'dead')),
  attempts smallint not null default 0 check (attempts between 0 and 5),
  next_attempt_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 120),
  check (actor_id <> recipient_id),
  check (
    (kind = 'like' and category = 'like' and post_id is not null)
    or (kind = 'follow' and category = 'follow' and post_id is null)
    or (kind = 'reply' and category = 'reply' and post_id is not null)
    or (kind = 'story_reply' and category = 'reply' and post_id is null)
  )
);

create index push_outbox_due_idx
  on private.push_outbox (next_attempt_at asc, id asc)
  where status = 'pending';

create index push_outbox_pair_pending_idx
  on private.push_outbox (recipient_id, actor_id)
  where status in ('pending', 'processing');

alter table private.push_outbox enable row level security;
revoke all on table private.push_outbox from public, anon, authenticated, service_role;
revoke all on sequence private.push_outbox_id_seq from public, anon, authenticated, service_role;

create function private.enqueue_push_outbox()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_category text;
  v_post_id uuid;
begin
  if new.actor_id = new.recipient_id then
    return null;
  end if;
  if private.blocked_between(new.actor_id, new.recipient_id) then
    return null;
  end if;

  case new.kind
    when 'like' then
      v_category := 'like';
      v_post_id := new.post_id;
    when 'follow' then
      v_category := 'follow';
      v_post_id := null;
    when 'reply' then
      v_category := 'reply';
      select r.post_id into v_post_id from public.replies r where r.id = new.reply_id;
      if v_post_id is null then
        return null;
      end if;
    when 'story_reply' then
      v_category := 'reply';
      v_post_id := null;
    else
      return null;
  end case;

  -- Respect F6-2 notification settings (missing row means default enabled = true).
  if exists (
    select 1
    from public.notification_settings ns
    where ns.user_id = new.recipient_id
      and ns.category = v_category
      and ns.enabled = false
  ) then
    return null;
  end if;

  -- Only queue push work when the recipient has at least one active device token.
  if not exists (
    select 1
    from public.push_tokens pt
    where pt.user_id = new.recipient_id
  ) then
    return null;
  end if;

  insert into private.push_outbox (
    notification_id,
    recipient_id,
    actor_id,
    kind,
    category,
    post_id
  )
  values (
    new.id,
    new.recipient_id,
    new.actor_id,
    new.kind,
    v_category,
    v_post_id
  )
  on conflict (notification_id) do nothing;

  return null;
end;
$$;

create function private.cancel_push_outbox_on_block()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from private.push_outbox o
  where o.status = 'pending'
    and (o.recipient_id, o.actor_id) in (
      (new.blocker_id, new.blocked_id),
      (new.blocked_id, new.blocker_id)
    );
  return null;
end;
$$;

revoke all on function private.enqueue_push_outbox(), private.cancel_push_outbox_on_block()
  from public, anon, authenticated, service_role;

create trigger notifications_enqueue_push
  after insert on public.notifications
  for each row execute function private.enqueue_push_outbox();

create trigger blocks_cancel_push_outbox
  after insert on public.blocks
  for each row execute function private.cancel_push_outbox_on_block();

-- Read-only aggregate inspection for local --dry-run (never exposes tokens, UIDs, or usernames).
create function private.preview_push_outbox(p_limit int default 100)
returns table (
  pending_count integer,
  eligible_count integer,
  stale_count integer,
  target_token_count integer
)
language sql
stable
set search_path = ''
as $$
  with candidates as (
    select
      o.id,
      o.recipient_id,
      o.actor_id,
      o.kind,
      o.category,
      o.post_id,
      n.read_at,
      p.username as actor_username,
      (
        select count(*)::integer
        from public.push_tokens pt
        where pt.user_id = o.recipient_id
      ) as token_count
    from private.push_outbox o
    join public.notifications n on n.id = o.notification_id
    left join public.profiles p on p.id = o.actor_id
    where o.status = 'pending'
      and o.next_attempt_at <= now()
    order by o.next_attempt_at asc, o.id asc
    limit least(greatest(coalesce(p_limit, 100), 1), 500)
  ),
  evaluated as (
    select
      c.id,
      c.token_count,
      (
        c.read_at is null
        and c.actor_username is not null
        and c.token_count > 0
        and not private.blocked_between(c.actor_id, c.recipient_id)
        and not exists (
          select 1
          from public.notification_settings ns
          where ns.user_id = c.recipient_id
            and ns.category = c.category
            and ns.enabled = false
        )
        and (
          c.kind not in ('like', 'reply')
          or exists (select 1 from public.posts po where po.id = c.post_id)
        )
      ) as eligible
    from candidates c
  )
  select
    count(*)::integer as pending_count,
    count(*) filter (where eligible)::integer as eligible_count,
    count(*) filter (where not eligible)::integer as stale_count,
    coalesce(sum(token_count) filter (where eligible), 0)::integer as target_token_count
  from evaluated;
$$;

-- Claims due items with SKIP LOCKED, re-verifying block, F6-2 preference, unread state, and tokens.
-- Payloads are strictly privacy-minimized: never include private reply or story-reply text.
create function private.claim_push_outbox(p_limit int default 50)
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

create function private.complete_push_outbox(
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
        last_error = null
    where id = p_outbox_id
      and status = 'processing';
  elsif p_result = 'retry' then
    update private.push_outbox
    set status = case when attempts >= 3 then 'dead' else 'pending' end,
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
        last_error = v_err
    where id = p_outbox_id
      and status = 'processing';
  end if;

  get diagnostics v_updated = row_count;
  return v_updated > 0;
end;
$$;

create function private.purge_old_push_outbox(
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
  -- Recover stale processing rows (>15 min) back to pending or dead.
  update private.push_outbox
  set status = case when attempts >= 3 then 'dead' else 'pending' end,
      next_attempt_at = now(),
      last_error = 'worker_timeout'
  where status = 'processing'
    and created_at < now() - interval '15 minutes';

  delete from private.push_outbox
  where status in ('sent', 'canceled', 'dead')
    and created_at < now() - coalesce(p_older_than, interval '7 days');
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function private.preview_push_outbox(int),
  private.claim_push_outbox(int),
  private.complete_push_outbox(bigint, text, text, text[]),
  private.purge_old_push_outbox(interval)
  from public, anon, authenticated, service_role;
