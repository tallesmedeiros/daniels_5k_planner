import { calculateAssessment, runningTargets, validateMetricValue } from './fitness.mjs';

export const TRAINING_ZONE_SPORTS = Object.freeze({ run: 'Corrida', bike: 'Ciclismo', general: 'Geral · musculação e outras atividades' });
export const ZONE_BASES_BY_SPORT = Object.freeze({
  run: ['hr', 'lthr', 'pace', 'ltp', 'cs', 'vdot'],
  bike: ['hr', 'lthr', 'power', 'ftp', 'cp'],
  general: ['hr', 'lthr', 'rpe'],
});
export const ZONE_BASES = Object.freeze({
  hr: { label: 'Frequência cardíaca', unit: 'bpm', min: 40, max: 230, prescription: 'hr' },
  lthr: { label: 'Percentual da FC de limiar', unit: '% LTHR', min: 30, max: 150, metric: 'LTHR', prescription: 'hr' },
  pace: { label: 'Ritmo de corrida', unit: 's/km', min: 60, max: 5999, prescription: 'pace' },
  ltp: { label: 'Percentual da velocidade no ritmo de limiar', unit: '% velocidade de limiar', min: 30, max: 200, metric: 'LTP', prescription: 'pace' },
  cs: { label: 'Percentual da velocidade crítica', unit: '% CS', min: 30, max: 200, metric: 'CS', prescription: 'pace' },
  vdot: { label: 'Percentual da velocidade de limiar estimada pelo VDOT', unit: '% velocidade T', min: 30, max: 200, metric: 'VDOT', prescription: 'pace' },
  power: { label: 'Potência em watts', unit: 'W', min: 1, max: 3000, prescription: 'power' },
  ftp: { label: 'Percentual de FTP', unit: '% FTP', min: 1, max: 300, metric: 'FTP', prescription: 'power' },
  cp: { label: 'Percentual da potência crítica', unit: '% CP', min: 1, max: 300, metric: 'CP', prescription: 'power' },
  rpe: { label: 'Percepção subjetiva de esforço', unit: 'PSE / 10', min: 0, max: 10, prescription: 'rpe' },
});
export const ZONE_RACES = Object.freeze({ 5000: '5 km', 10000: '10 km', '21097.5': 'Meia maratona · 21,0975 km', 42195: 'Maratona · 42,195 km' });
export const MAX_ZONES_IN_PROFILE = 12;
const speedExamples = [[75, 85], [85, 95], [95, 105]];
export const TRAINING_ZONE_EXAMPLES = Object.freeze({
  lthr: [[75, 85], [85, 90], [90, 95], [95, 100]],
  ltp: speedExamples, cs: speedExamples, vdot: speedExamples,
  ftp: [[55, 75], [75, 90], [90, 105]], cp: [[55, 75], [75, 90], [90, 105]],
  rpe: [[2, 4], [4, 6], [6, 8]],
});
const ID = /^[a-zA-Z0-9_-]{1,100}$/;
const ZONE_SNAPSHOT_VERSION = 1;
const integerRef = new Set(['hr', 'power', 'pace']);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = message => { throw Object.assign(Error(message), { status: 422 }); };
const within = (value, minimum, maximum) => typeof value === 'number' && Number.isFinite(value) && value >= minimum && value <= maximum;
const rounding = value => Math.round(value * 100) / 100;

export function sportForZones(sport) {
  return ['strength', 'other'].includes(sport) ? 'general' : sport;
}

function idOf(value) {
  if (typeof value !== 'string' || !ID.test(value)) fail('O identificador do perfil ou da faixa é inválido.');
  return value;
}

function nameOf(value, description, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(`Use até ${max} caracteres no nome ${description}.`);
  return value.trim();
}

function assertSportBasis(sport, basis) {
  if (!Object.hasOwn(ZONE_BASES_BY_SPORT, sport) || !ZONE_BASES_BY_SPORT[sport].includes(basis)) {
    fail('Escolha uma referência compatível com a modalidade.');
  }
}

function validatedDay(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail('Informe uma data válida para a referência.');
  const day = new Date(`${value}T12:00:00Z`);
  if (!Number.isFinite(+day) || day.toISOString().slice(0, 10) !== value) fail('Informe uma data válida para a referência.');
  return value;
}

export function normalizeZoneReference(sport, basis, reference) {
  assertSportBasis(sport, basis);
  const metric = ZONE_BASES[basis].metric;
  if (!metric) return null;
  if (!object(reference) || !['manual', 'assessment', 'race'].includes(reference.type)) fail('Informe a origem e o valor da referência.');
  const assessedAt = validatedDay(reference.assessedAt);
  const dated = assessedAt ? { assessedAt } : {};
  if (reference.type === 'race') {
    if (basis !== 'vdot' || !within(reference.raceDistanceMeters, 5000, 42195) || !Object.hasOwn(ZONE_RACES, reference.raceDistanceMeters)) {
      fail('Escolha 5 km, 10 km, meia maratona ou maratona para estimar o VDOT.');
    }
    const { raceDistanceMeters, raceTimeSeconds } = reference;
    const { value } = calculateAssessment({ metric, method: 'race', raceDistanceMeters, raceTimeSeconds });
    return { type: 'race', value, ...dated, raceDistanceMeters, raceTimeSeconds };
  }
  const value = validateMetricValue(metric, reference.value);
  if (reference.type === 'assessment') {
    if (!assessedAt || basis === 'lthr' && sport !== 'run') fail('Use uma avaliação compatível com a modalidade e com data registrada.');
    return { type: 'assessment', value, assessedAt, assessmentId: idOf(reference.assessmentId) };
  }
  return { type: 'manual', value, ...dated };
}

function normalizeZone(basis, raw) {
  const { min, max } = ZONE_BASES[basis];
  if (!object(raw) || !within(raw.lower, min, max) || !within(raw.upper, min, max) || raw.lower > raw.upper) {
    fail(`Informe limites crescentes entre ${min} e ${max} ${ZONE_BASES[basis].unit}.`);
  }
  if (integerRef.has(basis) && (!Number.isInteger(raw.lower) || !Number.isInteger(raw.upper))) {
    fail(`Use limites inteiros em ${ZONE_BASES[basis].unit}.`);
  }
  return { id: idOf(raw.id), name: nameOf(raw.name, 'da zona', 48), lower: rounding(raw.lower), upper: rounding(raw.upper) };
}

function paceText(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function checkTargetBounds(minimum, maximum, lower, upper, label) {
  if (!within(lower, minimum, maximum) || !within(upper, minimum, maximum) || lower > upper) {
    fail(`Os limites convertidos em ${label} extrapolam a faixa que o editor aceita.`);
  }
}

/** Convert profile coordinates into a concrete editor prescription. */
function targetForZone(basis, reference, zone) {
  let { lower, upper } = zone;
  const { prescription } = ZONE_BASES[basis];
  if (prescription === 'hr') {
    if (basis === 'lthr') [lower, upper] = [lower, upper].map(value => Math.round(reference.value * value / 100));
    checkTargetBounds(40, 230, lower, upper, 'bpm');
    return { prescription, intensity: { hrMin: lower, hrMax: upper } };
  }
  if (prescription === 'power') {
    if (basis !== 'power') [lower, upper] = [lower, upper].map(value => Math.round(reference.value * value / 100));
    checkTargetBounds(1, 3000, lower, upper, 'watts');
    return { prescription, intensity: { powerMin: lower, powerMax: upper } };
  }
  if (prescription === 'rpe') {
    return { prescription, intensity: { rpe: Math.round(lower + upper) / 2 } };
  }
  if (basis !== 'pace') {
    const speed = basis === 'ltp' ? 1000 / reference.value : basis === 'cs' ? reference.value : runningTargets({ VDOT: reference.value }).referenceSpeed;
    [lower, upper] = [upper, lower].map(value => Math.round(100000 / (speed * value)));
  }
  checkTargetBounds(60, 5999, lower, upper, 'segundos por km');
  return { prescription, intensity: { paceFast: paceText(lower), paceSlow: paceText(upper) } };
}

export function normalizeTrainingZoneProfile(raw) {
  if (!object(raw)) fail('Informe o perfil de zonas de treino.');
  const { sport, basis } = raw;
  assertSportBasis(sport, basis);
  const name = nameOf(raw.name, 'do perfil', 80), reference = normalizeZoneReference(sport, basis, raw.reference);
  if (!Array.isArray(raw.zones) || raw.zones.length < 1 || raw.zones.length > MAX_ZONES_IN_PROFILE) {
    fail(`Inclua de 1 a ${MAX_ZONES_IN_PROFILE} zonas.`);
  }
  const zones = raw.zones.map(zone => normalizeZone(basis, zone)).sort((first, second) =>
    basis === 'pace' ? second.upper - first.upper || second.lower - first.lower : first.lower - second.lower || first.upper - second.upper);
  const identities = new Set(), names = new Set();
  for (const [index, zone] of zones.entries()) {
    const key = zone.name.toLocaleLowerCase('pt-BR');
    if (identities.has(zone.id) || names.has(key)) fail('Use nomes e identificadores diferentes dentro do perfil.');
    identities.add(zone.id);
    names.add(key);
    const previous = zones[index - 1];
    if (previous && (basis === 'pace' ? previous.lower < zone.upper : previous.upper > zone.lower)) {
      fail('As faixas podem compartilhar um limite, mas não podem se sobrepor.');
    }
    targetForZone(basis, reference, zone);
  }
  return { name, sport, basis, reference, zones };
}

/** Preserve the measurement context along with, and independently of, its reusable profile. */
export function zonePrescription(profile, zoneId) {
  const { name, sport, basis, reference, zones } = normalizeTrainingZoneProfile(profile);
  const zone = zones.find(item => item.id === zoneId);
  if (!zone) fail('A zona não está disponível neste perfil.');
  const profileVersion = validateProfileVersion(profile.version);
  return {
    ...targetForZone(basis, reference, zone),
    zoneSnapshot: { schema: ZONE_SNAPSHOT_VERSION, profileId: idOf(profile.id), profileVersion, profileName: name, sport, basis, reference, zone },
  };
}

export function validateProfileVersion(value) {
  if (!Number.isInteger(value) || !within(value, 1, 2147483647)) fail('Informe a versão atual do perfil de zonas.');
  return value;
}

export function resolveZoneSelection(profiles, sport, selection) {
  if (typeof selection !== 'string') fail('Selecione uma zona de treino do atleta.');
  const [profileId, zoneId] = selection.split(':');
  if (selection !== `${profileId}:${zoneId}`) fail('Selecione uma zona de treino do atleta.');
  const profile = profiles.find(item => item.id === profileId && item.sport === sportForZones(sport));
  if (!profile) fail('O perfil de zonas não está disponível para esta modalidade.');
  return zonePrescription(profile, zoneId);
}

/** A snapshot labels the exact targets it computed; manual changes remove that label. */
export function normalizeBlockZoneSnapshot(block, sport) {
  if (block.zoneSnapshot === undefined) return null;
  const snapshot = block.zoneSnapshot;
  if (!object(snapshot) || snapshot.schema !== ZONE_SNAPSHOT_VERSION || sport && snapshot.sport !== sportForZones(sport)) {
    fail('A zona aplicada e a modalidade do bloco são incompatíveis.');
  }
  const applied = zonePrescription({
    id: snapshot.profileId, version: snapshot.profileVersion, name: snapshot.profileName,
    sport: snapshot.sport, basis: snapshot.basis, reference: snapshot.reference, zones: [snapshot.zone],
  }, snapshot.zone?.id);
  if (applied.prescription !== block.prescription || Object.entries(applied.intensity).some(([key, value]) => block.intensity?.[key] !== value)) {
    fail('O alvo do bloco não corresponde à zona aplicada. Selecione a zona de novo ou use um alvo manual.');
  }
  return applied.zoneSnapshot;
}

export function keepBlockZoneSnapshot(oldBlock, newBlock, sport) {
  if (!oldBlock.zoneSnapshot) return null;
  try { return normalizeBlockZoneSnapshot({ ...newBlock, zoneSnapshot: oldBlock.zoneSnapshot }, sport); }
  catch { return null; }
}

export function zoneTargetLabel(target) {
  const { prescription, intensity } = target;
  if (prescription === 'hr') return `${intensity.hrMin}–${intensity.hrMax} bpm`;
  if (prescription === 'power') return `${intensity.powerMin}–${intensity.powerMax} W`;
  if (prescription === 'pace') return `${intensity.paceFast}–${intensity.paceSlow} min/km`;
  return `PSE-alvo ${intensity.rpe}/10`;
}
