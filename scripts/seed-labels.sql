-- LOCAL demo labels for the accounts made by `npm run db:seed`. Clients can never write
-- account_labels, so this runs as postgres inside the local container (`npm run db:labels`).
-- Additive and idempotent. bima.lift stays unlabelled on purpose.
insert into public.account_labels (user_id, label)
select p.id, v.label
from public.profiles p
join (values
  ('raka.run', 'coach'),
  ('sari.yoga', 'coach'),
  ('sari.yoga', 'partner'),
  ('maya.swim', 'partner')
) v(username, label) on p.username = v.username
on conflict do nothing;

select p.username, l.label
from public.account_labels l
join public.profiles p on p.id = l.user_id
where p.username in ('raka.run', 'sari.yoga', 'bima.lift', 'maya.swim')
order by 1, 2;
