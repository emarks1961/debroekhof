// ═══════════════════════════════════════════════════════════════════════
// website-beheer.js — De Broekhof beheer: tabblad "Website"
//
// Teksten, tarieven en foto's van www.debroekhof.nl bewerken. Opslaan gaat
// via /api/actie (website-opslaan); daarna bouwt Netlify de website opnieuw.
// Foto's gaan via window.beheerWebsite.fotoUploaden naar Supabase Storage.
// ═══════════════════════════════════════════════════════════════════════

(function () {
  'use strict';

  // Welke velden per onderdeel. t: tekst (één regel), lang (alinea's),
  // getal, lijst (rijen met eigen velden), fotos (vast: vast aantal plekken)
  const SCHEMA = [
    { sleutel: 'kop', titel: 'Bovenaan de pagina', velden: [
      { v: 'label', l: 'Regel boven de titel' },
      { v: 'titel', l: 'Titel' },
      { v: 'intro', l: 'Introtekst', t: 'lang' },
      { v: 'fotos', l: "Foto's naast de titel (de eerste is de grote)", t: 'fotos', vast: 3 },
    ] },
    { sleutel: 'score', titel: 'Beoordeling', velden: [
      { v: 'cijfer', l: 'Cijfer (bijv. 9,1)' },
      { v: 'oordeel', l: 'Oordeel (bijv. Uitstekend)' },
      { v: 'aantal', l: 'Aantal beoordelingen' },
      { v: 'bron', l: 'Bron (bijv. Micazu)' },
    ] },
    { sleutel: 'huis', titel: 'Het huis', velden: [
      { v: 'tekst', l: 'Tekst (lege regel = nieuwe alinea)', t: 'lang' },
      { v: 'kaarten', l: 'Blokjes', t: 'lijst', kol: [['label', 'Kopje'], ['titel', 'Titel'], ['tekst', 'Tekst']] },
    ] },
    { sleutel: 'rondkijken', titel: 'Rondkijken (fotogalerij)', velden: [
      { v: 'tekst', l: 'Tekst onder de kop' },
      { v: 'fotos', l: "Foto's", t: 'fotos' },
    ] },
    { sleutel: 'voorzieningen', titel: 'Alles wat je nodig hebt', velden: [
      { v: 'lijst', l: 'Voorzieningen (één per regel)', t: 'lang' },
      { v: 'opmerking', l: 'Opmerking eronder' },
    ] },
    { sleutel: 'omgeving', titel: 'De omgeving', velden: [
      { v: 'tekst', l: 'Tekst (lege regel = nieuwe alinea)', t: 'lang' },
      { v: 'plekken', l: 'Uitjes in de buurt', t: 'lijst', kol: [['naam', 'Naam'], ['tekst', 'Omschrijving'], ['afstand', 'Afstand']] },
      { v: 'fotos', l: "Foto's (de eerste is de grote)", t: 'fotos', vast: 3 },
    ] },
    { sleutel: 'tarieven', titel: 'Tarieven en rekenhulp', velden: [
      { v: 'titel', l: 'Kop (bijv. Tarieven 2026–2027)' },
      { v: 'tekst', l: 'Toelichting', t: 'lang' },
      { v: 'periodes', l: 'Periodes (prijs leeg = niet te boeken; zonder datums = alle overige dagen; met vaste wisseldag = alleen hele weken van die dag tot die dag)', t: 'lijst',
        kol: [['naam', 'Periode in de tabel'], ['kort', 'Korte naam'], ['van', 'Aankomst vanaf', 'datum'], ['tot', 'Tot (eerste dag erna)', 'datum'],
              ['wissel', 'Wisseldag', 'keuze', [['', 'vrijdag of maandag'], ['vrijdag', 'alleen vrijdag, hele weken'], ['maandag', 'alleen maandag, hele weken']]],
              ['weekend', 'Weekend €', 'getal'], ['midweek', 'Midweek €', 'getal'], ['week', 'Week €', 'getal']] },
      { v: 'extra_persoon', l: '7e persoon €', t: 'getal' },
      { v: 'schoonmaak', l: 'Eindschoonmaak €', t: 'getal' },
      { v: 'huisdier', l: 'Extra schoonmaak per huisdier €', t: 'getal' },
      { v: 'bedlinnen', l: 'Bedlinnen per persoon €', t: 'getal' },
      { v: 'keukenlinnen', l: 'Keukenlinnen per set €', t: 'getal' },
      { v: 'extras', l: "Overige extra's (keuzelijst in de rekenhulp, bijv. kinderbedje)", t: 'lijst', kol: [['naam', 'Omschrijving'], ['prijs', 'Prijs €', 'getal']] },
      { v: 'lastminute_aan', l: 'Last-minute korting geven', t: 'janee' },
      { v: 'lastminute_weken', l: 'Last-minute: aankomst binnen (weken)', t: 'getal' },
      { v: 'lastminute_procent', l: 'Last-minute: korting op de huur (%)', t: 'getal' },
      { v: 'toeristenbelasting_aan', l: 'Toeristenbelasting rekenen bij een nieuwe boeking', t: 'janee' },
      { v: 'toeristenbelasting', l: 'Toeristenbelasting per persoon per nacht €', t: 'getal' },
      { v: 'opmerking', l: 'Extra opmerking onder de tarieven (mag leeg)', t: 'lang' },
    ] },
    { sleutel: 'beheerder', titel: 'Informatie van de beheerder (pop-up bij de rekenhulp)', velden: [
      { v: 'tekst', l: 'Tekst (lege regel = nieuwe alinea)', t: 'lang' },
    ] },
    { sleutel: 'ervaringen', titel: 'Wat gasten waarderen', velden: [
      { v: 'punten', l: 'Punten', t: 'lijst', kol: [['titel', 'Titel'], ['tekst', 'Tekst']] },
    ] },
    { sleutel: 'familie', titel: 'Een familiehuis', velden: [
      { v: 'titel', l: 'Kop' },
      { v: 'tekst', l: 'Tekst', t: 'lang' },
    ] },
  ];

  let inhoud = null;      // wat op het scherm staat
  let gewijzigd = false;

  const $ = id => document.getElementById(id);
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'style') e.style.cssText = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined) e.append(kid);
    return e;
  };

  function melding(tekst, soort) {
    const m = $('wb-melding');
    m.textContent = tekst || '';
    m.className = soort ? 'status ' + soort : '';
    m.style.display = tekst ? '' : 'none';
  }

  function markeer() {
    gewijzigd = true;
    $('wb-opslaan').disabled = false;
    melding('');
  }

  // ── Velden ───────────────────────────────────────────────────────────
  const KNOP = 'background:transparent;border:1.5px solid var(--border);border-radius:var(--r);color:var(--text-2);cursor:pointer;padding:6px 10px;font-size:.8rem';

  function invoer(obj, sleutel, soort, label, opties) {
    const waarde = obj[sleutel] === null || obj[sleutel] === undefined ? '' : obj[sleutel];
    const bij = e => {
      const v = e.target.value;
      obj[sleutel] = soort === 'getal' ? (v.trim() === '' ? null : Number(v.replace(',', '.')))
        : soort === 'datum' ? (v || null) : v;
      markeer();
    };
    if (soort === 'lang') {
      return el('textarea', { rows: 4, 'aria-label': label, oninput: bij,
        style: 'width:100%;padding:10px 13px;border:1.5px solid var(--border);border-radius:var(--r);font-family:Raleway,sans-serif;font-size:.93rem;color:var(--text);background:#fff;resize:vertical;line-height:1.5' }, String(waarde));
    }
    if (soort === 'datum') return el('input', { type: 'date', value: String(waarde), 'aria-label': label, onchange: bij });
    if (soort === 'keuze') {
      const s = el('select', { 'aria-label': label, onchange: bij }, ...opties.map(([w, t]) => el('option', { value: w }, t)));
      s.value = String(waarde);
      return s;
    }
    return el('input', { value: String(waarde), 'aria-label': label, oninput: bij,
      inputmode: soort === 'getal' ? 'decimal' : undefined });
  }

  function knoppen(lijst, n, opnieuw, magWeg = true) {
    const zet = (a, b) => { [lijst[a], lijst[b]] = [lijst[b], lijst[a]]; markeer(); opnieuw(); };
    return el('div', { style: 'display:flex;gap:4px;flex-shrink:0' },
      el('button', { type: 'button', style: KNOP, title: 'Omhoog', disabled: n === 0, onclick: () => zet(n, n - 1) }, '↑'),
      el('button', { type: 'button', style: KNOP, title: 'Omlaag', disabled: n === lijst.length - 1, onclick: () => zet(n, n + 1) }, '↓'),
      magWeg ? el('button', { type: 'button', class: 'del-btn', title: 'Weghalen',
        onclick: () => { if (confirm('Weghalen?')) { lijst.splice(n, 1); markeer(); opnieuw(); } } }, '×') : null);
  }

  function lijstVeld(obj, veld) {
    const doos = el('div');
    const teken = () => {
      const lijst = obj[veld.v] = obj[veld.v] || [];
      doos.textContent = '';
      lijst.forEach((rij, n) => {
        const cellen = veld.kol.map(([k, l, s, o]) => el('div', { style: s === 'getal' ? 'flex:0 0 90px' : s === 'datum' || s === 'keuze' ? 'flex:0 0 150px' : 'flex:1 1 160px' },
          el('div', { style: 'font-size:.68rem;color:var(--text-3);margin-bottom:2px' }, l), invoer(rij, k, s, l, o)));
        doos.append(el('div', { class: 'field', style: 'display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;padding:10px;border:1px solid var(--border);border-radius:var(--r);margin-bottom:8px;background:#fff' },
          cellen, knoppen(lijst, n, teken)));
      });
      doos.append(el('button', { type: 'button', class: 'add-btn', onclick: () => {
        lijst.push(Object.fromEntries(veld.kol.map(([k, , s]) => [k, s === 'getal' ? null : '']))); markeer(); teken();
      } }, '+ Toevoegen'));
    };
    teken();
    return doos;
  }

  function kiesBestand() {
    return new Promise(ok => {
      const i = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', style: 'display:none' });
      i.addEventListener('change', () => { ok(i.files[0] || null); i.remove(); });
      document.body.append(i);
      i.click();
    });
  }

  async function uploaden(knop) {
    const bestand = await kiesBestand();
    if (!bestand) return null;
    const oud = knop.textContent;
    knop.disabled = true; knop.textContent = 'Uploaden…';
    try {
      return await window.beheerWebsite.fotoUploaden(bestand);
    } catch (e) {
      melding('Foto uploaden mislukt: ' + e.message, 'fail');
      return null;
    } finally {
      knop.disabled = false; knop.textContent = oud;
    }
  }

  function fotoVeld(obj, veld) {
    const doos = el('div');
    const teken = () => {
      const lijst = obj[veld.v] = obj[veld.v] || [];
      doos.textContent = '';
      lijst.forEach((f, n) => {
        const vervang = el('button', { type: 'button', style: KNOP, onclick: async e => {
          const nieuw = await uploaden(e.currentTarget);
          if (!nieuw) return;
          lijst[n] = Object.assign({ alt: f.alt }, nieuw); markeer(); teken();
        } }, 'Vervangen');
        doos.append(el('div', { style: 'display:flex;flex-wrap:wrap;gap:10px;align-items:center;padding:10px;border:1px solid var(--border);border-radius:var(--r);margin-bottom:8px;background:#fff' },
          el('img', { src: window.beheerWebsite.fotoUrl(f), alt: '', loading: 'lazy',
            style: 'width:110px;height:74px;object-fit:cover;border-radius:3px;background:var(--bg);flex-shrink:0' }),
          el('div', { style: 'flex:1 1 200px' },
            el('div', { style: 'font-size:.68rem;color:var(--text-3);margin-bottom:2px' }, 'Beschrijving (voor Google en schermlezers)'),
            el('div', { class: 'field', style: 'margin:0' }, invoer(f, 'alt', 't', 'Beschrijving'))),
          el('div', { style: 'display:flex;gap:4px;align-items:center' }, vervang,
            veld.vast ? null : knoppen(lijst, n, teken))));
      });
      if (!veld.vast) {
        doos.append(el('button', { type: 'button', class: 'add-btn', onclick: async e => {
          const nieuw = await uploaden(e.currentTarget);
          if (!nieuw) return;
          lijst.push(Object.assign({ alt: '' }, nieuw)); markeer(); teken();
        } }, "+ Foto toevoegen"));
      }
    };
    teken();
    return doos;
  }

  // ── Tarieven: eigen, overzichtelijker opmaak ───────────────────────
  // Periodes als tabel, bijkomende kosten in een raster, last-minute op één
  // regel, en een knop om de tarieven als PDF te exporteren.
  const CEL = 'width:100%;padding:7px 8px;border:1.5px solid var(--border);border-radius:var(--r);font-family:Raleway,sans-serif;font-size:.85rem;color:var(--text);background:#fff;box-sizing:border-box';

  function celInvoer(obj, sleutel, soort, label, opties) {
    const e = invoer(obj, sleutel, soort, label, opties);
    e.style.cssText = CEL + (soort === 'getal' ? ';text-align:right' : '');
    return e;
  }

  function blok(titel, uitleg, ...inhoudBlok) {
    return el('div', { class: 'tf-blok' },
      el('h4', { class: 'tf-kop' }, titel),
      uitleg ? el('p', { class: 'tf-uitleg' }, uitleg) : null,
      ...inhoudBlok);
  }

  // Elke periode als blok van twee regels: naam bovenaan, datums en prijzen eronder
  function periodeTabel(obj, veld) {
    const doos = el('div');
    const kol = Object.fromEntries(veld.kol.map(k => [k[0], k]));
    const cel = (rij, k, klasse, label) => {
      const [, l, s, o] = kol[k];
      return el('div', { class: 'tf-cel ' + klasse }, el('span', { class: 'tf-mini' }, label || l), celInvoer(rij, k, s, l, o));
    };
    const teken = () => {
      const lijst = obj.periodes = obj.periodes || [];
      doos.textContent = '';
      lijst.forEach((rij, n) => {
        doos.append(el('div', { class: 'tf-periode' },
          cel(rij, 'naam', 'tf-p-naam', 'Periode in de tabel'),
          cel(rij, 'kort', 'tf-p-kort', 'Korte naam'),
          el('div', { class: 'tf-p-knop' }, knoppen(lijst, n, teken)),
          cel(rij, 'van', 'tf-p-van', 'Aankomst vanaf'),
          cel(rij, 'tot', 'tf-p-tot', 'Tot (dag erna)'),
          cel(rij, 'wissel', 'tf-p-wissel', 'Wisseldag'),
          cel(rij, 'weekend', 'tf-p-prijs', 'Weekend €'),
          cel(rij, 'midweek', 'tf-p-prijs', 'Midweek €'),
          cel(rij, 'week', 'tf-p-prijs', 'Week €')));
      });
      doos.append(el('button', { type: 'button', class: 'add-btn', onclick: () => {
        lijst.push(Object.fromEntries(veld.kol.map(([k, , s]) => [k, s === 'getal' ? null : '']))); markeer(); teken();
      } }, '+ Periode toevoegen'));
    };
    teken();
    return doos;
  }

  function extrasTabel(obj) {
    const doos = el('div');
    const teken = () => {
      const lijst = obj.extras = obj.extras || [];
      doos.textContent = '';
      if (lijst.length) {
        doos.append(el('table', { class: 'tf-tabel tf-smal' },
          el('thead', {}, el('tr', {}, el('th', {}, 'Omschrijving'), el('th', { class: 'r' }, 'Prijs €'), el('th', {}, ''))),
          el('tbody', {}, lijst.map((rij, n) => el('tr', {},
            el('td', { class: 'tf-naam' }, celInvoer(rij, 'naam', 't', 'Omschrijving')),
            el('td', { class: 'tf-getal' }, celInvoer(rij, 'prijs', 'getal', 'Prijs')),
            el('td', { class: 'tf-acties' }, knoppen(lijst, n, teken)))))));
      }
      doos.append(el('button', { type: 'button', class: 'add-btn', onclick: () => {
        lijst.push({ naam: '', prijs: null }); markeer(); teken();
      } }, "+ Extra toevoegen"));
    };
    teken();
    return doos;
  }

  function tarievenKaart(def) {
    const obj = inhoud.tarieven = inhoud.tarieven || {};
    const veld = v => def.velden.find(x => x.v === v);
    const getalVeld = (v, label) => el('div', { class: 'tf-getalveld' },
      el('label', {}, label), el('div', { class: 'tf-euro' }, el('span', {}, '€'), celInvoer(obj, v, 'getal', label)));

    const lm = el('input', { type: 'checkbox', checked: obj.lastminute_aan === true, 'aria-label': 'Last-minute korting geven',
      style: 'width:18px;height:18px;accent-color:var(--gold);flex-shrink:0',
      onchange: e => { obj.lastminute_aan = e.target.checked; markeer(); } });
    const klein = (v, label) => { const i = celInvoer(obj, v, 'getal', label); i.style.width = '64px'; return i; };
    const tb = el('input', { type: 'checkbox', checked: obj.toeristenbelasting_aan === true, 'aria-label': 'Toeristenbelasting rekenen',
      style: 'width:18px;height:18px;accent-color:var(--gold);flex-shrink:0',
      onchange: e => { obj.toeristenbelasting_aan = e.target.checked; markeer(); } });

    const body = el('div', { class: 'cat-body' },
      el('div', { class: 'tf-exportbalk' },
        el('span', {}, 'Tarieven als PDF, met aparte tabellen voor Natuurhuisje en Micazu.'),
        el('button', { type: 'button', class: 'btn ghost', onclick: () => window.tarievenPreview(obj) }, '📄 Exporteren als PDF')),
      blok('Kop en toelichting', null,
        el('div', { class: 'field' }, el('label', {}, veld('titel').l), invoer(obj, 'titel', 't', veld('titel').l)),
        el('div', { class: 'field', style: 'margin-bottom:0' }, el('label', {}, veld('tekst').l), invoer(obj, 'tekst', 'lang', veld('tekst').l))),
      blok('Prijzen per periode',
        'Prijs leeg = niet te boeken. Een periode zonder datums geldt voor alle overige dagen. Met een vaste wisseldag zijn alleen hele weken van die dag tot die dag te boeken. "Tot" is de eerste dag ná de periode.',
        periodeTabel(obj, veld('periodes'))),
      blok('Bijkomende kosten', null,
        el('div', { class: 'tf-raster' },
          getalVeld('extra_persoon', '7e persoon'),
          getalVeld('schoonmaak', 'Eindschoonmaak'),
          getalVeld('huisdier', 'Extra schoonmaak per huisdier'),
          getalVeld('bedlinnen', 'Bedlinnen per persoon'),
          getalVeld('keukenlinnen', 'Keukenlinnen per set'))),
      blok("Overige extra's", 'Keuzelijst in de rekenhulp, bijvoorbeeld een kinderbedje.', extrasTabel(obj)),
      blok('Last-minute korting', null,
        el('div', { class: 'tf-lm' }, lm,
          el('span', {}, 'Bij aankomst binnen'), klein('lastminute_weken', 'Weken'),
          el('span', {}, 'weken'), klein('lastminute_procent', 'Procent'), el('span', {}, '% korting op de huur'))),
      blok('Toeristenbelasting',
        'Aangevinkt komt er bij elke nieuwe boeking een post Toeristenbelasting bij: personen × nachten × dit bedrag. Die telt mee in de totale huursom en dus in het restant. Bestaande boekingen veranderen niet.',
        el('div', { class: 'tf-lm' }, tb,
          el('span', {}, 'Rekenen, €'), klein('toeristenbelasting', 'Bedrag per persoon per nacht'),
          el('span', {}, 'per persoon per nacht'))),
      blok('Extra opmerking onder de tarieven', 'Mag leeg blijven.',
        invoer(obj, 'opmerking', 'lang', 'Extra opmerking')));

    const pijl = el('span', { style: 'color:var(--text-3)' }, '▸');
    const kop = el('div', { class: 'cat-header', onclick: () => { body.hidden = !body.hidden; pijl.textContent = body.hidden ? '▸' : '▾'; } },
      el('span', { style: "font-family:'Cormorant Garamond',serif;font-size:1.1rem;font-weight:700;color:var(--text)" }, def.titel), pijl);
    body.hidden = true;
    return el('div', { class: 'cat-card', style: 'background:var(--card)' }, kop, body);
  }

  function onderdeel(def) {
    if (def.sleutel === 'tarieven') return tarievenKaart(def);
    const obj = inhoud[def.sleutel] = inhoud[def.sleutel] || {};
    const getallen = def.velden.filter(v => v.t === 'getal');
    const body = el('div', { class: 'cat-body' });
    def.velden.filter(v => v.t !== 'getal').forEach(v => {
      const label = el('label', {}, v.l);
      let veld;
      if (v.t === 'janee') {
        veld = el('input', { type: 'checkbox', 'aria-label': v.l, checked: obj[v.v] === true,
          style: 'width:20px;height:20px;accent-color:var(--gold)',
          onchange: e => { obj[v.v] = e.target.checked; markeer(); } });
        body.append(el('div', { class: 'field', style: 'display:flex;align-items:center;gap:10px' },
          veld, el('span', { style: 'font-size:.9rem;color:var(--text)' }, v.l)));
        return;
      }
      if (v.t === 'lijst') veld = lijstVeld(obj, v);
      else if (v.t === 'fotos') veld = fotoVeld(obj, v);
      else veld = invoer(obj, v.v, v.t, v.l);
      body.append(el('div', { class: 'field' }, label, veld));
    });
    if (getallen.length) {
      body.append(el('div', { style: 'display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px' },
        getallen.map(v => el('div', { class: 'field', style: 'margin:0' }, el('label', {}, v.l), invoer(obj, v.v, 'getal', v.l)))));
    }
    const kop = el('div', { class: 'cat-header', onclick: () => { body.hidden = !body.hidden; pijl.textContent = body.hidden ? '▸' : '▾'; } },
      el('span', { style: "font-family:'Cormorant Garamond',serif;font-size:1.1rem;font-weight:700;color:var(--text)" }, def.titel));
    const pijl = el('span', { style: 'color:var(--text-3)' }, '▸');
    kop.append(pijl);
    body.hidden = true;
    return el('div', { class: 'cat-card', style: 'background:var(--card)' }, kop, body);
  }

  // ── Agenda-koppelingen (Micazu, Natuurhuisje) ──────────────────────
  // Per site twee links: die van de site (zodat hun boekingen hier bezet staan) en die van
  // ons (die je bij de site invult, zodat onze boekingen daar bezet staan).
  const SITES = [
    { site: 'natuurhuisje', naam: 'Natuurhuisje', waar: 'In Natuurhuisje: Beschikbaarheid → Export kalender → de link bij Export.' },
    { site: 'micazu', naam: 'Micazu', waar: 'In Micazu bij het agendabeheer van De Broekhof: de exportlink (iCal).' },
  ];

  function agendaKaart() {
    const body = el('div', { class: 'cat-body' }, el('p', { style: 'color:var(--text-3)' }, 'Laden…'));
    const pijl = el('span', { style: 'color:var(--text-3)' }, '▸');
    const kop = el('div', { class: 'cat-header', onclick: () => { body.hidden = !body.hidden; pijl.textContent = body.hidden ? '▸' : '▾'; } },
      el('span', { style: "font-family:'Cormorant Garamond',serif;font-size:1.1rem;font-weight:700;color:var(--text)" }, 'Agenda-koppelingen (Micazu, Natuurhuisje)'),
      pijl);
    body.hidden = true;

    const veldStijl = 'width:100%;padding:9px 12px;border:1.5px solid var(--border);border-radius:var(--r);font-size:.85rem;box-sizing:border-box';
    const teken = (agendas, bericht) => {
      body.textContent = '';
      body.append(el('p', { style: 'font-size:.85rem;color:var(--text-2);margin:0 0 12px' },
        'Zo blijven de agenda\'s van de boekingssites, deze app en de website gelijk. Een boeking op de ene site staat binnen een paar uur op de andere als bezet (hoe snel hangt af van de site).'));
      if (bericht) body.append(el('div', { class: 'status ' + bericht.soort, style: 'margin:0 0 12px' }, bericht.tekst));
      SITES.forEach(s => {
        const a = agendas[s.site] || {};
        const invoerVeld = el('input', { type: 'url', style: veldStijl, placeholder: 'https://…', value: a.importLink || '' });
        const opslaan = el('button', { type: 'button', class: 'btn primary', style: 'margin-top:6px', onclick: async () => {
          opslaan.disabled = true; opslaan.textContent = 'Controleren…';
          const res = await window.beheerWebsite.agendaOpslaan(s.site, invoerVeld.value);
          if (res && res.status === 'ok') teken(res.agendas, { soort: 'ok', tekst: `${s.naam}: ${res.message}` });
          else { opslaan.disabled = false; opslaan.textContent = 'Opslaan'; teken(agendas, { soort: 'fail', tekst: `${s.naam}: ${(res && res.message) || 'Opslaan mislukt'}` }); }
        } }, 'Opslaan');
        const status = a.importIngesteld
          ? (a.importViaNetlify ? '✓ Gekoppeld (link staat in Netlify).' : '✓ Gekoppeld.')
          : 'Nog niet gekoppeld.';
        const exportVeld = el('input', { type: 'text', readonly: true, style: veldStijl + ';background:#f6f4ef', value: a.exportLink || 'Nog niet beschikbaar (ICAL_EXPORT_TOKEN ontbreekt in Netlify)' });
        const kopieer = el('button', { type: 'button', class: 'btn ghost', style: 'margin-top:6px', disabled: !a.exportLink, onclick: async () => {
          try { await navigator.clipboard.writeText(a.exportLink); kopieer.textContent = '✓ Gekopieerd'; }
          catch (e) { exportVeld.select(); kopieer.textContent = 'Kopieer met Ctrl/Cmd+C'; }
          setTimeout(() => { kopieer.textContent = 'Kopieer link'; }, 2500);
        } }, 'Kopieer link');
        body.append(el('div', { style: 'border:1px solid var(--border);border-radius:6px;padding:12px 14px;margin-bottom:12px' },
          el('div', { style: 'font-weight:700;color:var(--text);margin-bottom:8px' }, s.naam),
          el('div', { class: 'field' },
            el('label', {}, `1. Agenda van ${s.naam} ophalen — ${status}`),
            el('p', { style: 'font-size:.78rem;color:var(--text-3);margin:0 0 4px' }, s.waar + ' Plak die link hier en klik op Opslaan. Leeg maken en opslaan = koppeling uit.'),
            invoerVeld, opslaan),
          el('div', { class: 'field', style: 'margin-bottom:0' },
            el('label', {}, `2. Onze agenda naar ${s.naam} sturen`),
            el('p', { style: 'font-size:.78rem;color:var(--text-3);margin:0 0 4px' }, `Kopieer deze link en plak hem in ${s.naam} bij het importeren van een kalender. Deel hem verder met niemand.`),
            exportVeld, kopieer)));
      });
    };

    window.beheerWebsite.agendas().then(res => {
      if (res && res.status === 'ok') teken(res.agendas);
      else { body.textContent = ''; body.append(el('div', { class: 'status fail' }, (res && res.message) || 'Laden mislukt')); }
    });
    return el('div', { class: 'cat-card', style: 'background:var(--card)' }, kop, body);
  }

  function tekenAlles(laatst) {
    const doel = $('wb-inhoud');
    doel.textContent = '';
    SCHEMA.forEach(def => doel.append(onderdeel(def)));
    doel.append(agendaKaart());
    $('wb-laatst').textContent = laatst
      ? `Laatst opgeslagen ${new Date(laatst.op).toLocaleString('nl-NL', { dateStyle: 'long', timeStyle: 'short' })}${laatst.door ? ' door ' + laatst.door : ''}.`
      : 'Nog niets aangepast: je ziet de teksten die nu op de website staan.';
    gewijzigd = false;
    $('wb-opslaan').disabled = true;
  }

  // ── Laden en opslaan ─────────────────────────────────────────────────
  window.toonWebsite = async function () {
    toonPagina('page-website');
    if (inhoud && gewijzigd) return;     // niet-opgeslagen werk niet weggooien
    $('wb-inhoud').textContent = 'Laden…';
    melding('');
    const res = await window.beheerWebsite.laden();
    if (!res || res.status !== 'ok') {
      $('wb-inhoud').textContent = '';
      melding((res && res.message) || 'Laden mislukt', 'fail');
      return;
    }
    inhoud = res.inhoud;
    tekenAlles(res.laatst);
  };

  window.websiteOpslaan = async function () {
    if (!inhoud) return;
    const knop = $('wb-opslaan');
    knop.disabled = true;
    melding('Bezig met opslaan…', 'bezig');
    const res = await window.beheerWebsite.opslaan(inhoud);
    if (!res || res.status !== 'ok') {
      knop.disabled = false;
      melding((res && res.message) || 'Opslaan mislukt', 'fail');
      return;
    }
    gewijzigd = false;
    $('wb-laatst').textContent = `Laatst opgeslagen ${new Date().toLocaleString('nl-NL', { dateStyle: 'long', timeStyle: 'short' })}${window.BROEKHOF.naam ? ' door ' + window.BROEKHOF.naam : ''}.`;
    melding(res.message, 'ok');
  };

  window.addEventListener('beforeunload', e => { if (gewijzigd) { e.preventDefault(); e.returnValue = ''; } });
})();
