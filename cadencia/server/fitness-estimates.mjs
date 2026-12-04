import {createHash} from 'node:crypto';
import {calculateAssessment} from '../public/fitness.mjs';
import {isImportedActivity} from './activity-access.mjs';
export const ESTIMATE_WINDOW_DAYS=56;
export const ESTIMATE_MINIMUM_SESSIONS=3;
const finite=value=>typeof value==='number'&&Number.isFinite(value);
export const fitnessDate=value=>value instanceof Date?`${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`:String(value).slice(0,10);
export const fitnessToday=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const shiftFitnessDay=(day,days)=>new Date(Date.parse(`${day}T12:00:00Z`)+days*86400000).toISOString().slice(0,10);
const warnings=[
  'Sugestão a partir do desempenho observado; sessões comuns não comprovam esforço máximo. Confirme o esforço e as condições antes de adotar o valor.',
  'Três sessões em dias diferentes são um requisito do software, não uma validação científica ou garantia de precisão.',
  'A data da avaliação será a data do esforço utilizado; aceitar a sugestão não renova uma avaliação antiga.',
];
function evidence(row,segment){return {activityId:row.id,version:row.version,name:row.name,performedOn:fitnessDate(row.performed_on),segment};}
function segments(row){
  const input=row.input||{};
  if(Array.isArray(input.blocks)&&input.blocks.length)return input.blocks.flatMap((block,index)=>block.kind==='work'||(input.blocks.length===1&&!['warmup','cooldown','recovery'].includes(block.kind))?[{...block,index}]:[]);
  return [{durationSeconds:input.durationSeconds,distanceMeters:input.distanceMeters,powerWatts:input.averagePowerWatts,index:null}];
}
export function buildFitnessEstimates(rows,{today=fitnessToday()}={}){
  const earliest=shiftFitnessDay(today,-ESTIMATE_WINDOW_DAYS+1);
  // Derived assessments outlive imports. Until provenance-aware assessment purging exists,
  // provider-owned measurements must not be copied into the permanent assessment history.
  const local=rows.filter(row=>!row.deleted_at&&!isImportedActivity(row)&&!row.source_provider&&fitnessDate(row.performed_on)>=earliest&&fitnessDate(row.performed_on)<=today&&finite(row.input?.durationSeconds)&&row.input.durationSeconds>=600);
  const candidates=[],unavailable=[];
  for(const [metric,sport] of [['VDOT','run'],['FTP','bike']]){
    const relevant=local.filter(row=>row.sport===sport);
    const days=new Set(relevant.map(row=>fitnessDate(row.performed_on))).size;
    if(days<ESTIMATE_MINIMUM_SESSIONS){unavailable.push({metric,reason:`São necessárias pelo menos ${ESTIMATE_MINIMUM_SESSIONS} sessões locais de ${sport==='run'?'corrida':'ciclismo'}, com 10 minutos ou mais e em dias diferentes nos últimos ${ESTIMATE_WINDOW_DAYS} dias.`,eligibleSessions:relevant.length,eligibleDays:days});continue;}
    const values=[];
    for(const row of relevant){
      const raw=row.input||{};
      if((metric==='VDOT'&&(raw.distanceEstimated===true||raw.paceReliable===false))||raw.samples?.some((sample,index)=>sample.gapBefore||(index>0&&sample.elapsedSeconds-raw.samples[index-1].elapsedSeconds>60)))continue;
      for(const segment of segments(row)){
        let input;
        if(metric==='VDOT'){
          if(!finite(segment.distanceMeters)||segment.distanceMeters<1500||segment.distanceMeters>42195||!finite(segment.durationSeconds)||segment.durationSeconds<180)continue;
          input={metric,method:'race',raceDistanceMeters:segment.distanceMeters,raceTimeSeconds:segment.durationSeconds};
        }else{
          if(!finite(segment.powerWatts)||segment.powerWatts<=0||!finite(segment.durationSeconds)||Math.abs(segment.durationSeconds-1200)>0.1)continue;
          input={metric,method:'ftp20',meanPower20min:segment.powerWatts,factor:0.95};
        }
        try{
          const result=calculateAssessment(input);
          values.push({...result,input,evidence:[evidence(row,segment.index===null?'atividade completa':`bloco ${segment.index+1}`)],assessedAt:fitnessDate(row.performed_on),activityId:row.id,segmentIndex:segment.index});
        }catch{ /* Invalid or implausible measurements never create a candidate. */ }
      }
    }
    values.sort((a,b)=>b.value-a.value||b.assessedAt.localeCompare(a.assessedAt)||a.activityId.localeCompare(b.activityId)||(a.segmentIndex??-1)-(b.segmentIndex??-1));
    const best=values[0];
    if(!best){unavailable.push({metric,reason:metric==='VDOT'?'Não há esforço contínuo com distância confiável entre 1.500 m e 42.195 m e tempo registrado.':'Não há bloco contínuo de exatamente 20 minutos com potência média real. Potência normalizada e média de treinos mais longos não substituem esse dado.',eligibleSessions:relevant.length,eligibleDays:days});continue;}
    const eligibility=relevant.map(row=>({id:row.id,version:row.version,date:fitnessDate(row.performed_on)})).sort((a,b)=>a.id.localeCompare(b.id));
    const id=createHash('sha256').update(JSON.stringify({metric,input:best.input,evidence:best.evidence,eligibility,today})).digest('hex');
    candidates.push({id,metric,value:best.value,unit:best.unit,assessedAt:best.assessedAt,method:'training-estimate',input:best.input,evidence:best.evidence,eligibleSessions:relevant.length,eligibleDays:days,details:best.details,warnings:[...warnings,...(best.details.warnings||[])]});
  }
  for(const metric of ['CP','CS','LTP','LTHR'])unavailable.push({metric,reason:'Use avaliação manual ou um teste específico. O sistema não infere este parâmetro de sessões comuns.'});
  return {windowDays:ESTIMATE_WINDOW_DAYS,minimumSessions:ESTIMATE_MINIMUM_SESSIONS,candidates,unavailable,notice:'As sugestões usam registros locais e arquivos enviados ao Cadencia. Atividades de integrações externas não geram avaliações permanentes neste fluxo, para preservar as regras de privacidade e remoção dos provedores.'};
}
