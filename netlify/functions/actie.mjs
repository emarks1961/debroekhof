// ═══════════════════════════════════════════════════════════════════════
// actie.mjs — De Broekhof beheer: alle serveracties in één function
//
// Aanroep: POST /api/actie  { actie: '<naam>', ... }
//
//   Voor ingelogde beheerders (Authorization: Bearer <Supabase-token>):
//     nuki             code vastleggen in het Nuki-slot
//     verwerk-boeking  bevestiging + PDF mailen (en eventueel Nuki-code)
//     pdf-link         tijdelijke downloadlink voor een opgeslagen PDF
//     mail             soort: overzicht | sleutelbeheerder | aankomst
//     onedrive-koppelen  inlogadres van Microsoft om OneDrive te koppelen
//     website-laden    teksten, tarieven en foto's van www.debroekhof.nl
//     website-opslaan  opslaan en de website opnieuw laten bouwen (WEBSITE_BUILD_HOOK)
//   Intern (header x-broekhof-geheim):
//     dagelijks        aankomstmails, borgherinneringen + op maandag de betaalwaarschuwing (INTERN_GEHEIM)
//     micazu-import    nieuwe Micazu-boeking uit micazu.gs (MICAZU_GEHEIM)
//
//   POST /api/micazu-inbound  webhook "email.received" van Resend (RESEND_WEBHOOK_SECRET):
//     leest de ontvangen Micazu-mail, maakt de boeking aan en mailt info@ een melding.
//   GET  /api/onedrive-koppelen  terugkeer na inloggen bij Microsoft (OneDrive koppelen)
//
// Alleen ingebouwde Node-modules en fetch; alles in dit ene bestand.
// ═══════════════════════════════════════════════════════════════════════

import { createHmac, timingSafeEqual } from 'node:crypto';
import websiteStandaard from '../../website/inhoud-standaard.json' with { type: 'json' };

const TZ = 'Europe/Amsterdam';
const BUCKET = 'huurovereenkomsten';
const env = k => process.env[k] || '';

// ── HTTP ─────────────────────────────────────────────────────────────
const antwoord = (obj, status = 200) => Response.json(obj, { status });
const fout = (message, status = 200) => antwoord({ status: 'error', message }, status);

class Fout extends Error {}

// ── Supabase (service role) ──────────────────────────────────────────
async function db(pad, { method = 'GET', body, prefer } = {}) {
  const res = await fetch(`${env('SUPABASE_URL')}/rest/v1/${pad}`, {
    method,
    headers: {
      apikey: env('SUPABASE_SERVICE_ROLE_KEY'),
      Authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`,
      'Content-Type': 'application/json',
      ...(prefer ? { Prefer: prefer } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const tekst = await res.text();
  if (!res.ok) throw new Fout(`Database ${res.status}: ${tekst.slice(0, 200)}`);
  return tekst ? JSON.parse(tekst) : null;
}

async function opslagLezen(pad) {
  const res = await fetch(`${env('SUPABASE_URL')}/storage/v1/object/${BUCKET}/${encodeURI(pad)}`, {
    headers: { Authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}` },
  });
  if (!res.ok) throw new Fout(`PDF niet gevonden in opslag (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

async function opslagLink(pad, bestandsnaam) {
  const res = await fetch(`${env('SUPABASE_URL')}/storage/v1/object/sign/${BUCKET}/${encodeURI(pad)}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('SUPABASE_SERVICE_ROLE_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ expiresIn: 600 }),
  });
  if (!res.ok) throw new Fout(`Downloadlink maken mislukt (${res.status})`);
  const { signedURL } = await res.json();
  return `${env('SUPABASE_URL')}/storage/v1${signedURL}&download=${encodeURIComponent(bestandsnaam)}`;
}

async function gebruikerUitToken(req) {
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const res = await fetch(`${env('SUPABASE_URL')}/auth/v1/user`, {
    headers: { apikey: env('SUPABASE_ANON_KEY'), Authorization: auth },
  });
  if (!res.ok) return null;
  const user = await res.json();
  const rij = await db(`beheerders?user_id=eq.${user.id}&select=naam`);
  return rij.length ? { id: user.id, naam: rij[0].naam } : null;
}

async function laadInstellingen() {
  const rijen = await db('instellingen?select=sleutel,waarde');
  return Object.fromEntries(rijen.map(r => [r.sleutel, r.waarde]));
}

async function laadBoeking(id) {
  const rij = await db(`boekingen?id=eq.${encodeURIComponent(id)}&verwijderd_op=is.null&select=*`);
  if (!rij.length) throw new Fout('Boeking niet gevonden');
  return rij[0];
}

async function actieveBoekingen() {
  const grens = plusDagen(vandaag(), -7);
  return db(`boekingen?verwijderd_op=is.null&geannuleerd_op=is.null&soort=eq.boeking&vertrek=gte.${grens}&order=aankomst.asc&select=*`);
}

// ── Datums (altijd Nederlandse tijd) ─────────────────────────────────
function vandaag() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' })
    .format(new Date());
}

function plusDagen(iso, n) {
  const d = new Date(iso + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const DAGEN = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const MAANDEN_KORT = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];

function dagVan(iso) { return new Date(iso + 'T12:00:00Z').getUTCDay(); }
function nl(iso) { const [y, m, d] = String(iso).slice(0, 10).split('-'); return `${d}-${m}-${y}`; }
function nlLang(iso) { return iso ? `${DAGEN[dagVan(iso)]} ${nl(iso)}` : ''; }
function nlKort(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${DAGEN[dagVan(iso)]} ${d} ${MAANDEN_KORT[m - 1]} ${y}`;
}
const uur = t => String(t || '').slice(0, 5);

// UTC-offset van Nederland op een datum + tijd, bv. "+02:00"
function tzOffset(iso, hhmm) {
  const gok = new Date(`${iso}T${hhmm}:00Z`);
  const naam = new Intl.DateTimeFormat('en-US', { timeZone: TZ, timeZoneName: 'longOffset' })
    .formatToParts(gok).find(p => p.type === 'timeZoneName').value; // "GMT+02:00"
  return naam === 'GMT' ? '+00:00' : naam.replace('GMT', '');
}

function tijdPlus(hhmm, min) {
  const [h, m] = hhmm.split(':').map(Number);
  const t = (((h * 60 + m + min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}

// ── Opmaak ───────────────────────────────────────────────────────────
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// "€ 1.250" bij hele euro's, anders "€ 1.250,50"
const euro = v => {
  const [heel, cent] = (Number(v) || 0).toFixed(2).split('.');
  return '€ ' + heel.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (cent === '00' ? '' : ',' + cent);
};

function telLokaal(v) {
  let s = String(v || '').replace(/\s+/g, '');
  if (s.startsWith('+31')) return '0' + s.slice(3);
  if (s.startsWith('0031')) return '0' + s.slice(4);
  return s;
}

function telInternationaal(v) {
  let s = String(v || '').replace(/[\s-]+/g, '');
  if (!s) return '';
  if (s.startsWith('00')) return '+' + s.slice(2);
  if (s.startsWith('+')) return s;
  if (s.startsWith('0')) return '+31' + s.slice(1);
  return '+' + s;
}

function afwijkend(tijd, standaard) {
  return tijd && tijd !== standaard ? ' <span style="color:#c0392b;font-weight:bold">⚠️ Afwijkend!</span>' : '';
}

function boekingKaartHtml(b, inst, nieuw = false) {
  const std = inst.tijden || { checkin: '16:00', checkout: '10:00' };
  const ci = uur(b.checkin) || std.checkin, co = uur(b.checkout) || std.checkout;
  const telL = telLokaal(b.telefoon), telI = telInternationaal(b.telefoon);
  return `
  <div style="border:${nieuw ? '2px solid #8c6d3f;background:#fffbeb' : '1px solid #ddd'};padding:16px;margin-bottom:14px;font-family:Arial,sans-serif;font-size:13px;border-radius:4px">
    <h3 style="margin:0 0 10px 0;color:#8c6d3f;font-size:15px">${nieuw ? '<span style="background:#8c6d3f;color:#fff;font-size:11px;padding:2px 6px;border-radius:3px;margin-right:6px">NIEUW</span>' : ''}${nlLang(b.aankomst)} - ${esc(b.aanhef || '')} ${esc(b.achternaam)}</h3>
    <p style="margin:0 0 4px 0"><b>Aankomst</b><br>${nlLang(b.aankomst)} om ${ci} uur${afwijkend(ci, std.checkin)}</p>
    <p style="margin:0 0 10px 0"><b>Vertrek</b><br>${nlLang(b.vertrek)} om ${co} uur${afwijkend(co, std.checkout)}</p>
    <p style="margin:0 0 4px 0"><b>Huurder</b><br>
      ${esc([b.aanhef, b.voornaam, b.achternaam].filter(Boolean).join(' '))}<br>
      ${telL ? `<a href="tel:${esc(telL)}">${esc(telL)}</a>` : '-'}
      ${telI ? ` | <a href="https://wa.me/${esc(telI.replace('+', ''))}">WhatsApp</a>` : ''}<br>
      ${b.email ? `<a href="mailto:${esc(b.email)}">${esc(b.email)}</a>` : '-'}
    </p>
    <p style="margin:0 0 4px 0">Personen: ${b.personen} &nbsp;|&nbsp; Huisdieren: ${b.huisdieren ? b.huisdieren : 'geen'}
      &nbsp;|&nbsp; Bedlinnen: ${b.bedlinnen || 0} &nbsp;|&nbsp; Keukenlinnen: ${b.keukenlinnen || 0}</p>
    <p style="margin:0">Schoonmaak: ${euro(b.schoonmaak)} &nbsp;|&nbsp; Toegangscode: <b>${esc(b.toegangscode || '-')}</b></p>
  </div>`;
}

function ondertekeningHtml(inst) {
  return `<p>Met vriendelijke groet,<br>
    ${inst.ondertekening ? `<b>${esc(inst.ondertekening)}</b><br>` : ''}
    Vakantiewoning De Broekhof<br>
    <a href="mailto:${esc(inst.email_info)}">${esc(inst.email_info)}</a>
    ${inst.telefoon ? `<br>${esc(inst.telefoon)}` : ''}</p>`;
}

function aankomstMailHtml(b, inst) {
  const std = inst.tijden || { checkin: '16:00', checkout: '10:00' };
  const ontvangst = inst.ontvangst_naam || 'Onze sleutelbeheerder';
  return `<html><body style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;max-width:600px">
    <p>Geachte ${esc(b.aanhef || '')} ${esc(b.achternaam)}, beste ${esc(b.voornaam)},</p>
    <p>Uw verblijf in vakantiewoning De Broekhof nadert! Wij verheugen ons op uw komst en willen u graag de volgende informatie meegeven.</p>
    <p><b>Inpakken:</b><br>
    Behalve passende kleding voor het jaargetijde en toiletspullen vragen wij om zelf handdoeken mee te nemen. Linnensets en keukenlinnen zijn als extra beschikbaar op verzoek. Het huis is verder compleet ingericht, met onder meer keukengerei, spelletjes, etc. Veel basisbehoeften als kruiden, suiker, zijn aanwezig. Wat u niet aantreft is verkrijgbaar bij supermarkt Plus, Hoofdweg 86, 7382 BK Klarenbeek.</p>
    <p><b>De route:</b><br>
    Vakantiewoning de Broekhof is gelegen aan de Landweg 10, 7382 BL Klarenbeek. U kunt vanaf de snelweg A1 afslag Voorst nemen (N345) en na 8,9 km de rotonde, afslag Klarenbeek (N789). Deze weg 3,1 km volgen tot aan de afslag Kopermolenweg. Na 350 m linksaf naar de Landweg. De Broekhof bevindt zich na 1,3 km aan uw linkerhand.</p>
    <p><b>Check-in:</b> ${nlLang(b.aankomst)} om <b>${uur(b.checkin) || std.checkin} uur</b><br>
    Wij willen u vragen de kosten voor de eindschoonmaak bij aankomst contant af te rekenen. ${esc(ontvangst)} zal u ontvangen en wegwijs maken in de woning.${inst.ontvangst_telefoon ? ` Bij vragen bereikt u haar op ${esc(inst.ontvangst_telefoon)}.` : ''}</p>
    <p><b>Verblijf:</b><br>
    Gedurende uw verblijf heeft u de beschikking over de sleutels van het huis. Tevens krijgt u toegang tot de voordeur middels een persoonlijke code. Verdere informatie over het huis en de omgeving treft u aan in de informatiemap. Een digitale versie van de informatiemap is te vinden op <a href="https://www.debroekhof.app">www.debroekhof.app</a></p>
    <p><b>Toegangscode voordeur:</b> <span style="font-size:18px;font-weight:bold;letter-spacing:2px">${esc(b.toegangscode || '-')}</span></p>
    <p><b>Check-out:</b> ${nlLang(b.vertrek)} om <b>${uur(b.checkout) || std.checkout} uur</b><br>
    Laat de sleutels achter op het sleutelrekje bij de zijdeur. U kunt het pand verlaten door de voordeur achter zich dicht te trekken.</p>
    <p><b>Evaluatie:</b><br>
    Na afloop van uw verblijf zult u worden uitgenodigd door ons boekingsbureau Micazu om een beoordeling te geven. Uiteraard stellen wij dit zeer op prijs en zullen eventuele suggesties graag ter harte nemen.</p>
    <p><b>Hieronder enkele huishoudelijke mededelingen:</b><br>
    - er is zowel een Nespresso als een filter koffiezet apparaat aanwezig<br>
    - vaatwasmachine graag uitgeruimd en leeg achter laten<br>
    - het vuilnis graag naar buiten in de daarvoor bestemde containers<br>
    - bed- en keukenlinnen is tegen betaling beschikbaar. Bed is niet opgemaakt.<br>
    - handdoeken dient u zelf mee te nemen<br>
    - roken in het huis is niet toegestaan<br>
    - zorg dat eventuele huisdieren zo min mogelijk hun sporen achterlaten</p>
    <p>Wij wensen u een bijzonder prettig verblijf in De Broekhof!</p>
    ${ondertekeningHtml(inst)}
    <hr style="border:none;border-top:1px solid #ddd;margin:20px 0">
    ${boekingKaartHtml(b, inst)}
    ${extrasKnopHtml(b, inst)}
  </body></html>`;
}

// Onderaan de herinneringsmail: knop die een ingevulde mail opent om extra's aan te vragen
function extrasKnopHtml(b, inst) {
  const naam = [b.voornaam, b.achternaam].filter(Boolean).join(' ');
  const onderwerp = `Aanvraag extra's - ${naam} (${nl(b.aankomst)})`;
  const tekst = [
    `Boeking: ${naam}, ${nl(b.aankomst)} t/m ${nl(b.vertrek)}`,
    '',
    'Graag ontvang ik de volgende extra\'s (vul het aantal en/of een toelichting in):',
    '',
    'Bedlinnen (aantal personen): ',
    'Keukenlinnen (aantal): ',
    'Kinderbed (aantal): ',
    'Extra personen (aantal): ',
    'Extra huisdieren (aantal): ',
    'Overig: ',
    '',
    'Toelichting: ',
    '',
  ].join('\r\n');
  const href = `mailto:${inst.email_info || 'info@debroekhof.nl'}?subject=${encodeURIComponent(onderwerp)}&body=${encodeURIComponent(tekst)}`;
  return `
    <div style="margin:24px 0 8px 0;padding:16px;border-top:1px solid #ddd;text-align:center">
      <p style="margin:0 0 12px 0">In bovenstaand venster ziet u de reeds door u betaalde extra's. Nog iets vergeten? Geef s.v.p. aanvullende extra's aan ons door, wij zullen uw aanvraag zo spoedig mogelijk beantwoorden.</p>
      <a href="${esc(href)}" style="display:inline-block;padding:12px 22px;background:#8c6d3f;color:#ffffff;text-decoration:none;font-weight:bold;border-radius:4px">Ik wil graag nog extra's bestellen</a>
    </div>`;
}

function overzichtHtml(boekingen, inst, intro = '', nieuw = new Set()) {
  return `<div style="font-family:Arial,sans-serif;font-size:14px;max-width:700px">
    ${intro}
    <h2 style="color:#8c6d3f">Boekingen De Broekhof - ${nl(vandaag())}</h2>
    <p>${boekingen.length} actieve boekingen</p>
    ${boekingen.map(b => boekingKaartHtml(b, inst, nieuw.has(b.id))).join('')}
  </div>`;
}

// ── Mail (Resend) ────────────────────────────────────────────────────
// Kopje boven elke mail: klein logo, de titel van de mail en een dun lijntje in huisstijlgoud.
// Tabellen en inline stijlen, zodat het ook in Outlook en Gmail goed staat.
function metKop(titel, html) {
  const basis = (env('URL') || '').replace(/\/$/, '');
  const logo = basis ? `<td style="width:56px;padding:0 14px 0 0;vertical-align:middle"><img src="${esc(basis)}/img/logo-mail.png" width="56" height="56" alt="de Broekhof" style="display:block;border:0;border-radius:6px"></td>` : '';
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:700px;margin:0 0 20px 0;border-collapse:collapse">
    <tr>${logo}<td style="vertical-align:middle;font-family:Georgia,'Times New Roman',serif;font-size:20px;font-weight:bold;color:#2d2921">${esc(titel)}</td></tr>
    <tr><td colspan="2" style="padding-top:12px"><div style="height:2px;line-height:2px;font-size:0;background:#8c6d3f">&nbsp;</div></td></tr>
  </table>${html}`;
}

const geldigAdres = s => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(String(s || '').trim());

async function mail({ naar, cc = [], onderwerp, html, tekst, bijlagen = [], soort, boekingId = null, sleutel = null }, inst) {
  const to = [].concat(naar).filter(geldigAdres);
  const ccLijst = [].concat(cc).filter(a => geldigAdres(a) && !to.includes(a));
  if (!to.length) throw new Fout('Geen geldig e-mailadres om naar te versturen');
  const afzender = env('MAIL_FROM') || `${inst.afzender_naam || 'De Broekhof'} <${inst.email_info}>`;

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: afzender, to, cc: ccLijst.length ? ccLijst : undefined, reply_to: inst.email_info,
      subject: onderwerp, html: html ? metKop(onderwerp, html) : html, text: tekst,
      attachments: bijlagen.length ? bijlagen.map(b => ({ filename: b.naam, content: b.inhoud.toString('base64') })) : undefined,
    }),
  });
  const ok = res.ok;
  const melding = ok ? null : (await res.text()).slice(0, 300);
  await db('mail_log', {
    method: 'POST',
    body: { boeking_id: boekingId, soort, sleutel, naar: to.join(', '), cc: ccLijst.join(', ') || null,
            onderwerp, status: ok ? 'verzonden' : 'mislukt', foutmelding: melding },
  }).catch(() => {}); // dubbele automatische mail of logfout mag het versturen niet blokkeren
  if (!ok) throw new Fout(`Mail versturen mislukt: ${melding}`);
  return to.join(', ') + (ccLijst.length ? ` (cc: ${ccLijst.join(', ')})` : '');
}

// ── Nuki ─────────────────────────────────────────────────────────────
// De Nuki-app toont het ID van het slot zonder apparaattype; de Web API wil het ID mét
// dat type ervoor (hexadecimaal: type + 8 cijfers). Daarom zoeken we het slot op in het
// account: NUKI_SMARTLOCK_ID mag het volledige ID zijn, of het ID uit de app (decimaal of hex).
let nukiSlotId = null;
async function zoekNukiSlot() {
  if (nukiSlotId) return nukiSlotId;
  const ingesteld = env('NUKI_SMARTLOCK_ID').trim();
  if (!ingesteld) throw new Fout('Het Nuki-slot is nog niet ingesteld (NUKI_SMARTLOCK_ID ontbreekt)');
  const res = await fetch('https://api.nuki.io/smartlock', {
    headers: { Authorization: `Bearer ${env('NUKI_API_TOKEN')}`, Accept: 'application/json' },
  });
  if (!res.ok) throw new Fout(`Nuki API fout ${res.status} bij het opzoeken van het slot: ${(await res.text()).slice(0, 200)}`);
  const sloten = await res.json();
  const zonderType = n => n % 2 ** 32;
  const decimaal = /^\d+$/.test(ingesteld) ? Number(ingesteld) : NaN;
  const hex = /^[0-9a-f]{7,9}$/i.test(ingesteld) ? parseInt(ingesteld, 16) : NaN;
  const slot = sloten.find(s => s.smartlockId === decimaal)
    || sloten.find(s => zonderType(s.smartlockId) === zonderType(decimaal))
    || sloten.find(s => zonderType(s.smartlockId) === zonderType(hex));
  if (!slot) {
    const gevonden = sloten.map(s => `${s.name} (${s.smartlockId})`).join(', ') || 'geen';
    throw new Fout(`Slot ${ingesteld} staat niet in het Nuki-account. Gevonden sloten: ${gevonden}`);
  }
  nukiSlotId = slot.smartlockId;
  return nukiSlotId;
}

async function maakNukiCode({ naam, code, aankomst, vertrek, checkIn, checkOut }) {
  const codeNum = parseInt(String(code).replace(/\D/g, ''), 10);
  if (!codeNum || codeNum < 100000 || codeNum > 999999) return { status: 'error', message: 'Ongeldige code' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(aankomst) || !/^\d{4}-\d{2}-\d{2}$/.test(vertrek)) {
    return { status: 'error', message: 'Aankomst en vertrek zijn verplicht' };
  }
  const van = tijdPlus(uur(checkIn) || '16:00', -30);
  const tot = tijdPlus(uur(checkOut) || '10:00', 30);
  let lockId;
  try { lockId = await zoekNukiSlot(); }
  catch (e) { return { status: 'error', message: e.message }; }
  const payload = {
    name: `${aankomst.slice(0, 4)}-${naam || 'Broekhof'}`.slice(0, 20),
    code: codeNum,
    type: 13,
    allowedFromDate: `${aankomst}T${van}:00${tzOffset(aankomst, van)}`,
    allowedUntilDate: `${vertrek}T${tot}:00${tzOffset(vertrek, tot)}`,
    allowedFromTime: 0,
    allowedUntilTime: 1439,
    allowedWeekDays: 127,
  };
  const res = await fetch(`https://api.nuki.io/smartlock/${lockId}/auth`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${env('NUKI_API_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status === 200 || res.status === 204) return { status: 'ok', message: 'Nuki code aangemaakt' };
  if (res.status === 409) return bestaandeNukiCode(lockId, payload);
  return { status: 'error', message: `Nuki API fout ${res.status}: ${(await res.text()).slice(0, 200)}` };
}

// De code staat al in Nuki, bijvoorbeeld omdat hij met "Leg vast" is vastgelegd en de
// boeking daarna is verstuurd. Van dezelfde boeking: zo nodig de tijden bijwerken.
// Van een ander: melden, zodat er een nieuwe code wordt gekozen.
async function bestaandeNukiCode(lockId, payload) {
  const koppen = { Authorization: `Bearer ${env('NUKI_API_TOKEN')}`, 'Content-Type': 'application/json' };
  const res = await fetch(`https://api.nuki.io/smartlock/${lockId}/auth`, { headers: koppen });
  if (!res.ok) return { status: 'error', message: `De code staat al in Nuki, maar controleren lukte niet (Nuki API fout ${res.status}). Kijk in de Nuki-app of naam en datums kloppen.` };
  const auth = (await res.json()).find(a => Number(a.code) === payload.code);
  if (!auth) return { status: 'error', message: 'De code staat al in Nuki, maar is nog niet te controleren. Kijk in de Nuki-app of naam en datums kloppen.' };

  const zelfde = (a, b) => Date.parse(a) === Date.parse(b);
  const tijdenKloppen = zelfde(auth.allowedFromDate, payload.allowedFromDate) && zelfde(auth.allowedUntilDate, payload.allowedUntilDate);
  if (tijdenKloppen && auth.enabled !== false) return { status: 'ok', message: 'Nuki code stond al goed in het slot' };
  if (auth.name !== payload.name) {
    return { status: 'error', message: `Deze code is al in gebruik voor "${String(auth.name || 'onbekend').replace(/[<>&]/g, '')}". Genereer een nieuwe code en leg die vast.` };
  }
  const { type, ...wijziging } = payload;   // het type van een bestaande code ligt vast
  const upd = await fetch(`https://api.nuki.io/smartlock/${lockId}/auth/${auth.id}`, {
    method: 'POST', headers: koppen, body: JSON.stringify({ ...wijziging, enabled: true }),
  });
  if (upd.ok) return { status: 'ok', message: 'Nuki code bijgewerkt' };
  return { status: 'error', message: `De code staat al in Nuki met andere datums, en bijwerken lukte niet (Nuki API fout ${upd.status}). Pas de datums aan in de Nuki-app.` };
}

// Haalt de toegangscode van een boeking uit het slot (bij annuleren)
async function verwijderNukiCode(code) {
  const codeNum = parseInt(String(code || '').replace(/\D/g, ''), 10);
  if (!codeNum) return null;
  const lockId = await zoekNukiSlot();
  const koppen = { Authorization: `Bearer ${env('NUKI_API_TOKEN')}`, 'Content-Type': 'application/json' };
  const res = await fetch(`https://api.nuki.io/smartlock/${lockId}/auth`, { headers: koppen });
  if (!res.ok) return { status: 'error', message: `Nuki API fout ${res.status}` };
  const lijst = (await res.json()).filter(a => Number(a.code) === codeNum);
  if (!lijst.length) return { status: 'ok', message: 'Geen code in het slot gevonden' };
  for (const a of lijst) {
    const del = await fetch(`https://api.nuki.io/smartlock/${lockId}/auth/${a.id}`, { method: 'DELETE', headers: koppen });
    if (!del.ok && del.status !== 204) return { status: 'error', message: `Nuki API fout ${del.status} bij verwijderen` };
  }
  return { status: 'ok', message: 'Code uit het slot verwijderd' };
}

// ── Annuleren ────────────────────────────────────────────────────────
const euroC = n => `€ ${Number(n).toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+(?!\d))/g, '.')}`;

function annuleringMailHtml(b, inst, { kosten, verrekening, datum }) {
  const aanhef = b.aanhef === 'mevrouw' ? 'mevrouw' : 'heer';
  const geld = verrekening < 0
    ? `<p>Wij betalen u <b>${euroC(-verrekening)}</b> terug. Dit is wat u al betaalde, verminderd met de annuleringskosten.</p>`
    : verrekening > 0
    ? `<p>Wij ontvangen graag binnen twee weken nog <b>${euroC(verrekening)}</b> op rekening ${esc(inst.iban || '')} t.n.v. ${esc(inst.iban_tnv || '')}, onder vermelding van ${esc(b.achternaam)} ${nl(b.aankomst)}.</p>`
    : '';
  return `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;max-width:600px">
    <p>Geachte ${aanhef} ${esc(b.achternaam)}${b.voornaam ? `, beste ${esc(b.voornaam)}` : ''},</p>
    <p>Hierbij bevestigen wij de annulering van uw boeking van vakantiewoning de Broekhof van
      <b>${nlLang(b.aankomst)}</b> tot en met <b>${nlLang(b.vertrek)}</b>, geannuleerd op ${nl(datum)}.</p>
    ${kosten > 0 ? `<p>De annuleringskosten bedragen <b>${euroC(kosten)}</b>.</p>` : ''}
    ${geld}
    <p>Wij vinden het jammer dat u niet komt en hopen u in de toekomst alsnog te mogen ontvangen.</p>
    <p>Met vriendelijke groet,<br><br>${esc(inst.ondertekening || '')}<br>vakantieboerderij de Broekhof<br>
      ${esc(inst.email_info || '')}${inst.telefoon ? `<br>${esc(inst.telefoon)}` : ''}</p>
  </div>`;
}

// ── OneDrive (persoonlijk Microsoft-account, Microsoft Graph) ─────────
// Bij het versturen van een bevestiging gaat de PDF ook naar OneDrive, in
// <ONEDRIVE_MAP>/<jaar van aankomst>. Eenmalig koppelen via de beheerapp;
// de refresh-token staat in de tabel koppelingen (alleen voor de server).
const MS_LOGIN = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const ONEDRIVE_SCOPE = 'offline_access Files.ReadWrite';
const onedriveTerug = () => `${(env('URL') || '').replace(/\/$/, '')}/api/onedrive-koppelen`;
const onedriveActief = () => !!(env('ONEDRIVE_CLIENT_ID') && env('ONEDRIVE_CLIENT_SECRET'));
const stateHandtekening = ts => createHmac('sha256', env('SUPABASE_SERVICE_ROLE_KEY')).update(`onedrive.${ts}`).digest('hex');

function onedriveInlogUrl() {
  if (!onedriveActief()) throw new Fout('OneDrive is nog niet ingesteld (ONEDRIVE_CLIENT_ID en ONEDRIVE_CLIENT_SECRET ontbreken in Netlify)');
  const ts = Date.now();
  const q = new URLSearchParams({
    client_id: env('ONEDRIVE_CLIENT_ID'), response_type: 'code', redirect_uri: onedriveTerug(),
    scope: ONEDRIVE_SCOPE, response_mode: 'query', state: `${ts}.${stateHandtekening(ts)}`, prompt: 'select_account',
  });
  return `${MS_LOGIN}/authorize?${q}`;
}

async function onedriveToken(velden) {
  const res = await fetch(`${MS_LOGIN}/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env('ONEDRIVE_CLIENT_ID'), client_secret: env('ONEDRIVE_CLIENT_SECRET'),
      redirect_uri: onedriveTerug(), scope: ONEDRIVE_SCOPE, ...velden,
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json.access_token) throw new Fout(`Microsoft: ${json.error_description || json.error || res.status}`);
  if (json.refresh_token) {
    await db('koppelingen?on_conflict=naam', {
      method: 'POST', prefer: 'resolution=merge-duplicates',
      body: { naam: 'onedrive', gegevens: { refresh_token: json.refresh_token }, bijgewerkt: new Date().toISOString() },
    });
  }
  return json.access_token;
}

async function onedriveKoppelenTerug(req) {
  const u = new URL(req.url);
  const pagina = (titel, tekst) => new Response(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(titel)}</title>
    <div style="font-family:Arial,sans-serif;max-width:480px;margin:60px auto;padding:0 16px;line-height:1.6">
    <h2 style="color:#8c6d3f">${esc(titel)}</h2><p>${tekst}</p><p><a href="/">Terug naar de beheerapp</a></p></div>`,
    { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  const [ts, sig] = String(u.searchParams.get('state') || '').split('.');
  const geldig = ts && sig && Date.now() - Number(ts) < 30 * 60 * 1000 && sig.length === 64
    && timingSafeEqual(Buffer.from(sig), Buffer.from(stateHandtekening(ts)));
  if (!geldig) return pagina('Koppelen mislukt', 'De link is verlopen of ongeldig. Start het koppelen opnieuw vanuit de beheerapp.');
  if (u.searchParams.get('error')) return pagina('Koppelen mislukt', esc(u.searchParams.get('error_description') || u.searchParams.get('error')));
  try {
    await onedriveToken({ grant_type: 'authorization_code', code: u.searchParams.get('code') || '' });
  } catch (e) {
    return pagina('Koppelen mislukt', esc(e.message));
  }
  return pagina('OneDrive gekoppeld ✓', `Voortaan wordt elke verstuurde bevestiging ook opgeslagen in OneDrive, map <b>${esc(env('ONEDRIVE_MAP') || 'De Broekhof')}</b>, in de map met het jaartal van aankomst.`);
}

// PDF opslaan in <map>/<jaar>; een bestaande jaarmap (bv. "2027" of "Boekingen 2027") wordt hergebruikt
async function onedriveOpslaan(naam, inhoud, jaar) {
  const rij = (await db('koppelingen?naam=eq.onedrive&select=gegevens'))[0];
  if (!rij?.gegevens?.refresh_token) throw new Fout('OneDrive is nog niet gekoppeld (onderaan de beheerapp: OneDrive koppelen)');
  const token = await onedriveToken({ grant_type: 'refresh_token', refresh_token: rij.gegevens.refresh_token });
  const graph = async (pad, opt = {}) => {
    const res = await fetch(`${GRAPH}${pad}`, { ...opt, headers: { Authorization: `Bearer ${token}`, ...(opt.headers || {}) } });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Fout(`OneDrive: ${json.error?.message || res.status}`); e.status = res.status; throw e; }
    return json;
  };
  const map = (env('ONEDRIVE_MAP') || 'De Broekhof').split('/').map(encodeURIComponent).join('/');
  const nieuweMap = (ouder, naam) => graph(`${ouder}/children`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: naam, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' }),
  });
  let kinderen = [];
  try {
    kinderen = (await graph(`/me/drive/root:/${map}:/children?$select=id,name,folder&$top=200`)).value || [];
  } catch (e) {
    if (e.status !== 404) throw e;
    await nieuweMap('/me/drive/root', decodeURIComponent(map)); // hoofdmap bestaat nog niet
  }
  const mappen = kinderen.filter(k => k.folder);
  let jaarmap = mappen.find(k => k.name.trim() === String(jaar)) || mappen.find(k => k.name.includes(String(jaar)));
  if (!jaarmap) jaarmap = await nieuweMap(`/me/drive/root:/${map}:`, String(jaar));
  await graph(`/me/drive/items/${jaarmap.id}:/${encodeURIComponent(naam)}:/content?@microsoft.graph.conflictBehavior=replace`, {
    method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: inhoud,
  });
  return `${decodeURIComponent(map)}/${jaarmap.name}`;
}

// ── Acties voor beheerders ───────────────────────────────────────────
// ── Website (www.debroekhof.nl): teksten, tarieven en foto's ─────────
// Wat niet in website_inhoud staat, komt uit de standaard die ook de
// website zelf gebruikt (website/inhoud-standaard.json).
const WEBSITE_ONDERDELEN = Object.keys(websiteStandaard);

async function websiteInhoud() {
  let rijen = [];
  try { rijen = await db('website_inhoud?select=sleutel,waarde,gewijzigd_op,gewijzigd_door'); }
  catch (e) { throw new Fout('De opslag voor de website is nog niet aangemaakt in Supabase.'); }
  const db_ = Object.fromEntries(rijen.map(r => [r.sleutel, r.waarde]));
  const inhoud = {};
  for (const k of WEBSITE_ONDERDELEN) inhoud[k] = Object.assign({}, websiteStandaard[k], db_[k] || {});
  const laatste = rijen.sort((a, b) => String(b.gewijzigd_op).localeCompare(String(a.gewijzigd_op)))[0];
  return { inhoud, laatst: laatste ? { op: laatste.gewijzigd_op, door: laatste.gewijzigd_door } : null };
}

async function websitePubliceren() {
  const hook = env('WEBSITE_BUILD_HOOK');
  if (!hook) return false;
  const res = await fetch(hook, { method: 'POST' });
  if (!res.ok) throw new Fout(`Opgeslagen, maar publiceren lukte niet (Netlify ${res.status}).`);
  return true;
}

// ── Agenda-koppelingen met boekingssites (iCal) ─────────────────────
// Per site: de link waar de app hun agenda ophaalt (instelling <site>_ical_url, of de
// oude omgevingsvariabele) en de link die je bij die site invult om onze agenda op te halen.
const AGENDA_SITES = { micazu: 'MICAZU_ICAL_URL', natuurhuisje: 'NATUURHUISJE_ICAL_URL' };

function agendaOverzicht(inst) {
  const basis = (env('URL') || '').replace(/\/$/, '');
  const token = env('ICAL_EXPORT_TOKEN');
  return Object.fromEntries(Object.entries(AGENDA_SITES).map(([site, envNaam]) => {
    const eigen = String(inst[`${site}_ical_url`] || '').trim();
    return [site, {
      importLink: eigen,                                   // alleen wat in de app is ingevuld
      importIngesteld: Boolean(eigen || env(envNaam)),
      importViaNetlify: !eigen && Boolean(env(envNaam)),
      exportLink: token && basis ? `${basis}/api/ical?token=${encodeURIComponent(token)}&voor=${site}` : '',
    }];
  }));
}

const beheerActies = {
  async 'agendas-laden'(_d, inst) {
    return { status: 'ok', agendas: agendaOverzicht(inst) };
  },

  // Bewaart de agenda-link (iCal) van Micazu of Natuurhuisje; leeg = koppeling uit
  async 'agenda-opslaan'({ site, link }, inst) {
    if (!AGENDA_SITES[site]) throw new Fout('Onbekende site');
    const waarde = String(link || '').trim().replace(/^webcal:\/\//i, 'https://');
    if (waarde) {
      if (!/^https:\/\/\S+$/i.test(waarde)) throw new Fout('Plak de volledige link; die begint met https://');
      let res;
      try { res = await fetch(waarde, { signal: AbortSignal.timeout(15000) }); }
      catch (e) { throw new Fout('Deze link werkt niet: de agenda kon niet worden opgehaald.'); }
      const tekst = res.ok ? await res.text() : '';
      if (!tekst.includes('BEGIN:VCALENDAR')) throw new Fout('Deze link geeft geen agenda. Kopieer de link bij Export kalender (eindigt meestal op .ics).');
    }
    await db('instellingen?on_conflict=sleutel', {
      method: 'POST', prefer: 'resolution=merge-duplicates',
      body: [{ sleutel: `${site}_ical_url`, waarde, omschrijving: `Agenda-link (iCal) van ${site}; leeg = niet gekoppeld` }],
    });
    inst[`${site}_ical_url`] = waarde;
    return { status: 'ok', agendas: agendaOverzicht(inst),
             message: waarde ? 'Opgeslagen. Binnen een kwartier staan de boekingen van die site in de kalender en op de website.' : 'Koppeling verwijderd.' };
  },

  async 'website-laden'() {
    return { status: 'ok', ...(await websiteInhoud()), standaard: websiteStandaard };
  },

  // Slaat de onderdelen op en laat Netlify de website opnieuw bouwen
  async 'website-opslaan'({ inhoud }, _inst, gebruiker) {
    if (!inhoud || typeof inhoud !== 'object') throw new Fout('Geen inhoud ontvangen');
    const rijen = WEBSITE_ONDERDELEN.filter(k => inhoud[k] && typeof inhoud[k] === 'object')
      .map(k => ({ sleutel: k, waarde: inhoud[k], gewijzigd_op: new Date().toISOString(), gewijzigd_door: gebruiker.naam }));
    if (!rijen.length) throw new Fout('Niets om op te slaan');
    await db('website_inhoud?on_conflict=sleutel', { method: 'POST', body: rijen, prefer: 'resolution=merge-duplicates' });
    const gepubliceerd = await websitePubliceren();
    return {
      status: 'ok',
      gepubliceerd,
      message: gepubliceerd
        ? 'Opgeslagen. De website wordt bijgewerkt; over ongeveer een minuut staat het online.'
        : 'Opgeslagen. Automatisch publiceren is nog niet ingesteld, dus de website toont dit pas na de volgende update.',
    };
  },

  async nuki(d) {
    return maakNukiCode(d);
  },

  // Boeking annuleren: datums vrij, openstaande betalingen vervallen, wat al betaald is
  // wordt verrekend met de annuleringskosten, code uit het slot, eventueel mail aan de gast.
  async annuleer({ boekingId, datum, kosten, mailGast }, inst) {
    const b = await laadBoeking(boekingId);
    if (b.geannuleerd_op) throw new Fout('Deze boeking is al geannuleerd');
    if ((b.soort || 'boeking') !== 'boeking') throw new Fout('Alleen een boeking kan worden geannuleerd; een optie of blokkering kun je verwijderen');
    const dag = /^\d{4}-\d{2}-\d{2}$/.test(datum || '') ? datum : vandaag();
    const k = Math.max(0, Math.round((Number(kosten) || 0) * 100) / 100);
    const betalingen = await db(`betalingen?boeking_id=eq.${b.id}&select=soort,bedrag,betaald`);
    const betaald = betalingen.filter(p => p.betaald && (p.soort === 'aanbetaling' || p.soort === 'restant'))
      .reduce((t, p) => t + Number(p.bedrag), 0);
    const verrekening = Math.round((k - betaald) * 100) / 100;   // + nog te ontvangen, − terug te betalen

    await db(`boekingen?id=eq.${b.id}`, { method: 'PATCH', body: {
      geannuleerd_op: new Date().toISOString(), annuleringsdatum: dag,
      annuleringskosten: k, annulering_verrekening: verrekening,
    } });
    await db(`betalingen?boeking_id=eq.${b.id}&betaald=eq.false`, { method: 'DELETE' });
    if (verrekening !== 0) {
      await db('betalingen?on_conflict=boeking_id,soort', { method: 'POST', prefer: 'resolution=merge-duplicates', body: {
        boeking_id: b.id, soort: 'annulering', bedrag: Math.abs(verrekening), vervaldatum: plusDagen(dag, 14),
        betaald: false, notitie: verrekening < 0 ? 'Terugbetalen na annulering' : 'Annuleringskosten nog te ontvangen',
      } });
    }

    let nukiResultaat = null;
    if (b.toegangscode && env('NUKI_API_TOKEN')) {
      try { nukiResultaat = await verwijderNukiCode(b.toegangscode); }
      catch (e) { nukiResultaat = { status: 'error', message: e.message }; }
    }

    let mailResultaat = null;
    if (mailGast) {
      if (!geldigAdres(b.email)) mailResultaat = { status: 'error', message: 'Geen geldig e-mailadres van de gast' };
      else {
        try {
          await mail({
            naar: b.email, cc: [inst.email_info],
            onderwerp: `Annulering van uw boeking bij de Broekhof - ${nlLang(b.aankomst)}`,
            html: annuleringMailHtml(b, inst, { kosten: k, verrekening, datum: dag }),
            soort: 'annulering', boekingId: b.id,
          }, inst);
          mailResultaat = { status: 'ok', naar: b.email };
        } catch (e) { mailResultaat = { status: 'error', message: e.message }; }
      }
    }
    return { status: 'ok', betaald, verrekening, nuki: nukiResultaat, mail: mailResultaat };
  },

  async 'onedrive-koppelen'() {
    return { status: 'ok', url: onedriveInlogUrl() };
  },

  async 'pdf-link'({ opslagpad, bestandsnaam }) {
    return { status: 'ok', pdfUrl: await opslagLink(opslagpad, bestandsnaam || 'Huurovereenkomst.pdf') };
  },

  // Bevestiging met huurovereenkomst versturen. De PDF is door de browser
  // gemaakt en al opgeslagen in Storage (opslagpad).
  async 'verwerk-boeking'({ boekingId, opslagpad, bestandsnaam, emailAan, emailTekst, nuki }, inst) {
    const b = await laadBoeking(boekingId);
    if (!opslagpad) throw new Fout('Geen PDF ontvangen');
    const naam = `${bestandsnaam || 'Huurovereenkomst'}.pdf`;
    await db('documenten', { method: 'POST', body: { boeking_id: b.id, bestandsnaam: naam, opslagpad } });

    const pdf = await opslagLezen(opslagpad);
    const naarHuurder = geldigAdres(emailAan);
    await mail({
      naar: naarHuurder ? emailAan : inst.email_info,
      cc: naarHuurder ? [inst.email_info] : [],
      onderwerp: 'Reserveringsbevestiging en huurovereenkomst',
      tekst: emailTekst,
      // Links (zoals een betaallink) klikbaar maken
      html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6;white-space:pre-wrap">${esc(emailTekst).replace(/https:\/\/[^\s<]+/g, u => `<a href="${u}">${u}</a>`)}</div>`,
      bijlagen: [{ naam, inhoud: pdf }],
      soort: 'bevestiging', boekingId: b.id,
    }, inst);

    // Ook in OneDrive bewaren (als dat is ingesteld); een fout blokkeert het versturen niet
    let onedrive = null;
    if (onedriveActief()) {
      try {
        onedrive = { status: 'ok', map: await onedriveOpslaan(naam, pdf, String(b.aankomst).slice(0, 4)) };
      } catch (e) {
        console.error('[onedrive]', e);
        onedrive = { status: 'error', message: e.message };
      }
    }

    let nukiResultaat = null;
    if (nuki && b.toegangscode) {
      nukiResultaat = await maakNukiCode({
        naam: b.achternaam, code: b.toegangscode, aankomst: b.aankomst, vertrek: b.vertrek,
        checkIn: uur(b.checkin), checkOut: uur(b.checkout),
      });
    }
    return { status: 'ok', pdfUrl: await opslagLink(opslagpad, naam), naam, nuki: nukiResultaat, onedrive };
  },

  async mail(d, inst) {
    if (d.soort === 'overzicht') {
      const lijst = await actieveBoekingen();
      await mail({
        naar: inst.email_info,
        onderwerp: `Boekingen De Broekhof - overzicht ${nl(vandaag())}`,
        html: overzichtHtml(lijst, inst), soort: 'overzicht',
      }, inst);
      return { status: 'ok', naar: inst.email_info };
    }

    if (d.soort === 'sleutelbeheerder') {
      if (!geldigAdres(inst.email_sleutelbeheerder)) throw new Fout('E-mailadres sleutelbeheerder ontbreekt in de instellingen');
      const lijst = await actieveBoekingen();
      const intro = `
        <p>Beste ${esc(inst.naam_sleutelbeheerder || '')},</p>
        <p>De lijst met boekingen is bijgewerkt.</p>
        ${d.naam && d.aankomst ? `<p>De volgende boeking is nieuw of bijgewerkt: <strong>${esc(d.aankomst)} – ${esc(d.naam)}</strong></p>` : ''}
        <p>Met vriendelijke groet,<br><strong>${esc((inst.ondertekening || '').split(' ')[0])}</strong></p>
        <hr style="border:none;border-top:1px solid #ddd;margin:20px 0">`;
      const naar = await mail({
        naar: inst.email_sleutelbeheerder, cc: d.zonderInfo ? [] : [inst.email_info],
        onderwerp: 'Boekingen De Broekhof - overzicht voor sleutelbeheerder',
        html: overzichtHtml(lijst, inst, intro), soort: 'sleutelbeheerder',
      }, inst);
      return { status: 'ok', naar };
    }

    if (d.soort === 'aankomst') {
      if (!d.boekingId) throw new Fout('Geen boeking geselecteerd (open via potlood)');
      const b = await laadBoeking(d.boekingId);
      const onderwerp = `Uw boeking bij de Broekhof - ${nlLang(b.aankomst)}`;
      const html = aankomstMailHtml(b, inst);
      let naar, cc = [];
      if (d.ontvanger === 'info') naar = inst.email_info;
      else if (d.ontvanger === 'huurder') {
        if (!geldigAdres(b.email)) throw new Fout('Geen geldig e-mailadres voor huurder');
        naar = b.email; cc = [inst.email_info];
      } else if (d.ontvanger === 'sleutelbeheerder') {
        if (!geldigAdres(inst.email_sleutelbeheerder)) throw new Fout('E-mailadres sleutelbeheerder ontbreekt in de instellingen');
        naar = inst.email_sleutelbeheerder; cc = [inst.email_info];
      } else throw new Fout('Onbekende ontvanger');
      const verstuurd = await mail({ naar, cc, onderwerp, html, soort: 'aankomst-handmatig', boekingId: b.id }, inst);
      return { status: 'ok', naar: verstuurd };
    }

    throw new Fout('Onbekende soort mail');
  },
};

// ── Dagelijkse taak ──────────────────────────────────────────────────
async function aankomstMails(inst) {
  const dagen = Number(inst.aankomstmail_dagen_vooraf) || 4;
  const datum = plusDagen(vandaag(), dagen);
  const lijst = await db(`boekingen?verwijderd_op=is.null&geannuleerd_op=is.null&soort=eq.boeking&aankomst=eq.${datum}&select=*`);
  const log = [];
  for (const b of lijst) {
    const al = await db(`mail_log?boeking_id=eq.${b.id}&soort=eq.aankomst&sleutel=eq.${b.aankomst}&status=eq.verzonden&select=id`);
    if (al.length) { log.push(`al verstuurd: ${b.achternaam}`); continue; }
    const onderwerp = `Uw boeking bij de Broekhof - ${nlLang(b.aankomst)}`;
    const html = aankomstMailHtml(b, inst);
    const naarHuurder = b.mail_huurder && geldigAdres(b.email);
    try {
      await mail({
        naar: naarHuurder ? b.email : inst.email_info, cc: naarHuurder ? [inst.email_info] : [],
        onderwerp, html, soort: 'aankomst', boekingId: b.id, sleutel: b.aankomst,
      }, inst);
      log.push(`aankomstmail: ${b.achternaam}${naarHuurder ? ' (incl. huurder)' : ' (alleen intern)'}`);
    } catch (e) {
      log.push(`MISLUKT ${b.achternaam}: ${e.message}`);
      continue;
    }
    // Sleutelbeheerder: aparte mail, zodat huurder en sleutelbeheerder elkaars adres niet zien
    if (b.mail_huurder && geldigAdres(inst.email_sleutelbeheerder)) {
      try {
        await mail({ naar: inst.email_sleutelbeheerder, onderwerp, html, soort: 'aankomst-sleutelbeheerder', boekingId: b.id }, inst);
      } catch (e) { log.push(`sleutelbeheerder MISLUKT: ${e.message}`); }
    }
  }
  return log;
}

// Elke ochtend: zijn er sinds het laatste overzicht aan de sleutelbeheerder nieuwe
// boekingen bijgekomen, dan krijgt die het overzicht met de nieuwe boekingen gemarkeerd.
async function sleutelbeheerderNieuweBoekingen(inst) {
  if (!geldigAdres(inst.email_sleutelbeheerder)) return 'sleutelbeheerder: geen e-mailadres ingesteld';
  const laatste = (await db('mail_log?soort=in.(sleutelbeheerder,sleutelbeheerder-nieuw)&status=eq.verzonden'
    + '&order=verzonden_op.desc&limit=1&select=verzonden_op'))[0];
  const sinds = laatste?.verzonden_op || new Date(Date.now() - 864e5).toISOString();
  // Overgezette boekingen uit de oude Sheet tellen niet als nieuw
  // Een optie die een boeking is geworden telt vanaf het omzetten als nieuw
  const nieuw = await db(`boekingen?verwijderd_op=is.null&geannuleerd_op=is.null&soort=eq.boeking&legacy_rijnr=is.null&vertrek=gte.${vandaag()}`
    + `&or=(aangemaakt_op.gt.${encodeURIComponent(sinds)},omgezet_op.gt.${encodeURIComponent(sinds)})`
    + `&order=aankomst.asc&select=id,aankomst,vertrek,aanhef,voornaam,achternaam`);
  const geannuleerd = await db(`boekingen?verwijderd_op=is.null&soort=eq.boeking&vertrek=gte.${vandaag()}`
    + `&geannuleerd_op=gt.${encodeURIComponent(sinds)}&order=aankomst.asc&select=id,aankomst,vertrek,voornaam,achternaam`);
  if (!nieuw.length && !geannuleerd.length) return 'sleutelbeheerder: geen nieuwe boekingen of annuleringen';
  const lijst = await actieveBoekingen();
  const een = nieuw.length === 1;
  const regel = b => `<li><strong>${nlLang(b.aankomst)} t/m ${nlLang(b.vertrek)} – ${esc([b.voornaam, b.achternaam].filter(Boolean).join(' '))}</strong></li>`;
  const intro = `
    <p>Beste ${esc(inst.naam_sleutelbeheerder || '')},</p>
    ${nieuw.length ? `<p>${een ? 'Er is een nieuwe boeking bijgekomen' : `Er zijn ${nieuw.length} nieuwe boekingen bijgekomen`}:</p>
    <ul>${nieuw.map(regel).join('')}</ul>` : ''}
    ${geannuleerd.length ? `<p>${geannuleerd.length === 1 ? 'Deze boeking is geannuleerd' : 'Deze boekingen zijn geannuleerd'}; de datums zijn weer vrij:</p>
    <ul>${geannuleerd.map(regel).join('')}</ul>` : ''}
    <p>Hieronder het volledige overzicht${nieuw.length ? `; ${een ? 'de nieuwe boeking is' : 'de nieuwe boekingen zijn'} gemarkeerd met NIEUW` : ''}.</p>
    <p>Met vriendelijke groet,<br><strong>${esc((inst.ondertekening || '').split(' ')[0])}</strong></p>
    <hr style="border:none;border-top:1px solid #ddd;margin:20px 0">`;
  await mail({
    naar: inst.email_sleutelbeheerder, cc: [inst.email_info],
    onderwerp: `Boekingen De Broekhof - ${[nieuw.length ? (een ? 'nieuwe boeking' : `${nieuw.length} nieuwe boekingen`) : '',
      geannuleerd.length ? (geannuleerd.length === 1 ? 'annulering' : `${geannuleerd.length} annuleringen`) : ''].filter(Boolean).join(' en ')}`,
    html: overzichtHtml(lijst, inst, intro, new Set(nieuw.map(b => b.id))),
    soort: 'sleutelbeheerder-nieuw',
  }, inst);
  return `sleutelbeheerder: overzicht met ${nieuw.length} nieuwe boeking(en) en ${geannuleerd.length} annulering(en)`;
}

async function betaalwaarschuwing(inst) {
  const week = new Date(Date.now() - 6 * 864e5).toISOString();
  const al = await db(`mail_log?soort=eq.betaalwaarschuwing&status=eq.verzonden&verzonden_op=gte.${week}&select=id`);
  if (al.length) return 'betaalwaarschuwing deze week al verstuurd';

  const grens = plusDagen(vandaag(), -90);
  const regels = await db(
    `betalingen?verborgen=eq.false&vervaldatum=gte.${grens}&order=vervaldatum.asc` +
    '&select=*,boekingen!inner(voornaam,achternaam,aankomst,verwijderd_op)&boekingen.verwijderd_op=is.null');
  const nu = vandaag();
  const open = regels.filter(r => r.vervaldatum < nu && !r.betaald);
  if (!open.length) return 'geen openstaande betalingen';

  const TYPE = { aanbetaling: ['Aanbetaling', '#2e7d32'], restant: ['Restant', '#1565c0'], borg_terug: ['Borg terug', '#c62828'] };
  const rijen = regels.map(r => {
    const vv = r.vervaldatum < nu && !r.betaald;
    const [label, kleur] = TYPE[r.soort];
    const terug = r.soort === 'borg_terug';
    const naam = r.boekingen.achternaam + (r.boekingen.voornaam ? ', ' + r.boekingen.voornaam : '');
    return `<tr style="background:${r.betaald ? '#f5f5f5' : vv ? '#fdecea' : '#fff'};border-bottom:1px solid #eee">
      <td style="padding:8px 12px;${vv ? 'color:#c62828;font-weight:bold' : ''}">${nlKort(r.vervaldatum)}${vv ? ' ⚠' : ''}</td>
      <td style="padding:8px 12px"><strong>${esc(naam)}</strong><br><small>${nl(r.boekingen.aankomst)}</small>${r.notitie ? `<br><em style="color:#8c6d3f;font-size:12px">${esc(r.notitie)}</em>` : ''}</td>
      <td style="padding:8px 12px"><span style="background:${kleur}22;color:${kleur};padding:2px 8px;border-radius:12px;font-size:12px;font-weight:600">${label}</span></td>
      <td style="padding:8px 12px;text-align:right;font-weight:600;color:${terug ? '#c62828' : '#2e7d32'}">${terug ? '- ' : '+ '}${euro(r.bedrag)}</td>
      <td style="padding:8px 12px;text-align:center">${r.betaald ? '✅' : vv ? '⚠️' : '◻'}</td>
    </tr>`;
  }).join('');
  const n = open.length;
  const html = `<html><body style="font-family:Arial,sans-serif;font-size:14px;max-width:700px">
    <h2 style="color:#8c6d3f;border-bottom:2px solid #8c6d3f;padding-bottom:8px">Financieel overzicht - De Broekhof</h2>
    <p style="color:#888">${nlKort(nu)}</p>
    <p style="background:#fdecea;border:1px solid #ef9a9a;padding:10px 14px;border-radius:4px;color:#c62828">
      ⚠ <strong>${n} openstaande betaling${n !== 1 ? 'en' : ''}</strong> verwacht maar nog niet ontvangen</p>
    <table style="width:100%;border-collapse:collapse;margin-top:16px">
      <thead><tr style="background:#8c6d3f;color:#fff">
        <th style="padding:8px 12px;text-align:left;font-size:12px">Datum</th>
        <th style="padding:8px 12px;text-align:left;font-size:12px">Huurder</th>
        <th style="padding:8px 12px;text-align:left;font-size:12px">Type</th>
        <th style="padding:8px 12px;text-align:right;font-size:12px">Bedrag</th>
        <th style="padding:8px 12px;text-align:center;font-size:12px">Status</th>
      </tr></thead>
      <tbody>${rijen}</tbody>
    </table>
    ${env('URL') ? `<p style="margin-top:20px;color:#888;font-size:12px">Beheer via <a href="${esc(env('URL'))}">beheerpagina</a>.</p>` : ''}
  </body></html>`;
  await mail({ naar: inst.email_info, onderwerp: 'Financieel overzicht - De Broekhof', html, soort: 'betaalwaarschuwing' }, inst);
  return `betaalwaarschuwing verstuurd (${n})`;
}

// Opties waarvan de geldigheid vandaag (of eerder) afloopt: één melding aan info@ per optie.
// De optie blijft staan; de beheerder zet hem om of verwijdert hem.
async function verlopenOpties(inst) {
  const lijst = await db(`boekingen?verwijderd_op=is.null&soort=eq.optie&optie_tot=lte.${vandaag()}&order=aankomst.asc&select=*`);
  const log = [];
  for (const b of lijst) {
    const al = await db(`mail_log?boeking_id=eq.${b.id}&soort=eq.optie-verlopen&sleutel=eq.${b.optie_tot}&status=eq.verzonden&select=id`);
    if (al.length) continue;
    const naam = [b.voornaam, b.achternaam].filter(Boolean).join(' ');
    const link = beheerLink(b.id);
    try {
      await mail({
        naar: inst.email_info,
        onderwerp: `Optie verloopt: ${naam}, ${nl(b.aankomst)} – ${nl(b.vertrek)}`,
        html: `<p>De optie van <b>${esc(naam)}</b> voor <b>${nlLang(b.aankomst)}</b> t/m <b>${nlLang(b.vertrek)}</b>
          was geldig tot en met <b>${nlLang(b.optie_tot)}</b>.</p>
          <p>De datums blijven bezet tot je de optie omzet naar een boeking of verwijdert.</p>
          ${link ? knop(link, '📅 Optie openen in de beheerapp', true) : ''}`,
        soort: 'optie-verlopen', boekingId: b.id, sleutel: b.optie_tot,
      }, inst);
      log.push(`optie verlopen: ${b.achternaam}`);
    } catch (e) { log.push(`optiemelding MISLUKT ${b.achternaam}: ${e.message}`); }
  }
  return log;
}

// Op de dag van vertrek: herinnering aan info@ dat de borg verrekend moet worden
// (binnen 1 week na vertrek). Niet bij Natuurhuisje: die int en verrekent de borg zelf.
async function borgHerinneringen(inst) {
  const nu = vandaag();
  const lijst = await db(`boekingen?verwijderd_op=is.null&geannuleerd_op=is.null&soort=eq.boeking&bron=neq.natuurhuisje`
    + `&borg=gt.0&vertrek=eq.${nu}&select=*`);
  const log = [];
  for (const b of lijst) {
    const al = await db(`mail_log?boeking_id=eq.${b.id}&soort=eq.borg-herinnering&sleutel=eq.${b.vertrek}&status=eq.verzonden&select=id`);
    if (al.length) continue;
    const naam = [b.voornaam, b.achternaam].filter(Boolean).join(' ');
    const link = beheerLink(b.id);
    try {
      await mail({
        naar: inst.email_info,
        onderwerp: `Borg verrekenen: ${naam}, vertrek ${nl(b.vertrek)}`,
        html: `<p><b>${esc(naam)}</b> is vandaag (<b>${nlLang(b.vertrek)}</b>) vertrokken.</p>
          <p>Vergeet niet de borg van <b>${euro(b.borg)}</b> binnen een week na vertrek te verrekenen,
          eventueel na aftrek van schade of extra schoonmaakkosten.
          Vink het terugstorten daarna af bij Betalingen.</p>
          ${link ? knop(link, '📅 Boeking openen in de beheerapp', true) : ''}`,
        soort: 'borg-herinnering', boekingId: b.id, sleutel: b.vertrek,
      }, inst);
      log.push(`borgherinnering: ${b.achternaam}`);
    } catch (e) { log.push(`borgherinnering MISLUKT ${b.achternaam}: ${e.message}`); }
  }
  return log;
}

async function dagelijks(inst) {
  const log = await aankomstMails(inst);
  try { log.push(...await verlopenOpties(inst)); } catch (e) { log.push(`opties MISLUKT: ${e.message}`); }
  try { log.push(...await borgHerinneringen(inst)); } catch (e) { log.push(`borg MISLUKT: ${e.message}`); }
  try { log.push(await sleutelbeheerderNieuweBoekingen(inst)); } catch (e) { log.push(`sleutelbeheerder MISLUKT: ${e.message}`); }
  if (dagVan(vandaag()) === 1) log.push(await betaalwaarschuwing(inst)); // maandag
  return { status: 'ok', log };
}

// ── Micazu-import (vanuit micazu.gs) ─────────────────────────────────
function genereerToegangscode() {
  const c = '23456789';
  let code;
  do {
    code = Array.from({ length: 6 }, () => c[Math.floor(Math.random() * c.length)]).join('');
  } while ([...code].every((x, i) => i === 0 || +x === +code[i - 1] + 1));
  return code;
}

// Schoonmaak, toeslag per huisdier en linnen staan bij Website → Tarieven
async function laadTarief() {
  const { inhoud: { tarieven: t } } = await websiteInhoud();
  const getal = (v, anders) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : anders; };
  return { basis: getal(t.schoonmaak, 90), dier: getal(t.huisdier, 17.5), bed: getal(t.bedlinnen, 10), keuken: getal(t.keukenlinnen, 7) };
}

// Micazu noemt de eindschoonmaak en de toeslag voor huisdieren als aparte posten.
// Ontbreekt er een, dan geldt het eigen tarief. Zelfde regel als nbSchoonmaakBedrag
// in public/index.html.
function schoonmaakBedrag(tarief, post, dierPost, dieren) {
  if (!post && dierPost >= tarief.basis) return dierPost;        // één bedrag, inclusief huisdier
  if (!dierPost && post > tarief.basis) return post;             // toeslag zit er al in
  return Math.round(((post || tarief.basis) + (dierPost || dieren * tarief.dier)) * 100) / 100;
}

async function micazuImport(b, inst) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(b.aankomst || '') || !/^\d{4}-\d{2}-\d{2}$/.test(b.vertrek || '') || !b.achternaam) {
    throw new Fout('Aankomst, vertrek en achternaam zijn verplicht');
  }
  const naam = String(b.achternaam).trim();
  const bestaand = await db(`boekingen?verwijderd_op=is.null&geannuleerd_op=is.null&soort=eq.boeking&aankomst=eq.${b.aankomst}&select=id,achternaam`);
  const dubbel = bestaand.find(x => x.achternaam.trim().toLowerCase() === naam.toLowerCase());
  if (dubbel) return { status: 'ok', resultaat: 'bestond al', id: dubbel.id };
  const tijden = inst.tijden || {};
  const totaal = Number(b.totaal) || 0;
  // Zelfde regel als in de beheerapp: aanbetaling is 25% van de huurprijs, de rest is restant
  const cent = n => Math.round(n * 100) / 100;
  const aanbetaling = cent((Number(b.huurprijs) || 0) * 0.25);
  const restant = cent(totaal - aanbetaling);
  const huisdieren = Number(b.huisdieren) || 0;
  const [rij] = await db('boekingen', {
    method: 'POST', prefer: 'return=representation',
    body: {
      aankomst: b.aankomst, vertrek: b.vertrek,
      voornaam: String(b.voornaam || '').trim(), achternaam: naam,
      personen: Number(b.personen) || 0, huisdieren,
      bedlinnen: Number(b.bedlinnen) || 0, keukenlinnen: Number(b.keukenlinnen) || 0,
      huurprijs: Number(b.huurprijs) || 0,
      schoonmaak: Number(b.schoonmaak) || schoonmaakBedrag(await laadTarief(), 0, 0, huisdieren),
      extras: Number(b.extras) || 0, totaal, restant, borg: 0,
      aanbetaling, toeristenbelasting: Number(b.toeristenbelasting) || 0,
      land: 'Nederland', toegangscode: genereerToegangscode(),
      checkin: tijden.checkin || '16:00', checkout: tijden.checkout || '10:00',
      bron: 'micazu-aanvullen', vraag_huurder: b.vraag || null, notitie: b.notitie || null,
      bruto_huurprijs: Number(b.brutoHuurprijs) || Number(b.huurprijs) || 0,
      lastminute_korting: Number(b.lastminuteKorting) || 0,
      overige_extras: b.overigeExtras || null,
      prijs_overige_extras: Number(b.prijsOverige) || 0,
    },
  });
  return { status: 'ok', resultaat: 'nieuw', id: rij.id };
}

// ── Micazu-mail via Resend (ontvangen mail) ──────────────────────────
// Resend stuurt bij elke ontvangen mail een webhook (alleen metadata); de inhoud
// halen we op met GET /emails/receiving/{id}. Ondertekend volgens Svix.
function controleerHandtekening(req, ruw) {
  const geheim = env('RESEND_WEBHOOK_SECRET');
  if (!geheim) return false;
  const id = req.headers.get('svix-id') || '';
  const ts = req.headers.get('svix-timestamp') || '';
  const handtekeningen = req.headers.get('svix-signature') || '';
  if (!id || !ts || !handtekeningen) return false;
  if (Math.abs(Date.now() / 1000 - Number(ts)) > 300) return false;
  const sleutel = Buffer.from(geheim.replace(/^whsec_/, ''), 'base64');
  const verwacht = createHmac('sha256', sleutel).update(`${id}.${ts}.${ruw}`).digest();
  return handtekeningen.split(' ').some(deel => {
    const [versie, sig] = deel.split(',');
    if (versie !== 'v1' || !sig) return false;
    const b = Buffer.from(sig, 'base64');
    return b.length === verwacht.length && timingSafeEqual(b, verwacht);
  });
}

function htmlNaarTekst(html) {
  return String(html || '')
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(td|th)>/gi, '\t')
    .replace(/<\/(p|div|tr|h\d|li|table)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&euro;/g, '€').replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)));
}

const MAANDEN = ['januari','februari','maart','april','mei','juni','juli','augustus','september','oktober','november','december'];
function nlDatumNaarIso(s) {
  const t = String(s || '').toLowerCase();
  const twee = n => String(n).padStart(2, '0');
  const m = t.match(/(\d{1,2})\.?\s+([a-z]{3,})\.?\s+(\d{4})/);   // 4 december 2026, 4 dec. 2026
  if (m) {
    const mi = MAANDEN.findIndex(x => x.startsWith(m[2].slice(0, 3)));
    if (mi >= 0) return `${m[3]}-${twee(mi + 1)}-${twee(m[1])}`;
  }
  const c = t.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/);          // 04-12-2026
  if (c) return `${c[3]}-${twee(c[2])}-${twee(c[1])}`;
  const iso = t.match(/(\d{4})-(\d{2})-(\d{2})/);
  return iso ? iso[0] : null;
}

function micazuBedrag(s) {
  const getal = String(s || '').match(/\d[\d.,]*/); // "met verblijf dieren € 100,00" → "100,00"
  let t = getal ? getal[0].replace(/[.,]$/, '') : '';
  if (!t) return 0;
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (/\.\d{3}$/.test(t)) t = t.replace(/\./g, '');
  return parseFloat(t) || 0;
}

// Zelfde regels als parseMicazuMail in apps-script/micazu.gs
function parseMicazuMail(tekst, tarief = { basis: 90, dier: 17.5, bed: 10, keuken: 7 }) {
  const regels = String(tekst).replace(/\r/g, '').split('\n')
    .map(r => r.replace(/[\u00a0\u2000-\u200b\u202f]/g, ' ')
      .replace(/^[\s*|>_#-]+/, '').replace(/[\s*|_]+$/, '')   // opmaak uit platte tekst ("**Aankomst** | …")
      .replace(/\*\*/g, '').replace(/\s*\|\s*/g, '\t').trim())
    .filter(Boolean);
  function zoek(label, vanaf) {
    const start = vanaf ? Math.max(0, regels.findIndex(r => r.toLowerCase().startsWith(vanaf.toLowerCase()))) : 0;
    for (let i = start; i < regels.length; i++) {
      if (regels[i].toLowerCase().startsWith(label.toLowerCase())) {
        const rest = regels[i].slice(label.length).replace(/^[\s:\t]+/, '').trim();
        return { waarde: rest || (regels[i + 1] || ''), index: i };
      }
    }
    return { waarde: '', index: -1 };
  }
  const val = (label, vanaf) => zoek(label, vanaf).waarde;
  const aantal = (label, vanaf) => {
    const z = zoek(label, vanaf);
    if (z.index < 0) return 0;
    const m = regels[z.index].match(/(\d+)\s*$/) || String(regels[z.index + 1] || '').match(/^(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  };
  const boeking = 'Gegevens van de boeking';
  const aankomst = nlDatumNaarIso(val('Aankomst', boeking));
  const vertrek = nlDatumNaarIso(val('Vertrek', boeking));
  if (!aankomst || !vertrek) throw new Fout('aankomst/vertrek niet gevonden');
  const gegevens = 'Gegevens huurder';
  const voornaam = val('Voornaam', gegevens);
  const achternaam = val('Tussenvoegsel & achternaam', gegevens) || val('Achternaam', gegevens);
  if (!achternaam) throw new Fout('achternaam niet gevonden');
  const personen = aantal('Aantal volwassenen', gegevens) + aantal('Aantal kinderen', gegevens) + aantal('Aantal baby', gegevens);
  const huisdieren = aantal('Huisdieren', gegevens);
  const getal = s => { const m = String(s).match(/(\d+)/); return m ? parseInt(m[1], 10) : 0; };
  const bedlinnen = getal(val('Bedlinnen', boeking));
  const keukenlinnen = getal(val('Keukenlinnen', boeking));

  // Prijsregels tussen "Vakantiehuis" en "Totaalprijs": huur, extra's (kinderbed,
  // linnen, …) en kortingen (negatief, bv. "Last minute € -50,40").
  const leesPosten = (vanaf, einde) => {
    const posten = [];
    let label = null;
    for (let i = vanaf; i < regels.length && !einde.test(regels[i]); i++) {
      const m = regels[i].match(/^(.*?)\s*€\s*(-?\s*[\d.,]+)\s*$/);
      const bedragTekst = m && m[2].replace(/\s/g, '');
      if (m && m[1] && !/^\d/.test(m[1])) posten.push({ label: m[1].replace(/[\t:]+$/, '').trim(), bedrag: micazuBedrag(bedragTekst) * (bedragTekst.startsWith('-') ? -1 : 1) });
      else if (m && !m[1] && label) { posten.push({ label, bedrag: micazuBedrag(bedragTekst) * (bedragTekst.startsWith('-') ? -1 : 1) }); label = null; }
      else if (!m && !/^\d/.test(regels[i]) && !/\(€/.test(regels[i])) label = regels[i];
    }
    return posten;
  };
  const iAankomst = zoek('Aankomst', boeking).index;
  const vIdxHuis = regels.findIndex((r, i) => i >= iAankomst && /^vakantiehuis/i.test(r));
  const posten = vIdxHuis >= 0 ? leesPosten(vIdxHuis, /^totaalprijs/i) : [];
  // Schoonmaak betaalt de gast ter plaatse; die posten kunnen ook onder de totaalprijs staan.
  // De toeslag voor huisdieren is een eigen regel: "Huisdier(en) € 17,50" of
  // "Eindschoonmaak met verblijf dieren € 17,50".
  const isDier = p => /dier|hond/i.test(p.label);
  const som = lijst => lijst.reduce((t, p) => t + p.bedrag, 0);
  const terPlaatse = leesPosten(iAankomst, /^(gegevens huurder|(vragen|bericht) van de huurder|tip!?|heb je nog vragen)/i)
    .filter(p => p.bedrag > 0);
  const dierInTotaal = posten.some(p => isDier(p) && p.bedrag > 0);   // dan al meegeteld als extra
  const schoonmaak = schoonmaakBedrag(tarief,
    som(terPlaatse.filter(p => /schoonmaak/i.test(p.label) && !isDier(p))),
    dierInTotaal ? 0 : som(terPlaatse.filter(isDier)),
    dierInTotaal ? 0 : huisdieren);
  const rond = n => Math.round(n * 100) / 100;
  const huisPost = posten.find(p => /^vakantiehuis/i.test(p.label));
  const huur = huisPost ? huisPost.bedrag : micazuBedrag(val('Vakantiehuis', boeking));
  const kortingen = rond(posten.filter(p => p.bedrag < 0).reduce((t, p) => t + p.bedrag, 0));
  // Toeristenbelasting is een eigen post in de boeking, geen extra
  const isToerist = p => /^toeristenbelasting/i.test(p.label);
  const toeristenbelasting = rond(posten.filter(p => isToerist(p) && p.bedrag > 0).reduce((t, p) => t + p.bedrag, 0));
  const extraPosten = posten.filter(p => p !== huisPost && p.bedrag > 0 && !isToerist(p));
  let extras = rond(extraPosten.reduce((t, p) => t + p.bedrag, 0));
  if (!posten.length) extras = rond(bedlinnen * tarief.bed + keukenlinnen * tarief.keuken);
  let totaal = micazuBedrag(val('Totaalprijs', boeking));
  let huurprijs = rond((huur || 0) + kortingen);                // huur na korting
  // Overige extra's: alles behalve bed- en keukenlinnen (bv. kinderbed)
  const overigePosten = extraPosten.filter(p => !/^(bed|keuken)linnen/i.test(p.label));
  let overigeExtras = overigePosten.map(p => p.label).join(', ');
  let prijsOverige = rond(overigePosten.reduce((t, p) => t + p.bedrag, 0));
  if (!totaal) totaal = rond(huurprijs + extras + toeristenbelasting);
  else if (Math.abs(huurprijs + extras + toeristenbelasting - totaal) > 0.01) {
    // Klopt de som niet met de Micazu-totaalprijs: die is leidend
    const zonderTb = rond(totaal - toeristenbelasting);
    if (zonderTb >= huurprijs) {                                   // ontbrekende extra's
      const verschil = rond(zonderTb - huurprijs - extras);
      extras = rond(zonderTb - huurprijs);
      if (verschil > 0) { prijsOverige = rond(prijsOverige + verschil); overigeExtras = [overigeExtras, 'overig (Micazu)'].filter(Boolean).join(', '); }
    } else huurprijs = rond(zonderTb - extras);                    // niet-vermelde korting
  }
  const brutoHuurprijs = huur || huurprijs;
  const lastminuteKorting = rond(Math.max(0, brutoHuurprijs - huurprijs));

  const volw = aantal('Aantal volwassenen', gegevens), kind = aantal('Aantal kinderen', gegevens), baby = aantal('Aantal baby', gegevens);
  // Alleen gegevens over de gasten; de bedragen staan in de boeking zelf en in de mail
  const notitie = `Gasten: ${volw} volwassene(n), ${kind} kind(eren), ${baby} baby('s)`;
  const vIdx = regels.findIndex(r => /^(vragen|bericht) van de huurder/i.test(r));
  let vraag = '';
  if (vIdx >= 0) {
    const eind = regels.findIndex((r, i) => i > vIdx && /^(tip!?|heb je nog vragen)/i.test(r));
    vraag = regels.slice(vIdx + 1, eind > 0 ? eind : vIdx + 6).join('\n');
  }
  return {
    aankomst, vertrek, voornaam, achternaam, personen, huisdieren, bedlinnen, keukenlinnen,
    huurprijs: huurprijs || rond(totaal - extras - toeristenbelasting), extras, toeristenbelasting, totaal, schoonmaak, vraag, notitie,
    brutoHuurprijs, lastminuteKorting, overigeExtras, prijsOverige,
    posten,
  };
}

const MICAZU_HERKEN = /boekingsaanvraag[\s\S]{0,40}geaccepteerd/i;

async function micazuInbound(req, ruw) {
  if (!controleerHandtekening(req, ruw)) return fout('Ongeldige handtekening', 401);
  let event;
  try { event = JSON.parse(ruw); } catch { return fout('Geen geldige JSON', 400); }
  if (event.type !== 'email.received') return antwoord({ status: 'ok', genegeerd: event.type });
  const emailId = event.data && event.data.email_id;
  if (!emailId) return fout('email_id ontbreekt', 400);

  // Resend kan een webhook opnieuw sturen: elke mail maar één keer verwerken
  const gedaan = await db(`mail_log?soort=eq.micazu-inbound&sleutel=eq.${encodeURIComponent(emailId)}&status=eq.verzonden&select=id`);
  if (gedaan.length) return antwoord({ status: 'ok', resultaat: 'al verwerkt' });

  const res = await fetch(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}`, {
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}` },
  });
  if (!res.ok) throw new Error(`Ontvangen mail ophalen mislukt (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const m = await res.json();
  // Probeer eerst de tekstversie en anders de HTML-versie van de mail
  const versies = [m.text, m.html && htmlNaarTekst(m.html)].filter(t => t && t.trim());
  const tekst = versies.join('\n');
  const inst = await laadInstellingen();
  const origineel = `<hr style="border:none;border-top:1px solid #ddd;margin:20px 0">
    <p style="color:#888;font-size:12px">Oorspronkelijke mail van ${esc(m.from)} · ${esc(m.subject)}</p>
    ${m.html || `<pre style="white-space:pre-wrap;font-family:inherit">${esc(m.text)}</pre>`}`;
  const melding = (onderwerp, kop) => mail({
    naar: inst.email_info, onderwerp,
    html: `<div style="font-family:Arial,sans-serif;font-size:14px;max-width:640px">${kop}${origineel}</div>`,
    soort: 'micazu-inbound', sleutel: emailId,
  }, inst);

  // Alleen een acceptatiebevestiging met boekings- én huurdergegevens wordt een boeking
  const isAcceptatie = MICAZU_HERKEN.test(`${m.subject || ''} ${tekst.slice(0, 600)}`)
    && /gegevens van de boeking/i.test(tekst) && /gegevens huurder/i.test(tekst);
  if (!isAcceptatie) {
    await melding(`Doorgestuurd: ${m.subject || '(geen onderwerp)'}`,
      '<p>Deze mail kwam binnen op het Micazu-adres van de beheerapp, maar is geen geaccepteerde boeking. Hij is hieronder doorgestuurd.</p>');
    return antwoord({ status: 'ok', resultaat: 'doorgestuurd' });
  }

  let b, resultaat, boekingId;
  try {
    let laatsteFout;
    const tarief = await laadTarief();
    for (const versie of versies) {
      try { b = parseMicazuMail(versie, tarief); break; } catch (e) { laatsteFout = e; }
    }
    if (!b) throw laatsteFout || new Fout('lege mail');
    ({ resultaat, id: boekingId } = await micazuImport(b, inst));
  } catch (e) {
    await melding('⚠ Micazu-boeking niet automatisch ingelezen',
      `<p>Deze Micazu-mail kon niet worden verwerkt: <b>${esc(e.message)}</b>.<br>Voer de boeking met de hand in via de beheerapp.</p>
      <details><summary style="color:#888;font-size:12px">Tekst zoals de app die las (voor foutzoeken)</summary>
      <pre style="white-space:pre-wrap;font-size:11px;color:#555">${esc(versies.map((v, i) => `--- versie ${i + 1} ---\n${JSON.stringify(v.slice(0, 2500)).slice(1, -1).replace(/\\n/g, '\n')}`).join('\n'))}</pre></details>`);
    return antwoord({ status: 'ok', resultaat: 'mislukt', message: e.message });
  }
  const nl = iso => iso.split('-').reverse().join('-');
  await melding(
    `${resultaat === 'nieuw' ? 'Nieuwe Micazu-boeking ingelezen' : 'Micazu-boeking bestond al'}: ${b.achternaam} ${nl(b.aankomst)}`,
    `<p>${resultaat === 'nieuw' ? 'Er is automatisch een boeking aangemaakt vanuit Micazu.' : 'Deze boeking stond al in de beheerapp; er is niets toegevoegd.'}</p>
    <table style="border-collapse:collapse">
      <tr><td style="padding:2px 12px 2px 0">Huurder</td><td><b>${esc(b.voornaam)} ${esc(b.achternaam)}</b></td></tr>
      <tr><td style="padding:2px 12px 2px 0">Periode</td><td>${nl(b.aankomst)} t/m ${nl(b.vertrek)}</td></tr>
      <tr><td style="padding:2px 12px 2px 0">Personen</td><td>${b.personen} (huisdieren: ${b.huisdieren})</td></tr>
      <tr><td style="padding:2px 12px 2px 0">Bed- / keukenlinnen</td><td>${b.bedlinnen} / ${b.keukenlinnen}</td></tr>
      ${(b.posten || []).map(p => `<tr><td style="padding:2px 12px 2px 0">${esc(p.label)}</td><td>€ ${p.bedrag.toFixed(2).replace('.', ',')}</td></tr>`).join('')}
      <tr><td style="padding:2px 12px 2px 0"><b>Totaal</b></td><td><b>€ ${b.totaal.toFixed(2).replace('.', ',')}</b> (huur € ${b.huurprijs.toFixed(2).replace('.', ',')} + extra's € ${b.extras.toFixed(2).replace('.', ',')}${b.toeristenbelasting ? ` + toeristenbelasting € ${b.toeristenbelasting.toFixed(2).replace('.', ',')}` : ''})</td></tr>
      <tr><td style="padding:2px 12px 2px 0">Schoonmaak</td><td>€ ${b.schoonmaak.toFixed(2).replace('.', ',')} (ter plaatse)</td></tr>
    </table>
    ${b.vraag ? `<p><b>Vraag van de huurder:</b><br>${esc(b.vraag).replace(/\n/g, '<br>')}</p>` : ''}
    ${resultaat === 'nieuw' ? aanvullenBlok(boekingId) : boekingLink(boekingId)}`);
  return antwoord({ status: 'ok', resultaat });
}

// Knoppen in de Micazu-mail: automatisch aanvullen met de PDF uit Micazu, of zelf invullen
function beheerLink(id, extra = '') {
  const basis = (env('URL') || '').replace(/\/$/, '');
  return basis && id ? `${basis}/?boeking=${encodeURIComponent(id)}${extra}` : '';
}
function knop(href, tekst, hoofd) {
  return `<a href="${esc(href)}" style="display:inline-block;margin:4px 8px 4px 0;padding:10px 16px;border-radius:4px;text-decoration:none;font-weight:bold;${hoofd ? 'background:#8c6d3f;color:#fff' : 'background:#fff;color:#8c6d3f;border:1px solid #8c6d3f'}">${tekst}</a>`;
}
function boekingLink(id) {
  const url = beheerLink(id);
  return url ? `<p><a href="${esc(url)}">Boeking openen in de beheerapp</a></p>` : '';
}
function aanvullenBlok(id) {
  const auto = beheerLink(id, '&upload=1'), hand = beheerLink(id);
  return `<div style="background:#fffbeb;border:1px solid #f0cc70;padding:12px 16px;margin:16px 0">
    <p style="margin:0 0 8px"><b>Nog aanvullen:</b> aanhef, adres, telefoon, e-mail en borg.</p>
    <p style="margin:0 0 8px">In Micazu kun je bij deze boeking het bestand <i>Boeking details</i> (PDF) downloaden; daarin staan de adresgegevens van de huurder. Kies hoe je wilt aanvullen:</p>
    ${auto ? `${knop(auto, '📄 Automatisch aanvullen met de PDF', true)}${knop(hand, '✏️ Zelf aanvullen', false)}
    <p style="margin:8px 0 0;font-size:12px;color:#666">Automatisch: de boeking opent in de beheerapp, je kiest de gedownloade PDF en adres, telefoon, e-mail en aanhef worden ingevuld. Zelf: de boeking opent en je vult alles met de hand in.</p>`
    : '<p style="margin:0">Open de boeking in de beheerapp en kies daar 📄 Micazu-PDF.</p>'}
  </div>`;
}

// ── Ingang ───────────────────────────────────────────────────────────
export default async (req) => {
  if (req.method === 'GET' && new URL(req.url).pathname.endsWith('/onedrive-koppelen')) return onedriveKoppelenTerug(req);
  if (req.method !== 'POST') return fout('Alleen POST', 405);
  const ruw = await req.text();
  if (new URL(req.url).pathname.endsWith('/micazu-inbound')) {
    try { return await micazuInbound(req, ruw); } catch (e) {
      console.error('[micazu-inbound]', e);
      return fout('Serverfout: ' + e.message, 500); // 500: Resend probeert het later opnieuw
    }
  }
  let data;
  try { data = JSON.parse(ruw); } catch { return fout('Geen geldige JSON', 400); }
  const actie = data.actie;

  try {
    const geheim = req.headers.get('x-broekhof-geheim') || '';
    if (actie === 'dagelijks') {
      if (!env('INTERN_GEHEIM') || geheim !== env('INTERN_GEHEIM')) return fout('Niet geautoriseerd', 401);
      return antwoord(await dagelijks(await laadInstellingen()));
    }
    if (actie === 'micazu-import') {
      if (!env('MICAZU_GEHEIM') || geheim !== env('MICAZU_GEHEIM')) return fout('Niet geautoriseerd', 401);
      return antwoord(await micazuImport(data.boeking || {}, await laadInstellingen()));
    }

    const handler = beheerActies[actie];
    if (!handler) return fout('Onbekende actie: ' + actie, 400);
    const gebruiker = await gebruikerUitToken(req);
    if (!gebruiker) return fout('Niet ingelogd', 401);
    return antwoord(await handler(data, await laadInstellingen(), gebruiker));
  } catch (e) {
    console.error(`[actie ${actie}]`, e);
    return fout(e instanceof Fout ? e.message : 'Serverfout: ' + e.message);
  }
};

export const config = { path: ['/api/actie', '/api/micazu-inbound', '/api/onedrive-koppelen'] };
