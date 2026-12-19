/** TSS inputs and daily training-load model. See docs/METODOLOGIA_CARGA.md. */
import { assessmentStatus, rawBlocks, validateMetricValue } from './fitness.mjs';

const DAY=86400000;
const SPORTS=['run','bike','swim','strength','other'];
const RUN_ZONE_SPEED={E:0.75,M:0.90,T:1,I:1.08,R:1.18};
const BIKE_ZONE_POWER={E:0.65,M:0.85,T:1,I:1.10,R:1.30};
const HR_RATES={1:30,2:55,3:70,4:80,'5a':100,'5b':120,'5c':140};
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const positiveDuration=value=>finite(value)&&value>0;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const round=(value,digits=6)=>Number(value.toFixed(digits));
const fail=message=>{throw Object.assign(new Error(message),{status:422});};
const validNumber=(value,min,max)=>finite(value)&&value>=min&&value<=max;
const validPace=value=>validNumber(value,60,7200);
const validPower=value=>validNumber(value,0,3000);
const validHr=value=>validNumber(value,40,230);

function dateValue(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const result=Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(result)&&new Date(result).toISOString().slice(0,10)===value?result:null;
}
const iso=value=>new Date(value).toISOString().slice(0,10);
function validateAsOf(asOf){if(asOf!==undefined&&dateValue(asOf)===null)fail('A data de referência deve ser uma data válida em AAAA-MM-DD.');}
function threshold(metrics,key,asOf){
  const entry=metrics?.[key],value=object(entry)?entry.value:entry;
  try{
    validateMetricValue(key,value);
    const warnings=[];
    if(object(entry)&&(entry.assessedAt||entry.assessed_at)){
      const state=assessmentStatus(entry,{now:asOf??new Date(),reviewDays:entry.reviewDays??84});
      if(state.status==='invalid')return {reason:`A avaliação de ${key} tem data inválida ou posterior à atividade.`};
      if(state.status==='due')warnings.push(`A avaliação de ${key} usada está com reavaliação pendente na data de referência.`);
    }
    return {value,warnings};
  }catch{return {reason:`Registre uma avaliação válida de ${key} vigente na data da atividade.`};}
}
function unavailable(reason,durationSeconds=null,extra={}){
  return {available:false,points:null,durationMinutes:finite(durationSeconds)?round(durationSeconds/60,2):null,basis:null,method:null,estimated:true,warnings:[],blocks:[],reason,...extra};
}
function loadResult(blocks,{basis,method,referenceValue,warnings=[],estimated=true,source='actual'}){
  const totalSeconds=blocks.reduce((sum,block)=>sum+block.durationSeconds,0);
  const totalPoints=blocks.reduce((sum,block)=>sum+block.points,0);
  if(!finite(totalPoints)||!finite(totalSeconds)||totalSeconds<=0||totalSeconds>86401)return unavailable('A duração ou a carga calculada é inválida.',totalSeconds);
  return {available:true,points:round(totalPoints,2),durationMinutes:round(totalSeconds/60,2),basis,method,referenceValue,estimated,source,
    warnings:[...new Set(warnings)],blocks:blocks.map(block=>Object.fromEntries(Object.entries(block).map(([key,value])=>[key,finite(value)?round(value):value])))};
}
function activityBlocks(input){
  if(!object(input)||!SPORTS.includes(input.sport))fail('Selecione uma modalidade válida para a atividade.');
  if(!finite(input.durationSeconds)||input.durationSeconds<=0||input.durationSeconds>86400)fail('A duração deve ser positiva, em segundos, e não ultrapassar 24 horas.');
  if(input.paceReliable!==undefined&&typeof input.paceReliable!=='boolean')fail('Informe se o ritmo é confiável.');
  if(input.blocks===undefined)return null;
  if(!Array.isArray(input.blocks)||input.blocks.length<1||input.blocks.length>200)fail('Use de 1 a 200 blocos na atividade.');
  for(const block of input.blocks)if(!object(block)||!finite(block.durationSeconds)||block.durationSeconds<=0||block.durationSeconds>86400)fail('Cada bloco deve ter duração positiva em segundos.');
  const total=input.blocks.reduce((sum,block)=>sum+block.durationSeconds,0);
  if(Math.abs(total-input.durationSeconds)>1)fail('A soma das durações dos blocos deve coincidir com a duração da atividade (tolerância de 1 segundo).');
  // Normalize tolerated rounding differences so the ledger duration remains authoritative.
  const factor=input.durationSeconds/total;
  return input.blocks.map(block=>({...block,durationSeconds:block.durationSeconds*factor}));
}
function channel(blocks,key,wholeValue,durationSeconds,valid){
  if(blocks&&blocks.every(block=>valid(block[key])))return {segments:blocks.map(block=>({durationSeconds:block.durationSeconds,value:block[key]})),summary:false};
  if(valid(wholeValue))return {segments:[{durationSeconds,value:wholeValue}],summary:Boolean(blocks)};
  return null;
}
function squaredBlocks(segments,reference,{pace=false}={}){
  return segments.map(({durationSeconds,value,label})=>{
    const relativeIntensity=pace?reference/value:value/reference;
    return {durationSeconds,intensity:value,intensityUnit:pace?'s/km':'W',relativeIntensity,points:100*durationSeconds/3600*relativeIntensity**2,...(label?{label}:{})};
  });
}
function hrZone(hr,lthr){
  const ratio=hr/lthr;
  if(ratio<0.85)return '1';if(ratio<0.90)return '2';if(ratio<0.95)return '3';
  if(ratio<1)return '4';if(ratio<1.03)return '5a';if(ratio<=1.06)return '5b';return '5c';
}
function hrBlocks(segments,lthr){
  return segments.map(({durationSeconds,value,label,assumedEasy})=>{
    const zone=assumedEasy?'1':hrZone(value,lthr),ratePerHour=HR_RATES[zone];
    return {durationSeconds,zone,ratePerHour,points:durationSeconds/3600*ratePerHour,...(assumedEasy?{assumedEasy:true}:{intensity:value,intensityUnit:'bpm'}),...(label?{label}:{})};
  });
}
const HR_WARNING='Estimativa pela tabela de Friel: zonas 1 e 2 usam valores representativos de 30 e 55 pontos/h; não reproduz o algoritmo completo hrTSS.';

/** Invalid activity structure throws 422; missing/unusable measurement channels return unavailable. */
export function calculateActivityTss(input,metrics,{asOf}={}){
  validateAsOf(asOf);
  const blocks=activityBlocks(input),duration=input.durationSeconds;
  if(input.sport==='bike'){
    const ftp=threshold(metrics,'FTP',asOf);
    if(ftp.reason)return unavailable(ftp.reason,duration,{basis:'FTP'});
    if(validPower(input.normalizedPowerWatts)){
      const warnings=[...ftp.warnings,'TSS calculado com a potência normalizada informada; a origem desse valor deve ser conferida.'];
      if(duration<600)warnings.push('A interpretação da potência normalizada é limitada em esforços com menos de 10 minutos.');
      return loadResult(squaredBlocks([{durationSeconds:duration,value:input.normalizedPowerWatts}],ftp.value),{basis:'FTP',method:'tss-power-np-v1',referenceValue:ftp.value,estimated:false,warnings});
    }
    const power=channel(blocks,'powerWatts',input.averagePowerWatts,duration,validPower);
    if(!power)return unavailable('Ciclismo exige FTP e potência normalizada, potência média ou potência em todos os blocos; FC e CP não substituem esses dados.',duration,{basis:'FTP'});
    const warnings=[...ftp.warnings,'Estimativa por potência média ou blocos constantes; não inclui a normalização da variabilidade da potência.'];
    if(input.normalizedPowerWatts!==undefined)warnings.push('A potência normalizada informada é inválida; foi usada a potência média disponível.');
    if(power.summary)warnings.push('Foi usada a potência média da atividade inteira, pois os blocos não descrevem todo esse canal.');
    return loadResult(squaredBlocks(power.segments,ftp.value),{basis:'FTP',method:'tss-power-average-estimate-v1',referenceValue:ftp.value,warnings});
  }
  let paceReason;
  if(input.sport==='swim'){
    const css=threshold(metrics,'CSS',asOf);
    const swimPace = part => {
      if (part.distanceMeters===0 && part.kind==='recovery') return 0;
      const seconds = part.paceSecondsPerKm !== undefined ? part.paceSecondsPerKm/10
        : positiveDuration(part.distanceMeters) ? part.durationSeconds*100/part.distanceMeters : null;
      return validNumber(seconds,15,3600) ? seconds : null;
    };
    if(!css.reason && input.paceReliable!==false){
      let parts=blocks||[input];
      const warnings=[...css.warnings];
      if(blocks && blocks.some(b=>swimPace(b)===null)){
        parts=[input];
        warnings.push('Ritmo médio da sessão inteira. As pausas não foram separadas.');
      }
      if(parts.every(b=>swimPace(b)!==null) && parts.some(b=>swimPace(b)>0)){
        return swimLoad(parts.map(b=>({durationSeconds:b.durationSeconds,value:swimPace(b)})),css,'actual',warnings);
      }
    }
    paceReason=css.reason||'Não há ritmo confiável de natação por 100 m.';
  }
  if(input.sport==='run'){
    const ltp=threshold(metrics,'LTP',asOf);
    const pace=input.paceReliable===false?null:channel(blocks,'paceSecondsPerKm',input.paceSecondsPerKm,duration,validPace);
    if(pace&&!ltp.reason){
      const warnings=[...ltp.warnings,'TSS estimado por ritmo e limiar; não inclui ritmo normalizado por inclinação nem a correção de duração do rTSS.'];
      if(pace.summary)warnings.push('Foi usado o ritmo médio da atividade inteira, pois os blocos não descrevem todo esse canal.');
      return loadResult(squaredBlocks(pace.segments,ltp.value,{pace:true}),{basis:'LTP',method:'tss-pace-estimate-v1',referenceValue:ltp.value,warnings});
    }
    paceReason=input.paceReliable===false?'O ritmo foi marcado como não confiável.':ltp.reason||'O ritmo não está disponível ou válido para toda a atividade.';
  }
  const lthr=threshold(metrics,'LTHR',asOf),heart=channel(blocks,'heartRate',input.averageHeartRate,duration,validHr);
  if(lthr.reason||!heart)return unavailable([paceReason,lthr.reason||'Informe FC média ou FC em todos os blocos para estimar a carga.'].filter(Boolean).join(' '),duration,{basis:'LTHR'});
  const warnings=[...lthr.warnings,HR_WARNING];
  if(paceReason)warnings.push(`${paceReason} Foi usada FC para a atividade inteira.`);
  if(heart.summary)warnings.push('Foi usada a FC média da atividade inteira, pois os blocos não descrevem todo esse canal.');
  if(input.sport==='strength')warnings.push('A estimativa por FC representa esforço cardiovascular e não quantifica a carga muscular ou mecânica da musculação.');
  return loadResult(hrBlocks(heart.segments,lthr.value),{basis:'LTHR',method:'tss-hr-estimate-v1',referenceValue:lthr.value,warnings});
}

// CSS and swim targets are seconds per 100 m. A timed rest keeps elapsed time
// but contributes no swimming distance or pace-based load.
function swimLoad(parts,css,source,warnings){
  const segments=parts.map(({durationSeconds,value,label})=>{
    const relativeIntensity=value===0?0:css.value/value;
    return {durationSeconds,intensity:value||null,intensityUnit:'s/100 m',relativeIntensity,
      points:100*durationSeconds/3600*relativeIntensity**2,...(label?{label}:{})};
  });
  return loadResult(segments,{basis:'CSS',method:'tss-pace-css-estimate-v1',referenceValue:css.value,
    source,warnings:[...warnings,'Estimativa por ritmo relativo à CSS. As pausas passivas identificadas têm carga zero.']});
}

function plannedSwim(blocks,metrics,asOf){
  const css=threshold(metrics,'CSS',asOf),parts=[];
  const missing=reason=>unavailable(reason,null,{basis:'CSS',source:'planned'});
  if(css.reason)return missing(css.reason);
  for(const block of blocks){
    let value=0;
    if(!block.assumedEasy){
      const i=block.intensity;
      const target=block.prescription==='pace'?midpoint(paceText(i?.paceFast,15),paceText(i?.paceSlow,15),v=>validNumber(v,15,3600)):null;
      if(target===null)return missing('Informe o ritmo por 100 m em cada bloco para estimar a carga pela CSS.');
      value=target;
    }
    const durationSeconds=durationFor(block,value*10);
    if(!positiveDuration(durationSeconds))return missing('Recuperação nadada sem ritmo definido. Use um bloco com ritmo ou uma pausa por tempo.');
    parts.push({durationSeconds,value,label:block.label});
  }
  return swimLoad(parts,css,'planned',css.warnings);
}

function paceText(value,minimum=60){
  if(typeof value!=='string'||!/^\d{1,2}:[0-5]\d$/.test(value))return null;
  const [min,sec]=value.split(':').map(Number),pace=min*60+sec;
  return validNumber(pace,minimum,7200)?pace:null;
}
function midpoint(min,max,valid){return valid(min)&&valid(max)&&max>=min?(min+max)/2:null;}
function durationFor(block,pace=null){
  if(finite(block.durationSeconds)&&block.durationSeconds>0)return block.durationSeconds*block.count;
  if(finite(block.distanceMeters)&&block.distanceMeters>0&&finite(pace)&&pace>0)return block.distanceMeters*pace/1000*block.count;
  return null;
}
/** Planned blocks remain estimates even when their constant targets are expressed in watts. */
export function estimatePlannedTss(session,metrics,{template,asOf}={}){
  validateAsOf(asOf);
  const sport=session?.sport??session?.custom?.sport??template?.sport??'run';
  if(!SPORTS.includes(sport))return unavailable('Modalidade não reconhecida para o planejamento.',null,{source:'planned'});
  let blocks;
  try{blocks=rawBlocks(session,template);}catch(error){return unavailable(error.message,null,{source:'planned'});}
  if(sport==='swim' && !blocks.every(b=>b.assumedEasy||b.prescription==='hr'))return plannedSwim(blocks,metrics,asOf);
  if(sport==='strength'||sport==='other'||sport==='swim'){
    const durations=blocks.map(block=>durationFor(block));
    const knownDuration=durations.every(positiveDuration)?durations.reduce((sum,value)=>sum+value,0):null;
    const lthr=threshold(metrics,'LTHR',asOf);
    if(lthr.reason)return unavailable(lthr.reason,knownDuration,{basis:'LTHR',source:'planned'});
    const segments=[];
    for(const [index,block] of blocks.entries()){
      const durationSeconds=durations[index];
      if(!positiveDuration(durationSeconds))return unavailable('A estimativa por FC requer duração explícita em todos os blocos.',null,{basis:'LTHR',source:'planned'});
      const value=block.prescription==='hr'?midpoint(block.intensity?.hrMin,block.intensity?.hrMax,validHr):null;
      const assumedEasy=block.assumedEasy===true;
      if(value===null&&!assumedEasy)return unavailable('PSE não é convertida automaticamente em TSS. Para estimar carga cardiovascular, prescreva FC e registre LTHR.',knownDuration,{basis:'LTHR',source:'planned'});
      segments.push({durationSeconds,value,assumedEasy,label:block.label});
    }
    const warnings=[...lthr.warnings,HR_WARNING,'Carga cardiovascular planejada por FC; não mede carga muscular ou mecânica. Pausas sem alvo são estimadas em zona 1.'];
    return loadResult(hrBlocks(segments,lthr.value),{basis:'LTHR',method:'tss-hr-estimate-v1',referenceValue:lthr.value,warnings,source:'planned'});
  }
  if(sport==='bike'){
    const ftp=threshold(metrics,'FTP',asOf);
    if(ftp.reason)return unavailable(ftp.reason,null,{basis:'FTP',source:'planned'});
    const segments=[],warnings=[...ftp.warnings,'TSS planejado estimado por blocos constantes; não é carga de uma atividade realizada nem usa NP medida.'];
    for(const block of blocks){
      const intensity=block.intensity??{},durationSeconds=durationFor(block);
      if(durationSeconds===null)return unavailable('Ciclismo planejado por distância exige duração; potência não determina velocidade.',null,{basis:'FTP',source:'planned'});
      let value=null;
      if(block.prescription==='power')value=midpoint(intensity.powerMin,intensity.powerMax,validPower);
      else if(block.prescription==='powerPct'&&['FTP','CP'].includes(intensity.basis)){
        const percent=midpoint(intensity.percentMin,intensity.percentMax,v=>finite(v)&&v>0&&v<=400);
        let targetReference=ftp.value;
        if(intensity.basis==='CP'){
          const cp=threshold(metrics,'CP',asOf);
          if(cp.reason)return unavailable(`${cp.reason} O percentual de CP precisa ser convertido em watts antes da comparação com FTP.`,null,{basis:'FTP',source:'planned'});
          targetReference=cp.value;warnings.push(...cp.warnings,'A prescrição percentual de CP foi convertida em watts; a referência do TSS continua sendo FTP, sem equiparar CP e FTP.');
        }
        if(percent!==null)value=targetReference*percent/100;
      }else if(block.prescription==='zone'&&Object.hasOwn(BIKE_ZONE_POWER,intensity.zone)){
        value=ftp.value*BIKE_ZONE_POWER[intensity.zone];warnings.push('Zonas E/M/T/I/R usam coeficientes aproximados de potência relativos ao FTP.');
      }
      if(!validPower(value))return unavailable('Todos os blocos do ciclismo precisam de potência inferível; FC não é convertida para TSS de ciclismo.',null,{basis:'FTP',source:'planned'});
      if(block.assumedEasy)warnings.push('Pausas ativas e blocos auxiliares sem alvo explícito são estimados em zona E.');
      segments.push({durationSeconds,value,label:block.label});
    }
    return loadResult(squaredBlocks(segments,ftp.value),{basis:'FTP',method:'tss-power-average-estimate-v1',referenceValue:ftp.value,warnings,source:'planned'});
  }
  const ltp=threshold(metrics,'LTP',asOf),paceSegments=[];
  let paceReason=ltp.reason;
  if(!paceReason){
    for(const block of blocks){
      const intensity=block.intensity??{};
      let value=null;
      if(block.prescription==='pace')value=midpoint(paceText(intensity.paceFast),paceText(intensity.paceSlow),validPace);
      else if(block.prescription==='zone'&&Object.hasOwn(RUN_ZONE_SPEED,intensity.zone))value=ltp.value/RUN_ZONE_SPEED[intensity.zone];
      const durationSeconds=value===null?null:durationFor(block,value);
      if(value===null||durationSeconds===null){paceReason='Nem todos os blocos definem ritmo e duração inferíveis.';break;}
      paceSegments.push({durationSeconds,value,label:block.label});
    }
    if(!paceReason)return loadResult(squaredBlocks(paceSegments,ltp.value,{pace:true}),{basis:'LTP',method:'tss-pace-estimate-v1',referenceValue:ltp.value,source:'planned',warnings:[...ltp.warnings,'TSS estimado por ritmo; não reproduz NGP nem o algoritmo completo rTSS.','Zonas E/M/T/I/R e pausas leves usam velocidades aproximadas relativas ao limiar de ritmo.']});
  }
  const lthr=threshold(metrics,'LTHR',asOf),heartSegments=[];
  if(lthr.reason)return unavailable(`${paceReason} ${lthr.reason}`,null,{basis:'LTHR',source:'planned'});
  let hasHeartTarget=false;
  for(const block of blocks){
    const intensity=block.intensity??{},durationSeconds=durationFor(block);
    if(durationSeconds===null)return unavailable('A estimativa por FC exige duração explícita em todos os blocos; distância sem velocidade não permite inferir tempo.',null,{basis:'LTHR',source:'planned'});
    const value=block.prescription==='hr'?midpoint(intensity.hrMin,intensity.hrMax,validHr):null;
    const assumedEasy=block.prescription==='zone'&&intensity.zone==='E';
    if(value===null&&!assumedEasy)return unavailable('Não há um único canal completo de ritmo ou FC para todos os blocos; o sistema não mistura silenciosamente os dois métodos.',null,{basis:'LTHR',source:'planned'});
    if(value!==null)hasHeartTarget=true;
    heartSegments.push({durationSeconds,value,assumedEasy,label:block.label});
  }
  if(!hasHeartTarget)return unavailable('Registre LTP para calcular as zonas de corrida ou prescreva FC explicitamente; LTHR não é convertido automaticamente em ritmo.',null,{basis:'LTHR',source:'planned'});
  return loadResult(hrBlocks(heartSegments,lthr.value),{basis:'LTHR',method:'tss-hr-estimate-v1',referenceValue:lthr.value,source:'planned',warnings:[...lthr.warnings,HR_WARNING,`${paceReason} Foi usada FC para a sessão inteira.`,'Blocos leves em zona E sem alvo de FC são estimados em zona 1, a 30 pontos/h.']});
}

function aggregateDays(entries,countField){
  if(!Array.isArray(entries))fail('Informe uma lista de cargas diárias.');
  const map=new Map();
  for(const entry of entries){
    if(!object(entry)||dateValue(entry.date)===null)fail('Há uma data inválida na série de cargas.');
    const missing=entry.missingCount??0,count=entry[countField]??0;
    if(!Number.isInteger(missing)||missing<0||!Number.isInteger(count)||count<0)fail('Contagens diárias devem ser inteiros não negativos.');
    if(entry.tss!==null&&(!finite(entry.tss)||entry.tss<0||entry.tss>1e12))fail('A carga diária deve ser não negativa ou nula quando desconhecida.');
    const previous=map.get(entry.date)||{knownTss:0,missingCount:0,count:0,unknown:false};
    previous.knownTss=previous.knownTss===null||entry.tss===null?null:previous.knownTss+entry.tss;
    previous.missingCount+=missing;previous.count+=count;previous.unknown ||= entry.tss===null||missing>0;
    map.set(entry.date,previous);
  }
  return map;
}
const emptyDay=()=>({knownTss:0,missingCount:0,count:0,unknown:false});

/** Daily EWMA: 1/42 and 1/7. The displayed TSB precedes the day's training. */
export function buildTrainingSeries({from,to,today,dailyActual=[],dailyPlanned=[],baseline=null}={}){
  const start=dateValue(from),end=dateValue(to),current=dateValue(today);
  if(start===null||end===null||current===null||start>end||end-start>729*DAY)fail('Use uma janela válida de até 730 dias.');
  const actual=aggregateDays(dailyActual,'activityCount'),planned=aggregateDays(dailyPlanned,'sessionCount');
  if([...actual.keys()].some(date=>date>today))fail('Atividades realizadas não podem estar no futuro.');
  let anchor,ctl,atl,initialization,hasObservedHistory=actual.size>0;
  const warnings=['Dias sem atividades registradas são considerados carga zero; confirme se o diário está completo.'];
  if(baseline!==null){
    if(!object(baseline)||dateValue(baseline.date)===null||baseline.date>today||!validNumber(baseline.ctl,0,500)||!validNumber(baseline.atl,0,500))fail('A referência inicial exige data até hoje e CTL/ATL entre 0 e 500.');
    anchor=dateValue(baseline.date);ctl=baseline.ctl;atl=baseline.atl;initialization={kind:'baseline',date:baseline.date,ctl,atl};
    if([...actual.keys()].some(date=>date<=baseline.date))warnings.push('Atividades na data da referência inicial ou anteriores não são somadas novamente; a referência representa o fim desse dia.');
  }else if(actual.size){
    const first=[...actual.keys()].sort()[0];anchor=dateValue(first)-DAY;ctl=0;atl=0;initialization={kind:'zero-before-history',date:iso(anchor),ctl:0,atl:0};
    warnings.push('CTL e ATL iniciam em zero antes da primeira atividade disponível; o histórico anterior não foi informado.');
  }else{
    anchor=current;ctl=0;atl=0;initialization={kind:'projection-bootstrap',date:today,ctl:0,atl:0};
    warnings.push('Não há histórico realizado. Os indicadores observados ficam indisponíveis; uma projeção futura parte de zero apenas como hipótese inicial.');
  }
  if(end>current)warnings.push('Datas futuras são projeções do plano selecionado; dias futuros sem sessões são considerados descanso.');
  const begin=Math.min(start,anchor+DAY);
  if(end-begin>73050*DAY)fail('O histórico excede o limite de 200 anos do cálculo.');
  const days=[];
  let unknownWarned=false;
  for(let time=begin;time<=end;time+=DAY){
    const date=iso(time),observed=actual.get(date)||emptyDay(),scheduled=planned.get(date)||emptyDay();
    const projected=time>current,entry=projected?scheduled:observed;
    const actualTss=observed.unknown?null:observed.knownTss,plannedTss=scheduled.unknown?null:scheduled.knownTss;
    const tss=entry.unknown?null:entry.knownTss;
    let dayCtl=null,dayAtl=null,tsb=null;
    if(time===anchor&&baseline!==null){dayCtl=ctl;dayAtl=atl;}
    else if(time>anchor){
      tsb=ctl===null||atl===null?null:round(ctl-atl);
      if(tss===null){
        ctl=null;atl=null;
        if(!unknownWarned){warnings.push('Há atividades ou sessões sem carga calculável. A partir desse dia, CTL/ATL e os TSB seguintes ficam indeterminados; a parte conhecida não é tratada como carga total.');unknownWarned=true;}
      }else if(ctl!==null&&atl!==null){ctl+=(tss-ctl)/42;atl+=(tss-atl)/7;}
      dayCtl=ctl;dayAtl=atl;
    }
    if(time>=start)days.push({date,tss,actualTss,plannedTss,knownActualTss:observed.knownTss,knownPlannedTss:scheduled.knownTss,
      ctl:dayCtl===null?null:round(dayCtl),atl:dayAtl===null?null:round(dayAtl),tsb,projected,
      activityCount:observed.count,sessionCount:scheduled.count,missingCount:entry.missingCount,
      actualMissingCount:observed.missingCount,plannedMissingCount:scheduled.missingCount});
  }
  return {days,warnings,baseline:baseline?{date:baseline.date,ctl:baseline.ctl,atl:baseline.atl}:null,initialization,hasObservedHistory,method:'training-series-ewma-v1',timeConstants:{atl:7,ctl:42},from,to,today};
}
