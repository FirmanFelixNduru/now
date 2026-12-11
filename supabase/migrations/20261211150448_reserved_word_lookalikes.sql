-- Display names must not imitate the account labels with look-alike letters (owner decision).
-- Mirrors hasReservedWord in src/features/auth/validation.ts: keep both letter tables identical.
-- Only affects matching; the stored name is untouched. Order:
--   1. NFKD folds fullwidth and mathematical letters and splits off accents.
--   2. Accents and invisible characters are removed.
--   3. Cyrillic, Greek and other look-alikes become the Latin letter they imitate.
--   4. Spaces and punctuation are removed; letters of other scripts stay, so they cannot be
--      skipped over to form a reserved word.
create or replace function public.has_reserved_word(t text)
returns boolean
language sql
immutable
security definer
set search_path = ''
as $$
  select replace(
    lower(
      regexp_replace(
        translate(
          regexp_replace(
            normalize(t, NFKD),
            U&'[\0300-\036F\00AD\034F\200B-\200F\2060\FEFF]', '', 'g'
          ),
          'авгекмнорстухіјѕԁԛԝһӏѵАВЕКМНОРСТУХІЈЅԀԚԜҺӀѴαεικνορτυχΑΒΕΖΗΙΚΜΝΟΡΤΥΧıɑɡօո',
          'abrekmhopctyxijsdqwhlvabekmhopctyxijsdqwhivaeikvoptuxabezhikmnoptyxiagon'
        ),
        '[^[:alnum:]]', '', 'g'
      )
    ),
    'badminton', ''
  ) ~ '(coach|partner|admin|official|verified)'
$$;
