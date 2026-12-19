import {polarId,polarExerciseId} from './polar-client.mjs';
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const fail=message=>{throw Object.assign(Error(message),{status:422});};
const run=new Set(['RUNNING','ROAD_RUNNING','TRAIL_RUNNING','CROSS_COUNTRY_RUNNING','TRACK_AND_FIELD_RUNNING','JOGGING','ULTRARUNNING_RUNNING','DUATHLON_RUNNING','TRIATHLON_RUNNING','OFFROADDUATHLON_RUNNING','OFFROADTRIATHLON_RUNNING','OBSTACLE_COURSE_RACING']);
const bike=new Set(['CYCLING','ROAD_BIKING','MOUNTAIN_BIKING','GRAVEL','E_BIKE','DUATHLON_CYCLING','TRIATHLON_CYCLING','OFFROADDUATHLON_CYCLING','OFFROADTRIATHLON_CYCLING','ORIENTEERING_MTB','PARASPORTS_HAND_CYCLING']);
const strength=new Set(['STRENGTH_TRAINING','CIRCUIT_TRAINING','FUNCTIONAL_TRAINING','CALISTHENICS','CORE','KETTLEBELL','LES_MILLS_GRIT_STRENGTH']);
const swim=new Set(['SWIMMING','POOL_SWIMMING','OPEN_WATER_SWIMMING','TRIATHLON_SWIMMING','OFFROADTRIATHLON_SWIMMING']);
export function polarCategory(detail){
 const kind=typeof detail?.detailed_sport_info==='string'?detail.detailed_sport_info:typeof detail?.sport==='string'?detail.sport:'';
 if(kind==='TREADMILL_RUNNING')return 'run_indoor';if(['INDOOR_CYCLING','SPINNING','LES_MILLS_RPM','LES_MILLS_SPRINT','LES_MILLS_TRIP'].includes(kind))return 'bike_indoor';
 if(run.has(kind))return 'run';if(bike.has(kind))return 'bike';if(strength.has(kind))return 'strength';if(swim.has(kind))return 'swim';
 return kind&&kind!=='UNKNOWN'?'other':'unknown';
}
function durationSeconds(value){
 if(typeof value!=='string')fail('A Polar não forneceu duração válida.');
 const match=/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(value);
 if(!match||!match.slice(1).some(x=>x!==undefined))fail('Duração Polar inválida.');
 const duration=Number(match[1]||0)*86400+Number(match[2]||0)*3600+Number(match[3]||0)*60+Number(match[4]||0);
 if(!finite(duration)||duration<=0||duration>86400)fail('A duração Polar precisa ser positiva e de até 24 horas.');return duration;
}
function startDate(detail){
 const value=detail.start_time,offset=detail.start_time_utc_offset;
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?$/.test(value)||!Number.isInteger(offset)||offset < -840||offset > 840)fail('Data ou fuso horário Polar inválido.');
 const local=new Date(value+'Z');if(!Number.isFinite(local.valueOf())||local.getUTCFullYear()<2000||local.toISOString().slice(0,19)!==value.slice(0,19))fail('Data Polar inválida.');
 return new Date(local.valueOf()-offset*60000);
}
const sensor=value=>typeof value==='string'&&value.trim()!==''&&value.trim().toLowerCase()!=='null'&&Number.isFinite(Number(value))?Number(value):null;
function sampleChannel(detail,type,duration,warnings){
 const rows=Array.isArray(detail.samples)?detail.samples.filter(row=>String(row?.['sample-type'])===String(type)):[];
 if(rows.length!==1)return null;const row=rows[0],rate=row['recording-rate'];
 if(!Number.isInteger(rate)||rate<=0||rate>3600||typeof row.data!=='string'||row.data.length>3_000_000){warnings.push('Um canal de amostras Polar inválido foi ignorado.');return null;}
 const values=row.data.split(',');if(values.length<2||values.length>200000||(values.length-1)*rate>duration+rate){warnings.push('Um canal Polar possui quantidade ou duração de amostras incompatível.');return null;}
 return {rate,values:values.map(sensor)};
}
/** AccessLink v3 supplies a recording clock, not explicit pause timestamps. */
export function mapPolarExercise(detail){
 if(!detail||typeof detail!=='object'||Array.isArray(detail))fail('Exercício Polar inválido.');
 const externalId=polarExerciseId(detail.id),duration=durationSeconds(detail.duration),start=startDate(detail);
 let externalUserId;try{const url=new URL(detail.polar_user);if(!['www.polaraccesslink.com','polaraccesslink.com','www.polaraccesslink'].includes(url.hostname)||url.protocol!=='https:'||url.username||url.password||url.search||url.hash)throw Error();const match=/^\/v3\/users\/([1-9][0-9]{0,19})$/.exec(url.pathname);if(!match)throw Error();externalUserId=polarId(match[1]);}catch{fail('A Polar não identificou o proprietário do exercício.');}
 const category=polarCategory(detail),sport=category.startsWith('run')?'run':category.startsWith('bike')?'bike':category==='strength'?'strength':category==='swim'?'swim':'other';
 const deviceName=typeof detail.device==='string'?detail.device.trim().slice(0,100):null;
 const deviceId=typeof detail.device_id==='string'&&detail.device_id.trim()&&detail.device_id.length<=128&&!/[\x00-\x1f]/.test(detail.device_id)?detail.device_id.trim():deviceName?'model:'+deviceName:null;
 const warnings=['A Polar v3 informa duração e amostras por taxa de gravação, sem posições explícitas das pausas. A aderência usa medidas agregadas; intervalos e pausas não são confirmados por esta importação.'];
 const input={sport,durationSeconds:duration,startedAt:start.toISOString(),timelineReliable:false,paceReliable:true,source:{format:'polar',fileName:'Polar Flow',category,deviceId,deviceName}};
 if(finite(detail.distance)&&detail.distance>=0&&detail.distance<=2000000)input.distanceMeters=detail.distance;
 if(['run','swim'].includes(sport)&&input.distanceMeters>0)input.paceSecondsPerKm=duration*1000/input.distanceMeters;
 if(finite(detail.heart_rate?.average)&&detail.heart_rate.average>=20&&detail.heart_rate.average<=260)input.averageHeartRate=detail.heart_rate.average;
 const hearts=sampleChannel(detail,0,duration,warnings),distances=sampleChannel(detail,10,duration,warnings),power=sampleChannel(detail,4,duration,warnings);
 let distanceValid=!!distances,last=0;if(distances)for(const value of distances.values){if(value===null)continue;if(value<last||value<0||value>2000000||(input.distanceMeters!==undefined&&value>input.distanceMeters+1)){distanceValid=false;break;}last=value;}
 if(distanceValid&&distances.values[0]===0&&(distances.values.length-1)*distances.rate===duration&&input.distanceMeters!==undefined&&Math.abs(distances.values.at(-1)-input.distanceMeters)>1)distanceValid=false;
 if(distances&&!distanceValid)warnings.push('A série de distância Polar é incompatível com os totais e foi ignorada.');
 const times=new Set();for(const channel of [hearts,distanceValid?distances:null])if(channel)for(let i=0;i<channel.values.length;i++)if(i*channel.rate<=duration)times.add(i*channel.rate);
 const all=[...times].sort((a,b)=>a-b);
 if(all.length>=2){
  const indexes=all.length<=20000?all.map((_,i)=>i):Array.from({length:20000},(_,i)=>Math.round(i*(all.length-1)/19999));
  if(all.length>20000)warnings.push(`A série Polar de ${all.length} instantes foi reamostrada para 20.000 pontos.`);
  const at=(channel,t)=>channel&&t%channel.rate===0?channel.values[t/channel.rate]:null;
  const original=all.map(t=>{const sample={elapsedSeconds:t},hr=at(hearts,t),distance=distanceValid?at(distances,t):null;if(finite(hr)&&hr>=20&&hr<=260)sample.heartRate=hr;if(finite(distance))sample.distanceMeters=distance;return sample;});
  input.samples=indexes.map((index,j)=>{const sample={...original[index]};if(j>0){for(let k=indexes[j-1]+1;k<=index;k++){const a=original[k-1],b=original[k];if(b.elapsedSeconds-a.elapsedSeconds>60||(hearts&&(a.heartRate===undefined||b.heartRate===undefined))||(distanceValid&&(a.distanceMeters===undefined||b.distanceMeters===undefined))){sample.gapBefore=true;break;}}}return sample;});
 }
 if(power&&sport==='bike'){
  let total=0,seconds=0;for(let i=1;i<power.values.length;i++){const a=power.values[i-1],b=power.values[i],end=i*power.rate;if(end>duration)break;if(finite(a)&&finite(b)&&a>=0&&b>=0&&a<=3000&&b<=3000){total+=(a+b)/2*power.rate;seconds+=power.rate;}}
  if(seconds>0&&Math.abs(seconds-duration)<.001){input.averagePowerWatts=total/seconds;warnings.push('Potência média estimada a partir das amostras Polar; não equivale à potência normalizada.');}
 }
 if(input.averageHeartRate===undefined)warnings.push('Frequência cardíaca média não fornecida pela Polar.');
 if(!deviceId)warnings.push('A Polar não informou o dispositivo desta atividade.');
 input.importWarnings=warnings;
 const labels={run:'Corrida',run_indoor:'Corrida indoor',bike:'Ciclismo',bike_indoor:'Ciclismo indoor',strength:'Musculação',swim:'Natação',other:'Atividade',unknown:'Atividade sem modalidade'};
 const performedOn=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(start);
 return {externalId,externalUserId,name:labels[category]+' · Polar Flow',performedOn,input,warnings,category,deviceId,deviceName};
}
