import {estimatePlannedTss,buildTrainingSeries} from '../public/training-load.mjs';
import {assessmentStatus,estimateSessionLoad,rawBlocks} from '../public/fitness.mjs';
import {validateSession} from '../public/validation.mjs';
import {FRIEL_POWER_RANGES} from '../public/session-methods.mjs';
import {BASE_HEURISTICS,CROSS_TRAINING_MODES} from '../public/runner-profile.mjs';

/** Explicit product heuristics, not clinical thresholds or a validated injury model. */
export const WEEK_PLANNER_POLICY=Object.freeze({
  version:'assisted-week-v1',historyDays:42,referenceWeeks:4,minimumCompleteActiveWeeks:2,
  minimumActivitiesPerReferenceWeek:2,maximumSessionsPerSport:6,maximumSessionsPerDay:2,
  maximumQualitySessions:1,minimumFreeDays:1,recentLoadRatioForReduction:1.2,
  recentLoadReduction:0.9,feedbackReduction:0.85,recordingGapReduction:0.75,taperVolumeFactor:0.7,
  discomfortForManualReview:5,repeatedDiscomfortForManualReview:3,
});
const DAY=86400000,SPORTS=['run','bike','strength'];
const SPORT_NAMES={run:'corrida',bike:'ciclismo',strength:'musculação'};
const PHASE_NAMES={Base:'Base aeróbica',EarlyQ:'Introdução à qualidade',Threshold:'Limiar',Interval:'Intervalados',Repetition:'Repetições',RS:'Específico',Taper:'Polimento'};
// Cadencia's conservative starting doses. The phase and method guide the
// structure; these minutes are not prescribed values from Daniels or Friel.
const STARTER={
  beginner:{run:{count:3,minutes:20},bike:{count:2,minutes:30}},
  intermediate:{run:{count:4,minutes:25},bike:{count:3,minutes:40}},
  advanced:{run:{count:4,minutes:30},bike:{count:3,minutes:45}},
};
const METHODS={run:'Jack Daniels',bike:'Joe Friel'};
const BUILD_PHASES=['EarlyQ','Threshold','Interval','Repetition','RS'];
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const round=(value,digits=2)=>Math.round(value*10**digits)/10**digits;
const median=values=>{if(!values.length)return null;const a=[...values].sort((a,b)=>a-b),i=Math.floor(a.length/2);return a.length%2?a[i]:(a[i-1]+a[i])/2;};
const sum=values=>values.reduce((a,b)=>a+b,0);
const unique=values=>[...new Set(values)];
const isoDate=value=>value instanceof Date?`${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`:String(value??'').slice(0,10);
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(`${value}T12:00:00Z`))&&new Date(`${value}T12:00:00Z`).toISOString().slice(0,10)===value;
const shift=(day,count)=>new Date(Date.parse(`${day}T12:00:00Z`)+count*DAY).toISOString().slice(0,10);
const distance=(a,b)=>Math.round((Date.parse(`${a}T12:00:00Z`)-Date.parse(`${b}T12:00:00Z`))/DAY);
const weekday=date=>(new Date(`${date}T12:00:00Z`).getUTCDay()+6)%7+1;
const fail=message=>{throw Object.assign(Error(message),{status:422});};
const phaseAt=(document,week)=>{if(document.weekPhases?.[week])return document.weekPhases[week];let end=0;for(const block of document.mesocycles||[]){end+=block.weeks;if(week<=end)return block.phase;}return 'Base';};
const usableLoad=row=>row.load?.available===true&&finite(row.load.points)&&row.load.points>=0&&String(row.load.method||'').startsWith('tss-');
const methodKey=row=>usableLoad(row)?[row.load.method,row.load.basis,row.load.referenceValue??null].join('|'):null;
const duration=row=>row.input.durationSeconds/60;
const loadSummary=rows=>({knownTss:round(sum(rows.filter(usableLoad).map(row=>row.load.points))),tss:rows.length&&rows.every(usableLoad)?round(sum(rows.map(row=>row.load.points))):null,missingLoadCount:rows.filter(row=>!usableLoad(row)).length});
const hasQualityEvidence=row=>row.load?.method!=='tss-power-np-v1'&&(row.load?.blocks||[]).some(block=>finite(block.relativeIntensity)&&block.relativeIntensity>=0.9&&finite(block.durationSeconds)&&block.durationSeconds>=180&&['W','s/km'].includes(block.intensityUnit));
function metricCurrent(metrics,key,start){
  const metric=metrics?.[key];
  if(!metric||!finite(metric.value))return false;
  try{return assessmentStatus(metric,{now:start,reviewDays:metric.reviewDays??84}).status==='current';}catch{return false;}
}
function plannedBlocks(sport,minutes,{quality=false,zone='T',quantified=false,friel=false,moderate=null}={}){
  const target=selected=>{
    if(!quantified)return {prescription:'rpe',intensity:{rpe:selected==='E'?3:moderate??5}};
    if(friel&&sport==='bike'){
      const [percentMin,percentMax]=FRIEL_POWER_RANGES[selected];
      return {prescription:'powerPct',intensity:{basis:'FTP',percentMin,percentMax}};
    }
    return {prescription:'zone',intensity:{zone:selected}};
  };
  const continuous=(stage,value,selected='E')=>({stage,kind:'continuous',work:{value:round(value,3),unit:'min'},...target(selected)});
  if(sport==='strength')return [{stage:'main',kind:'continuous',work:{value:round(minutes,3),unit:'min'},prescription:'rpe',intensity:{rpe:4}}];
  const warm=Math.min(10,minutes*0.2),cool=Math.min(5,minutes*0.15),main=minutes-warm-cool;
  if(!quality||main<12)return [continuous('warmup',warm),continuous('main',main),continuous('cooldown',cool)];
  const reps=['I','R'].includes(zone)?3:2,recovery=2,work=Math.min(moderate===4?3:moderate===5?4:zone==='R'?1:zone==='I'?3:6,(main-recovery*(reps-1))/reps);
  const easy=main-(work*reps+recovery*(reps-1));
  return [continuous('warmup',warm+Math.max(0,easy)),{stage:'main',kind:'interval',reps,work:{value:round(work,3),unit:'min'},recovery:{value:recovery,unit:'min'},lastRecovery:false,...target(zone)},continuous('cooldown',cool)];
}
function qualityZone(phase,history,sport,friel=false){
  const desired=(friel?{EarlyQ:'M',Threshold:'T',Interval:'I',Repetition:'I',RS:'T',Taper:'T'}:{EarlyQ:'M',Threshold:'T',Interval:'I',Repetition:'R',RS:'T',Taper:'T'})[phase];
  if(!desired)return null;
  const ratios=sport==='bike'?{M:0.85,T:1,I:1.1,R:1.3}:{M:0.9,T:1,I:1.08,R:1.18},order=['M','T','I','R'];
  const minimumSeconds={M:360,T:360,I:180,R:60};
  return order.slice(0,order.indexOf(desired)+1).reverse().find(zone=>history.filter(row=>row.load?.method!=='tss-power-np-v1'&&(row.load?.blocks||[]).some(block=>finite(block.relativeIntensity)&&block.relativeIntensity>=ratios[zone]&&finite(block.durationSeconds)&&block.durationSeconds>=minimumSeconds[zone]&&['W','s/km'].includes(block.intensityUnit))).length>=2)||null;
}
function observedWeek(rows,start,end,complete,duplicates){
  const selected=rows.filter(row=>row.date>=start&&row.date<=end);
  const duplicateReviewCount=duplicates.filter(row=>row.date>=start&&row.date<=end).length;
  return {start,end,complete,activityCount:selected.length,recordedDays:unique(selected.map(row=>row.date)).length,
    durationMinutes:round(sum(selected.map(duration))),...loadSummary(selected),...(duplicateReviewCount?{tss:null,duplicateReviewCount}:{})};
}

function prescribedMinutes(session,template,profile,metrics,end){
  let blocks;
  try{blocks=rawBlocks(session,template);}catch{return null;}
  if(blocks.every(block=>finite(block.durationSeconds)))return sum(blocks.map(block=>block.durationSeconds*block.count))/60;
  if(session.sport!=='run')return null;
  const pace=value=>typeof value==='string'&&/^\d{1,2}:[0-5]\d$/.test(value)?value.split(':').reduce((minutes,seconds)=>Number(minutes)*60+Number(seconds)):null;
  const explicitPaceMinutes=blocks.map(block=>{
    if(finite(block.durationSeconds))return block.durationSeconds*block.count/60;
    const fast=pace(block.intensity?.paceFast),slow=pace(block.intensity?.paceSlow);
    return finite(block.distanceMeters)&&finite(fast)&&fast>0&&finite(slow)&&slow>=fast?block.distanceMeters*(fast+slow)*block.count/120000:null;
  });
  if(explicitPaceMinutes.every(finite))return sum(explicitPaceMinutes);
  if(metricCurrent(metrics,'LTP',end)){
    const load=estimatePlannedTss(session,metrics,{template,asOf:end});
    if(finite(load.durationMinutes))return load.durationMinutes;
  }
  const basis=profile.runBasis||'VDOT';
  if(metricCurrent(metrics,basis,end))return estimateSessionLoad(session,metrics,{template,runBasis:basis}).durationMinutes;
  return null;
}

function priorPlanSessions(document,targetWeek,templates,profile,metrics,end){
  const catalog=new Map(templates.map(template=>[template.id,template])),rows=[];
  for(let week=Math.max(1,targetWeek-WEEK_PLANNER_POLICY.referenceWeeks);week<targetWeek;week++){
    const phase=phaseAt(document,week);
    for(const slot of document.schedule?.[week]||[]){
      if(!SPORTS.includes(slot.sport))continue;
      const date=shift(document.start,(week-1)*7+slot.day-1);
      const minutes=slot.sport==='strength'?null:prescribedMinutes(slot,catalog.get(slot.templateId),profile,metrics,end);
      const rpes=(slot.custom?.blocks??[slot.custom]).filter(block=>block?.prescription==='rpe'&&finite(block.intensity?.rpe)).map(block=>block.intensity.rpe);
      rows.push({week,date,sport:slot.sport,phase,classification:slot.classification,minutes:finite(minutes)&&minutes>0&&minutes<=1440?minutes:null,rpe:rpes.length?Math.max(...rpes):null});
    }
  }
  return rows;
}

function chooseDays(data,count,freeDays,loadsByDay,preferHabits=false){
  const days=data.eligibleDays.filter(day=>!freeDays.includes(day.day)).map(day=>({...day,habit:data.habitualDays.find(item=>item.day===day.weekday)?.count||0}));
  const chosen=[];
  while(chosen.length<count){
    const candidates=days.filter(day=>!chosen.some(item=>item.day===day.day)&&(loadsByDay.get(day.day)||0)<WEEK_PLANNER_POLICY.maximumSessionsPerDay);
    if(!candidates.length)break;
    const spacing=day=>chosen.length?Math.min(...chosen.map(item=>Math.abs(item.day-day.day))):7;
    candidates.sort((a,b)=>{
      const workload=(loadsByDay.get(a.day)||0)-(loadsByDay.get(b.day)||0),habit=b.habit-a.habit;
      return (preferHabits?habit||workload:workload||habit)||spacing(b)-spacing(a)||a.day-b.day;
    });
    const day=candidates[0];
    chosen.push(day);loadsByDay.set(day.day,(loadsByDay.get(day.day)||0)+1);
  }
  return chosen.sort((a,b)=>a.day-b.day);
}

function plannedWeekdays(rows){
  return unique(rows.map(row=>weekday(row.date))).sort((a,b)=>a-b).map(day=>{
    const matching=rows.filter(row=>weekday(row.date)===day),minutes=matching.map(row=>row.minutes).filter(finite);
    return {day,count:matching.length,durationMinutes:minutes.length?round(sum(minutes)):null};
  });
}

function plannedClassForDay(rows,day){
  return rows.findLast(row=>weekday(row.date)===day.weekday)?.classification;
}

function proposalWithoutExecutedReference({data,phase,start,targetWeek,chosen,testDates,priorHardDates,phaseFactor,allowQuality}){
  const {sport,referenceSource,prior,priorWeek,starter,count,habitualDays,available}=data;
  const strength=sport==='strength',planned=referenceSource==='planned';
  const referenceWeeks=unique(prior.map(row=>row.week));
  const reason=strength?'Reserva de dia compatível com a disponibilidade para o treinador definir a musculação.':planned
    ?`Dias, tipos de treino e durações das semanas planejadas serviram como referência para ${METHODS[sport]}. A tolerância ao volume e aos estímulos continua a confirmar.`
    :`Proposta inicial conservadora inspirada em ${METHODS[sport]}, conforme o nível, a disponibilidade e a fase. O treinador deve confirmar a duração antes de aplicar.`;
  const referenceMinutes=planned&&priorWeek.every(row=>finite(row.minutes))?sum(priorWeek.map(row=>row.minutes)):null;
  const knownMinutes=priorWeek.map(row=>row.minutes).filter(finite);
  const defaultMinutes=knownMinutes.length?Math.min(median(knownMinutes),starter?.minutes??Infinity):starter?.minutes;
  const fallbackMinutes=new Map(chosen.map(day=>{
    const matches=priorWeek.filter(row=>weekday(row.date)===day.weekday&&finite(row.minutes));
    // One suggested session per modality/day does not inherit stacked minutes.
    return [day.day,matches.length?median(matches.map(row=>row.minutes)):defaultMinutes];
  }));
  const preferredLong=!strength&&chosen.find(day=>plannedClassForDay(priorWeek,day)==='L');
  const starterLong=!strength&&!planned&&chosen.length>=(sport==='run'?3:2)?chosen.at(-1):null;
  if(starterLong)fallbackMinutes.set(starterLong.day,Math.floor(starter.minutes*1.2));
  const longDay=(preferredLong||starterLong)?.day;
  const totalFallback=sum([...fallbackMinutes.values()].filter(finite));
  const targetMinutes=strength?null:round((referenceMinutes??totalFallback)*phaseFactor);
  const scale=strength||!totalFallback?0:Math.min(phaseFactor,targetMinutes/totalFallback);
  const canIncludeQuality=planned&&allowQuality&&BUILD_PHASES.includes(phase);
  const hasScheduledBase=[targetWeek-2,targetWeek-1].every(week=>unique(prior.filter(row=>row.week===week&&finite(row.minutes)&&row.minutes>=10).map(row=>weekday(row.date))).length>=2);
  const eligibleQualityDays=canIncludeQuality?chosen.filter(day=>day.day!==longDay
    &&!priorHardDates.some(date=>Math.abs(distance(date,day.date))<=1)
    &&!testDates.some(date=>Math.abs(distance(date,day.date))<=1)):[];
  const inheritedQuality=eligibleQualityDays.map(day=>({
    ...day,reference:priorWeek.findLast(row=>weekday(row.date)===day.weekday&&finite(row.minutes)&&row.minutes>=25&&['Q1','Q2'].includes(row.classification)),
  })).find(day=>fallbackMinutes.get(day.day)*scale>=25&&day.reference);
  const introductoryQuality=hasScheduledBase&&eligibleQualityDays.find(day=>fallbackMinutes.get(day.day)*scale>=20&&(longDay===undefined||Math.abs(day.day-longDay)>1));
  const qualityDay=(inheritedQuality||introductoryQuality)?.day;
  const sessions=[],details=[];
  for(const day of chosen){
    const minutes=strength?null:Math.floor(fallbackMinutes.get(day.day)*scale*10)/10;
    if(!strength&&(!finite(minutes)||minutes<10))continue;
    const quality=day.day===qualityDay;
    const qualityReference=quality?inheritedQuality?.reference:null;
    const classification=quality?(qualityReference?.classification||'Q1'):day.day===longDay?'L':'E';
    const id=`assisted-${start}-${sport}-${sessions.length+1}`;
    const name=strength?'Musculação · dia reservado':quality?`${sport==='run'?'Corrida':'Ciclismo'} · estímulos moderados`:classification==='L'?(sport==='run'?'Corrida longa leve':'Ciclismo · endurance longo'):(sport==='run'?'Corrida leve':'Ciclismo · endurance leve');
    const qualityReason=inheritedQuality?'O dia mantém a estrutura de qualidade planejada, em estímulos moderados que dependem da revisão do treinador.':'Duas semanas planejadas orientam uma introdução de estímulos moderados, com duração semanal mantida. Confirme com o atleta o que foi realizado antes de usar esta proposta.';
    const detailReason=strength?reason:quality?qualityReason:phase==='Taper'?'Duração compatível com a fase de polimento.':day.habit?'Dia presente no planejamento anterior e na disponibilidade atual.':'Dia disponível indicado pelo atleta.';
    const notes=strength?'Dia reservado. O treinador vai definir a sessão de musculação.':`Proposta para revisão. ${detailReason} ${reason}`;
    const moderate=qualityReference&&(!finite(qualityReference.rpe)||qualityReference.rpe>4)?5:4;
    const custom={name,sport,classification,notes,blocks:strength?[]:plannedBlocks(sport,minutes,{quality,zone:'M',moderate}),...(strength?{allocationOnly:true}:{})};
    if(validateSession(custom).length)fail('A proposta gerada não passou na validação dos blocos. Revise os dados do atleta.');
    sessions.push({id,day:day.day,sport,classification,custom});
    details.push({sessionId:id,date:day.date,sport,durationMinutes:minutes,estimatedTss:null,loadMethod:null,reason:detailReason,referenceSource,...(strength?{allocationOnly:true}:{})});
  }
  const proposedMinutes=strength?null:round(sum(details.map(item=>item.durationMinutes)));
  const notes=[];
  if(planned&&priorWeek.some(row=>!finite(row.minutes)))notes.push(`${SPORT_NAMES[sport]}: parte da semana planejada não tem duração verificável. Nesses dias, foi usada uma duração conservadora sem presumir ritmo ou potência.`);
  if(chosen.length<count||sessions.length<chosen.length)notes.push(`${SPORT_NAMES[sport]}: disponibilidade, testes ou tempo mínimo limitaram as sessões; nenhuma duração retirada foi redistribuída.`);
  return {sessions,details,qualityUsed:qualityDay!==undefined,notes,summary:{sport,referenceSource,referenceWeeks,referenceMinutes:finite(referenceMinutes)?round(referenceMinutes):null,targetMinutes,proposedMinutes,unscheduledMinutes:strength?null:round(Math.max(0,targetMinutes-proposedMinutes)),deltaFromHistoryMinutes:finite(referenceMinutes)?round(proposedMinutes-referenceMinutes):null,referenceSessions:priorWeek.length||null,proposedSessions:sessions.length,availableDays:[...available],habitualDays,estimatedTss:null,targetTss:null,adjustmentPercent:finite(referenceMinutes)&&referenceMinutes>0?round((proposedMinutes/referenceMinutes-1)*100):null,policyVolumeFactor:strength?null:phaseFactor,reason}};
}

/**
 * Runner-profile limits applied after the week is built: runs above the
 * profile's ceiling become low-impact aerobic sessions of the same duration
 * (easy, by RPE), and heart rate is never the intensity guide when medication
 * can alter it. Long and quality runs are the last to be replaced.
 */
function applyRunnerProfile({sessions,sessionDetails,sports,tuning,metrics,start,warnings,reasons}){
  const substitutions=[],detail=id=>sessionDetails.find(item=>item.sessionId===id);
  const runs=sessions.filter(session=>session.sport==='run'),excess=tuning.maxRunSessions===null?0:runs.length-tuning.maxRunSessions;
  if(excess>0){
    const priority=session=>session.classification==='L'?0:['Q1','Q2'].includes(session.classification)?1:2;
    const candidates=[...runs].sort((a,b)=>priority(b)-priority(a)||(detail(a.id)?.durationMinutes??0)-(detail(b.id)?.durationMinutes??0)||a.day-b.day).slice(0,excess);
    const mode=tuning.crossTrainingModes[0],option=CROSS_TRAINING_MODES[mode];
    const others=tuning.crossTrainingModes.slice(1).map(item=>CROSS_TRAINING_MODES[item]?.label).filter(Boolean);
    const runSummary=sports.find(item=>item.sport==='run');
    for(const session of candidates){
      const item=detail(session.id),minutes=item?.durationMinutes;
      if(runSummary){runSummary.proposedSessions-=1;if(finite(runSummary.proposedMinutes)&&finite(minutes))runSummary.proposedMinutes=round(runSummary.proposedMinutes-minutes);}
      if(!option){
        sessions.splice(sessions.indexOf(session),1);sessionDetails.splice(sessionDetails.indexOf(item),1);
        substitutions.push({sessionId:session.id,day:session.day,mode:null,minutes});
        continue;
      }
      const custom={name:`${option.label} · aeróbio leve`,sport:option.sport,classification:'E',
        notes:`Proposta para revisão. Substitui uma corrida para reduzir o impacto, conforme o perfil do corredor. Mesma duração da corrida, em intensidade leve por PSE: o tempo equivale, a carga não.${others.length?` Alternativas aceitas: ${others.join(', ')}.`:''}`,
        blocks:plannedBlocks(option.sport,minutes)};
      if(validateSession(custom).length)fail('A substituição de corrida não passou na validação dos blocos.');
      Object.assign(session,{sport:option.sport,classification:'E',custom});
      const load=estimatePlannedTss(session,metrics,{asOf:start});
      Object.assign(item,{sport:option.sport,estimatedTss:load.available?load.points:null,loadMethod:load.method||null,substitutedFrom:'run',
        reason:`Corrida trocada por ${option.label.toLowerCase()}: o perfil do corredor limita a ${tuning.maxRunSessions} corrida${tuning.maxRunSessions>1?'s':''} por semana.`});
      substitutions.push({sessionId:session.id,day:session.day,mode,minutes});
    }
    reasons.push(option
      ?`Perfil do corredor: ${excess} corrida${excess>1?'s':''} acima do teto de ${tuning.maxRunSessions} virou${excess>1?'ram':''} ${option.label.toLowerCase()}, com a mesma duração e intensidade leve.`
      :`Perfil do corredor: ${excess} corrida${excess>1?'s':''} acima do teto de ${tuning.maxRunSessions} saiu${excess>1?'ram':''} da proposta, porque não há substituto de baixo impacto escolhido.`);
    if(option?.sport==='other')warnings.push(`${option.label} não conta como corrida ou ciclismo na regra de publicação (três sessões por semana). Confira a semana antes de publicar.`);
  }
  if(tuning.avoidHeartRate){
    for(const session of sessions)if(['run','bike'].includes(session.sport)&&!session.custom.allocationOnly)session.custom.notes+=' A medicação informada pode alterar a FC: controle a intensidade por PSE, ritmo ou potência, não pela frequência cardíaca.';
  }
  return substitutions;
}

/** No storage, randomness or current-clock reads. API supplies a permission-filtered snapshot. */
export function generateWeekProposal({document,targetWeek,today,profile={},metrics={},activities=[],feedback=[],fitnessTests=[],baseline=null,allowPlanned=false,templates=[],runnerProfile=null}={}){
  if(!document||!validDate(document.start)||!validDate(today)||!Number.isInteger(targetWeek)||targetWeek<1||targetWeek>document.totalWeeks)fail('Escolha uma semana válida do planejamento.');
  const start=shift(document.start,(targetWeek-1)*7),end=shift(start,6);
  if(start<today||(!allowPlanned&&start===today))fail('A geração assistida exige uma semana que ainda não começou.');
  const recentTarget=distance(start,today)<=14;
  if(!allowPlanned&&!recentTarget)fail('Gere uma semana que comece nos próximos 14 dias, para usar histórico recente.');
  const phase=phaseAt(document,targetWeek),currentWeek=Math.max(1,Math.min(document.totalWeeks,Math.floor(distance(today,document.start)/7)+1));
  // For longer-horizon planning, keep recent observations visible in the
  // analysis without interpreting them as a dose supported near the target.
  const historyAnchor=allowPlanned&&!recentTarget?shift(start,-7*Math.ceil((distance(start,today)-14)/7)):start;
  const earliest=shift(historyAnchor,-WEEK_PLANNER_POLICY.historyDays),cutoff=shift(historyAnchor,-1)<today?shift(historyAnchor,-1):today;
  const candidates=(Array.isArray(activities)?activities:[]).map(row=>({...row,date:isoDate(row.performed_on??row.performedOn)})).filter(row=>!row.deleted_at&&validDate(row.date)&&row.date>=earliest&&row.date<=cutoff&&finite(row.input?.durationSeconds)&&row.input.durationSeconds>0&&row.input.durationSeconds<=86400);
  const duplicates=candidates.filter(row=>row.duplicateReview===true);
  const rows=candidates.filter(row=>row.duplicateReview!==true).sort((a,b)=>a.date.localeCompare(b.date)||String(a.id).localeCompare(String(b.id)));
  const historyNotice=allowPlanned?'O histórico realizado inclui atividades registradas e acessíveis. Semanas planejadas e propostas iniciais não comprovam treino realizado nem tolerância à carga.':'A proposta usa apenas atividades registradas e acessíveis. Dias sem registros não comprovam descanso; confirme se o diário está completo antes de aplicar.';
  const warnings=[historyNotice,'Os limites de duração, intensidade e redução são heurísticas do Cadencia. Não diagnosticam sobrecarga, prontidão ou risco de lesão.'];
  if(duplicates.length)warnings.push('Há possíveis duplicatas entre os registros acessíveis. Até revisar o diário, esses registros ficam fora da frequência, dos minutos, do TSS e da evidência de intensidade usados na proposta.');
  const reasons=[],blockedReasons=[],sessions=[],sessionDetails=[],sports=[];
  // Only a confirmed runner category tunes the proposal; a pending suggestion is only announced.
  const runner=runnerProfile?.status==='confirmed'?runnerProfile:null;
  const tuning=runner?{...BASE_HEURISTICS,...runner.heuristics}:BASE_HEURISTICS;
  const recoveryWeek=!!(runner&&tuning.recoveryEveryWeeks&&targetWeek%tuning.recoveryEveryWeeks===0);
  const profileFactor=Math.min(tuning.volumePercent,recoveryWeek?tuning.recoveryVolumePercent:100)/100;
  if(runnerProfile?.status==='pending')warnings.push('Há uma categoria de corredor sugerida aguardando confirmação. Esta proposta ainda não a considera.');
  if(runner){
    reasons.push(`Perfil do corredor: ${runner.label}. Volume a ${Math.round(profileFactor*100)}% da referência, progressão de até ${String(tuning.growthPercent).replace('.',',')}% e ${tuning.qualitySessions&&!recoveryWeek?'até uma sessão':'nenhuma sessão'} de qualidade.`);
    if(recoveryWeek)reasons.push(`Semana de recuperação do perfil do corredor (a cada ${tuning.recoveryEveryWeeks} semanas): volume a ${tuning.recoveryVolumePercent}% e sem qualidade.`);
    if(runner.category==='medical_clearance')warnings.push('Categoria "Requer liberação médica": a proposta tem só sessões leves e não progride. Depois da liberação, o treinador troca a categoria no perfil do atleta.');
    if(runner.narrativeChanged)warnings.push('O relato do atleta mudou depois da confirmação da categoria. Revise a categoria antes de aplicar a proposta.');
    if(tuning.avoidHeartRate)warnings.push('A medicação informada pode alterar a frequência cardíaca. As sessões orientam a intensidade por PSE, ritmo ou potência, não pela FC.');
  }
  const weeks=Array.from({length:6},(_,index)=>{const weekStart=shift(historyAnchor,-7*(6-index)),weekEnd=shift(weekStart,6);return observedWeek(rows,weekStart,weekEnd,weekEnd<=today,duplicates);});
  const completeWeeks=weeks.filter(week=>week.complete),references=completeWeeks.slice(-WEEK_PLANNER_POLICY.referenceWeeks);
  const activeReferences=references.filter(week=>week.activityCount>=WEEK_PLANNER_POLICY.minimumActivitiesPerReferenceWeek);
  const enoughObserved=activeReferences.length>=WEEK_PLANNER_POLICY.minimumCompleteActiveWeeks;
  if(!enoughObserved&&!allowPlanned)blockedReasons.push('Registre pelo menos duas semanas completas com duas ou mais atividades em cada uma nas últimas quatro semanas de referência. Este mínimo é uma regra operacional; ele não comprova aptidão.');
  if(allowPlanned&&!recentTarget)warnings.push('A semana começa depois dos próximos 14 dias. O histórico realizado aparece para consulta e o planejamento anterior ou a proposta inicial orientam a sugestão de longo prazo.');
  if(references.some(week=>week.activityCount===0))warnings.push('Há semanas completas sem atividades registradas. Elas não foram interpretadas como descanso nem como autorização para aumentar a carga.');
  const recentStart=shift(today,-6),recentRows=rows.filter(row=>row.date>=recentStart),recentLoad=loadSummary(recentRows);
  if(duplicates.some(row=>row.date>=recentStart))recentLoad.tss=null;
  const referenceMinutes=median(activeReferences.map(week=>week.durationMinutes));
  const recentMinutes=round(sum(recentRows.map(duration)));
  const remainingComparable=rows.length>0&&rows.every(usableLoad)&&SPORTS.filter(sport=>rows.some(row=>row.sport===sport)).every(sport=>unique(rows.filter(row=>row.sport===sport).map(methodKey)).length===1);
  const allComparable=!duplicates.length&&remainingComparable;
  const referenceTss=allComparable?median(activeReferences.map(week=>week.tss).filter(finite)):null;
  if(rows.some(row=>!usableLoad(row)))warnings.push('Há atividades sem TSS calculável. Carga desconhecida não recebeu zero; a sugestão usa duração e frequência, sem acrescentar sessões de qualidade.');
  if(!remainingComparable&&rows.some(usableLoad))warnings.push('Métodos ou referências de TSS variam no histórico, ou há cargas ausentes. Os valores registrados foram preservados; a comparação quantitativa de TSS não orienta o aumento da proposta.');
  if(rows.some(row=>!SPORTS.includes(row.sport)))warnings.push('Há atividades de outras modalidades no histórico. Elas entram no contexto de duração total, mas não são convertidas em sessões de corrida, ciclismo ou musculação.');
  if(Array.isArray(profile.availability?.swim)&&profile.availability.swim.length)warnings.push('A disponibilidade de natação permanece visível no calendário. Esta versão não gera sessões de natação nem converte essa disponibilidade em corrida ou ciclismo.');
  const recentFeedback=(Array.isArray(feedback)?feedback:[]).filter(item=>validDate(isoDate(item.date??item.performedOn??item.performed_on))&&isoDate(item.date??item.performedOn??item.performed_on)>=shift(today,-13)&&isoDate(item.date??item.performedOn??item.performed_on)<=today).map(item=>item.feedback||item).filter(item=>['rpe','discomfort','difficulty','objectiveMet'].some(key=>item[key]!==undefined&&item[key]!==null)||typeof item.note==='string'&&item.note.trim());
  const discomfort=recentFeedback.filter(item=>finite(item.discomfort)&&item.discomfort>0),severe=discomfort.some(item=>item.discomfort>=WEEK_PLANNER_POLICY.discomfortForManualReview)||discomfort.filter(item=>item.discomfort>=WEEK_PLANNER_POLICY.repeatedDiscomfortForManualReview).length>=2;
  if(severe)blockedReasons.push('Há retorno recente de desconforto que exige revisão individual do treinador antes de gerar outra semana. O sistema não interpreta esse relato como diagnóstico.');
  const difficult=discomfort.length>0||recentFeedback.some(item=>finite(item.rpe)&&item.rpe>=8)||recentFeedback.filter(item=>item.difficulty==='harder'||item.objectiveMet==='no').length>=2;
  if(difficult)warnings.push('O retorno recente inclui desconforto, esforço percebido elevado ou dificuldade. A proposta reduz o volume e não acrescenta qualidade; o treinador deve conferir o contexto.');
  const latestDate=rows.at(-1)?.date,recordingGap=!latestDate||distance(today,latestDate)>=7;
  if(recordingGap)warnings.push(allowPlanned?'Não há atividade registrada nos últimos sete dias. Confirme se representa pausa ou diário incompleto.':'Não há atividade registrada nos últimos sete dias. Isso pode ser pausa ou diário incompleto; a proposta é reduzida e exige confirmação do histórico.');
  const increasedRecent=finite(referenceMinutes)&&referenceMinutes>0&&recentMinutes>referenceMinutes*WEEK_PLANNER_POLICY.recentLoadRatioForReduction||allComparable&&finite(referenceTss)&&referenceTss>0&&finite(recentLoad.tss)&&recentLoad.tss>referenceTss*WEEK_PLANNER_POLICY.recentLoadRatioForReduction;
  if(increasedRecent)warnings.push('A duração ou o TSS comparável registrado nos últimos sete dias supera a referência semanal em mais de 20%. É um sinal para revisão, não uma previsão de lesão; o gerador reduz a próxima proposta.');
  const testDates=unique((Array.isArray(fitnessTests)?fitnessTests:[]).filter(test=>(test.status??'scheduled')==='scheduled').map(test=>isoDate(test.scheduledOn??test.scheduled_on)).filter(validDate));
  if(testDates.some(date=>date>=start&&date<=end))warnings.push('Há teste de aptidão agendado na semana. O gerador reserva o dia do teste e evita qualidade nos dias vizinhos; a carga do teste não é inventada nem incluída no TSS proposto.');
  const targetDays=Array.from({length:7},(_,index)=>({day:index+1,date:shift(start,index),weekday:weekday(shift(start,index))}));
  const loadsByDay=new Map(),priorHardDates=rows.filter(hasQualityEvidence).map(row=>row.date);
  const plannedHistory=allowPlanned?priorPlanSessions(document,targetWeek,templates,profile,metrics,end):[];
  const plannedQualityDates=plannedHistory.filter(row=>['Q1','Q2'].includes(row.classification)).map(row=>row.date);
  const level=runner?.level??profile.level,initialPolicy=Object.hasOwn(STARTER,level)?STARTER[level]:STARTER.beginner;
  const sportData=SPORTS.map(sport=>{
    const history=rows.filter(row=>row.sport===sport),byWeek=references.map(week=>history.filter(row=>row.date>=week.start&&row.date<=week.end)),active=byWeek.filter(list=>list.length),last=byWeek.at(-1)||[];
    const available=profile.availability?.[sport];
    const eligibleDays=Array.isArray(available)?targetDays.filter(day=>available.includes(day.weekday)&&!testDates.includes(day.date)):[];
    const counts=active.map(list=>list.length),minutes=active.map(list=>sum(list.map(duration)));
    const prior=plannedHistory.filter(row=>row.sport===sport),priorWeek=prior.filter(row=>row.week===prior.at(-1)?.week);
    const hasObserved=recentTarget&&enoughObserved&&active.length>=2&&last.length>0;
    const referenceSource=!allowPlanned||sport!=='strength'&&hasObserved?'observed':sport==='strength'?'allocation':prior.length?'planned':'starter';
    const observedDays=Array.from({length:7},(_,index)=>({day:index+1,count:history.filter(row=>weekday(row.date)===index+1).length,durationMinutes:round(sum(history.filter(row=>weekday(row.date)===index+1).map(duration)))})).filter(item=>item.count>0);
    const habitualDays=referenceSource==='observed'||referenceSource==='allocation'&&!prior.length?observedDays:plannedWeekdays(prior);
    const count=referenceSource==='observed'?Math.min(Math.max(1,Math.floor(median(counts))),last.length,WEEK_PLANNER_POLICY.maximumSessionsPerSport):referenceSource==='planned'?Math.min(unique(priorWeek.map(row=>weekday(row.date))).length,WEEK_PLANNER_POLICY.maximumSessionsPerSport):referenceSource==='allocation'?Math.min(2,priorWeek.length||habitualDays.length||eligibleDays.length):0;
    return {sport,history,byWeek,active,last,available,eligibleDays,counts,minutes,habitualDays,referenceSource,prior,priorWeek,starter:initialPolicy[sport],count};
  });
  if(allowPlanned){
    const countedEndurance=sportData.filter(data=>data.sport!=='strength'&&Array.isArray(data.available)).reduce((total,data)=>total+Math.min(data.count,data.eligibleDays.length),0);
    let remaining=Math.max(0,(document.frequency||3)-countedEndurance);
    const starters=sportData.filter(data=>data.referenceSource==='starter').sort((a,b)=>b.eligibleDays.length-a.eligibleDays.length);
    for(let pass=0;remaining&&pass<WEEK_PLANNER_POLICY.maximumSessionsPerSport;pass++){
      for(const data of starters){
        if(remaining&&data.count<Math.min(data.starter.count,data.eligibleDays.length)){data.count++;remaining--;}
      }
    }
  }
  // Keep at least one day free of generated sessions/test commitments; reserve the
  // least used eligible day, preserving habitual days where possible.
  const freeCandidates=targetDays.filter(day=>!testDates.includes(day.date)).map(day=>({...day,score:sum(sportData.map(data=>data.habitualDays.find(item=>item.day===day.weekday)?.count||0)),available:sum(sportData.map(data=>data.eligibleDays.some(item=>item.day===day.day)?1:0))}));
  freeCandidates.sort((a,b)=>a.available-b.available||a.score-b.score||b.day-a.day);
  const freeDays=freeCandidates.slice(0,tuning.minFreeDays).map(day=>day.day),freeDay=freeDays[0];
  let qualityUsed=tuning.qualitySessions===0||recoveryWeek;
  for(const data of sportData){
    const {sport,history,active,last,available,habitualDays,referenceSource,count}=data;
    if(!allowPlanned&&!history.length)continue;
    if(!Array.isArray(available)){warnings.push(`Disponibilidade de ${SPORT_NAMES[sport]} não informada: nenhuma sessão dessa modalidade foi presumida.`);continue;}
    if(!available.length){warnings.push(`Nenhum dia disponível para ${SPORT_NAMES[sport]} foi indicado; essa modalidade não recebeu sessões.`);continue;}
    if(!allowPlanned&&(active.length<2||!last.length)){warnings.push(`O histórico recente de ${SPORT_NAMES[sport]} não contém duas semanas ativas e uma ocorrência na última semana completa. Revise manualmente antes de acrescentar essa modalidade.`);continue;}
    const enteringTaper=phase==='Taper'&&(referenceSource==='observed'||data.priorWeek[0]?.phase!=='Taper');
    let factor=enteringTaper?WEEK_PLANNER_POLICY.taperVolumeFactor:1;
    if(increasedRecent)factor=Math.min(factor,WEEK_PLANNER_POLICY.recentLoadReduction);
    if(difficult)factor=Math.min(factor,WEEK_PLANNER_POLICY.feedbackReduction);
    factor=Math.min(factor,profileFactor);
    if(allowPlanned&&referenceSource!=='observed'){
      if(!count)continue;
      const chosen=chooseDays(data,count,freeDays,loadsByDay,true);
      const precedingMinutes=data.priorWeek.every(row=>finite(row.minutes))?sum(data.priorWeek.map(row=>row.minutes)):null;
      const recentSportMinutes=sum(recentRows.filter(row=>row.sport===sport).map(duration));
      const raisedLoad=finite(precedingMinutes)&&precedingMinutes>0&&recentSportMinutes>precedingMinutes*WEEK_PLANNER_POLICY.recentLoadRatioForReduction;
      if(raisedLoad)factor=Math.min(factor,WEEK_PLANNER_POLICY.recentLoadReduction);
      const result=proposalWithoutExecutedReference({data,phase,start,targetWeek,chosen,testDates,priorHardDates:[...priorHardDates,...plannedQualityDates],phaseFactor:factor,allowQuality:!qualityUsed&&!difficult&&!increasedRecent&&!raisedLoad});
      sessions.push(...result.sessions);sessionDetails.push(...result.details);sports.push(result.summary);reasons.push(result.summary.reason);warnings.push(...result.notes);
      qualityUsed ||= result.qualityUsed;
      continue;
    }
    if(recordingGap)factor=Math.min(factor,WEEK_PLANNER_POLICY.recordingGapReduction);
    const sportRecent=recentRows.filter(row=>row.sport===sport),reference=median(data.minutes),recentSportMinutes=sum(sportRecent.map(duration));
    let sportIncreasedRecent=reference>0&&recentSportMinutes>reference*WEEK_PLANNER_POLICY.recentLoadRatioForReduction;
    const sportRecordingGap=distance(today,history.at(-1).date)>=7;
    if(sportRecordingGap){factor=Math.min(factor,WEEK_PLANNER_POLICY.recordingGapReduction);warnings.push(`${SPORT_NAMES[sport]}: não há registro nos últimos sete dias; confirme o diário. A proposta dessa modalidade foi reduzida e não recebe qualidade.`);}
    const lastMinutes=sum(last.map(duration)),baseMinutes=Math.min(reference,lastMinutes);
    const thresholdKey=sport==='run'?'LTP':sport==='bike'?'FTP':'LTHR';
    const sameMethod=history.every(usableLoad)&&unique(history.map(methodKey)).length===1;
    const currentReference=metricCurrent(metrics,thresholdKey,end);
    const compatibleReference=sameMethod&&history.every(row=>row.load.basis===thresholdKey&&row.load.referenceValue===metrics?.[thresholdKey]?.value);
    const referenceSportTss=sameMethod?median(active.map(list=>sum(list.map(row=>row.load.points)))):null;
    const recentSportLoad=loadSummary(sportRecent);
    if(sameMethod&&finite(referenceSportTss)&&referenceSportTss>0&&finite(recentSportLoad.tss)&&recentSportLoad.tss>referenceSportTss*WEEK_PLANNER_POLICY.recentLoadRatioForReduction)sportIncreasedRecent=true;
    if(sportIncreasedRecent){factor=Math.min(factor,WEEK_PLANNER_POLICY.recentLoadReduction);warnings.push(`${SPORT_NAMES[sport]}: os registros dos últimos sete dias estão acima da referência semanal dessa modalidade. O volume foi reduzido e a qualidade retirada, mesmo que outra modalidade tenha diminuído.`);}
    const quantified=sport!=='strength'&&currentReference&&compatibleReference;
    if(!currentReference&&sport!=='strength')warnings.push(`A avaliação de ${thresholdKey} está ausente, inválida ou vence até o fim da semana proposta. ${SPORT_NAMES[sport]} recebe somente duração e PSE leve; nenhum ritmo ou potência foi inventado.`);
    else if(!compatibleReference&&sport!=='strength')warnings.push(`${SPORT_NAMES[sport]}: os métodos ou limiares do histórico não são comparáveis à referência atual. A proposta usa duração e PSE leve, sem converter o TSS antigo em uma dose atual.`);
    const growth=recoveryWeek?0:tuning.growthPercent/100;
    const canProgress=growth>0&&allowPlanned&&quantified&&allComparable&&['Base','EarlyQ'].includes(phase)&&factor===1;
    // A small preparatory-phase increase is a ceiling based on actual
    // comparable data. It cannot increase the observed TSS budget.
    const durationFactor=canProgress?1+growth:factor;
    const targetMinutes=baseMinutes*durationFactor;
    const tssBudget=quantified?Math.min(median(active.map(list=>sum(list.map(row=>row.load.points)))),sum(last.map(row=>row.load.points)))*factor:null;
    const qualityHistory=history.filter(hasQualityEvidence),zone=qualityZone(phase,qualityHistory,sport,allowPlanned&&sport==='bike');
    const canQuality=!qualityUsed&&quantified&&sameMethod&&allComparable&&!difficult&&!recordingGap&&!sportRecordingGap&&!increasedRecent&&!sportIncreasedRecent&&qualityHistory.length>=2&&!!zone&&sport!=='strength';
    const chosen=chooseDays(data,count,freeDays,loadsByDay,allowPlanned);
    const durationCap=Math.max(...last.map(duration));
    const referenceRows=data.byWeek.flat();
    const preferredDurations=new Map(chosen.map(day=>{const habitual=referenceRows.filter(row=>weekday(row.date)===day.weekday);return [day.day,Math.min(durationCap,median((habitual.length?habitual:last).map(duration)))];}));
    const chosenMinutes=sum([...preferredDurations.values()]);
    const mayGrow=canProgress&&chosen.length===count;
    const durationScale=Math.min(mayGrow?durationFactor:1,targetMinutes/lastMinutes,chosenMinutes?targetMinutes/chosenMinutes:1);
    const longest=allowPlanned&&chosen.length>=3?chosen.reduce((best,day)=>preferredDurations.get(day.day)>preferredDurations.get(best.day)?day:best):null;
    const plannedLong=allowPlanned&&chosen.find(day=>plannedClassForDay(data.priorWeek,day)==='L');
    const observedLong=longest&&preferredDurations.get(longest.day)>=median([...preferredDurations.values()])*1.1?longest:null;
    const longDay=(plannedLong||observedLong)?.day;
    const nearTest=day=>testDates.some(date=>Math.abs(distance(day.date,date))<=1);
    const nearHard=day=>priorHardDates.some(date=>Math.abs(distance(day.date,date))<=1);
    const plannedQuality=allowPlanned&&chosen.find(day=>['Q1','Q2'].includes(plannedClassForDay(data.priorWeek,day))&&day.day!==longDay&&!nearTest(day)&&!nearHard(day)&&preferredDurations.get(day.day)*durationScale>=30);
    const reasonParts=[`Referência de ${round(baseMinutes)} min em ${SPORT_NAMES[sport]}, limitada à mediana das semanas ativas e ao volume da última semana completa. Durações dos dias habituais foram preservadas quando disponíveis; dias novos usam a mediana da última semana.`];
    if(factor<1)reasonParts.push(`Redução operacional de ${Math.round((1-factor)*100)}%${phase==='Taper'?' no polimento':''}${difficult?' com retorno que merece revisão':''}${increasedRecent||sportIncreasedRecent?' após registros recentes mais elevados':''}.`);
    else if(mayGrow)reasonParts.push(`A preparação permite até ${String(round(growth*100,1)).replace('.',',')}% a mais de duração com histórico comparável, dentro do orçamento de TSS observado. A proposta de ${METHODS[sport]} depende de revisão.`);
    else reasonParts.push('O teto inicial de duração foi mantido, sujeito à disponibilidade e ao orçamento de TSS; o gerador não presume tolerância a progressão automática.');
    if(chosen.length<count)reasonParts.push('A disponibilidade, o dia livre e os testes limitam a frequência; o volume removido não foi redistribuído nos demais dias.');
    let sportTss=0,allProposedKnown=true,proposedMinutes=0,created=0;
    const drafts=[];
    for(const day of chosen){
      const minutes=Math.floor(preferredDurations.get(day.day)*durationScale*10)/10;if(minutes<10){warnings.push(`A duração disponível para ${SPORT_NAMES[sport]} ficou abaixo de 10 min por sessão. Revise a distribuição manualmente.`);continue;}
      const quality=canQuality&&!qualityUsed&&minutes>=30&&!nearTest(day)&&!nearHard(day)&&day.day!==longDay&&(!plannedQuality||day.day===plannedQuality.day);
      if(quality)qualityUsed=true;
      const classification=quality?'Q1':day.day===longDay?'L':'E',id=`assisted-${start}-${sport}-${++created}`;
      const description=quality?`${PHASE_NAMES[phase]||phase}: estímulos limitados a uma intensidade já registrada.`:sport==='strength'?'Repetir exercícios e técnica já orientados pelo treinador, sem prescrever novos exercícios ou cargas externas.':'Sessão leve, com duração baseada no histórico realizado.';
      const easyName=sport==='run'?'Corrida leve':'Ciclismo leve';
      const name=quality?`${SPORT_NAMES[sport]} · ${PHASE_NAMES[phase]||phase}`:sport==='strength'?'Musculação · rotina habitual':classification==='L'?(sport==='run'?'Corrida longa leve':'Ciclismo · endurance longo'):easyName;
      const method=allowPlanned&&METHODS[sport]?` Estrutura inspirada em ${METHODS[sport]}.`:'';
      const custom={name,sport,classification,notes:`Proposta assistida para revisão. ${description}${method} ${sport==='strength'?'PSE não quantifica carga mecânica; o treinador deve detalhar a sessão.':'Interrompa e informe ao treinador se houver desconforto incomum.'}`,blocks:plannedBlocks(sport,minutes,{quality,zone:zone||'T',quantified,friel:allowPlanned})};
      if(validateSession(custom).length)fail('A proposta gerada não passou na validação dos blocos. Revise os dados do atleta.');
      const session={id,day:day.day,sport,classification,custom},load=estimatePlannedTss(session,metrics,{asOf:start});
      const estimatedTss=load.available?load.points:null;
      drafts.push({session,load,detail:{sessionId:id,date:day.date,sport,durationMinutes:minutes,estimatedTss,loadMethod:load.method||null,reason:`${description} ${day.habit?'Dia compatível com disponibilidade e hábito registrado.':'Dia disponível indicado pelo atleta.'}${nearTest(day)?' Sem qualidade próximo ao teste.':''}${!quantified&&sport!=='strength'?' Prescrição por PSE porque faltam referências comparáveis.':''}`,...(allowPlanned?{referenceSource}:{})}});
    }
    const draftTss=()=>sum(drafts.map(item=>item.load.available?item.load.points:0));
    if(finite(tssBudget)&&draftTss()>tssBudget+0.01){
      // Equal minutes are not equal load. First remove quality, then reduce time;
      // never redistribute the removed dose to another day or another sport.
      for(const item of drafts){
        if(item.session.classification!=='L'){
          item.session.classification='E';item.session.custom.classification='E';
          item.session.custom.name=`${sport==='run'?'Corrida':'Ciclismo'} leve`;
        }
        item.session.custom.blocks=plannedBlocks(sport,item.detail.durationMinutes,{quantified,friel:allowPlanned});
        item.session.custom.notes='Proposta assistida para revisão. Sessão leve ajustada ao orçamento de TSS comparável do histórico. A redução não comprova recuperação nem ausência de risco.';
        item.load=estimatePlannedTss(item.session,metrics,{asOf:start});
      }
      const scale=Math.min(1,tssBudget/Math.max(draftTss(),0.001));
      for(const item of drafts){
        const minutes=Math.floor(item.detail.durationMinutes*scale*10)/10;
        item.detail.durationMinutes=minutes;
        item.session.custom.blocks=plannedBlocks(sport,Math.max(minutes,0.1),{quantified,friel:allowPlanned});
        item.load=estimatePlannedTss(item.session,metrics,{asOf:start});
        item.detail.estimatedTss=item.load.available?item.load.points:null;
        item.detail.loadMethod=item.load.method||null;
        item.detail.reason='Sessão leve ajustada para não ultrapassar o orçamento de TSS comparável da modalidade. A duração retirada não foi redistribuída.';
      }
      reasonParts.push(`Duração/intensidade reduzidas para respeitar o orçamento observado de ${round(tssBudget)} TSS; manter minutos teria aumentado a carga estimada.`);
      warnings.push(`${SPORT_NAMES[sport]}: a duração inicialmente sugerida foi limitada pelo TSS observado. Confira se a redução e os dados de referência representam o atleta antes de aplicar.`);
    }
    created=0;
    for(const item of drafts){
      if(item.detail.durationMinutes<10){warnings.push(`${SPORT_NAMES[sport]}: uma sessão ficou abaixo de 10 min ao respeitar o orçamento de carga e não foi inserida. Revise manualmente.`);continue;}
      if(validateSession(item.session.custom).length)fail('A proposta ajustada não passou na validação dos blocos.');
      created++;sessions.push(item.session);sessionDetails.push(item.detail);proposedMinutes+=item.detail.durationMinutes;
      if(finite(item.detail.estimatedTss))sportTss+=item.detail.estimatedTss;else allProposedKnown=false;
    }
    sports.push({sport,referenceMinutes:round(baseMinutes),targetMinutes:round(targetMinutes),proposedMinutes:round(proposedMinutes),unscheduledMinutes:round(Math.max(0,targetMinutes-proposedMinutes)),deltaFromHistoryMinutes:round(proposedMinutes-baseMinutes),referenceSessions:Math.floor(median(data.counts)),proposedSessions:created,availableDays:[...available],habitualDays,estimatedTss:created&&allProposedKnown?round(sportTss):null,targetTss:finite(tssBudget)?round(tssBudget):null,adjustmentPercent:round((proposedMinutes/baseMinutes-1)*100),policyVolumeFactor:durationFactor,reason:reasonParts.join(' '),...(allowPlanned?{referenceSource}:{})});
    reasons.push(...reasonParts);
    if(sport!=='strength'&&phase!=='Base'&&!canQuality)warnings.push(`${SPORT_NAMES[sport]}: a ênfase ${PHASE_NAMES[phase]||phase} não autorizou intensidade nova. A proposta ficou leve porque faltam histórico comparável, referência atual ou condições para acrescentar qualidade.`);
  }
  const substitutions=runner?applyRunnerProfile({sessions,sessionDetails,sports,tuning,metrics,start,warnings,reasons}):[];
  sessions.sort((a,b)=>a.day-b.day||SPORTS.indexOf(a.sport)-SPORTS.indexOf(b.sport));
  if(!sessions.length)blockedReasons.push(allowPlanned?'A disponibilidade e os compromissos atuais não deixaram espaço para sessões. Revise os dias informados ou tente outra semana.':'Não foi possível montar sessões com o histórico, a disponibilidade e os compromissos atuais. Revise esses dados antes de gerar.');
  if(sessions.filter(session=>['run','bike'].includes(session.sport)).length<3&&sessions.length)warnings.push('Esta proposta tem menos de três sessões de corrida/ciclismo. O gerador não acrescenta carga para cumprir a regra de publicação; o treinador precisa revisar a semana antes de publicar.');
  let ctl=null,atl=null,tsb=null;
  const modelNotice=duplicates.length?'CTL, ATL e TSB ficam indisponíveis nesta proposta enquanto houver registros com carga em revisão por possível duplicidade.':'CTL/ATL/TSB são apresentados apenas como modelo descritivo dos registros, supondo diário completo e dias sem registro como zero. Não comprovam recuperação e não determinam progressão, intensidade ou risco de lesão nesta proposta.';
  if(!duplicates.length&&rows.length&&rows.every(usableLoad)){
    try{
      const dailyActual=unique(rows.map(row=>row.date)).map(date=>{const selected=rows.filter(row=>row.date===date);return {date,tss:sum(selected.map(row=>row.load.points)),activityCount:selected.length,missingCount:0};});
      const usableBaseline=baseline&&validDate(baseline.date)&&baseline.date<earliest?baseline:null;
      const series=buildTrainingSeries({from:earliest,to:today,today,dailyActual,baseline:usableBaseline}),last=series.days.at(-1);
      ctl=last?.ctl??null;atl=last?.atl??null;tsb=last?.tsb??null;
      if(!usableBaseline)warnings.push('O modelo CTL/ATL inicia em zero antes do histórico disponível; não é uma medida completa da aptidão ou fadiga anterior.');
    }catch{warnings.push('Não foi possível calcular os indicadores descritivos de carga com o histórico disponível.');}
  }
  const prescribedDetails=sessionDetails.filter(item=>!item.allocationOnly);
  const load={recent7Minutes:recentMinutes,referenceWeeklyMinutes:finite(referenceMinutes)?round(referenceMinutes):null,recent7Tss:recentLoad.tss,knownRecent7Tss:recentLoad.knownTss,referenceWeeklyTss:finite(referenceTss)?round(referenceTss):null,missingLoadCount:rows.filter(row=>!usableLoad(row)).length,comparableTss:allComparable,ctl,atl,tsb,modelNotice,proposedMinutes:round(sum(prescribedDetails.map(item=>item.durationMinutes))),proposedTss:prescribedDetails.length&&prescribedDetails.every(item=>finite(item.estimatedTss))?round(sum(prescribedDetails.map(item=>item.estimatedTss))):null};
  if(blockedReasons.length){sessions.length=0;sessionDetails.length=0;load.proposedMinutes=0;load.proposedTss=null;for(const item of sports){item.proposedMinutes=item.targetMinutes===null?null:0;item.proposedSessions=0;item.estimatedTss=null;item.unscheduledMinutes=item.targetMinutes;item.deltaFromHistoryMinutes=finite(item.referenceMinutes)?-item.referenceMinutes:null;item.adjustmentPercent=finite(item.referenceMinutes)?-100:null;}}
  return {algorithmVersion:allowPlanned?'assisted-week-v2':WEEK_PLANNER_POLICY.version,targetWeek,start,end,phase,currentPhase:phaseAt(document,currentWeek),sessions,sessionDetails,analysis:{weeks,sports,load,historyFrom:earliest,historyTo:cutoff,referenceWeekCount:activeReferences.length,feedbackCount:recentFeedback.length,reservedTestDates:testDates.filter(date=>date>=start&&date<=end),freeDay:freeDay??null,freeDays,runnerProfile:runner?{status:'confirmed',category:runner.category,label:runner.label,heuristics:tuning,sources:runner.sources??{},recoveryWeek,substitutions}:{status:runnerProfile?.status??'none'}},warnings:unique(warnings),reasons:unique(reasons),blockedReasons:unique(blockedReasons),canApply:blockedReasons.length===0&&sessions.length>0,reviewRequired:true};
}
