/** Deterministic execution agreement, not a statistical correlation or a clinical model. */
import { rawBlocks } from './fitness.mjs';

const finite = x => typeof x === 'number' && Number.isFinite(x);
const positive = x => finite(x) && x > 0;
const round = x => Math.round(x * 10) / 10;
const clamp = x => Math.min(1, Math.max(0, x));
const MAX_SEGMENTS = 10000;
const MAX_SAMPLE_GAP = 60;
const WEIGHTS = { duration:20, distance:15, pace:25, heartRate:15, intervals:15, recoveries:10, intensity:25 };
const LABELS = { duration:'Tempo total', distance:'Distância total', pace:'Ritmo por trecho', heartRate:'Frequência cardíaca por trecho', intervals:'Estímulos e sequência', recoveries:'Pausas programadas', intensity:'Intensidade prescrita' };
const pace = value => typeof value === 'string' && /^\d{1,2}:[0-5]\d$/.test(value) ? Number(value.split(':')[0])*60+Number(value.split(':')[1]) : null;
const range = (a,b=a) => positive(a)&&positive(b)&&b>=a ? [a,b] : null;
const midpoint = r => r ? (r[0]+r[1])/2 : null;
const ratioScore = (value,target,tolerance=.5) => {
  if(!finite(value)||value<0||!target)return null;
  const nearest=Math.min(target[1],Math.max(target[0],value));
  return clamp(1-Math.abs(value-nearest)/(nearest*tolerance));
};

export function adherenceBand(score) {
  if(!finite(score))return {key:'unknown',label:'Sem dados',color:'#667085'};
  if(score<40)return {key:'very-low',label:'Muito baixa',color:'#b42318'};
  if(score<60)return {key:'low',label:'Baixa',color:'#b54708'};
  if(score<80)return {key:'moderate',label:'Moderada',color:'#8b6508'};
  if(score<90)return {key:'high',label:'Alta',color:'#267848'};
  return {key:'very-high',label:'Muito alta',color:'#146647'};
}

/** rawBlocks preserves aggregate-row order, but repeats MUST be interleaved with recovery. */
function plannedSegments(prescription,plannedLoad) {
  const p=prescription?.custom||prescription||{},rows=rawBlocks(p);
  const frozen=plannedLoad?.blocks?.length===rows.length?plannedLoad.blocks:[];
  const segments=[];
  const target=(row,index)=>{
    const i=row.intensity||{},f=frozen[index];
    let paceTarget=row.prescription==='pace'?range(pace(i.paceFast),pace(i.paceSlow)):null;
    if(p.sport==='swim' && paceTarget)paceTarget=paceTarget.map(seconds=>seconds*10);
    let heartTarget=row.prescription==='hr'?range(i.hrMin,i.hrMax):null;
    let estimated=false;
    // The legacy load model assumes easy running for implicit recovery. That is
    // a TSS assumption, not a coach-prescribed recovery pace: standing rest is valid.
    if(row.prescription==='zone'&&f&&!(row.label==='Recuperação'&&row.assumedEasy)){
      if(f.intensityUnit==='s/km')paceTarget=range(f.intensity);
      if(f.intensityUnit==='m/s'&&positive(f.intensity))paceTarget=range(1000/f.intensity);
      if(f.intensityUnit==='bpm')heartTarget=range(f.intensity);
      estimated=!!(paceTarget||heartTarget);
    }
    const role=row.label==='Recuperação'?'recovery':row.label==='Aquecimento'?'warmup':row.label==='Desaquecimento'?'cooldown':'work';
    return {role,label:row.label,axis:positive(row.durationSeconds)?'time':'distance',duration:range(row.durationSeconds),distance:range(row.distanceMeters),pace:paceTarget,heartRate:heartTarget,estimated,unsupported:!paceTarget&&!heartTarget&&!row.assumedEasy&&['rpe','zone','power','powerPct'].includes(row.prescription)};
  };
  const add=segment=>{if(segments.length>=MAX_SEGMENTS)throw Error('A sessão excede o limite de trechos analisáveis.');segments.push({...segment});};
  for(let i=0;i<rows.length;i++){
    const row=rows[i],work=target(row,i),next=rows[i+1];
    if(next?.label==='Recuperação'&&row.label!=='Recuperação'){
      const recovery=target(next,i+1);
      for(let repeat=0;repeat<row.count;repeat++){add(work);if(repeat<next.count)add(recovery);}
      i++;
    }else for(let repeat=0;repeat<row.count;repeat++)add(work);
  }
  for(const segment of segments){
    if(!segment.duration&&segment.distance&&segment.pace)segment.duration=[segment.distance[0]*segment.pace[0]/1000,segment.distance[1]*segment.pace[1]/1000];
    if(!segment.distance&&segment.duration&&segment.pace)segment.distance=[segment.duration[0]*1000/segment.pace[1],segment.duration[1]*1000/segment.pace[0]];
  }
  const originalIntervals=(Array.isArray(p.blocks)&&p.blocks.some(b=>b.kind==='interval'))||!!p.work||['warmup','main','cooldown'].some(k=>p[k]?.some?.(b=>b.kind==='interval'));
  return {segments,intervals:originalIntervals,sport:prescription?.sport||p.sport||'run'};
}

function actualData(records) {
  const atoms=[],typed=[];let time=0,distance=0,knownDistance=true,typedComplete=true,granular=true,hasGaps=false;
  for(const record of records){
    const input=record.input||{},duration=input.durationSeconds,offset=time;
    if(!positive(duration))return null;
    // Some provider series use recording time without locating paused periods.
    // Keep those samples for inspection but do not align them to prescribed intervals.
    const samples=input.timelineReliable===false?[]:Array.isArray(input.samples)?input.samples:[];
    const blocks=input.timelineReliable===false?[]:Array.isArray(input.blocks)?input.blocks:[];
    if(blocks.some(b=>finite(b.distanceMeters)&&positive(b.paceSecondsPerKm)&&input.paceReliable!==false&&(b.distanceMeters===0||Math.abs(b.durationSeconds*1000/b.distanceMeters-b.paceSecondsPerKm)>b.paceSecondsPerKm*.01)))return null;
    if(positive(input.distanceMeters)&&blocks.length&&blocks.every(b=>finite(b.distanceMeters)&&b.distanceMeters>=0)){
      const summed=blocks.reduce((n,b)=>n+b.distanceMeters,0);
      if(Math.abs(summed-input.distanceMeters)>Math.max(5,input.distanceMeters*.01))return null;
    }
    let measuredDistance=finite(input.distanceMeters)&&input.distanceMeters>=0?input.distanceMeters:null;
    if(measuredDistance===null&&samples.length>1&&samples.every(s=>finite(s.distanceMeters)))measuredDistance=samples.at(-1).distanceMeters-samples[0].distanceMeters;
    if(measuredDistance===null&&blocks.length&&blocks.every(b=>finite(b.distanceMeters)&&b.distanceMeters>=0))measuredDistance=blocks.reduce((n,b)=>n+b.distanceMeters,0);
    if(measuredDistance===null)knownDistance=false;else distance+=measuredDistance;
    const roles=blocks.length&&blocks.every(b=>['work','recovery','warmup','cooldown'].includes(b.kind)&&positive(b.durationSeconds))&&Math.abs(blocks.reduce((n,b)=>n+b.durationSeconds,0)-duration)<=1;
    if(!roles)typedComplete=false;
    if(roles){let cursor=offset;for(const block of blocks){typed.push({start:cursor,end:cursor+block.durationSeconds,role:block.kind,distance:finite(block.distanceMeters)?block.distanceMeters:null});cursor+=block.durationSeconds;}}
    const add=(start,end,meters,heartRate,paceValue=null)=>{
      if(end<=start)return;
      atoms.push({start:offset+start,end:offset+end,distance:finite(meters)&&meters>=0?meters:null,heartRate:positive(heartRate)?heartRate:null,pace:input.paceReliable===false?null:finite(meters)?(meters>0?(end-start)*1000/meters:Infinity):positive(paceValue)?paceValue:null});
    };
    if(samples.length>1){
      if(samples.length>20000||samples.some((s,i)=>!finite(s.elapsedSeconds)||s.elapsedSeconds<0||s.elapsedSeconds>duration||(i>0&&s.elapsedSeconds<=samples[i-1].elapsedSeconds)))return null;
      if(samples[0].elapsedSeconds>0)add(0,samples[0].elapsedSeconds,null,null);
      for(let i=1;i<samples.length;i++){
        const a=samples[i-1],b=samples[i],gap=b.gapBefore===true||b.elapsedSeconds-a.elapsedSeconds>MAX_SAMPLE_GAP;
        const meters=finite(a.distanceMeters)&&finite(b.distanceMeters)&&b.distanceMeters>=a.distanceMeters?b.distanceMeters-a.distanceMeters:null;
        const heart=positive(a.heartRate)&&positive(b.heartRate)?(a.heartRate+b.heartRate)/2:null;
        hasGaps||=gap;add(a.elapsedSeconds,b.elapsedSeconds,gap?null:meters,gap?null:heart);
      }
      if(samples.at(-1).elapsedSeconds<duration)add(samples.at(-1).elapsedSeconds,duration,null,null);
    }else if(blocks.length&&blocks.every(b=>positive(b.durationSeconds))&&Math.abs(blocks.reduce((n,b)=>n+b.durationSeconds,0)-duration)<=1){
      let cursor=0;for(const b of blocks){const meters=finite(b.distanceMeters)?b.distanceMeters:positive(b.paceSecondsPerKm)?b.durationSeconds*1000/b.paceSecondsPerKm:null;add(cursor,cursor+b.durationSeconds,meters,b.heartRate,b.paceSecondsPerKm);cursor+=b.durationSeconds;}
    }else{
      granular=false;add(0,duration,measuredDistance,input.averageHeartRate,input.paceSecondsPerKm);
    }
    time+=duration;
  }
  return {atoms,typed:typedComplete?typed:null,duration:time,distance:knownDistance?distance:null,granular,hasGaps};
}

function alignRoles(expected,actual) {
  // At most 10,000 × 200 cells for one activity; guard multi-activity combinations too.
  if(expected.length*actual.length>2000000)return null;
  const width=actual.length+1,trace=new Uint8Array((expected.length+1)*width);
  let prev=Float64Array.from({length:width},(_,i)=>i);
  for(let i=1;i<=expected.length;i++){
    const cur=new Float64Array(width);cur[0]=i;
    for(let j=1;j<width;j++){
      const e=expected[i-1],a=actual[j-1],dose=ratioScore(a.end-a.start,e.duration);
      const match=prev[j-1]+(e.role===a.role?(dose===null?0:(1-dose)*.2):2),skip=prev[j]+1,extra=cur[j-1]+1;
      cur[j]=Math.min(match,skip,extra);trace[i*width+j]=cur[j]===match?0:cur[j]===skip?1:2;
    }prev=cur;
  }
  const pairs=new Array(expected.length).fill(null);let i=expected.length,j=actual.length;
  while(i||j){if(!j){i--;continue;}if(!i){j--;continue;}const step=trace[i*width+j];if(step===0){if(expected[i-1].role===actual[j-1].role)pairs[i-1]=actual[j-1];i--;j--;}else if(step===1)i--;else j--;}
  return pairs;
}

function timelinePairs(expected,data) {
  let cursor=0,atomIndex=0;const pairs=[];
  for(const e of expected){
    const start=cursor;
    if(e.axis==='time'&&e.duration){cursor+=midpoint(e.duration);pairs.push({start,end:Math.min(cursor,data.duration),truncated:cursor>data.duration});continue;}
    if(e.distance){
      let remaining=midpoint(e.distance),end=start,unknown=false;
      while(atomIndex<data.atoms.length&&remaining>1e-7){
        const a=data.atoms[atomIndex];if(a.end<=end){atomIndex++;continue;}
        const available=a.end-Math.max(end,a.start),meters=a.distance===null?null:a.distance*available/(a.end-a.start);
        if(meters===null){unknown=true;break;}
        if(meters>=remaining&&meters>0){end=Math.max(end,a.start)+available*remaining/meters;remaining=0;}
        else{remaining-=meters;end=a.end;atomIndex++;}
      }
      if(unknown){pairs.push(null);continue;}cursor=end;pairs.push({start,end,truncated:remaining>1e-7});continue;
    }
    pairs.push(null);
  }
  return pairs;
}

function segmentObservation(segment,pair,data,state) {
  if(!pair||pair.end<=pair.start)return {duration:0,distance:null,speed:null,pace:null,heartRate:null,paceCoverage:0,heartCoverage:0};
  const duration=pair.end-pair.start;let distance=0,distanceKnown=true,paceSum=0,paceTime=0,heartSum=0,heartTime=0;
  while(state.index<data.atoms.length&&data.atoms[state.index].end<=pair.start)state.index++;
  for(let i=state.index;i<data.atoms.length&&data.atoms[i].start<pair.end;i++){
    const a=data.atoms[i],overlap=Math.max(0,Math.min(a.end,pair.end)-Math.max(a.start,pair.start));if(!overlap)continue;
    if(a.distance===null)distanceKnown=false;else distance+=a.distance*overlap/(a.end-a.start);
    if(segment.pace&&a.pace!==null){paceSum+=(a.pace===Infinity?0:ratioScore(a.pace,segment.pace,.3))*overlap;paceTime+=overlap;}
    if(segment.heartRate&&a.heartRate!==null){heartSum+=ratioScore(a.heartRate,segment.heartRate,.3)*overlap;heartTime+=overlap;}
  }
  return {duration,distance:distanceKnown?distance:null,speed:distanceKnown?distance/duration:null,pace:paceTime?paceSum/paceTime:null,heartRate:heartTime?heartSum/heartTime:null,paceCoverage:paceTime/duration,heartCoverage:heartTime/duration};
}

function finish(components,warnings,extra={}) {
  const expected=components.reduce((sum,c)=>sum+c.weight,0),observed=components.reduce((sum,c)=>sum+(c.score===null?0:c.weight*c.coverage/100),0);
  const coveragePercent=expected?round(100*observed/expected):0;
  const confidence=observed===0?'insufficient':Math.abs(observed-expected)<1e-9&&!extra.summaryOnly?'complete':'partial';
  const rawScore=observed?components.reduce((sum,c)=>sum+(c.score===null?0:c.score*c.weight*c.coverage/100),0)/observed:null;
  let score=rawScore===null?null:rawScore>=100-1e-9?100:Math.min(99.9,round(rawScore));
  if(confidence==='partial'&&score!==null)score=Math.min(99,score);
  return {version:'adherence-v1',score,coveragePercent,confidence,band:adherenceBand(score),components,warnings:[...new Set(warnings)],...extra};
}

export function analyzeSessionAdherence(prescription,plannedLoad,activities=[],options={}) {
  const warnings=[],components=[];
  const component=(key,value,coverage=1,reason=null,extra={})=>components.push({key,label:LABELS[key],score:finite(value)?clamp(value)*100:null,weight:WEIGHTS[key],coverage:finite(value)?clamp(coverage)*100:0,reason,...extra});
  const seen=new Set();
  const records=(Array.isArray(activities)?activities:[]).filter(a=>{if(!a)return false;if(a.id&&seen.has(a.id))return false;if(a.id)seen.add(a.id);return true;});
  if(records.length>50||records.reduce((n,a)=>n+(Array.isArray(a.input?.samples)?a.input.samples.length:0),0)>200000)return finish([],['O conjunto excede o limite de atividades ou amostras desta análise.']);
  if(options.missingActivityCount>0||records.some(a=>a.deleted_at||a.deletedAt))return finish([],['Há atividades vinculadas indisponíveis; a análise completa aguarda dados válidos.']);
  if(options.status==='not_done'&&!records.length)return {version:'adherence-v1',score:0,coveragePercent:100,confidence:'complete',band:adherenceBand(0),components:[],warnings:['Sessão explicitamente registrada como não realizada.'],reason:'not_done'};
  if(!records.length)return finish([],['Nenhuma atividade disponível para análise.']);
  let plan;try{plan=plannedSegments(prescription,plannedLoad);}catch{return finish([],['A prescrição não contém uma estrutura válida para análise.']);}
  if(records.some(a=>(a.input?.sport||a.sport)!==plan.sport))return {version:'adherence-v1',score:0,coveragePercent:100,confidence:'complete',band:adherenceBand(0),components:[],warnings:['A atividade realizada é de outra modalidade.'],reason:'different_sport'};
  const data=actualData(records);if(!data)return finish([],['As medidas da atividade são inválidas ou incompletas.']);
  const expected=plan.segments;
  if(!expected.length)return finish([],['A prescrição não possui trechos analisáveis.']);
  if(data.hasGaps)warnings.push('Lacunas de gravação marcadas no arquivo ou maiores que 60 segundos preservam o tempo decorrido, mas não inventam ritmo ou FC nesse intervalo.');
  if(expected.some(s=>s.estimated))warnings.push('Alvos por zona usam as estimativas congeladas na publicação; não representam medidas laboratoriais.');
  if(records.length>1)warnings.push('As atividades foram concatenadas na ordem registrada; o tempo entre arquivos não foi inventado.');
  for(const key of ['duration','distance']){
    if(expected.every(s=>s[key])){const target=[0,0];for(const s of expected){target[0]+=s[key][0];target[1]+=s[key][1];}component(key,ratioScore(data[key],target),1,data[key]===null?'Medida realizada não disponível.':null,{planned:target,actual:data[key]});}
    // A subtotal is not a whole-session target. Its prescribed dose is checked below.
  }
  const typedPairs=data.typed?alignRoles(expected,data.typed):null;
  const pairs=typedPairs||timelinePairs(expected,data),observations=[],state={index:0};
  for(let i=0;i<expected.length;i++)observations.push(segmentObservation(expected[i],pairs[i],data,state));
  for(const key of ['pace','heartRate']){
    const indexes=expected.flatMap((s,i)=>s[key]?[i]:[]);if(!indexes.length)continue;
    if(plan.intervals&&!data.granular){component(key,null,0,'A média da sessão não permite conferir os estímulos e as pausas.');continue;}
    let numerator=0,known=0,total=0;
    for(const i of indexes){const e=expected[i],o=observations[i],weight=midpoint(e.duration)||o.duration||1;total+=weight;const tailCoverage=pairs[i]?.truncated?Math.min(1,o.duration/weight):1;const coverage=o[key==='pace'?'paceCoverage':'heartCoverage']*tailCoverage;if(o[key]!==null){numerator+=o[key]*weight*coverage;known+=weight*coverage;}else if(typedPairs&&pairs[i]===null){known+=weight;}}
    component(key,known?numerator/known:null,total?known/total:0,known<total?'Canal ausente em parte dos trechos prescritos.':null);
  }
  if(expected.some(s=>s.unsupported))component('intensity',null,0,'A intensidade por PSE/potência ou zona sem alvo congelado não possui uma medida comparável nesta análise.');
  if(plan.intervals||expected.length>1){
    for(const [key,role] of [['intervals','work'],['recoveries','recovery']]){
      const indexes=expected.flatMap((s,i)=>(role==='work'?s.role!=='recovery':s.role==='recovery')?[i]:[]);if(!indexes.length)continue;
      if(!typedPairs&&!data.granular){component(key,null,0,'Importe a série temporal ou informe blocos identificados para verificar a sequência.');continue;}
      let sum=0,known=0;
      for(const i of indexes){
        const e=expected[i],o=observations[i];
        if(typedPairs&&pairs[i]===null){known++;continue;}
        const values=[];
        if(e.duration)values.push(ratioScore(o.duration,e.duration));
        if(e.distance&&o.distance!==null)values.push(ratioScore(o.distance,e.distance));
        if(!typedPairs){
          // A time window alone cannot prove a repetition or a recovery happened.
          const channels=[o.pace,o.heartRate].filter(finite);
          if(!channels.length&&e.role==='recovery'&&finite(o.speed)){
            const previous=expected[i-1],observedWork=observations[i-1]?.speed;
            const reference=positive(observedWork)?observedWork:previous?.pace?1000/previous.pace[1]:null;
            if(reference)channels.push(clamp((reference-o.speed)/(reference*.1)));
          }
          if(!channels.length)continue;
          values.push(...channels);
        }
        const valid=values.filter(finite);if(valid.length){known++;sum+=Math.min(...valid);}
      }
      const actualRoleCount=data.typed?.filter(a=>role==='work'?a.role!=='recovery':a.role==='recovery').length;
      const denominator=typedPairs?Math.max(indexes.length,actualRoleCount):indexes.length;
      component(key,known?sum/(typedPairs?denominator:known):null,typedPairs?1:known/indexes.length,known<indexes.length?'Faltam dados para identificar parte dos estímulos/pausas.':null);
    }
  }
  if(!data.granular)warnings.push('A análise usa médias da atividade; oscilações dentro do treino não podem ser verificadas.');
  if(!typedPairs&&plan.intervals&&data.granular)warnings.push('Os trechos foram confrontados na sequência temporal prescrita; voltas automáticas não são repetições declaradas. Pausas sem alvo de intensidade são inferidas pela redução de velocidade (10% ou mais recebe concordância estrutural integral).');
  const result=finish(components,warnings,{expectedSegments:expected.length,observedSegments:data.typed?.length||null,summaryOnly:!data.granular&&expected.some(s=>s.pace||s.heartRate)});
  if(result.confidence!=='complete')result.warnings.push('Nota parcial: confira a cobertura de dados antes de comparar sessões. Dados ausentes não recebem zero.');
  return result;
}
