-- Historie van verhuur vóór de app (export "Boekingen" uit Micazu, Excel).
-- Alleen datums, status, aantallen en bedragen: geen namen of contactgegevens.
-- Wordt gebruikt voor het overzicht Bezetting. Een nieuwe export inlezen vervangt
-- de hele tabel (de export bevat altijd alle jaren).
--   status: Afgerond | Lopend | Geblokkeerd | Optie | Geannuleerd | Afgewezen
create table if not exists public.historie (
  id            bigint generated always as identity primary key,
  aankomst      date not null,
  vertrek       date not null,
  geboekt_op    date,
  status        text not null,
  huurprijs     numeric(10,2) not null default 0,  -- "Prijs vakantiehuis"
  bijkomend     numeric(10,2) not null default 0,  -- "Bijkomende kosten" (schoonmaak, linnen)
  volwassenen   integer not null default 0,
  kinderen      integer not null default 0,
  babys         integer not null default 0,
  huisdieren    integer not null default 0,
  ingelezen_op  timestamptz not null default now()
);

alter table public.historie enable row level security;

drop policy if exists "beheerders" on public.historie;
create policy "beheerders" on public.historie
  for all to authenticated using (public.is_beheerder()) with check (public.is_beheerder());
