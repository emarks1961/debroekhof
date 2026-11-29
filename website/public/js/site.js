// De Broekhof — website: prijscalculator, bezettingskalender en aanvraagformulier.
// Bezetting en aanvragen lopen via de beheerapp (zelfde gegevens als Micazu en het beheer).
'use strict';

const API = 'https://debroekhof.netlify.app/api';
const euro = n => '€ ' + n.toLocaleString('nl-NL');
const pad = n => String(n).padStart(2, '0');
const iso = (j, m, d) => `${j}-${pad(m + 1)}-${pad(d)}`;
const vandaag = (() => { const n = new Date(); return iso(n.getFullYear(), n.getMonth(), n.getDate()); })();
const $ = id => document.getElementById(id);

// ── Prijscalculator ─────────────────────────────────────────────────────
// Aankomst en vertrek alleen op vrijdag (5) en maandag (1)
const WISSELDAGEN = [1, 5];
const isWisseldag = datum => WISSELDAGEN.includes(new Date(datum + 'T12:00').getDay());

const calc = (function calculator() {
  // Tarieven staan in de pagina (blok "prijzen"), ingevuld vanuit de beheerapp
  const P = JSON.parse($('prijzen').textContent);
  const st = { seizoen: '0', verblijf: 'week', pers: 6, dieren: 0, bed: 0, keuken: 0 };
  const GRENS = { pers: [2, 7], dieren: [0, 3], bed: [0, 7], keuken: [0, 3] };
  const kan = (s, v) => P.periodes[s] && P.periodes[s][v] !== null && P.periodes[s][v] !== undefined;
  const sets = n => `${n} ${n === 1 ? 'set' : 'sets'}`;

  function lastMinute() {
    const lm = P.lastminute, d = $('lm-datum').value;
    if (!lm || !d || d < vandaag) return 0;
    const dagen = Math.round((new Date(d + 'T12:00') - new Date(vandaag + 'T12:00')) / 86400000);
    return dagen < lm.weken * 7 ? lm.procent : 0;
  }

  function teken() {
    const alleenWeek = !kan(st.seizoen, 'weekend') && !kan(st.seizoen, 'midweek');
    if (!kan(st.seizoen, st.verblijf)) st.verblijf = ['week', 'midweek', 'weekend'].find(v => kan(st.seizoen, v)) || 'week';
    document.querySelectorAll('.pillen').forEach(groep => {
      const sleutel = groep.dataset.groep;
      groep.querySelectorAll('.pil').forEach(p => {
        p.setAttribute('aria-pressed', String(p.dataset.waarde === st[sleutel]));
        if (sleutel === 'verblijf') p.disabled = !kan(st.seizoen, p.dataset.waarde);
      });
    });
    $('alleen-week').hidden = !alleenWeek;
    st.bed = Math.min(st.bed, st.pers);
    Object.keys(GRENS).forEach(k => { $(k).textContent = st[k]; });

    const huur = (P.periodes[st.seizoen] || {})[st.verblijf] || 0;
    const procent = lastMinute();
    const korting = Math.round(huur * procent / 100);
    const extra = Math.max(0, st.pers - 6) * P.extraPersoon;
    const bed = st.bed * P.bedlinnen, keuken = st.keuken * P.keukenlinnen;
    const ovBedrag = Math.max(0, Number(String($('ov-bedrag').value).replace(',', '.')) || 0);
    const ovTekst = $('ov-tekst').value.trim();
    const schoon = P.schoonmaak + st.dieren * P.huisdier;

    $('s-huur').textContent = euro(huur);
    $('r-korting').hidden = !korting;
    $('s-korting-label').textContent = `Last-minute korting (${String(procent).replace('.', ',')}%)`;
    $('s-korting').textContent = '− ' + euro(korting);
    $('s-extra').textContent = euro(extra);
    $('s-linnen-label').textContent = `Bedlinnen (${sets(st.bed)})`;
    $('s-linnen').textContent = euro(bed);
    $('s-keuken-label').textContent = `Keukenlinnen (${sets(st.keuken)})`;
    $('s-keuken').textContent = euro(keuken);
    $('r-overig').hidden = !ovBedrag && !ovTekst;
    $('s-overig-label').textContent = ovTekst ? `Overige extra's: ${ovTekst}` : "Overige extra's";
    $('s-overig').textContent = euro(ovBedrag);
    $('s-schoon-label').textContent = st.dieren ? `Eindschoonmaak (met ${st.dieren} ${st.dieren === 1 ? 'huisdier' : 'huisdieren'})` : 'Eindschoonmaak';
    $('s-schoon').textContent = euro(schoon);
    $('s-totaal').textContent = euro(huur - korting + extra + bed + keuken + ovBedrag + schoon);
  }

  document.querySelectorAll('.pillen').forEach(groep => groep.addEventListener('click', e => {
    const p = e.target.closest('.pil');
    if (!p || p.disabled) return;
    st[groep.dataset.groep] = p.dataset.waarde;
    teken();
  }));
  document.querySelectorAll('[data-teller]').forEach(k => k.addEventListener('click', () => {
    const n = k.dataset.teller, [min, max] = GRENS[n];
    st[n] = Math.min(n === 'bed' ? st.pers : max, Math.max(min, st[n] + Number(k.dataset.stap)));
    teken();
  }));
  ['ov-tekst', 'ov-bedrag'].forEach(id => $(id).addEventListener('input', teken));
  const lm = $('lm-datum');
  lm.min = vandaag;
  lm.addEventListener('change', () => {
    $('lm-datum').setCustomValidity(lm.value && !isWisseldag(lm.value) ? 'Aankomst kan alleen op vrijdag of maandag.' : '');
    lm.reportValidity();
    teken();
  });

  // Informatie van de beheerder
  const popup = $('info-beheerder');
  $('info-open').addEventListener('click', () => popup.showModal());
  popup.addEventListener('click', e => { if (e.target === popup) popup.close(); });

  teken();
  return {
    // Gekozen datums in de kalender of het formulier → aankomstdatum in de rekenhulp
    aankomst(datum) { if (datum) { lm.value = datum; teken(); } },
  };
})();

// ── Bezettingskalender ──────────────────────────────────────────────────
const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const form = $('aanvraag');
const kal = { bezet: [], geladen: false, offset: 0, aankomst: null, vertrek: null };

const isBezet = d => kal.bezet.some(p => d >= p.van && d < p.tot);          // tot = vertrekdag, die is vrij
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
      const wissel = WISSELDAGEN.includes(new Date(j, m, d).getDay());
      let el;
      if (!voorbij && !(bezet && !kanVertrek) && !wissel) {
        el = document.createElement('span');
        el.className = 'dag geen';
        el.title = 'Aankomst en vertrek alleen op vrijdag of maandag';
      } else if (voorbij || (bezet && !kanVertrek)) {
        el = document.createElement('span');
        el.className = 'dag' + (voorbij ? ' voorbij' : ' bezet');
        if (bezet && !voorbij) el.title = 'Bezet';
      } else {
        el = document.createElement('button');
        el.type = 'button';
        el.className = 'dag';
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
const nachten = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 86400000);

function kiesDatum(datum) {
  if (!kal.aankomst || kal.vertrek || datum <= kal.aankomst) {
    kal.aankomst = datum; kal.vertrek = null;
    form.aankomst.value = datum; form.vertrek.value = '';
    calc.aankomst(datum);
    melding(`Aankomst ${nl(datum)}. Kies nu je vertrekdag.`);
  } else if (overlapt(kal.aankomst, datum)) {
    melding('In die periode is het huis al (deels) bezet. Kies een eerdere vertrekdag.', true);
    return;
  } else {
    kal.vertrek = datum;
    form.vertrek.value = datum;
    melding(`${nl(kal.aankomst)} tot ${nl(datum)}: ${nachten(kal.aankomst, datum)} nachten. Vul hiernaast je gegevens in.`);
  }
  tekenKalender();
}

$('maanden').addEventListener('click', e => {
  const knop = e.target.closest('button.dag');
  if (knop) kiesDatum(knop.dataset.datum);
});
$('kal-terug').addEventListener('click', () => { kal.offset = Math.max(0, kal.offset - 1); tekenKalender(); });
$('kal-verder').addEventListener('click', () => { kal.offset = Math.min(22, kal.offset + 1); tekenKalender(); });

// Datums in het formulier → kalender
['aankomst', 'vertrek'].forEach(n => form[n].addEventListener('change', () => {
  kal.aankomst = form.aankomst.value || null;
  kal.vertrek = form.vertrek.value && form.vertrek.value > (kal.aankomst || '') ? form.vertrek.value : null;
  if (kal.aankomst && kal.vertrek && kal.geladen && overlapt(kal.aankomst, kal.vertrek)) {
    melding('Let op: het huis is in (een deel van) deze periode al bezet.', true);
  } else {
    melding('');
  }
  calc.aankomst(kal.aankomst);
  if (kal.aankomst) {
    const a = new Date(kal.aankomst + 'T12:00'), n = new Date();
    kal.offset = Math.max(0, (a.getFullYear() - n.getFullYear()) * 12 + a.getMonth() - n.getMonth());
  }
  tekenKalender();
}));
form.aankomst.min = form.vertrek.min = vandaag;

async function laadBezetting() {
  try {
    const r = await fetch(API + '/beschikbaarheid');
    const j = await r.json();
    if (j.status !== 'ok') throw new Error(j.message || 'onbekende fout');
    kal.bezet = j.bezet;
    kal.geladen = true;
  } catch (e) {
    melding('De bezetting kon niet worden geladen. Je kunt wel een aanvraag versturen; we laten je weten of het past.', true);
  }
  tekenKalender();
}

// ── Aanvraagformulier ───────────────────────────────────────────────────
const VELDEN = ['voornaam', 'achternaam', 'email', 'telefoon', 'adres', 'postcode', 'plaats', 'land', 'aankomst', 'vertrek', 'personen', 'huisdieren', 'bedlinnen', 'keukenlinnen'];

// Bedlinnen: hooguit één set per persoon
function vulBedlinnen() {
  const sel = form.bedlinnen, max = Number(form.personen.value), oud = Number(sel.value || 0);
  sel.textContent = '';
  for (let i = 0; i <= max; i++) sel.add(new Option(i === 0 ? 'Geen' : `${i} ${i === 1 ? 'set' : 'sets'}`, i));
  sel.value = Math.min(oud, max);
}
form.personen.addEventListener('change', vulBedlinnen);
vulBedlinnen();

function toonFouten(fouten = {}) {
  VELDEN.forEach(v => {
    const el = form[v], f = $('f-' + v);
    if (f) f.textContent = fouten[v] || '';
    if (el) fouten[v] ? el.setAttribute('aria-invalid', 'true') : el.removeAttribute('aria-invalid');
  });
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
  if (!d.aankomst) f.aankomst = 'Kies een aankomstdatum.';
  else if (d.aankomst < vandaag) f.aankomst = 'De aankomstdatum ligt in het verleden.';
  else if (!isWisseldag(d.aankomst)) f.aankomst = 'Aankomst kan alleen op vrijdag of maandag.';
  if (!d.vertrek) f.vertrek = 'Kies een vertrekdatum.';
  else if (d.aankomst && d.vertrek <= d.aankomst) f.vertrek = 'De vertrekdatum moet na de aankomstdatum liggen.';
  else if (!isWisseldag(d.vertrek)) f.vertrek = 'Vertrek kan alleen op vrijdag of maandag.';
  if (!f.aankomst && !f.vertrek && kal.geladen && overlapt(d.aankomst, d.vertrek)) f.aankomst = 'In deze periode is het huis al (deels) bezet.';
  return f;
}

form.addEventListener('submit', async e => {
  e.preventDefault();
  const status = $('status'), knop = $('verstuur');
  const d = Object.fromEntries(new FormData(form));
  const fouten = controleer(d);
  toonFouten(fouten);
  status.className = 'status breed';
  status.textContent = '';
  if (Object.keys(fouten).length) return;

  knop.disabled = true;
  knop.textContent = 'Versturen…';
  try {
    const r = await fetch(API + '/aanvraag', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...d,
        personen: Number(d.personen),
        huisdieren: Number(d.huisdieren),
        bedlinnen: Number(d.bedlinnen),
        keukenlinnen: Number(d.keukenlinnen),
        kinderbed: d.kinderbed === '1',
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.status === 'ok') {
      status.className = 'status ok breed';
      status.textContent = j.message + ' Je ontvangt ook een bevestiging per e-mail.';
      form.reset();
      vulBedlinnen();
      kal.aankomst = kal.vertrek = null;
      melding('');
      tekenKalender();
    } else {
      if (j.velden) toonFouten(j.velden);
      if (j.status === 'bezet' && Array.isArray(j.bezet)) { kal.bezet = j.bezet; kal.geladen = true; tekenKalender(); }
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

tekenKalender();
laadBezetting();
