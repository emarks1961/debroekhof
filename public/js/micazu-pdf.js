// ═══════════════════════════════════════════════════════════════════════
// micazu-pdf.js — huurdergegevens uit het Micazu-bestand "Boeking details"
//                 of het Natuurhuisje-"boekingsoverzicht"
//
// In Micazu kun je per boeking een PDF downloaden met adres, telefoon en
// e-mail van de huurder. Die staan niet in de acceptatiemail. Dit script
// leest de PDF in de browser (pdf.js, pas geladen als het nodig is).
//
//   const g = await leesMicazuPdf(bestand);   // { voornaam, adres, ... }
//   const g = await leesBoekingPdf(bestand);   // herkent Micazu of Natuurhuisje (g.bron)
//   raadAanhef('Henricus')                     // 'heer'
// ═══════════════════════════════════════════════════════════════════════

(function () {
  'use strict';

  // pdf.js 3.11.174 staat in de app zelf (js/pdfjs), zodat het niet van een CDN afhangt
  const PDFJS = new URL('pdfjs/', document.currentScript ? document.currentScript.src : location.href).href;
  let pdfjsBelofte = null;

  function laadPdfJs() {
    if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
    if (!pdfjsBelofte) {
      pdfjsBelofte = new Promise((ok, mis) => {
        const s = document.createElement('script');
        s.src = PDFJS + 'pdf.min.js';
        s.onload = () => {
          window.pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
          ok(window.pdfjsLib);
        };
        s.onerror = () => { pdfjsBelofte = null; mis(new Error('PDF-lezer kon niet worden geladen')); };
        document.head.appendChild(s);
      });
    }
    return pdfjsBelofte;
  }

  // Tekst per regel: stukjes met (bijna) dezelfde hoogte op de pagina horen bij elkaar.
  // metPositie: elk stukje als { x, t } in plaats van alleen de tekst.
  async function pdfRegels(bestand, metPositie) {
    const pdfjs = await laadPdfJs();
    const pdf = await pdfjs.getDocument({ data: new Uint8Array(await bestand.arrayBuffer()) }).promise;
    const regels = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const items = (await (await pdf.getPage(p)).getTextContent()).items.filter(i => i.str.trim());
      const groepen = [];
      for (const it of items) {
        const y = it.transform[5], x = it.transform[4];
        let g = groepen.find(g => Math.abs(g.y - y) < 3);
        if (!g) groepen.push(g = { y, delen: [] });
        g.delen.push({ x, t: it.str.trim() });
      }
      groepen.sort((a, b) => b.y - a.y);
      for (const g of groepen) {
        const delen = g.delen.sort((a, b) => a.x - b.x);
        regels.push(metPositie ? delen : delen.map(d => d.t));
      }
    }
    return regels; // [['Adres', 'Daalseweg 1-01'], ...]
  }

  function datumIso(t) {
    const m = String(t || '').match(/(\d{1,2})-(\d{1,2})-(\d{4})/);
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
  }

  // Gasten en prijsregels uit "Boeking details". Een bedrag staat op de regel van het label
  // of (bij korting en schoonmaak) er vlak onder; "(€ 10)" is alleen uitleg.
  function micazuPrijzen(vlak, vanaf, tarief) {
    const g = {};
    const k = vlak.findIndex(r => /volwassenen.*kinderen/i.test(r));
    const aantallen = k >= 0 ? (vlak[k + 1] || '').match(/^\d+(?:\s+\d+)+$/) : null;
    if (aantallen) {
      const n = aantallen[0].split(/\s+/).map(Number);
      g.personen = String((n[0] || 0) + (n[1] || 0) + (n[2] || 0));
      if (n[3]) g.huisdieren = String(n[3]);
    }
    const start = vlak.findIndex((r, i) => i > vanaf && /^vakantiehuis\b/i.test(r));
    if (start < 0) return g;
    const posten = [];
    let label = '';
    for (const r of vlak.slice(start)) {
      if (/^(opmerking|bericht|geboortedatum|adres)\b/i.test(r)) break;
      if (/^(betalen bij boeking|ter plaatse betalen|totaal)/i.test(r)) { label = ''; continue; }
      const m = r.match(/^(.*?)\s*(-\s*)?€\s*(-?\s*[\d.]+(?:,\d{1,2})?)$/);
      if (!m) {
        const n = r.match(/^(\d+)\s*(?:x|×|person|set|stuk)/i);
        const vorige = posten[posten.length - 1];
        if (n && vorige && !vorige.aantal) vorige.aantal = n[1];
        else if (!/\(€/.test(r)) label = r;
        continue;
      }
      const naam = m[1].trim() || label;
      label = '';
      if (!naam) continue;
      const bedrag = Math.abs(parseFloat(m[3].replace(/[\s.]/g, '').replace(',', '.'))) || 0;
      posten.push({ naam, bedrag: m[2] || m[3].startsWith('-') ? -bedrag : bedrag });
    }
    const som = lijst => { const n = Math.round(lijst.reduce((t, p) => t + p.bedrag, 0) * 100) / 100; return n ? String(n) : ''; };
    const is = re => posten.filter(p => re.test(p.naam) && p.bedrag > 0);
    g.huursom = som(is(/^vakantiehuis/i));
    g.korting = som(posten.filter(p => p.bedrag < 0)).replace('-', '');
    g.toeristenbelasting = som(is(/^toeristenbelasting/i));
    // De toeslag voor huisdieren is schoonmaak, geen extra: "Huisdier(en) € 17,50" of
    // "Eindschoonmaak met verblijf dieren € 17,50"
    const dier = is(/dier|hond/i);
    g.schoonmaakDieren = som(dier);
    g.schoonmaak = som(is(/schoonmaak/i).filter(p => !dier.includes(p)));
    const bed = is(/^bedlinnen/i), keuken = is(/^keukenlinnen/i);
    if (bed.length) g.bedlinnen = bed[0].aantal || String(Math.round(bed[0].bedrag / (tarief.bed || 10)));
    if (keuken.length) g.keukenlinnen = keuken[0].aantal || String(Math.round(keuken[0].bedrag / (tarief.keuken || 7)));
    // Borg is geen extra: die vult Eric zelf in
    const overig = posten.filter(p => p.bedrag > 0 && !/^(vakantiehuis|toeristenbelasting|bedlinnen|keukenlinnen|borg|waarborg)|schoonmaak|dier|hond/i.test(p.naam));
    g.overig = overig.map(p => p.naam).join(', ');
    g.overigPrijs = som(overig);
    g.extras = som([...bed, ...keuken, ...overig]);
    return g;
  }

  async function leesMicazuPdf(bestand, tarief = {}) {
    const regels = await pdfRegels(bestand);
    const vlak = regels.map(r => r.join(' '));
    if (!vlak.some(r => /boeking details/i.test(r))) {
      throw new Error('Dit lijkt geen Micazu-bestand "Boeking details" te zijn');
    }
    // Labelregel: eerste stuk is het label, de rest de waarde
    const veld = label => {
      const r = regels.find(r => r.length > 1 && r[0].toLowerCase() === label.toLowerCase());
      return r ? r.slice(1).join(' ').trim() : '';
    };
    const g = { boekingsnummer: (vlak.find(r => /boeking details/i.test(r)).match(/(\d{4,})/) || [])[1] || '' };

    const i = vlak.findIndex(r => /^wie komt er\??$/i.test(r));
    const naam = i >= 0 ? (vlak[i + 1] || '') : '';
    const delen = naam.split(/\s+/).filter(Boolean);
    g.voornaam = delen.slice(0, 1).join(' ');
    g.achternaam = delen.slice(1).join(' ');

    // Aankomst en vertrek staan tussen "Aankomstdatum" en "Wie komt er?"; ze kunnen op één
    // regel staan. Verderop staat ook de geboortedatum, die mag niet als vertrek gelden.
    const j = vlak.findIndex(r => /aankomstdatum/i.test(r));
    const eind = i > j ? i : vlak.length;
    const datums = vlak.slice(Math.max(j, 0), eind)
      .filter(r => !/geboren|geboorte/i.test(r))
      .flatMap(r => [...r.matchAll(/\d{1,2}-\d{1,2}-\d{4}/g)].map(m => datumIso(m[0])));
    g.aankomst = datums[0] || '';
    g.vertrek = datums[1] || '';

    g.adres = veld('Adres');
    const pc = veld('Postcode');                    // "3611AA, Oud Zuilen"
    const pm = pc.match(/^(\d{4})\s*([A-Za-z]{2})\b[\s,]*(.*)$/);
    if (pm) { g.postcode = `${pm[1]} ${pm[2].toUpperCase()}`; g.plaats = pm[3].trim(); }
    else { const [a, ...b] = pc.split(','); g.postcode = (a || '').trim(); g.plaats = b.join(',').trim(); }
    g.land = veld('Land');
    g.telefoon = veld('Telefoonnummer');
    g.email = veld('E-mailadres') || veld('E-mail');
    Object.assign(g, micazuPrijzen(vlak, i, tarief));
    return g;
  }

  // ── Natuurhuisje: "boekingsoverzicht" ──────────────────────────────
  // Huurder (blok onder "De ondergetekende"), boekingscode, aankomst en vertrek
  // ("zondag 17 november 2024", het jaar soms op de regel eronder), reisgezelschap
  // en de bedragen (huursom, eindschoonmaak, borgsom).
  const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus',
                   'september', 'oktober', 'november', 'december'];

  function nlDatumIso(t) {
    const m = String(t || '').toLowerCase().match(/(\d{1,2})\s+([a-z]+)\.?\s+(\d{4})/);
    if (!m) return datumIso(t);
    const mi = MAANDEN.findIndex(n => n.startsWith(m[2].slice(0, 3)));
    return mi < 0 ? '' : `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }

  function euroGetal(t) {
    const m = String(t || '').match(/(-?[\d.]+(?:,\d{1,2})?)\s*$/);
    if (!m) return '';
    const n = parseFloat(m[1].replace(/\./g, '').replace(',', '.'));
    return isNaN(n) ? '' : String(Math.round(n * 100) / 100);
  }

  // Natuurhuisje noemt het document "Boekingsbevestiging" (eerder ook "Boekingsoverzicht")
  const NH_TITEL = /boekingsoverzicht|boekingsbevestiging/i;

  async function leesNatuurhuisjePdf(bestand) {
    const regels = await pdfRegels(bestand, true);
    const tekst = r => r.map(d => d.t).join(' ');
    const vlak = regels.map(tekst);
    if (!vlak.some(r => NH_TITEL.test(r)) || !vlak.some(r => /natuurhuisje|boekingscode/i.test(r))) {
      throw new Error('Dit lijkt geen boekingsoverzicht van Natuurhuisje te zijn');
    }
    const g = { bron: 'natuurhuisje' };
    // "Label: waarde" of "Label" | "waarde" op één regel
    const veld = label => {
      const re = new RegExp('^' + label + '\\s*:?\\s*', 'i');
      const r = vlak.find(r => re.test(r));
      return r ? r.replace(re, '').trim() : '';
    };
    g.boekingsnummer = (veld('Boekingscode').match(/[\w-]+/) || [''])[0];

    // Huurder: linkerkolom tussen "De ondergetekende" en "hierna te noemen"
    const a = vlak.findIndex(r => /de ondergetekende/i.test(r));
    const b = vlak.findIndex((r, i) => i > a && /hierna te noemen/i.test(r));
    if (a >= 0) {
      const linkerX = regels[a][0].x + 40;
      const blok = regels.slice(a + 1, b > a ? b : a + 8)
        .map(r => r.filter(d => d.x < linkerX + 150).map(d => d.t).join(' ').trim()).filter(Boolean);
      const email = blok.find(r => /@/.test(r)) || '';
      const tel = blok.find(r => /^[+(\d][\d\s()+-]{7,}$/.test(r)) || '';
      const pcI = blok.findIndex(r => /^\d{4}\s*[A-Za-z]{2}\b/.test(r) || /^[A-Z]?\d{4,5}\b/.test(r));
      const naam = blok[0] || '';
      const delen = naam.split(/\s+/).filter(Boolean);
      g.voornaam = delen.slice(0, 1).join(' ');
      g.achternaam = delen.slice(1).join(' ');
      if (pcI > 0) {
        g.adres = blok.slice(1, pcI).join(' ');
        const pm = blok[pcI].match(/^(\d{4})\s*([A-Za-z]{2})\b[\s,;]*(.*)$/);
        if (pm) { g.postcode = `${pm[1]} ${pm[2].toUpperCase()}`; g.plaats = pm[3].trim(); }
        else { const m = blok[pcI].match(/^(\S+)[\s,;]+(.*)$/) || []; g.postcode = m[1] || ''; g.plaats = (m[2] || '').trim(); }
        const land = blok[pcI + 1];
        if (land && land !== tel && land !== email) g.land = land;
      }
      g.telefoon = tel;
      g.email = email;
    }

    // Tabel Aankomst | Vertrek | Reisgezelschap | Huursom. De PDF-lezer plakt stukjes op één
    // regel soms aan elkaar, dus zoeken we op patroon: twee datums ("zondag 17 november",
    // het jaar soms op de regel eronder) en aantallen personen.
    const k = vlak.findIndex(r => /\b(aankomst|inchecken)\b/i.test(r) && /\b(vertrek|uitchecken)\b/i.test(r));
    if (k >= 0) {
      const onder = vlak.slice(k + 1, k + 4);
      const maandRe = new RegExp('(\\d{1,2})\\s+(' + MAANDEN.join('|') + ')\\.?(?:\\s+(\\d{4}))?', 'gi');
      const datums = [];
      const losseJaren = [];
      for (const r of onder) {
        const gevonden = [...r.matchAll(maandRe)];
        gevonden.forEach(m => datums.push({ d: m[1], m: m[2], j: m[3] || '' }));
        if (!gevonden.length) losseJaren.push(...[...r.matchAll(/\b(20\d{2})\b/g)].map(m => m[1]));
      }
      datums.filter(x => !x.j).forEach(x => { x.j = losseJaren.shift() || ''; });
      const [aank, vertr] = datums.map(x => x.j ? nlDatumIso(`${x.d} ${x.m} ${x.j}`) : '');
      g.aankomst = aank || '';
      g.vertrek = vertr || '';
      let personen = 0, dieren = 0;
      const stukken = [];
      for (const [, n, wat] of onder.join(' ').matchAll(/(\d+)\s*(volwassen\w*|kind\w*|baby\w*|tiener\w*|huisdier\w*|hond\w*)/gi)) {
        if (/huisdier|hond/i.test(wat)) dieren += +n; else personen += +n;
        stukken.push(`${n} ${wat.toLowerCase()}`);
      }
      if (personen) g.personen = String(personen);
      if (dieren) g.huisdieren = String(dieren);
      g.gezelschap = stukken.join(', ');
    }

    // Bedragen: regel die met het label begint en op een bedrag eindigt
    const bedrag = label => {
      const r = vlak.find(r => new RegExp('^' + label + '\\b', 'i').test(r) && /\d,\d{2}\s*$/.test(r));
      return r ? euroGetal(r) : '';
    };
    g.huursom = bedrag('Huursom');
    g.schoonmaak = bedrag('Eindschoonmaak');
    g.toeristenbelasting = bedrag('Toeristenbelasting');
    g.servicekosten = bedrag('Servicekosten');
    g.borg = bedrag('Borgsom') || bedrag('Borg');
    // Huisdieren als extra (bijv. "Huisdier € 17,50" of "2x Huisdieren € 35,00"). Zonder aantal volgt
    // dat uit het bedrag: € 17,50 per huisdier, bij oudere boekingen € 12,50 of € 10
    const dierRegel = vlak.find(r => /huisdier|hond/i.test(r) && !/^inclusief|^zelf verzorgen|reisgezelschap/i.test(r) && /\d,\d{2}\s*$/.test(r));
    if (dierRegel) {
      g.huisdierBedrag = euroGetal(dierRegel);
      const n = (dierRegel.match(/(\d+)\s*x?\s*(huisdier|hond)/i) || [])[1];
      const dierBedrag = parseFloat(g.huisdierBedrag) || 0;
      const perDier = [17.5, 12.5, 10].find(t => dierBedrag % t === 0);
      const aantal = n ? +n : Math.max(1, perDier ? dierBedrag / perDier : 1);
      if (!g.huisdieren || +g.huisdieren < aantal) g.huisdieren = String(aantal);
    }
    g.totaal = bedrag('Totaal');
    return g;
  }

  // Leest een PDF van Micazu ("Boeking details") of Natuurhuisje ("boekingsoverzicht")
  async function leesBoekingPdf(bestand, tarief) {
    const vlak = (await pdfRegels(bestand)).map(r => r.join(' ')).join('\n');
    if (NH_TITEL.test(vlak) && /natuurhuisje|boekingscode/i.test(vlak)) return leesNatuurhuisjePdf(bestand);
    const g = await leesMicazuPdf(bestand, tarief);
    g.bron = 'micazu';
    return g;
  }

  // ── Aanhef raden uit de voornaam ────────────────────────────────────
  // Een gok: de beheerder ziet het resultaat in het formulier en kan het aanpassen.
  const VROUW = new Set(('anne anna annemarie annemieke astrid bianca brenda carla carolien chantal claudia corinne daphne '
    + 'debby diana dorien ellen els elske esther eva evelien femke fleur floor gerda hanneke hanna heleen ilse inge '
    + 'ingrid iris janneke jeanette jenny joke jolanda josephine judith karin kim lieke linda lisa liesbeth loes lotte maaike '
    + 'manon margriet marian marianne marieke marije marjan marjolein marloes mieke miriam monique myrthe nicole '
    + 'noor petra rianne rosa sandra sanne saskia simone sophie suzanne tamara tineke yvonne wendy willemijn '
    + 'elisabeth ellis ester gwen helga hilde ingeborg karen katrien lies lidwien maud marleen mirjam nathalie nel '
    + 'riet rita ruth sara sarah sigrid sylvia trees truus ursula vera wilma yasmin agnes greet ans ank anneke dewi ruth').split(' '));
  const MAN = new Set(('henk jan piet kees klaas joost bas tom tim sem luca noah jonah joshua jona sacha andre andré rene '
    + 'rené pierre jose josé dirk erik eric frank gerrit hans harm jeroen jos koen mark martijn michiel niels '
    + 'paul peter rob roel ruud sander stefan thijs wim willem henricus johannes hendrik johan maarten mike bart '
    + 'dave guus jesse jelle sjoerd wouter arie ate tjeerd bauke nico mattia andrea elia ilja sasha').split(' '));

  function raadAanhef(voornaam) {
    const n = String(voornaam || '').trim().split(/[\s-]/)[0].toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (!n) return '';
    if (VROUW.has(n)) return 'mevrouw';
    if (MAN.has(n)) return 'heer';
    if (/(a|ie|ine|ette|elle|een|ien|ke|tje)$/.test(n)) return 'mevrouw';
    return 'heer';
  }

  window.leesMicazuPdf = leesMicazuPdf;
  window.leesNatuurhuisjePdf = leesNatuurhuisjePdf;
  window.leesBoekingPdf = leesBoekingPdf;
  window.raadAanhef = raadAanhef;
})();
