/** Prescribed versus performed: missing data never becomes a zero or an invented result. */
import { rawBlocks } from './fitness.mjs';

const finite = value => typeof value === 'number' && Number.isFinite(value);
const positive = value => finite(value) && value > 0;
const round = value => finite(value) ? Number(value.toFixed(3)) : null;
const SPORTS = { run: 'Corrida', bike: 'Bicicleta', swim: 'Natação', strength: 'Musculação', other: 'Outra atividade' };
const STATUSES = new Set(['completed', 'partial', 'substituted', 'not_done']);
const tss = load => load?.available === true && finite(load.points) && load.points >= 0 && String(load.method).startsWith('tss-');
const family = method => String(method).startsWith('tss-power-') ? 'power' : String(method).startsWith('tss-pace-') ? 'pace' : String(method).startsWith('tss-hr-') ? 'hr' : null;
const paceSeconds = value => {
  if (typeof value !== 'string' || !/^\d{1,2}:[0-5]\d$/.test(value)) return null;
  const [m, s] = value.split(':').map(Number);
  return m * 60 + s > 0 ? m * 60 + s : null;
};
const paceLabel = value => {
  const seconds = Math.round(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} min/km`;
};
const number = value => Number(value.toFixed(2)).toLocaleString('pt-BR');
function intensityLabel(block,sport) {
  if(sport==='swim'&&block.assumedEasy)return block.distanceMeters?'Recuperação nadada':'Pausa';
  const i = block.intensity || {};
  switch (block.prescription) {
    case 'pace': return `${i.paceFast}–${i.paceSlow} min/${sport==='swim'?'100 m':'km'}`;
    case 'hr': return `${i.hrMin}–${i.hrMax} bpm`;
    case 'power': return `${i.powerMin}–${i.powerMax} W`;
    case 'powerPct': return `${i.percentMin}–${i.percentMax}% ${i.basis}`;
    case 'rpe': return `PSE ${i.rpe}/10`;
    case 'zone': return `Zona ${i.zone}${block.assumedEasy ? ' (pausa/auxiliar estimado)' : ''}`;
    default: return 'Intensidade não informada';
  }
}

function prescribedSummary(prescription, load, warnings) {
  const p = prescription?.custom || prescription || {};
  const sport = prescription?.sport || p.sport || 'run';
  let blocks = [];
  try { blocks = rawBlocks(p); } catch { warnings.push('Os blocos da prescrição não permitem calcular todos os totais.'); }
  let duration = 0, distance = 0, durationKnown = 0, distanceKnown = 0;
  let completeDuration = blocks.length > 0, completeDistance = blocks.length > 0;
  let durationEstimated = false, distanceEstimated = false;
  blocks.forEach((block, index) => {
    const count = block.count || 1;
    let time = positive(block.durationSeconds) ? block.durationSeconds * count : null;
    let meters = positive(block.distanceMeters) ? block.distanceMeters * count : null;
    if (time !== null) durationKnown += time;
    if (meters !== null) distanceKnown += meters;
    let pace = null;
    if (['run','swim'].includes(sport) && block.prescription === 'pace') {
      const fast = paceSeconds(block.intensity?.paceFast), slow = paceSeconds(block.intensity?.paceSlow);
      if (fast && slow) pace = (fast + slow) / 2 * (sport==='swim'?10:1);
    }
    // Frozen publication values may supply a zone estimate. Never use today's threshold here.
    const frozen = load?.available && load.blocks?.length === blocks.length ? load.blocks[index] : null;
    if (!pace && sport === 'run' && frozen?.intensityUnit === 's/km' && positive(frozen.intensity)) pace = frozen.intensity;
    if (time === null && meters !== null && pace) { time = meters * pace / 1000; durationEstimated = true; }
    if (meters === null && time !== null && pace) { meters = time * 1000 / pace; distanceEstimated = true; }
    if (time === null) completeDuration = false; else duration += time;
    if (sport==='swim' && block.assumedEasy && time && !meters) meters=0;
    if (meters === null) completeDistance = false; else distance += meters;
  });
  if (!completeDuration && load?.available && positive(load.durationMinutes)) {
    duration = load.durationMinutes * 60; completeDuration = true; durationEstimated = true;
  }
  if (!completeDuration && durationKnown) warnings.push(`A prescrição contém ${number(durationKnown / 60)} min explícitos e trechos sem duração inferível; esse subtotal não é a duração completa.`);
  if (!completeDistance && distanceKnown) warnings.push(`A prescrição contém ${number(distanceKnown / 1000)} km explícitos e trechos sem distância inferível; esse subtotal não é a distância completa.`);
  if (durationEstimated) warnings.push('A duração prescrita inclui estimativas de ritmo da prescrição/publicação.');
  if (distanceEstimated) warnings.push('A distância prescrita inclui estimativas obtidas dos ritmos prescritos.');
  if (load?.available && !tss(load)) warnings.push('A carga desta publicação usa um índice anterior; ela não é comparável a TSS.');
  return {
    sport, durationSeconds: completeDuration ? round(duration) : null,
    distanceMeters: completeDistance ? round(distance) : null,
    durationEstimated, distanceEstimated,
    knownDurationSeconds: round(durationKnown), knownDistanceMeters: round(distanceKnown),
    loadPoints: tss(load) ? round(load.points) : null,
    method: load?.method || null, loadEstimated: load?.estimated ?? true,
    intensity: blocks.map(block => `${block.label}${block.count > 1 ? ` (${block.count} repetições)` : ''}: ${intensityLabel(block,sport)}`),
  };
}

function actualDistance(input) {
  if (positive(input.distanceMeters)) return { value: input.distanceMeters, estimated: false };
  if (!['run','swim'].includes(input.sport) || input.paceReliable === false) return { value: null, estimated: false };
  if (positive(input.durationSeconds) && positive(input.paceSecondsPerKm)) return { value: input.durationSeconds * 1000 / input.paceSecondsPerKm, estimated: true };
  if (input.blocks?.length && input.blocks.every(block => positive(block.durationSeconds) && positive(block.paceSecondsPerKm))) {
    return { value: input.blocks.reduce((sum, block) => sum + block.durationSeconds * 1000 / block.paceSecondsPerKm, 0), estimated: true };
  }
  return { value: null, estimated: false };
}

function actualIntensity(activity) {
  const i = activity.input || {}, values = [];
  if (i.sport === 'swim' && positive(i.paceSecondsPerKm)) values.push(paceLabel(i.paceSecondsPerKm/10).replace('/km','/100 m'));
  if (i.sport === 'run' && positive(i.paceSecondsPerKm)) values.push(`${paceLabel(i.paceSecondsPerKm)}${i.paceReliable === false ? ' (marcado como não confiável)' : ''}`);
  if (i.sport === 'bike' && finite(i.averagePowerWatts)) values.push(`${number(i.averagePowerWatts)} W médios`);
  if (i.sport === 'bike' && finite(i.normalizedPowerWatts)) values.push(`${number(i.normalizedPowerWatts)} W NP`);
  if (positive(i.averageHeartRate)) values.push(`${number(i.averageHeartRate)} bpm médios`);
  if (!values.length && i.blocks?.length) values.push(`${i.blocks.length} blocos registrados; consulte os detalhes da atividade`);
  return `${activity.name || SPORTS[i.sport] || 'Atividade'} (${SPORTS[i.sport] || i.sport}): ${values.join(' · ') || 'intensidade não informada'}`;
}

export function buildSessionComparison(prescription, plannedLoad, activities = [], { missingActivityCount = 0 } = {}) {
  const warnings = [], planned = prescribedSummary(prescription, plannedLoad, warnings);
  const seen = new Set();
  const records = (Array.isArray(activities) ? activities : []).filter(activity => {
    if (!activity || activity.deleted_at || activity.deletedAt) { missingActivityCount++; return false; }
    if (activity.id && seen.has(activity.id)) return false;
    if (activity.id) seen.add(activity.id);
    return true;
  });
  const hasRecords = records.length > 0 && missingActivityCount === 0;
  let duration = 0, distance = 0, loadPoints = 0, completeDuration = hasRecords, completeDistance = hasRecords, completeLoad = hasRecords, distanceEstimated = false;
  for (const activity of records) {
    const input = activity.input || {};
    if (positive(input.durationSeconds)) duration += input.durationSeconds; else completeDuration = false;
    const actual = actualDistance(input);
    if (actual.value !== null) distance += actual.value; else completeDistance = false;
    distanceEstimated ||= actual.estimated;
    if (tss(activity.load)) loadPoints += activity.load.points; else completeLoad = false;
  }
  const methods = [...new Set(records.map(activity => activity.load?.method).filter(Boolean))];
  const sameSport = records.every(activity => (activity.input?.sport || activity.sport) === planned.sport);
  const sameMethodFamily = methods.length > 0 && methods.every(method => family(method) && family(method) === family(planned.method));
  if (missingActivityCount) warnings.push(`${missingActivityCount} atividade(s) vinculada(s) foi(ram) excluída(s) ou está(ão) indisponível(is); os totais realizados estão incompletos.`);
  if (!records.length) warnings.push('Nenhuma atividade realizada disponível para comparação. O status de execução é informado separadamente.');
  if (records.length && !completeLoad) warnings.push('A carga realizada completa não está disponível; atividades sem carga calculável não recebem zero.');
  if (distanceEstimated) warnings.push('A distância realizada inclui estimativa por duração e ritmo informado.');
  if (!sameSport) warnings.push('A execução inclui outra modalidade; diferenças de distância e carga não são apresentadas como equivalentes.');
  if (completeLoad && planned.loadPoints !== null && !sameMethodFamily) warnings.push('Os métodos de carga planejada e realizada são diferentes; os valores aparecem com seus métodos, sem diferença numérica.');
  if (completeLoad && planned.loadPoints !== null && sameMethodFamily && methods.some(method => method !== planned.method)) warnings.push('A comparação de carga usa variantes do mesmo método; a prescrição continua sendo uma estimativa.');
  const actual = {
    durationSeconds: completeDuration ? round(duration) : null,
    distanceMeters: completeDistance ? round(distance) : null,
    loadPoints: completeLoad ? round(loadPoints) : null,
    knownDurationSeconds: round(duration), knownDistanceMeters: round(distance), knownLoadPoints: round(loadPoints),
    distanceEstimated, methods, activityCount: records.length, missingActivityCount,
    loadEstimated: records.some(activity => activity.load?.estimated !== false),
    intensity: records.map(actualIntensity),
  };
  const difference = (a, p) => finite(a) && finite(p) ? round(a - p) : null;
  return {
    planned, actual,
    delta: {
      durationSeconds: difference(actual.durationSeconds, planned.durationSeconds),
      distanceMeters: sameSport ? difference(actual.distanceMeters, planned.distanceMeters) : null,
      loadPoints: sameSport && sameMethodFamily ? difference(actual.loadPoints, planned.loadPoints) : null,
    },
    warnings,
  };
}

export function buildAdherence(sessions = [], today) {
  const result = { due: 0, reported: 0, completed: 0, partial: 0, substituted: 0, notDone: 0, unreported: 0, completionPercent: null, reportingPercent: null };
  for (const session of sessions) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(session.date || '') || session.date > today) continue;
    result.due++;
    const status = session.execution?.status;
    if (STATUSES.has(status)) {
      result.reported++;
      result[status === 'not_done' ? 'notDone' : status]++;
    } else result.unreported++;
  }
  if (result.due) {
    result.completionPercent = round(100 * result.completed / result.due);
    result.reportingPercent = round(100 * result.reported / result.due);
  }
  return result;
}
