// ═══════════════════════════════════════════════════════════════════════
// bezetting.js — De Broekhof beheer: overzicht Bezetting
//
// Combineert de boekingen uit de app met de historie uit de Micazu-export.
// Zonder dubbeltellingen: staat een periode in de app (boeking of blokkering),
// dan telt die en vervalt de regel uit de historie die daarmee overlapt.
//
//   Verhuurd      = boeking met huurprijs (app) of Afgerond/Lopend (historie)
//   Eigen gebruik = blokkering (app/historie) of boeking zonder huurprijs (< € 50)
//   Opties, afgewezen aanvragen en geannuleerde boekingen tellen niet mee.
//
// Bezettingsgraad = verhuurde nachten / nachten in de maand of week.
// ═══════════════════════════════════════════════════════════════════════

(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const MAAND_KORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  const MAAND_LANG = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
  const DAG = 86400000;
  const MIN_HUUR = 50;   // daaronder is een "boeking" eigenlijk eigen gebruik (familie, test)

  // Vaste kleur per jaar (kleur hoort bij het jaar, niet bij de positie in de lijst)
  const KLEUREN = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
  const kleurVan = jaar => KLEUREN[((jaar % 8) + 8) % 8];

  let data = null;           // uitkomst van bereken()
  let modus = 'maand';       // 'maand' | 'week'
  let metEigen = false;      // eigen gebruik meetellen in de grafiek
  let gekozen = null;        // Set van jaren in de grafiek
  let metGemiddelde = true;

  // ── Datums (alles als UTC-middag, zodat zomertijd geen rol speelt) ──
  const dt = iso => new Date(String(iso).slice(0, 10) + 'T12:00:00Z');
  const iso = d => d.toISOString().slice(0, 10);
  const nachtenTussen = (a, b) => Math.round((dt(b) - dt(a)) / DAG);
  const overlapt = (a, b) => a.aankomst < b.vertrek && b.aankomst < a.vertrek;
  function* nachten(aankomst, vertrek) {
    for (let d = dt(aankomst); d < dt(vertrek); d = new Date(d.getTime() + DAG)) yield iso(d);
  }
  function isoWeek(d) {
    const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const dag = (t.getUTCDay() + 6) % 7;            // ma = 0
    t.setUTCDate(t.getUTCDate() - dag + 3);          // donderdag van die week
    const jaar = t.getUTCFullYear();
    const eersteDo = new Date(Date.UTC(jaar, 0, 4));
    const week = 1 + Math.round(((t - eersteDo) / DAG - 3 + ((eersteDo.getUTCDay() + 6) % 7)) / 7);
    return { jaar, week };
  }
  const wekenInJaar = jaar => isoWeek(new Date(Date.UTC(jaar, 11, 28))).week;
  const dagenInMaand = (jaar, m) => new Date(Date.UTC(jaar, m + 1, 0)).getUTCDate();
  const dagenInJaar = jaar => (new Date(Date.UTC(jaar + 1, 0, 1)) - new Date(Date.UTC(jaar, 0, 1))) / DAG;

  const euro = (n, dec = 0) => '€ ' + Number(n || 0).toLocaleString('nl-NL', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const getal = (n, dec = 0) => Number(n || 0).toLocaleString('nl-NL', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const pct = (n, dec = 0) => (n == null || !isFinite(n)) ? '–' : getal(n * 100, dec) + '%';

  function el(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const k of kids.flat()) if (k != null) e.append(k.nodeType ? k : document.createTextNode(String(k)));
    return e;
  }
  const svgEl = (tag, attrs) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs || {})) e.setAttribute(k, v);
    return e;
  };

  // ── Gegevens samenvoegen ─────────────────────────────────────────────
  function bereken({ boekingen, historie }) {
    const vandaag = iso(new Date());
    const verhuur = [];         // { aankomst, vertrek, nachten, huur, geboekt, bron, gasten, huisdieren }
    const eigen = [];           // { aankomst, vertrek }
    const annuleringen = [];    // { aankomst }

    const laatsteExport = historie.reduce((m, h) => (h.geboekt_op && h.geboekt_op > m ? h.geboekt_op : m), '');
    const histVerhuur = historie.filter(h => h.status === 'Afgerond' || h.status === 'Lopend');

    // 1. Boekingen uit de app (leidend)
    const appPeriodes = [];
    for (const b of boekingen) {
      if (b.geannuleerd_op) { if (b.soort === 'boeking') annuleringen.push({ aankomst: b.aankomst }); continue; }
      if (b.soort === 'optie') continue;
      appPeriodes.push(b);
      const huur = Number(b.huurprijs) || 0;
      if (b.soort === 'blokkering' || huur < MIN_HUUR) { eigen.push({ aankomst: b.aankomst, vertrek: b.vertrek }); continue; }
      let bron;
      if (b.bron === 'natuurhuisje') bron = 'Natuurhuisje';
      else if (String(b.bron).startsWith('micazu')) bron = 'Micazu';
      else if (histVerhuur.some(h => overlapt(h, b))) bron = 'Micazu';
      else if (laatsteExport && b.boekingsdatum <= laatsteExport) bron = 'Direct';
      else bron = 'Onbekend';
      verhuur.push({
        aankomst: b.aankomst, vertrek: b.vertrek, nachten: nachtenTussen(b.aankomst, b.vertrek),
        huur, geboekt: b.boekingsdatum, bron, gasten: Number(b.personen) || 0, huisdieren: Number(b.huisdieren) || 0,
      });
    }

    // 2. Historie uit Micazu, alleen wat niet al in de app staat
    for (const h of historie) {
      const inApp = appPeriodes.some(b => overlapt(h, b));
      if (h.status === 'Geannuleerd') {
        if (!boekingen.some(b => b.geannuleerd_op && b.aankomst === h.aankomst)) annuleringen.push({ aankomst: h.aankomst });
        continue;
      }
      if (inApp) continue;
      if (h.status === 'Geblokkeerd') { eigen.push({ aankomst: h.aankomst, vertrek: h.vertrek }); continue; }
      if (h.status !== 'Afgerond' && h.status !== 'Lopend') continue;   // opties en afgewezen aanvragen
      verhuur.push({
        aankomst: h.aankomst, vertrek: h.vertrek, nachten: nachtenTussen(h.aankomst, h.vertrek),
        huur: Number(h.huurprijs) || 0, geboekt: h.geboekt_op, bron: 'Micazu',
        gasten: (h.volwassenen || 0) + (h.kinderen || 0) + (h.babys || 0), huisdieren: h.huisdieren || 0,
      });
    }

    // 3. Nachten (een nacht telt één keer, ook als periodes elkaar raken of overlappen)
    const nVerhuur = new Set(), nEigen = new Set();
    verhuur.forEach(v => { for (const n of nachten(v.aankomst, v.vertrek)) nVerhuur.add(n); });
    eigen.forEach(v => { for (const n of nachten(v.aankomst, v.vertrek)) if (!nVerhuur.has(n)) nEigen.add(n); });

    const jaren = [...new Set(verhuur.map(v => +v.aankomst.slice(0, 4)))].sort();
    const eerste = jaren[0] || new Date().getFullYear();
    const laatste = Math.max(jaren[jaren.length - 1] || eerste, new Date().getFullYear());
    const alleJaren = [];
    for (let j = eerste; j <= laatste; j++) alleJaren.push(j);

    // 4. Per maand en per week
    const telMaand = {}, telWeek = {};
    const tel = (set, soort) => {
      for (const n of set) {
        const d = dt(n);
        const km = d.getUTCFullYear() + '-' + d.getUTCMonth();
        (telMaand[km] = telMaand[km] || { v: 0, e: 0 })[soort]++;
        const w = isoWeek(d), kw = w.jaar + '-' + w.week;
        (telWeek[kw] = telWeek[kw] || { v: 0, e: 0 })[soort]++;
      }
    };
    tel(nVerhuur, 'v'); tel(nEigen, 'e');

    // Vóór de eerste verhuur (start bij Micazu) is er niets te meten: die maanden en weken blijven leeg
    const start = verhuur.reduce((m, v) => (!m || v.aankomst < m ? v.aankomst : m), '') || (eerste + '-01-01');
    const startMaand = start.slice(0, 7);
    const startWeek = isoWeek(dt(start));
    const reeks = {};   // reeks[jaar] = { maand: [{v,e,d}], week: [...] }
    for (const j of alleJaren) {
      reeks[j] = {
        maand: MAAND_KORT.map((_, m) => (j + '-' + String(m + 1).padStart(2, '0') < startMaand) ? null
          : ({ ...(telMaand[j + '-' + m] || { v: 0, e: 0 }), d: dagenInMaand(j, m) })),
        week: Array.from({ length: 53 }, (_, i) => (i >= wekenInJaar(j) || j < startWeek.jaar || (j === startWeek.jaar && i + 1 < startWeek.week)) ? null
          : { ...(telWeek[j + '-' + (i + 1)] || { v: 0, e: 0 }), d: 7 }),
      };
    }
    const meetDagen = j => j === +start.slice(0, 4) ? nachtenTussen(start, (j + 1) + '-01-01') : dagenInJaar(j);

    // 5. Kerngetallen per jaar (boekingen en omzet naar het jaar van aankomst,
    //    nachten naar het jaar waarin ze vallen)
    const perJaar = {};
    for (const j of alleJaren) {
      const vs = verhuur.filter(v => +v.aankomst.slice(0, 4) === j);
      const nv = [...nVerhuur].filter(n => +n.slice(0, 4) === j).length;
      const ne = [...nEigen].filter(n => +n.slice(0, 4) === j).length;
      const metPrijs = vs.filter(v => v.huur > 0);
      const metTermijn = vs.filter(v => v.geboekt);
      const metGasten = vs.filter(v => v.gasten > 0);
      const bronnen = {};
      vs.forEach(v => { bronnen[v.bron] = (bronnen[v.bron] || 0) + 1; });
      perJaar[j] = {
        nachten: nv,
        eigen: ne,
        bezetting: nv / meetDagen(j),
        vanaf: j === +start.slice(0, 4) && start.slice(5) !== '01-01' ? start : null,
        boekingen: vs.length,
        verblijf: vs.length ? vs.reduce((s, v) => s + v.nachten, 0) / vs.length : null,
        omzet: vs.reduce((s, v) => s + v.huur, 0),
        prijsNacht: metPrijs.length ? metPrijs.reduce((s, v) => s + v.huur, 0) / metPrijs.reduce((s, v) => s + v.nachten, 0) : null,
        termijn: metTermijn.length ? metTermijn.reduce((s, v) => s + nachtenTussen(v.geboekt, v.aankomst), 0) / metTermijn.length : null,
        gasten: metGasten.length ? metGasten.reduce((s, v) => s + v.gasten, 0) / metGasten.length : null,
        huisdieren: vs.filter(v => v.huisdieren > 0).length,
        annuleringen: annuleringen.filter(a => +a.aankomst.slice(0, 4) === j).length,
        bronnen,
      };
    }

    // 6. Dit jaar tot en met vandaag, vergeleken met vorig jaar in dezelfde periode
    const jaarNu = new Date().getFullYear();
    const totDatum = (jaar) => {
      const grens = jaar + vandaag.slice(4);          // zelfde dag en maand
      const begin = jaar + '-01-01';
      const nv = [...nVerhuur].filter(n => n >= begin && n <= grens).length;
      const dagen = nachtenTussen(begin, grens) + 1;
      const vs = verhuur.filter(v => v.aankomst >= begin && v.aankomst <= grens);
      return { nachten: nv, bezetting: nv / dagen, omzet: vs.reduce((s, v) => s + v.huur, 0), boekingen: vs.length };
    };
    // Vooruit geboekt: nachten na vandaag, en ter vergelijking wat een jaar geleden vooruit geboekt was
    const vooruit = [...nVerhuur].filter(n => n > vandaag).length;
    const jaarTerug = (jaarNu - 1) + vandaag.slice(4);
    const vooruitToen = verhuur
      .filter(v => v.geboekt && v.geboekt <= jaarTerug && v.vertrek > jaarTerug)
      .reduce((s, v) => s + [...nachten(v.aankomst > jaarTerug ? v.aankomst : iso(new Date(dt(jaarTerug).getTime() + DAG)), v.vertrek)].length, 0);

    return {
      reeks, perJaar, alleJaren, jaarNu, vandaag,
      nu: totDatum(jaarNu), vorig: totDatum(jaarNu - 1),
      vooruit, vooruitToen,
      aantalHistorie: historie.length,
      ingelezen: historie.reduce((m, h) => (h.ingelezen_op > m ? h.ingelezen_op : m), ''),
      eersteJaar: eerste,
    };
  }

  // ── Grafiek ──────────────────────────────────────────────────────────
  function waarde(p) { return p && p.d ? (p.v + (metEigen ? p.e : 0)) / p.d : null; }

  function gemiddelde() {
    // Gemiddelde van de afgeronde jaren (vóór dit jaar)
    const jaren = data.alleJaren.filter(j => j < data.jaarNu && data.perJaar[j].nachten > 0);
    if (!jaren.length) return null;
    const lengte = modus === 'maand' ? 12 : 53;
    return Array.from({ length: lengte }, (_, i) => {
      const w = jaren.map(j => waarde(data.reeks[j][modus][i])).filter(v => v != null);
      return w.length ? w.reduce((s, x) => s + x, 0) / w.length : null;
    });
  }

  function tekenGrafiek() {
    const doel = $('bz-grafiek');
    doel.textContent = '';
    // Breedte van het scherm aanhouden, zodat de tekst in de grafiek leesbaar blijft op een telefoon
    const B = Math.max(320, Math.round(doel.clientWidth || 860)), H = B < 600 ? 260 : 320, L = 40, R = 16, T = 14, O = 34;
    const n = modus === 'maand' ? 12 : 53;
    const x = i => L + (n === 1 ? 0 : i * (B - L - R) / (n - 1));
    const y = v => T + (1 - Math.min(1, v)) * (H - T - O);

    const svg = svgEl('svg', { viewBox: `0 0 ${B} ${H}`, width: '100%', role: 'img', 'aria-label': 'Bezettingsgraad per ' + modus + ', één lijn per jaar', style: 'display:block;overflow:visible;touch-action:pan-y' });

    // Raster en assen
    for (let p = 0; p <= 100; p += 25) {
      svg.append(svgEl('line', { x1: L, x2: B - R, y1: y(p / 100), y2: y(p / 100), stroke: p ? '#ece3d2' : '#cbbd9f', 'stroke-width': 1 }));
      const t = svgEl('text', { x: L - 8, y: y(p / 100) + 4, 'text-anchor': 'end', 'font-size': 11, fill: '#9a8c78' });
      t.textContent = p + '%';
      svg.append(t);
    }
    for (let i = 0; i < n; i++) {
      const stap = modus === 'maand' ? (B < 500 ? 2 : 1) : (B < 500 ? 13 : 4);
      if (i % stap !== 0) continue;
      const t = svgEl('text', { x: x(i), y: H - O + 18, 'text-anchor': 'middle', 'font-size': 11, fill: '#9a8c78' });
      t.textContent = modus === 'maand' ? MAAND_KORT[i] : 'wk ' + (i + 1);
      svg.append(t);
    }

    // Lijnen
    const lijnen = [];
    const gem = metGemiddelde ? gemiddelde() : null;
    if (gem) {
      const pad = gem.map((v, i) => v == null ? '' : (i && gem[i - 1] != null ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1)).join('');
      svg.append(svgEl('path', { d: pad, fill: 'none', stroke: '#9a8c78', 'stroke-width': 2, 'stroke-dasharray': '5 4', 'stroke-linejoin': 'round' }));
      lijnen.push({ naam: 'Gemiddelde ' + data.eersteJaar + '–' + (data.jaarNu - 1), kleur: '#9a8c78', waarden: gem, streep: true });
    }
    const jaren = [...gekozen].sort();
    for (const j of jaren) {
      const punten = data.reeks[j][modus].slice(0, n).map(waarde);
      const kleur = kleurVan(j);
      // Toekomst (nog niet voorbij) als stippellijn: dat is wat nu al geboekt is
      const grens = (j < data.jaarNu) ? n : (j > data.jaarNu ? -1 : (modus === 'maand' ? new Date().getMonth() : isoWeek(new Date()).week - 1));
      const deel = (van, tot) => punten.slice(van, tot + 1).map((v, k) => v == null ? '' : (k && punten[van + k - 1] != null ? 'L' : 'M') + x(van + k).toFixed(1) + ' ' + y(v).toFixed(1)).join('');
      if (grens >= 0) svg.append(svgEl('path', { d: deel(0, Math.min(grens, n - 1)), fill: 'none', stroke: kleur, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
      if (grens < n - 1) svg.append(svgEl('path', { d: deel(Math.max(grens, 0), n - 1), fill: 'none', stroke: kleur, 'stroke-width': 2, 'stroke-dasharray': '2 4', 'stroke-linecap': 'round' }));
      // Jaartal aan het eind van de lijn
      lijnen.push({ naam: String(j), kleur, waarden: punten, jaar: j });
    }
    // Directe labels rechts (alleen als ze niet over elkaar vallen)
    const laatsteWaarde = w => { for (let i = w.length - 1; i >= 0; i--) if (w[i] != null) return w[i]; return 0; };
    const labels = lijnen.filter(l => !l.streep).map(l => ({ l, yy: y(laatsteWaarde(l.waarden)) })).sort((a, b) => a.yy - b.yy);
    for (let k = 1; k < labels.length; k++) if (labels[k].yy - labels[k - 1].yy < 13) labels[k].yy = labels[k - 1].yy + 13;
    labels.forEach(({ l, yy }) => {
      const t = svgEl('text', { x: B - R + 6, y: yy + 4, 'font-size': 11, 'font-weight': 600, fill: '#5a4e3a' });
      t.textContent = l.naam;
      svg.append(t);
    });

    // Hover: verticale lijn en tooltip met alle jaren
    const haar = svgEl('line', { y1: T, y2: H - O, stroke: '#5a4e3a', 'stroke-width': 1, opacity: 0 });
    const stippen = svgEl('g', {});
    svg.append(haar, stippen);
    const vlak = svgEl('rect', { x: L - 10, y: 0, width: B - L - R + 20, height: H, fill: 'transparent', tabindex: 0 });
    svg.append(vlak);

    const smal = B < 600;   // op een telefoon staat de uitleg onder de grafiek in plaats van eroverheen
    const tip = el('div', { class: 'bz-tip' + (smal ? ' smal' : ''), style: 'display:none' });
    const kader = el('div', { style: 'position:relative' }, svg, tip);
    doel.append(kader);

    let actief = -1;
    const toon = i => {
      actief = i;
      haar.setAttribute('x1', x(i)); haar.setAttribute('x2', x(i)); haar.setAttribute('opacity', 0.35);
      stippen.textContent = '';
      lijnen.forEach(l => {
        const v = l.waarden[i];
        if (v == null) return;
        stippen.append(svgEl('circle', { cx: x(i), cy: y(v), r: 4, fill: l.kleur, stroke: '#fdfaf5', 'stroke-width': 2 }));
      });
      tip.textContent = '';
      tip.append(el('div', { class: 'bz-tip-kop' }, modus === 'maand' ? MAAND_LANG[i] : 'week ' + (i + 1)));
      [...lijnen].sort((a, b) => (b.jaar || 0) - (a.jaar || 0)).forEach(l => {
        const v = l.waarden[i];
        if (v == null) return;
        const p = l.jaar ? data.reeks[l.jaar][modus][i] : null;
        tip.append(el('div', { class: 'bz-tip-rij' },
          el('span', { class: 'bz-tip-lijn', style: `border-top:2px ${l.streep ? 'dashed' : 'solid'} ${l.kleur}` }),
          el('b', {}, pct(v)),
          el('span', { style: 'color:var(--text-3)' }, l.naam + (p ? ` · ${p.v} n.` : ''))));
      });
      tip.style.display = '';
      if (smal) return;
      const breed = kader.clientWidth, px = x(i) / B * breed;
      tip.style.left = Math.max(0, Math.min(breed - tip.offsetWidth, px + (px > breed / 2 ? -tip.offsetWidth - 12 : 12))) + 'px';
    };
    const verberg = () => { actief = -1; haar.setAttribute('opacity', 0); stippen.textContent = ''; tip.style.display = 'none'; };
    vlak.addEventListener('pointermove', e => {
      const r = svg.getBoundingClientRect();
      const sx = (e.clientX - r.left) / r.width * B;
      toon(Math.max(0, Math.min(n - 1, Math.round((sx - L) / ((B - L - R) / (n - 1))))));
    });
    vlak.addEventListener('pointerleave', verberg);
    vlak.addEventListener('blur', verberg);
    vlak.addEventListener('keydown', e => {
      if (e.key === 'ArrowRight') { toon(Math.min(n - 1, actief + 1)); e.preventDefault(); }
      if (e.key === 'ArrowLeft') { toon(Math.max(0, actief < 0 ? 0 : actief - 1)); e.preventDefault(); }
    });
  }

  function tekenKeuzes() {
    const doel = $('bz-keuzes');
    doel.textContent = '';
    const knop = (tekst, aan, klik, kleur, streep) => el('button', {
      class: 'bz-chip' + (aan ? ' aan' : ''), type: 'button', 'aria-pressed': aan ? 'true' : 'false', onclick: klik,
    }, el('span', { class: 'bz-chip-lijn', style: `border-top:2px ${streep ? 'dashed' : 'solid'} ${aan ? kleur : '#cbbd9f'}` }), tekst);

    const soorten = el('div', { class: 'bz-schakel' },
      el('button', { type: 'button', class: modus === 'maand' ? 'aan' : '', onclick: () => { modus = 'maand'; teken(); } }, 'Per maand'),
      el('button', { type: 'button', class: modus === 'week' ? 'aan' : '', onclick: () => { modus = 'week'; teken(); } }, 'Per week'));
    const eigen = el('label', { class: 'bz-vink' },
      el('input', { type: 'checkbox', ...(metEigen ? { checked: '' } : {}), onchange: e => { metEigen = e.target.checked; teken(); } }),
      'Eigen gebruik meetellen');
    doel.append(el('div', { class: 'bz-rij' }, soorten, eigen));

    const chips = el('div', { class: 'bz-chips' });
    [...data.alleJaren].reverse().forEach(j => {
      chips.append(knop(String(j), gekozen.has(j), () => {
        if (gekozen.has(j)) gekozen.delete(j); else gekozen.add(j);
        teken();
      }, kleurVan(j)));
    });
    chips.append(knop('Gemiddelde', metGemiddelde, () => { metGemiddelde = !metGemiddelde; teken(); }, '#9a8c78', true));
    doel.append(chips);
  }

  // ── Kerngetallen ─────────────────────────────────────────────────────
  function verschil(nu, toen, soort) {
    if (!toen) return '';
    const d = soort === 'pp' ? (nu - toen) * 100 : (nu - toen) / toen * 100;
    const teken = d > 0.5 ? '▲' : d < -0.5 ? '▼' : '●';
    return `${teken} ${d > 0 ? '+' : ''}${getal(d)}${soort === 'pp' ? ' procentpunt' : '%'} t.o.v. vorig jaar`;
  }

  function tekenTegels() {
    const { nu, vorig, jaarNu, vooruit, vooruitToen, vandaag } = data;
    const datumTekst = new Date(vandaag + 'T12:00:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'long' });
    const tegel = (label, waarde, sub) => el('div', { class: 'bz-tegel' },
      el('div', { class: 'bz-tegel-label' }, label),
      el('div', { class: 'bz-tegel-waarde' }, waarde),
      el('div', { class: 'bz-tegel-sub' }, sub));
    const doel = $('bz-tegels');
    doel.textContent = '';
    doel.append(
      tegel(`Bezetting ${jaarNu} t/m ${datumTekst}`, pct(nu.bezetting), verschil(nu.bezetting, vorig.bezetting, 'pp') || ' '),
      tegel(`Verhuurde nachten ${jaarNu}`, getal(nu.nachten), `vorig jaar zelfde periode: ${getal(vorig.nachten)}`),
      tegel(`Huuromzet ${jaarNu} t/m ${datumTekst}`, euro(nu.omzet), verschil(nu.omzet, vorig.omzet) || ' '),
      tegel('Vooruit geboekt', getal(vooruit) + ' nachten', `een jaar geleden: ${getal(vooruitToen)} nachten`));
  }

  function tekenTabel() {
    const kolommen = [
      ['Bezetting', p => pct(p.bezetting), 'Verhuurde nachten gedeeld door het aantal nachten in het jaar'],
      ['Verhuurde nachten', p => getal(p.nachten)],
      ['Boekingen', p => getal(p.boekingen)],
      ['Gem. verblijf', p => p.verblijf == null ? '–' : getal(p.verblijf, 1) + ' n.', 'Gemiddeld aantal nachten per boeking'],
      ['Huuromzet', p => euro(p.omzet), 'Huurprijs zonder schoonmaak, extra\'s en borg, naar jaar van aankomst'],
      ['Gem. per nacht', p => p.prijsNacht == null ? '–' : euro(p.prijsNacht), 'Huuromzet gedeeld door verhuurde nachten'],
      ['Gem. vooraf geboekt', p => p.termijn == null ? '–' : getal(p.termijn) + ' d.', 'Gemiddeld aantal dagen tussen boeken en aankomst'],
      ['Gem. gasten', p => p.gasten == null ? '–' : getal(p.gasten, 1)],
      ['Met huisdier', p => getal(p.huisdieren), 'Aantal boekingen met een of meer huisdieren'],
      ['Eigen gebruik', p => getal(p.eigen) + ' n.', 'Nachten geblokkeerd of zonder huurprijs (familie, onderhoud)'],
      ['Geannuleerd', p => getal(p.annuleringen)],
    ];
    const tabel = el('table', { class: 'bz-tabel' });
    tabel.append(el('thead', {}, el('tr', {}, el('th', {}, 'Jaar'), ...kolommen.map(([k, , uitleg]) => el('th', uitleg ? { title: uitleg } : {}, k)))));
    const body = el('tbody');
    [...data.alleJaren].reverse().forEach(j => {
      const p = data.perJaar[j];
      const noot = j > data.jaarNu ? ' (tot nu geboekt)' : j === data.jaarNu ? ' (incl. geboekt)'
        : p.vanaf ? ` (vanaf ${new Date(p.vanaf + 'T12:00:00').toLocaleDateString('nl-NL', { day: 'numeric', month: 'short' })})` : '';
      body.append(el('tr', {},
        el('th', {}, String(j), el('small', {}, noot)),
        ...kolommen.map(([, f]) => el('td', {}, f(p)))));
    });
    tabel.append(body);
    const doel = $('bz-tabel');
    doel.textContent = '';
    doel.append(tabel);

    // Herkomst van boekingen per jaar, als korte zin onder de tabel
    const bronTekst = [...data.alleJaren].reverse().slice(0, 4).map(j => {
      const b = data.perJaar[j].bronnen;
      const delen = ['Micazu', 'Natuurhuisje', 'Direct', 'Onbekend'].filter(k => b[k]).map(k => `${k.toLowerCase()} ${b[k]}`);
      return delen.length ? `${j}: ${delen.join(', ')}` : null;
    }).filter(Boolean).join(' · ');
    $('bz-bron').textContent = bronTekst ? 'Herkomst boekingen — ' + bronTekst + '.' : '';
  }

  function tekenMaandtabel() {
    // Tabelweergave van de grafiek (voor wie liever getallen leest)
    const n = modus === 'maand' ? 12 : 53;
    const jaren = [...gekozen].sort().reverse();
    const doel = $('bz-maandtabel');
    doel.textContent = '';
    if (!jaren.length) return;
    const tabel = el('table', { class: 'bz-tabel bz-klein' });
    tabel.append(el('thead', {}, el('tr', {}, el('th', {}, modus === 'maand' ? 'Maand' : 'Week'), ...jaren.map(j => el('th', {}, String(j))))));
    const body = el('tbody');
    for (let i = 0; i < n; i++) {
      if (modus === 'week' && jaren.every(j => !data.reeks[j].week[i])) continue;
      body.append(el('tr', {}, el('th', {}, modus === 'maand' ? MAAND_LANG[i] : String(i + 1)),
        ...jaren.map(j => { const p = data.reeks[j][modus][i]; return el('td', {}, p ? pct(waarde(p)) : '–'); })));
    }
    tabel.append(body);
    doel.append(tabel);
  }

  function teken() {
    tekenKeuzes();
    tekenGrafiek();
    tekenMaandtabel();
  }

  function tekenHistorieRegel() {
    const t = data.aantalHistorie
      ? `Historie: ${data.aantalHistorie} regels uit de Micazu-export` + (data.ingelezen ? `, ingelezen op ${new Date(data.ingelezen).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })}` : '') + '.'
      : 'Nog geen historie ingelezen: je ziet alleen de boekingen uit de app.';
    $('bz-historie').textContent = t;
  }

  // ── Openen en historie inlezen ───────────────────────────────────────
  window.toonBezetting = async function () {
    toonPagina('page-bezetting');
    if (!data) $('bz-melding').textContent = 'Laden…';
    try {
      const ruw = await window.beheerBezetting.laden();
      data = bereken(ruw);
      if (!gekozen) gekozen = new Set(data.alleJaren.filter(j => j >= data.jaarNu - 3 && j <= data.jaarNu));
      $('bz-melding').textContent = '';
      $('bz-inhoud').style.display = '';
      tekenTegels();
      teken();
      tekenTabel();
      tekenHistorieRegel();
    } catch (e) {
      $('bz-melding').textContent = '⚠ ' + (e.message || e);
    }
  };

  window.bezettingHistorieKiezen = function () { $('bz-bestand').click(); };
  window.bezettingHistorieInlezen = async function (invoer) {
    const bestand = invoer.files && invoer.files[0];
    invoer.value = '';
    if (!bestand) return;
    $('bz-historie').textContent = 'Bezig met inlezen…';
    try {
      const aantal = await window.beheerBezetting.historieInlezen(bestand);
      await window.toonBezetting();
      $('bz-historie').textContent += ` Zojuist ${aantal} regels ingelezen.`;
    } catch (e) {
      $('bz-historie').textContent = '⚠ Inlezen mislukt: ' + (e.message || e);
    }
  };

  // Grafiek opnieuw tekenen als het scherm van breedte verandert (telefoon kantelen)
  let breedteNu = 0;
  if (typeof window.addEventListener === 'function') window.addEventListener('resize', () => {
    const doel = $('bz-grafiek');
    if (!data || !doel || !doel.offsetParent || Math.abs(doel.clientWidth - breedteNu) < 20) return;
    breedteNu = doel.clientWidth;
    tekenGrafiek();
  });

  // Voor controle buiten de browser
  window.bezettingBereken = bereken;
})();
