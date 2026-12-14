-- ═══════════════════════════════════════════════════════════════════════
-- Nieuwsbrieven aan oud-gasten (rubriek Nieuwsbrieven in de beheerapp)
--
--   nieuwsbrief_artikelen   losse artikelen; met opnemen = true staan ze klaar
--                           voor de volgende nieuwsbrief, na versturen hangen ze
--                           aan die nieuwsbrief (nieuwsbrief_id)
--   nieuwsbrieven           verstuurde nieuwsbrieven (archief), met de mail zoals
--                           hij is verstuurd
--   nieuwsbrief_afmeldingen e-mailadressen die zich hebben afgemeld
--   bucket nieuwsbrief      foto's bij artikelen (openbaar: ze staan in de mail)
-- ═══════════════════════════════════════════════════════════════════════

create table if not exists public.nieuwsbrieven (
  id                uuid primary key default gen_random_uuid(),
  onderwerp         text not null,
  inleiding         text,
  html              text,
  verzonden_op      timestamptz,
  verzonden_door    text,
  aantal_ontvangers integer not null default 0,
  aantal_mislukt    integer not null default 0,
  ontvangers        jsonb not null default '[]'::jsonb,
  aangemaakt_op     timestamptz not null default now()
);

create table if not exists public.nieuwsbrief_artikelen (
  id             uuid primary key default gen_random_uuid(),
  titel          text not null,
  auteur         text,
  samenvatting   text,
  inhoud         text,
  foto_pad       text,
  opnemen        boolean not null default false,
  volgorde       integer not null default 1,
  nieuwsbrief_id uuid references public.nieuwsbrieven(id) on delete set null,
  aangemaakt_op  timestamptz not null default now(),
  gewijzigd_op   timestamptz not null default now()
);
create index if not exists nieuwsbrief_artikelen_brief on public.nieuwsbrief_artikelen(nieuwsbrief_id);

create table if not exists public.nieuwsbrief_afmeldingen (
  email       text primary key,
  afgemeld_op timestamptz not null default now(),
  bron        text
);

alter table public.nieuwsbrieven           enable row level security;
alter table public.nieuwsbrief_artikelen   enable row level security;
alter table public.nieuwsbrief_afmeldingen enable row level security;

drop policy if exists "beheerders nieuwsbrieven" on public.nieuwsbrieven;
create policy "beheerders nieuwsbrieven" on public.nieuwsbrieven
  for all to authenticated using (public.is_beheerder()) with check (public.is_beheerder());
drop policy if exists "beheerders nieuwsbrief_artikelen" on public.nieuwsbrief_artikelen;
create policy "beheerders nieuwsbrief_artikelen" on public.nieuwsbrief_artikelen
  for all to authenticated using (public.is_beheerder()) with check (public.is_beheerder());
drop policy if exists "beheerders nieuwsbrief_afmeldingen" on public.nieuwsbrief_afmeldingen;
create policy "beheerders nieuwsbrief_afmeldingen" on public.nieuwsbrief_afmeldingen
  for all to authenticated using (public.is_beheerder()) with check (public.is_beheerder());

-- Foto's bij artikelen (openbaar leesbaar, alleen beheerders schrijven)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('nieuwsbrief', 'nieuwsbrief', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "beheerders uploaden nieuwsbrief" on storage.objects;
create policy "beheerders uploaden nieuwsbrief" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'nieuwsbrief' and public.is_beheerder());
drop policy if exists "beheerders wijzigen nieuwsbrief" on storage.objects;
create policy "beheerders wijzigen nieuwsbrief" on storage.objects
  for update to authenticated
  using (bucket_id = 'nieuwsbrief' and public.is_beheerder());
drop policy if exists "beheerders verwijderen nieuwsbrief" on storage.objects;
create policy "beheerders verwijderen nieuwsbrief" on storage.objects
  for delete to authenticated
  using (bucket_id = 'nieuwsbrief' and public.is_beheerder());
