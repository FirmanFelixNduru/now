-- F3-5 fix: a resend of an already stored (sender, client_key) must end in 23505, which the client
-- reads as "sent", even when the sender is at the rate limit.
-- Same body as before plus the "not exists" test. Grants and trigger are kept by "create or replace".
create or replace function private.prepare_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.sender_id := auth.uid();
  new.created_at := now();
  -- The insert policy runs before the CHECK, so a message to yourself would surface as 42501 without this.
  if new.recipient_id = new.sender_id then
    raise exception 'message_self' using errcode = '23514';
  end if;

  -- One message at a time per sender, so parallel requests cannot pass the limits.
  perform pg_advisory_xact_lock(hashtextextended(new.sender_id::text, 0));
  if not exists (
    select 1 from public.messages
    where sender_id = new.sender_id and client_key = new.client_key
  ) and ((
    select count(*) from public.messages
    where sender_id = new.sender_id and created_at > now() - interval '60 seconds'
  ) >= 30 or (
    select count(*) from public.messages
    where sender_id = new.sender_id and created_at > now() - interval '24 hours'
  ) >= 500) then
    raise exception 'message_limit' using errcode = '54000';
  end if;
  return new;
end
$$;
