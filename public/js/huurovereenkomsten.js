// ═══════════════════════════════════════════════════════════════════════
// huurovereenkomsten.js — De Broekhof beheer: overzicht Huurovereenkomsten
//
// Toont alle bewaarde huurovereenkomsten, gegroepeerd per jaar van aankomst.
// Nieuwe overeenkomsten komen er vanzelf bij zodra een bevestiging wordt
// verstuurd. Oude PDF's (bv. uit OneDrive) kun je met "PDF's toevoegen"
// bij de juiste boeking zetten; de koppeling gaat op de bestandsnaam
// "JJJJ-MM-DD Huurovereenkomst Achternaam.pdf" (datum = aankomst).
// ═══════════════════════════════════════════════════════════════════════

(function () {
  'use strict';

  const $ = id => document.getElementById(id);
  const MAAND = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

  let data = null;   // { documenten, boekingen }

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
    const jaarKeuze = $('ho-jaar').value;
    const alle = regels();

    // Jarenlijst bijwerken (zonder de keuze kwijt te raken)
    const jaren = [...new Set(alle.map(d => String((d.boekingen && d.boekingen.aankomst) || d.aangemaakt_op).slice(0, 4)))].sort().reverse();
    const sel = $('ho-jaar');
    const opties = ['<option value="">Alle jaren</option>'].concat(jaren.map(j => `<option value="${j}">${j}</option>`)).join('');
    if (sel.innerHTML !== opties) { sel.innerHTML = opties; sel.value = jaren.includes(jaarKeuze) ? jaarKeuze : ''; }

    const lijst = alle.filter(d => {
      const b = d.boekingen || {};
      const jaar = String(b.aankomst || d.aangemaakt_op).slice(0, 4);
      if (sel.value && jaar !== sel.value) return false;
      if (zoek && !normaal(`${b.voornaam} ${b.achternaam} ${d.bestandsnaam}`).includes(zoek)) return false;
      return true;
    }).sort((a, b) => String((b.boekingen || {}).aankomst || '').localeCompare(String((a.boekingen || {}).aankomst || '')));

    if (!alle.length) {
      $('ho-inhoud').innerHTML = '<p>Nog geen huurovereenkomsten bewaard. Ze verschijnen hier zodra je een bevestiging met huurovereenkomst verstuurt.</p>';
      return;
    }
    if (!lijst.length) { $('ho-inhoud').innerHTML = '<p>Geen huurovereenkomsten gevonden.</p>'; return; }

    let html = '';
    let jaarNu = null;
    for (const d of lijst) {
      const b = d.boekingen || {};
      const jaar = String(b.aankomst || d.aangemaakt_op).slice(0, 4);
      if (jaar !== jaarNu) {
        if (jaarNu !== null) html += '</div>';
        html += `<h3 class="ho-jaar">${jaar}</h3><div class="ho-lijst">`;
        jaarNu = jaar;
      }
      const naam = [b.voornaam, b.achternaam].filter(Boolean).join(' ') || d.bestandsnaam;
      const labels = [
        b.geannuleerd_op ? '<span class="ho-label">geannuleerd</span>' : '',
        b.verwijderd_op ? '<span class="ho-label">boeking verwijderd</span>' : '',
        !d.opslagpad && d.drive_file_id ? '<span class="ho-label">Google Drive</span>' : '',
      ].join('');
      html += `<div class="ho-rij">
        <div class="ho-wie">
          <div class="ho-naam">${esc(naam)}${labels}</div>
          <div class="ho-sub">${esc(datumKort(b.aankomst))} – ${esc(datumKort(b.vertrek))} · ${esc(d.bestandsnaam)} · bewaard ${esc(datumKort(d.aangemaakt_op))}</div>
        </div>
        <button class="ho-knop" onclick="huurovereenkomstOpenen('${d.id}')">📄 Openen</button>
        <button class="ho-knop ho-weg" title="Verwijderen" aria-label="Verwijderen" onclick="huurovereenkomstVerwijderen('${d.id}')">🗑️</button>
      </div>`;
    }
    html += '</div>';
    $('ho-inhoud').innerHTML = html;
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
    const b = doc.boekingen || {};
    const wie = [b.voornaam, b.achternaam].filter(Boolean).join(' ') || doc.bestandsnaam;
    if (!confirm(`Huurovereenkomst van ${wie} (${datumKort(b.aankomst)}) verwijderen?\n\nDe PDF wordt uit de app gewist en kan niet worden teruggezet. Een kopie in OneDrive blijft staan.`)) return;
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
    const m = String(naam).match(/(\d{4}-\d{2}-\d{2})\s*Huurovereenkomst\s*(.*?)(?:-\d+)?\.pdf$/i);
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

  window.huurovereenkomstenToevoegen = async function (invoer) {
    const bestanden = [...(invoer.files || [])];
    invoer.value = '';
    if (!bestanden.length) return;
    try {
      if (!data) data = await window.beheerHuurovereenkomsten.laden();
    } catch (e) { melding('⚠ ' + esc(e.message || e), 'fout'); return; }

    const toegevoegd = [], dubbel = [], overgeslagen = [];
    for (let i = 0; i < bestanden.length; i++) {
      const f = bestanden[i];
      melding(`Bezig met toevoegen… (${i + 1} van ${bestanden.length})`);
      const info = leesBestandsnaam(f.name);
      if (!info) { overgeslagen.push(`${f.name}: naam niet herkend`); continue; }
      const boeking = zoekBoeking(info);
      if (!boeking) { overgeslagen.push(`${f.name}: geen boeking met aankomst ${datumKort(info.aankomst)}`); continue; }
      try {
        const r = await window.beheerHuurovereenkomsten.toevoegen(f, boeking);
        (r === 'toegevoegd' ? toegevoegd : dubbel).push(f.name);
      } catch (e) {
        overgeslagen.push(`${f.name}: ${e.message || e}`);
      }
    }

    await window.toonHuurovereenkomsten();
    let t = `✓ ${toegevoegd.length} toegevoegd`;
    if (dubbel.length) t += `, ${dubbel.length} stond${dubbel.length === 1 ? '' : 'en'} er al`;
    if (overgeslagen.length) t += `.<br>Niet toegevoegd:<br>• ${overgeslagen.map(esc).join('<br>• ')}`;
    melding(t, overgeslagen.length && !toegevoegd.length ? 'fout' : 'goed');
  };

  // Voor controle buiten de browser
  window.huurovereenkomstLeesBestandsnaam = leesBestandsnaam;
})();
