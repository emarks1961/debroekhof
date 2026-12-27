// ═══════════════════════════════════════════════════════════════════════
// nieuwsbrief.mjs — De Broekhof beheer: nieuwsbrieven aan oud-gasten
// (overgenomen van Berichten in het Stuurhuis, toegespitst op De Broekhof)
//
//   POST /api/nieuwsbrief  { actie, ... }   (Authorization: Bearer <Supabase-token>)
//     controleer   titel/samenvatting/inhoud laten nakijken (Anthropic; niets opslaan)
//     ontvangers   oud-gasten uit de boekingen plus de mailinglijst, zonder afmeldingen
//     (voorbeeld/test/versturen: agenda_maanden 0–12 → boekingsagenda onderaan, standaard 6)
//     voorbeeld    { onderwerp, inleiding }  → html van de nieuwsbrief met de
//                  klaargezette artikelen
//     test         { onderwerp, inleiding, naar }  → één testmail
//     versturen    { onderwerp, inleiding }  → archiveren, alle oud-gasten in de
//                  wachtrij zetten en meteen versturen wat vandaag nog mag
//     wachtrij     de rest versturen, elk uur door nieuwsbrief-wachtrij.mjs (INTERN_GEHEIM)
//   GET|POST /api/nieuwsbrief-afmelden?e=<adres>&t=<handtekening>
//   GET  /api/nieuwsbrief-artikel?id=<uuid>   volledig artikel (link "Lees meer >>" in de mail)
//     afmelden via de link onder de mail (POST = één-klik-afmelden vanuit de mailapp)
//
// Omgevingsvariabelen: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
//   RESEND_API_KEY, MAIL_FROM, URL (Netlify), INTERN_GEHEIM (ondertekenen afmeldlinks),
//   ANTHROPIC_API_KEY (tekst controleren; optioneel), NIEUWSBRIEF_AI_MODEL (optioneel)
// Alleen ingebouwde Node-modules en fetch.
// ═══════════════════════════════════════════════════════════════════════

import { createHmac, timingSafeEqual } from 'node:crypto';

const env = k => process.env[k] || '';
const FOTO_BUCKET = 'nieuwsbrief';
const PER_BATCH = 100;                      // Resend: max. 100 mails per batch-aanroep
const DAGLIMIET = 100;                      // Resend gratis: max. 100 mails per dag
const RESERVE = 25;                         // daarvan vrijhouden voor boekingsmails

class Fout extends Error {}
const antwoord = (obj, status = 200) => Response.json(obj, { status });
const fout = (message, status = 200) => antwoord({ status: 'error', message }, status);

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const geldigAdres = s => /^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(String(s || '').trim());
const basisUrl = () => (env('URL') || '').replace(/\/$/, '');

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

async function gebruikerUitToken(req) {
  const auth = req.headers.get('authorization') || '';
  if (!auth.startsWith('Bearer ')) return null;
  const res = await fetch(`${env('SUPABASE_URL')}/auth/v1/user`, { headers: { apikey: env('SUPABASE_ANON_KEY'), Authorization: auth } });
  if (!res.ok) return null;
  const user = await res.json();
  const rij = await db(`beheerders?user_id=eq.${user.id}&select=naam`);
  return rij.length ? { id: user.id, naam: rij[0].naam } : null;
}

async function instellingen() {
  const rijen = await db('instellingen?select=sleutel,waarde');
  return Object.fromEntries(rijen.map(r => [r.sleutel, r.waarde]));
}

// ── Afmelden ─────────────────────────────────────────────────────────
const sleutelAfmelden = () => env('INTERN_GEHEIM') || env('SUPABASE_SERVICE_ROLE_KEY');
const handtekening = adres => createHmac('sha256', sleutelAfmelden()).update('afmelden:' + adres.toLowerCase()).digest('hex').slice(0, 32);
function handtekeningKlopt(adres, t) {
  const a = Buffer.from(handtekening(adres)), b = Buffer.from(String(t || ''));
  return a.length === b.length && timingSafeEqual(a, b);
}
const afmeldLink = adres => `${basisUrl()}/api/nieuwsbrief-afmelden?e=${encodeURIComponent(adres)}&t=${handtekening(adres)}`;

function pagina(titel, tekst) {
  return new Response(`<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(titel)} – De Broekhof</title></head>
<body style="margin:0;background:#f5ece0;font-family:Arial,sans-serif;color:#2d2921">
<div style="max-width:520px;margin:60px auto;background:#fff;border-radius:8px;padding:28px 26px;text-align:center">
<img src="/img/logo-mail.png" width="64" height="64" alt="de Broekhof" style="border-radius:6px">
<h1 style="font-family:Georgia,serif;font-size:22px;margin:14px 0 10px">${esc(titel)}</h1>
<p style="line-height:1.6;margin:0">${tekst}</p>
<p style="margin:22px 0 0"><a href="https://www.debroekhof.nl" style="color:#8c6d3f">www.debroekhof.nl</a></p>
</div></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function afmelden(req) {
  const url = new URL(req.url);
  const adres = String(url.searchParams.get('e') || '').trim().toLowerCase();
  if (!geldigAdres(adres) || !handtekeningKlopt(adres, url.searchParams.get('t'))) {
    return pagina('Afmelden niet gelukt', 'Deze afmeldlink klopt niet. Stuur ons gerust een mail via <a href="mailto:info@debroekhof.nl">info@debroekhof.nl</a>, dan melden wij u af.');
  }
  await db('nieuwsbrief_afmeldingen?on_conflict=email', {
    method: 'POST', prefer: 'resolution=ignore-duplicates', body: { email: adres, bron: req.method === 'POST' ? 'mailapp' : 'afmeldlink' },
  });
  if (req.method === 'POST') return new Response('ok');
  return pagina('U bent afgemeld', `U ontvangt de nieuwsbrief van De Broekhof niet meer op <b>${esc(adres)}</b>.<br>Wij hopen u toch weer eens te mogen begroeten!`);
}

// ── Ontvangers: oud-gasten uit de boekingen + de mailinglijst ─────────
async function ontvangers() {
  const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const [boekingen, abonnees, afgemeld] = await Promise.all([
    db(`boekingen?soort=eq.boeking&verwijderd_op=is.null&geannuleerd_op=is.null&aankomst=lte.${vandaag}&select=email,voornaam,achternaam,aankomst&order=aankomst.desc`),
    db('nieuwsbrief_abonnees?select=email,voornaam,achternaam'),
    db('nieuwsbrief_afmeldingen?select=email,afgemeld_op&order=afgemeld_op.desc'),
  ]);
  const uit = new Set(afgemeld.map(a => a.email.toLowerCase()));
  const lijst = new Map();
  for (const b of boekingen) {
    const adres = String(b.email || '').trim().toLowerCase();
    if (!geldigAdres(adres) || lijst.has(adres)) continue;   // nieuwste boeking eerst: die naam telt
    lijst.set(adres, { email: adres, voornaam: b.voornaam || '', achternaam: b.achternaam || '', laatste: b.aankomst, bron: 'boeking', afgemeld: uit.has(adres) });
  }
  for (const a of abonnees) {
    const adres = String(a.email || '').trim().toLowerCase();
    if (!geldigAdres(adres) || lijst.has(adres)) continue;   // staat al in de boekingen: geen dubbele mail
    lijst.set(adres, { email: adres, voornaam: a.voornaam || '', achternaam: a.achternaam || '', laatste: null, bron: 'lijst', afgemeld: uit.has(adres) });
  }
  const alle = [...lijst.values()];
  return { ontvangers: alle.filter(o => !o.afgemeld), afgemeld: afgemeld };
}

// ── De nieuwsbrief als mail ──────────────────────────────────────────
async function klaargezetteArtikelen() {
  return db('nieuwsbrief_artikelen?opnemen=eq.true&nieuwsbrief_id=is.null&select=*&order=volgorde.asc,aangemaakt_op.asc');
}

const fotoUrl = pad => `${env('SUPABASE_URL')}/storage/v1/object/public/${FOTO_BUCKET}/${pad.split('/').map(encodeURIComponent).join('/')}`;

// Platte tekst → nette HTML: alinea's, opsommingen met "- ", links klikbaar
function tekstNaarHtml(tekst, stijl = 'margin:0 0 12px 0;line-height:1.6') {
  const link = s => s.replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)])/g, '<a href="$1" style="color:#8c6d3f">$1</a>')
    .replace(/(^|[\s(])(www\.[^\s<]+[^\s<.,;:!?)])/g, '$1<a href="https://$2" style="color:#8c6d3f">$2</a>')
    .replace(/([\w.+-]+@[\w-]+\.[\w.-]+\w)/g, '<a href="mailto:$1" style="color:#8c6d3f">$1</a>');
  return String(tekst || '').replace(/\r/g, '').trim().split(/\n\s*\n/).filter(a => a.trim()).map(alinea => {
    const regels = alinea.split('\n');
    if (regels.every(r => /^\s*[-•]\s+/.test(r))) {
      return `<ul style="margin:0 0 12px 0;padding-left:20px;line-height:1.6">${regels.map(r => `<li>${link(esc(r.replace(/^\s*[-•]\s+/, '')))}</li>`).join('')}</ul>`;
    }
    return `<p style="${stijl}">${regels.map(r => link(esc(r))).join('<br>')}</p>`;
  }).join('');
}

// ── Boekingsagenda: automatisch het laatste blok van de nieuwsbrief ────
// Zelfde bezetting als de website (boekingen + Micazu/Natuurhuisje) en dezelfde
// regels: aankomst op vrijdag of maandag, in periodes met vaste wisseldag alleen op die dag.
// Elke dag waarop je kunt aankomen is een link naar de website, met die datum al gekozen.
const WEBSITE = 'https://debroekhof.nl';
const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];
const pad2 = n => String(n).padStart(2, '0');

async function agendaGegevens(maanden) {
  const [bez, tar] = await Promise.all([
    fetch(`${basisUrl()}/api/beschikbaarheid`).then(r => r.json()).catch(() => null),
    db('website_inhoud?sleutel=eq.tarieven&select=waarde').then(r => (r[0] && r[0].waarde) || {}).catch(() => ({})),
  ]);
  if (!bez || bez.status !== 'ok') return null;     // geen bezetting → liever geen agenda dan een verkeerde
  const periodes = (tar.periodes || []).filter(p => p && p.naam).map(p => ({
    van: p.van || null, tot: p.tot || null,
    wissel: { vrijdag: 5, maandag: 1 }[String(p.wissel || '').toLowerCase()] ?? null,
  }));
  return { bezet: bez.bezet || [], optie: bez.optie || [], periodes, maanden };
}

function agendaHtml(g) {
  if (!g) return '';
  const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const laatstePrijsdag = g.periodes.map(p => p.tot).filter(Boolean).sort().pop() || null;
  const in_ = (lijst, d) => lijst.some(p => d >= p.van && d < p.tot);
  const weekdag = d => new Date(d + 'T12:00:00Z').getUTCDay();
  const isWisseldag = d => {
    if (![1, 5].includes(weekdag(d))) return false;
    const p = g.periodes.find(x => x.wissel != null && x.van && x.tot && d > x.van && d < x.tot);
    return !p || weekdag(d) === p.wissel;
  };
  const cel = 'width:14.28%;padding:2px;text-align:center;font-size:13px;line-height:30px';
  const [j0, m0] = vandaag.split('-').map(Number);
  let maandenHtml = '';
  for (let k = 0; k < g.maanden; k++) {
    const j = j0 + Math.floor((m0 - 1 + k) / 12), m = (m0 - 1 + k) % 12;
    const eersteWd = (new Date(Date.UTC(j, m, 1)).getUTCDay() + 6) % 7;
    const dagen = new Date(Date.UTC(j, m + 1, 0)).getUTCDate();
    const vakken = Array(eersteWd).fill(`<td style="${cel}"></td>`);
    for (let d = 1; d <= dagen; d++) {
      const datum = `${j}-${pad2(m + 1)}-${pad2(d)}`;
      let inhoud;
      if (datum < vandaag) inhoud = `<span style="color:#cfc6b8">${d}</span>`;
      else if (in_(g.bezet, datum)) inhoud = `<span style="color:#bfb3a2;text-decoration:line-through">${d}</span>`;
      else if (laatstePrijsdag && datum >= laatstePrijsdag) inhoud = `<span style="color:#cfc6b8">${d}</span>`;
      else if (isWisseldag(datum)) inhoud = `<a href="${WEBSITE}/?aankomst=${datum}#beschikbaarheid" target="_blank" style="display:block;background:#8c6d3f;color:#ffffff;font-weight:bold;text-decoration:none;border-radius:4px">${d}</a>`;
      else inhoud = `<div style="background:#f3ead9;color:#4a4235;border-radius:4px">${d}</div>`;
      vakken.push(`<td style="${cel}">${inhoud}</td>`);
    }
    while (vakken.length % 7) vakken.push(`<td style="${cel}"></td>`);
    const rijen = [];
    for (let i = 0; i < vakken.length; i += 7) rijen.push(`<tr>${vakken.slice(i, i + 7).join('')}</tr>`);
    maandenHtml += `
      <div style="display:inline-block;vertical-align:top;width:280px;margin:0 18px 0 0;white-space:normal">
      <p style="margin:14px 0 4px 0;font-family:Georgia,'Times New Roman',serif;font-size:16px;font-weight:bold;color:#2d2921">${MAANDEN[m]} ${j}</p>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:280px;border-collapse:collapse">
        <tr>${['ma', 'di', 'wo', 'do', 'vr', 'za', 'zo'].map(w => `<td style="${cel};line-height:20px;font-size:11px;color:#8a7f70">${w}</td>`).join('')}</tr>
        ${rijen.join('')}
      </table></div>`;
  }
  const legenda = (stijl, tekst) => `<span style="display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-1px;${stijl}"></span>&nbsp;${tekst}`;
  return `
    <tr><td style="padding:22px 0 0 0">
      <div style="height:1px;line-height:1px;font-size:0;background:#e5dccd;margin:0 0 20px 0">&nbsp;</div>
      <h2 style="font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#2d2921;margin:0 0 10px 0">Wanneer is De Broekhof nog vrij?</h2>
      <p style="margin:0 0 6px 0;line-height:1.6">Kies eerst uw dag van aankomst (donker gekleurd), daarna opent de website en kiest u uw vertrekdag.</p>
      <p style="margin:0;font-size:12px;color:#8a7f70;line-height:1.8">
        ${legenda('background:#8c6d3f', 'aankomst mogelijk')} &nbsp; ${legenda('background:#f3ead9', 'vrij')} &nbsp; <span style="color:#bfb3a2;text-decoration:line-through">12</span>&nbsp;bezet</p>
      ${g.maanden > 2 ? `<p style="margin:10px 0 0 0;font-size:12px;color:#8a7f70">Schuif of scroll opzij voor de volgende maanden &rarr;</p>` : ''}
      <div style="overflow-x:auto;-webkit-overflow-scrolling:touch;white-space:nowrap;width:100%;max-width:620px">${maandenHtml}</div>
      <p style="margin:12px 0 0 0;font-size:12px;color:#8a7f70">Stand op ${new Date().toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam', day: 'numeric', month: 'long', year: 'numeric' })}. Bekijk de actuele agenda op <a href="${WEBSITE}/#beschikbaarheid" target="_blank" style="color:#8c6d3f">debroekhof.nl</a>.</p>
    </td></tr>`;
}

// In de mail per artikel alleen de samenvatting (of de eerste alinea) met "Lees meer >>";
// de volledige tekst staat op een eigen webpagina (mailprogramma's kunnen niets inklappen).
const artikelUrl = a => `${basisUrl()}/api/nieuwsbrief-artikel?id=${encodeURIComponent(a.id)}`;
function artikelKort(a) {
  const inhoud = String(a.inhoud || '').replace(/\r/g, '').trim();
  const alineas = inhoud.split(/\n\s*\n/).filter(x => x.trim());
  let kort, meer;
  if (String(a.samenvatting || '').trim()) {
    kort = tekstNaarHtml(a.samenvatting, 'margin:0 0 10px 0;line-height:1.6;color:#4a4235');
    meer = alineas.length > 0;
  } else {
    kort = tekstNaarHtml(alineas[0] || '');
    meer = alineas.length > 1;
  }
  const link = meer && a.id
    ? `<p style="margin:0 0 6px 0"><a href="${esc(artikelUrl(a))}" target="_blank" style="color:#8c6d3f;font-weight:bold;text-decoration:none">Lees meer &gt;&gt;</a></p>`
    : '';
  const auteur = !meer && a.auteur ? `<p style="margin:0;font-size:13px;color:#8a7f70;font-style:italic">${esc(a.auteur)}</p>` : '';
  return kort + link + auteur;
}

// Openbare pagina met het volledige artikel (link "Lees meer >>" uit de mail).
// Alleen artikelen die verstuurd zijn of klaarstaan; het id is niet te raden.
async function artikelPagina(req) {
  const id = String(new URL(req.url).searchParams.get('id') || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return pagina('Artikel niet gevonden', 'Dit artikel bestaat niet (meer).');
  const [a] = await db(`nieuwsbrief_artikelen?id=eq.${id}&or=(opnemen.eq.true,nieuwsbrief_id.not.is.null)&select=titel,auteur,samenvatting,inhoud,foto_pad`);
  if (!a) return pagina('Artikel niet gevonden', 'Dit artikel bestaat niet (meer).');
  return new Response(`<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(a.titel)} – De Broekhof</title></head>
<body style="margin:0;background:#f5ece0;font-family:Arial,sans-serif;font-size:16px;color:#2d2921">
<div style="max-width:660px;margin:24px auto;background:#fff;border-radius:8px;padding:24px 22px">
  <a href="https://debroekhof.nl" style="display:inline-block;margin:0 0 14px 0"><img src="/img/logo-mail.png" width="56" height="56" alt="de Broekhof" style="border-radius:6px;display:block"></a>
  <h1 style="font-family:Georgia,'Times New Roman',serif;font-size:26px;margin:0 0 14px 0">${esc(a.titel)}</h1>
  ${a.foto_pad ? `<img src="${esc(fotoUrl(a.foto_pad))}" alt="" style="display:block;width:100%;height:auto;border-radius:6px;margin:0 0 16px 0">` : ''}
  ${a.samenvatting ? tekstNaarHtml(a.samenvatting, 'margin:0 0 14px 0;line-height:1.6;font-weight:bold;color:#4a4235') : ''}
  ${tekstNaarHtml(a.inhoud, 'margin:0 0 14px 0;line-height:1.7')}
  ${a.auteur ? `<p style="margin:0;font-size:14px;color:#8a7f70;font-style:italic">${esc(a.auteur)}</p>` : ''}
  <p style="margin:26px 0 0 0;padding-top:18px;border-top:1px solid #e5dccd">
    <a href="https://debroekhof.nl/#beschikbaarheid" style="display:inline-block;background:#8c6d3f;color:#fff;text-decoration:none;font-weight:bold;padding:10px 18px;border-radius:6px">Bekijk beschikbaarheid</a>
    &nbsp; <a href="https://debroekhof.nl" style="color:#8c6d3f">www.debroekhof.nl</a></p>
</div></body></html>`, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
}

function nieuwsbriefHtml({ onderwerp, inleiding, artikelen, agenda, aanhef, afmeldUrl }) {
  const blokken = artikelen.map((a, i) => `
    <tr><td style="padding:${i ? '22px' : '6px'} 0 0 0">
      ${i ? '<div style="height:1px;line-height:1px;font-size:0;background:#e5dccd;margin:0 0 20px 0">&nbsp;</div>' : ''}
      <h2 style="font-family:Georgia,'Times New Roman',serif;font-size:20px;color:#2d2921;margin:0 0 10px 0">${esc(a.titel)}</h2>
      ${a.foto_pad ? `<img src="${esc(fotoUrl(a.foto_pad))}" alt="" width="620" style="display:block;width:100%;max-width:620px;height:auto;border:0;border-radius:6px;margin:0 0 12px 0">` : ''}
      ${artikelKort(a)}
    </td></tr>`).join('');
  const logo = basisUrl() ? `<td style="width:56px;padding:0 14px 0 0;vertical-align:middle"><img src="${esc(basisUrl())}/img/logo-mail.png" width="56" height="56" alt="de Broekhof" style="display:block;border:0;border-radius:6px"></td>` : '';
  return `<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(onderwerp)}</title></head>
<body style="margin:0;padding:0;background:#f5ece0">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f5ece0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:660px;table-layout:fixed;background:#ffffff;border-radius:8px;font-family:Arial,sans-serif;font-size:15px;color:#2d2921">
  <tr><td style="padding:22px 20px 0 20px">
    <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:100%;border-collapse:collapse">
      <tr>${logo}<td style="vertical-align:middle;font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:bold;color:#2d2921">${esc(onderwerp)}</td></tr>
      <tr><td colspan="2" style="padding-top:12px"><div style="height:2px;line-height:2px;font-size:0;background:#8c6d3f">&nbsp;</div></td></tr>
    </table>
  </td></tr>
  <tr><td style="padding:18px 20px 4px 20px">
    <p style="margin:0 0 12px 0;line-height:1.6">${esc(aanhef)},</p>
    ${tekstNaarHtml(inleiding)}
  </td></tr>
  <tr><td style="padding:0 20px 22px 20px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="table-layout:fixed">${blokken}${agenda || ''}</table></td></tr>
  <tr><td style="padding:16px 20px 20px 20px;background:#faf6ee;border-radius:0 0 8px 8px;font-size:12px;line-height:1.6;color:#8a7f70;text-align:center">
    Vakantieboerderij De Broekhof · Landgoed Ekeby · <a href="https://www.debroekhof.nl" style="color:#8c6d3f">www.debroekhof.nl</a><br>
    U ontvangt deze nieuwsbrief omdat u bij ons te gast bent geweest.
    ${afmeldUrl ? `<a href="${esc(afmeldUrl)}" style="color:#8c6d3f">Afmelden</a>` : 'Afmelden'}
  </td></tr>
</table></td></tr></table></body></html>`;
}

const aanhefVoor = o => (o && o.voornaam ? `Beste ${o.voornaam}` : 'Beste gast');

async function samenstellen(data, vasteArtikelen = null) {
  const onderwerp = String(data.onderwerp || '').trim();
  const maanden = Math.min(12, Math.max(0, parseInt(data.agenda_maanden ?? 6, 10) || 0));
  const [artikelen, gegevens] = await Promise.all([
    vasteArtikelen || klaargezetteArtikelen(),
    maanden ? agendaGegevens(maanden) : null,
  ]);
  return { onderwerp, inleiding: String(data.inleiding || ''), artikelen, maanden, agenda: agendaHtml(gegevens) };
}

function controleerKlaar(brief) {
  if (!brief.onderwerp) throw new Fout('Vul een onderwerp in.');
  if (!brief.artikelen.length) throw new Fout('Er staan nog geen artikelen klaar voor deze nieuwsbrief.');
}

// ── Versturen (Resend) ───────────────────────────────────────────────
function afzender(inst) {
  return env('MAIL_FROM') || `${inst.afzender_naam || 'De Broekhof'} <${inst.email_info || 'info@debroekhof.nl'}>`;
}

function mailVoor(brief, ontvanger, inst) {
  const afmeldUrl = ontvanger.afmeldbaar === false ? null : afmeldLink(ontvanger.email);
  return {
    from: afzender(inst), to: [ontvanger.email], reply_to: inst.email_info || 'info@debroekhof.nl',
    subject: brief.onderwerp,
    html: nieuwsbriefHtml({ ...brief, aanhef: aanhefVoor(ontvanger), afmeldUrl }),
    headers: afmeldUrl ? { 'List-Unsubscribe': `<${afmeldUrl}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } : undefined,
  };
}

async function verstuurBatch(mails) {
  const res = await fetch('https://api.resend.com/emails/batch', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(mails),
  });
  if (!res.ok) {
    const e = new Fout(`Versturen mislukt: ${(await res.text()).slice(0, 300)}`);
    e.http = res.status;
    throw e;
  }
}

// ── Wachtrij: een nieuwsbrief over meerdere dagen verspreiden ─────────
// Resend telt alle mails van het account samen, dus ook boekingsmails en ontvangen
// mail. Lukt het opvragen van het verbruik niet, dan tellen we zelf wat er de
// afgelopen 24 uur is verstuurd. Met een betaald abonnement is er geen daglimiet.
async function resendVerbruik() {
  try {
    const res = await fetch('https://api.resend.com/usage', {
      headers: { Authorization: `Bearer ${env('RESEND_API_KEY')}` }, signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const dag = (await res.json())?.emails?.daily;
    return dag && Number.isFinite(dag.used) && (dag.limit === null || Number.isFinite(dag.limit)) ? dag : null;
  } catch { return null; }
}

async function eigenVerbruik() {
  const sinds = encodeURIComponent(new Date(Date.now() - 24 * 3600e3).toISOString());
  const [brieven, overig] = await Promise.all([
    db(`nieuwsbrief_verzendingen?gestart_op=gte.${sinds}&status=in.(bezig,verzonden,mislukt)&select=email`),
    db(`mail_log?verzonden_op=gte.${sinds}&status=eq.verzonden&soort=neq.nieuwsbrief&select=naar,cc`),
  ]);
  const adressen = m => [m.naar, m.cc].filter(Boolean).join(',').split(',').length;
  return brieven.length + overig.reduce((n, m) => n + adressen(m), 0);
}

// perDag: hoeveel nieuwsbrieven er op een dag uit mogen; nu: hoeveel daarvan nog over is
async function dagruimte() {
  const verbruik = await resendVerbruik();
  if (verbruik && verbruik.limit === null) return { perDag: Infinity, nu: Infinity };
  const perDag = Math.max(0, (verbruik ? verbruik.limit : DAGLIMIET) - RESERVE);
  const gebruikt = verbruik ? verbruik.used : await eigenVerbruik();
  return { perDag, nu: Math.max(0, perDag - gebruikt) };
}

const inLijst = adressen => `in.(${adressen.map(a => encodeURIComponent(`"${a.replace(/["\\]/g, '\\$&')}"`)).join(',')})`;
const zetStatus = (id, adressen, body, extra = '') => db(`nieuwsbrief_verzendingen?nieuwsbrief_id=eq.${id}&email=${inLijst(adressen)}${extra}`, {
  method: 'PATCH', prefer: 'return=representation', body,
});

async function werkTellingBij(id) {
  const rijen = await db(`nieuwsbrief_verzendingen?nieuwsbrief_id=eq.${id}&select=status`);
  const tel = (...s) => rijen.filter(r => s.includes(r.status)).length;
  const telling = { verzonden: tel('verzonden'), mislukt: tel('mislukt'), wachtend: tel('wachtend', 'bezig') };
  await db(`nieuwsbrieven?id=eq.${id}`, {
    method: 'PATCH', body: { aantal_ontvangers: telling.verzonden, aantal_mislukt: telling.mislukt, aantal_wachtend: telling.wachtend },
  });
  return telling;
}

// Verstuurt van één nieuwsbrief zoveel als er vandaag nog mag
async function verstuurDeel(nb, brief, inst, ruimte) {
  const fouten = [];
  let verzonden = 0, geweigerd = false;
  while (ruimte > 0) {
    const wachtend = await db(`nieuwsbrief_verzendingen?nieuwsbrief_id=eq.${nb.id}&status=eq.wachtend&select=email&order=volgnummer.asc&limit=${Math.min(ruimte, PER_BATCH)}`);
    if (!wachtend.length) break;

    // Wie zich intussen heeft afgemeld, krijgt hem niet meer
    const afgemeld = new Set((await db('nieuwsbrief_afmeldingen?select=email')).map(a => a.email.toLowerCase()));
    const overslaan = wachtend.filter(o => afgemeld.has(o.email)).map(o => o.email);
    if (overslaan.length) await zetStatus(nb.id, overslaan, { status: 'overgeslagen' }, '&status=eq.wachtend');
    const kandidaten = wachtend.filter(o => !afgemeld.has(o.email)).map(o => o.email);
    if (!kandidaten.length) continue;

    // Eerst op "bezig" zetten: een tweede taak die tegelijk loopt, slaat deze adressen over
    const deel = await zetStatus(nb.id, kandidaten, { status: 'bezig', gestart_op: new Date().toISOString() }, '&status=eq.wachtend');
    if (!deel.length) break;
    const adressen = deel.map(o => o.email);
    ruimte -= deel.length;
    let status = 'verzonden', melding = null;
    try {
      await verstuurBatch(deel.map(o => mailVoor(brief, o, inst)));
      verzonden += deel.length;
    } catch (e) {
      melding = e.message;
      fouten.push(e.message);
      // Geen antwoord: misschien toch verstuurd, dus niet opnieuw (liever geen dan dubbel).
      // Mail zelf afgekeurd: opnieuw proberen helpt niet. Al het andere (daglimiet, storing): later opnieuw.
      status = !e.http || e.http === 400 || e.http === 422 ? 'mislukt' : 'wachtend';
      geweigerd = !!e.http;
    }
    await zetStatus(nb.id, adressen, { status, foutmelding: melding, ...(status === 'wachtend' ? { gestart_op: null } : {}) });
    await db('mail_log', {
      method: 'POST',
      body: { soort: 'nieuwsbrief', naar: `${deel.length} oud-gasten`, onderwerp: nb.onderwerp,
              status: melding ? 'mislukt' : 'verzonden', foutmelding: melding },
    }).catch(() => {});
    if (melding) break;
  }
  return { ...(await werkTellingBij(nb.id)), nu: verzonden, fouten, geweigerd };
}

async function versturen(data, inst, gebruiker) {
  const [bezig] = await db('nieuwsbrieven?aantal_wachtend=gt.0&select=onderwerp,aantal_wachtend&limit=1');
  if (bezig) throw new Fout(`Nieuwsbrief "${bezig.onderwerp}" wordt nog verstuurd: ${bezig.aantal_wachtend} gasten krijgen hem nog. Wacht tot die klaar is.`);
  const brief = await samenstellen(data);
  controleerKlaar(brief);
  const { ontvangers: lijst } = await ontvangers();
  if (!lijst.length) throw new Fout('Er zijn geen oud-gasten met een e-mailadres.');
  const { perDag, nu } = await dagruimte();

  // Archiveren: de mail zoals een gast hem krijgt (met neutrale aanhef, zonder afmeldlink)
  const [nb] = await db('nieuwsbrieven', {
    method: 'POST', prefer: 'return=representation',
    body: {
      onderwerp: brief.onderwerp, inleiding: brief.inleiding, agenda_maanden: brief.maanden,
      html: nieuwsbriefHtml({ ...brief, aanhef: 'Beste gast', afmeldUrl: null }),
      verzonden_op: new Date().toISOString(), verzonden_door: gebruiker.naam,
      aantal_ontvangers: 0, aantal_mislukt: 0, aantal_wachtend: lijst.length,
      ontvangers: lijst.map(o => o.email),
    },
  });
  const artikelen = `nieuwsbrief_artikelen?id=in.(${brief.artikelen.map(a => a.id).join(',')})`;
  const terugdraaien = async () => {
    await db(artikelen, { method: 'PATCH', body: { nieuwsbrief_id: null, opnemen: true } });
    await db(`nieuwsbrieven?id=eq.${nb.id}`, { method: 'DELETE' });
  };
  try {
    await db(artikelen, { method: 'PATCH', body: { nieuwsbrief_id: nb.id, opnemen: false } });
    await db('nieuwsbrief_verzendingen', {
      method: 'POST',
      body: lijst.map((o, i) => ({ nieuwsbrief_id: nb.id, email: o.email, voornaam: o.voornaam, volgnummer: i })),
    });
  } catch (e) {
    await terugdraaien();
    throw e;
  }

  const r = await verstuurDeel(nb, brief, inst, nu);
  // Meteen geweigerd en nog niets verstuurd: alles terug, zodat het later opnieuw kan.
  // Behalve bij de daglimiet (429): dan gaat hij vanzelf later weg.
  if (!r.verzonden && r.geweigerd && !/quota_exceeded/.test(r.fouten[0])) {
    await terugdraaien();
    throw new Fout(r.fouten[0]);
  }
  return { status: 'ok', id: nb.id, verzonden: r.verzonden, mislukt: r.mislukt, wachtend: r.wachtend, fouten: r.fouten,
           per_dag: Number.isFinite(perDag) ? perDag : null };
}

// Elk uur overdag: de volgende groep van een nieuwsbrief die nog niet helemaal weg is
async function verwerkWachtrij(inst) {
  const nbs = await db('nieuwsbrieven?aantal_wachtend=gt.0&select=id,onderwerp,inleiding,agenda_maanden&order=verzonden_op.asc');
  if (!nbs.length) return { status: 'ok', log: ['niets te versturen'] };

  // Blijven hangen op "bezig": onduidelijk of de mail weg is, dus niet nog een keer sturen
  const grens = encodeURIComponent(new Date(Date.now() - 30 * 60e3).toISOString());
  await db(`nieuwsbrief_verzendingen?status=eq.bezig&gestart_op=lt.${grens}`, {
    method: 'PATCH', body: { status: 'mislukt', foutmelding: 'Versturen onderbroken; onduidelijk of de mail is aangekomen' },
  });

  const log = [];
  let { nu } = await dagruimte();
  for (const nb of nbs) {
    const artikelen = await db(`nieuwsbrief_artikelen?nieuwsbrief_id=eq.${nb.id}&select=*&order=volgorde.asc,aangemaakt_op.asc`);
    if (!artikelen.length) { log.push(`${nb.onderwerp}: geen artikelen, overgeslagen`); continue; }
    const brief = await samenstellen(nb, artikelen);
    const r = await verstuurDeel(nb, brief, inst, nu);
    nu -= r.nu;
    log.push(`${nb.onderwerp}: ${r.nu} verstuurd, ${r.wachtend} wachtend, ${r.mislukt} mislukt${r.fouten.length ? ' – ' + r.fouten.join(' | ') : ''}`);
  }
  return { status: 'ok', log };
}

// ── Tekst controleren (Anthropic) ────────────────────────────────────
const AI_SYSTEEM = `Je bent de eindredacteur van de nieuwsbrief van De Broekhof, een vakantieboerderij op Landgoed Ekeby. De nieuwsbrief gaat naar gasten die er eerder hebben verbleven. Je krijgt een artikel (titel, samenvatting en eventueel een langere inhoud) en levert het gecorrigeerd terug.

Wat je doet:
- Corrigeer spelling, grammatica, interpunctie en hoofdlettergebruik volgens de officiële Nederlandse spelling (Groene Boekje); let op d/t, samenstellingen, tussen-n, koppeltekens en trema's.
- Verbeter zinnen die stroef, onduidelijk of onjuist zijn, zodat het goed, helder Nederlands wordt. Houd de toon van de schrijver aan (u of je, zoals de schrijver het doet; hartelijk en gastvrij).
- Verander de inhoud niet: behoud alle feiten, namen, data, tijden, bedragen, telefoonnummers, e-mailadressen en links precies. Voeg geen informatie toe en laat niets weg. Verzin niets.
- Zorg voor een rustige, nette opmaak (platte tekst, regeleinden blijven behouden):
  - alinea's gescheiden door precies één lege regel;
  - geen harde regeleinden midden in een zin of alinea;
  - geen dubbele spaties, geen spaties aan het begin of eind van een regel;
  - opsommingen elk op een eigen regel, beginnend met "- ";
  - geen Markdown (geen **, #, _), geen emoji toevoegen; bestaande emoji mogen blijven.
- Titel: kort en krachtig, hoofdletter alleen aan het begin en bij eigennamen, geen punt aan het eind.
- Samenvatting: één tot drie zinnen die het artikel kort inleiden. Pas hem alleen aan als hij onjuist Nederlands is.
- Is een veld leeg, laat het dan leeg.

Antwoord uitsluitend in dit formaat, zonder iets ervoor of erna:
<titel>gecorrigeerde titel</titel>
<samenvatting>gecorrigeerde samenvatting</samenvatting>
<inhoud>gecorrigeerde inhoud</inhoud>
<wijzigingen>
- wat je hebt verbeterd, in gewone woorden (maximaal 8 regels)
</wijzigingen>
Is er niets te verbeteren, geef de tekst dan ongewijzigd terug en zet dat bij <wijzigingen>.`;

const veldUit = (tekst, naam) => {
  const m = String(tekst).match(new RegExp(`<${naam}>([\\s\\S]*?)</${naam}>`));
  return m ? m[1].replace(/^\n+|\n+$/g, '') : null;
};

async function controleer(data) {
  const sleutel = env('ANTHROPIC_API_KEY').trim().replace(/^["']|["']$/g, '');
  if (!sleutel) throw new Fout('De tekstcontrole is nog niet ingesteld: zet ANTHROPIC_API_KEY in Netlify (dezelfde sleutel als in het Stuurhuis).');
  const v = k => String(data[k] ?? '');
  const titel = v('titel'), samenvatting = v('samenvatting'), inhoud = v('inhoud');
  if (!(titel + samenvatting + inhoud).trim()) throw new Fout('Er is nog geen tekst om te controleren.');
  if ((titel + samenvatting + inhoud).length > 20000) throw new Fout('De tekst is te lang om in één keer te controleren (max. 20.000 tekens).');
  const invoer = `<titel>\n${titel}\n</titel>\n<samenvatting>\n${samenvatting}\n</samenvatting>\n<inhoud>\n${inhoud}\n</inhoud>`;
  const modellen = [...new Set([env('NIEUWSBRIEF_AI_MODEL') || 'claude-sonnet-5-5', 'claude-haiku-5-5'])];
  let laatste = '';
  for (const model of modellen) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': sleutel, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({ model, max_tokens: 8000, system: AI_SYSTEEM, messages: [{ role: 'user', content: invoer }] }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) { laatste = (json.error && json.error.message) || `HTTP ${res.status}`; if (res.status === 404 || res.status === 400) continue; break; }
    const tekst = (json.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
    const uit = { titel: veldUit(tekst, 'titel'), samenvatting: veldUit(tekst, 'samenvatting'), inhoud: veldUit(tekst, 'inhoud') };
    if (uit.titel === null) throw new Fout('De tekstcontrole gaf een onverwacht antwoord. Probeer het nog eens.');
    const wijzigingen = (veldUit(tekst, 'wijzigingen') || '').split('\n').map(r => r.replace(/^\s*-\s*/, '').trim()).filter(Boolean);
    return { status: 'ok', ...uit, wijzigingen };
  }
  throw new Fout('Tekst controleren mislukt: ' + laatste);
}

// ── Acties ───────────────────────────────────────────────────────────
const acties = {
  controleer,
  async ontvangers() {
    const [r, ruimte] = await Promise.all([ontvangers(), dagruimte()]);
    const getal = n => (Number.isFinite(n) ? n : null);     // null = geen daglimiet
    return { status: 'ok', ...r, per_dag: getal(ruimte.perDag), vandaag: getal(ruimte.nu) };
  },
  async voorbeeld(data) {
    const brief = await samenstellen(data);
    return { status: 'ok', aantal: brief.artikelen.length,
      html: nieuwsbriefHtml({ ...brief, onderwerp: brief.onderwerp || '(nog geen onderwerp)', aanhef: 'Beste gast', afmeldUrl: '#' }) };
  },
  async test(data, inst) {
    const brief = await samenstellen(data);
    controleerKlaar(brief);
    const naar = String(data.naar || inst.email_info || '').trim();
    if (!geldigAdres(naar)) throw new Fout('Vul een geldig e-mailadres in voor de testmail.');
    const mail = mailVoor({ ...brief, onderwerp: 'TEST: ' + brief.onderwerp }, { email: naar, voornaam: '', afmeldbaar: false }, inst);
    await verstuurBatch([mail]);
    return { status: 'ok', naar };
  },
  versturen,
};

export default async (req) => {
  const pad = new URL(req.url).pathname;
  if (pad.endsWith('/nieuwsbrief-artikel')) {
    try { return await artikelPagina(req); } catch (e) {
      console.error('[nieuwsbrief-artikel]', e);
      return pagina('Artikel niet beschikbaar', 'Er ging iets mis. Probeer het later nog eens.');
    }
  }
  if (pad.endsWith('/nieuwsbrief-afmelden')) {
    try { return await afmelden(req); } catch (e) {
      console.error('[nieuwsbrief-afmelden]', e);
      return pagina('Afmelden niet gelukt', 'Er ging iets mis. Probeer het later nog eens of mail naar <a href="mailto:info@debroekhof.nl">info@debroekhof.nl</a>.');
    }
  }
  if (req.method !== 'POST') return fout('Alleen POST', 405);
  let data;
  try { data = await req.json(); } catch { return fout('Geen geldige JSON', 400); }
  try {
    if (data.actie === 'wachtrij') {
      if (!env('INTERN_GEHEIM') || req.headers.get('x-broekhof-geheim') !== env('INTERN_GEHEIM')) return fout('Niet geautoriseerd', 401);
      return antwoord(await verwerkWachtrij(await instellingen()));
    }
    const handler = acties[data.actie];
    if (!handler) return fout('Onbekende actie: ' + data.actie, 400);
    const gebruiker = await gebruikerUitToken(req);
    if (!gebruiker) return fout('Niet ingelogd', 401);
    return antwoord(await handler(data, await instellingen(), gebruiker));
  } catch (e) {
    console.error(`[nieuwsbrief ${data.actie}]`, e);
    return fout(e instanceof Fout ? e.message : 'Serverfout: ' + e.message);
  }
};

export const config = { path: ['/api/nieuwsbrief', '/api/nieuwsbrief-afmelden', '/api/nieuwsbrief-artikel'] };
