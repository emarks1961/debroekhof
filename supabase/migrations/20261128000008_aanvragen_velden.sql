-- Aanvragen vanaf de website: zelfde velden als "Nieuwe boeking" in de beheerapp.
alter table public.aanvragen
  add column if not exists aanhef        text check (aanhef is null or aanhef in ('heer', 'mevrouw')),
  add column if not exists voornaam      text,
  add column if not exists achternaam    text,
  add column if not exists adres         text,
  add column if not exists postcode      text,
  add column if not exists plaats        text,
  add column if not exists land          text,
  add column if not exists huisdieren    integer not null default 0 check (huisdieren between 0 and 5),
  add column if not exists bedlinnen     integer not null default 0 check (bedlinnen between 0 and 12),
  add column if not exists keukenlinnen  integer not null default 0 check (keukenlinnen between 0 and 12),
  add column if not exists kinderbed     boolean not null default false;

-- Oude aanvragen: huisdier ja/nee → aantal
update public.aanvragen set huisdieren = 1 where huisdier and huisdieren = 0;
