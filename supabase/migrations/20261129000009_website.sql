-- Inhoud van de openbare website (www.debroekhof.nl), te bewerken in de
-- beheerapp onder "Website". Eén rij per onderdeel (kop, huis, tarieven, ...);
-- wat hier niet staat, komt uit website/inhoud-standaard.json.
-- Iedereen mag lezen (de website wordt ermee gebouwd), alleen beheerders schrijven.

create table if not exists public.website_inhoud (
  sleutel        text primary key,
  waarde         jsonb not null,
  gewijzigd_op   timestamptz not null default now(),
  gewijzigd_door text
);

alter table public.website_inhoud enable row level security;

drop policy if exists "iedereen leest website" on public.website_inhoud;
create policy "iedereen leest website" on public.website_inhoud
  for select to anon, authenticated using (true);

drop policy if exists "beheerders schrijven website" on public.website_inhoud;
create policy "beheerders schrijven website" on public.website_inhoud
  for all to authenticated using (public.is_beheerder()) with check (public.is_beheerder());

-- Foto's voor de website: openbaar leesbaar, alleen beheerders uploaden/wissen
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('website', 'website', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update set public = true;

drop policy if exists "beheerders uploaden websitefoto" on storage.objects;
create policy "beheerders uploaden websitefoto" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'website' and public.is_beheerder());

drop policy if exists "beheerders wijzigen websitefoto" on storage.objects;
create policy "beheerders wijzigen websitefoto" on storage.objects
  for update to authenticated
  using (bucket_id = 'website' and public.is_beheerder());

drop policy if exists "beheerders wissen websitefoto" on storage.objects;
create policy "beheerders wissen websitefoto" on storage.objects
  for delete to authenticated
  using (bucket_id = 'website' and public.is_beheerder());
