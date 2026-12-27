-- ═══════════════════════════════════════════════════════════════════════
-- Nieuwsbrief spreiden over meerdere dagen (daglimiet van Resend)
--
--   nieuwsbrief_verzendingen  één rij per ontvanger van een nieuwsbrief:
--     wachtend     nog te versturen
--     bezig        wordt nu verstuurd (voorkomt dat iemand hem twee keer krijgt)
--     verzonden    aangenomen door Resend
--     mislukt      geweigerd, of onduidelijk of hij is aangekomen (niet opnieuw)
--     overgeslagen heeft zich afgemeld terwijl hij nog in de wachtrij stond
-- ═══════════════════════════════════════════════════════════════════════
create table if not exists public.nieuwsbrief_verzendingen (
  nieuwsbrief_id uuid not null references public.nieuwsbrieven(id) on delete cascade,
  email          text not null,
  voornaam       text not null default '',
  volgnummer     integer not null default 0,
  status         text not null default 'wachtend'
                 check (status in ('wachtend', 'bezig', 'verzonden', 'mislukt', 'overgeslagen')),
  gestart_op     timestamptz,
  foutmelding    text,
  primary key (nieuwsbrief_id, email)
);
create index if not exists nieuwsbrief_verzendingen_status on public.nieuwsbrief_verzendingen(status, gestart_op);

alter table public.nieuwsbrief_verzendingen enable row level security;
drop policy if exists "beheerders lezen" on public.nieuwsbrief_verzendingen;
create policy "beheerders lezen" on public.nieuwsbrief_verzendingen
  for select to authenticated using (public.is_beheerder());

-- Aantal maanden boekingsagenda (de agenda wordt per dag opnieuw gemaakt) en wat er nog wacht
alter table public.nieuwsbrieven add column if not exists agenda_maanden   integer not null default 6;
alter table public.nieuwsbrieven add column if not exists aantal_wachtend integer not null default 0;
