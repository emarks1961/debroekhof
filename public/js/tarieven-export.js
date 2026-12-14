// ═══════════════════════════════════════════════════════════════════════
// tarieven-export.js — De Broekhof beheer: tarieven exporteren als PDF
//
// Vanuit Website → Tarieven. Eerst een preview waarin alle prijzen nog te
// wijzigen zijn, dan een PDF (jsPDF) met per kanaal twee tabellen:
//   www.debroekhof.nl · Natuurhuisje · Micazu  ×  Verblijf · Extra's
// met onder elke tabel een eigen commentaar.
//
// De prijzen voor de website komen uit de tarieven op het scherm; wijzigen
// in de preview geldt alleen voor de PDF. De prijzen voor Natuurhuisje en
// Micazu en het commentaar worden bewaard (tabel instellingen,
// sleutel tarieven_export) zodat ze de volgende keer weer klaarstaan.
// ═══════════════════════════════════════════════════════════════════════

(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const KANALEN = [
    { id: 'website', naam: 'www.debroekhof.nl', uitleg: 'Prijzen zoals op de website. Wijzigen hier geldt alleen voor de PDF.' },
    { id: 'natuurhuisje', naam: 'Natuurhuisje', uitleg: 'Leeg veld = niet te boeken.' },
    { id: 'micazu', naam: 'Micazu', uitleg: 'Leeg veld = niet te boeken.' },
  ];
  const DUUR = [['weekend', 'Weekend'], ['midweek', 'Midweek'], ['week', 'Week']];

  let staat = null;   // { titel, kanalen: { id: { verblijf:[], extras:[], commentaar:{verblijf, extras}, opslag } } }

  // ── Hulpjes ──────────────────────────────────────────────────────────
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined) e.append(kid);
    return e;
  };
  const getal = v => {
    if (v === null || v === undefined || String(v).trim() === '') return null;
    let t = String(v).replace(/[^\d,.-]/g, '');
    // 1.115 of 1.115,50 → duizendtallen met punt; 12,50 → komma als decimaalteken
    t = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : (/\.\d{3}$/.test(t) ? t.replace(/\./g, '') : t);
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  };
  const toon = v => (v === null || v === undefined ? '' : String(v).replace('.', ','));
  const kopie = o => JSON.parse(JSON.stringify(o));

  // Rijen uit de tarieven van de website
  function uitWebsite(t) {
    const verblijf = (t.periodes || []).map(p => ({
      sleutel: p.kort || p.naam || '', naam: p.naam || p.kort || '',
      weekend: p.weekend ?? null, midweek: p.midweek ?? null, week: p.week ?? null,
    }));
    const extras = [
      { sleutel: 'extra_persoon', naam: '7e persoon', prijs: t.extra_persoon ?? null },
      { sleutel: 'schoonmaak', naam: 'Eindschoonmaak', prijs: t.schoonmaak ?? null },
      { sleutel: 'huisdier', naam: 'Extra schoonmaak per huisdier', prijs: t.huisdier ?? null },
      { sleutel: 'bedlinnen', naam: 'Bedlinnen per persoon', prijs: t.bedlinnen ?? null },
      { sleutel: 'keukenlinnen', naam: 'Keukenlinnen per set', prijs: t.keukenlinnen ?? null },
      ...(t.extras || []).filter(x => x && x.naam).map(x => ({ sleutel: 'x:' + x.naam, naam: x.naam, prijs: x.prijs ?? null })),
      ...(t.toeristenbelasting_aan === true && t.toeristenbelasting
        ? [{ sleutel: 'toeristenbelasting', naam: 'Toeristenbelasting per persoon per nacht', prijs: t.toeristenbelasting }] : []),
    ];
    return { verblijf, extras };
  }

  // Bewaarde prijzen van een kanaal over de rijen van de website leggen
  // (rijen die er niet meer zijn vervallen, nieuwe rijen krijgen de websiteprijs)
  function samenvoegen(basis, bewaard) {
    const uit = kopie(basis);
    if (!bewaard) return uit;
    const zoek = (lijst, s) => (lijst || []).find(r => r.sleutel === s);
    uit.verblijf.forEach(r => { const b = zoek(bewaard.verblijf, r.sleutel); if (b) DUUR.forEach(([k]) => { r[k] = b[k] ?? null; }); });
    uit.extras.forEach(r => { const b = zoek(bewaard.extras, r.sleutel); if (b) r.prijs = b.prijs ?? null; });
    return uit;
  }

  // Websiteprijs + opslag % voor het verblijf, afgerond op hele euro's
  function metOpslag(basis, procent) {
    const f = 1 + (Number(procent) || 0) / 100;
    const r = v => (v === null || v === undefined ? null : Math.round(v * f));
    const uit = kopie(basis);
    uit.verblijf.forEach(x => DUUR.forEach(([k]) => { x[k] = r(x[k]); }));
    return uit;   // extra's ongewijzigd: de opslag geldt alleen voor het verblijf
  }

  // ── Preview ──────────────────────────────────────────────────────────
  window.tarievenPreview = async function (tarieven) {
    const modal = $('tx-modal');
    modal.style.display = 'block';
    $('tx-inhoud').textContent = 'Laden…';
    let bewaard = {};
    try { bewaard = await window.beheerWebsite.exportLaden(); } catch (e) { bewaard = {}; }
    const basis = uitWebsite(tarieven || {});
    staat = { titel: (tarieven && tarieven.titel) || 'Tarieven', basis, kanalen: {} };
    for (const k of KANALEN) {
      const b = (bewaard.kanalen || {})[k.id] || {};
      const rijen = k.id === 'website' ? kopie(basis) : samenvoegen(basis, b.verblijf || b.extras ? b : null);
      staat.kanalen[k.id] = {
        ...rijen,
        commentaar: { verblijf: (b.commentaar && b.commentaar.verblijf) || '', extras: (b.commentaar && b.commentaar.extras) || '' },
        opslag: b.opslag ?? '',
      };
    }
    tekenPreview();
  };

  window.tarievenPreviewSluiten = function () { $('tx-modal').style.display = 'none'; };

  function prijsInvoer(obj, sleutel) {
    return el('input', { value: toon(obj[sleutel]), inputmode: 'decimal', 'aria-label': sleutel,
      oninput: e => { obj[sleutel] = getal(e.target.value); } });
  }

  function commentaar(kanaal, soort) {
    const t = el('textarea', { class: 'tx-commentaar', rows: 2, placeholder: 'Commentaar onder deze tabel (mag leeg)',
      oninput: e => { kanaal.commentaar[soort] = e.target.value; } });
    t.value = kanaal.commentaar[soort] || '';
    return t;
  }

  function tekenPreview() {
    const doel = $('tx-inhoud');
    doel.textContent = '';
    const titel = el('input', { value: staat.titel, style: 'width:100%;padding:8px 10px;border:1.5px solid var(--border);border-radius:var(--r);font-size:.95rem;font-family:inherit',
      oninput: e => { staat.titel = e.target.value; } });
    doel.append(el('div', { class: 'field', style: 'margin:12px 0 0' }, el('label', {}, 'Titel van de PDF'), titel),
      el('p', { class: 'tf-uitleg', style: 'margin:8px 0 0' },
        'Controleer en wijzig de prijzen. Lege prijs = niet te boeken (in de PDF staat dan een streepje). De prijzen voor Natuurhuisje en Micazu en het commentaar worden bewaard voor de volgende keer.'));

    for (const k of KANALEN) {
      const kanaal = staat.kanalen[k.id];
      const kop = el('h4', {}, k.naam, k.id === 'website' ? el('span', { class: 'tx-label' }, 'alleen voor de PDF') : null);
      const hulp = k.id === 'website' ? null : el('div', { class: 'tx-hulp' },
        el('span', {}, 'Neem de websiteprijzen over, verblijf plus'),
        el('input', { value: toon(kanaal.opslag), inputmode: 'decimal', 'aria-label': 'Opslag in procent', oninput: e => { kanaal.opslag = getal(e.target.value) ?? ''; } }),
        el('span', {}, '%'),
        el('button', { type: 'button', onclick: () => {
          if (!confirm(`Alle prijzen voor ${k.naam} vervangen door de websiteprijzen${kanaal.opslag ? ' + ' + toon(kanaal.opslag) + '%' : ''}?`)) return;
          const nieuw = metOpslag(staat.basis, kanaal.opslag);
          kanaal.verblijf = nieuw.verblijf; kanaal.extras = nieuw.extras;
          tekenPreview();
        } }, 'Overnemen'));

      const verblijf = el('table', { class: 'tx-tabel' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Periode'), DUUR.map(([, l]) => el('th', {}, l + ' €')))),
        el('tbody', {}, kanaal.verblijf.map(r => el('tr', {},
          el('td', {}, r.naam), DUUR.map(([d]) => el('td', { class: 'g' }, prijsInvoer(r, d)))))));

      const extras = el('table', { class: 'tx-tabel' },
        el('thead', {}, el('tr', {}, el('th', {}, 'Omschrijving'), el('th', {}, 'Prijs €'))),
        el('tbody', {}, kanaal.extras.map(r => el('tr', {},
          el('td', {}, r.naam), el('td', { class: 'g' }, prijsInvoer(r, 'prijs'))))));

      doel.append(el('div', { class: 'tx-sectie' },
        kop, el('p', { class: 'tf-uitleg', style: 'margin:0' }, k.uitleg), hulp,
        el('h5', {}, 'Verblijf'), el('div', { class: 'tf-scroll' }, verblijf), commentaar(kanaal, 'verblijf'),
        el('h5', {}, "Extra's"), extras, commentaar(kanaal, 'extras')));
    }
  }

  // ── Bewaren ──────────────────────────────────────────────────────────
  async function bewaren() {
    const kanalen = {};
    for (const k of KANALEN) {
      const x = staat.kanalen[k.id];
      kanalen[k.id] = k.id === 'website'
        ? { commentaar: x.commentaar }
        : { verblijf: x.verblijf, extras: x.extras, commentaar: x.commentaar, opslag: x.opslag };
    }
    await window.beheerWebsite.exportOpslaan({ kanalen, bijgewerkt: new Date().toISOString() });
  }

  // ── PDF ──────────────────────────────────────────────────────────────
  const GOUD = [140, 109, 63];
  const DONKER = [45, 41, 33];
  const GRIJS = [120, 112, 100];
  const LIJN = [221, 211, 194];
  const L = 20, R = 190;

  function euroTekst(v) {
    if (v === null || v === undefined || v === '') return '–';
    const n = Number(v);
    if (!Number.isFinite(n)) return String(v);
    const heel = Math.abs(n % 1) < 0.005;
    return '€ ' + n.toLocaleString('nl-NL', { minimumFractionDigits: heel ? 0 : 2, maximumFractionDigits: 2 }) + (heel ? ',–' : '');
  }

  function afbeelding(url) {
    return fetch(url).then(r => (r.ok ? r.blob() : null)).then(b => b && new Promise(ok => {
      const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.onerror = () => ok(null); fr.readAsDataURL(b);
    })).catch(() => null);
  }

  async function maakPdf() {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const logo = await afbeelding('img/logo-mail.png');
    const datum = new Date().toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
    let y = 0;

    const tekst = (t, x, yy, opt = {}) => {
      doc.setFont('helvetica', opt.vet ? 'bold' : opt.schuin ? 'italic' : 'normal');
      doc.setFontSize(opt.pt || 10);
      doc.setTextColor(...(opt.kleur || DONKER));
      doc.text(String(t), x, yy, opt.rechts ? { align: 'right' } : undefined);
    };

    function kopPagina(kanaalNaam) {
      if (logo) doc.addImage(logo, 'PNG', L, 14, 16, 16);
      tekst('De Broekhof', L + 20, 21, { vet: true, pt: 15 });
      tekst('vakantieboerderij · Landgoed Ekeby', L + 20, 27, { pt: 9, kleur: GRIJS });
      tekst(staat.titel, R, 21, { vet: true, pt: 12, rechts: true, kleur: GOUD });
      tekst(datum, R, 27, { pt: 8.5, kleur: GRIJS, rechts: true });
      doc.setDrawColor(...LIJN); doc.setLineWidth(0.4); doc.line(L, 33, R, 33);
      tekst(kanaalNaam, L, 45, { vet: true, pt: 16 });
      y = 53;
    }

    const ruimte = nodig => {
      if (y + nodig > 280) { doc.addPage(); y = 20; }
    };

    function tabel(koppen, rijen, breedtes) {
      const x = [L];
      breedtes.forEach(b => x.push(x[x.length - 1] + b));
      ruimte(8 + 7);
      doc.setFillColor(245, 233, 208);
      doc.rect(L, y, R - L, 7, 'F');
      koppen.forEach((k, i) => tekst(k, i === 0 ? x[i] + 2 : x[i + 1] - 2, y + 4.8, { vet: true, pt: 8.5, rechts: i > 0 }));
      y += 7;
      rijen.forEach((rij, n) => {
        doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
        const regels = doc.splitTextToSize(String(rij[0]), breedtes[0] - 4);
        const h = Math.max(6.5, regels.length * 4.2 + 2.6);
        ruimte(h);
        if (n % 2 === 1) { doc.setFillColor(250, 247, 241); doc.rect(L, y, R - L, h, 'F'); }
        regels.forEach((r, i) => tekst(r, x[0] + 2, y + 4.4 + i * 4.2, { pt: 9.5 }));
        rij.slice(1).forEach((c, i) => tekst(c, x[i + 2] - 2, y + 4.4, { pt: 9.5, rechts: true, kleur: c === '–' ? GRIJS : DONKER }));
        y += h;
        doc.setDrawColor(...LIJN); doc.setLineWidth(0.2); doc.line(L, y, R, y);
      });
      y += 2;
    }

    function opmerking(t) {
      if (!String(t || '').trim()) { y += 4; return; }
      doc.setFont('helvetica', 'italic'); doc.setFontSize(9);
      const regels = doc.splitTextToSize(String(t).trim(), R - L);
      ruimte(regels.length * 4.2 + 4);
      regels.forEach(r => { tekst(r, L, y + 3.5, { schuin: true, pt: 9, kleur: GRIJS }); y += 4.2; });
      y += 6;
    }

    function tussenkop(t) {
      ruimte(16);
      tekst(t.toUpperCase(), L, y + 2, { vet: true, pt: 9, kleur: GOUD });
      y += 5;
    }

    KANALEN.forEach((k, i) => {
      if (i > 0) doc.addPage();
      const kanaal = staat.kanalen[k.id];
      kopPagina(k.naam);
      tussenkop('Verblijf');
      tabel(['Periode', 'Weekend', 'Midweek', 'Week'],
        kanaal.verblijf.map(r => [r.naam, euroTekst(r.weekend), euroTekst(r.midweek), euroTekst(r.week)]),
        [110, 20, 20, 20]);
      opmerking(kanaal.commentaar.verblijf);
      tussenkop("Extra's");
      tabel(['Omschrijving', 'Prijs'], kanaal.extras.map(r => [r.naam, euroTekst(r.prijs)]), [140, 30]);
      opmerking(kanaal.commentaar.extras);
    });

    // Voettekst met paginanummer
    const n = doc.getNumberOfPages();
    for (let p = 1; p <= n; p++) {
      doc.setPage(p);
      tekst(`De Broekhof · ${staat.titel}`, L, 290, { pt: 7.5, kleur: GRIJS });
      tekst(`pagina ${p} van ${n}`, R, 290, { pt: 7.5, kleur: GRIJS, rechts: true });
    }
    return doc;
  }

  window.tarievenPdfMaken = async function () {
    if (!staat) return;
    const knop = $('tx-pdf');
    knop.disabled = true;
    const oud = knop.textContent;
    knop.textContent = '⏳ Bezig…';
    try {
      try { await bewaren(); } catch (e) { console.warn('Tarieven-export niet bewaard:', e); }
      const doc = await maakPdf();
      const naam = (staat.titel || 'Tarieven').replace(/[\\/:*?"<>|]/g, '-').trim() + '.pdf';
      doc.save(naam);
    } catch (e) {
      alert('PDF maken mislukt: ' + (e.message || e));
    } finally {
      knop.disabled = false;
      knop.textContent = oud;
    }
  };

  // Voor controle buiten de browser
  window.tarievenExport = { uitWebsite, samenvoegen, metOpslag, euroTekst, maakPdf, zetStaat: s => { staat = s; } };
})();
