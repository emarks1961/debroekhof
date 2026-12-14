#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// bouw.mjs — maakt de openbare website (www.debroekhof.nl) klaar in dist/
//
// 1. Kopieert public/ naar dist/ (opmaak, lettertypes, foto's, privacy).
// 2. Haalt de teksten, tarieven en foto's op die in de beheerapp onder
//    "Website" zijn ingevuld (Supabase-tabel website_inhoud). Wat daar
//    niet staat, komt uit inhoud-standaard.json.
// 3. Vult daarmee sjabloon/index.html en schrijft dist/index.html.
//    Foto's die via de beheerapp zijn geüpload, worden naar dist/img/ gehaald,
//    zodat de site alles zelf aanbiedt (geen externe adressen nodig).
//
// Omgevingsvariabelen (Netlify, project debroekhof-website):
//   SUPABASE_URL, SUPABASE_ANON_KEY  — zonder deze alleen de standaardinhoud
// Alleen ingebouwde Node-modules en fetch.
// ═══════════════════════════════════════════════════════════════════════

import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const MAP = new URL('./', import.meta.url);
const DIST = new URL('dist/', MAP);
const FOTO_BUCKET = 'website';
const env = k => process.env[k] || '';

// ── Inhoud ophalen ───────────────────────────────────────────────────
const standaard = JSON.parse(readFileSync(new URL('inhoud-standaard.json', MAP), 'utf8'));

async function inhoudUitSupabase() {
  if (!env('SUPABASE_URL') || !env('SUPABASE_ANON_KEY')) {
    console.log('Geen SUPABASE_URL/SUPABASE_ANON_KEY: standaardinhoud gebruikt.');
    return {};
  }
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/website_inhoud?select=sleutel,waarde`, {
    headers: { apikey: env('SUPABASE_ANON_KEY'), Authorization: `Bearer ${env('SUPABASE_ANON_KEY')}` },
  });
  if (res.status === 404) {      // tabel nog niet aangemaakt (SQL nog niet gedraaid)
    console.log('Tabel website_inhoud bestaat nog niet: standaardinhoud gebruikt.');
    return {};
  }
  if (!res.ok) throw new Error(`Inhoud ophalen uit Supabase mislukt (HTTP ${res.status}): ${await res.text()}`);
  const rijen = await res.json();
  console.log(`Inhoud uit Supabase: ${rijen.map(r => r.sleutel).join(', ') || '(nog niets)'}`);
  return Object.fromEntries(rijen.map(r => [r.sleutel, r.waarde]));
}

// Per onderdeel: wat in Supabase staat wint, ontbrekende velden uit de standaard
function samenvoegen(db) {
  const uit = {};
  for (const [sleutel, waarde] of Object.entries(standaard)) {
    uit[sleutel] = Object.assign({}, waarde, db[sleutel] && typeof db[sleutel] === 'object' ? db[sleutel] : {});
  }
  return uit;
}

// ── Hulpjes ──────────────────────────────────────────────────────────
const esc = s => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const bedrag = n => (n === null || n === undefined || n === '' || isNaN(Number(n)))
  ? null : Number(n);
const euro = n => '€ ' + Number(n).toLocaleString('nl-NL', Number.isInteger(Number(n)) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const alineas = (tekst, klasse = 'zacht') => String(tekst || '')
  .split(/\n\s*\n/).map(a => a.trim()).filter(Boolean)
  .map(a => `      <p class="${klasse}">${esc(a).replace(/\n/g, '<br>')}</p>`).join('\n');

const regels = tekst => String(tekst || '').split('\n').map(r => r.trim()).filter(Boolean);

// Foto's: geüpload in Supabase Storage → naar dist/img/ halen
const opTeHalen = new Map();   // opslagpad → bestandsnaam in dist/img
function fotoSrc(f) {
  if (f.opslag) {
    const naam = 'w-' + String(f.opslag).replace(/[^A-Za-z0-9._-]/g, '-');
    opTeHalen.set(f.opslag, naam);
    return '/img/' + naam;
  }
  return f.src;
}

// Foto met de beschrijving zichtbaar eronder in beeld (figcaption); de beschrijving
// is ook de alt-tekst. Zonder beschrijving alleen de foto.
function foto(f, { groot = false, lui = true, extra = '' } = {}) {
  const b = Number(f.breedte) || 1100, h = Number(f.hoogte) || 735;
  const alt = String(f.alt || '').trim();
  const img = `<img class="foto" src="${esc(fotoSrc(f))}" width="${b}" height="${h}" alt="${esc(alt)}"`
    + (lui ? ' loading="lazy"' : '') + extra + '>';
  return `      <figure class="fig${groot ? ' groot' : ''}">${img}`
    + (alt ? `<figcaption aria-hidden="true"><span>${esc(alt)}</span></figcaption>` : '') + '</figure>';
}

// ── Blokken ──────────────────────────────────────────────────────────
function blokken(i) {
  const t = i.tarieven;
  const periodes = (t.periodes || []).filter(p => p && p.naam);
  const vak = n => bedrag(n) === null ? '<td class="leeg">—</td>' : `<td>${euro(n)}</td>`;

  // Overige extra's (keuzelijst in de rekenhulp); oude inhoud had alleen een kinderbedprijs
  const extras = (Array.isArray(t.extras) ? t.extras : [{ naam: 'Kinderbedje', prijs: t.kinderbed }])
    .filter(x => x && String(x.naam || '').trim() && bedrag(x.prijs) !== null)
    .map(x => ({ naam: String(x.naam).trim(), prijs: bedrag(x.prijs) }));

  // Toeristenbelasting (optioneel): per persoon per nacht
  const tbAan = t.toeristenbelasting_aan === true || t.toeristenbelasting_aan === 'ja';
  const tb = tbAan ? (bedrag(t.toeristenbelasting) || 0) : 0;

  const extra = [
    ['7e persoon', `${euro(t.extra_persoon)}`],
    ['Eindschoonmaak, ter plaatse', `${euro(t.schoonmaak)}`],
    ['Eindschoonmaak met huisdier', `${euro(Number(t.schoonmaak) + Number(t.huisdier))}`],
    ['Bedlinnen', `${euro(t.bedlinnen)} p.p.`],
    ['Keukenlinnen', `${euro(t.keukenlinnen)} per set`],
    ...extras.map(x => [x.naam, euro(x.prijs)]),
    ...(tb ? [['Toeristenbelasting', `${euro(tb)} p.p. per nacht`]] : []),
  ].map(([naam, prijs]) => `<li><span>${esc(naam)}</span><b>${esc(prijs)}</b></li>`).join('\n');

  const lmAan = t.lastminute_aan === true || t.lastminute_aan === 'ja';
  const lmWeken = Number(t.lastminute_weken) || 0, lmProcent = Number(t.lastminute_procent) || 0;
  const lastminute = lmAan && lmWeken > 0 && lmProcent > 0;
  const lmZin = lastminute
    ? `Kom je binnen ${lmWeken} ${lmWeken === 1 ? 'week' : 'weken'} na het boeken aan, dan krijg je ${String(lmProcent).replace('.', ',')}% last-minute korting op de huur.`
    : '';

  const prijzen = {
    periodes: periodes.map(p => ({
      naam: p.kort || p.naam, van: p.van || null, tot: p.tot || null,
      wissel: { vrijdag: 5, maandag: 1 }[String(p.wissel || '').toLowerCase()] ?? null,
      weekend: bedrag(p.weekend), midweek: bedrag(p.midweek), week: bedrag(p.week),
    })),
    extras,
    extraPersoon: Number(t.extra_persoon) || 0,
    bedlinnen: Number(t.bedlinnen) || 0,
    keukenlinnen: Number(t.keukenlinnen) || 0,
    schoonmaak: Number(t.schoonmaak) || 0,
    huisdier: Number(t.huisdier) || 0,
    toeristenbelasting: tb,
    lastminute: lastminute ? { weken: lmWeken, procent: lmProcent } : null,
  };

  const hero = (i.kop.fotos || []).slice(0, 3);
  const omg = (i.omgeving.fotos || []).slice(0, 3);

  return {
    'kop.label': esc(i.kop.label),
    'kop.titel': esc(i.kop.titel),
    'kop.intro': esc(i.kop.intro),
    'kop.fotos': hero.map((f, n) => foto(f, {
      groot: n === 0, lui: false, extra: n === 0 ? ' fetchpriority="high"' : '',
    })).join('\n'),

    'score.cijfer': esc(i.score.cijfer),
    'score.oordeel': esc(i.score.oordeel),
    'score.aantal': esc(i.score.aantal),
    'score.bron': esc(i.score.bron),

    'huis.tekst': alineas(i.huis.tekst),
    'huis.kaarten': (i.huis.kaarten || []).map((k, n, alle) =>
      `      <div class="kaart${n === 2 && alle.length === 3 ? ' breed' : ''}"><p class="label">${esc(k.label)}</p>`
      + `<p><b>${esc(k.titel)}</b></p><p class="klein">${esc(k.tekst)}</p></div>`).join('\n'),

    'rondkijken.tekst': esc(i.rondkijken.tekst),
    'rondkijken.fotos': (i.rondkijken.fotos || []).map(f => foto(f)).join('\n'),

    'voorzieningen.lijst': '      ' + regels(i.voorzieningen.lijst).map(r => `<li>${esc(r)}</li>`).join(''),
    'voorzieningen.opmerking': esc(i.voorzieningen.opmerking),

    'omgeving.tekst': alineas(i.omgeving.tekst),
    'omgeving.fotos': omg.map((f, n) => foto(f, {
      groot: n === 0, extra: f.positie ? ` style="object-position:${esc(f.positie)}"` : '',
    })).join('\n'),
    'omgeving.plekken': (i.omgeving.plekken || []).filter(p => p && p.naam).map(p =>
      `      <div><span><b>${esc(p.naam)}</b><span class="klein">${esc(p.tekst)}</span></span><em>${esc(p.afstand)}</em></div>`).join('\n'),

    'tarieven.titel': esc(t.titel),
    'tarieven.tekst': esc(t.tekst),
    'tarieven.rijen': periodes.map(p =>
      `            <tr><td>${esc(p.naam)}</td>${vak(p.weekend)}${vak(p.midweek)}${vak(p.week)}</tr>`).join('\n'),
    'tarieven.extra': extra,
    'tarieven.extra_tekst': [lmZin, t.opmerking].filter(Boolean).map(z => `<p class="klein">${esc(z)}</p>`).join('\n'),
    'lastminute.verberg': lastminute ? '' : ' hidden',
    'beheerder.tekst': alineas(i.beheerder.tekst, 'popup-tekst'),
    'tarieven.pillen': periodes.map((p, n) =>
      `          <button type="button" class="pil" data-waarde="${n}" aria-pressed="${n === 0}">${esc(p.kort || p.naam)}</button>`).join('\n'),
    'tarieven.extra_persoon': esc(euro(t.extra_persoon)),
    'tarieven.schoonmaak': esc(euro(t.schoonmaak)),
    'tarieven.huisdier': esc(euro(t.huisdier)),
    'tarieven.bedlinnen': esc(euro(t.bedlinnen)),
    'tarieven.keukenlinnen': esc(euro(t.keukenlinnen)),
    'tarieven.extras_opties': extras.map((x, n) => `<option value="${n}">${esc(x.naam)} (${esc(euro(x.prijs))})</option>`).join(''),
    'tarieven.extras_verberg': extras.length ? '' : ' hidden',

    'ervaringen.punten': (i.ervaringen.punten || []).filter(p => p && p.titel).map(p =>
      `      <div class="kaart"><p><b>${esc(p.titel)}</b></p><p class="klein">${esc(p.tekst)}</p></div>`).join('\n'),

    'familie.titel': esc(i.familie.titel),
    'familie.tekst': esc(i.familie.tekst),

    // In een <script type="application/json">: geen "<" laten staan
    prijzen: JSON.stringify(prijzen).replace(/</g, '\\u003c'),
  };
}

// ── Bouwen ───────────────────────────────────────────────────────────
async function haalFotos() {
  for (const [pad, naam] of opTeHalen) {
    const url = `${env('SUPABASE_URL')}/storage/v1/object/public/${FOTO_BUCKET}/${pad.split('/').map(encodeURIComponent).join('/')}`;
    const res = await fetch(url);
    if (res.status === 404) {      // tabel nog niet aangemaakt (SQL nog niet gedraaid)
    console.log('Tabel website_inhoud bestaat nog niet: standaardinhoud gebruikt.');
    return {};
  }
  if (!res.ok) throw new Error(`Foto ${pad} ophalen mislukt (HTTP ${res.status})`);
    writeFileSync(new URL('img/' + naam, DIST), Buffer.from(await res.arrayBuffer()));
  }
  if (opTeHalen.size) console.log(`${opTeHalen.size} geüploade foto('s) opgehaald.`);
}

const inhoud = samenvoegen(await inhoudUitSupabase());
const vervang = blokken(inhoud);

rmSync(DIST, { recursive: true, force: true });
cpSync(new URL('public/', MAP), DIST, { recursive: true });
mkdirSync(new URL('img/', DIST), { recursive: true });

const html = readFileSync(new URL('sjabloon/index.html', MAP), 'utf8')
  .replace(/\{\{([a-z_.]+)\}\}/g, (heel, naam) => {
    if (!(naam in vervang)) throw new Error(`Onbekend veld in sjabloon: ${heel}`);
    return vervang[naam];
  });
writeFileSync(new URL('index.html', DIST), html);
await haalFotos();
console.log('Website klaar in website/dist/.');
