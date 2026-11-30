-- Opties en blokkeringen
--   soort = 'boeking'    gewone boeking (zoals tot nu toe)
--   soort = 'optie'      periode in optie voor een gast, tot en met optie_tot;
--                        nog geen huurovereenkomst, betalingen, deurcode of mails
--   soort = 'blokkering' periode niet te boeken (eigen gebruik, onderhoud);
--                        de reden staat in achternaam
-- Opties en blokkeringen houden de datums bezet op de website en in de agenda voor Micazu.
alter table public.boekingen
  add column if not exists soort text not null default 'boeking'
    check (soort in ('boeking', 'optie', 'blokkering')),
  add column if not exists optie_tot date,
  add column if not exists omgezet_op timestamptz;  -- moment waarop een optie een boeking werd

-- Betaalregels alleen voor echte boekingen
create or replace function public.werk_betalingen_bij()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  if new.soort <> 'boeking' then
    delete from betalingen where boeking_id = new.id and not betaald;
    return new;
  end if;
  for r in
    select * from (values
      ('aanbetaling'::betaling_soort, new.aanbetaling, new.boekingsdatum + 7),
      ('restant'::betaling_soort,     new.restant,     new.aankomst - 28),
      ('borg_terug'::betaling_soort,  new.borg,        new.vertrek + 7)
    ) as t(soort, bedrag, vervaldatum)
  loop
    if coalesce(r.bedrag, 0) > 0 then
      insert into betalingen (boeking_id, soort, bedrag, vervaldatum)
      values (new.id, r.soort, r.bedrag, r.vervaldatum)
      on conflict (boeking_id, soort) do update
        set bedrag      = excluded.bedrag,
            vervaldatum = case when betalingen.vervaldatum_handmatig
                               then betalingen.vervaldatum
                               else excluded.vervaldatum end;
    else
      delete from betalingen
       where boeking_id = new.id and soort = r.soort and not betaald;
    end if;
  end loop;
  return new;
end;
$$;

-- De bestaande trigger (update of aanbetaling, restant, borg, …) gaat ook af bij het omzetten
-- van een optie: de app schrijft die kolommen dan altijd mee.
