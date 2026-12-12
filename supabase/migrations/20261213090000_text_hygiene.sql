-- F5-1 security fix: text hygiene for display names, achievements and bios, and more reserved word
-- look-alikes. The same rules are mirrored in the client; keep them identical.

-- Same order as 20261211150448, with two additions:
--   * Lunate sigma is mapped before NFKD, which would otherwise turn it into an ordinary sigma.
--   * Hangul fillers count as letters, so they are removed with the other invisible characters.
-- The letter table adds Latin small capitals and Cherokee letters.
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
            normalize(translate(t, U&'\03F2\03F9', 'cc'), NFKD),
            U&'[\0300-\036F\00AD\034F\115F\1160\200B-\200F\2060\3164\FEFF\FFA0]', '', 'g'
          ),
          'авгекмнорстухіјѕԁԛԝһӏѵАВЕКМНОРСТУХІЈЅԀԚԜҺӀѴαεικνορτυχΑΒΕΖΗΙΚΜΝΟΡΤΥΧıɑɡօոᴀᴃᴄᴅᴆᴇᴊᴋᴌᴍᴎᴏᴑᴘᴙᴛᴜᴠᴡᴢʀʜɪꞮɴʟʏʙɢꜰᎠᎡᎢᎥᎩᎪᎫᎬᎳᎷᎻᎽᏀᏂᏃᏏᏒᏔᏕᏙᏚᏞᏟᏢᏦᏧᏳᏴꭰꭱꭲꭵꭹꭺꭻꭼꮃꮇꮋꮍꮐꮒꮓꮟꮢꮤꮥꮩꮪꮮꮯꮲꮶꮷᏻᏼ',
          'abrekmhopctyxijsdqwhlvabekmhopctyxijsdqwhivaeikvoptuxabezhikmnoptyxiagonabcddejklmnooprtuvwzrhiinlybgfdrtiyajewmhyghzbrwsvslcpkdgbdrtiyajewmhyghzbrwsvslcpkdgb'
        ),
        '[^[:alnum:]]', '', 'g'
      )
    ),
    'badminton', ''
  ) ~ '(coach|partner|admin|official|verified)'
$$;

-- A one-line label: no control or bidi characters, and at least one character that shows.
-- The second list is whitespace plus invisible characters; ZWJ stays legal inside emoji.
create function public.is_visible_line(t text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select t !~ U&'[\0001-\001F\007F-\009F\061C\200E\200F\202A-\202E\2066-\2069]'
    and t ~ U&'[^\0009-\000D\0020\0085\00A0\00AD\034F\115F\1160\1680\180E\2000-\200F\2028\2029\202F\205F\2060-\2064\2800\3000\3164\FEFF\FFA0]'
$$;

-- NOT VALID: existing rows are not scanned; every new or updated row is checked.
alter table public.profiles add constraint profiles_display_name_visible
  check (public.is_visible_line(display_name)) not valid;
alter table public.achievements add constraint achievements_title_visible
  check (public.is_visible_line(title)) not valid;
alter table public.profiles add constraint profiles_bio_no_bidi
  check (bio !~ U&'[\061C\200E\200F\202A-\202E\2066-\2069]') not valid;

-- Covers every bio write path. Bidi controls are deliberately not trimmed, so the check above
-- rejects them wherever they are.
create function public.clean_profile_bio()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  -- Whitespace and invisible characters.
  c_blank constant text := U&'\0009-\000D\0020\0085\00A0\00AD\034F\115F\1160\1680\180E\2000-\200D\2028\2029\202F\205F\2060-\2064\2800\3000\3164\FEFF\FFA0';
begin
  -- Every kind of line break becomes a line feed, so none can slip past the collapse below.
  new.bio := regexp_replace(new.bio, U&'\000D\000A|[\000B-\000D\0085\2028\2029]', E'\n', 'g');
  new.bio := regexp_replace(new.bio, '^[' || c_blank || ']+|[' || c_blank || ']+$', '', 'g');
  -- Three or more line breaks, with only blanks between them, become two.
  new.bio := regexp_replace(
    new.bio,
    U&'\000A([\0009\0020\00A0\00AD\034F\115F\1160\1680\180E\2000-\200D\202F\205F\2060-\2064\2800\3000\3164\FEFF\FFA0]*\000A){2,}',
    E'\n\n',
    'g'
  );
  new.bio := nullif(new.bio, '');
  return new;
end
$$;

create trigger clean_profile_bio
  before insert or update of bio on public.profiles
  for each row execute function public.clean_profile_bio();

revoke execute on function public.is_visible_line(text) from public, anon, authenticated;
revoke execute on function public.clean_profile_bio() from public, anon, authenticated;
