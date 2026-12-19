/** Pure, shared estimation routines. Methods and assumptions: docs/METODOLOGIA_APTIDAO.md. */
export const METRIC_INFO=Object.freeze({
  VDOT:{label:'VDOT',unit:'pontos',min:5,max:150},
  FTP:{label:'FTP',unit:'W',min:1,max:2000},
  CP:{label:'Potência crítica',unit:'W',min:1,max:2000},
  CS:{label:'Velocidade crítica',unit:'m/s',min:0.1,max:15},
  CSS:{label:'Ritmo crítico de natação (CSS)',unit:'s/100 m',min:30,max:1800},
  LTP:{label:'Ritmo de limiar',unit:'s/km',min:120,max:1800},
  LTHR:{label:'Frequência cardíaca de limiar',unit:'bpm',min:40,max:230},
});
export const ZONE_FACTORS=Object.freeze({
  // Approximation carried forward from this project's Python model; not official V.O2 tables.
  VDOT:{E:0.715,M:0.85,T:0.90,I:0.985,R:1.075},
  CS:{E:0.75,M:0.90,T:1,I:1.08,R:1.18},
  FTP:{E:0.65,M:0.85,T:1,I:1.10,R:1.30},
  CP:{E:0.65,M:0.85,T:1,I:1.10,R:1.30},
});
const DAY=86400000;
// Assessment dates and backend future-date validation share the Brazilian calendar.
const assessmentDayFormatter=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'});
const finite=(value)=>typeof value==='number'&&Number.isFinite(value);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=message=>{throw Object.assign(new Error(message),{status:422});};
const positive=(value,label,max=1e9)=>{if(!finite(value)||value<=0||value>max)fail(`${label}: informe um número positivo válido.`);return value;};
const rounded=(value,digits=6)=>Number(value.toFixed(digits));
export function validateMetricValue(metric,value){
  if(!Object.hasOwn(METRIC_INFO,metric))fail('Métrica não reconhecida.');
  const info=METRIC_INFO[metric];
  if(!finite(value)||value<info.min||value>info.max)fail(`${info.label}: use um valor entre ${info.min} e ${info.max} ${info.unit}.`);
  return value;
}
function dayValue(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;
  const time=Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value?time:null;
}
function currentAssessmentDay(now){
  // A date-only test/reference input denotes a calendar day, not midnight UTC.
  if(typeof now==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(now))return dayValue(now);
  const instant=now instanceof Date?now:new Date(now);
  if(!Number.isFinite(instant.getTime()))return null;
  const parts=Object.fromEntries(assessmentDayFormatter.formatToParts(instant).map(part=>[part.type,part.value]));
  return dayValue(`${parts.year}-${parts.month}-${parts.day}`);
}
export function assessmentStatus(assessment,{now=new Date(),reviewDays=84}={}){
  if(!Number.isInteger(reviewDays)||reviewDays<1||reviewDays>730)fail('O prazo de reavaliação deve ser um inteiro entre 1 e 730 dias.');
  if(!assessment)return {status:'missing',ageDays:null,reviewDays,dueAt:null};
  const when=dayValue(assessment.assessedAt??assessment.assessed_at);
  const today=currentAssessmentDay(now);
  if(when===null||today===null||when>today)return {status:'invalid',ageDays:null,reviewDays,dueAt:null};
  const ageDays=Math.floor((today-when)/DAY);
  return {status:ageDays>=reviewDays?'due':'current',ageDays,reviewDays,dueAt:new Date(when+reviewDays*DAY).toISOString().slice(0,10)};
}
/** Ordinary least squares: response = slope * duration + intercept. */
function linearFit(efforts,metric){
  if(!Array.isArray(efforts)||efforts.length<2||efforts.length>20)fail('Informe de 2 a 20 esforços, com durações diferentes.');
  const data=efforts.map(e=>{
    if(!object(e))fail('Esforço inválido.');
    const t=positive(e.durationSeconds,'Duração do esforço',7200);
    if(t<30)fail('Use esforços com pelo menos 30 segundos; registre a duração em segundos.');
    const response=metric==='CS'?positive(e.distanceMeters,'Distância',100000):positive(e.powerWatts,'Potência média',3000)*t;
    return {t,response,intensity:response/t};
  }).sort((a,b)=>a.t-b.t);
  if(new Set(data.map(e=>e.t)).size!==data.length)fail('As durações dos esforços devem ser diferentes.');
  for(let i=1;i<data.length;i++){
    if(data[i].intensity>=data[i-1].intensity)fail('A intensidade média deve diminuir nos esforços mais longos. Revise os resultados máximos informados.');
    if(data[i].response<=data[i-1].response)fail('Distância ou trabalho total deve aumentar com a duração do esforço.');
  }
  const n=data.length,xbar=data.reduce((s,e)=>s+e.t,0)/n,ybar=data.reduce((s,e)=>s+e.response,0)/n;
  const sxx=data.reduce((s,e)=>s+(e.t-xbar)**2,0);
  const slope=data.reduce((s,e)=>s+(e.t-xbar)*(e.response-ybar),0)/sxx;
  const intercept=ybar-slope*xbar;
  const residualSum=data.reduce((s,e)=>s+(e.response-(slope*e.t+intercept))**2,0);
  const totalSum=data.reduce((s,e)=>s+(e.response-ybar)**2,0);
  const rSquared=1-residualSum/totalSum;
  if(!finite(slope)||slope<=0||!finite(intercept)||intercept<=0||slope>=Math.min(...data.map(e=>e.intensity)))fail('Os esforços não produzem uma estimativa crítica coerente; revise os dados e o protocolo.');
  const warnings=[];
  if(n===2)warnings.push('Com dois esforços o ajuste é exato por construção; não há evidência independente da qualidade do ajuste.');
  if(n>=3&&rSquared<0.98)warnings.push('Os esforços apresentam dispersão no ajuste linear (R² < 0,98); revise o protocolo antes de usar a estimativa.');
  if(data.some(e=>e.t<120||e.t>1200))warnings.push('Há esforços fora de 2–20 minutos. Confira se o protocolo é apropriado ao modelo de dois parâmetros.');
  return {slope,intercept,rSquared,n,warnings,residualSum};
}
/** No date or history mutation: caller persists assessment provenance separately. */
export function calculateAssessment(input){
  if(!object(input))fail('Informe a avaliação.');
  const {metric}=input;
  if(!Object.hasOwn(METRIC_INFO,metric))fail('Métrica não reconhecida.');
  const method=input.method||'manual';
  let value,details={warnings:[]};
  if(method==='manual')value=validateMetricValue(metric,input.value);
  else if(metric==='VDOT'&&['race','race-result'].includes(method)){
    const distance=positive(input.raceDistanceMeters,'Distância da prova',100000);
    const seconds=positive(input.raceTimeSeconds,'Tempo da prova',86400);
    if(distance<1500||distance>42195)fail('Para esta estimativa de VDOT, use resultados entre 1.500 m e a maratona.');
    if(seconds<180)fail('Confira o tempo da prova em segundos.');
    const t=seconds/60,v=distance/t;
    const oxygenCost=-4.60+0.182258*v+0.000104*v*v;
    const fraction=0.8+0.1894393*Math.exp(-0.012778*t)+0.2989558*Math.exp(-0.1932605*t);
    value=oxygenCost/fraction;
    details={distanceMeters:distance,durationSeconds:seconds,formula:'Daniels–Gilbert approximation',warnings:['VDOT é um índice de desempenho; não equivale a VO₂máx medido em laboratório.']};
  }else if(metric==='FTP'&&['ftp20','20min','ftp-20min'].includes(method)){
    const power=positive(input.meanPower20min,'Potência média dos 20 minutos',2500);
    const factor=input.factor??0.95;
    if(!finite(factor)||factor<0.80||factor>1)fail('O fator do teste de 20 minutos deve ficar entre 0,80 e 1,00.');
    value=power*factor;
    details={meanPower20min:power,factor,warnings:['A conversão do esforço de 20 minutos é uma aproximação dependente do protocolo e do atleta.']};
  }else if(['CS','CP'].includes(metric)&&['efforts','linear','critical'].includes(method)){
    const fit=linearFit(input.efforts,metric);value=fit.slope;
    details={count:fit.n,rSquared:rounded(fit.rSquared),intercept:rounded(fit.intercept),interceptUnit:metric==='CS'?'m':'J',model:metric==='CS'?"d = CS × t + D′":"W = CP × t + W′",warnings:fit.warnings};
  }else fail('Método incompatível com a métrica selecionada.');
  validateMetricValue(metric,value);
  return {metric,value:rounded(value),unit:METRIC_INFO[metric].unit,method,details};
}
function velocityFromVdot(vdot,fraction){
  const target=validateMetricValue('VDOT',vdot)*fraction;
  return (-0.182258+Math.sqrt(0.182258**2+4*0.000104*(4.60+target)))/(2*0.000104)/60;
}
export function runningTargets(metrics,{basis='VDOT'}={}){
  if(!['VDOT','CS'].includes(basis))fail('Escolha VDOT ou velocidade crítica para a corrida.');
  const metric=metrics?.[basis],value=object(metric)?metric.value:metric;
  validateMetricValue(basis,value);
  const referenceSpeed=basis==='VDOT'?velocityFromVdot(value,ZONE_FACTORS.VDOT.T):value;
  const zones=Object.fromEntries(Object.entries(ZONE_FACTORS[basis]).map(([zone,factor])=>{
    const speed=basis==='VDOT'?velocityFromVdot(value,factor):referenceSpeed*factor;
    return [zone,{speedMetersPerSecond:rounded(speed),paceSecondsPerKm:rounded(1000/speed)}];
  }));
  return {basis,referenceSpeed:rounded(referenceSpeed),zones};
}
function metricValue(metrics,key){const entry=metrics?.[key];return object(entry)?entry.value:entry;}
function parsePace(value){
  if(typeof value!=='string'||!/^\d{1,2}:[0-5]\d$/.test(value))fail('Ritmo inválido.');
  const [m,s]=value.split(':').map(Number);return positive(m*60+s,'Ritmo',6000);
}
export function rawBlocks(session,template){
  const s=session?.custom??session;
  if(Array.isArray(s?.blocks)){
    if(!s.blocks.length||s.blocks.length>100)fail('A sessão deve conter de 1 a 100 blocos.');
    const blocks=[];
    for(const block of s.blocks){
      if(!object(block)||!['warmup','main','cooldown'].includes(block.stage)||!['continuous','interval'].includes(block.kind))fail('Bloco personalizado inválido.');
      const label={warmup:'Aquecimento',main:'Principal',cooldown:'Desaquecimento'}[block.stage];
      const reps=block.kind==='interval'?block.reps:1;
      if(!Number.isInteger(reps)||reps<1||reps>100)fail('Número de repetições inválido.');
      const part=(data,name,count,prescription,intensity,assumedEasy=false)=>{
        if(!object(data)||!['min','m','km'].includes(data.unit))fail(`${name}: medida inválida.`);
        // Zero explicitly means no pause; preserve that choice instead of inventing time.
        if(name==='Recuperação'&&data.value===0)return;
        positive(data.value,name,1e6);
        if(!count)return;
        blocks.push({label:name,count,durationSeconds:data.unit==='min'?data.value*60:null,distanceMeters:data.unit==='m'?data.value:data.unit==='km'?data.value*1000:null,prescription,intensity,assumedEasy});
      };
      part(block.work,label,reps,block.prescription,block.intensity);
      if(block.kind==='interval')part(block.recovery,'Recuperação',block.lastRecovery===true?reps:Math.max(0,reps-1),'zone',{zone:'E'},true);
    }
    return blocks;
  }
  if(s?.work&&s?.warmup){
    const reps=s.reps;
    if(!Number.isInteger(reps)||reps<1||reps>100)fail('Número de repetições inválido.');
    const count=s.lastRecovery===true?reps:Math.max(0,reps-1);
    const blocks=[];
    const add=(part,label,multiplier,intensity)=>{
      if(!object(part))fail(`${label}: bloco ausente.`);
      if(!['min','m','km'].includes(part.unit))fail(`${label}: unidade inválida.`);
      positive(part.value,label,1e6);
      if(multiplier===0)return;
      blocks.push({label,count:multiplier,durationSeconds:part.unit==='min'?part.value*60:null,distanceMeters:part.unit==='m'?part.value:part.unit==='km'?part.value*1000:null,...intensity});
    };
    add(s.warmup,'Aquecimento',1,{prescription:'zone',intensity:{zone:'E'},assumedEasy:true});
    add(s.work,'Estímulo',reps,{prescription:s.prescription,intensity:s.intensity});
    add(s.recovery,'Recuperação',count,{prescription:'zone',intensity:{zone:'E'},assumedEasy:true});
    add(s.cooldown,'Desaquecimento',1,{prescription:'zone',intensity:{zone:'E'},assumedEasy:true});
    return blocks;
  }
  const t=template??(Array.isArray(session?.main)?session:null);
  if(!t)fail('Faltam os blocos estruturados da sessão.');
  const blocks=[];
  const continuous=(segment,label)=>{
    blocks.push({label,count:1,durationSeconds:segment.duration_min==null?null:positive(segment.duration_min,label,100000)*60,distanceMeters:segment.distance_km==null?null:positive(segment.distance_km,label,10000)*1000,prescription:'zone',intensity:{zone:segment.zone}});
  };
  for(const [key,label] of [['warmup','Aquecimento'],['main','Principal'],['cooldown','Desaquecimento']]){
    if(!Array.isArray(t[key]))fail('Estrutura do modelo de sessão inválida.');
    for(const segment of t[key]){
      if(segment.kind==='interval'){
        if(!Number.isInteger(segment.reps)||segment.reps<1||segment.reps>100)fail('Repetições inválidas no modelo.');
        blocks.push({label:'Estímulo',count:segment.reps,durationSeconds:segment.work_duration_min==null?null:positive(segment.work_duration_min,'Duração',100000)*60,distanceMeters:segment.work_distance_m==null?null:positive(segment.work_distance_m,'Distância',1e6),prescription:'zone',intensity:{zone:segment.work_zone}});
        const recoveries=segment.lastRecovery===false?segment.reps-1:segment.reps;
        if(recoveries>0)blocks.push({label:'Recuperação',count:recoveries,durationSeconds:segment.recovery_duration_min==null?null:positive(segment.recovery_duration_min,'Recuperação',100000)*60,distanceMeters:segment.recovery_distance_m==null?null:positive(segment.recovery_distance_m,'Recuperação',1e6),prescription:'zone',intensity:{zone:segment.recovery_zone}});
      }else continuous(segment,label);
    }
  }
  if(!blocks.length)fail('A sessão não contém blocos.');
  return blocks;
}
/** Planned dose, not device-derived TSS/rTSS and not a prediction of adaptation. */
export function estimateSessionLoad(session,metrics,{template,runBasis='VDOT',bikeBasis='FTP'}={}){
  const sport=session?.sport??session?.custom?.sport??'run';
  let basis=sport==='bike'?bikeBasis:runBasis;
  const base={available:false,points:null,durationMinutes:null,basis,method:'normalized-block-load-v1',warnings:[],blocks:[]};
  try{
    if(!['run','bike'].includes(sport))fail('Modalidade não suportada para cálculo de carga.');
    const custom=session?.custom??session;
    if(sport==='bike'&&custom?.prescription==='powerPct')basis=custom.intensity?.basis??bikeBasis;
    if(sport==='bike'&&Array.isArray(custom?.blocks)){
      const references=new Set(custom.blocks.filter(b=>b.prescription==='powerPct').map(b=>b.intensity?.basis));
      if(references.size>1)fail('Uma sessão não pode combinar percentuais de FTP e CP; escolha a mesma referência em todos os blocos.');
      if(references.size===1)basis=[...references][0];
    }
    base.basis=basis;
    if(!(sport==='run'?['VDOT','CS']:['FTP','CP']).includes(basis))fail('Selecione uma referência de aptidão compatível com a modalidade.');
    const value=metricValue(metrics,basis);
    if(!finite(value))fail(`Registre uma avaliação de ${METRIC_INFO[basis].label} para estimar a carga.`);
    validateMetricValue(basis,value);
    const targets=sport==='run'?runningTargets(metrics,{basis}):null;
    const reference=sport==='run'?targets.referenceSpeed:value;
    let totalSeconds=0,totalPoints=0;
    const warnings=new Set();
    const evaluated=[];
    for(const block of rawBlocks(session,template)){
      const i=block.intensity??{};
      let intensity;
      if(block.prescription==='zone'){
        if(!Object.hasOwn(ZONE_FACTORS[basis],i.zone))fail('Zona sem conversão definida para esta referência.');
        intensity=sport==='run'?targets.zones[i.zone].speedMetersPerSecond:reference*ZONE_FACTORS[basis][i.zone];
        warnings.add('Intensidades por zona usam os coeficientes aproximados documentados pelo sistema.');
      }else if(block.prescription==='pace'&&sport==='run'){
        const fast=parsePace(i.paceFast),slow=parsePace(i.paceSlow);
        if(fast>slow)fail('Faixa de ritmo invertida.');
        intensity=1000/((fast+slow)/2);warnings.add('Foi usado o ponto médio da faixa de ritmo prescrita.');
      }else if(block.prescription==='power'&&sport==='bike'){
        const min=positive(i.powerMin,'Potência mínima',3000),max=positive(i.powerMax,'Potência máxima',3000);
        if(min>max)fail('Faixa de potência invertida.');
        intensity=(min+max)/2;warnings.add('Foi usado o ponto médio da faixa de potência prescrita.');
      }else if(block.prescription==='powerPct'&&sport==='bike'){
        const min=positive(i.percentMin,'Percentual mínimo',500),max=positive(i.percentMax,'Percentual máximo',500);
        if(min>max)fail('Faixa de percentual invertida.');
        if(i.basis!==basis)fail('A referência da prescrição e a referência de carga devem coincidir.');
        intensity=reference*((min+max)/200);warnings.add('Foi usado o ponto médio da faixa percentual prescrita.');
      }else fail('A prescrição por FC/PSE não define velocidade ou potência suficiente para esta estimativa.');
      let duration=block.durationSeconds;
      if(duration==null){
        if(sport==='bike')fail('Treino de bicicleta por distância exige duração estimada; potência não permite converter distância em tempo.');
        duration=positive(block.distanceMeters,'Distância')/intensity;
      }
      positive(duration,'Duração',1e9);
      const seconds=duration*block.count,relative=intensity/reference;
      const points=100*seconds/3600*relative**2;
      if(block.assumedEasy)warnings.add('Aquecimento, pausas ativas e desaquecimento são estimados em intensidade leve (zona E).');
      evaluated.push({label:block.label,count:block.count,durationSeconds:rounded(seconds),intensity:rounded(intensity),intensityUnit:sport==='run'?'m/s':'W',relativeIntensity:rounded(relative),points:rounded(points)});
      totalSeconds+=seconds;totalPoints+=points;
    }
    const assessed=metrics?.[basis];
    if(object(assessed)&&(assessed.assessedAt||assessed.assessed_at)){
      const st=assessmentStatus(assessed,{reviewDays:assessed.reviewDays??84});
      if(st.status==='due')warnings.add('A avaliação usada está com reavaliação pendente.');
      if(st.status==='invalid')fail('A avaliação usada tem uma data inválida ou futura.');
    }
    if(!finite(totalPoints)||!finite(totalSeconds))fail('A sessão excede os limites do cálculo.');
    return {...base,available:true,points:rounded(totalPoints,2),durationMinutes:rounded(totalSeconds/60,2),referenceValue:value,referenceIntensity:reference,warnings:[...warnings],blocks:evaluated};
  }catch(error){return {...base,reason:error.message,warnings:[]};}
}
