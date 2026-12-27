// ═══════════════════════════════════════════════════════════════════════
// nieuwsbrieven.js — De Broekhof beheer: rubriek Nieuwsbrieven
//
// Overgenomen van Berichten in het Stuurhuis, voor oud-gasten:
//   Artikelen   artikelen maken met foto, ✨ tekst controleren, klaarzetten
//               voor de volgende nieuwsbrief (met volgorde: 1 = hoofdartikel)
//   Versturen   onderwerp en inleiding, voorbeeld, testmail en versturen naar
//               alle oud-gasten (met afmeldlink); afmeldingen beheren
//   Archief     verstuurde nieuwsbrieven terugzien en doorzoeken
// ═══════════════════════════════════════════════════════════════════════

(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const api = () => window.beheerNieuwsbrieven;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MAAND = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
  const datum = iso => { if (!iso) return ''; const d = new Date(iso); return `${d.getDate()} ${MAAND[d.getMonth()]} ${d.getFullYear()}`; };

  let tab = 'artikelen';
  let artikelen = [];
  let archief = [];
  let bewerk = null;          // artikel in de editor

  function melding(tekst, soort) {
    const el = $('nw-melding');
    if (!tekst) { el.style.display = 'none'; return; }
    el.style.cssText = 'display:block;padding:11px 14px;border-radius:var(--r);font-size:.85rem;line-height:1.5;margin:0 0 12px;' +
      (soort === 'fout' ? 'background:var(--err-bg);color:var(--err)' : soort === 'goed' ? 'background:var(--ok-bg);color:var(--ok)'
        : 'background:var(--card);border:1px solid var(--border);color:var(--text-2)');
    el.innerHTML = tekst;
  }

  // ── Tabs ─────────────────────────────────────────────────────────────
  window.toonNieuwsbrieven = function (welke) {
    toonPagina('page-nieuwsbrieven');
    if (welke) tab = welke;
    document.querySelectorAll('#page-nieuwsbrieven .nw-tab').forEach(t => t.classList.toggle('actief', t.dataset.tab === tab));
    ['artikelen', 'versturen', 'archief'].forEach(t => { $('nw-' + t).style.display = t === tab ? 'block' : 'none'; });
    melding('');
    if (tab === 'artikelen') laadArtikelen();
    if (tab === 'versturen') laadVersturen();
    if (tab === 'archief') laadArchief();
  };

  // ── Artikelen ────────────────────────────────────────────────────────
  async function laadArtikelen() {
    $('nw-artikellijst').textContent = 'Laden…';
    try {
      artikelen = await api().artikelen();
      tekenArtikelen();
    } catch (e) { $('nw-artikellijst').textContent = '⚠ ' + (e.message || e); }
  }

  function tekenArtikelen() {
    if (!artikelen.length) {
      $('nw-artikellijst').innerHTML = '<p style="color:var(--text-3)">Nog geen artikelen. Maak er een met <b>+ Nieuw artikel</b>.</p>';
      return;
    }
    $('nw-artikellijst').innerHTML = artikelen.map(a => `
      <div class="nw-artikel">
        ${a.foto_pad ? `<img src="${esc(api().fotoUrl(a.foto_pad))}" alt="">` : '<div class="nw-geenfoto">📰</div>'}
        <div class="nw-art-tekst">
          <div class="nw-art-titel">${esc(a.titel)}</div>
          <div class="nw-art-sub">${a.opnemen
            ? `<span class="nw-label klaar">In volgende nieuwsbrief · nr. ${a.volgorde}${a.volgorde === 1 ? ' (hoofdartikel)' : ''}</span>`
            : '<span class="nw-label">Concept</span>'} ${esc(a.samenvatting || '').slice(0, 140)}</div>
        </div>
        <button class="ho-knop" onclick="nieuwsbriefArtikel('${a.id}')">✏️ Bewerken</button>
      </div>`).join('');
  }

  // Editor
  window.nieuwsbriefArtikel = function (id) {
    const a = id ? artikelen.find(x => x.id === id) : null;
    const volgende = Math.max(0, ...artikelen.filter(x => x.opnemen).map(x => x.volgorde || 0)) + 1;
    bewerk = a ? { ...a } : { titel: '', auteur: '', samenvatting: '', inhoud: '', foto_pad: null, opnemen: true, volgorde: volgende };
    $('nw-ed-kop').textContent = a ? 'Artikel bewerken' : 'Nieuw artikel';
    $('nw-ed-titel').value = bewerk.titel || '';
    $('nw-ed-auteur').value = bewerk.auteur || '';
    $('nw-ed-samenvatting').value = bewerk.samenvatting || '';
    $('nw-ed-inhoud').value = bewerk.inhoud || '';
    $('nw-ed-opnemen').checked = !!bewerk.opnemen;
    $('nw-ed-volgorde').value = bewerk.volgorde || 1;
    $('nw-ed-verwijder').style.display = a ? '' : 'none';
    $('nw-ed-melding').style.display = 'none';
    $('nw-ed-voorstel').style.display = 'none';
    tekenFoto();
    $('nw-editor').style.display = 'block';
    $('nw-ed-titel').focus();
  };

  function tekenFoto() {
    $('nw-ed-foto').innerHTML = bewerk.foto_pad
      ? `<img src="${esc(api().fotoUrl(bewerk.foto_pad))}" alt="" style="max-width:220px;max-height:150px;border-radius:6px;display:block;margin-bottom:6px">
         <button type="button" class="ho-knop" onclick="nieuwsbriefFotoWeg()">✕ Verwijderen</button>`
      : '<span style="color:var(--text-3);font-size:.8rem">Geen foto</span>';
  }

  window.nieuwsbriefFotoKiezen = () => $('nw-ed-bestand').click();
  window.nieuwsbriefFotoWeg = () => { bewerk.foto_pad = null; tekenFoto(); };
  window.nieuwsbriefFotoGekozen = async function (invoer) {
    const f = invoer.files && invoer.files[0];
    invoer.value = '';
    if (!f) return;
    $('nw-ed-foto').textContent = 'Foto uploaden…';
    try { bewerk.foto_pad = await api().fotoUploaden(f); } catch (e) { alert('Foto uploaden mislukt: ' + (e.message || e)); }
    tekenFoto();
  };

  function leesEditor() {
    bewerk.titel = $('nw-ed-titel').value.trim();
    bewerk.auteur = $('nw-ed-auteur').value.trim();
    bewerk.samenvatting = $('nw-ed-samenvatting').value;
    bewerk.inhoud = $('nw-ed-inhoud').value;
    bewerk.opnemen = $('nw-ed-opnemen').checked;
    bewerk.volgorde = Math.max(1, parseInt($('nw-ed-volgorde').value, 10) || 1);
  }

  function editorMelding(tekst, soort) {
    const el = $('nw-ed-melding');
    el.style.cssText = 'display:block;padding:9px 12px;border-radius:var(--r);font-size:.82rem;margin:0 0 10px;' +
      (soort === 'fout' ? 'background:var(--err-bg);color:var(--err)' : 'background:var(--card);border:1px solid var(--border);color:var(--text-2)');
    el.innerHTML = tekst;
  }

  window.nieuwsbriefEditorSluiten = () => { $('nw-editor').style.display = 'none'; bewerk = null; };

  window.nieuwsbriefArtikelOpslaan = async function () {
    leesEditor();
    if (!bewerk.titel) { editorMelding('⚠ Vul een titel in.', 'fout'); return; }
    try {
      await api().artikelOpslaan(bewerk);
      window.nieuwsbriefEditorSluiten();
      await laadArtikelen();
      melding('✓ Artikel opgeslagen.', 'goed');
    } catch (e) { editorMelding('⚠ ' + esc(e.message || e), 'fout'); }
  };

  window.nieuwsbriefArtikelVerwijderen = async function () {
    if (!bewerk || !bewerk.id) return;
    if (!confirm(`Artikel "${bewerk.titel}" definitief verwijderen?`)) return;
    try {
      await api().artikelVerwijderen(bewerk);
      window.nieuwsbriefEditorSluiten();
      await laadArtikelen();
      melding('✓ Artikel verwijderd.', 'goed');
    } catch (e) { editorMelding('⚠ ' + esc(e.message || e), 'fout'); }
  };

  // ✨ Tekst controleren: voorstel met doorgestreept (weg) en groen (nieuw)
  function woordenVerschil(oud, nieuw) {
    const a = String(oud || '').split(/(\s+)/), b = String(nieuw || '').split(/(\s+)/);
    if (a.length * b.length > 400000) return `<del>${esc(oud)}</del> <ins>${esc(nieuw)}</ins>`;
    const n = a.length, m = b.length;
    const t = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
    let i = 0, j = 0, uit = '';
    while (i < n && j < m) {
      if (a[i] === b[j]) { uit += esc(a[i]); i++; j++; }
      else if (t[i + 1][j] >= t[i][j + 1]) { uit += `<del>${esc(a[i])}</del>`; i++; }
      else { uit += `<ins>${esc(b[j])}</ins>`; j++; }
    }
    while (i < n) uit += `<del>${esc(a[i++])}</del>`;
    while (j < m) uit += `<ins>${esc(b[j++])}</ins>`;
    return uit;
  }

  let voorstel = null;
  window.nieuwsbriefControleren = async function () {
    leesEditor();
    const knop = $('nw-ed-ai');
    knop.disabled = true; knop.textContent = '⏳ Bezig met controleren…';
    try {
      const r = await api().controleer({ titel: bewerk.titel, samenvatting: bewerk.samenvatting, inhoud: bewerk.inhoud });
      voorstel = r;
      const veld = (label, oud, nieuw) => (oud || nieuw) ? `<div class="nw-vs-veld"><div class="nw-vs-label">${label}</div><div class="nw-vs-tekst">${woordenVerschil(oud, nieuw)}</div></div>` : '';
      $('nw-ed-voorstel').innerHTML = `
        <div class="nw-vs-kop">✨ Voorstel</div>
        ${r.wijzigingen && r.wijzigingen.length ? `<ul class="nw-vs-lijst">${r.wijzigingen.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
        ${veld('Titel', bewerk.titel, r.titel)}${veld('Samenvatting', bewerk.samenvatting, r.samenvatting)}${veld('Inhoud', bewerk.inhoud, r.inhoud)}
        <div style="display:flex;gap:8px;margin-top:10px">
          <button type="button" class="btn primary" onclick="nieuwsbriefVoorstel(true)">Overnemen</button>
          <button type="button" class="btn ghost" onclick="nieuwsbriefVoorstel(false)">Niet overnemen</button>
        </div>`;
      $('nw-ed-voorstel').style.display = 'block';
      $('nw-ed-voorstel').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (e) { editorMelding('⚠ ' + esc(e.message || e), 'fout'); }
    finally { knop.disabled = false; knop.textContent = '✨ Tekst controleren'; }
  };

  window.nieuwsbriefVoorstel = function (overnemen) {
    if (overnemen && voorstel) {
      $('nw-ed-titel').value = voorstel.titel || '';
      $('nw-ed-samenvatting').value = voorstel.samenvatting || '';
      $('nw-ed-inhoud').value = voorstel.inhoud || '';
    }
    voorstel = null;
    $('nw-ed-voorstel').style.display = 'none';
  };

  // ── Versturen ────────────────────────────────────────────────────────
  let ontvangersData = null;

  // ── Concept: onderwerp, inleiding en maanden agenda blijven bewaard ──
  // Wordt vanzelf opgeslagen tijdens het typen en met de knop Concept opslaan;
  // bij het openen van Versturen weer ingevuld. Na versturen blijft alleen het
  // aantal maanden staan.
  let conceptGeladen = false;
  let conceptTimer = null;
  const tijd = d => d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  function conceptStatus(tekst) { const el = $('nw-concept-status'); if (el) el.textContent = tekst || ''; }

  async function conceptLaden() {
    if (conceptGeladen) return;
    try {
      const c = await api().conceptLaden();
      conceptGeladen = true;
      if (!c) return;
      // Niet overschrijven wat er al staat (bijv. als je net was begonnen)
      if (!$('nw-onderwerp').value && c.onderwerp) $('nw-onderwerp').value = c.onderwerp;
      if (!$('nw-inleiding').value && c.inleiding) $('nw-inleiding').value = c.inleiding;
      if (c.agenda_maanden != null && [...$('nw-agenda').options].some(o => o.value === String(c.agenda_maanden))) $('nw-agenda').value = String(c.agenda_maanden);
      if (c.opgeslagen_op) conceptStatus(`Concept van ${datum(c.opgeslagen_op)} ${tijd(new Date(c.opgeslagen_op))}`);
    } catch (e) { conceptStatus('⚠ Concept laden mislukt: ' + (e.message || e)); }
  }

  async function conceptBewaren(handmatig) {
    clearTimeout(conceptTimer);
    if (!conceptGeladen) return;   // nog niet geladen: niet over het bewaarde concept heen schrijven
    try {
      const nu = new Date();
      await api().conceptOpslaan({ ...brief(), opgeslagen_op: nu.toISOString() });
      conceptStatus(`✓ Concept opgeslagen om ${tijd(nu)}`);
      if (handmatig) melding('✓ Concept opgeslagen. Het staat er de volgende keer weer.', 'goed');
    } catch (e) {
      conceptStatus('⚠ Concept niet opgeslagen');
      if (handmatig) melding('⚠ ' + esc(e.message || e), 'fout');
    }
  }
  window.nieuwsbriefConceptOpslaan = () => conceptBewaren(true);
  window.nieuwsbriefConceptGewijzigd = function () {
    clearTimeout(conceptTimer);
    conceptStatus('Wijzigingen nog niet opgeslagen…');
    conceptTimer = setTimeout(() => conceptBewaren(false), 1500);
  };

  async function laadVersturen() {
    $('nw-klaar').textContent = 'Laden…';
    $('nw-ontv').textContent = 'Laden…';
    conceptLaden();
    try {
      artikelen = await api().artikelen();
      const klaar = artikelen.filter(a => a.opnemen).sort((a, b) => a.volgorde - b.volgorde);
      $('nw-klaar').innerHTML = klaar.length
        ? `<ol class="nw-klaarlijst">${klaar.map(a => `<li>${esc(a.titel)}${a.volgorde === 1 ? ' <span class="nw-label klaar">hoofdartikel</span>' : ''}</li>`).join('')}</ol>`
        : '<p style="color:var(--text-3);margin:0">Er staan nog geen artikelen klaar. Vink bij een artikel <b>Opnemen in de volgende nieuwsbrief</b> aan.</p>';
    } catch (e) { $('nw-klaar').textContent = '⚠ ' + (e.message || e); }
    try {
      ontvangersData = await api().ontvangers();
      tekenOntvangers();
    } catch (e) { $('nw-ontv').textContent = '⚠ ' + (e.message || e); }
  }

  // Resend verstuurt maar een beperkt aantal mails per dag: een grote nieuwsbrief gaat in delen
  function spreiding() {
    const { ontvangers, per_dag: perDag, vandaag } = ontvangersData;
    const n = ontvangers.length;
    if (perDag == null || n <= vandaag) return null;
    return { perDag, vandaag, dagen: perDag ? Math.ceil((n - vandaag) / perDag) + (vandaag ? 1 : 0) : 0 };
  }
  const spreidTekst = s => `${s.vandaag ? `Vandaag gaan er ${s.vandaag} weg` : 'Vandaag kan er niets meer weg'}, de rest volgt vanzelf in de dagen erna (hooguit ${s.perDag} per dag, in totaal ongeveer ${s.dagen} ${s.dagen === 1 ? 'dag' : 'dagen'}).`;

  function tekenOntvangers() {
    const o = ontvangersData.ontvangers, af = ontvangersData.afgemeld;
    $('nw-ontv').innerHTML = `
      <p style="margin:0 0 6px"><b>${o.length}</b> ontvangers (${o.filter(x => x.bron !== 'lijst').length} uit de boekingen, ${o.filter(x => x.bron === 'lijst').length} uit de mailinglijst)${af.length ? `, ${af.length} afgemeld` : ''}.</p>
      ${spreiding() ? `<p style="margin:0 0 6px;font-size:.82rem;color:var(--text-2)">${spreidTekst(spreiding())} Zo blijft er ruimte voor boekingsmails.</p>` : ''}
      <details><summary style="cursor:pointer;font-size:.8rem;color:var(--gold)">Lijst bekijken</summary>
        <div class="nw-ontvlijst">${o.map(x => `<div>${esc([x.voornaam, x.achternaam].filter(Boolean).join(' '))} <span>${esc(x.email)}</span></div>`).join('') || '<div>Geen</div>'}</div>
      </details>
      ${af.length ? `<details style="margin-top:6px"><summary style="cursor:pointer;font-size:.8rem;color:var(--gold)">Afgemeld (${af.length})</summary>
        <div class="nw-ontvlijst">${af.map(x => `<div>${esc(x.email)} <span>${esc(datum(x.afgemeld_op))}</span>
          <button type="button" class="tx-klein" data-email="${esc(x.email)}" onclick="nieuwsbriefAfmeldingTerug(this.dataset.email)">Weer aanmelden</button></div>`).join('')}</div>
      </details>` : ''}
      <details style="margin-top:6px"><summary style="cursor:pointer;font-size:.8rem;color:var(--gold)">Adressen afmelden</summary>
        <p style="font-size:.8rem;color:var(--text-2);margin:8px 0 6px">Heeft een gast zich op een andere manier afgemeld? Plak hier een of meer e-mailadressen.</p>
        <textarea id="nw-afmelden" rows="4" aria-label="E-mailadressen om af te melden" placeholder="naam@voorbeeld.nl" style="width:100%;box-sizing:border-box"></textarea>
        <button type="button" class="tx-klein" id="nw-afmeldknop" style="margin-top:6px" onclick="nieuwsbriefAfmelden()">Afmelden</button>
      </details>`;
  }

  // Haalt de e-mailadressen uit geplakte tekst (ook "Naam <adres>", komma's of regels)
  const adressenUit = tekst => [...new Set((String(tekst).toLowerCase().match(/[^\s@,;:<>()"]+@[^\s@,;:<>()"]+\.[^\s@,;:<>()"]+/g) || [])
    .map(a => a.replace(/^'+|['.]+$/g, '')))];

  window.nieuwsbriefAfmelden = async function () {
    const adressen = adressenUit($('nw-afmelden').value);
    if (!adressen.length) { melding('⚠ Vul minstens één geldig e-mailadres in.', 'fout'); return; }
    if (!confirm(`${adressen.length === 1 ? 'Dit adres krijgt' : `Deze ${adressen.length} adressen krijgen`} de nieuwsbrief niet meer:\n\n${adressen.join('\n')}`)) return;
    const knop = $('nw-afmeldknop');
    knop.disabled = true;
    try {
      const nieuw = await api().afmelden(adressen);
      const al = adressen.length - nieuw;
      await laadVersturen();
      melding(`✓ ${nieuw} ${nieuw === 1 ? 'adres' : 'adressen'} afgemeld.${al ? ` ${al} ${al === 1 ? 'was' : 'waren'} al afgemeld.` : ''}`, 'goed');
    } catch (e) { melding('⚠ ' + esc(e.message || e), 'fout'); }
    finally { knop.disabled = false; }
  };

  window.nieuwsbriefAfmeldingTerug = async function (email) {
    if (!confirm(`${email} weer de nieuwsbrief sturen? Doe dit alleen als deze gast daar zelf om heeft gevraagd.`)) return;
    try { await api().afmeldingTerugdraaien(email); await laadVersturen(); } catch (e) { melding('⚠ ' + esc(e.message || e), 'fout'); }
  };

  const brief = () => ({ onderwerp: $('nw-onderwerp').value.trim(), inleiding: $('nw-inleiding').value, agenda_maanden: Number($('nw-agenda').value) });

  window.nieuwsbriefVoorbeeld = async function () {
    melding('');
    try {
      const r = await api().voorbeeld(brief());
      const f = $('nw-voorbeeld-frame');
      f.srcdoc = r.html;
      $('nw-voorbeeld').style.display = 'block';
    } catch (e) { melding('⚠ ' + esc(e.message || e), 'fout'); }
  };
  window.nieuwsbriefVoorbeeldSluiten = () => { $('nw-voorbeeld').style.display = 'none'; };

  window.nieuwsbriefTest = async function () {
    const naar = prompt('Testmail sturen naar:', (window.BROEKHOF && window.BROEKHOF.instellingen && window.BROEKHOF.instellingen.email_info) || 'info@debroekhof.nl');
    if (!naar) return;
    melding('Testmail versturen…');
    try {
      const r = await api().test({ ...brief(), naar });
      melding(`✓ Testmail verstuurd naar ${esc(r.naar)}.`, 'goed');
    } catch (e) { melding('⚠ ' + esc(e.message || e), 'fout'); }
  };

  window.nieuwsbriefVersturen = async function () {
    const b = brief();
    const aantal = ontvangersData ? ontvangersData.ontvangers.length : '?';
    if (!b.onderwerp) { melding('⚠ Vul een onderwerp in.', 'fout'); return; }
    if (!confirm(`Nieuwsbrief "${b.onderwerp}" nu versturen naar ${aantal} oud-gasten?${ontvangersData && spreiding() ? '\n\n' + spreidTekst(spreiding()) : ''}\n\nDit kan niet worden teruggedraaid.`)) return;
    const knop = $('nw-verstuur');
    knop.disabled = true;
    melding('Bezig met versturen…');
    try {
      const r = await api().versturen(b);
      $('nw-onderwerp').value = ''; $('nw-inleiding').value = '';
      await conceptBewaren(false);   // onderwerp en inleiding leeg, maanden agenda blijft
      await laadVersturen();
      melding(`✓ Nieuwsbrief verstuurd naar ${r.verzonden} oud-gasten.${r.wachtend ? ` De andere ${r.wachtend} krijgen hem vanzelf in de komende dagen; je hoeft niets te doen.` : ''}${r.mislukt ? ` ${r.mislukt} mislukt: ${esc(r.fouten.join('; '))}` : ''} Je vindt hem terug onder Archief.`, r.mislukt ? 'fout' : 'goed');
    } catch (e) { melding('⚠ ' + esc(e.message || e), 'fout'); }
    finally { knop.disabled = false; }
  };

  // ── Archief ──────────────────────────────────────────────────────────
  async function laadArchief() {
    $('nw-archieflijst').textContent = 'Laden…';
    try { archief = await api().archief(); window.nieuwsbriefArchiefTekenen(); }
    catch (e) { $('nw-archieflijst').textContent = '⚠ ' + (e.message || e); }
  }

  window.nieuwsbriefArchiefTekenen = function () {
    const zoek = $('nw-zoek').value.trim().toLowerCase();
    const lijst = archief.filter(n => !zoek || (n.onderwerp + ' ' + (n.nieuwsbrief_artikelen || []).map(a => a.titel).join(' ')).toLowerCase().includes(zoek));
    if (!archief.length) { $('nw-archieflijst').innerHTML = '<p style="color:var(--text-3)">Nog geen nieuwsbrieven verstuurd.</p>'; return; }
    if (!lijst.length) { $('nw-archieflijst').innerHTML = '<p style="color:var(--text-3)">Niets gevonden.</p>'; return; }
    $('nw-archieflijst').innerHTML = `<div class="ho-lijst">${lijst.map(n => `
      <div class="ho-rij">
        <div class="ho-wie">
          <div class="ho-naam">${esc(n.onderwerp)}</div>
          <div class="ho-sub">${esc(datum(n.verzonden_op))} · ${n.aantal_wachtend ? `<b>${n.aantal_ontvangers} verstuurd, ${n.aantal_wachtend} volgen nog</b>` : `${n.aantal_ontvangers} ontvangers`}${n.aantal_mislukt ? ` · ${n.aantal_mislukt} mislukt` : ''}${n.verzonden_door ? ' · door ' + esc(n.verzonden_door) : ''}
            ${(n.nieuwsbrief_artikelen || []).length ? '· ' + esc(n.nieuwsbrief_artikelen.map(a => a.titel).join(', ')) : ''}</div>
        </div>
        <button class="ho-knop" onclick="nieuwsbriefArchiefOpenen('${n.id}')">👁 Bekijken</button>
      </div>`).join('')}</div>`;
  };

  window.nieuwsbriefArchiefOpenen = async function (id) {
    try {
      $('nw-voorbeeld-frame').srcdoc = await api().archiefHtml(id);
      $('nw-voorbeeld').style.display = 'block';
    } catch (e) { melding('⚠ ' + esc(e.message || e), 'fout'); }
  };
})();
