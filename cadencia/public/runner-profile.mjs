// Runner profile: categories, restrictions and the planning heuristics they
// select. Shared by the server (validation, week generator) and the browser
// (forms and explanations). Everything here is pure and deterministic.
//
// The language model only *suggests* restrictions read from the athlete's own
// text. The category becomes effective after the coach (or a self-coached
// athlete) confirms it, and the numbers below are Cadencia's conservative
// starting points, not clinical thresholds or a validated injury model.

export const RUNNER_PROFILE_VERSION = 'runner-profile-v1';

export const LEVELS = Object.freeze({ beginner: 'Iniciante', intermediate: 'Intermediário', advanced: 'Alto rendimento' });

export const RUNNER_CATEGORIES = Object.freeze({
  beginner_unrestricted: { label: 'Iniciante sem limitações', level: 'beginner', restricted: false },
  beginner_restricted: { label: 'Iniciante com restrições', level: 'beginner', restricted: true },
  intermediate_unrestricted: { label: 'Intermediário sem limitações', level: 'intermediate', restricted: false },
  intermediate_restricted: { label: 'Intermediário com restrições', level: 'intermediate', restricted: true },
  advanced_unrestricted: { label: 'Alto rendimento sem limitações', level: 'advanced', restricted: false },
  advanced_restricted: { label: 'Alto rendimento com restrições', level: 'advanced', restricted: true },
  medical_clearance: { label: 'Requer liberação médica', level: null, restricted: true },
});

export const RESTRICTION_TYPES = Object.freeze({
  musculoskeletal: 'Lesão musculoesquelética (atual ou recorrente)',
  medical_condition: 'Condição médica',
  medication: 'Medicação com efeito no treino',
  sleep: 'Sono insuficiente',
  stress: 'Estresse alto',
  time_constraints: 'Pouco tempo ou rotina irregular',
});

export const SEVERITIES = Object.freeze({ low: 'Leve', moderate: 'Moderada', high: 'Alta' });

/** Low-impact aerobic options that keep some specificity for running. */
export const CROSS_TRAINING_MODES = Object.freeze({
  bike: { label: 'Bicicleta', sport: 'bike' },
  spinning: { label: 'Spinning (bicicleta indoor)', sport: 'bike' },
  elliptical: { label: 'Elíptico', sport: 'other' },
  deep_water_running: { label: 'Corrida em piscina funda (deep water running)', sport: 'other' },
  rowing: { label: 'Remo ergômetro', sport: 'other' },
});

/**
 * The knobs the week generator reads. `min`/`max` bound both the defaults and
 * the coach's calibration; `null` in `maxRunSessions`/`recoveryEveryWeeks`
 * means "no extra limit".
 */
export const HEURISTICS = Object.freeze({
  volumePercent: { label: 'Volume da semana', unit: '% da referência', min: 50, max: 100, step: 5,
    help: 'Multiplica o volume que o gerador calcularia. 100% não reduz nada.' },
  growthPercent: { label: 'Aumento máximo de volume por semana', unit: '%', min: 0, max: 10, step: 0.5,
    help: 'Teto da progressão nas fases preparatórias. 0 mantém o volume.' },
  qualitySessions: { label: 'Sessões de qualidade por semana', unit: 'sessões', min: 0, max: 1, step: 1,
    help: 'O gerador cria no máximo uma sessão de qualidade; 0 deixa a semana só com treinos leves.' },
  maxRunSessions: { label: 'Corridas por semana (teto)', unit: 'sessões', min: 1, max: 6, step: 1, nullable: true,
    help: 'Corridas acima do teto viram aeróbio de baixo impacto. Vazio: só a disponibilidade limita.' },
  minFreeDays: { label: 'Dias livres por semana', unit: 'dias', min: 1, max: 3, step: 1,
    help: 'Dias sem nenhuma sessão gerada.' },
  recoveryEveryWeeks: { label: 'Semana de recuperação a cada', unit: 'semanas', min: 2, max: 6, step: 1, nullable: true,
    help: 'Nessas semanas do plano o volume cai e não há qualidade. Vazio: segue só as fases do plano.' },
  recoveryVolumePercent: { label: 'Volume da semana de recuperação', unit: '% da referência', min: 50, max: 90, step: 5,
    help: 'Usado apenas nas semanas de recuperação.' },
  crossTrainingModes: { label: 'Substitutos de baixo impacto', unit: 'em ordem de preferência', list: true,
    help: 'A primeira opção substitui as corridas acima do teto. Bicicleta e spinning contam para a regra de publicação; elíptico e as demais não.' },
  avoidHeartRate: { label: 'Não controlar a intensidade pela FC', unit: '', boolean: true,
    help: 'Para medicação que altera a frequência cardíaca, como betabloqueadores. A orientação passa a ser PSE, ritmo ou potência.' },
});

export const BASE_HEURISTICS = Object.freeze({
  volumePercent: 100, growthPercent: 5, qualitySessions: 1, maxRunSessions: null, minFreeDays: 1,
  recoveryEveryWeeks: null, recoveryVolumePercent: 70, crossTrainingModes: [], avoidHeartRate: false,
});

const LOW_IMPACT = ['bike', 'spinning', 'elliptical', 'deep_water_running'];

/** Starting points per restriction and severity. Omitted keys keep the base value. */
export const RESTRICTION_HEURISTICS = Object.freeze({
  musculoskeletal: {
    low: { growthPercent: 2.5 },
    moderate: { growthPercent: 2.5, maxRunSessions: 3, crossTrainingModes: LOW_IMPACT },
    high: { volumePercent: 90, growthPercent: 0, qualitySessions: 0, maxRunSessions: 2, crossTrainingModes: LOW_IMPACT },
  },
  medical_condition: {
    low: { growthPercent: 2.5 },
    moderate: { volumePercent: 90, growthPercent: 2.5 },
    high: { volumePercent: 80, growthPercent: 0, qualitySessions: 0 },
  },
  medication: { low: {}, moderate: { growthPercent: 2.5 }, high: { growthPercent: 0, qualitySessions: 0 } },
  sleep: {
    low: {},
    moderate: { volumePercent: 95, recoveryEveryWeeks: 4 },
    high: { volumePercent: 90, qualitySessions: 0, minFreeDays: 2, recoveryEveryWeeks: 3 },
  },
  stress: {
    low: {},
    moderate: { volumePercent: 95, recoveryEveryWeeks: 4 },
    high: { volumePercent: 90, qualitySessions: 0, minFreeDays: 2, recoveryEveryWeeks: 3 },
  },
  time_constraints: { low: {}, moderate: { growthPercent: 2.5 }, high: { growthPercent: 2.5, minFreeDays: 2 } },
});

/** Until a physician clears the athlete, only easy sessions and no progression. */
export const MEDICAL_CLEARANCE_HEURISTICS = Object.freeze({ growthPercent: 0, qualitySessions: 0 });

const MAX_RESTRICTIONS = 12;
const TEXT_LIMIT = 400;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cleanText = (value, limit = TEXT_LIMIT) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, limit) : '';
const fail = (message, details) => Object.assign(Error(message), { status: 422, ...(details ? { details } : {}) });

export function categoryFor({ level, restrictions = [], medicalClearanceRequired = false } = {}) {
  if (medicalClearanceRequired) return 'medical_clearance';
  const known = Object.hasOwn(LEVELS, level) ? level : 'beginner';
  return `${known}_${restrictions.length ? 'restricted' : 'unrestricted'}`;
}

export const levelOfCategory = category => RUNNER_CATEGORIES[category]?.level ?? null;

/** Lower-case, accent-free and single-spaced, so quotes match despite formatting. */
export function normalizeForMatch(text) {
  return String(text ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[“”«»"]/g, '"').replace(/\s+/g, ' ').trim();
}

/** An evidence quote is kept only if it really occurs in the athlete's text. */
export function verifiedEvidence(evidence, narrative) {
  const quote = cleanText(evidence, 300);
  if (!quote) return null;
  return normalizeForMatch(narrative).includes(normalizeForMatch(quote)) ? quote : null;
}

function restrictionEntry(raw, narrative, { requireEvidence = false } = {}) {
  if (!object(raw) || !Object.hasOwn(RESTRICTION_TYPES, raw.type) || !Object.hasOwn(SEVERITIES, raw.severity)) return null;
  const evidence = raw.evidence === undefined || raw.evidence === null ? null : verifiedEvidence(raw.evidence, narrative);
  if (requireEvidence && !evidence) return null;
  return {
    type: raw.type, severity: raw.severity, summary: cleanText(raw.summary) || RESTRICTION_TYPES[raw.type],
    evidence, ...(raw.type === 'medication' ? { heartRateAffected: raw.heartRateAffected === true } : {}),
  };
}

/** Reduces duplicates to the most severe entry of each type, keeping order of first appearance. */
function mergeByType(entries) {
  const rank = { low: 0, moderate: 1, high: 2 }, byType = new Map();
  for (const entry of entries) {
    const current = byType.get(entry.type);
    if (!current) { byType.set(entry.type, entry); continue; }
    const stronger = rank[entry.severity] > rank[current.severity] ? entry : current;
    byType.set(entry.type, { ...stronger, evidence: stronger.evidence ?? current.evidence,
      ...(entry.type === 'medication' ? { heartRateAffected: current.heartRateAffected || entry.heartRateAffected } : {}) });
  }
  return [...byType.values()];
}

/**
 * Normalises the model's answer. Restrictions whose quote is not found in the
 * text are discarded, so an invented finding never reaches the coach as fact.
 */
export function normalizeClassification(raw, narrative, { level } = {}) {
  if (!object(raw)) throw fail('A análise automática não devolveu um resultado válido.');
  const candidates = Array.isArray(raw.restrictions) ? raw.restrictions.slice(0, MAX_RESTRICTIONS * 2) : [];
  const accepted = candidates.map(item => restrictionEntry(item, narrative, { requireEvidence: true })).filter(Boolean);
  const discarded = candidates.length - accepted.length;
  const restrictions = mergeByType(accepted).slice(0, MAX_RESTRICTIONS);
  const clearance = object(raw.medicalClearance) ? raw.medicalClearance : {};
  const reasons = (Array.isArray(clearance.reasons) ? clearance.reasons : []).map(item => cleanText(item, 200)).filter(Boolean).slice(0, 6);
  const medicalClearanceRequired = clearance.required === true;
  return {
    category: categoryFor({ level, restrictions, medicalClearanceRequired }), restrictions,
    medicalClearance: { required: medicalClearanceRequired, reasons },
    summary: cleanText(raw.summary, 600), insufficientInformation: raw.insufficientInformation === true,
    discardedWithoutEvidence: discarded,
  };
}

/** Validates the coach's (or self-coached athlete's) final decision. */
export function normalizeConfirmation(body, narrative) {
  if (!object(body) || !Object.hasOwn(RUNNER_CATEGORIES, body.category)) throw fail('Escolha uma das categorias de corredor.');
  if (!Array.isArray(body.restrictions) || body.restrictions.length > MAX_RESTRICTIONS) throw fail('Informe até 12 restrições.');
  const entries = body.restrictions.map(item => restrictionEntry(item, narrative));
  if (entries.some(item => !item)) throw fail('Cada restrição precisa de um tipo e de uma gravidade válidos.');
  const restrictions = mergeByType(entries);
  const restricted = RUNNER_CATEGORIES[body.category].restricted;
  if (body.category !== 'medical_clearance' && restricted !== restrictions.length > 0) {
    throw fail(restricted ? 'Uma categoria "com restrições" precisa de pelo menos uma restrição marcada.' : 'Uma categoria "sem limitações" não pode ter restrições marcadas.');
  }
  return { category: body.category, restrictions };
}

export function normalizeCalibration(body) {
  if (!object(body)) throw fail('Informe a calibração das heurísticas.');
  const result = {}, errors = [];
  for (const [key, value] of Object.entries(body)) {
    const spec = HEURISTICS[key];
    if (!spec) { errors.push({ field: key, message: 'Campo de calibração desconhecido.' }); continue; }
    if (value === null || value === undefined) continue; // null: keep the default from the profile
    if (spec.list) {
      if (!Array.isArray(value) || value.length > 5 || value.some(mode => !Object.hasOwn(CROSS_TRAINING_MODES, mode)) || new Set(value).size !== value.length) errors.push({ field: key, message: 'Escolha substitutos válidos, sem repetir.' });
      else result[key] = [...value];
    } else if (spec.boolean) {
      if (typeof value !== 'boolean') errors.push({ field: key, message: 'Use sim ou não.' });
      else result[key] = value;
    } else if (value === 'none' && spec.nullable) {
      result[key] = 'none'; // explicit "no limit", distinct from "use the default"
    } else if (typeof value !== 'number' || !Number.isFinite(value) || value < spec.min || value > spec.max || Math.abs(value / spec.step - Math.round(value / spec.step)) > 1e-9) {
      errors.push({ field: key, message: `${spec.label}: use de ${spec.min} a ${spec.max}, em passos de ${spec.step}.` });
    } else result[key] = value;
  }
  if (errors.length) throw fail('Revise a calibração.', errors);
  return result;
}

/**
 * Combines the defaults of every confirmed restriction, choosing the most
 * conservative value for each knob, then applies the coach's calibration.
 * Returns the values, where each one came from, and which were overridden.
 */
export function effectiveHeuristics({ category, restrictions = [], calibration = {} } = {}) {
  const values = { ...BASE_HEURISTICS, crossTrainingModes: [] }, sources = Object.fromEntries(Object.keys(values).map(key => [key, 'base']));
  const apply = (partial, source) => {
    for (const [key, value] of Object.entries(partial)) {
      const current = values[key];
      let next = current;
      if (key === 'crossTrainingModes') next = [...new Set([...current, ...value])];
      else if (key === 'avoidHeartRate') next = current || value;
      else if (key === 'minFreeDays') next = Math.max(current, value);
      else if (key === 'maxRunSessions' || key === 'recoveryEveryWeeks') next = current === null ? value : Math.min(current, value);
      else next = Math.min(current, value);
      if (JSON.stringify(next) !== JSON.stringify(current)) { values[key] = next; sources[key] = source; }
    }
  };
  for (const item of restrictions) {
    apply(RESTRICTION_HEURISTICS[item.type]?.[item.severity] ?? {}, item.type);
    if (item.type === 'medication' && item.heartRateAffected) apply({ avoidHeartRate: true }, 'medication');
  }
  if (category === 'medical_clearance') apply(MEDICAL_CLEARANCE_HEURISTICS, 'medical_clearance');
  const defaults = structuredClone(values), defaultSources = { ...sources }, overridden = [];
  for (const [key, value] of Object.entries(object(calibration) ? calibration : {})) {
    if (!Object.hasOwn(HEURISTICS, key) || value === null || value === undefined) continue;
    values[key] = value === 'none' ? null : structuredClone(value);
    sources[key] = 'coach';
    overridden.push(key);
  }
  return { values, defaults, sources, defaultSources, overridden };
}

/**
 * Words that usually call for medical evaluation before intensity. Used only
 * to warn the coach when the model did not flag clearance: a match can be a
 * negation ("nunca tive dor no peito"), so it never decides on its own.
 */
const ATTENTION_TERMS = [
  ['dor no peito', 'dor no peito'], ['dor toracica', 'dor torácica'], ['desmai', 'desmaio'], ['sincope', 'síncope'],
  ['arritmia', 'arritmia'], ['taquicardia', 'taquicardia'], ['palpitac', 'palpitações'], ['infarto', 'infarto'],
  ['cardiopat', 'cardiopatia'], ['marcapasso', 'marcapasso'], ['sopro no coracao', 'sopro no coração'],
  ['pressao alta', 'pressão alta'], ['hipertens', 'hipertensão'], ['diabet', 'diabetes'], ['insulina', 'insulina'],
  ['gravid', 'gravidez'], ['gestant', 'gestação'], ['convuls', 'convulsão'], ['epileps', 'epilepsia'],
  ['falta de ar', 'falta de ar'], ['asma', 'asma'], ['cirurgia', 'cirurgia'], ['fratura', 'fratura'], ['avc', 'AVC'],
];

export function attentionTerms(narrative) {
  const text = ` ${normalizeForMatch(narrative)} `;
  return [...new Set(ATTENTION_TERMS.filter(([needle]) => needle === 'avc' ? /[^a-z]avc[^a-z]/.test(text) : text.includes(needle)).map(([, label]) => label))];
}

export function describeHeuristic(key, value) {
  const spec = HEURISTICS[key];
  if (!spec) return '';
  if (spec.list) return value.length ? value.map(mode => CROSS_TRAINING_MODES[mode]?.label ?? mode).join(', ') : 'Nenhum';
  if (spec.boolean) return value ? 'Sim' : 'Não';
  if (value === null) return 'Sem limite';
  // Counted units read in the singular for one: "1 sessão", "1 dia".
  const unit = value === 1 ? ({ sessões: 'sessão', dias: 'dia', semanas: 'semana' }[spec.unit] ?? spec.unit) : spec.unit;
  return `${String(value).replace('.', ',')} ${unit}`.trim();
}
