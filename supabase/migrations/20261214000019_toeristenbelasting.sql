-- Toeristenbelasting als aparte post in de boeking. Hoort bij de totale huursom
-- en dus bij het restant (de betaalregels volgen vanzelf uit restant).
-- Bestaande boekingen krijgen 0 en veranderen niet.
alter table public.boekingen
  add column if not exists toeristenbelasting numeric(10,2) not null default 0;
