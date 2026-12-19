/** Pure conversion of an explicitly authorized Strava activity, without inventing sensors. */
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const positive=x=>finite(x)&&x>0;
const fail=message=>{throw Object.assign(Error(message),{status:422});};
export function stravaActivityId(value){const x=value&&typeof value==='object'?(value.id_str??value.id):value;if(typeof x==='string'&&/^[1-9]\d{0,19}$/.test(x))return x;if(Number.isSafeInteger(x)&&x>0)return String(x);fail('Identificador do Strava inválido ou sem precisão.');}
export function stravaHistoryWindow(months,now=new Date()){
 if(![1,2,3,6].includes(months)||!Number.isFinite(now.valueOf()))fail('Escolha histórico de 1, 2, 3 ou 6 meses.');
 const end=new Date(now),start=new Date(now),day=start.getUTCDate();start.setUTCDate(1);start.setUTCMonth(start.getUTCMonth()-months);const last=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();start.setUTCDate(Math.min(day,last));
 return {months,after:Math.floor(start.valueOf()/1000),before:Math.floor(end.valueOf()/1000),page:1};
}
export function stravaImportMetadata(activity){
 const kind=typeof activity?.sport_type==='string'?activity.sport_type:typeof activity?.type==='string'?activity.type:'';
 let category='unknown';
 if(['Run','TrailRun','VirtualRun'].includes(kind))category=kind==='VirtualRun'||activity.trainer===true?'run_indoor':'run';
 else if(['Ride','VirtualRide','MountainBikeRide','GravelRide','EBikeRide','EMountainBikeRide'].includes(kind))category=kind==='VirtualRide'||activity.trainer===true?'bike_indoor':'bike';
 else if(['WeightTraining','Crossfit'].includes(kind))category='strength';
 else if(kind==='Swim')category='swim';
 else if(kind.trim())category='other';
 // Strava reports a model name, not a stable individual hardware identifier.
 const model=typeof activity?.device_name==='string'?activity.device_name.trim().slice(0,100):'';
 const deviceId=model?'model:'+model:null,deviceName=model?model+' (modelo)':null;
 return {category,deviceId,deviceName};
}
export function mapStravaActivity(activity,streams={}){
 if(!activity||typeof activity!=='object')fail('Atividade Strava inválida.');
 const externalId=stravaActivityId(activity),duration=activity.elapsed_time;
 if(!positive(duration)||duration>86400)fail('A atividade precisa ter duração entre zero e 24 horas.');
 const start=new Date(activity.start_date);if(!Number.isFinite(start.valueOf())||start.getUTCFullYear()<2000)fail('Data da atividade Strava inválida.');
 const kind=activity.sport_type||activity.type;
 const sport=['Run','TrailRun','VirtualRun'].includes(kind)?'run':['Ride','VirtualRide','MountainBikeRide','GravelRide','EBikeRide','EMountainBikeRide'].includes(kind)?'bike':['WeightTraining','Crossfit'].includes(kind)?'strength':kind==='Swim'?'swim':'other';
 const metadata=stravaImportMetadata(activity);
 const warnings=[],input={sport,durationSeconds:duration,startedAt:start.toISOString(),source:{format:'strava',fileName:'Strava',...metadata},paceReliable:true};
 if(finite(activity.moving_time)&&activity.moving_time>=0&&activity.moving_time<=duration)input.movingSeconds=activity.moving_time;
 if(positive(activity.distance)&&activity.distance<=2000000)input.distanceMeters=activity.distance;
 if(['run','swim'].includes(sport)&&positive(input.distanceMeters))input.paceSecondsPerKm=duration*1000/input.distanceMeters;
 if(finite(activity.average_heartrate)&&activity.average_heartrate>=20&&activity.average_heartrate<=260)input.averageHeartRate=activity.average_heartrate;
 if(sport==='bike'&&activity.device_watts===true&&finite(activity.average_watts)&&activity.average_watts>=0&&activity.average_watts<=3000)input.averagePowerWatts=activity.average_watts;
 else if(sport==='bike'&&finite(activity.average_watts))warnings.push('Potência estimada pelo Strava não foi usada como medição de potência.');
 const channel=key=>Array.isArray(streams?.[key]?.data)?streams[key].data:null;
 const times=channel('time'),distances=channel('distance'),hearts=channel('heartrate'),watts=sport==='bike'&&activity.device_watts===true?channel('watts'):null;
 if(times&&times.length>=2&&times.length<=200000&&times.every((v,i)=>finite(v)&&v>=0&&v<=duration&&(i===0||v>times[i-1]))){
  let distanceValid=distances?.length===times.length&&distances.every((v,i)=>finite(v)&&v>=0&&v<=2000000&&(!input.distanceMeters||v<=input.distanceMeters+1)&&(i===0||v>=distances[i-1]));
  if(distanceValid&&times[0]===0&&times.at(-1)===duration&&input.distanceMeters&&Math.abs(distances.at(-1)-distances[0]-input.distanceMeters)>1){distanceValid=false;warnings.push('A distância da série temporal difere do total; o canal temporal de distância não foi utilizado.');}
  const indexes=times.length<=20000?times.map((_,i)=>i):Array.from({length:20000},(_,i)=>Math.round(i*(times.length-1)/19999));
  if(times.length>20000)warnings.push(`A série de ${times.length} pontos foi reamostrada para 20.000 pontos; pequenas oscilações podem não estar representadas.`);
  input.samples=indexes.map((index,j)=>{
   const sample={elapsedSeconds:times[index]};if(distanceValid)sample.distanceMeters=distances[index];
   const hr=hearts?.[index];if(finite(hr)&&hr>=20&&hr<=260)sample.heartRate=hr;
   const power=watts?.length===times.length?watts[index]:null;if(finite(power)&&power>=0&&power<=3000)sample.powerWatts=power;
   if(j>0){const prev=indexes[j-1];for(let k=prev+1;k<=index;k++)if(times[k]-times[k-1]>60){sample.gapBefore=true;break;}}
   return sample;
  });
  if(!distanceValid&&sport==='run')warnings.push('O arquivo não forneceu uma série de distância válida para conferir o ritmo por trecho.');
 }else warnings.push('Série temporal indisponível: a análise usa somente as medidas agregadas disponíveis.');
 if(input.averageHeartRate===undefined&&!input.samples?.some(s=>s.heartRate!==undefined))warnings.push('Frequência cardíaca não fornecida pelo Strava.');
 if(input.movingSeconds!==undefined&&input.movingSeconds<duration)warnings.push('O tempo utilizado inclui as pausas; o tempo em movimento não substitui o tempo decorrido.');
 input.importWarnings=warnings;
 const performedOn=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(start);
 return {externalId,name:typeof activity.name==='string'&&activity.name.trim()?activity.name.trim().slice(0,100):'Atividade do Strava',performedOn,input,warnings,...metadata};
}
