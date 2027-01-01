// ═══════════════════════════════════════════════════════════════════════
// huurovereenkomsten.js — De Broekhof beheer: overzicht Huurovereenkomsten
//
// Toont alle bewaarde huurovereenkomsten per jaar van aankomst; standaard het
// huidige jaar.
// Nieuwe overeenkomsten komen er vanzelf bij zodra een bevestiging wordt
// verstuurd. Oude PDF's (bv. uit OneDrive) voeg je toe met "PDF's toevoegen"
// of met "Map toevoegen" (een hele map in één keer). De koppeling met de
// boeking gaat op de bestandsnaam "JJJJ-MM-DD Huurovereenkomst Achternaam.pdf"
// (datum = aankomst). Is er geen boeking, dan komen naam en datum daaruit.
// ═══════════════════════════════════════════════════════════════════════

(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const MAAND = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

  let data = null;   // { documenten, boekingen }
  let jaarKeuze = String(new Date().getFullYear());   // '' = alle jaren

  const datumKort = iso => {
    if (!iso) return '';
    const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
    return `${d} ${MAAND[m - 1]} ${y}`;
  };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const normaal = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/g, '');

  function melding(tekst, soort) {
    const el = $('ho-melding');
    if (!tekst) { el.style.display = 'none'; return; }
    el.style.cssText = 'padding:11px 14px;border-radius:var(--r);font-size:.85rem;line-height:1.5;margin:0 0 12px;' +
      (soort === 'fout' ? 'background:var(--err-bg);color:var(--err)'
        : soort === 'goed' ? 'background:var(--ok-bg);color:var(--ok)'
          : 'background:var(--card);border:1px solid var(--border);color:var(--text-2)');
    el.innerHTML = tekst;
    el.style.display = 'block';
  }

  // Aankomst en naam: van de boeking, of bij een oude PDF uit de bestandsnaam
  function gegevens(d) {
    const b = d.boekingen;
    const info = b ? null : leesBestandsnaam(d.bestandsnaam);
    return {
      aankomst: String((b && b.aankomst) || (info && info.aankomst) || d.aangemaakt_op).slice(0, 10),
      naam: (b ? [b.voornaam, b.achternaam].filter(Boolean).join(' ') : info && info.naam) || d.bestandsnaam,
    };
  }

  // Eén regel per PDF: dezelfde PDF opnieuw verstuurd geeft geen dubbele regel
  function regels() {
    const gezien = new Set();
    const uit = [];
    for (const d of data.documenten) {
      const sleutel = d.opslagpad || d.drive_file_id || d.id;
      if (gezien.has(sleutel)) continue;
      gezien.add(sleutel);
      uit.push(d);
    }
    return uit;
  }

  window.huurovereenkomstenTekenen = function () {
    if (!data) return;
    const zoek = normaal($('ho-zoek').value);
    const alle = regels().map(d => Object.assign({ d }, gegevens(d)));

    // Jarenlijst bijwerken; het gekozen jaar staat er altijd bij, ook als het nog leeg is
    const jaren = [...new Set(alle.map(r => r.aankomst.slice(0, 4)).concat(String(new Date().getFullYear()), jaarKeuze || []))].sort().reverse();
    const sel = $('ho-jaar');
    const opties = ['<option value="">Alle jaren</option>'].concat(jaren.map(j => `<option value="${j}">${j}</option>`)).join('');
    if (sel.innerHTML !== opties) sel.innerHTML = opties;
    sel.value = jaarKeuze;

    const gevonden = alle.filter(r => !zoek || normaal(`${r.naam} ${r.d.bestandsnaam}`).includes(zoek));
    const lijst = gevonden.filter(r => !jaarKeuze || r.aankomst.slice(0, 4) === jaarKeuze)
      .sort((a, b) => b.aankomst.localeCompare(a.aankomst));

    if (!alle.length) {
      $('ho-inhoud').innerHTML = '<p>Nog geen huurovereenkomsten bewaard. Ze verschijnen hier zodra je een bevestiging met huurovereenkomst verstuurt.</p>';
      return;
    }
    if (!lijst.length) {
      const elders = jaarKeuze && gevonden.length
        ? ` <button class="ho-knop" onclick="huurovereenkomstenJaar('')">Toon alle jaren (${gevonden.length})</button>` : '';
      $('ho-inhoud').innerHTML = `<p>Geen huurovereenkomsten gevonden${jaarKeuze ? ' in ' + jaarKeuze : ''}.${elders}</p>`;
      return;
    }

    let html = '';
    let jaarNu = null;
    for (const { d, naam, aankomst } of lijst) {
      const b = d.boekingen || {};
      const jaar = aankomst.slice(0, 4);
      if (jaar !== jaarNu) {
        if (jaarNu !== null) html += '</div>';
        html += `<h3 class="ho-jaar">${jaar}</h3><div class="ho-lijst">`;
        jaarNu = jaar;
      }
      const labels = [
        b.geannuleerd_op ? '<span class="ho-label">geannuleerd</span>' : '',
        b.verwijderd_op ? '<span class="ho-label">boeking verwijderd</span>' : '',
        !d.opslagpad && d.drive_file_id ? '<span class="ho-label">Google Drive</span>' : '',
      ].join('');
      html += `<div class="ho-rij">
        <div class="ho-wie">
          <div class="ho-naam">${esc(naam)}${labels}</div>
          <div class="ho-sub">${b.vertrek ? `${esc(datumKort(aankomst))} – ${esc(datumKort(b.vertrek))}` : `aankomst ${esc(datumKort(aankomst))}`} · ${esc(d.bestandsnaam)} · bewaard ${esc(datumKort(d.aangemaakt_op))}</div>
        </div>
        <button class="ho-knop" onclick="huurovereenkomstOpenen('${d.id}')">📄 Openen</button>
        <button class="ho-knop ho-weg" title="Verwijderen" aria-label="Verwijderen" onclick="huurovereenkomstVerwijderen('${d.id}')">🗑️</button>
      </div>`;
    }
    html += '</div>';
    $('ho-inhoud').innerHTML = html;
  };

  window.huurovereenkomstenJaar = function (jaar) {
    jaarKeuze = jaar;
    window.huurovereenkomstenTekenen();
  };

  window.toonHuurovereenkomsten = async function () {
    toonPagina('page-huurovereenkomsten');
    if (!data) $('ho-inhoud').textContent = 'Laden…';
    try {
      data = await window.beheerHuurovereenkomsten.laden();
      window.huurovereenkomstenTekenen();
    } catch (e) {
      $('ho-inhoud').textContent = '⚠ ' + (e.message || e);
    }
  };

  window.huurovereenkomstOpenen = async function (id) {
    const doc = data && data.documenten.find(d => d.id === id);
    if (!doc) return;
    // Venster direct openen (anders blokkeert Safari het), daarna het adres zetten
    const venster = window.open('', '_blank');
    try {
      const url = await window.beheerHuurovereenkomsten.link(doc);
      if (venster) venster.location = url; else window.location.href = url;
    } catch (e) {
      if (venster) venster.close();
      melding('⚠ ' + esc(e.message || e), 'fout');
    }
  };

  window.huurovereenkomstVerwijderen = async function (id) {
    const doc = data && data.documenten.find(d => d.id === id);
    if (!doc) return;
    const { naam: wie, aankomst } = gegevens(doc);
    if (!confirm(`Huurovereenkomst van ${wie} (${datumKort(aankomst)}) verwijderen?\n\nDe PDF wordt uit de app gewist en kan niet worden teruggezet. Een kopie in OneDrive blijft staan.`)) return;
    try {
      await window.beheerHuurovereenkomsten.verwijderen(doc);
      await window.toonHuurovereenkomsten();
      melding(`✓ Huurovereenkomst van ${esc(wie)} verwijderd.`, 'goed');
    } catch (e) {
      await window.toonHuurovereenkomsten();
      melding('⚠ ' + esc(e.message || e), 'fout');
    }
  };

  // ── Oude PDF's toevoegen ─────────────────────────────────────────────
  // "2026-03-20 Huurovereenkomst van den Berg-1.pdf" → datum + naam
  function leesBestandsnaam(naam) {
    const m = String(naam).match(/^(\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\s*Huurovereenkomst\s*(.*?)(?:-\d+)?\.pdf$/i);
    return m ? { aankomst: m[1], naam: m[2].trim() } : null;
  }

  function zoekBoeking(info) {
    const opDatum = data.boekingen.filter(b => String(b.aankomst).slice(0, 10) === info.aankomst);
    if (!opDatum.length) return null;
    const n = normaal(info.naam);
    const opNaam = opDatum.filter(b => n && (normaal(b.achternaam).includes(n) || n.includes(normaal(b.achternaam))));
    if (opNaam.length === 1) return opNaam[0];
    const boekingen = opDatum.filter(b => b.soort === 'boeking');
    return boekingen.length === 1 ? boekingen[0] : (opDatum.length === 1 ? opDatum[0] : null);
  }

  window.huurovereenkomstenKiezen = function () { $('ho-bestand').click(); };

  window.huurovereenkomstenMapKiezen = function () { $('ho-map').click(); };

  // Staat deze overeenkomst al in de lijst? Kijkt naar de boeking, of anders naar
  // datum en naam, want de bestandsnaam kan iets afwijken (bv. "-1" erachter).
  function staatErAl(info, boeking) {
    return data.documenten.some(d => {
      if (boeking) return d.boeking_id === boeking.id;
      const g = gegevens(d);
      return !d.boeking_id && g.aankomst === info.aankomst && normaal(g.naam) === normaal(info.naam);
    });
  }

  // heleMap: andere bestanden in de map stil overslaan en niets dubbel opslaan
  window.huurovereenkomstenToevoegen = async function (invoer, heleMap) {
    let bestanden = [...(invoer.files || [])];
    invoer.value = '';
    if (!bestanden.length) return;
    let andere = 0;
    if (heleMap) {
      const totaal = bestanden.length;
      bestanden = bestanden.filter(f => leesBestandsnaam(f.name));
      if (!bestanden.length) { melding('⚠ In deze map staan geen huurovereenkomsten. De bestandsnaam moet beginnen met de aankomstdatum, zoals "2026-03-20 Huurovereenkomst van den Berg.pdf".', 'fout'); return; }
      andere = totaal - bestanden.length;
    }
    try {
      data = await window.beheerHuurovereenkomsten.laden();
    } catch (e) { melding('⚠ ' + esc(e.message || e), 'fout'); return; }

    const toegevoegd = [], dubbel = [], overgeslagen = [];
    for (let i = 0; i < bestanden.length; i++) {
      const f = bestanden[i];
      melding(`Bezig met toevoegen… (${i + 1} van ${bestanden.length})`);
      const info = leesBestandsnaam(f.name);
      if (!info) { overgeslagen.push(`${f.name}: naam niet herkend`); continue; }
      const boeking = zoekBoeking(info);
      if ((heleMap || !boeking) && staatErAl(info, boeking)) { dubbel.push(f.name); continue; }
      try {
        const r = await window.beheerHuurovereenkomsten.toevoegen(f, boeking, info.aankomst);
        data.documenten.push({ bestandsnaam: f.name, boeking_id: boeking ? boeking.id : null, boekingen: boeking });
        (r === 'toegevoegd' ? toegevoegd : dubbel).push(f.name);
      } catch (e) {
        overgeslagen.push(`${f.name}: ${e.message || e}`);
      }
    }

    await window.toonHuurovereenkomsten();
    let t = `✓ ${toegevoegd.length} toegevoegd`;
    if (dubbel.length) t += `, ${dubbel.length} stond${dubbel.length === 1 ? '' : 'en'} er al`;
    if (andere) t += `. Alleen de PDF's van huurovereenkomsten zijn geladen; ${andere} ${andere === 1 ? 'ander bestand' : 'andere bestanden'} in de map niet`;
    if (toegevoegd.length && jaarKeuze) t += `. Je ziet nu alleen ${jaarKeuze}; kies hierboven een ander jaar om de rest te zien`;
    if (overgeslagen.length) t += `.<br>Niet toegevoegd:<br>• ${overgeslagen.map(esc).join('<br>• ')}`;
    melding(t, overgeslagen.length && !toegevoegd.length ? 'fout' : 'goed');
  };

  // Voor controle buiten de browser
  window.huurovereenkomstLeesBestandsnaam = leesBestandsnaam;
})();
