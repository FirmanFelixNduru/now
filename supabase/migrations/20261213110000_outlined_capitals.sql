-- F5-1: Unicode 16 outlined capitals (U+1CCD6 to U+1CCEF) look like A to Z but are newer than the
-- database's normalization tables, so they are mapped by hand. The client already rejects them.
-- Otherwise the same function as in 20261213090000.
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
