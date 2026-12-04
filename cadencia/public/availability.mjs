// Availability is an athlete preference, never a limit on scheduled sessions.
export const AVAILABILITY_SPORTS = Object.freeze({
  run: Object.freeze({ label: 'corrida', emoji: '🏃' }),
  bike: Object.freeze({ label: 'ciclismo', emoji: '🚴' }),
  swim: Object.freeze({ label: 'natação', emoji: '🏊' }),
  strength: Object.freeze({ label: 'musculação', emoji: '🏋️' }),
});
const SPORTS = Object.fromEntries(Object.entries(AVAILABILITY_SPORTS).map(([key, value]) => [key, value.label]));
const esc = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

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

/** Compact calendar indicator. Its complete meaning remains available to assistive
 * technology and in the tooltip; an unknown sport is never treated as unavailable. */
export function availabilityMarkup(availability, date) {
  const values = availabilityForDate(availability, date);
  const description = availabilityDescription(availability, date);
  const available = Object.keys(SPORTS).filter(sport => values?.[sport] === true);
  const hasUnknown = !values || Object.values(values).some(value => value === null);
  const label = [description.label, description.detail].filter(Boolean).join('. ');
  const icons = available.map(sport => `<span class="availability-sport" data-availability-sport="${sport}" title="${esc(SPORTS[sport])}" aria-hidden="true">${AVAILABILITY_SPORTS[sport].emoji}</span>`).join('');
  const state = hasUnknown ? '<span class="availability-unknown" aria-hidden="true">?</span>' : available.length ? '' : '<span class="availability-none" aria-hidden="true">—</span>';
  return `<span class="availability-icons ${description.kind}" role="img" aria-label="${esc(label)}" title="${esc(label)}">${icons}${state}</span>`;
}

export function availabilityLegendMarkup() {
  return `<div class="availability-legend" aria-label="Legenda da disponibilidade do atleta"><span class="availability-legend-label">Disponibilidade:</span>${Object.entries(AVAILABILITY_SPORTS).map(([sport, {label, emoji}]) => `<span data-availability-legend="${sport}"><span aria-hidden="true">${emoji}</span> ${label}</span>`).join('')}<span><span aria-hidden="true">?</span> não informada</span><span><span aria-hidden="true">—</span> nenhuma modalidade indicada</span><small>Preferências do atleta; não bloqueiam o agendamento de sessões.</small></div>`;
}
