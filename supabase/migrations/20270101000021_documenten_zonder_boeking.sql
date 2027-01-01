-- Oude huurovereenkomsten (uit OneDrive, vanaf 2017) horen bij een verblijf dat
-- niet als boeking in de app staat. Ze mogen daarom zonder boeking bewaard worden;
-- naam en aankomstdatum komen dan uit de bestandsnaam.
alter table public.documenten alter column boeking_id drop not null;
