// Geplande taak: elk halfuur kijken of er in de agenda van Natuurhuisje een nieuwe
// boeking staat die nog niet in de beheerapp staat; zo ja, één mail naar info@.
// Het werk zelf gebeurt in website.mjs ("/api/agenda-melding").
export default async () => {
  const res = await fetch(`${process.env.URL}/api/agenda-melding`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-broekhof-geheim': process.env.INTERN_GEHEIM || '' },
    body: '{}',
  });
  const tekst = await res.text();
  console.log(`[agenda-controle] HTTP ${res.status}: ${tekst.slice(0, 500)}`);
  if (!res.ok) throw new Error(`Agenda-controle mislukt (HTTP ${res.status})`);
};

export const config = { schedule: '*/30 * * * *' };
