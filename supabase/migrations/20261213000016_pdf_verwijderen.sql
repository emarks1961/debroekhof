-- Beheerders mogen een huurovereenkomst (PDF) uit de opslag verwijderen,
-- vanuit het onderdeel Huurovereenkomsten in de beheerapp.
drop policy if exists "beheerders verwijderen pdf" on storage.objects;
create policy "beheerders verwijderen pdf" on storage.objects
  for delete to authenticated
  using (bucket_id = 'huurovereenkomsten' and public.is_beheerder());
