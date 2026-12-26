import { isRestorablePlan, validatePlan, validateSession, countEnduranceSessions, MAX_SESSIONS_PER_WEEK } from '../public/validation.mjs';
import { normalizeBlockZoneSnapshot } from '../public/training-zones.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);
const limitedText = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit;
const stages = ['warmup', 'work', 'recovery', 'cooldown'];
const intensityKeys = {
  zone: ['zone'],
  pace: ['paceFast', 'paceSlow'],
  rpe: ['rpe'],
  hr: ['hrMin', 'hrMax'],
  power: ['powerMin','powerMax'],
  powerPct: ['percentMin','percentMax','basis'],
};

function invalid(details) {
  const error = new Error('O planejamento contém campos inválidos. Revise os dados antes de salvar.');
  error.status = 422;
  error.details = details.slice(0, 30);
  throw error;
}

/**
 * Canonical server-side plan boundary. The authoritative athlete name comes
 * from the database; completed is derived from publication, never trusted.
 * Drafts may contain empty weeks. Every existing session must already be valid.
 */
export function normalizeDocument(input, athleteName, { publish = false, releasedWeeks, templateIds = new Set() } = {}) {
  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  const known = templateIds instanceof Set ? templateIds : new Set(templateIds);
  if (!object(input)) invalid([{ field: 'document', message: 'Informe um planejamento em formato JSON.' }]);
  if (!limitedText(athleteName, 100)) invalid([{ field: 'athlete', message: 'O cadastro do atleta precisa de um nome válido.' }]);
  if (input.schema !== 1) add('schema', 'Esta versão do formato de planejamento não é suportada.');
  if (!limitedText(input.name, 100)) add('name', 'Use um nome de 1 a 100 caracteres.');
  if (!Number.isInteger(input.totalWeeks) || input.totalWeeks < 2 || input.totalWeeks > 52) add('totalWeeks', 'Use de 2 a 52 semanas inteiras.');
  if (!Array.isArray(input.mesocycles) || input.mesocycles.length < 1 || input.mesocycles.length > 52) add('mesocycles', 'Use de 1 a 52 mesociclos.');
  if (!object(input.schedule)) add('schedule', 'Informe a programação de todas as semanas.');
  if (input.completed !== undefined && typeof input.completed !== 'boolean') add('completed', 'O campo de revisão precisa ser booleano.');
  if (errors.length) invalid(errors);

  const ids = new Set();
  function checkId(id, field) {
    if (!safeId(id)) add(field, 'Identificador inválido. Use letras, números, hífen ou sublinhado.');
    else if (ids.has(id)) add(field, 'Cada bloco e sessão deve ter um identificador único no plano.');
    else ids.add(id);
  }

  const mesocycles = input.mesocycles.map((block, index) => {
    const path = `mesocycles.${index}`;
    if (!object(block)) {
      add(path, 'Informe a fase e a duração deste mesociclo.');
      return {};
    }
    checkId(block.id, `${path}.id`);
    return { id: block.id, phase: block.phase, weeks: block.weeks };
  });

  const schedule = {};
  for (const key of Object.keys(input.schedule)) {
    const week = Number(key);
    if (!Number.isInteger(week) || week < 1 || week > input.totalWeeks || String(week) !== key) {
      add('schedule', 'A programação contém uma semana fora do período informado.');
    }
  }

  for (let week = 1; week <= input.totalWeeks; week++) {
    const list = input.schedule[week];
    if (!Array.isArray(list) || list.length > MAX_SESSIONS_PER_WEEK) {
      add(`schedule.${week}`, 'Informe uma lista com até 28 sessões nesta semana.');
      continue;
    }
    schedule[week] = list.map((session, index) => {
      const path = `schedule.${week}.${index}`;
      if (!object(session)) {
        add(path, 'Informe uma sessão válida.');
        return {};
      }
      checkId(session.id, `${path}.id`);
      const result = { id: session.id, day: session.day, sport: session.sport, classification: session.classification };
      if (session.time !== undefined) result.time = session.time;
      if (session.combination !== undefined) {
        const c = session.combination;
        if (object(c) && typeof c.name === 'string' && c.name.length > 100) add(`${path}.combination.name`, 'Use um nome de 1 a 100 caracteres para o combinado.');
        result.combination = object(c) ? {id:c.id,name:typeof c.name === 'string' ? c.name.trim() : c.name,order:c.order,transitionMinutes:c.transitionMinutes} : c;
      }
      if (session.templateId !== undefined) {
        if (!safeId(session.templateId) || !known.has(session.templateId)) add(`${path}.templateId`, 'O modelo de sessão não existe nesta biblioteca.');
        result.templateId = session.templateId;
      }
      if (session.custom !== undefined) {
        const custom = session.custom;
        const customErrors = validateSession(custom);
        errors.push(...customErrors.map(item => ({ field: `${path}.custom.${item.field}`, message: item.message })));
        if (!object(custom) || customErrors.length) return result;
        if (!limitedText(custom.name, 100)) add(`${path}.custom.name`, 'Use um nome de 1 a 100 caracteres.');
        if (custom.notes !== undefined && (typeof custom.notes !== 'string' || custom.notes.length > 1200)) add(`${path}.custom.notes`, 'Use até 1.200 caracteres nas orientações.');
        if (custom.sport !== session.sport || custom.classification !== session.classification) add(path, 'A modalidade e a classificação precisam coincidir com a sessão.');
        if(Array.isArray(custom.blocks)) {
          result.custom={name:custom.name.trim(),sport:custom.sport,classification:custom.classification,notes:custom.notes?.trim()||'',blocks:custom.blocks.map(b=>{
            const zoneSnapshot = normalizeBlockZoneSnapshot(b, custom.sport);
            return {
              stage:b.stage,kind:b.kind,...(b.stroke?{stroke:b.stroke}:{}),work:{value:b.work?.value,unit:b.work?.unit},prescription:b.prescription,
              intensity:Object.fromEntries((intensityKeys[b.prescription]||[]).map(k=>[k,b.intensity?.[k]])),
              ...(b.kind==='interval'?{reps:b.reps,lastRecovery:b.lastRecovery,recovery:{value:b.recovery?.value,unit:b.recovery?.unit}}:{}),
              ...(zoneSnapshot ? { zoneSnapshot } : {}),
            };
          })};
          if(custom.sport==='swim' && custom.poolLengthMeters!==undefined)result.custom.poolLengthMeters=custom.poolLengthMeters;
          if(custom.allocationOnly===true)result.custom.allocationOnly=true;
          return result;
        }
        const normalized = {
          name: typeof custom.name === 'string' ? custom.name.trim() : custom.name,
          sport: custom.sport,
          classification: custom.classification,
          prescription: custom.prescription,
          reps: custom.reps,
          lastRecovery: custom.lastRecovery,
          notes: typeof custom.notes === 'string' ? custom.notes.trim() : '',
          intensity: {},
        };
        for (const stage of stages) {
          const part = custom[stage];
          if (object(part)) {
            // This is an input-size/numeric bound, not a training prescription.
            if (typeof part.value !== 'number' || !Number.isFinite(part.value) || part.value > 1_000_000) add(`${path}.custom.${stage}.value`, 'O valor informado excede o limite numérico permitido.');
            normalized[stage] = { value: part.value, unit: part.unit };
          }
        }
        if (object(custom.intensity)) {
          for (const key of intensityKeys[custom.prescription] ?? []) normalized.intensity[key] = custom.intensity[key];
        }
        result.custom = normalized;
      } else if (session.templateId === undefined) add(path, 'Escolha um modelo da biblioteca ou descreva uma sessão manual.');
      else if (session.sport !== 'run') add(`${path}.sport`, 'Os modelos desta biblioteca são de corrida. Para outra modalidade, crie uma sessão manual.');
      return result;
    });
  }
  if (errors.length) invalid(errors);

  const document = {
    schema: 1,
    name: input.name.trim(),
    athlete: athleteName.trim(),
    start: input.start,
    totalWeeks: input.totalWeeks,
    frequency: input.frequency,
    mesocycles,
    schedule,
    completed: publish === true,
    ...(input.weekPhases!==undefined?{weekPhases:input.weekPhases}:{}),
  };
  // Liberação semanal: só existe na publicação. Liberar todas as semanas equivale a não informar.
  if (publish && releasedWeeks !== undefined) {
    if (!Number.isInteger(releasedWeeks) || releasedWeeks < 1 || releasedWeeks > document.totalWeeks) invalid([{ field: 'releasedWeeks', message: 'Escolha liberar de 1 até o total de semanas do plano.' }]);
    if (releasedWeeks < document.totalWeeks) document.releasedWeeks = releasedWeeks;
  }
  const planErrors = validatePlan(document).filter(error => {
    if (publish) return true;
    const match = /^schedule\.([1-9]\d*)$/.exec(error.field);
    return !(match && error.code === 'minimum-endurance-sessions' && countEnduranceSessions(schedule[match[1]]) < 3);
  });
  if (planErrors.length) invalid(planErrors);
  if (!isRestorablePlan(document, known)) invalid([{ field: 'document', message: 'A estrutura do planejamento ou de uma sessão é inválida.' }]);
  return document;
}
