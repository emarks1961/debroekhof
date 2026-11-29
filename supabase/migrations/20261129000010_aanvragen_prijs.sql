-- Huurprijs en last-minute korting zoals de website ze berekende, zodat
-- Nieuwe boeking ze vanuit een aanvraag kan invullen.
alter table public.aanvragen
  add column if not exists bruto_huurprijs numeric,
  add column if not exists lastminute_korting numeric;
