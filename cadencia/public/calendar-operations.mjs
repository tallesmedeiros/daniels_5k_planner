import {isStrengthAllocation, MAX_SESSIONS_PER_WEEK, validateSession} from './validation.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);
const dayIsValid = day => Number.isInteger(day) && day >= 1 && day <= 7;
const clone = value => JSON.parse(JSON.stringify(value));
const intensityKeys = {
  zone:['zone'], pace:['paceFast','paceSlow'], rpe:['rpe'], hr:['hrMin','hrMax'],
  power:['powerMin','powerMax'], powerPct:['percentMin','percentMax','basis'],
};

/** Validate the calendar boundary, including IDs outside the affected week. */
function calendarIds(document) {
  if (!object(document) || !Number.isInteger(document.totalWeeks) || document.totalWeeks < 2 || document.totalWeeks > 52 || !object(document.schedule)) {
    throw Error('O planejamento precisa de uma programação válida de 2 a 52 semanas.');
  }
  const ids = new Set();
  const addId = id => {
    if (!safeId(id) || ids.has(id)) throw Error('Cada mesociclo e sessão precisa de um identificador válido e único.');
    ids.add(id);
  };
  if (document.mesocycles !== undefined && !Array.isArray(document.mesocycles)) throw Error('Os mesociclos do planejamento são inválidos.');
  for (const block of document.mesocycles || []) addId(block?.id);
  for (const key of Object.keys(document.schedule)) {
    if (String(Number(key)) !== key || !Number.isInteger(Number(key)) || Number(key) < 1 || Number(key) > document.totalWeeks) {
      throw Error('A semana está fora do período do planejamento.');
    }
  }
  for (let week = 1; week <= document.totalWeeks; week++) {
    const sessions = document.schedule[week];
    if (!Array.isArray(sessions)) throw Error('A programação da semana não foi encontrada.');
    if (sessions.length > MAX_SESSIONS_PER_WEEK) throw Error('Use até 28 sessões por semana.');
    for (const session of sessions) {
      if (!object(session)) throw Error('Sessão inválida no calendário.');
      addId(session.id);
      if (!dayIsValid(session.day)) throw Error('Escolha um dia de 1 a 7.');
    }
  }
  return ids;
}

function requireWeek(document, week) {
  if (!Number.isInteger(week) || week < 1 || week > document.totalWeeks) throw Error('A semana está fora do período do planejamento.');
}

function requireDay(day) {
  if (!dayIsValid(day)) throw Error('Escolha um dia de 1 a 7.');
}

/** Reject broken groups instead of moving only some of their stages. */
function movementGroup(document, sourceWeek, selected) {
  if (selected.combination === undefined) return [selected];
  const combination = selected.combination;
  if (!object(combination) || !safeId(combination.id)) throw Error('O treino combinado possui um vínculo inválido.');
  const entries = Object.entries(document.schedule).flatMap(([week, sessions]) => sessions
    .filter(session => session.combination?.id === combination.id)
    .map(session => ({week:Number(week), session})));
  if (entries.some(({session}) => isStrengthAllocation(session))) throw Error('Uma reserva de musculação não pode fazer parte de um combinado.');
  if (entries.length < 2 || entries.length > 10 || entries.some(({week, session}) => week !== sourceWeek || session.day !== selected.day)) {
    throw Error('Todas as etapas do combinado devem estar no mesmo dia e semana.');
  }
  const sessions = entries.map(entry => entry.session).sort((a,b) => a.combination.order - b.combination.order);
  if (typeof combination.name !== 'string' || !combination.name.trim() || combination.name.length > 100 || sessions.some((session,index) => {
    const current = session.combination;
    return typeof current.name !== 'string' || current.name.trim() !== combination.name.trim() || current.order !== index + 1 ||
      !Number.isFinite(current.transitionMinutes) || current.transitionMinutes < 0 || current.transitionMinutes > 120 ||
      (index === 0 && current.transitionMinutes !== 0);
  })) throw Error('Revise a ordem e as transições das etapas do combinado antes de movê-lo.');
  return sessions;
}

/** Move stable session IDs; an entire combined workout always moves atomically. */
export function moveCalendarSession(document, {sourceWeek, sessionId, targetWeek, targetDay} = {}) {
  calendarIds(document);
  requireWeek(document, sourceWeek);
  requireWeek(document, targetWeek);
  requireDay(targetDay);
  if (!safeId(sessionId)) throw Error('Identificador da sessão inválido.');
  const selected = document.schedule[sourceWeek].find(session => session.id === sessionId);
  if (!selected) throw Error('Sessão não encontrada na semana de origem.');
  const group = movementGroup(document, sourceWeek, selected);
  const movedIds = group.map(session => session.id);
  if (sourceWeek === targetWeek && selected.day === targetDay) return {document, movedIds, changed:false};
  if (sourceWeek !== targetWeek && document.schedule[targetWeek].length + group.length > MAX_SESSIONS_PER_WEEK) {
    throw Error('A semana de destino excederia o limite de 28 sessões.');
  }
  const result = clone(document), moving = new Set(movedIds);
  if (sourceWeek === targetWeek) {
    for (const session of result.schedule[sourceWeek]) if (moving.has(session.id)) session.day = targetDay;
  } else {
    result.schedule[sourceWeek] = result.schedule[sourceWeek].filter(session => !moving.has(session.id));
    result.schedule[targetWeek].push(...group.map(session => ({...clone(session), day:targetDay})));
  }
  return {document:result, movedIds, changed:true};
}

const partSnapshot = part => ({value:part.value, unit:part.unit});
const intensitySnapshot = (prescription, intensity) => Object.fromEntries(intensityKeys[prescription].map(key => [key,intensity[key]]));

/** Whitelist prescription fields at every level so execution data cannot leak into a copy. */
function prescriptionSnapshot(session) {
  if (!object(session) || !['run','bike','swim','strength','other'].includes(session.sport) || !['Q1','Q2','E','L'].includes(session.classification)) {
    throw Error('Selecione uma sessão válida para copiar.');
  }
  if (isStrengthAllocation(session) && (session.templateId !== undefined || session.combination !== undefined)) {
    throw Error('Uma reserva de musculação não pode usar um modelo nem fazer parte de um combinado.');
  }
  const snapshot = {sport:session.sport, classification:session.classification};
  if (session.time !== undefined) {
    if (typeof session.time !== 'string' || (session.time !== '' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(session.time))) throw Error('O horário da sessão é inválido.');
    snapshot.time = session.time;
  }
  if (session.templateId !== undefined) {
    if (!safeId(session.templateId)) throw Error('O modelo da sessão possui um identificador inválido.');
    snapshot.templateId = session.templateId;
  }
  if (session.custom !== undefined) {
    const custom = session.custom;
    if (validateSession(custom).length || custom.name.length > 100 || (custom.notes?.length || 0) > 1200 || custom.sport !== session.sport || custom.classification !== session.classification) {
      throw Error('Revise a prescrição da sessão antes de copiá-la.');
    }
    snapshot.custom = {name:custom.name, sport:custom.sport, classification:custom.classification, notes:custom.notes || ''};
    if (Array.isArray(custom.blocks)) {
      if (custom.sport === 'swim' && custom.poolLengthMeters !== undefined) snapshot.custom.poolLengthMeters = custom.poolLengthMeters;
      if (isStrengthAllocation(session)) snapshot.custom.allocationOnly = true;
      snapshot.custom.blocks = custom.blocks.map(block => ({
        stage:block.stage, kind:block.kind, ...(block.stroke?{stroke:block.stroke}:{}), work:partSnapshot(block.work),
        prescription:block.prescription, intensity:intensitySnapshot(block.prescription, block.intensity),
        ...(block.kind === 'interval' ? {reps:block.reps, lastRecovery:block.lastRecovery, recovery:partSnapshot(block.recovery)} : {}),
      }));
    } else {
      Object.assign(snapshot.custom, {prescription:custom.prescription, reps:custom.reps, lastRecovery:custom.lastRecovery, intensity:intensitySnapshot(custom.prescription, custom.intensity)});
      for (const stage of ['warmup','work','recovery','cooldown']) snapshot.custom[stage] = partSnapshot(custom[stage]);
    }
  } else if (session.templateId === undefined || session.sport !== 'run') {
    throw Error('A sessão precisa de uma prescrição manual ou de um modelo de corrida.');
  }
  return snapshot;
}

/** Copy one stage as an independent prescription, never its identity or history. */
export function copyCalendarSession(session) {
  if (!safeId(session?.id)) throw Error('Identificador da sessão inválido.');
  requireDay(session.day);
  return prescriptionSnapshot(session);
}

/** Each paste allocates a fresh identity, including repeated pastes of one snapshot. */
export function pasteCalendarSession(document, {snapshot, targetWeek, targetDay, idFactory = () => globalThis.crypto.randomUUID()} = {}) {
  const ids = calendarIds(document);
  requireWeek(document, targetWeek);
  requireDay(targetDay);
  if (document.schedule[targetWeek].length >= MAX_SESSIONS_PER_WEEK) throw Error('A semana de destino já possui o limite de 28 sessões.');
  const prescription = prescriptionSnapshot(snapshot);
  if (typeof idFactory !== 'function') throw Error('Não foi possível gerar o identificador da nova sessão.');
  const sessionId = idFactory();
  if (!safeId(sessionId) || ids.has(sessionId)) throw Error('A nova sessão precisa de um identificador válido e único.');
  const result = clone(document);
  result.schedule[targetWeek].push({id:sessionId, day:targetDay, ...prescription});
  return {document:result, sessionId};
}
