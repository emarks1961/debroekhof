// Geplande taak: overdag elk uur de rest van een nieuwsbrief versturen die niet in
// één dag past (daglimiet van Resend). Het werk zelf gebeurt in nieuwsbrief.mjs
// ("wachtrij"); staat er niets klaar, dan gebeurt er niets.
// 06:15–18:15 UTC = 07:15–19:15 (winter) of 08:15–20:15 (zomer) Nederlandse tijd.
export default async () => {
  const basis = process.env.URL;
  const res = await fetch(`${basis}/api/nieuwsbrief`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-broekhof-geheim': process.env.INTERN_GEHEIM || '' },
    body: JSON.stringify({ actie: 'wachtrij' }),
  });
  const tekst = await res.text();
  console.log(`[nieuwsbrief-wachtrij] HTTP ${res.status}: ${tekst.slice(0, 1000)}`);
  if (!res.ok) throw new Error(`Nieuwsbrief-wachtrij mislukt (HTTP ${res.status})`);
};

export const config = { schedule: '15 6-18 * * *' };
