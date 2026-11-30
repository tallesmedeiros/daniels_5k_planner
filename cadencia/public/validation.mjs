/** Pure validation shared by Cadencia forms and their automated checks. */
export const PHASES = Object.freeze(['Base', 'EarlyQ', 'Threshold', 'Interval', 'Repetition', 'RS', 'Taper']);

const SPORTS = ['run', 'bike'];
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
  if (!integerBetween(plan.frequency, 3, 7)) add('frequency', 'Escolha de 3 a 7 sessões por semana.');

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
      const days = new Set();
      let count = 0;
      sessions.forEach((session, index) => {
        const path = `${field}.${index}`;
        if (!object(session)) {
          add(path, 'Selecione uma sessão válida.');
          return;
        }
        if (!SPORTS.includes(session.sport)) add(`${path}.sport`, 'Selecione corrida ou bicicleta.');
        else count++;
        if (!integerBetween(session.day, 1, 7)) add(`${path}.day`, 'Escolha um dia válido, de segunda a domingo.');
        else if (days.has(session.day)) add(`${path}.day`, `Semana ${week}: já existe uma sessão neste dia.`);
        else days.add(session.day);
      });
      if (count < 3) add(field, `Semana ${week}: há ${count} sessões. Adicione pelo menos 3, somando corrida e bicicleta.`);
    }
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
  if (object(session) && session.blocks !== undefined) return validateBlockSession(session);
  const errors = [];
  const add = (field, message) => errors.push({ field, message });
  if (!object(session)) return [{ field: 'session', message: 'Informe os dados da sessão.' }];
  if (!text(session.name)) add('name', 'Dê um nome à sessão.');
  if (!SPORTS.includes(session.sport)) add('sport', 'Selecione corrida ou bicicleta.');
  if (!CLASSIFICATIONS.includes(session.classification)) add('classification', 'Escolha Q1, Q2, E ou L.');
  if (!PRESCRIPTIONS.includes(session.prescription)) add('prescription', 'Escolha a forma de prescrever a intensidade.');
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
      if (session.sport === 'bike') add('prescription', 'Para bicicleta, use zona, PSE ou frequência cardíaca. Ritmo em min/km é destinado à corrida.');
      const fast = paceSeconds(intensity.paceFast);
      const slow = paceSeconds(intensity.paceSlow);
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
    if (!Array.isArray(sessions) || sessions.length > 7) return false;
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
    return match !== null && raw.schedule[Number(match[1])].length < 3;
  });
}


/** Multiple independently prescribed blocks; supports continuous and interval templates. */
export function validateBlockSession(session) {
  if (!object(session)) return [{field:'session',message:'Informe uma sessão válida.'}];
  const errors=[];
  const add=(field,message)=>errors.push({field,message});
  if(!text(session.name) || session.name.length>100) add('name','Use um nome de 1 a 100 caracteres.');
  if(!SPORTS.includes(session.sport)) add('sport','Selecione corrida ou bicicleta.');
  if(!CLASSIFICATIONS.includes(session.classification)) add('classification','Escolha Q1, Q2, E ou L.');
  if(session.notes!==undefined && (typeof session.notes!=='string'||session.notes.length>1200)) add('notes','Use até 1.200 caracteres nas orientações.');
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
    if(b.kind==='interval') {
      if(!integerBetween(b.reps,1,100))add(`${f}.reps`,'Use de 1 a 100 repetições inteiras.');
      if(typeof b.lastRecovery!=='boolean')add(`${f}.lastRecovery`,'Informe se há recuperação após a última repetição.');
      if(!object(b.recovery)||!finite(b.recovery.value)||b.recovery.value<0||b.recovery.value>1000000||!UNITS.includes(b.recovery.unit))add(`${f}.recovery`,'Defina recuperação não negativa em tempo ou distância.');
    }
    const dummy={name:'Bloco',sport:session.sport,classification:session.classification,prescription:b.prescription,intensity:b.intensity,reps:1,lastRecovery:false};
    for(const stage of STAGES)dummy[stage]={value:1,unit:'min'};
    for(const err of validateSession(dummy))if(err.field==='prescription'||err.field.startsWith('intensity'))add(`${f}.${err.field}`,err.message);
  }
  if(!hasMain)add('blocks','Inclua pelo menos um bloco de parte principal.');
  return errors;
}
