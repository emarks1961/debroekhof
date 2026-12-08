-- Boeking via Natuurhuisje: betaling (huursom en borg) loopt via Natuurhuisje,
-- dus geen aanbetaling, restant of borg terug bij Betalingen.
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
  -- Boeking via Natuurhuisje: Natuurhuisje int huursom en borg, dus geen betaalregels
  if new.bron = 'natuurhuisje' then
    delete from betalingen where boeking_id = new.id and not betaald;
    return new;
  end if;
  if new.soort <> 'boeking' then
    delete from betalingen where boeking_id = new.id and not betaald;
    return new;
  end if;
  for r in
    select * from (values
      ('aanbetaling'::betaling_soort, new.aanbetaling, least(new.boekingsdatum + 7, new.aankomst)),
      ('restant'::betaling_soort,     new.restant,     greatest(new.aankomst - 28, least(new.boekingsdatum + 7, new.aankomst))),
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
