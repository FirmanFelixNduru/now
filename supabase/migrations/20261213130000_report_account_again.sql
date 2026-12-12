-- F5-1 (owner decision): an account can be reported again once the earlier report has been handled,
-- because a profile can change at any time. Content reports stay one per reporter and target.
-- The daily limit still counts every report.
drop index public.reports_once_key;
create unique index reports_once_key on public.reports (reporter_id, target_kind, target_id)
  where status = 'open' or target_kind <> 'profile';
