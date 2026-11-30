-- Annuleren van boekingen
-- De boeking blijft bewaard met de datum en de annuleringskosten; de datums komen vrij.
-- Openstaande betalingen vervallen. Wat al betaald was, wordt verrekend met de kosten:
-- het verschil staat als betaalregel 'annulering' (terug te betalen of nog te ontvangen).
alter type public.betaling_soort add value if not exists 'annulering';

alter table public.boekingen
  add column if not exists geannuleerd_op         timestamptz,   -- moment van annuleren in de app
  add column if not exists annuleringsdatum       date,          -- datum van de annulering
  add column if not exists annuleringskosten      numeric(10,2) not null default 0,
  add column if not exists annulering_verrekening numeric(10,2); -- + nog te ontvangen, − terug te betalen

-- Betaalregels niet meer automatisch bijwerken na annuleren
create or replace function public.werk_betalingen_bij()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  -- Geannuleerd: de app heeft de betaalregels bij het annuleren al bijgewerkt
  if new.geannuleerd_op is not null then
    return new;
  end if;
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
