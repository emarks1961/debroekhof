// De Broekhof — website: bezettingskalender, prijsberekening en aanvraag.
// Volgorde voor de gast: datums kiezen in de kalender → personen en extra's
// opgeven (prijs direct zichtbaar) → Boeken → gegevens invullen in een pop-up.
// Bezetting en aanvragen lopen via de beheerapp (zelfde gegevens als Micazu en het beheer).
'use strict';

const API = 'https://debroekhof.netlify.app/api';
const euro = n => '€ ' + n.toLocaleString('nl-NL', Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pad = n => String(n).padStart(2, '0');
const iso = (j, m, d) => `${j}-${pad(m + 1)}-${pad(d)}`;
const vandaag = (() => { const n = new Date(); return iso(n.getFullYear(), n.getMonth(), n.getDate()); })();
const $ = id => document.getElementById(id);
const plusDagen = (d, n) => { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() + n); return iso(x.getFullYear(), x.getMonth(), x.getDate()); };
const nachten = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 86400000);

// Aankomst en vertrek alleen op vrijdag (5) en maandag (1)
const WISSELDAGEN = [1, 5];
const weekdag = datum => new Date(datum + 'T12:00').getDay();
const DAGNAAM = { 1: 'maandag', 5: 'vrijdag' };

// Menu op de telefoon: openklappen met de knop, dicht na het kiezen van een onderdeel
(() => {
  const knop = $('menuknop'), kop = knop && knop.closest('.kop');
  if (!knop) return;
  const zet = open => { kop.classList.toggle('open', open); knop.setAttribute('aria-expanded', String(open)); };
  knop.addEventListener('click', () => zet(!kop.classList.contains('open')));
  $('menu').addEventListener('click', e => { if (e.target.closest('a')) zet(false); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') zet(false); });
})();

// Tarieven staan in de pagina (blok "prijzen"), ingevuld vanuit de beheerapp
const P = JSON.parse($('prijzen').textContent);

// Periode met een vaste wisseldag (bijv. zomer: alleen vrijdag) waar een dag binnen valt
const vastePeriode = d => P.periodes.find(p => p.wissel != null && p.van && p.tot && d >= p.van && d < p.tot);
// Wisseldag: vrijdag of maandag, en binnen een periode met vaste wisseldag alleen die dag
const isWisseldag = datum => {
  if (!WISSELDAGEN.includes(weekdag(datum))) return false;
  const p = P.periodes.find(x => x.wissel != null && x.van && x.tot && datum > x.van && datum < x.tot);
  return !p || weekdag(datum) === p.wissel;
};
const wisselTekst = (datum, wat) => {
  const p = P.periodes.find(x => x.wissel != null && x.van && x.tot && datum > x.van && datum < x.tot);
  return p ? `${wat} in de periode ${p.naam} alleen op ${DAGNAAM[p.wissel]}.` : `${wat} alleen op vrijdag of maandag.`;
};

const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const kal = { bezet: [], optie: [], geladen: false, offset: 0, aankomst: null, vertrek: null };

const isBezet = d => kal.bezet.some(p => d >= p.van && d < p.tot);          // tot = vertrekdag, die is vrij
const isOptie = d => kal.optie.some(p => d >= p.van && d < p.tot);
// Na de laatste periode met datums zijn er nog geen prijzen bekend
const laatstePrijsdag = P.periodes.map(p => p.tot).filter(Boolean).sort().pop() || null;
// Dagen waarop bij aankomst de last-minute korting geldt
const lastMinuteTot = P.lastminute && P.lastminute.procent ? plusDagen(vandaag, P.lastminute.weken * 7) : null;
const overlapt = (van, tot) => kal.bezet.some(p => van < p.tot && tot > p.van);

function melding(tekst, fout = false) {
  const el = $('kal-melding');
  el.textContent = tekst;
  el.classList.toggle('fout', fout);
}

function tekenKalender() {
  const nu = new Date();
  const doel = $('maanden');
  doel.textContent = '';
  for (let k = 0; k < 2; k++) {
    const eerste = new Date(nu.getFullYear(), nu.getMonth() + kal.offset + k, 1);
    const j = eerste.getFullYear(), m = eerste.getMonth();
    const blok = document.createElement('div');
    blok.className = 'maand';
    const kop = document.createElement('h3');
    kop.textContent = `${MAANDEN[m]} ${j}`;
    const raster = document.createElement('div');
    raster.className = 'dagen';
    ['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'].forEach(w => {
      const s = document.createElement('span'); s.className = 'wd'; s.textContent = w; raster.append(s);
    });
    for (let i = 0; i < (eerste.getDay() + 6) % 7; i++) raster.append(document.createElement('span'));
    const dagen = new Date(j, m + 1, 0).getDate();
    for (let d = 1; d <= dagen; d++) {
      const datum = iso(j, m, d);
      const voorbij = datum < vandaag;
      const bezet = kal.geladen && isBezet(datum);
      // Een bezette dag kan nog wel vertrekdag zijn als de periode ervoor vrij is
      const kanVertrek = kal.aankomst && !kal.vertrek && datum > kal.aankomst && !overlapt(kal.aankomst, datum);
      const wissel = isWisseldag(iso(j, m, d));
      const geenPrijs = laatstePrijsdag && datum > laatstePrijsdag && !(kanVertrek && wissel);
      const korting = lastMinuteTot && datum < lastMinuteTot;
      let el;
      if (voorbij || (bezet && !kanVertrek)) {
        el = document.createElement('span');
        const optie = !voorbij && isOptie(datum);
        el.className = 'dag' + (voorbij ? ' voorbij' : optie ? ' optie' : ' bezet');
        if (bezet && !voorbij) el.title = optie ? 'In optie' : 'Bezet';
      } else if (geenPrijs) {
        el = document.createElement('span');
        el.className = 'dag geenprijs';
        el.title = 'Nog geen prijzen beschikbaar';
      } else if (!wissel) {
        el = document.createElement('span');
        el.className = 'dag vrij' + (korting ? ' korting' : '');
        el.title = 'Beschikbaar; aankomst en vertrek op de vetgedrukte dagen';
      } else {
        el = document.createElement('button');
        el.type = 'button';
        el.className = 'dag wissel' + (korting ? ' korting' : '');
        el.dataset.datum = datum;
        el.setAttribute('aria-label', `${d} ${MAANDEN[m]} ${j}${bezet ? ', bezet, alleen als vertrekdag' : ''}`);
      }
      if (datum === kal.aankomst || datum === kal.vertrek) {
        el.classList.add('gekozen');
        el.setAttribute('aria-pressed', 'true');
      } else if (kal.aankomst && kal.vertrek && datum > kal.aankomst && datum < kal.vertrek) {
        el.classList.add('tussen');
      }
      el.textContent = d;
      raster.append(el);
    }
    blok.append(kop, raster);
    doel.append(blok);
  }
  $('kal-terug').disabled = kal.offset <= 0;
  $('kal-verder').disabled = kal.offset >= 22;
}


const nl = d => { const [j, m, dd] = d.split('-'); return `${+dd} ${MAANDEN[+m - 1]} ${j}`; };

function kiesDatum(datum) {
  if (!kal.aankomst || kal.vertrek || datum <= kal.aankomst) {
    kal.aankomst = datum; kal.vertrek = null;
    melding(`Aankomst ${nl(datum)}. Kies nu je vertrekdag.`);
  } else if (overlapt(kal.aankomst, datum)) {
    melding('In die periode is het huis al (deels) bezet. Kies een eerdere vertrekdag.', true);
    return;
  } else {
    kal.vertrek = datum;
    melding(`${nl(kal.aankomst)} tot ${nl(datum)}: ${nachten(kal.aankomst, datum)} nachten.`);
  }
  $('aankomst').value = kal.aankomst || '';
  $('vertrek').value = kal.vertrek || '';
  tekenKalender();
  verblijf.teken();
}

$('maanden').addEventListener('click', e => {
  const knop = e.target.closest('button.dag');
  if (knop) kiesDatum(knop.dataset.datum);
});
$('kal-terug').addEventListener('click', () => { kal.offset = Math.max(0, kal.offset - 1); tekenKalender(); });
$('kal-verder').addEventListener('click', () => { kal.offset = Math.min(22, kal.offset + 1); tekenKalender(); });

// Datums in de invulvelden → kalender
['aankomst', 'vertrek'].forEach(n => $(n).addEventListener('change', () => {
  kal.aankomst = $('aankomst').value || null;
  kal.vertrek = $('vertrek').value && $('vertrek').value > (kal.aankomst || '') ? $('vertrek').value : null;
  melding('');
  if (kal.aankomst) {
    const a = new Date(kal.aankomst + 'T12:00'), n = new Date();
    kal.offset = Math.max(0, (a.getFullYear() - n.getFullYear()) * 12 + a.getMonth() - n.getMonth());
  }
  tekenKalender();
  verblijf.teken();
}));
$('aankomst').min = $('vertrek').min = vandaag;

async function laadBezetting() {
  try {
    const r = await fetch(API + '/beschikbaarheid');
    const j = await r.json();
    if (j.status !== 'ok') throw new Error(j.message || 'onbekende fout');
    kal.bezet = j.bezet;
    kal.optie = Array.isArray(j.optie) ? j.optie : [];
    kal.geladen = true;
  } catch (e) {
    melding('De bezetting kon niet worden geladen. Je kunt wel een aanvraag versturen; we laten je weten of het past.', true);
  }
  tekenKalender();
  verblijf.teken();
}

// ── Je verblijf: prijs uit datums, personen en extra's ──────────────────
const verblijf = (function () {
  const st = { pers: 2, dieren: 0, bed: 0, keuken: 0, extras: {} };
  const GRENS = { pers: [2, 7], dieren: [0, 3], bed: [0, 7], keuken: [0, 3] };
  const sets = n => `${n} ${n === 1 ? 'set' : 'sets'}`;
  const SOORT = { 3: 'weekend', 4: 'midweek', 7: 'week' };
  const SOORT_NL = { weekend: 'weekend', midweek: 'midweek', week: 'week' };
  let laatste = null;

  // Periode van een aankomstdag: de eerste met datums waar hij in valt, anders de periode zonder datums
  function periodeVan(d) {
    return P.periodes.find(p => p.van && p.tot && d >= p.van && d < p.tot)
      || P.periodes.find(p => !p.van) || P.periodes[0];
  }

  // Verblijf opknippen in weken plus een weekend (vr–ma) of midweek (ma–vr)
  function huur(a, v) {
    // Eerst knippen op de grenzen van periodes met een vaste wisseldag, daarna per stuk
    // in weken plus een weekend of midweek; binnen zo'n periode alleen hele weken
    const grenzen = new Set();
    P.periodes.filter(p => p.wissel != null && p.van && p.tot).forEach(p => {
      [p.van, p.tot].forEach(g => { if (g > a && g < v) grenzen.add(g); });
    });
    const punten = [a, ...[...grenzen].sort(), v];
    const blokken = [];
    for (let i = 0; i < punten.length - 1; i++) {
      let d = punten[i], rest = nachten(d, punten[i + 1]);
      const vast = vastePeriode(d);
      if (vast && (rest % 7 || weekdag(d) !== vast.wissel)) {
        const dag = DAGNAAM[vast.wissel];
        return { fout: `In de periode ${vast.naam} boek je hele weken, van ${dag} tot ${dag}.` };
      }
      while (rest > 0) {
        const n = rest >= 7 ? 7 : rest;
        const soort = SOORT[n];
        if (!soort) return { fout: 'Kies een verblijf van een weekend (vrijdag–maandag), een midweek (maandag–vrijdag) of een of meer weken.' };
        blokken.push({ van: d, soort, periode: periodeVan(d) });
        d = plusDagen(d, n); rest -= n;
      }
    }
    let totaal = 0;
    for (const b of blokken) {
      let prijs = b.periode[b.soort];
      // Periode korter dan een week met alleen een weekprijs (bijv. Hemelvaart):
      // valt het verblijf helemaal binnen die periode, dan geldt die prijs
      if ((prijs === null || prijs === undefined) && b.periode.van && nachten(b.periode.van, b.periode.tot) < 7
          && b.van >= b.periode.van
          && plusDagen(b.van, b.soort === 'weekend' ? 3 : 4) <= b.periode.tot) prijs = b.periode.week;
      if (prijs === null || prijs === undefined) {
        return { fout: `In de periode ${b.periode.naam} kun je alleen per week boeken.` };
      }
      totaal += prijs;
    }
    const omschrijving = blokken.map(b => `${SOORT_NL[b.soort]} ${b.periode.naam.toLowerCase()}`)
      .reduce((acc, x) => { acc[x] = (acc[x] || 0) + 1; return acc; }, {});
    return {
      totaal,
      tekst: Object.entries(omschrijving).map(([k, n]) => (n > 1 ? `${n}× ` : '') + k).join(' + '),
    };
  }

  function lastMinute(a) {
    const lm = P.lastminute;
    if (!lm || !a || a < vandaag) return 0;
    return nachten(vandaag, a) < lm.weken * 7 ? lm.procent : 0;
  }

  const toon = (rij, aan) => { $(rij).hidden = !aan; };

  function teken() {
    st.bed = Math.min(st.bed, st.pers);
    Object.keys(GRENS).forEach(k => { $(k).textContent = st[k]; });
    const a = $('aankomst').value, v = $('vertrek').value;
    $('f-aankomst').textContent = a && !isWisseldag(a) ? wisselTekst(a, 'Aankomst') : (a && a < vandaag ? 'Deze datum is voorbij.' : '');
    $('f-vertrek').textContent = v && !isWisseldag(v) ? wisselTekst(v, 'Vertrek') : (a && v && v <= a ? 'Vertrek moet na aankomst liggen.' : '');

    let h = null, uitleg = 'Kies je datums in de kalender.';
    if (a && v && !$('f-aankomst').textContent && !$('f-vertrek').textContent) {
      h = huur(a, v);
      if (h.fout) { uitleg = h.fout; h = null; }
      else if (kal.geladen && overlapt(a, v)) { uitleg = 'Let op: in (een deel van) deze periode is het huis al bezet.'; h = null; }
      else uitleg = `${nl(a)} tot ${nl(v)} · ${nachten(a, v)} nachten · ${h.tekst}`;
    } else if (a && !v && !$('f-aankomst').textContent) uitleg = 'Kies nu je vertrekdag.';
    $('periode-tekst').textContent = uitleg;

    const procent = h ? lastMinute(a) : 0;
    const korting = h ? Math.round(h.totaal * procent / 100) : 0;
    const extra = Math.max(0, st.pers - 6) * P.extraPersoon;
    const bed = st.bed * P.bedlinnen, keuken = st.keuken * P.keukenlinnen;
    const gekozen = (P.extras || []).map((x, n) => ({ ...x, aantal: st.extras[n] || 0 })).filter(x => x.aantal);
    const ovBedrag = gekozen.reduce((s, x) => s + x.prijs * x.aantal, 0);
    const ovTekst = gekozen.map(x => (x.aantal > 1 ? `${x.aantal}× ` : '') + x.naam).join(', ');
    tekenExtras();
    const schoon = P.schoonmaak + st.dieren * P.huisdier;
    // Toeristenbelasting: personen × nachten × tarief (alleen als die bij Tarieven aan staat)
    const toerist = h && P.toeristenbelasting ? Math.round(st.pers * nachten(a, v) * P.toeristenbelasting * 100) / 100 : 0;

    $('s-huur-label').textContent = h ? `Huur (${h.tekst})` : 'Huur';
    $('s-huur').textContent = h ? euro(h.totaal) : '–';
    toon('r-korting', korting);
    $('s-korting-label').textContent = `Last-minute korting (${String(procent).replace('.', ',')}%)`;
    $('s-korting').textContent = '− ' + euro(korting);
    toon('r-extra', extra); $('s-extra').textContent = euro(extra);
    toon('r-bed', bed); $('s-bed-label').textContent = `Bedlinnen (${sets(st.bed)})`; $('s-bed').textContent = euro(bed);
    toon('r-keuken', keuken); $('s-keuken-label').textContent = `Keukenlinnen (${sets(st.keuken)})`; $('s-keuken').textContent = euro(keuken);
    toon('r-overig', ovBedrag || ovTekst);
    $('s-overig-label').textContent = ovTekst ? `Overige extra's: ${ovTekst}` : "Overige extra's";
    $('s-overig').textContent = euro(ovBedrag);
    toon('r-toerist', toerist);
    $('s-toerist-label').textContent = `Toeristenbelasting (${st.pers} ${st.pers === 1 ? 'persoon' : 'personen'} × ${h ? nachten(a, v) : 0} nachten)`;
    $('s-toerist').textContent = euro(toerist);
    $('s-schoon-label').textContent = st.dieren ? `Eindschoonmaak (met ${st.dieren} ${st.dieren === 1 ? 'huisdier' : 'huisdieren'})` : 'Eindschoonmaak';
    $('s-schoon').textContent = euro(schoon);
    const totaal = h ? Math.round((h.totaal - korting + extra + bed + keuken + ovBedrag + toerist + schoon) * 100) / 100 : null;
    $('s-totaal').textContent = h ? euro(totaal) : '–';
    $('boeken').disabled = !h;

    laatste = h ? {
      aankomst: a, vertrek: v, personen: st.pers, huisdieren: st.dieren, bedlinnen: st.bed, keukenlinnen: st.keuken,
      kinderbed: gekozen.some(x => /kinderbed/i.test(x.naam)), overigTekst: ovTekst, overigBedrag: ovBedrag, totaal,
      bruto: h.totaal + extra, korting,   // huur inclusief 7e persoon
      prijsindicatie: [
        `Huur ${h.tekst}: ${euro(h.totaal)}`,
        korting ? `last-minute korting ${procent}%: − ${euro(korting)}` : '',
        extra ? `extra persoon: ${euro(extra)}` : '',
        bed ? `bedlinnen ${sets(st.bed)}: ${euro(bed)}` : '',
        keuken ? `keukenlinnen ${sets(st.keuken)}: ${euro(keuken)}` : '',
        ovBedrag || ovTekst ? `overige extra's${ovTekst ? ' (' + ovTekst + ')' : ''}: ${euro(ovBedrag)}` : '',
        toerist ? `toeristenbelasting: ${euro(toerist)}` : '',
        `eindschoonmaak: ${euro(schoon)}`,
        `totaal: ${euro(totaal)}`,
      ].filter(Boolean).join(' · '),
    } : null;
  }

  document.querySelectorAll('[data-teller]').forEach(k => k.addEventListener('click', () => {
    const n = k.dataset.teller, [min, max] = GRENS[n];
    st[n] = Math.min(n === 'bed' ? st.pers : max, Math.max(min, st[n] + Number(k.dataset.stap)));
    teken();
  }));
  // Overige extra's: kiezen in de keuzelijst, weghalen met het kruisje
  function tekenExtras() {
    const ul = $('ov-lijst');
    ul.replaceChildren(...(P.extras || []).flatMap((x, n) => {
      if (!st.extras[n]) return [];
      const li = document.createElement('li');
      const naam = document.createElement('span');
      naam.textContent = (st.extras[n] > 1 ? `${st.extras[n]}× ` : '') + x.naam;
      const weg = document.createElement('button');
      weg.type = 'button'; weg.className = 'weg'; weg.textContent = '×';
      weg.setAttribute('aria-label', `${x.naam} weghalen`);
      weg.addEventListener('click', () => { st.extras[n]--; teken(); });
      li.append(naam, weg);
      return [li];
    }));
  }
  $('ov-keuze').addEventListener('change', e => {
    const n = e.target.value;
    if (n !== '') st.extras[n] = Math.min(10, (st.extras[n] || 0) + 1);
    e.target.value = '';
    teken();
  });

  // Informatie van de beheerder
  const info = $('info-beheerder');
  $('info-open').addEventListener('click', () => info.showModal());
  info.addEventListener('click', e => { if (e.target === info) info.close(); });

  function reset() {
    Object.assign(st, { pers: 2, dieren: 0, bed: 0, keuken: 0, extras: {} });
    $('aankomst').value = $('vertrek').value = '';
    teken();
  }

  teken();
  return { teken, reset, gegevens: () => laatste };
})();

// ── Boeken: pop-up met gegevens en aanvraag versturen ───────────────────
const form = $('aanvraag');
const popup = $('gegevens');
const VELDEN = ['voornaam', 'achternaam', 'email', 'telefoon', 'adres', 'postcode', 'plaats', 'land'];

$('boeken').addEventListener('click', () => {
  const v = verblijf.gegevens();
  if (!v) return;
  $('samenvatting').textContent = `${nl(v.aankomst)} tot ${nl(v.vertrek)} · ${v.personen} personen`
    + (v.huisdieren ? ` · ${v.huisdieren} ${v.huisdieren === 1 ? 'huisdier' : 'huisdieren'}` : '')
    + ` · totaal ${euro(v.totaal)}`;
  $('status').textContent = '';
  $('status').className = 'status breed';
  $('verstuur').hidden = false;
  popup.showModal();
  form.voornaam.focus();
});
$('gegevens-sluit').addEventListener('click', () => popup.close());

function toonFouten(fouten = {}) {
  VELDEN.forEach(v => {
    const el = form[v], f = $('f-' + v);
    if (f) f.textContent = fouten[v] || '';
    if (el) fouten[v] ? el.setAttribute('aria-invalid', 'true') : el.removeAttribute('aria-invalid');
  });
  ['aankomst', 'vertrek'].forEach(v => { if (fouten[v]) $('f-' + v).textContent = fouten[v]; });
  const eerste = VELDEN.find(v => fouten[v]);
  if (eerste) form[eerste].focus();
}

function controleer(d) {
  const f = {};
  if (!d.voornaam.trim()) f.voornaam = 'Vul je voornaam in.';
  if (!d.achternaam.trim()) f.achternaam = 'Vul je achternaam in.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email.trim())) f.email = 'Vul een geldig e-mailadres in.';
  if (!d.telefoon.trim()) f.telefoon = 'Vul je telefoonnummer in.';
  else if (!/^\+?[0-9 ()-]{8,20}$/.test(d.telefoon.trim())) f.telefoon = 'Dit telefoonnummer klopt niet.';
  if (!d.adres.trim()) f.adres = 'Vul je adres in.';
  if (!d.postcode.trim()) f.postcode = 'Vul je postcode in.';
  else if (/^nederland$/i.test(d.land.trim()) && !/^\d{4}\s?[a-zA-Z]{2}$/.test(d.postcode.trim())) f.postcode = 'Een Nederlandse postcode is 4 cijfers en 2 letters.';
  if (!d.plaats.trim()) f.plaats = 'Vul je woonplaats in.';
  if (!d.land.trim()) f.land = 'Vul je land in.';
  return f;
}

form.addEventListener('submit', async e => {
  e.preventDefault();
  const status = $('status'), knop = $('verstuur');
  const v = verblijf.gegevens();
  const d = Object.fromEntries(new FormData(form));
  const fouten = controleer(d);
  toonFouten(fouten);
  status.className = 'status breed';
  status.textContent = '';
  if (Object.keys(fouten).length || !v) return;

  knop.disabled = true;
  knop.textContent = 'Versturen…';
  try {
    const r = await fetch(API + '/aanvraag', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...d,
        aankomst: v.aankomst, vertrek: v.vertrek,
        personen: v.personen, huisdieren: v.huisdieren,
        bedlinnen: v.bedlinnen, keukenlinnen: v.keukenlinnen, kinderbed: v.kinderbed,
        overige_extras: v.overigTekst, prijs_overige_extras: v.overigBedrag,
        prijsindicatie: v.prijsindicatie,
        bruto_huurprijs: v.bruto, lastminute_korting: v.korting,
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.status === 'ok') {
      status.className = 'status ok breed';
      status.textContent = j.message + ' Je ontvangt ook een bevestiging per e-mail.';
      knop.hidden = true;
      $('gegevens-sluit').textContent = 'Sluiten';
      form.reset();
      kal.aankomst = kal.vertrek = null;
      melding('');
      verblijf.reset();
      tekenKalender();
    } else {
      if (j.velden) toonFouten(j.velden);
      if (j.velden && (j.velden.aankomst || j.velden.vertrek)) popup.close();
      if (j.status === 'bezet' && Array.isArray(j.bezet)) { kal.bezet = j.bezet; kal.geladen = true; tekenKalender(); verblijf.teken(); }
      status.className = 'status fout breed';
      status.textContent = j.message || 'Versturen is niet gelukt. Mail je aanvraag naar info@debroekhof.nl.';
    }
  } catch (err) {
    status.className = 'status fout breed';
    status.textContent = 'Versturen is niet gelukt. Controleer je internetverbinding of mail naar info@debroekhof.nl.';
  } finally {
    knop.disabled = false;
    knop.textContent = 'Aanvraag versturen';
  }
});
popup.addEventListener('close', () => { $('gegevens-sluit').textContent = 'Terug'; });

// Link uit de nieuwsbrief: ?aankomst=2027-03-05 → die dag staat al gekozen als aankomst
function aankomstUitLink() {
  const d = new URLSearchParams(location.search).get('aankomst');
  if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d) || d < vandaag) return;
  const a = new Date(d + 'T12:00'), n = new Date();
  kal.offset = Math.min(22, Math.max(0, (a.getFullYear() - n.getFullYear()) * 12 + a.getMonth() - n.getMonth()));
  if (isBezet(d)) {
    tekenKalender();
    melding(`${nl(d)} is inmiddels bezet. Kies hieronder een andere datum.`, true);
  } else if (!isWisseldag(d)) {
    tekenKalender();
    melding(wisselTekst(d, 'Aankomst is'), true);
  } else {
    kiesDatum(d);
  }
  const sectie = $('beschikbaarheid');
  if (sectie) sectie.scrollIntoView({ block: 'start' });
}

tekenKalender();
laadBezetting().then(aankomstUitLink);
