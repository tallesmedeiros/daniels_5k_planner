/**
 * Standard training zones calculated from the athlete's current references:
 * Daniels running paces from VDOT, Coggan power levels from FTP and five
 * heart-rate zones from the threshold heart rate (Friel). Pure and shared by
 * the profile, the zone catalogue and the server. Methods and sources:
 * docs/ZONAS_PADRAO.md.
 */
import { runningTargets, validateMetricValue } from './fitness.mjs';
import { normalizeTrainingZoneProfile } from './training-zones.mjs';

const round = (value, digits = 0) => Number(value.toFixed(digits));
const finite = value => typeof value === 'number' && Number.isFinite(value);

// ---- Daniels (VDOT) ---------------------------------------------------------

/** VO2 cost of running (ml/kg/min) at v metres per minute (Daniels & Gilbert). */
const oxygenCost = v => -4.60 + 0.182258 * v + 0.000104 * v * v;
/** Fraction of VO2max sustainable for t minutes (Daniels & Gilbert). */
const sustainableFraction = minutes => 0.8 + 0.1894393 * Math.exp(-0.012778 * minutes) + 0.2989558 * Math.exp(-0.1932605 * minutes);

/** Speed (m/s) whose oxygen cost equals the given fraction of VDOT. */
export function speedAtVdotFraction(vdot, fraction) {
  const target = vdot * fraction;
  return (-0.182258 + Math.sqrt(0.182258 ** 2 + 4 * 0.000104 * (4.60 + target))) / (2 * 0.000104) / 60;
}

/** Predicted race speed (m/s) for a distance, solving VO2(v) = VDOT · fraction(t). */
export function predictedRaceSpeed(vdot, meters) {
  let low = 50, high = 600; // m/min
  for (let step = 0; step < 80; step++) {
    const speed = (low + high) / 2;
    if (oxygenCost(speed) > vdot * sustainableFraction(meters / speed)) high = speed; else low = speed;
  }
  return low / 60;
}

/**
 * Daniels intensities. E, T, I and R are bands of VDOT (%VO2max equivalents);
 * M is the predicted marathon pace, as in the Daniels tables.
 */
export const DANIELS_ZONES = Object.freeze([
  { id: 'E', name: 'E · Fácil', purpose: 'Base aeróbia, aquecimento, recuperação e longões.', fractions: [0.65, 0.74] },
  { id: 'M', name: 'M · Maratona', purpose: 'Ritmo previsto de maratona.', marathon: true },
  { id: 'T', name: 'T · Limiar', purpose: 'Ritmo de limiar: blocos contínuos de 20 min ou tiros com pausas curtas.', fractions: [0.86, 0.88] },
  { id: 'I', name: 'I · Intervalado', purpose: 'Potência aeróbia: tiros de 3 a 5 min.', fractions: [0.95, 1.0] },
  { id: 'R', name: 'R · Repetição', purpose: 'Velocidade e economia: tiros curtos com recuperação completa.', fractions: [1.05, 1.10] },
]);

export function danielsZones(vdot) {
  validateMetricValue('VDOT', vdot);
  const referenceSpeed = runningTargets({ VDOT: vdot }).referenceSpeed; // basis of the 'vdot' zone profiles
  return DANIELS_ZONES.map(zone => {
    const [slow, fast] = zone.marathon
      ? [predictedRaceSpeed(vdot, 42195), predictedRaceSpeed(vdot, 42195)]
      : zone.fractions.map(fraction => speedAtVdotFraction(vdot, fraction));
    return {
      id: zone.id, name: zone.name, purpose: zone.purpose,
      paceFast: Math.round(1000 / fast), paceSlow: Math.round(1000 / slow),
      lower: round(slow / referenceSpeed * 100, 2), upper: round(fast / referenceSpeed * 100, 2),
    };
  });
}

// ---- Coggan (FTP) -----------------------------------------------------------

/** Coggan's seven power levels, in % of FTP. Open-ended limits are capped for prescription. */
export const COGGAN_ZONES = Object.freeze([
  { id: 'Z1', name: 'Z1 · Recuperação ativa', purpose: 'Recuperação.', lower: null, upper: 55 },
  { id: 'Z2', name: 'Z2 · Endurance', purpose: 'Base aeróbia, treinos longos.', lower: 56, upper: 75 },
  { id: 'Z3', name: 'Z3 · Tempo', purpose: 'Ritmo moderado sustentado.', lower: 76, upper: 90 },
  { id: 'Z4', name: 'Z4 · Limiar', purpose: 'Limiar de lactato, blocos de 10 a 30 min.', lower: 91, upper: 105 },
  { id: 'Z5', name: 'Z5 · VO2máx', purpose: 'Potência aeróbia, tiros de 3 a 8 min.', lower: 106, upper: 120 },
  { id: 'Z6', name: 'Z6 · Capacidade anaeróbia', purpose: 'Tiros de 30 s a 3 min.', lower: 121, upper: 150 },
  { id: 'Z7', name: 'Z7 · Neuromuscular', purpose: 'Sprints curtos, esforço máximo.', lower: 151, upper: null },
]);
const COGGAN_FLOOR = 40, COGGAN_CEILING = 300; // practical limits for prescription, in % FTP

export function cogganZones(ftp) {
  validateMetricValue('FTP', ftp);
  // The open-ended levels stop where the editor's watt range (1–3000 W) ends.
  const ceiling = Math.min(COGGAN_CEILING, Math.floor(3000 / ftp * 100)), floor = Math.max(COGGAN_FLOOR, Math.ceil(100 / ftp));
  return COGGAN_ZONES.map(zone => {
    const lower = zone.lower ?? floor, upper = zone.upper ?? Math.max(ceiling, zone.lower);
    return {
      id: zone.id, name: zone.name, purpose: zone.purpose, lower, upper,
      openLower: zone.lower === null, openUpper: zone.upper === null,
      wattsLower: zone.lower === null ? null : Math.round(ftp * lower / 100),
      wattsUpper: zone.upper === null ? null : Math.round(ftp * upper / 100),
    };
  });
}

// ---- Heart rate (Friel, LTHR) -----------------------------------------------

/** Friel's running zones in % of LTHR; zone 5 keeps its 5a/5b/5c split as detail. */
export const HEART_RATE_ZONES = Object.freeze([
  { id: 'Z1', name: 'Z1 · Recuperação', purpose: 'Recuperação e aquecimento.', lower: null, upper: 84 },
  { id: 'Z2', name: 'Z2 · Aeróbia', purpose: 'Base aeróbia, longões.', lower: 85, upper: 89 },
  { id: 'Z3', name: 'Z3 · Tempo', purpose: 'Ritmo moderado sustentado.', lower: 90, upper: 94 },
  { id: 'Z4', name: 'Z4 · Sublimiar', purpose: 'Logo abaixo do limiar.', lower: 95, upper: 99 },
  { id: 'Z5', name: 'Z5 · Limiar e acima', purpose: '5a 100–102 %, 5b 103–106 %, 5c acima de 106 % da FC de limiar.', lower: 100, upper: null },
]);
const HR_FLOOR = 65, HR_CEILING = 115; // practical limits for prescription, in % LTHR

export function heartRateZones(lthr) {
  validateMetricValue('LTHR', lthr);
  // The open-ended zones stop where the editor's heart-rate range (40–230 bpm) ends.
  const ceiling = Math.min(HR_CEILING, Math.floor(230 / lthr * 100)), floor = Math.max(HR_FLOOR, Math.ceil(40 / lthr * 100));
  return HEART_RATE_ZONES.map(zone => {
    const lower = zone.lower ?? floor, upper = zone.upper ?? Math.max(ceiling, zone.lower);
    return {
      id: zone.id, name: zone.name, purpose: zone.purpose, lower, upper,
      openLower: zone.lower === null, openUpper: zone.upper === null,
      bpmLower: zone.lower === null ? null : Math.round(lthr * lower / 100),
      bpmUpper: zone.upper === null ? null : Math.round(lthr * upper / 100),
    };
  });
}

// ---- Systems ----------------------------------------------------------------

export const STANDARD_ZONE_SYSTEMS = Object.freeze({
  daniels: { title: 'Corrida · ritmos de Daniels', metric: 'VDOT', sport: 'run', basis: 'vdot', source: 'Jack Daniels, Daniels’ Running Formula' },
  coggan: { title: 'Ciclismo · níveis de potência de Coggan', metric: 'FTP', sport: 'bike', basis: 'ftp', source: 'Allen e Coggan, Training and Racing with a Power Meter' },
  heartRate: { title: 'Corrida · 5 zonas de frequência cardíaca', metric: 'LTHR', sport: 'run', basis: 'lthr', source: 'Joe Friel, zonas pela FC de limiar' },
});
const CALCULATORS = { daniels: danielsZones, coggan: cogganZones, heartRate: heartRateZones };

/**
 * Systems available from the current references ({ VDOT: { value, assessedAt, assessmentId }, ... }).
 * Each carries the zones to show and a zone profile ready for the session editor.
 */
export function standardZoneSystems(references = {}) {
  return Object.entries(STANDARD_ZONE_SYSTEMS).flatMap(([id, system]) => {
    const reference = references?.[system.metric];
    if (!finite(reference?.value)) return [];
    const zones = CALCULATORS[id](reference.value);
    const profile = {
      id: `auto-${id}`, version: 1, automatic: true, name: system.title, sport: system.sport, basis: system.basis,
      reference: { type: 'manual', value: reference.value, ...(reference.assessedAt ? { assessedAt: reference.assessedAt } : {}) },
      zones: zones.map(zone => ({ id: zone.id, name: zone.name, lower: zone.lower, upper: zone.upper })),
    };
    // Extreme references can convert to targets outside the editor's ranges: the zones are still
    // shown, but are not offered to the session editor.
    let usable = true;
    try { normalizeTrainingZoneProfile(profile); } catch { usable = false; }
    return [{
      id, ...system, reference: { value: reference.value, assessedAt: reference.assessedAt ?? null, method: reference.method ?? null },
      zones, profile: usable ? profile : null,
    }];
  });
}

/** Zone profiles for the session editor: the calculated systems first, then the coach's own profiles. */
export function withStandardZones(data = {}) {
  return [...(Array.isArray(data.standard) ? data.standard.map(system => system.profile).filter(Boolean) : []), ...(Array.isArray(data.profiles) ? data.profiles : [])];
}

export const paceLabel = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
