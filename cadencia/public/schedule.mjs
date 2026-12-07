import {isStrengthAllocation} from './validation.mjs';

/** Calendar operations preserve stable session ids and independent load records. */
const copy = value => JSON.parse(JSON.stringify(value));

export function enduranceCount(sessions = []) {
  return sessions.filter(s => s.sport === 'run' || s.sport === 'bike').length;
}

/** Keep combined stages together, ordered by their explicit stage number. */
export function sortSessions(sessions = []) {
  const groups = new Map();
  for (const [index, session] of sessions.entries()) {
    const key = session.combination ? `group:${session.combination.id}` : `slot:${session.id}`;
    if (!groups.has(key)) groups.set(key, {index, day:session.day, sessions:[]});
    groups.get(key).sessions.push(session);
  }
  const units = [...groups.values()];
  for (const unit of units) {
    unit.sessions.sort((a,b) => (a.combination?.order || 0) - (b.combination?.order || 0));
    unit.time = unit.sessions[0]?.time || '99:99';
  }
  units.sort((a,b) => a.day - b.day || a.time.localeCompare(b.time) || a.index - b.index);
  return units.flatMap(unit => unit.sessions);
}

/** Detach one stage; dissolve groups with only one remaining stage. */
export function detachCombination(sessions, sessionId) {
  const result = copy(sessions);
  const slot = result.find(s => s.id === sessionId), id = slot?.combination?.id;
  if (!id) return result;
  delete slot.combination;
  const remaining = result.filter(s => s.combination?.id === id).sort((a,b)=>a.combination.order-b.combination.order);
  if (remaining.length < 2) remaining.forEach(s=>delete s.combination);
  else remaining.forEach((s,i)=>{s.combination.order=i+1;if(i===0)s.combination.transitionMinutes=0;});
  return result;
}

export function removeScheduledSession(sessions, sessionId) {
  return detachCombination(sessions,sessionId).filter(s=>s.id!==sessionId);
}

/** Moving any combined stage moves the complete combined workout. */
export function moveScheduledSession(sessions, sessionId, day) {
  if (!Number.isInteger(day) || day < 1 || day > 7) throw Error('Escolha um dia de 1 a 7.');
  const result = copy(sessions), selected = result.find(s=>s.id===sessionId);
  if (!selected) throw Error('Sessão não encontrada.');
  const groupId = selected.combination?.id;
  for (const s of result) if (s.id===sessionId || (groupId && s.combination?.id===groupId)) s.day=day;
  return result;
}

/** Replace one combined workout; other groups cannot be silently appropriated. */
export function applyCombination(sessions, {id, name, stages}) {
  if (!/^[A-Za-z0-9_-]{1,200}$/.test(id || '') || typeof name!=='string' || !name.trim() || name.trim().length>100) throw Error('Dê um nome válido ao treino combinado.');
  if (!Array.isArray(stages) || stages.length<2 || stages.length>10) throw Error('Selecione de 2 a 10 etapas para combinar.');
  const ids = new Set(stages.map(s=>s.id));
  if (ids.size!==stages.length) throw Error('Cada sessão deve aparecer uma única vez no combinado.');
  const result = copy(sessions), selected = stages.map(stage=>result.find(s=>s.id===stage.id));
  if (selected.some(s=>!s) || selected.some(s=>s.day!==selected[0].day)) throw Error('Combine somente sessões do mesmo dia.');
  if (selected.some(isStrengthAllocation)) throw Error('Uma reserva de musculação não pode fazer parte de um combinado.');
  if (selected.some(s=>s.combination && s.combination.id!==id)) throw Error('Retire a sessão de seu combinado atual antes de incluí-la em outro.');
  if (stages.some(s=>!Number.isFinite(s.transitionMinutes) || s.transitionMinutes<0 || s.transitionMinutes>120)) throw Error('Use transições de 0 a 120 minutos.');
  for (const s of result) if (s.combination?.id===id) delete s.combination;
  selected.forEach((s,i)=>{s.combination={id,name:name.trim(),order:i+1,transitionMinutes:i===0?0:stages[i].transitionMinutes};});
  return result;
}

export function dissolveCombination(sessions,id) {
  return copy(sessions).map(s=>{if(s.combination?.id===id)delete s.combination;return s;});
}
