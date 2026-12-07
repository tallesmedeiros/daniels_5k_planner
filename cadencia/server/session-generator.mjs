import { assessmentStatus, METRIC_INFO, runningTargets, validateMetricValue } from '../public/fitness.mjs';
import { LEVELS } from '../public/catalog.mjs';
import {
  FRIEL_POWER_RANGES, SESSION_GENERATOR_PHASES, SESSION_GENERATOR_SPORTS, SESSION_METHOD_LABELS,
  SESSION_MINUTES_BY_METHOD, SESSION_MINUTES_RANGE, sessionMethodsFor,
} from '../public/session-methods.mjs';
import { validateSession } from '../public/validation.mjs';
import { fitnessToday } from './fitness-estimates.mjs';

// Cadência's conservative session choices. These minutes and repetitions are
// product limits, independent of the methodology used for intensity targets.
const DURATION_CAPS = {
  run: { easy: [45, 65, 85], long: [60, 90, 135], quality: [45, 60, 75] },
  bike: { easy: [65, 95, 125], long: [85, 140, 200], quality: [55, 75, 100] },
  other: { easy: [40, 55, 70], long: [50, 65, 85] },
};
const PHASE_VOLUME = { Base: 0.8, EarlyQ: 0.9, Taper: 0.7 };
const MAX_ZONE_BY_PHASE = { Base: 'M', EarlyQ: 'T', Threshold: 'T', Interval: 'I', Repetition: 'R', RS: 'I', Taper: 'M' };
const MAX_ZONE_BY_LEVEL = ['T', 'I', 'R'];
const ZONES = ['E', 'M', 'T', 'I', 'R'];
const ZONE_RPE = { E: 3, M: 4, T: 5, I: 6, R: 6 };
const CP_RANGES = { E: [55, 70], M: [72, 85], T: [90, 100], I: [103, 110] };
const PROFILES = {
  run: {
    tempo: { zone: 'T', work: [300, 420, 540], recovery: 120, repetitions: [2, 3, 4], fraction: 0.42 },
    interval: { zone: 'I', work: [75, 120, 180], recovery: 120, repetitions: [3, 4, 5], fraction: 0.31 },
    repetition: { zone: 'R', work: [20, 30, 45], recovery: 105, repetitions: [4, 5, 6], fraction: 0.16 },
    fartlek: { short: [35, 50, 60], long: [65, 90, 115], recovery: 75 },
  },
  bike: {
    tempo: { zone: 'T', work: [360, 480, 600], recovery: 180, repetitions: [2, 3, 4], fraction: 0.45 },
    interval: { zone: 'I', work: [90, 150, 210], recovery: 150, repetitions: [3, 4, 5], fraction: 0.31 },
    repetition: { zone: 'I', work: [25, 35, 45], recovery: 120, repetitions: [4, 5, 6], fraction: 0.16 },
    fartlek: { short: [45, 60, 75], long: [75, 105, 135], recovery: 90 },
  },
};

const fail = message => Object.assign(new Error(message), { status: 422 });
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
  && value >= '2000-01-01' && Number.isFinite(Date.parse(`${value}T12:00:00Z`))
  && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
const formatPace = value => `${Math.trunc(value / 60)}:${String(value % 60).padStart(2, '0')}`;
const formatDate = date => date.split('-').reverse().join('/');

function proposalInput(input, today) {
  const { sport, method, minutes, phase = 'Base', date = today } = input ?? {};
  if (!Object.hasOwn(SESSION_GENERATOR_SPORTS, sport)) throw fail('Escolha corrida, ciclismo ou geral.');
  if (!sessionMethodsFor(sport).includes(method)) throw fail('Escolha um tipo de sessão compatível com a modalidade.');
  if (!Object.hasOwn(SESSION_GENERATOR_PHASES, phase)) throw fail('Escolha um período válido da preparação.');
  if (!validDate(date)) throw fail('Informe uma data de referência válida.');
  const minimum = SESSION_MINUTES_BY_METHOD[method];
  if (!Number.isInteger(minutes) || minutes < minimum || minutes > SESSION_MINUTES_RANGE.max) {
    throw fail(`Informe de ${minimum} a ${SESSION_MINUTES_RANGE.max} minutos disponíveis para esse tipo de treino.`);
  }
  return { sport, method, minutes, phase, date };
}

function referenceFor(sport, athleteProfile, metrics, date) {
  const basis = sport === 'run' ? (athleteProfile.runBasis === 'CS' ? 'CS' : 'VDOT')
    : sport === 'bike' ? (athleteProfile.bikeBasis === 'CP' ? 'CP' : 'FTP') : null;
  if (!basis) return { basis: 'PSE' };
  const assessment = metrics[basis];
  try {
    validateMetricValue(basis, assessment?.value);
    if (assessmentStatus(assessment, { now: date, reviewDays: assessment.reviewDays ?? 84 }).status === 'current') {
      return { basis, label: METRIC_INFO[basis].label, value: assessment.value,
        unit: METRIC_INFO[basis].unit, assessedAt: assessment.assessedAt ?? assessment.assessed_at };
    }
  } catch { /* A missing or invalid reference cannot be used for numeric intensity. */ }
  return { basis: 'PSE', unavailableBasis: basis };
}

function intensityResolver(reference, metrics) {
  if (reference.basis === 'PSE') return zone => ({ prescription: 'rpe', intensity: { rpe: ZONE_RPE[zone] } });
  if (['FTP', 'CP'].includes(reference.basis)) {
    const ranges = reference.basis === 'FTP' ? FRIEL_POWER_RANGES : CP_RANGES;
    return zone => {
      const [percentMin, percentMax] = ranges[zone === 'R' ? 'I' : zone];
      return { prescription: 'powerPct', intensity: { basis: reference.basis, percentMin, percentMax } };
    };
  }
  const { zones } = runningTargets(metrics, { basis: reference.basis });
  const paceRange = zone => {
    const fast = Math.ceil(zones[zone].paceSecondsPerKm);
    return [fast, Math.max(fast + 1, Math.ceil(fast * 1.035))];
  };
  // The assessment accepts values broader than meaningful running paces.
  if (ZONES.some(zone => {
    const [fast, slow] = paceRange(zone);
    return fast < METRIC_INFO.LTP.min || slow > METRIC_INFO.LTP.max;
  })) return null;
  return zone => {
    const [fast, slow] = paceRange(zone);
    return { prescription: 'pace', intensity: { paceFast: formatPace(fast), paceSlow: formatPace(slow) } };
  };
}

function cappedZone(zone, sport, phase, level) {
  const index = Math.min(ZONES.indexOf(zone), ZONES.indexOf(MAX_ZONE_BY_PHASE[phase]),
    ZONES.indexOf(MAX_ZONE_BY_LEVEL[level]), sport === 'bike' ? ZONES.indexOf('I') : ZONES.indexOf('R'));
  return ZONES[index];
}

function intervalPlan(method, sport, phase, level, main) {
  const factor = PHASE_VOLUME[phase] ?? 1;
  const rule = PROFILES[sport][method], recovery = rule.recovery;
  if (method === 'fartlek') {
    const short = Math.max(25, Math.round(rule.short[level] * factor));
    const long = Math.max(45, Math.round(rule.long[level] * factor));
    const maxPairs = Math.max(1, Math.floor([2, 3, 4][level] * factor));
    const pairs = Math.min(maxPairs, Math.floor((main + recovery) / (short + long + recovery * 2)),
      Math.floor(main * 0.42 * factor / (short + long)));
    return pairs < 1 ? [] : [
      { work: short, reps: pairs, recovery, lastRecovery: true, zone: cappedZone('T', sport, phase, level) },
      { work: long, reps: pairs, recovery, lastRecovery: false, zone: cappedZone('M', sport, phase, level) },
    ];
  }
  const qualitySeconds = Math.floor(main * rule.fraction * factor);
  const work = Math.min(Math.round(rule.work[level] * factor), Math.floor(qualitySeconds / 2), Math.floor((main - recovery) / 2));
  if (work < (method === 'tempo' ? 90 : method === 'interval' ? 35 : 12)) return [];
  const maxReps = Math.max(2, Math.floor(rule.repetitions[level] * factor));
  const reps = Math.min(maxReps, Math.floor((main + recovery) / (work + recovery)), Math.floor(qualitySeconds / work));
  return reps >= 2 ? [{ work, reps, recovery, lastRecovery: false, zone: cappedZone(rule.zone, sport, phase, level) }] : [];
}

export function generateSessionProposal(input, { athleteProfile = {}, metrics = {}, today = fitnessToday() } = {}) {
  const { sport, method, minutes, phase, date } = proposalInput(input, today);
  const level = Object.hasOwn(LEVELS, athleteProfile.level) ? athleteProfile.level : 'beginner';
  const levelIndex = Object.keys(LEVELS).indexOf(level);
  const quality = method !== 'easy' && method !== 'long';
  const maxMinutes = DURATION_CAPS[sport][quality ? 'quality' : method][levelIndex];
  const taperFactor = phase === 'Taper' ? 0.75 : 1;
  const total = Math.floor(Math.min(minutes, maxMinutes) * taperFactor * 60);
  const warm = Math.max(120, Math.min(720, Math.round(total * (quality ? 0.24 : 0.18))));
  const cool = Math.max(90, Math.min(420, Math.round(total * 0.14)));
  const main = total - warm - cool;
  const intervals = quality ? intervalPlan(method, sport, phase, levelIndex, main) : [];
  if (quality && !intervals.length) throw fail('O tempo disponível não comporta o estímulo e as pausas nesta fase. Aumente o tempo ou escolha um treino leve.');

  const warnings = [];
  if (minutes > maxMinutes) warnings.push(`O nível atual limitou a duração a ${maxMinutes} minutos antes do ajuste de fase.`);
  if (phase === 'Taper') warnings.push('O polimento reduz o tempo total da proposta.');
  if (quality && intervals[0].zone !== (method === 'fartlek' ? 'T' : PROFILES[sport][method].zone)) {
    warnings.push('A intensidade do estímulo respeita o limite da fase e do nível.');
  }
  let reference = referenceFor(sport, athleteProfile, metrics, date);
  let target = intensityResolver(reference, metrics);
  if (!target) {
    warnings.push('O ritmo calculado está fora da faixa usada para gerar sessões. A prévia usa PSE.');
    reference = { basis: 'PSE' };
    target = intensityResolver(reference, metrics);
  }
  if (reference.unavailableBasis) warnings.push(`Sem avaliação vigente de ${METRIC_INFO[reference.unavailableBasis].label} em ${formatDate(date)}. A prévia usa PSE.`);

  const signature = sport === 'run' ? 'estrutura de corrida inspirada em Jack Daniels'
    : sport === 'bike' ? 'estrutura de ciclismo inspirada em Joe Friel' : 'atividade aeróbica geral';
  const basisNote = ['VDOT', 'CS'].includes(reference.basis) ? `Ritmos estimados com ${reference.label} avaliado em ${formatDate(reference.assessedAt)}.`
    : ['FTP', 'CP'].includes(reference.basis) ? `Percentuais da referência de ${reference.label}. Revise a referência antes de aplicar.`
    : 'PSE na escala de 0 a 10.';
  const continuous = (stage, seconds) => ({ stage, kind: 'continuous', work: { value: seconds / 60, unit: 'min' }, ...target('E') });
  const intervalSeconds = intervals.reduce((sum, interval) => sum + interval.work * interval.reps
    + interval.recovery * (interval.lastRecovery ? interval.reps : interval.reps - 1), 0);
  const blocks = [continuous('warmup', warm), ...intervals.map(interval => ({
    stage: 'main', kind: 'interval', reps: interval.reps, lastRecovery: interval.lastRecovery,
    work: { value: interval.work / 60, unit: 'min' }, recovery: { value: interval.recovery / 60, unit: 'min' }, ...target(interval.zone),
  }))];
  if (main > intervalSeconds) blocks.push(continuous('main', main - intervalSeconds));
  blocks.push(continuous('cooldown', cool));

  const session = {
    name: `${SESSION_GENERATOR_SPORTS[sport]} · ${SESSION_METHOD_LABELS[method]}`, sport,
    classification: method === 'long' ? 'L' : quality ? 'Q1' : 'E',
    notes: `Proposta de ${signature}. ${basisNote}${quality ? ' Faça as recuperações em esforço leve.' : ''} Revise a sessão para o atleta.`, blocks,
  };
  const errors = validateSession(session);
  if (errors.length) throw new Error(`O gerador retornou uma sessão inválida (${errors[0].field}).`);
  return { session, type: method, levels: [level], level, phase, date, availableMinutes: minutes,
    actualMinutes: total / 60, reference, methodology: signature, warnings };
}

export function installSessionGenerator(app, { authenticated, csrf, limit, asyncRoute, v2 }) {
  app.post('/api/athletes/:id/session-proposal', authenticated, csrf, limit('session-proposal', 60), asyncRoute(async (req, res) => {
    const athlete = await v2.authorizeAthlete(req, req.params.id, { write: true });
    const today = fitnessToday(), input = proposalInput(req.body, today);
    const metrics = input.sport === 'other' ? {} : await v2.metricsAt(athlete, input.date > today ? today : input.date);
    const proposal = generateSessionProposal(input, { athleteProfile: athlete.profile ?? {}, metrics, today });
    res.json({ proposal });
  }));
}
