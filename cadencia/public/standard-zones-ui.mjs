/** Tables of the calculated zones, shown in the athlete profile and in the zone catalogue. */
import { STANDARD_ZONE_SYSTEMS, paceLabel, standardZoneSystems } from './standard-zones.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const dateLabel = value => value ? value.split('-').reverse().join('/') : '';
const pct = value => `${String(value).replace('.', ',')} %`;
const METHOD_LABELS = { manual: 'valor informado', race: 'resultado de prova', critical: 'modelo de esforços', ftp20: 'teste de 20 min', 'training-estimate': 'estimativa de treino' };
const UNITS = { VDOT: '', FTP: 'W', LTHR: 'bpm' };

function rows(system) {
  if (system.id === 'daniels') return system.zones.map(zone => [zone.name,
    zone.paceFast === zone.paceSlow ? `${paceLabel(zone.paceFast)} min/km` : `${paceLabel(zone.paceFast)}–${paceLabel(zone.paceSlow)} min/km`, '', zone.purpose]);
  const unit = system.id === 'coggan' ? 'W' : 'bpm', low = system.id === 'coggan' ? 'wattsLower' : 'bpmLower', high = system.id === 'coggan' ? 'wattsUpper' : 'bpmUpper';
  const base = system.id === 'coggan' ? 'FTP' : 'FC de limiar';
  return system.zones.map(zone => {
    const absolute = zone.openLower ? `até ${zone[high]} ${unit}` : zone.openUpper ? `${zone[low]} ${unit} ou mais` : `${zone[low]}–${zone[high]} ${unit}`;
    const relative = zone.openLower ? `até ${pct(zone.upper)}` : zone.openUpper ? `acima de ${pct(zone.lower - 1)}` : `${pct(zone.lower)}–${pct(zone.upper)}`;
    return [zone.name, absolute, `${relative} da ${base}`, zone.purpose];
  });
}

export function renderStandardZoneSystem(system) {
  const ref = system.reference, method = METHOD_LABELS[ref.method];
  const reference = `${system.metric} ${String(ref.value).replace('.', ',')}${UNITS[system.metric] ? ` ${UNITS[system.metric]}` : ''}${ref.assessedAt ? ` · ${dateLabel(ref.assessedAt)}` : ''}${method ? ` · ${method}` : ''}`;
  return `<article class="standard-zones" data-standard-zones="${esc(system.id)}"><div class="standard-zones-head"><h4>${esc(system.title)}</h4><span>${esc(reference)}</span></div><div class="standard-zones-table"><table><thead><tr><th scope="col">Zona</th><th scope="col">Alvo</th><th scope="col">Uso</th></tr></thead><tbody>${rows(system).map(([name, target, note, purpose]) => `<tr><th scope="row">${esc(name)}</th><td>${esc(target)}${note ? `<small>${esc(note)}</small>` : ''}</td><td>${esc(purpose)}</td></tr>`).join('')}</tbody></table></div><p class="subtle standard-zones-source">${esc(system.source)}.</p></article>`;
}

/** Profile section: every system the current references allow, and what is missing for the others. */
export function renderStandardZones(metrics = {}) {
  const references = Object.fromEntries(Object.entries(metrics || {}).filter(([, item]) => item && Number.isFinite(item.value))
    .map(([metric, item]) => [metric, { value: item.value, assessedAt: item.assessedAt, method: item.method }]));
  const systems = standardZoneSystems(references);
  const missing = Object.values(STANDARD_ZONE_SYSTEMS).filter(system => !references[system.metric])
    .map(system => `${system.title}: registre ${system.metric === 'LTHR' ? 'a FC de limiar (LTHR)' : `o ${system.metric}`}.`);
  return `<section class="profile-section standard-zones-section" id="standard-zones"><div class="profile-section-head"><h3>Zonas de treino calculadas</h3></div><p class="subtle">Calculadas automaticamente a partir da avaliação mais recente de cada referência, seja ela um teste, uma estimativa ou um valor informado. Uma nova avaliação atualiza as zonas na hora, e elas ficam disponíveis no editor de sessões em “Aplicar zona do atleta”.</p>${systems.map(renderStandardZoneSystem).join('')}${missing.length ? `<ul class="standard-zones-missing">${missing.map(text => `<li>${esc(text)}</li>`).join('')}</ul>` : ''}</section>`;
}
