// ═══════════════════════════════════════════════════════════════════════
// api.js — De Broekhof beheer: koppeling tussen het scherm en Supabase
//
// Het scherm (index.html) stuurt nog steeds acties met dezelfde namen als
// vroeger naar Apps Script ("laadBoekingen", "wijzigBoeking", ...). Deze laag
// vertaalt elke actie naar Supabase of naar een Netlify Function en geeft een
// antwoord in de vorm die het scherm verwacht.
//
// Het scherm gebruikt een volgnummer (rijnr) als sleutel in knoppen en
// betaal-ID's ("3-aanbetaling"). Dat volgnummer geldt alleen binnen deze
// browsersessie; in de database staat altijd de vaste uuid.
// ═══════════════════════════════════════════════════════════════════════

(function () {
  'use strict';

  let sb = null;              // Supabase-client
  let gereed = null;          // Promise: client is aangemaakt
  const nrVanId = new Map();  // uuid → volgnummer
  const idVanNr = new Map();  // volgnummer → uuid
  let volgnr = 0;
  const bronVanId = new Map();
  const soortVanId = new Map();
  const SOORTEN = ['boeking', 'optie', 'blokkering'];

  window.BROEKHOF = { instellingen: {} };

  // ── Start ────────────────────────────────────────────────────────────
  function start() {
    if (!gereed) {
      gereed = (async () => {
        const res = await fetch('/api/config', { cache: 'no-store' });
        if (!res.ok) throw new Error('Configuratie niet beschikbaar (HTTP ' + res.status + ')');
        const cfg = await res.json();
        sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
          auth: { persistSession: true, autoRefreshToken: true },
        });
        return sb;
      })();
    }
    return gereed;
  }

  function nummer(id) {
    if (!nrVanId.has(id)) {
      volgnr += 1;
      nrVanId.set(id, volgnr);
      idVanNr.set(volgnr, id);
    }
    return nrVanId.get(id);
  }

  function uuidVan(rijnr) {
    const id = idVanNr.get(Number(rijnr));
    if (!id) throw new Error('Boeking niet gevonden; laad de lijst opnieuw.');
    return id;
  }

  // ── Omzetten ─────────────────────────────────────────────────────────
  const isoNaarNL = iso => {
    if (!iso) return '';
    const [y, m, d] = String(iso).slice(0, 10).split('-');
    return `${d}-${m}-${y}`;
  };

  const nlNaarISO = s => {
    const m = String(s || '').trim().match(/^(\d{1,2})-(\d{1,2})-(\d{4})/);
    return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
  };

  const tijd = t => (t ? String(t).slice(0, 5) : '');

  // "€ 1.234,50", "1234.5", "€90" → 1234.5 (leeg → 0)
  function getal(v) {
    let t = String(v ?? '').replace(/[€\s]/g, '');
    if (!t) return 0;
    if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
    const n = parseFloat(t);
    return Number.isFinite(n) ? n : 0;
  }

  const geheel = v => Math.max(0, parseInt(v, 10) || 0);
  const tekst = v => (v === null || v === undefined ? '' : String(v));
  const bedragTekst = v => (v === null || v === undefined ? '' : String(Number(v)));
  const leegNaarNull = v => (String(v ?? '').trim() === '' ? null : String(v).trim());

  // Database-record → boekingsobject zoals het scherm dat kent
  function naarScherm(r) {
    bronVanId.set(r.id, r.bron);
    soortVanId.set(r.id, r.soort || 'boeking');
    return {
      rijnr:       nummer(r.id),
      id:          r.id,
      tijdstempel: isoNaarNL(r.boekingsdatum),
      aankomst:    isoNaarNL(r.aankomst),
      vertrek:     isoNaarNL(r.vertrek),
      aanhef:      tekst(r.aanhef),
      voornaam:    tekst(r.voornaam),
      achternaam:  tekst(r.achternaam),
      personen:    tekst(r.personen),
      huisdieren:  tekst(r.huisdieren),
      bedlinnen:   tekst(r.bedlinnen),
      keuken:      tekst(r.keukenlinnen),
      huurprijs:   bedragTekst(r.huurprijs),
      schoonmaak:  bedragTekst(r.schoonmaak),
      extras:      bedragTekst(r.extras),
      toeristenbelasting: bedragTekst(r.toeristenbelasting ?? 0),
      totaal:      bedragTekst(r.totaal),
      aanbetaling: bedragTekst(r.aanbetaling),
      restant:     bedragTekst(r.restant),
      borg:        bedragTekst(r.borg),
      telefoon:    tekst(r.telefoon),
      adres:       tekst(r.adres),
      postcode:    tekst(r.postcode),
      plaats:      tekst(r.plaats),
      land:        tekst(r.land),
      email:       tekst(r.email),
      code:        tekst(r.toegangscode),
      checkIn:     tijd(r.checkin),
      checkOut:    tijd(r.checkout),
      mailHuurder: !!r.mail_huurder,
      bron:        r.bron === 'micazu-aanvullen' ? 'Micazu – aanvullen' : tekst(r.bron),
      vraag:       tekst(r.vraag_huurder),
      bruto:       bedragTekst(r.bruto_huurprijs ?? r.huurprijs),
      korting:     bedragTekst(r.lastminute_korting ?? 0),
      overig:      tekst(r.overige_extras),
      overigPrijs: bedragTekst(r.prijs_overige_extras ?? 0),
      // Alleen gegevens over de gasten; oudere Micazu-boekingen hebben ook nog een prijsregel
      notitie:     tekst(r.notitie).split('\n').filter(x => !/^Micazu-prijs:/.test(x)).join('\n'),
      soort:       r.soort || 'boeking',
      geannuleerd: !!r.geannuleerd_op,
      annuleringsdatum:  isoNaarNL(r.annuleringsdatum),
      annuleringskosten: bedragTekst(r.annuleringskosten ?? 0),
      verrekening:       bedragTekst(r.annulering_verrekening ?? 0),
      optieTot:    isoNaarNL(r.optie_tot),
    };
  }

  // Rij (35 kolommen, zelfde volgorde als de oude Sheet) → database-record
  function rijNaarRecord(rij) {
    if (!Array.isArray(rij)) throw new Error('Geen geldige boekingsgegevens');
    const aankomst = nlNaarISO(rij[2]);
    const vertrek = nlNaarISO(rij[3]);
    if (!aankomst || !vertrek) throw new Error('Aankomst- en vertrekdatum zijn verplicht');
    if (vertrek <= aankomst) throw new Error('Vertrek moet na aankomst liggen');
    const code = String(rij[25] || '').trim();
    if (code && !/^\d{6}$/.test(code)) throw new Error('Toegangscode moet uit 6 cijfers bestaan');
    const aanhef = String(rij[4] || '').trim();
    const soort = SOORTEN.includes(rij[32]) ? rij[32] : 'boeking';
    const optieTot = soort === 'optie' ? (nlNaarISO(rij[33]) || String(rij[33] || '').slice(0, 10) || null) : null;
    if (soort === 'optie' && !/^\d{4}-\d{2}-\d{2}$/.test(optieTot || '')) throw new Error('Vul in tot wanneer de optie geldig is');
    return {
      soort,
      optie_tot:    optieTot,
      aankomst,
      vertrek,
      aanhef:       aanhef === 'heer' || aanhef === 'mevrouw' ? aanhef : null,
      voornaam:     String(rij[5] || '').trim(),
      achternaam:   String(rij[6] || '').trim(),
      personen:     geheel(rij[7]),
      huisdieren:   geheel(rij[8]),
      bedlinnen:    geheel(rij[9]),
      keukenlinnen: geheel(rij[10]),
      huurprijs:    getal(rij[11]),
      schoonmaak:   getal(rij[12]),
      extras:       getal(rij[13]),
      totaal:       getal(rij[14]),
      aanbetaling:  getal(rij[15]),
      restant:      getal(rij[16]),
      borg:         getal(rij[17]),
      telefoon:     leegNaarNull(rij[18]),
      adres:        leegNaarNull(rij[19]),
      postcode:     leegNaarNull(rij[20]),
      plaats:       leegNaarNull(rij[21]),
      land:         leegNaarNull(rij[22]),
      email:        leegNaarNull(rij[23]),
      toegangscode: code || null,
      checkin:      String(rij[26] || '16:00').slice(0, 5),
      checkout:     String(rij[27] || '10:00').slice(0, 5),
      overige_extras:       leegNaarNull(rij[28]),
      prijs_overige_extras: getal(rij[29]),
      bruto_huurprijs:      rij[30] === undefined || rij[30] === '' ? getal(rij[11]) : getal(rij[30]),
      lastminute_korting:   getal(rij[31]),
      toeristenbelasting:   getal(rij[34]),
    };
  }

  const SOORT_NAAR_DB = { aanbetaling: 'aanbetaling', restant: 'restant', borg: 'borg_terug', annulering: 'annulering' };
  const SOORT_NAAR_SCHERM = { aanbetaling: 'aanbetaling', restant: 'restant', borg_terug: 'borg', annulering: 'annulering' };

  function splitsBetaalId(id) {
    const m = String(id || '').match(/^(\d+)-(aanbetaling|restant|borg|annulering)$/);
    if (!m) throw new Error('Onbekende betaalregel');
    return { boekingId: uuidVan(m[1]), soort: SOORT_NAAR_DB[m[2]] };
  }

  function ok(extra) { return Object.assign({ status: 'ok' }, extra || {}); }

  function dbFout(error) {
    if (!error) return;
    if (error.code === 'PGRST301' || /JWT/i.test(error.message)) throw new NietIngelogd();
    throw new Error(error.message);
  }

  class NietIngelogd extends Error {
    constructor() { super('Niet ingelogd'); this.status = 401; }
  }

  // ── Serverfuncties (Netlify) ─────────────────────────────────────────
  async function roepFunctie(naam, payload) {
    const { data } = await sb.auth.getSession();
    const token = data.session && data.session.access_token;
    if (!token) throw new NietIngelogd();
    const res = await fetch('/api/actie', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(Object.assign({}, payload, { actie: naam })),
    });
    if (res.status === 401) throw new NietIngelogd();
    if (res.status === 404) return { status: 'error', message: 'Deze functie is nog niet beschikbaar in de nieuwe app.' };
    let json;
    try { json = await res.json(); } catch { json = { status: 'error', message: 'HTTP ' + res.status }; }
    return json;
  }

  // ── Huurovereenkomst (PDF in de browser, opslag in Supabase) ─────────
  const BUCKET = 'huurovereenkomsten';

  async function maakEnBewaarPdf(bestandsnaam, placeholders) {
    const blob = await window.maakHuurovereenkomstPdf(placeholders || {}, window.BROEKHOF.instellingen, bestandsnaam);
    const veilig = String(bestandsnaam || 'Huurovereenkomst').replace(/[^A-Za-z0-9._ -]/g, '_').trim();
    const pad = `${new Date().getFullYear()}/${veilig}.pdf`;
    const { error } = await sb.storage.from(BUCKET).upload(pad, blob, { contentType: 'application/pdf', upsert: true });
    if (error) throw new Error('PDF opslaan mislukt: ' + error.message);
    return { blob, pad };
  }

  async function verstuurBevestiging(boekingId, d) {
    const { pad } = await maakEnBewaarPdf(d.bestandsnaam, d.placeholders);
    return roepFunctie('verwerk-boeking', {
      boekingId, opslagpad: pad, bestandsnaam: d.bestandsnaam,
      emailAan: d.emailAan, emailTekst: d.emailTekst, nuki: !!d.nuki,
    });
  }

  // Notitie bij een boeking via Natuurhuisje: boekingscode en eventuele toelichting
  const nhNotitie = (code, toelichting) =>
    [code ? `Natuurhuisje boekingscode ${code}` : '', toelichting || ''].filter(Boolean).join('\n') || null;

  // ── Acties ───────────────────────────────────────────────────────────
  const acties = {
    async laadBoekingen() {
      const { data, error } = await sb.from('boekingen')
        .select('*')
        .is('verwijderd_op', null)
        .order('aankomst', { ascending: true });
      dbFout(error);
      return ok({ boekingen: data.map(naarScherm) });
    },

    async alleenOpslaan({ rij, bron, nhCode, nhToelichting }) {
      const record = rijNaarRecord(rij);
      if (bron === 'natuurhuisje') { record.bron = bron; record.notitie = nhNotitie(nhCode, nhToelichting); }
      const { data, error } = await sb.from('boekingen').insert(record).select('id').single();
      dbFout(error);
      return ok({ id: data.id });
    },

    async wijzigBoeking(d) {
      const id = uuidVan(d.rijnr);
      const record = rijNaarRecord(d.rij);
      // Gecontroleerd via de beheerpagina → markering "aanvullen" vervalt
      if (bronVanId.get(id) === 'micazu-aanvullen') record.bron = 'micazu';
      if (d.bron === 'natuurhuisje') { record.bron = d.bron; record.notitie = nhNotitie(d.nhCode, d.nhToelichting); }
      // Optie wordt boeking: telt vanaf nu als nieuwe boeking (o.a. voor de sleutelbeheerder)
      if (soortVanId.get(id) === 'optie' && record.soort === 'boeking') record.omgezet_op = new Date().toISOString();
      if (d.templateId && record.soort !== 'boeking') throw new Error('Een optie of blokkering kan niet worden verstuurd');
      const { error } = await sb.from('boekingen').update(record).eq('id', id);
      dbFout(error);
      if (!d.templateId) return ok();
      return verstuurBevestiging(id, d);
    },

    async opslaanEnVersturen(d) {
      const record = rijNaarRecord(d.rij);
      if (d.bron === 'natuurhuisje') { record.bron = d.bron; record.notitie = nhNotitie(d.nhCode, d.nhToelichting); }
      if (record.soort !== 'boeking') throw new Error('Een optie of blokkering kan niet worden verstuurd');
      const { data, error } = await sb.from('boekingen').insert(record).select('id').single();
      dbFout(error);
      return verstuurBevestiging(data.id, Object.assign({}, d, { nuki: true }));
    },

    async verwijderBoeking({ rijnr }) {
      const { error } = await sb.from('boekingen')
        .update({ verwijderd_op: new Date().toISOString() })
        .eq('id', uuidVan(rijnr));
      dbFout(error);
      return ok();
    },

    async setMailHuurder({ rijnr, waarde }) {
      const { error } = await sb.from('boekingen')
        .update({ mail_huurder: !!waarde })
        .eq('id', uuidVan(rijnr));
      dbFout(error);
      return ok();
    },

    async laadFinancieelStatus() {
      const { data, error } = await sb.from('betalingen').select('*');
      dbFout(error);
      const res = {};
      for (const b of data) {
        res[`${nummer(b.boeking_id)}-${SOORT_NAAR_SCHERM[b.soort]}`] = {
          betaald:    b.betaald,
          notitie:    b.notitie || '',
          datum:      b.vervaldatum_handmatig ? b.vervaldatum : '',
          verwijderd: b.verborgen,
        };
      }
      return ok({ data: res });
    },

    async slaFinancieelStatus({ id, betaald, notitie, datum }) {
      const { boekingId, soort } = splitsBetaalId(id);
      const { data: huidig, error: e1 } = await sb.from('betalingen')
        .select('vervaldatum, vervaldatum_handmatig, betaald, betaald_op')
        .eq('boeking_id', boekingId).eq('soort', soort).maybeSingle();
      dbFout(e1);
      if (!huidig) throw new Error('Betaalregel niet gevonden');
      const wijziging = {
        betaald: !!betaald,
        betaald_op: betaald ? (huidig.betaald ? huidig.betaald_op : new Date().toISOString().slice(0, 10)) : null,
        notitie: notitie || null,
      };
      if (datum && datum !== huidig.vervaldatum) {
        wijziging.vervaldatum = datum;
        wijziging.vervaldatum_handmatig = true;
      }
      const { error } = await sb.from('betalingen').update(wijziging)
        .eq('boeking_id', boekingId).eq('soort', soort);
      dbFout(error);
      return ok();
    },

    async verwijderFinancieelStatus({ id }) {
      const { boekingId, soort } = splitsBetaalId(id);
      const { error } = await sb.from('betalingen').update({ verborgen: true })
        .eq('boeking_id', boekingId).eq('soort', soort);
      dbFout(error);
      return ok();
    },

    async genereerPdf(d) {
      const { blob } = await maakEnBewaarPdf(d.bestandsnaam, d.placeholders);
      return ok({ pdfUrl: URL.createObjectURL(blob), naam: d.bestandsnaam + '.pdf' });
    },
    legVastNuki: d => roepFunctie('nuki', d),
    annuleerBoeking: d => roepFunctie('annuleer', {
      boekingId: uuidVan(d.rijnr), datum: d.datum, kosten: d.kosten, mailGast: !!d.mailGast,
    }),
    onedriveKoppelen: () => roepFunctie('onedrive-koppelen', {}),
    // Overzicht naar info, de sleutelbeheerder of beiden (sleutelbeheerder met info in cc)
    stuurOverzicht: ({ naar } = {}) => naar === 'sleutelbeheerder' || naar === 'beide'
      ? roepFunctie('mail', { soort: 'sleutelbeheerder', zonderInfo: naar === 'sleutelbeheerder' })
      : roepFunctie('mail', { soort: 'overzicht' }),
    informeerSleutelbeheerder: d => roepFunctie('mail', { soort: 'sleutelbeheerder', naam: d.naam, aankomst: d.aankomst }),
    stuurHerinneringHandmatig: d => roepFunctie('mail', {
      soort: 'aankomst', ontvanger: d.ontvanger, boekingId: d.rijnr ? uuidVan(d.rijnr) : null,
    }),
  };

  // ── Antwoord in de vorm van fetch() ──────────────────────────────────
  function antwoord(obj, status) {
    return {
      ok: status >= 200 && status < 300,
      status,
      json: async () => obj,
    };
  }

  // Vervangt fetch('proxy.php', { body }) in het scherm
  window.beheerApi = async function (_url, init) {
    try {
      await start();
      const data = init && init.body ? JSON.parse(init.body) : {};
      const actie = acties[data.actie];
      if (!actie) return antwoord({ status: 'error', message: 'Onbekende actie: ' + data.actie }, 400);
      const res = await actie(data);
      return antwoord(res, 200);
    } catch (err) {
      if (err instanceof NietIngelogd) {
        if (typeof window.toonLoginScherm === 'function') window.toonLoginScherm();
        return antwoord({ status: 'error', message: 'Niet ingelogd' }, 401);
      }
      console.error('[beheerApi]', err);
      return antwoord({ status: 'error', message: err.message }, 200);
    }
  };

  // ── Website (teksten, tarieven, foto's van www.debroekhof.nl) ────────
  const WEBSITE_BUCKET = 'website';

  window.beheerWebsite = {
    async laden() {
      await start();
      return roepFunctie('website-laden', {});
    },

    async opslaan(inhoud) {
      await start();
      return roepFunctie('website-opslaan', { inhoud });
    },

    // Instellingen van de tarieven-PDF (prijzen Natuurhuisje/Micazu en
    // commentaar per tabel), bewaard in de tabel instellingen
    async exportLaden() {
      await start();
      const { data, error } = await sb.from('instellingen').select('waarde').eq('sleutel', 'tarieven_export').maybeSingle();
      dbFout(error);
      return (data && data.waarde) || {};
    },

    async exportOpslaan(waarde) {
      await start();
      const { error } = await sb.from('instellingen').upsert({
        sleutel: 'tarieven_export', waarde,
        omschrijving: 'Tarieven-PDF: prijzen voor Natuurhuisje en Micazu en commentaar per tabel (beheerd via Website → Tarieven → Exporteren als PDF)',
      });
      dbFout(error);
    },

    // Agenda-koppelingen met Micazu en Natuurhuisje (iCal)
    async agendas() {
      await start();
      return roepFunctie('agendas-laden', {});
    },

    async agendaOpslaan(site, link) {
      await start();
      return roepFunctie('agenda-opslaan', { site, link });
    },

    // Verkleint de foto tot hooguit 1600 pixels breed en zet hem in Storage
    async fotoUploaden(bestand) {
      await start();
      const beeld = await createImageBitmap(bestand);
      const schaal = Math.min(1, 1600 / beeld.width);
      const breedte = Math.round(beeld.width * schaal), hoogte = Math.round(beeld.height * schaal);
      const doek = document.createElement('canvas');
      doek.width = breedte; doek.height = hoogte;
      doek.getContext('2d').drawImage(beeld, 0, 0, breedte, hoogte);
      const blob = await new Promise(ok => doek.toBlob(ok, 'image/jpeg', 0.82));
      const naam = String(bestand.name || 'foto').replace(/\.[^.]*$/, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'foto';
      const pad = `${new Date().toISOString().slice(0, 10)}/${naam}-${Date.now().toString(36)}.jpg`;
      const { error } = await sb.storage.from(WEBSITE_BUCKET).upload(pad, blob, { contentType: 'image/jpeg' });
      dbFout(error);
      return { opslag: pad, breedte, hoogte };
    },

    fotoUrl(f) {
      if (f && f.opslag) return sb.storage.from(WEBSITE_BUCKET).getPublicUrl(f.opslag).data.publicUrl;
      return 'https://debroekhof-website.netlify.app' + ((f && f.src) || '');
    },
  };

  // ── Huurovereenkomsten (tabel documenten + bucket huurovereenkomsten) ──
  // Nieuwe overeenkomsten komen er vanzelf bij: verwerk-boeking schrijft bij
  // elke verstuurde bevestiging een regel in documenten (en zet de PDF ook in
  // OneDrive). Oude PDF's kunnen hier met de hand worden toegevoegd.
  window.beheerHuurovereenkomsten = {
    async laden() {
      await start();
      const [d, b] = await Promise.all([
        sb.from('documenten')
          .select('id, bestandsnaam, opslagpad, drive_file_id, aangemaakt_op, boeking_id, boekingen(aankomst, vertrek, voornaam, achternaam, soort, geannuleerd_op, verwijderd_op)')
          .eq('soort', 'huurovereenkomst')
          .order('aangemaakt_op', { ascending: false }),
        sb.from('boekingen')
          .select('id, aankomst, vertrek, voornaam, achternaam, soort')
          .is('verwijderd_op', null),
      ]);
      dbFout(d.error);
      dbFout(b.error);
      return { documenten: d.data || [], boekingen: b.data || [] };
    },

    // Tijdelijke link om de PDF te openen (10 minuten geldig)
    async link(doc) {
      await start();
      if (doc.opslagpad) {
        const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(doc.opslagpad, 600);
        if (error) throw new Error('PDF openen mislukt: ' + error.message);
        return data.signedUrl;
      }
      if (doc.drive_file_id) return `https://drive.google.com/file/d/${encodeURIComponent(doc.drive_file_id)}/view`;
      throw new Error('Van deze overeenkomst is geen PDF bewaard');
    },

    // Huurovereenkomst uit de app verwijderen: alle regels met dezelfde PDF,
    // en de PDF zelf uit de opslag. De kopie in OneDrive blijft staan.
    async verwijderen(doc) {
      await start();
      const q = sb.from('documenten').delete();
      const { error } = doc.opslagpad ? await q.eq('opslagpad', doc.opslagpad) : await q.eq('id', doc.id);
      dbFout(error);
      if (doc.opslagpad) {
        const { error: e2 } = await sb.storage.from(BUCKET).remove([doc.opslagpad]);
        if (e2) throw new Error('Uit de lijst gehaald, maar de PDF kon niet uit de opslag worden verwijderd: ' + e2.message);
      }
    },

    // Bestaande PDF (bv. uit OneDrive) bewaren, bij een boeking als die er is
    async toevoegen(bestand, boeking, aankomst) {
      await start();
      const veilig = String(bestand.name || 'Huurovereenkomst.pdf').replace(/\.pdf$/i, '')
        .replace(/[^A-Za-z0-9._ -]/g, '_').trim();
      const pad = `${String(aankomst).slice(0, 4)}/${veilig}.pdf`;
      const { error } = await sb.storage.from(BUCKET).upload(pad, bestand, { contentType: 'application/pdf', upsert: true });
      if (error) throw new Error('PDF opslaan mislukt: ' + error.message);
      const { data: al, error: e1 } = await sb.from('documenten').select('id').eq('opslagpad', pad).limit(1);
      dbFout(e1);
      if (al && al.length) return 'bestond al';
      const { error: e2 } = await sb.from('documenten').insert({
        boeking_id: boeking ? boeking.id : null, soort: 'huurovereenkomst', bestandsnaam: bestand.name, opslagpad: pad,
      });
      dbFout(e2);
      return 'toegevoegd';
    },
  };

  // ── Nieuwsbrieven aan oud-gasten ─────────────────────────────────────
  // Artikelen, archief en afmeldingen rechtstreeks in Supabase; tekst
  // controleren, voorbeeld, testmail en versturen via /api/nieuwsbrief.
  const NB_BUCKET = 'nieuwsbrief';

  async function nieuwsbriefServer(actie, payload = {}) {
    const { data } = await sb.auth.getSession();
    const token = data.session && data.session.access_token;
    if (!token) throw new NietIngelogd();
    const res = await fetch('/api/nieuwsbrief', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: JSON.stringify(Object.assign({}, payload, { actie })),
    });
    if (res.status === 401) throw new NietIngelogd();
    let json;
    try { json = await res.json(); } catch { json = { status: 'error', message: 'HTTP ' + res.status }; }
    if (json.status !== 'ok') throw new Error(json.message || 'Onbekende fout');
    return json;
  }

  window.beheerNieuwsbrieven = {
    // Concept van de volgende nieuwsbrief (onderwerp, inleiding, maanden agenda),
    // bewaard in de tabel instellingen zodat het er de volgende keer nog staat
    async conceptLaden() {
      await start();
      const { data, error } = await sb.from('instellingen').select('waarde').eq('sleutel', 'nieuwsbrief_concept').maybeSingle();
      dbFout(error);
      return (data && data.waarde) || null;
    },

    async conceptOpslaan(waarde) {
      await start();
      const { error } = await sb.from('instellingen').upsert({
        sleutel: 'nieuwsbrief_concept', waarde,
        omschrijving: 'Concept van de volgende nieuwsbrief: onderwerp, inleiding en aantal maanden boekingsagenda (Nieuwsbrieven → Versturen)',
      });
      dbFout(error);
    },

    async artikelen() {
      await start();
      const { data, error } = await sb.from('nieuwsbrief_artikelen').select('*')
        .is('nieuwsbrief_id', null).order('opnemen', { ascending: false })
        .order('volgorde', { ascending: true }).order('aangemaakt_op', { ascending: false });
      dbFout(error);
      return data || [];
    },

    async artikelOpslaan(a) {
      await start();
      const velden = {
        titel: a.titel, auteur: a.auteur || null, samenvatting: a.samenvatting || null, inhoud: a.inhoud || null,
        foto_pad: a.foto_pad || null, opnemen: !!a.opnemen, volgorde: Number(a.volgorde) || 1,
        gewijzigd_op: new Date().toISOString(),
      };
      const q = a.id ? sb.from('nieuwsbrief_artikelen').update(velden).eq('id', a.id) : sb.from('nieuwsbrief_artikelen').insert(velden);
      const { error } = await q;
      dbFout(error);
    },

    async artikelVerwijderen(a) {
      await start();
      const { error } = await sb.from('nieuwsbrief_artikelen').delete().eq('id', a.id);
      dbFout(error);
      if (a.foto_pad) await sb.storage.from(NB_BUCKET).remove([a.foto_pad]);
    },

    // Verkleint de foto tot hooguit 1240 pixels breed (scherp in de mail)
    async fotoUploaden(bestand) {
      await start();
      const beeld = await createImageBitmap(bestand);
      const schaal = Math.min(1, 1240 / beeld.width);
      const doek = document.createElement('canvas');
      doek.width = Math.round(beeld.width * schaal); doek.height = Math.round(beeld.height * schaal);
      doek.getContext('2d').drawImage(beeld, 0, 0, doek.width, doek.height);
      const blob = await new Promise(ok => doek.toBlob(ok, 'image/jpeg', 0.82));
      const naam = String(bestand.name || 'foto').replace(/\.[^.]*$/, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'foto';
      const pad = `${new Date().toISOString().slice(0, 7)}/${naam}-${Date.now().toString(36)}.jpg`;
      const { error } = await sb.storage.from(NB_BUCKET).upload(pad, blob, { contentType: 'image/jpeg' });
      dbFout(error);
      return pad;
    },

    fotoUrl(pad) {
      return pad ? sb.storage.from(NB_BUCKET).getPublicUrl(pad).data.publicUrl : '';
    },

    async archief() {
      await start();
      const { data, error } = await sb.from('nieuwsbrieven')
        .select('id, onderwerp, verzonden_op, verzonden_door, aantal_ontvangers, aantal_mislukt, aantal_wachtend, nieuwsbrief_artikelen(titel)')
        .order('verzonden_op', { ascending: false });
      dbFout(error);
      return data || [];
    },

    async archiefHtml(id) {
      await start();
      const { data, error } = await sb.from('nieuwsbrieven').select('html').eq('id', id).single();
      dbFout(error);
      return data.html;
    },

    // Meldt adressen (kleine letters) af; geeft terug hoeveel er nieuw waren
    async afmelden(adressen) {
      await start();
      const { data, error } = await sb.from('nieuwsbrief_afmeldingen')
        .upsert(adressen.map(email => ({ email, bron: 'beheer' })), { onConflict: 'email', ignoreDuplicates: true })
        .select('email');
      dbFout(error);
      return (data || []).length;
    },

    async afmeldingTerugdraaien(email) {
      await start();
      const { error } = await sb.from('nieuwsbrief_afmeldingen').delete().eq('email', email);
      dbFout(error);
    },

    controleer: d => nieuwsbriefServer('controleer', d),
    ontvangers: () => nieuwsbriefServer('ontvangers'),
    voorbeeld: d => nieuwsbriefServer('voorbeeld', d),
    test: d => nieuwsbriefServer('test', d),
    versturen: d => nieuwsbriefServer('versturen', d),
  };

  // ── Bezetting (boekingen uit de app + historie uit de Micazu-export) ──
  // Haalt alleen datums, soort, status, aantallen en bedragen op: geen namen.
  window.beheerBezetting = {
    async laden() {
      await start();
      const [b, h] = await Promise.all([
        sb.from('boekingen')
          .select('aankomst, vertrek, boekingsdatum, soort, bron, huurprijs, personen, huisdieren, geannuleerd_op')
          .is('verwijderd_op', null),
        sb.from('historie')
          .select('aankomst, vertrek, geboekt_op, status, huurprijs, volwassenen, kinderen, babys, huisdieren, ingelezen_op'),
      ]);
      dbFout(b.error);
      // Ontbreekt de tabel historie nog, dan tonen we alleen de boekingen uit de app
      return { boekingen: b.data || [], historie: h.error ? [] : (h.data || []), historieFout: h.error ? h.error.message : '' };
    },

    // Leest de export "Boekingen" uit Micazu (Excel) en vervangt de historie.
    async historieInlezen(bestand) {
      await start();
      const wb = XLSX.read(await bestand.arrayBuffer(), { type: 'array', cellDates: true });
      const rijen = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: null });
      const datum = v => {
        if (!v) return null;
        if (v instanceof Date) {
          // Excel-datums zonder tijd: corrigeer voor de tijdzone van de browser
          const d = new Date(v.getTime() - v.getTimezoneOffset() * 60000 + 12 * 3600000);
          return d.toISOString().slice(0, 10);
        }
        return nlNaarISO(v) || (String(v).match(/^\d{4}-\d{2}-\d{2}/) || [null])[0];
      };
      const veld = (r, ...namen) => { for (const n of namen) if (n in r) return r[n]; return null; };
      const records = rijen.map(r => ({
        aankomst:    datum(veld(r, 'Aankomst')),
        vertrek:     datum(veld(r, 'Vertrek')),
        geboekt_op:  datum(veld(r, 'Geboekt op')),
        status:      String(veld(r, 'Status') || '').trim(),
        huurprijs:   getal(veld(r, 'Prijs vakantiehuis')),
        bijkomend:   getal(veld(r, 'Bijkomende kosten')),
        volwassenen: parseInt(veld(r, 'Volwassennen', 'Volwassenen')) || 0,
        kinderen:    parseInt(veld(r, 'Kinderen 3 t/m 17 jaar')) || 0,
        babys:       parseInt(veld(r, "Baby's t/m 2 jaar")) || 0,
        huisdieren:  parseInt(veld(r, 'Huisdieren')) || 0,
      })).filter(r => r.aankomst && r.vertrek && r.status);
      if (!records.length) throw new Error('Geen boekingen gevonden. Is dit de export "Boekingen" uit Micazu?');
      const weg = await sb.from('historie').delete().gte('id', 0);
      dbFout(weg.error);
      const erin = await sb.from('historie').insert(records);
      dbFout(erin.error);
      return records.length;
    },
  };

  // ── Inloggen ─────────────────────────────────────────────────────────
  async function laadInstellingen() {
    const { data, error } = await sb.from('instellingen').select('sleutel, waarde');
    if (error) return;
    for (const r of data) window.BROEKHOF.instellingen[r.sleutel] = r.waarde;
  }

  async function isBeheerder() {
    const { data: u } = await sb.auth.getUser();
    if (!u || !u.user) return false;
    const { data } = await sb.from('beheerders').select('naam').eq('user_id', u.user.id).maybeSingle();
    if (data) window.BROEKHOF.naam = data.naam;
    return !!data;
  }

  window.beheerAuth = {
    async inloggen(email, wachtwoord) {
      await start();
      const { error } = await sb.auth.signInWithPassword({ email, password: wachtwoord });
      if (error) return { ok: false, melding: 'E-mailadres of wachtwoord onjuist.' };
      if (!(await isBeheerder())) {
        await sb.auth.signOut();
        return { ok: false, melding: 'Dit account heeft geen toegang tot het beheer.' };
      }
      await laadInstellingen();
      return { ok: true };
    },

    async sessie() {
      await start();
      const { data } = await sb.auth.getSession();
      if (!data.session) return false;
      if (!(await isBeheerder())) return false;
      await laadInstellingen();
      return true;
    },

    async uitloggen() {
      await start();
      await sb.auth.signOut();
    },

    async wachtwoordVergeten(email) {
      await start();
      const { error } = await sb.auth.resetPasswordForEmail(email, {
        redirectTo: location.origin + location.pathname,
      });
      return !error;
    },

    async nieuwWachtwoord(wachtwoord) {
      await start();
      const { error } = await sb.auth.updateUser({ password: wachtwoord });
      return error ? error.message : null;
    },

    async opWachtwoordHerstel(cb) {
      await start();
      sb.auth.onAuthStateChange(evt => { if (evt === 'PASSWORD_RECOVERY') cb(); });
    },

    // Boeking ophalen op vaste ID (link uit e-mails: ?boeking=<uuid>)
    async boekingOpId(id) {
      await start();
      const { data, error } = await sb.from('boekingen').select('*').eq('id', id).is('verwijderd_op', null).maybeSingle();
      if (error || !data) return null;
      return naarScherm(data);
    },

    // Aanvraag vanaf de website (link uit de mail: ?aanvraag=<uuid>)
    async aanvraagOpId(id) {
      await start();
      const { data, error } = await sb.from('aanvragen').select('*').eq('id', id).maybeSingle();
      return error ? null : data;
    },

    async aanvraagStatus(id, status) {
      await start();
      const { error } = await sb.from('aanvragen').update({ status }).eq('id', id);
      return !error;
    },
  };
})();
