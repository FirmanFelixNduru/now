-- F3-4: with a mutual block the blocker must still read the name of someone they blocked, so they can
-- unblock. has_blocked(a, b) means "a blocked b". Only profiles changes; content stays hidden both ways.
alter policy profiles_select on public.profiles
  using (
    id = (select auth.uid())
    or not private.has_blocked(id, (select auth.uid()))
    or private.has_blocked((select auth.uid()), id)
  );
