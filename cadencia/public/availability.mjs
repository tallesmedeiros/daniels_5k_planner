// Availability is an athlete preference, never a limit on scheduled sessions.
const SPORTS = { run: 'corrida', bike: 'bike', strength: 'musculação' };

export function availabilityForDate(availability, date, sport) {
  if (!availability) return null;
  const weekday = (date.getUTCDay() + 6) % 7 + 1;
  const values = Object.fromEntries(Object.keys(SPORTS).map(key => [
    key, Array.isArray(availability[key]) ? availability[key].includes(weekday) : null,
  ]));
  return sport ? values[sport] ?? null : values;
}

export function availabilityDescription(availability, date) {
  const values = availabilityForDate(availability, date);
  if (!values) return { kind: 'unknown', label: 'Preferências não informadas' };
  const available = Object.keys(SPORTS).filter(sport => values[sport] === true);
  const unknown = Object.keys(SPORTS).filter(sport => values[sport] === null);
  const list = sports => new Intl.ListFormat('pt-BR', { type: 'conjunction' }).format(sports.map(sport => SPORTS[sport]));
  const label = available.length ? `Disponível · ${list(available)}` : 'Sem disponibilidade indicada';
  const detail = unknown.length ? `Não informada: ${list(unknown)}` : '';
  return { kind: available.length ? 'available' : unknown.length ? 'unknown' : 'unavailable', label, detail };
}
