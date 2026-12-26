/** Pure validation shared by Cadencia forms and their automated checks. */
import { normalizeBlockZoneSnapshot } from './training-zones.mjs';

export const PHASES = Object.freeze(['Base', 'EarlyQ', 'Threshold', 'Interval', 'Repetition', 'RS', 'Taper']);

export const MAX_SESSIONS_PER_WEEK = 28;
export const SWIM_STROKES = Object.freeze({
  free:'Livre', crawl:'Crawl', back:'Costas', breast:'Peito', fly:'Borboleta',
  medley:'Medley', drill:'Educativo', kick:'Pernada', pull:'Braçada',
});
const SPORTS = ['run', 'bike', 'swim', 'strength', 'other'];
const COMPLEMENTARY_SPORTS = ['strength', 'other'];
const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);
export const countEnduranceSessions = sessions => Array.isArray(sessions) ? sessions.filter(s => s && ['run', 'bike'].includes(s.sport)).length : 0;
export const isStrengthAllocation = session => session?.custom?.allocationOnly === true;
const ALLOCATION_FIELDS = ['allocationOnly', 'name', 'sport', 'classification', 'blocks', 'notes'];
const UNITS = ['min', 'm', 'km'];
const ZONES = ['E', 'M', 'T', 'I', 'R'];
const CLASSIFICATIONS = ['Q1', 'Q2', 'E', 'L'];
const PRESCRIPTIONS = ['zone', 'pace', 'rpe', 'hr', 'power', 'powerPct'];
const STAGES = ['warmup', 'work', 'recovery', 'cooldown'];
const STAGE_NAMES = { warmup: 'Aquecimento', work: 'Estímulo', recovery: 'Recuperação', cooldown: 'Desaquecimento' };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const integerBetween = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return day <= [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

function paceSeconds(value) {
  if (typeof value !== 'string' || !/^\d{1,2}:[0-5]\d$/.test(value)) return null;
  const [minutes, seconds] = value.split(':').map(Number);
  const pace = minutes * 60 + seconds;
  return pace > 0 ? pace : null;
}

/** Return {field, message} errors without mutating the plan. UI horizon: 2–52 weeks. */
export function validatePlan(plan) {
  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  if (!object(plan)) return [{ field: 'plan', message: 'Informe os dados do planejamento.' }];

  if (!text(plan.name)) add('name', 'Dê um nome ao planejamento.');
  if (!text(plan.athlete)) add('athlete', 'Informe o nome do atleta.');
  if (!validDate(plan.start)) add('start', 'Escolha uma data de início válida.');
  const validWeeks = integerBetween(plan.totalWeeks, 2, 52);
  if (!validWeeks) add('totalWeeks', 'Use de 2 a 52 semanas inteiras.');
  // Liberação semanal: só as semanas 1 a releasedWeeks precisam estar completas para publicar.
  const partialRelease = plan.releasedWeeks !== undefined, released = plan.releasedWeeks;
  if (partialRelease && !(validWeeks && integerBetween(released, 1, plan.totalWeeks))) add('releasedWeeks', 'Escolha liberar de 1 até o total de semanas do plano.');
  if (!integerBetween(plan.frequency, 3, MAX_SESSIONS_PER_WEEK)) add('frequency', 'Escolha de 3 a 28 sessões de corrida ou bicicleta por semana.');

  if (!Array.isArray(plan.mesocycles) || plan.mesocycles.length === 0) {
    add('mesocycles', 'Adicione pelo menos um mesociclo.');
  } else {
    let total = 0;
    let validDurations = true;
    let previous = -1;
    plan.mesocycles.forEach((block, index) => {
      const field = `mesocycles.${index}`;
      if (!object(block)) {
        add(field, 'Informe a fase e a duração deste mesociclo.');
        validDurations = false;
        return;
      }
      const phase = PHASES.indexOf(block.phase);
      if (phase < 0) add(`${field}.phase`, 'Selecione uma fase da biblioteca.');
      else {
        if (phase < previous) add(`${field}.phase`, 'Mantenha a ordem das fases; esta fase vem antes da anterior.');
        previous = phase;
      }
      if (!integerBetween(block.weeks, 1, 52)) {
        add(`${field}.weeks`, 'Use uma duração inteira de 1 a 52 semanas.');
        validDurations = false;
      } else total += block.weeks;
    });
    if (validWeeks && validDurations && total !== plan.totalWeeks) {
      add('mesocycles', `Os mesociclos somam ${total} semanas. Distribua exatamente ${plan.totalWeeks}.`);
    }
  }

  const combinations = new Map();
  if (!object(plan.schedule)) add('schedule', 'Monte a programação semanal.');
  else if (validWeeks) {
    for (const key of Object.keys(plan.schedule)) {
      const week = Number(key);
      if (!integerBetween(week, 1, plan.totalWeeks) || String(week) !== key) {
        add(`schedule.${key}`, 'Esta semana está fora do período do planejamento.');
      }
    }
    for (let week = 1; week <= plan.totalWeeks; week++) {
      const field = `schedule.${week}`;
      const sessions = plan.schedule[week];
      if (!Array.isArray(sessions)) {
        add(field, `Semana ${week}: adicione pelo menos 3 sessões de corrida ou bicicleta.`);
        continue;
      }
      if (sessions.length > MAX_SESSIONS_PER_WEEK) add(`${field}.length`, 'Use até 28 sessões por semana.');
      let count = 0;
      sessions.forEach((session, index) => {
        const path = `${field}.${index}`;
        if (!object(session)) {
          add(path, 'Selecione uma sessão válida.');
          return;
        }
        if (!SPORTS.includes(session.sport)) add(`${path}.sport`, 'Selecione corrida, bicicleta, natação, musculação ou outra atividade.');
        if (['run', 'bike'].includes(session.sport)) count++;
        if (!integerBetween(session.day, 1, 7)) add(`${path}.day`, 'Escolha um dia válido, de segunda a domingo.');
        if (isStrengthAllocation(session) && (session.templateId !== undefined || session.combination !== undefined)) {
          add(path, 'Uma reserva de musculação não pode usar um modelo nem fazer parte de um combinado.');
        }
        if (session.time !== undefined && (typeof session.time !== 'string' || (session.time !== '' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(session.time)))) {
          add(`${path}.time`, 'Informe o horário como HH:MM, entre 00:00 e 23:59, ou deixe vazio.');
        }
        if (session.combination !== undefined) {
          const c = session.combination;
          if (!object(c)) add(`${path}.combination`, 'Informe um combinado válido.');
          else {
            if (!safeId(c.id)) add(`${path}.combination.id`, 'Identificador do combinado inválido.');
            if (!text(c.name) || c.name.length > 100) add(`${path}.combination.name`, 'Use um nome de 1 a 100 caracteres para o combinado.');
            if (!integerBetween(c.order, 1, 10)) add(`${path}.combination.order`, 'Use uma ordem inteira de 1 a 10.');
            if (!finite(c.transitionMinutes) || c.transitionMinutes < 0 || c.transitionMinutes > 120) add(`${path}.combination.transitionMinutes`, 'Use uma transição de 0 a 120 minutos.');
            if (c.order === 1 && c.transitionMinutes !== 0) add(`${path}.combination.transitionMinutes`, 'A primeira etapa não tem transição anterior.');
            if (safeId(c.id)) {
              if (!combinations.has(c.id)) combinations.set(c.id, []);
              combinations.get(c.id).push({week, day: session.day, combination: c, path});
            }
          }
        }
      });
      if (count < 3 && (!partialRelease || week <= released)) errors.push({field, code: 'minimum-endurance-sessions', message: `Semana ${week}: há ${count} sessões de corrida ou bicicleta. Adicione pelo menos 3, somando essas modalidades.`});
    }
  }
  for (const entries of combinations.values()) {
    const first = entries[0], field = `${first.path}.combination`;
    const name = typeof first.combination.name === 'string' ? first.combination.name.trim() : null;
    if (entries.length < 2 || entries.length > 10) add(field, 'Um combinado deve reunir de 2 a 10 etapas.');
    if (entries.some(e => e.week !== first.week || e.day !== first.day)) add(field, 'Todas as etapas do combinado devem estar no mesmo dia e semana.');
    if (entries.some(e => typeof e.combination.name !== 'string' || e.combination.name.trim() !== name)) add(field, 'Use o mesmo nome em todas as etapas do combinado.');
    const orders = entries.map(e => e.combination.order).sort((a, b) => a - b);
    if (orders.some((order, index) => order !== index + 1)) add(field, 'Numere as etapas em sequência, a partir de 1, sem repetição.');
  }
  if (plan.weekPhases !== undefined) {
    if (!object(plan.weekPhases)) add('weekPhases', 'Informe os períodos semanais como um objeto.');
    else for (const [week, phase] of Object.entries(plan.weekPhases)) {
      if (!integerBetween(Number(week), 1, plan.totalWeeks) || String(Number(week)) !== week || !PHASES.includes(phase)) add(`weekPhases.${week}`, 'Escolha uma semana e um período válidos.');
    }
  }
  return errors;
}

/** Validate only the intensity method currently selected by the coach. */
export function validateSession(session) {
  if (object(session) && (session.blocks !== undefined || session.allocationOnly !== undefined)) return validateBlockSession(session);
  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  if (!object(session)) return [{ field: 'session', message: 'Informe os dados da sessão.' }];
  if (!text(session.name)) add('name', 'Dê um nome à sessão.');
  if (!SPORTS.includes(session.sport)) add('sport', 'Selecione corrida, bicicleta, natação, musculação ou outra atividade.');
  if (!CLASSIFICATIONS.includes(session.classification)) add('classification', 'Escolha Q1, Q2, E ou L.');
  if (session.sport === 'swim' && !['pace','hr','rpe'].includes(session.prescription)) add('prescription', 'Para natação, use ritmo por 100 m, FC ou PSE.');
  if (!PRESCRIPTIONS.includes(session.prescription)) add('prescription', 'Escolha a forma de prescrever a intensidade.');
  if (COMPLEMENTARY_SPORTS.includes(session.sport) && !['rpe', 'hr'].includes(session.prescription)) add('prescription', 'Para musculação e outras atividades, use PSE ou frequência cardíaca.');
  if (!integerBetween(session.reps, 1, 100)) add('reps', 'Use de 1 a 100 repetições inteiras.');
  if (typeof session.lastRecovery !== 'boolean') add('lastRecovery', 'Defina se haverá recuperação após a última repetição.');
  if (session.notes !== undefined && typeof session.notes !== 'string') add('notes', 'Escreva as orientações em texto.');

  for (const stage of STAGES) {
    const value = session[stage];
    if (!object(value)) {
      add(stage, `Informe os dados de ${STAGE_NAMES[stage].toLowerCase()}.`);
      continue;
    }
    if (!finite(value.value) || value.value <= 0) add(`${stage}.value`, `${STAGE_NAMES[stage]}: use um valor maior que zero.`);
    if (!UNITS.includes(value.unit)) add(`${stage}.unit`, 'Escolha a unidade: minutos, metros ou quilômetros.');
    if (COMPLEMENTARY_SPORTS.includes(session.sport) && value.unit !== 'min') add(`${stage}.unit`, 'Para musculação e outras atividades, informe duração em minutos.');
  }

  const intensity = object(session.intensity) ? session.intensity : {};
  switch (session.prescription) {
    case 'power': {
      if(session.sport !== 'bike') add('prescription', 'Potência é uma prescrição de ciclismo.');
      if(!finite(intensity.powerMin) || !finite(intensity.powerMax) || intensity.powerMin <= 0 || intensity.powerMax < intensity.powerMin || intensity.powerMax > 3000) add('intensity.powerMax', 'Use uma faixa de potência positiva e crescente, até 3.000 W.');
      break;
    }
    case 'powerPct': {
      if(session.sport !== 'bike') add('prescription', 'Percentual de potência é uma prescrição de ciclismo.');
      if(!['FTP','CP'].includes(intensity.basis)) add('intensity.basis', 'Selecione FTP ou potência crítica.');
      if(!finite(intensity.percentMin) || !finite(intensity.percentMax) || intensity.percentMin <= 0 || intensity.percentMax < intensity.percentMin || intensity.percentMax > 400) add('intensity.percentMax', 'Use uma faixa percentual positiva e crescente, até 400%.');
      break;
    }
    case 'zone':
      if (!ZONES.includes(intensity.zone)) add('intensity.zone', 'Escolha uma zona: E, M, T, I ou R.');
      break;
    case 'pace': {
      if (!['run','swim'].includes(session.sport)) add('prescription', 'Use ritmo para corrida ou natação.');
      const fast = paceSeconds(intensity.paceFast);
      const slow = paceSeconds(intensity.paceSlow);
      if (session.sport==='swim' && fast!==null && slow!==null && (fast<15 || slow>3600)) add('intensity.paceFast','Use de 0:15 a 60:00 por 100 m.');
      if (fast === null) add('intensity.paceFast', 'Use um ritmo positivo em min:ss, como 04:00.');
      if (slow === null) add('intensity.paceSlow', 'Use um ritmo positivo em min:ss, como 04:10.');
      if (fast !== null && slow !== null && fast > slow) add('intensity.paceSlow', 'O ritmo mais lento deve ter um tempo por km maior ou igual ao mais rápido.');
      break;
    }
    case 'rpe':
      if (!finite(intensity.rpe) || intensity.rpe < 0 || intensity.rpe > 10) add('intensity.rpe', 'Use PSE de 0 a 10.');
      break;
    case 'hr': {
      const low = finite(intensity.hrMin) && intensity.hrMin >= 40 && intensity.hrMin <= 230;
      const high = finite(intensity.hrMax) && intensity.hrMax >= 40 && intensity.hrMax <= 230;
      if (!low) add('intensity.hrMin', 'Use frequência cardíaca de 40 a 230 bpm.');
      if (!high) add('intensity.hrMax', 'Use frequência cardíaca de 40 a 230 bpm.');
      if (low && high && intensity.hrMin > intensity.hrMax) add('intensity.hrMax', 'O limite superior deve ser maior ou igual ao inferior.');
      break;
    }
  }
  return errors;
}

/** Add prescribed distance and time separately; tolerate incomplete live drafts. */
/**
 * Cópia publicada de um plano com liberação semanal: as semanas depois de
 * releasedWeeks vão vazias ao atleta. Sem releasedWeeks, todas as semanas são
 * liberadas e o documento volta sem alteração.
 */
export function releasedPlanCopy(document) {
  if (!object(document) || document.releasedWeeks === undefined) return document;
  const schedule = {};
  for (const [week, sessions] of Object.entries(document.schedule || {})) schedule[week] = Number(week) <= document.releasedWeeks ? sessions : [];
  return { ...document, schedule };
}

export function sessionTotals(session) {
  const s = object(session) ? session : {};
  if(Array.isArray(s.blocks)) {
    let distanceM=0,durationMin=0,recoveries=0;
    const add=(part,mult)=>{if(!object(part)||!finite(part.value)||part.value<0)return;if(part.unit==='min')durationMin+=part.value*mult;else if(part.unit==='m')distanceM+=part.value*mult;else if(part.unit==='km')distanceM+=part.value*1000*mult;};
    for(const b of s.blocks){if(!object(b))continue;const reps=b.kind==='interval'&&integerBetween(b.reps,1,100)?b.reps:1;const rec=b.kind==='interval'?Math.max(0,b.lastRecovery===true?reps:reps-1):0;add(b.work,reps);add(b.recovery,rec);recoveries+=rec;}
    return {distanceM,durationMin,recoveries};
  }
  const reps = integerBetween(s.reps, 1, 100) ? s.reps : 0;
  const recoveries = Math.max(0, s.lastRecovery === true ? reps : reps - 1);
  let distanceM = 0;
  let durationMin = 0;
  for (const [stage, multiplier] of [['warmup', 1], ['work', reps], ['recovery', recoveries], ['cooldown', 1]]) {
    const part = s[stage];
    if (!object(part) || !finite(part.value) || part.value <= 0) continue;
    if (part.unit === 'min') durationMin += part.value * multiplier;
    else if (part.unit === 'm') distanceM += part.value * multiplier;
    else if (part.unit === 'km') distanceM += part.value * 1000 * multiplier;
  }
  return { distanceM, durationMin, recoveries };
}

/**
 * Validate an untrusted browser draft before rendering it.
 * knownTemplateIds accepts a Set<string> or string[]. Incomplete weekly arrays
 * are legitimate drafts; malformed data and unknown template references are not.
 */
export function isRestorablePlan(raw, knownTemplateIds) {
  if (!object(raw) || raw.schema !== 1) return false;
  if (!(knownTemplateIds instanceof Set) && !Array.isArray(knownTemplateIds)) return false;
  const known = knownTemplateIds instanceof Set ? knownTemplateIds : new Set(knownTemplateIds);
  if (!text(raw.name) || raw.name.length > 100 || !text(raw.athlete) || raw.athlete.length > 100) return false;
  if (raw.completed !== undefined && typeof raw.completed !== 'boolean') return false;
  if (raw.releasedWeeks !== undefined && !integerBetween(raw.releasedWeeks, 1, raw.totalWeeks)) return false;
  if (!integerBetween(raw.totalWeeks, 2, 52) || !Array.isArray(raw.mesocycles) || !object(raw.schedule)) return false;
  const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(value);
  const ids = new Set();
  const addId = value => {
    if (!safeId(value) || ids.has(value)) return false;
    ids.add(value);
    return true;
  };
  for (const block of raw.mesocycles) {
    if (!object(block) || !addId(block.id)) return false;
  }
  for (const key of Object.keys(raw.schedule)) {
    const week = Number(key);
    if (!integerBetween(week, 1, raw.totalWeeks) || String(week) !== key) return false;
  }
  for (let week = 1; week <= raw.totalWeeks; week++) {
    const sessions = raw.schedule[week];
    if (!Array.isArray(sessions) || sessions.length > MAX_SESSIONS_PER_WEEK) return false;
    for (const session of sessions) {
      if (!object(session) || !addId(session.id) || !CLASSIFICATIONS.includes(session.classification)) return false;
      const hasCustom = session.custom !== undefined;
      if (hasCustom) {
        if (validateSession(session.custom).length > 0) return false;
        if (session.custom.name.length > 100 || (session.custom.notes?.length ?? 0) > 1200) return false;
        if (session.custom.sport !== session.sport || session.custom.classification !== session.classification) return false;
      }
      if (session.templateId !== undefined) {
        if (!safeId(session.templateId) || !known.has(session.templateId)) return false;
      } else if (!hasCustom) return false;
    }
  }
  // Structural checks above exclude missing arrays and out-of-range week keys.
  // The only tolerated validator errors are underfilled, otherwise valid weeks.
  return validatePlan(raw).every(error => {
    const match = /^schedule\.([1-9]\d*)$/.exec(error.field);
    return match !== null && error.code === 'minimum-endurance-sessions' && countEnduranceSessions(raw.schedule[Number(match[1])]) < 3;
  });
}


/** Multiple independently prescribed blocks; supports continuous and interval templates. */
export function validateBlockSession(session) {
  if (!object(session)) return [{field:'session',message:'Informe uma sessão válida.'}];
  const errors=[];
  const add=(field,message)=>errors.push({field,message});
  if(!text(session.name) || session.name.length>100) add('name','Use um nome de 1 a 100 caracteres.');
  if(!SPORTS.includes(session.sport)) add('sport','Selecione corrida, bicicleta, natação, musculação ou outra atividade.');
  if(!CLASSIFICATIONS.includes(session.classification)) add('classification','Escolha Q1, Q2, E ou L.');
  if(session.notes!==undefined && (typeof session.notes!=='string'||session.notes.length>1200)) add('notes','Use até 1.200 caracteres nas orientações.');
  if(session.allocationOnly!==undefined) {
    if(session.allocationOnly!==true||session.sport!=='strength'||session.classification!=='E') add('allocationOnly','A reserva de dia é exclusiva de musculação e usa a classificação E.');
    if(!Array.isArray(session.blocks)||session.blocks.length||Object.keys(session).some(field=>!ALLOCATION_FIELDS.includes(field))) add('blocks','Deixe a reserva de musculação sem prescrição ou blocos de treino.');
    return errors;
  }
  if(session.poolLengthMeters !== undefined && (session.sport !== 'swim' || ![0,20,25,50].includes(session.poolLengthMeters))) {
    add('poolLengthMeters','Escolha uma piscina de 20, 25 ou 50 m ou águas abertas.');
  }
  if(!Array.isArray(session.blocks)||session.blocks.length<1||session.blocks.length>60) {add('blocks','Use de 1 a 60 blocos.');return errors;}
  let hasMain=false,previousStage=-1;
  for(const [index,b] of session.blocks.entries()) {
    const f=`blocks.${index}`;
    if(!object(b)){add(f,'Informe um bloco válido.');continue;}
    const order=['warmup','main','cooldown'].indexOf(b.stage);
    if(order<0)add(`${f}.stage`,'Escolha aquecimento, parte principal ou desaquecimento.');
    else {if(order<previousStage)add(`${f}.stage`,'Mantenha aquecimento, parte principal e desaquecimento nessa ordem.');previousStage=order;}
    hasMain ||= b.stage==='main';
    if(!['continuous','interval'].includes(b.kind))add(`${f}.kind`,'Escolha contínuo ou intervalado.');
    if(!object(b.work)||!finite(b.work.value)||b.work.value<=0||b.work.value>1000000||!UNITS.includes(b.work.unit))add(`${f}.work`,'Defina tempo ou distância positivos para o estímulo.');
    if(COMPLEMENTARY_SPORTS.includes(session.sport) && b.work?.unit !== 'min') add(`${f}.work`, 'Para musculação e outras atividades, informe duração em minutos.');
    if(b.kind==='interval') {
      if(!integerBetween(b.reps,1,100))add(`${f}.reps`,'Use de 1 a 100 repetições inteiras.');
      if(typeof b.lastRecovery!=='boolean')add(`${f}.lastRecovery`,'Informe se há recuperação após a última repetição.');
      if(!object(b.recovery)||!finite(b.recovery.value)||b.recovery.value<0||b.recovery.value>1000000||!UNITS.includes(b.recovery.unit))add(`${f}.recovery`,'Defina recuperação não negativa em tempo ou distância.');
      if(COMPLEMENTARY_SPORTS.includes(session.sport) && b.recovery?.unit !== 'min') add(`${f}.recovery`, 'Para musculação e outras atividades, informe recuperação em minutos.');
    }
    if(b.stroke!==undefined && (session.sport!=='swim'||typeof b.stroke!=='string'||!Object.hasOwn(SWIM_STROKES,b.stroke))){
      add(`${f}.stroke`,'Escolha um estilo de natação válido.');
    }
    if(session.sport==='swim' && finite(session.poolLengthMeters) && session.poolLengthMeters>0){
      for(const key of b.kind==='interval'?['work','recovery']:['work']){
        const item=b[key];
        if(!['m','km'].includes(item?.unit)||!finite(item.value))continue;
        const lengths=item.value*(item.unit==='km'?1000:1)/session.poolLengthMeters;
        if(Math.abs(lengths-Math.round(lengths))>1e-8)add(`${f}.${key}.value`,'A distância deve corresponder a um número inteiro de comprimentos da piscina.');
      }
    }
    const dummy={name:'Bloco',sport:session.sport,classification:session.classification,prescription:b.prescription,intensity:b.intensity,reps:1,lastRecovery:false};
    for(const stage of STAGES)dummy[stage]={value:1,unit:'min'};
    for(const err of validateSession(dummy))if(err.field==='prescription'||err.field.startsWith('intensity'))add(`${f}.${err.field}`,err.message);
    if (b.zoneSnapshot !== undefined) {
      try { normalizeBlockZoneSnapshot(b, session.sport); }
      catch (error) { add(`${f}.zoneSnapshot`, error.message); }
    }
  }
  if(!hasMain)add('blocks','Inclua pelo menos um bloco de parte principal.');
  return errors;
}
