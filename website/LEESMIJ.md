# Website De Broekhof (www.debroekhof.nl)

Netlify-project **debroekhof-website**, gekoppeld aan deze repository met basismap `website`.
Elke wijziging op `main` en elke klik op **Opslaan en publiceren** in de beheerapp (tab Website)
bouwt de site opnieuw.

- `sjabloon/index.html`: de pagina, met `{{...}}` op de plekken die in de beheerapp te bewerken zijn
- `inhoud-standaard.json`: de teksten, tarieven en foto's zolang er in de beheerapp niets is aangepast
- `bouw.mjs`: vult het sjabloon met de inhoud uit Supabase (tabel `website_inhoud`) en schrijft `dist/`
- `public/`: alles wat ongewijzigd mee gaat (opmaak, `js/site.js`, lettertypes, foto's, privacy, headers)

Lokaal bouwen: `node website/bouw.mjs` (zonder `SUPABASE_URL`/`SUPABASE_ANON_KEY` alleen de standaardinhoud).

De bezetting en de aanvragen lopen via de beheerapp: `https://debroekhof.netlify.app/api/beschikbaarheid` en `/api/aanvraag`.
Het domein van deze site moet in `WEBSITE_ORIGINS` van de beheerapp staan.

## Foto's

Foto's die in de beheerapp worden geüpload, gaan naar de Supabase-bucket `website` (verkleind tot
hooguit 1600 pixels breed). Bij het bouwen worden ze naar `dist/img/` gehaald, zodat de site
geen externe adressen nodig heeft.

## Instellingen in Netlify (project debroekhof-website)

- Build & deploy: repository `emarks1961/debroekhof`, branch `main`, basismap `website`
  (build command en publish directory komen uit `website/netlify.toml`).
- Omgevingsvariabelen: `SUPABASE_URL`, `SUPABASE_ANON_KEY`.
- Build hook: de URL staat in de beheerapp als `WEBSITE_BUILD_HOOK`.
