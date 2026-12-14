-- Extra adressen voor de nieuwsbrief (bijv. ingelezen uit een oude gastenlijst).
-- Worden samengevoegd met de oud-gasten uit de boekingen; afmeldingen gaan altijd voor.
create table if not exists public.nieuwsbrief_abonnees (
  email        text primary key check (email = lower(trim(email))),
  voornaam     text not null default '',
  achternaam   text not null default '',
  bron         text not null default '',
  toegevoegd_op timestamptz not null default now()
);
alter table public.nieuwsbrief_abonnees enable row level security;
drop policy if exists "beheerders" on public.nieuwsbrief_abonnees;
create policy "beheerders" on public.nieuwsbrief_abonnees
  for all to authenticated using (public.is_beheerder()) with check (public.is_beheerder());
