-- F5-1 security re-check: more characters that render as nothing, control characters in bios, and
-- modifier letters that could split a reserved word. The client mirrors these rules.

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
            normalize(translate(t, U&'\03F2\03F9\+01CCD6\+01CCD7\+01CCD8\+01CCD9\+01CCDA\+01CCDB\+01CCDC\+01CCDD\+01CCDE\+01CCDF\+01CCE0\+01CCE1\+01CCE2\+01CCE3\+01CCE4\+01CCE5\+01CCE6\+01CCE7\+01CCE8\+01CCE9\+01CCEA\+01CCEB\+01CCEC\+01CCED\+01CCEE\+01CCEF', 'ccabcdefghijklmnopqrstuvwxyz'), NFKD),
            U&'[\0300-\036F\00AD\034F\115F\1160\200B-\200F\2060\3164\FEFF\FFA0\02B0-\02FF\0640\07FA\A788]', '', 'g'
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

create or replace function public.is_visible_line(t text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select t !~ U&'[\0001-\001F\007F-\009F\061C\200E\200F\202A-\202E\2066-\2069]'
    and t ~ U&'[^\0009-\000D\0020\0085\00A0\00AD\034F\115F\1160\1680\180E\2000-\200F\2028\2029\202F\205F\2060-\2064\2800\3000\3164\FEFF\FFA0\17B4\17B5\180B-\180F\206A-\206F\FE00-\FE0F\FFF0-\FFFB\+01BCA0-\+01BCA3\+01D173-\+01D17A\+0E0000-\+0E0FFF]'
$$;

create or replace function public.clean_profile_bio()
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
    U&'\000A([\0009\0020\00A0\00AD\034F\115F\1160\1680\180E\2000-\200D\202F\205F\2060-\2064\2800\3000\3164\FEFF\FFA0\17B4\17B5\180B-\180F\206A-\206F\FE00-\FE0F\FFF0-\FFFB\+01BCA0-\+01BCA3\+01D173-\+01D17A\+0E0000-\+0E0FFF]*\000A){2,}',
    E'\n\n',
    'g'
  );
  -- Nothing that shows is left. Variation selectors are not trimmed above, as emoji end with them.
  if new.bio !~ (U&'[^\000A\0001-\0008\000E-\001F\007F-\009F\061C\200E\200F\202A-\202E\2066-\2069\0009\0020\00A0\00AD\034F\115F\1160\1680\180E\2000-\200D\202F\205F\2060-\2064\2800\3000\3164\FEFF\FFA0\17B4\17B5\180B-\180F\206A-\206F\FE00-\FE0F\FFF0-\FFFB\+01BCA0-\+01BCA3\+01D173-\+01D17A\+0E0000-\+0E0FFF]') then
    new.bio := null;
  end if;
  return new;
end
$$;

-- Line breaks are already normalised by the trigger; tab stays allowed.
alter table public.profiles drop constraint profiles_bio_no_bidi;
alter table public.profiles add constraint profiles_bio_no_bidi
  check (bio !~ U&'[\0001-\0008\000E-\001F\007F-\009F\061C\200E\200F\202A-\202E\2066-\2069]') not valid;
