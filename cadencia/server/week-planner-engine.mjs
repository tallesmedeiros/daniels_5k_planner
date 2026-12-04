import {estimatePlannedTss,buildTrainingSeries} from '../public/training-load.mjs';
import {assessmentStatus} from '../public/fitness.mjs';
import {validateSession} from '../public/validation.mjs';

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
function plannedBlocks(sport,minutes,{quality=false,zone='T',quantified=false}={}){
  const target=selected=>quantified?{prescription:'zone',intensity:{zone:selected}}:{prescription:'rpe',intensity:{rpe:selected==='E'?3:5}};
  const continuous=(stage,value,selected='E')=>({stage,kind:'continuous',work:{value:round(value,3),unit:'min'},...target(selected)});
  if(sport==='strength')return [{stage:'main',kind:'continuous',work:{value:round(minutes,3),unit:'min'},prescription:'rpe',intensity:{rpe:4}}];
  const warm=Math.min(10,minutes*0.2),cool=Math.min(5,minutes*0.15),main=minutes-warm-cool;
  if(!quality||main<12)return [continuous('warmup',warm),continuous('main',main),continuous('cooldown',cool)];
  const reps=['I','R'].includes(zone)?3:2,recovery=2,work=Math.min(zone==='R'?1:zone==='I'?3:6,(main-recovery*(reps-1))/reps);
  const easy=main-(work*reps+recovery*(reps-1));
  return [continuous('warmup',warm+Math.max(0,easy)),{stage:'main',kind:'interval',reps,work:{value:round(work,3),unit:'min'},recovery:{value:recovery,unit:'min'},lastRecovery:false,...target(zone)},continuous('cooldown',cool)];
}
function qualityZone(phase,history,sport){
  const desired={EarlyQ:'M',Threshold:'T',Interval:'I',Repetition:'R',RS:'T',Taper:'T'}[phase];
  if(!desired)return null;
  const ratios=sport==='bike'?{M:0.85,T:1,I:1.1,R:1.3}:{M:0.9,T:1,I:1.08,R:1.18},order=['M','T','I','R'];
  const minimumSeconds={M:360,T:360,I:180,R:60};
  return order.slice(0,order.indexOf(desired)+1).reverse().find(zone=>history.filter(row=>row.load?.method!=='tss-power-np-v1'&&(row.load?.blocks||[]).some(block=>finite(block.relativeIntensity)&&block.relativeIntensity>=ratios[zone]&&finite(block.durationSeconds)&&block.durationSeconds>=minimumSeconds[zone]&&['W','s/km'].includes(block.intensityUnit))).length>=2)||null;
}
function observedWeek(rows,start,end,complete){
  const selected=rows.filter(row=>row.date>=start&&row.date<=end);
  return {start,end,complete,activityCount:selected.length,recordedDays:unique(selected.map(row=>row.date)).length,durationMinutes:round(sum(selected.map(duration))),...loadSummary(selected)};
}

/** No storage, randomness or current-clock reads. API supplies a permission-filtered snapshot. */
export function generateWeekProposal({document,targetWeek,today,profile={},metrics={},activities=[],feedback=[],fitnessTests=[],baseline=null}={}){
  if(!document||!validDate(document.start)||!validDate(today)||!Number.isInteger(targetWeek)||targetWeek<1||targetWeek>document.totalWeeks)fail('Escolha uma semana válida do planejamento.');
  const start=shift(document.start,(targetWeek-1)*7),end=shift(start,6);
  if(start<=today)fail('A geração assistida exige uma semana que ainda não começou.');
  if(distance(start,today)>14)fail('Gere uma semana que comece nos próximos 14 dias, para usar histórico recente.');
  const phase=phaseAt(document,targetWeek),currentWeek=Math.max(1,Math.min(document.totalWeeks,Math.floor(distance(today,document.start)/7)+1));
  const earliest=shift(start,-WEEK_PLANNER_POLICY.historyDays),cutoff=shift(start,-1)<today?shift(start,-1):today;
  const rows=(Array.isArray(activities)?activities:[]).map(row=>({...row,date:isoDate(row.performed_on??row.performedOn)})).filter(row=>!row.deleted_at&&validDate(row.date)&&row.date>=earliest&&row.date<=cutoff&&finite(row.input?.durationSeconds)&&row.input.durationSeconds>0&&row.input.durationSeconds<=86400).sort((a,b)=>a.date.localeCompare(b.date)||String(a.id).localeCompare(String(b.id)));
  const warnings=['A proposta usa apenas atividades registradas e acessíveis. Dias sem registros não comprovam descanso; confirme se o diário está completo antes de aplicar.','Os limites de duração, intensidade e redução são heurísticas do Cadencia. Não diagnosticam sobrecarga, prontidão ou risco de lesão.'];
  const reasons=[],blockedReasons=[],sessions=[],sessionDetails=[],sports=[];
  const weeks=Array.from({length:6},(_,index)=>{const weekStart=shift(start,-7*(6-index)),weekEnd=shift(weekStart,6);return observedWeek(rows,weekStart,weekEnd,weekEnd<=today);});
  const completeWeeks=weeks.filter(week=>week.complete),references=completeWeeks.slice(-WEEK_PLANNER_POLICY.referenceWeeks);
  const activeReferences=references.filter(week=>week.activityCount>=WEEK_PLANNER_POLICY.minimumActivitiesPerReferenceWeek);
  if(activeReferences.length<WEEK_PLANNER_POLICY.minimumCompleteActiveWeeks)blockedReasons.push('Registre pelo menos duas semanas completas com duas ou mais atividades em cada uma nas últimas quatro semanas de referência. Este mínimo é uma regra operacional; ele não comprova aptidão.');
  if(references.some(week=>week.activityCount===0))warnings.push('Há semanas completas sem atividades registradas. Elas não foram interpretadas como descanso nem como autorização para aumentar a carga.');
  const recentStart=shift(today,-6),recentRows=rows.filter(row=>row.date>=recentStart),recentLoad=loadSummary(recentRows);
  const referenceMinutes=median(activeReferences.map(week=>week.durationMinutes));
  const recentMinutes=round(sum(recentRows.map(duration)));
  const allComparable=rows.length>0&&rows.every(usableLoad)&&SPORTS.filter(sport=>rows.some(row=>row.sport===sport)).every(sport=>unique(rows.filter(row=>row.sport===sport).map(methodKey)).length===1);
  const referenceTss=allComparable?median(activeReferences.map(week=>week.tss).filter(finite)):null;
  if(rows.some(row=>!usableLoad(row)))warnings.push('Há atividades sem TSS calculável. Carga desconhecida não recebeu zero; a sugestão usa duração e frequência, sem acrescentar sessões de qualidade.');
  if(!allComparable&&rows.some(usableLoad))warnings.push('Métodos ou referências de TSS variam no histórico, ou há cargas ausentes. Os valores registrados foram preservados; a comparação quantitativa de TSS não orienta o aumento da proposta.');
  if(rows.some(row=>!SPORTS.includes(row.sport)))warnings.push('Há atividades de outras modalidades no histórico. Elas entram no contexto de duração total, mas não são convertidas em sessões de corrida, ciclismo ou musculação.');
  if(Array.isArray(profile.availability?.swim)&&profile.availability.swim.length)warnings.push('A disponibilidade de natação permanece visível no calendário. Esta versão não gera sessões de natação nem converte essa disponibilidade em corrida ou ciclismo.');
  const recentFeedback=(Array.isArray(feedback)?feedback:[]).filter(item=>validDate(isoDate(item.date??item.performedOn??item.performed_on))&&isoDate(item.date??item.performedOn??item.performed_on)>=shift(today,-13)&&isoDate(item.date??item.performedOn??item.performed_on)<=today).map(item=>item.feedback||item).filter(item=>['rpe','discomfort','difficulty','objectiveMet'].some(key=>item[key]!==undefined&&item[key]!==null)||typeof item.note==='string'&&item.note.trim());
  const discomfort=recentFeedback.filter(item=>finite(item.discomfort)&&item.discomfort>0),severe=discomfort.some(item=>item.discomfort>=WEEK_PLANNER_POLICY.discomfortForManualReview)||discomfort.filter(item=>item.discomfort>=WEEK_PLANNER_POLICY.repeatedDiscomfortForManualReview).length>=2;
  if(severe)blockedReasons.push('Há retorno recente de desconforto que exige revisão individual do treinador antes de gerar outra semana. O sistema não interpreta esse relato como diagnóstico.');
  const difficult=discomfort.length>0||recentFeedback.some(item=>finite(item.rpe)&&item.rpe>=8)||recentFeedback.filter(item=>item.difficulty==='harder'||item.objectiveMet==='no').length>=2;
  if(difficult)warnings.push('O retorno recente inclui desconforto, esforço percebido elevado ou dificuldade. A proposta reduz o volume e não acrescenta qualidade; o treinador deve conferir o contexto.');
  const latestDate=rows.at(-1)?.date,recordingGap=!latestDate||distance(today,latestDate)>=7;
  if(recordingGap)warnings.push('Não há atividade registrada nos últimos sete dias. Isso pode ser pausa ou diário incompleto; a proposta é reduzida e exige confirmação do histórico.');
  const increasedRecent=finite(referenceMinutes)&&referenceMinutes>0&&recentMinutes>referenceMinutes*WEEK_PLANNER_POLICY.recentLoadRatioForReduction||allComparable&&finite(referenceTss)&&referenceTss>0&&finite(recentLoad.tss)&&recentLoad.tss>referenceTss*WEEK_PLANNER_POLICY.recentLoadRatioForReduction;
  if(increasedRecent)warnings.push('A duração ou o TSS comparável registrado nos últimos sete dias supera a referência semanal em mais de 20%. É um sinal para revisão, não uma previsão de lesão; o gerador reduz a próxima proposta.');
  const testDates=unique((Array.isArray(fitnessTests)?fitnessTests:[]).filter(test=>(test.status??'scheduled')==='scheduled').map(test=>isoDate(test.scheduledOn??test.scheduled_on)).filter(validDate));
  if(testDates.some(date=>date>=start&&date<=end))warnings.push('Há teste de aptidão agendado na semana. O gerador reserva o dia do teste e evita qualidade nos dias vizinhos; a carga do teste não é inventada nem incluída no TSS proposto.');
  const targetDays=Array.from({length:7},(_,index)=>({day:index+1,date:shift(start,index),weekday:weekday(shift(start,index))}));
  const loadsByDay=new Map(),priorHardDates=rows.filter(hasQualityEvidence).map(row=>row.date);
  const sportData=SPORTS.map(sport=>{
    const history=rows.filter(row=>row.sport===sport),byWeek=references.map(week=>history.filter(row=>row.date>=week.start&&row.date<=week.end)),active=byWeek.filter(list=>list.length),last=byWeek.at(-1)||[];
    const available=profile.availability?.[sport];
    const eligibleDays=Array.isArray(available)?targetDays.filter(day=>available.includes(day.weekday)&&!testDates.includes(day.date)):[];
    const counts=active.map(list=>list.length),minutes=active.map(list=>sum(list.map(duration)));
    const habitualDays=Array.from({length:7},(_,index)=>({day:index+1,count:history.filter(row=>weekday(row.date)===index+1).length,durationMinutes:round(sum(history.filter(row=>weekday(row.date)===index+1).map(duration)))})).filter(item=>item.count>0);
    return {sport,history,byWeek,active,last,available,eligibleDays,counts,minutes,habitualDays};
  });
  // Keep at least one day free of generated sessions/test commitments; reserve the
  // least used eligible day, preserving habitual days where possible.
  const freeCandidates=targetDays.filter(day=>!testDates.includes(day.date)).map(day=>({...day,score:sum(sportData.map(data=>data.habitualDays.find(item=>item.day===day.weekday)?.count||0)),available:sum(sportData.map(data=>data.eligibleDays.some(item=>item.day===day.day)?1:0))}));
  freeCandidates.sort((a,b)=>a.available-b.available||a.score-b.score||b.day-a.day);
  const freeDay=freeCandidates[0]?.day;
  let qualityUsed=false;
  for(const data of sportData){
    const {sport,history,active,last,available,habitualDays}=data;
    if(!history.length)continue;
    if(!Array.isArray(available)){warnings.push(`Disponibilidade de ${SPORT_NAMES[sport]} não informada: nenhuma sessão dessa modalidade foi presumida.`);continue;}
    if(!available.length){warnings.push(`Nenhum dia disponível para ${SPORT_NAMES[sport]} foi indicado; essa modalidade não recebeu sessões.`);continue;}
    if(active.length<2||!last.length){warnings.push(`O histórico recente de ${SPORT_NAMES[sport]} não contém duas semanas ativas e uma ocorrência na última semana completa. Revise manualmente antes de acrescentar essa modalidade.`);continue;}
    let factor=phase==='Taper'?WEEK_PLANNER_POLICY.taperVolumeFactor:1;
    if(increasedRecent)factor=Math.min(factor,WEEK_PLANNER_POLICY.recentLoadReduction);
    if(difficult)factor=Math.min(factor,WEEK_PLANNER_POLICY.feedbackReduction);
    if(recordingGap)factor=Math.min(factor,WEEK_PLANNER_POLICY.recordingGapReduction);
    const sportRecent=recentRows.filter(row=>row.sport===sport),reference=median(data.minutes),recentSportMinutes=sum(sportRecent.map(duration));
    let sportIncreasedRecent=reference>0&&recentSportMinutes>reference*WEEK_PLANNER_POLICY.recentLoadRatioForReduction;
    const sportRecordingGap=distance(today,history.at(-1).date)>=7;
    if(sportRecordingGap){factor=Math.min(factor,WEEK_PLANNER_POLICY.recordingGapReduction);warnings.push(`${SPORT_NAMES[sport]}: não há registro nos últimos sete dias; confirme o diário. A proposta dessa modalidade foi reduzida e não recebe qualidade.`);}
    const lastMinutes=sum(last.map(duration)),baseMinutes=Math.min(reference,lastMinutes);
    const count=Math.min(Math.max(1,Math.floor(median(data.counts))),last.length,WEEK_PLANNER_POLICY.maximumSessionsPerSport);
    const thresholdKey=sport==='run'?'LTP':sport==='bike'?'FTP':'LTHR';
    const sameMethod=history.every(usableLoad)&&unique(history.map(methodKey)).length===1;
    const currentReference=metricCurrent(metrics,thresholdKey,end);
    const compatibleReference=sameMethod&&history.every(row=>row.load.basis===thresholdKey&&row.load.referenceValue===metrics?.[thresholdKey]?.value);
    const referenceSportTss=sameMethod?median(active.map(list=>sum(list.map(row=>row.load.points)))):null;
    const recentSportLoad=loadSummary(sportRecent);
    if(sameMethod&&finite(referenceSportTss)&&referenceSportTss>0&&finite(recentSportLoad.tss)&&recentSportLoad.tss>referenceSportTss*WEEK_PLANNER_POLICY.recentLoadRatioForReduction)sportIncreasedRecent=true;
    if(sportIncreasedRecent){factor=Math.min(factor,WEEK_PLANNER_POLICY.recentLoadReduction);warnings.push(`${SPORT_NAMES[sport]}: os registros dos últimos sete dias estão acima da referência semanal dessa modalidade. O volume foi reduzido e a qualidade retirada, mesmo que outra modalidade tenha diminuído.`);}
    const targetMinutes=baseMinutes*factor;
    const quantified=sport!=='strength'&&currentReference&&compatibleReference;
    if(!currentReference&&sport!=='strength')warnings.push(`A avaliação de ${thresholdKey} está ausente, inválida ou vence até o fim da semana proposta. ${SPORT_NAMES[sport]} recebe somente duração e PSE leve; nenhum ritmo ou potência foi inventado.`);
    else if(!compatibleReference&&sport!=='strength')warnings.push(`${SPORT_NAMES[sport]}: os métodos ou limiares do histórico não são comparáveis à referência atual. A proposta usa duração e PSE leve, sem converter o TSS antigo em uma dose atual.`);
    const tssBudget=quantified?Math.min(median(active.map(list=>sum(list.map(row=>row.load.points)))),sum(last.map(row=>row.load.points)))*factor:null;
    const qualityHistory=history.filter(hasQualityEvidence),zone=qualityZone(phase,qualityHistory,sport);
    const canQuality=!qualityUsed&&quantified&&sameMethod&&allComparable&&!difficult&&!recordingGap&&!sportRecordingGap&&!increasedRecent&&!sportIncreasedRecent&&qualityHistory.length>=2&&!!zone&&sport!=='strength';
    const days=data.eligibleDays.filter(day=>day.day!==freeDay).map(day=>({...day,habit:habitualDays.find(item=>item.day===day.weekday)?.count||0})).sort((a,b)=>a.habit-b.habit||a.day-b.day).reverse();
    const chosen=[];
    while(chosen.length<count){
      const candidates=days.filter(day=>!chosen.some(item=>item.day===day.day)&&(loadsByDay.get(day.day)||0)<WEEK_PLANNER_POLICY.maximumSessionsPerDay);
      if(!candidates.length)break;
      candidates.sort((a,b)=>{
        const spacing=day=>chosen.length?Math.min(...chosen.map(item=>Math.abs(item.day-day.day))):7;
        return (loadsByDay.get(a.day)||0)-(loadsByDay.get(b.day)||0)||b.habit-a.habit||spacing(b)-spacing(a)||a.day-b.day;
      });
      chosen.push(candidates[0]);loadsByDay.set(candidates[0].day,(loadsByDay.get(candidates[0].day)||0)+1);
    }
    chosen.sort((a,b)=>a.day-b.day);
    const durationCap=Math.max(...last.map(duration));
    const referenceRows=data.byWeek.flat();
    const preferredDurations=new Map(chosen.map(day=>{const habitual=referenceRows.filter(row=>weekday(row.date)===day.weekday);return [day.day,Math.min(durationCap,median((habitual.length?habitual:last).map(duration)))];}));
    const chosenMinutes=sum([...preferredDurations.values()]);
    const durationScale=Math.min(1,targetMinutes/lastMinutes,chosenMinutes?targetMinutes/chosenMinutes:1);
    const reasonParts=[`Referência de ${round(baseMinutes)} min em ${SPORT_NAMES[sport]}, limitada à mediana das semanas ativas e ao volume da última semana completa. Durações dos dias habituais foram preservadas quando disponíveis; dias novos usam a mediana da última semana.`];
    if(factor<1)reasonParts.push(`Redução operacional de ${Math.round((1-factor)*100)}%${phase==='Taper'?' no polimento':''}${difficult?' com retorno que merece revisão':''}${increasedRecent||sportIncreasedRecent?' após registros recentes mais elevados':''}.`);
    else reasonParts.push('O teto inicial de duração foi mantido, sujeito à disponibilidade e ao orçamento de TSS; o gerador não presume tolerância a progressão automática.');
    if(chosen.length<count)reasonParts.push('A disponibilidade, o dia livre e os testes limitam a frequência; o volume removido não foi redistribuído nos demais dias.');
    let sportTss=0,allProposedKnown=true,proposedMinutes=0,created=0;
    const drafts=[];
    for(const day of chosen){
      const minutes=Math.floor(preferredDurations.get(day.day)*durationScale*10)/10;if(minutes<10){warnings.push(`A duração disponível para ${SPORT_NAMES[sport]} ficou abaixo de 10 min por sessão. Revise a distribuição manualmente.`);continue;}
      const nearTest=testDates.some(date=>Math.abs(distance(day.date,date))<=1),nearHard=priorHardDates.some(date=>Math.abs(distance(day.date,date))<=1);
      const quality=canQuality&&!qualityUsed&&minutes>=30&&!nearTest&&!nearHard;
      if(quality)qualityUsed=true;
      const classification=quality?'Q1':'E',id=`assisted-${start}-${sport}-${++created}`;
      const description=quality?`${PHASE_NAMES[phase]||phase}: estímulos limitados a uma intensidade já registrada.`:sport==='strength'?'Repetir exercícios e técnica já orientados pelo treinador, sem prescrever novos exercícios ou cargas externas.':'Sessão leve, com duração baseada no histórico realizado.';
      const custom={name:quality?`${SPORT_NAMES[sport]} · ${PHASE_NAMES[phase]||phase}`:sport==='strength'?'Musculação · rotina habitual':`${sport==='run'?'Corrida':'Ciclismo'} leve`,sport,classification,notes:`Proposta assistida para revisão. ${description} ${sport==='strength'?'PSE não quantifica carga mecânica; o treinador deve detalhar a sessão.':'Interrompa e informe ao treinador se houver desconforto incomum.'}`,blocks:plannedBlocks(sport,minutes,{quality,zone:zone||'T',quantified})};
      if(validateSession(custom).length)fail('A proposta gerada não passou na validação dos blocos. Revise os dados do atleta.');
      const session={id,day:day.day,sport,classification,custom},load=estimatePlannedTss(session,metrics,{asOf:start});
      const estimatedTss=load.available?load.points:null;
      drafts.push({session,load,detail:{sessionId:id,date:day.date,sport,durationMinutes:minutes,estimatedTss,loadMethod:load.method||null,reason:`${description} ${day.habit?'Dia compatível com disponibilidade e hábito registrado.':'Dia disponível indicado pelo atleta.'}${nearTest?' Sem qualidade próximo ao teste.':''}${!quantified&&sport!=='strength'?' Prescrição por PSE porque faltam referências comparáveis.':''}`}});
    }
    const draftTss=()=>sum(drafts.map(item=>item.load.available?item.load.points:0));
    if(finite(tssBudget)&&draftTss()>tssBudget+0.01){
      // Equal minutes are not equal load. First remove quality, then reduce time;
      // never redistribute the removed dose to another day or another sport.
      for(const item of drafts){
        item.session.classification='E';item.session.custom.classification='E';
        item.session.custom.name=`${sport==='run'?'Corrida':'Ciclismo'} leve`;
        item.session.custom.blocks=plannedBlocks(sport,item.detail.durationMinutes,{quantified});
        item.session.custom.notes='Proposta assistida para revisão. Sessão leve ajustada ao orçamento de TSS comparável do histórico. A redução não comprova recuperação nem ausência de risco.';
        item.load=estimatePlannedTss(item.session,metrics,{asOf:start});
      }
      const scale=Math.min(1,tssBudget/Math.max(draftTss(),0.001));
      for(const item of drafts){
        const minutes=Math.floor(item.detail.durationMinutes*scale*10)/10;
        item.detail.durationMinutes=minutes;
        item.session.custom.blocks=plannedBlocks(sport,Math.max(minutes,0.1),{quantified});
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
    sports.push({sport,referenceMinutes:round(baseMinutes),targetMinutes:round(targetMinutes),proposedMinutes:round(proposedMinutes),unscheduledMinutes:round(Math.max(0,targetMinutes-proposedMinutes)),deltaFromHistoryMinutes:round(proposedMinutes-baseMinutes),referenceSessions:Math.floor(median(data.counts)),proposedSessions:created,availableDays:[...available],habitualDays,estimatedTss:created&&allProposedKnown?round(sportTss):null,targetTss:finite(tssBudget)?round(tssBudget):null,adjustmentPercent:round((proposedMinutes/baseMinutes-1)*100),policyVolumeFactor:factor,reason:reasonParts.join(' ')});
    reasons.push(...reasonParts);
    if(sport!=='strength'&&phase!=='Base'&&!canQuality)warnings.push(`${SPORT_NAMES[sport]}: a ênfase ${PHASE_NAMES[phase]||phase} não autorizou intensidade nova. A proposta ficou leve porque faltam histórico comparável, referência atual ou condições para acrescentar qualidade.`);
  }
  sessions.sort((a,b)=>a.day-b.day||SPORTS.indexOf(a.sport)-SPORTS.indexOf(b.sport));
  if(!sessions.length)blockedReasons.push('Não foi possível montar sessões com o histórico, a disponibilidade e os compromissos atuais. Revise esses dados antes de gerar.');
  if(sessions.filter(session=>['run','bike'].includes(session.sport)).length<3&&sessions.length)warnings.push('Esta proposta tem menos de três sessões de corrida/ciclismo. O gerador não acrescenta carga para cumprir a regra de publicação; o treinador precisa revisar a semana antes de publicar.');
  let ctl=null,atl=null,tsb=null;
  const modelNotice='CTL/ATL/TSB são apresentados apenas como modelo descritivo dos registros, supondo diário completo e dias sem registro como zero. Não comprovam recuperação e não determinam progressão, intensidade ou risco de lesão nesta proposta.';
  if(rows.length&&rows.every(usableLoad)){
    try{
      const dailyActual=unique(rows.map(row=>row.date)).map(date=>{const selected=rows.filter(row=>row.date===date);return {date,tss:sum(selected.map(row=>row.load.points)),activityCount:selected.length,missingCount:0};});
      const usableBaseline=baseline&&validDate(baseline.date)&&baseline.date<earliest?baseline:null;
      const series=buildTrainingSeries({from:earliest,to:today,today,dailyActual,baseline:usableBaseline}),last=series.days.at(-1);
      ctl=last?.ctl??null;atl=last?.atl??null;tsb=last?.tsb??null;
      if(!usableBaseline)warnings.push('O modelo CTL/ATL inicia em zero antes do histórico disponível; não é uma medida completa da aptidão ou fadiga anterior.');
    }catch{warnings.push('Não foi possível calcular os indicadores descritivos de carga com o histórico disponível.');}
  }
  const load={recent7Minutes:recentMinutes,referenceWeeklyMinutes:finite(referenceMinutes)?round(referenceMinutes):null,recent7Tss:recentLoad.tss,knownRecent7Tss:recentLoad.knownTss,referenceWeeklyTss:finite(referenceTss)?round(referenceTss):null,missingLoadCount:rows.filter(row=>!usableLoad(row)).length,comparableTss:allComparable,ctl,atl,tsb,modelNotice,proposedMinutes:round(sum(sessionDetails.map(item=>item.durationMinutes))),proposedTss:sessionDetails.length&&sessionDetails.every(item=>finite(item.estimatedTss))?round(sum(sessionDetails.map(item=>item.estimatedTss))):null};
  if(blockedReasons.length){sessions.length=0;sessionDetails.length=0;load.proposedMinutes=0;load.proposedTss=null;for(const item of sports){item.proposedMinutes=0;item.proposedSessions=0;item.estimatedTss=null;item.unscheduledMinutes=item.targetMinutes;item.deltaFromHistoryMinutes=-item.referenceMinutes;item.adjustmentPercent=-100;}}
  return {algorithmVersion:WEEK_PLANNER_POLICY.version,targetWeek,start,end,phase,currentPhase:phaseAt(document,currentWeek),sessions,sessionDetails,analysis:{weeks,sports,load,historyFrom:earliest,historyTo:cutoff,referenceWeekCount:activeReferences.length,feedbackCount:recentFeedback.length,reservedTestDates:testDates.filter(date=>date>=start&&date<=end),freeDay:freeDay??null},warnings:unique(warnings),reasons:unique(reasons),blockedReasons:unique(blockedReasons),canApply:blockedReasons.length===0&&sessions.length>0,reviewRequired:true};
}
