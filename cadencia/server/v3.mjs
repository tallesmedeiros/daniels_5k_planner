import {canReadActivity,isImportedActivity,activitySource,purgeImportedActivity,PRIVATE_ACTIVITY_NOTICE} from './activity-access.mjs';
import {randomUUID} from 'node:crypto';
import {personName} from './security.mjs';
import {calculateActivityTss,estimatePlannedTss,buildTrainingSeries} from '../public/training-load.mjs';
import {possibleActivityDuplicates,summarizeActivityWeeks} from '../public/training-review.mjs';
import {isStrengthAllocation} from '../public/validation.mjs';
import {isStravaEnabled} from './strava-client.mjs';

const DAY=86400000;
const CALENDAR_MAX_DAYS=42;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const finite=value=>typeof value==='number'&&Number.isFinite(value);
function validMeasure(key,value){
  if(!finite(value))return false;
  if(['averageHeartRate','heartRate'].includes(key))return value>=20&&value<=260;
  if(key==='paceSecondsPerKm')return value>0&&value<=36000;
  if(['normalizedPowerWatts','averagePowerWatts','powerWatts'].includes(key))return value>=0&&value<=3000;
  return true;
}
const fail=(status,message)=>Object.assign(Error(message),{status});
const todayBR=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dateString=value=>value instanceof Date?`${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`:String(value).slice(0,10);
const validDate=value=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number(value.slice(0,4))<2000)return false;const d=new Date(`${value}T12:00:00Z`);return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===value;};
const dateTime=value=>Date.parse(`${value}T12:00:00Z`);
const shiftDay=(value,days)=>new Date(dateTime(value)+days*DAY).toISOString().slice(0,10);
const serialize=row=>({id:row.id,athleteId:row.athlete_id,name:row.name,performedOn:dateString(row.performed_on),sport:row.sport,input:row.input,load:row.load,thresholds:row.thresholds,version:row.version,recordedBy:row.recorded_by,updatedBy:row.updated_by,createdAt:row.created_at,updatedAt:row.updated_at,...activitySource(row)});

function calendarActivity(row,match,duplicateReview){
  const {sourceProvider,externalUrl}=activitySource(row);
  return {
    id:row.id,name:row.name,performedOn:dateString(row.performed_on),sport:row.sport,category:row.category||null,
    sourceProvider,externalUrl,sourceFormat:['tcx','gpx','json'].includes(row.source_format)?row.source_format:null,
    durationSeconds:finite(row.duration_seconds)?row.duration_seconds:null,
    distanceMeters:finite(row.distance_meters)?row.distance_meters:null,distanceEstimated:row.distance_estimated===true,
    loadPoints:row.load_available===true&&finite(row.load_points)&&row.load_points>=0?row.load_points:null,
    match,...(duplicateReview?{duplicateReview:true}:{}),
  };
}

function uniqueCurrentMatches(rows,visible,kind){
  const matches=new Map();
  for(const row of rows){
    if(!visible.has(row.activity_id))continue;
    const previous=matches.get(row.activity_id);
    if(previous===null)continue;
    const match={planId:row.plan_id,sessionId:row.session_id,publicationVersion:row.publication_version,kind};
    if(!previous)matches.set(row.activity_id,match);
    else if(previous.planId!==match.planId||previous.sessionId!==match.sessionId)matches.set(row.activity_id,null);
  }
  return matches;
}

function normalizedInput(raw){
  if(!object(raw)||!['run','bike','swim','strength','other'].includes(raw.sport))throw fail(422,'Escolha uma modalidade válida para a atividade.');
  if(!finite(raw.durationSeconds)||raw.durationSeconds<=0||raw.durationSeconds>86400)throw fail(422,'Informe a duração da atividade, em segundos, entre zero e 24 horas.');
  const input={sport:raw.sport,durationSeconds:raw.durationSeconds};
  if(raw.distanceMeters!==undefined&&raw.distanceMeters!==null){
    if(!finite(raw.distanceMeters)||raw.distanceMeters<=0||raw.distanceMeters>2000000)throw fail(422,'Informe uma distância positiva, em metros, de até 2.000 km.');
    input.distanceMeters=raw.distanceMeters;
  }
  for(const key of ['paceSecondsPerKm','normalizedPowerWatts','averagePowerWatts','averageHeartRate']){
    if(raw[key]!==undefined&&raw[key]!==null){if(!validMeasure(key,raw[key]))throw fail(422,'Confira os limites das medidas: FC 20–260 bpm, potência 0–3.000 W e ritmo positivo.');input[key]=raw[key];}
  }
  if(raw.paceReliable!==undefined){if(typeof raw.paceReliable!=='boolean')throw fail(422,'Informe se o ritmo é confiável.');input.paceReliable=raw.paceReliable;}
  if(raw.blocks!==undefined){
    if(!Array.isArray(raw.blocks)||raw.blocks.length<1||raw.blocks.length>200)throw fail(422,'Uma atividade aceita de 1 a 200 blocos.');
    input.blocks=raw.blocks.map(block=>{
      if(!object(block)||!finite(block.durationSeconds)||block.durationSeconds<=0||block.durationSeconds>86400)throw fail(422,'Cada bloco precisa de uma duração positiva válida.');
      const result={durationSeconds:block.durationSeconds};
      for(const key of ['paceSecondsPerKm','powerWatts','heartRate'])if(block[key]!==undefined&&block[key]!==null){if(!validMeasure(key,block[key]))throw fail(422,'Confira os limites das medidas dos blocos: FC 20–260 bpm, potência 0–3.000 W e ritmo positivo.');result[key]=block[key];}
      if(block.distanceMeters!==undefined){if(!finite(block.distanceMeters)||block.distanceMeters<0||block.distanceMeters>2000000)throw fail(422,'Distância inválida no bloco.');result.distanceMeters=block.distanceMeters;}
      if(block.kind!==undefined){if(!['work','recovery','warmup','cooldown'].includes(block.kind))throw fail(422,'Tipo de bloco realizado inválido.');result.kind=block.kind;}
      return result;
    });
    if(Math.abs(input.blocks.reduce((sum,block)=>sum+block.durationSeconds,0)-input.durationSeconds)>1)throw fail(422,'A soma dos blocos deve corresponder à duração da atividade (tolerância de 1 segundo).');
  }
  if(raw.distanceEstimated!==undefined){if(typeof raw.distanceEstimated!=='boolean')throw fail(422,'Indicador de distância estimada inválido.');input.distanceEstimated=raw.distanceEstimated;}
  if(raw.startedAt!==undefined){if(typeof raw.startedAt!=='string'||raw.startedAt.length>40||!Number.isFinite(Date.parse(raw.startedAt)))throw fail(422,'Horário inicial inválido.');input.startedAt=new Date(raw.startedAt).toISOString();}
  if(raw.source!==undefined){
    if(!object(raw.source)||!['tcx','gpx','json'].includes(raw.source.format)||typeof raw.source.fileName!=='string'||raw.source.fileName.length>200)throw fail(422,'Origem do arquivo inválida.');
    input.source={format:raw.source.format,fileName:raw.source.fileName};
  }
  if(raw.importWarnings!==undefined){if(!Array.isArray(raw.importWarnings)||raw.importWarnings.length>20||raw.importWarnings.some(x=>typeof x!=='string'||x.length>300))throw fail(422,'Avisos de importação inválidos.');input.importWarnings=raw.importWarnings;}
  if(raw.samples!==undefined){
    if(!Array.isArray(raw.samples)||raw.samples.length<2||raw.samples.length>20000)throw fail(422,'A série temporal aceita entre 2 e 20.000 amostras.');
    let previousTime=-1,previousDistance=-1;
    input.samples=raw.samples.map(sample=>{
      if(!object(sample)||!finite(sample.elapsedSeconds)||sample.elapsedSeconds<0||sample.elapsedSeconds<=previousTime||sample.elapsedSeconds>input.durationSeconds)throw fail(422,'As amostras precisam de tempos crescentes dentro da duração da atividade.');
      previousTime=sample.elapsedSeconds;const result={elapsedSeconds:sample.elapsedSeconds};
      if(sample.distanceMeters!==undefined&&sample.distanceMeters!==null){if(!finite(sample.distanceMeters)||sample.distanceMeters<0||sample.distanceMeters<previousDistance||sample.distanceMeters>2000000||(input.distanceMeters!==undefined&&sample.distanceMeters>input.distanceMeters+1))throw fail(422,'A distância acumulada deve ser crescente e compatível com o total.');previousDistance=sample.distanceMeters;result.distanceMeters=sample.distanceMeters;}
      if(sample.heartRate!==undefined&&sample.heartRate!==null){if(!finite(sample.heartRate)||sample.heartRate<20||sample.heartRate>260)throw fail(422,'A FC das amostras deve ficar entre 20 e 260 bpm.');result.heartRate=sample.heartRate;}
      if(sample.gapBefore!==undefined){if(typeof sample.gapBefore!=='boolean')throw fail(422,'Indicador de interrupção da série inválido.');result.gapBefore=sample.gapBefore;}
      return result;
    });
    const first=input.samples[0],last=input.samples.at(-1);
    if(input.distanceMeters!==undefined&&first.elapsedSeconds===0&&last.elapsedSeconds===input.durationSeconds&&first.distanceMeters===0&&finite(last.distanceMeters)&&Math.abs(last.distanceMeters-input.distanceMeters)>1)throw fail(422,'A distância final da série completa deve corresponder à distância total (tolerância de 1 metro).');
  }
  if(input.distanceMeters!==undefined&&input.blocks?.every(b=>finite(b.distanceMeters))&&Math.abs(input.blocks.reduce((sum,b)=>sum+b.distanceMeters,0)-input.distanceMeters)>1)throw fail(422,'A soma das distâncias dos blocos deve corresponder à distância total (tolerância de 1 metro).');
  return input;
}
function activityDate(value){if(!validDate(value)||value>todayBR())throw fail(422,'Informe uma data de realização válida, de 2000 até hoje.');return value;}
function requestedVersion(value){if(!Number.isSafeInteger(value)||value<1||value>2147483647)throw fail(422,'Informe a versão atual da atividade.');return value;}
function dateRange(query,{defaults=false,maxDays=null}={}){
  const today=todayBR(),from=query.from??(defaults?shiftDay(today,-89):null),to=query.to??(defaults?shiftDay(today,28):today);
  if((from!==null&&!validDate(from))||!validDate(to)||(from!==null&&from>to))throw fail(422,'Informe um intervalo de datas válido.');
  if(maxDays&&to>shiftDay(today,366))throw fail(422,'A projeção pode alcançar até 366 dias a partir de hoje.');
  if(maxDays&&from!==null&&(dateTime(to)-dateTime(from))/DAY+1>maxDays)throw fail(422,`O período exibido pode ter até ${maxDays} dias.`);
  return {from,to,today};
}
function aggregate(items,dateOf,loadOf,countName){
  const dates=new Map();
  for(const item of items){
    const date=dateOf(item),load=loadOf(item);
    if(!dates.has(date))dates.set(date,{date,tss:0,missingCount:0,[countName]:0});
    const day=dates.get(date);day[countName]++;
    if(load?.available===true&&finite(load.points)&&load.points>=0)day.tss+=load.points;
    else day.missingCount++;
  }
  // Keep the known subtotal for diagnostics; the series marks incomplete days unknown.
  return [...dates.values()].sort((a,b)=>a.date.localeCompare(b.date));
}

export function installV3(app,{pool,config,library,authenticated,csrf,limit,asyncRoute,v2,v5}){
  const templates=new Map(library.sessions.map(t=>[t.id,t]));
  async function calculated(athlete,body){
    if(!object(body))throw fail(422,'Informe os dados da atividade.');
    const performedOn=activityDate(body.performedOn),input=normalizedInput(body.input);
    const thresholds=await v2.metricsAt(athlete,performedOn);
    const load=calculateActivityTss(input,thresholds,{asOf:performedOn});
    return {performedOn,input,thresholds,load};
  }
  async function activityRows(id,{from=null,to=todayBR()}={},viewer){
    const values=[id,to];let clause='';
    if(from!==null){values.push(from);clause=' AND performed_on >= $3';}
    return (await pool.query(`SELECT * FROM activities WHERE athlete_id=$1 AND deleted_at IS NULL AND performed_on <= $2${clause} ORDER BY performed_on DESC,created_at DESC,id DESC`,values)).rows.filter(row=>canReadActivity(viewer,row));
  }
  async function activitySummaries(athlete,to,viewer,{requireStravaConnection=false}={}){
    const {rows}=await pool.query(`SELECT id,athlete_id,name,performed_on,sport,source_provider,external_id,source_private,version,load,
      input->'durationSeconds' AS duration_seconds,input->'distanceMeters' AS distance_meters,input->'distanceEstimated' AS distance_estimated,
      input->>'startedAt' AS started_at,input->'source'->>'format' AS source_format
      FROM activities WHERE athlete_id=$1 AND deleted_at IS NULL AND performed_on <= $2
      ORDER BY performed_on DESC,created_at DESC,id DESC`,[athlete.id,to]);
    const visible=rows.filter(row=>canReadActivity(viewer,row));
    const stravaVisible=!requireStravaConnection||!visible.some(row=>row.source_provider==='strava')||await canShowStrava(athlete,viewer);
    return visible.filter(row=>stravaVisible||row.source_provider!=='strava').map(row=>({
      id:row.id,athleteId:row.athlete_id,name:row.name,performedOn:dateString(row.performed_on),sport:row.sport,version:row.version,
      input:{sport:row.sport,durationSeconds:row.duration_seconds,distanceMeters:row.distance_meters,distanceEstimated:row.distance_estimated,
        startedAt:row.started_at,...(row.source_format?{source:{format:row.source_format}}:{})},
      load:row.load,...activitySource(row),
    }));
  }
  async function missingOrConflict(athleteId,id,client=pool){
    const {rows}=await client.query('SELECT id FROM activities WHERE id=$1 AND athlete_id=$2 AND deleted_at IS NULL',[id,athleteId]);
    throw fail(rows[0]?409:404,rows[0]?'A atividade foi alterada em outro acesso. Recarregue antes de salvar.':'Atividade não encontrada.');
  }
  async function accessiblePlans(req,athlete,selectedId){
    // Self-authored historical plans stay private to their athlete after linking.
    const coach=req.user.role==='coach';
    const condition=coach?'coach_id=$3':'(coach_id=$3 OR published_document IS NOT NULL)';
    const document=coach?'document':'(CASE WHEN coach_id=$3 THEN document ELSE published_document END)';
    return (await pool.query(`SELECT id,${document}->>'name' AS name,CASE WHEN id=$2 THEN ${document} ELSE NULL END AS selected_document
      FROM plans WHERE athlete_id=$1 AND ${condition} ORDER BY updated_at DESC,id`,[athlete.id,selectedId,req.user.id])).rows;
  }
  async function canShowStrava(athlete,viewer){
    if(viewer.id!==athlete.id||!isStravaEnabled(config))return false;
    const result=await pool.query("SELECT status FROM strava_connections WHERE athlete_id=$1 AND status='connected'",[athlete.id]);
    return result.rows.length>0;
  }

  async function calendarActivities(athlete,viewer,from,to){
    const values=[athlete.id,from,to];
    const result=await pool.query(`SELECT id,athlete_id,name,performed_on,sport,source_provider,external_id,source_private,
      input->'source'->>'category' AS category,input->'source'->>'format' AS source_format,
      input->>'startedAt' AS started_at,input->'durationSeconds' AS duration_seconds,input->'distanceMeters' AS distance_meters,
      input->'distanceEstimated' AS distance_estimated,load->'available' AS load_available,load->'points' AS load_points
      FROM activities WHERE athlete_id=$1 AND performed_on >= $2 AND performed_on <= $3 AND deleted_at IS NULL
      ORDER BY performed_on,created_at,id`,values);
    const visibleRows=result.rows.filter(row=>canReadActivity(viewer,row));
    const stravaConnected=visibleRows.some(row=>row.source_provider==='strava')&&await canShowStrava(athlete,viewer);
    return visibleRows.filter(row=>row.source_provider!=='strava'||stravaConnected);
  }

  function calendarDuplicateIds(rows){
    const pairs=possibleActivityDuplicates(rows.map(row=>({id:row.id,performedOn:dateString(row.performed_on),sport:row.sport,sourceProvider:row.source_provider,
      input:{startedAt:row.started_at,durationSeconds:row.duration_seconds,distanceMeters:row.distance_meters,distanceEstimated:row.distance_estimated,source:{format:row.source_format}},
    })));
    return new Set(pairs.flatMap(pair=>pair.activityIds));
  }

  async function realizedCalendar(athlete,viewer,from,to){
    const rows=await calendarActivities(athlete,viewer,from,to);
    if(!rows.length)return [];

    // Only current, accessible published links. A manual link can refer to an
    // activity on another date or modality, so its calendar date is still actual.
    const args=[athlete.id,from,to,athlete.coach_id||athlete.id];
    const domain=`p.athlete_id=$1 AND a.athlete_id=$1 AND a.performed_on >= $2 AND a.performed_on <= $3
      AND a.deleted_at IS NULL AND p.coach_id=$4 AND p.published_document IS NOT NULL AND p.published_version=association.publication_version`;
    const [manual,automatic]=await Promise.all([
      pool.query(`SELECT a.id AS activity_id,p.id AS plan_id,association.session_id,association.publication_version
        FROM execution_activities ea JOIN session_executions association ON association.id=ea.execution_id
        JOIN plans p ON p.id=association.plan_id JOIN activities a ON a.id=ea.activity_id WHERE ${domain}`,args),
      pool.query(`SELECT a.id AS activity_id,p.id AS plan_id,association.session_id,association.publication_version
        FROM automatic_activity_matches association JOIN plans p ON p.id=association.plan_id
        JOIN activities a ON a.id=association.activity_id WHERE ${domain}`,args),
    ]);
    const visibleIds=new Set(rows.map(row=>row.id));
    const explicit=uniqueCurrentMatches(manual.rows,visibleIds,'manual');
    const inferred=uniqueCurrentMatches(automatic.rows,visibleIds,'automatic');
    const flagged=calendarDuplicateIds(rows);
    return rows.map(row=>calendarActivity(row,(explicit.has(row.id)?explicit.get(row.id):inferred.get(row.id))||null,flagged.has(row.id)));
  }

  app.get('/api/athletes/:id/realized-calendar',authenticated,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id);
    if(typeof req.query.from!=='string'||typeof req.query.to!=='string')throw fail(422,'Informe as datas inicial e final do calendário.');
    const {from,to,today}=dateRange(req.query,{maxDays:CALENDAR_MAX_DAYS});
    const activities=from>today?[]:await realizedCalendar(athlete,req.user,from,to<today?to:today);
    res.json({activities,notice:req.user.role==='coach'?PRIVATE_ACTIVITY_NOTICE:null});
  }));

  app.get('/api/athletes/:id/activities',authenticated,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),range=dateRange(req.query);
    res.json({activities:(await activityRows(athlete.id,range,req.user)).map(serialize)});
  }));
  app.get('/api/athletes/:id/activities/:activityId',authenticated,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),id=req.params.activityId;
    if(!UUID.test(id))throw fail(404,'Atividade não encontrada.');
    const row=(await pool.query('SELECT * FROM activities WHERE id=$1 AND athlete_id=$2 AND deleted_at IS NULL',[id,athlete.id])).rows[0];
    if(!canReadActivity(req.user,row))throw fail(404,'Atividade não encontrada.');
    const activity=serialize(row);
    const visible=await calendarActivities(athlete,req.user,activity.performedOn,activity.performedOn);
    if(!visible.some(candidate=>candidate.id===row.id))throw fail(404,'Atividade não encontrada.');
    if(calendarDuplicateIds(visible).has(row.id))activity.duplicateReview=true;
    res.json({activity});
  }));
  app.post('/api/athletes/:id/activities/estimate',authenticated,limit('activity-estimate',200),asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id);
    res.json((await calculated(athlete,req.body)).load);
  }));
  async function writeActivity(work){
    const client=await pool.connect();
    try{await client.query('BEGIN');const result=await work(client);await client.query('COMMIT');return result;}
    catch(error){await client.query('ROLLBACK');if(error.code==='23505')throw fail(409,'A atividade foi alterada em outro acesso. Atualize e tente novamente.');throw error;}finally{client.release();}
  }
  app.post('/api/athletes/:id/activities',authenticated,csrf,limit('activity-save',200),asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),name=personName(req.body?.name),data=await calculated(athlete,req.body);
    const result=await writeActivity(async client=>{
      const {rows}=await client.query('INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds) VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,$9) RETURNING *',[randomUUID(),athlete.id,req.user.id,name,data.performedOn,data.input.sport,JSON.stringify(data.input),JSON.stringify(data.load),JSON.stringify(data.thresholds)]);
      const analysis=await v5.activitySaved(client,rows[0],{sessionTarget:req.body.sessionTarget,user:req.user});
      return {activity:serialize(rows[0]),analysis};
    });
    res.status(201).json(result);
  }));
  app.put('/api/athletes/:id/activities/:activityId',authenticated,csrf,limit('activity-save',200),asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),id=req.params.activityId;
    if(!UUID.test(id))throw fail(404,'Atividade não encontrada.');
    const existing=(await pool.query('SELECT * FROM activities WHERE id=$1 AND athlete_id=$2 AND deleted_at IS NULL',[id,athlete.id])).rows[0];
    if(!canReadActivity(req.user,existing))throw fail(404,'Atividade não encontrada.');
    if(isImportedActivity(existing))throw fail(403,'Atividades sincronizadas são espelhos da origem. Edite a atividade na plataforma que a registrou.');
    const version=requestedVersion(req.body?.version),name=personName(req.body?.name),data=await calculated(athlete,req.body);
    const result=await writeActivity(async client=>{
      const {rows}=await client.query('UPDATE activities SET name=$1,performed_on=$2,sport=$3,input=$4,load=$5,thresholds=$6,updated_by=$7,updated_at=$8,version=version+1 WHERE id=$9 AND athlete_id=$10 AND version=$11 AND deleted_at IS NULL AND source_provider IS NULL RETURNING *',[name,data.performedOn,data.input.sport,JSON.stringify(data.input),JSON.stringify(data.load),JSON.stringify(data.thresholds),req.user.id,new Date(),id,athlete.id,version]);
      if(!rows[0])await missingOrConflict(athlete.id,id,client);
      const analysis=await v5.activitySaved(client,rows[0],{sessionTarget:req.body.sessionTarget,user:req.user});
      return {activity:serialize(rows[0]),analysis};
    });
    res.json(result);
  }));
  app.delete('/api/athletes/:id/activities/:activityId',authenticated,csrf,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),id=req.params.activityId;
    if(!UUID.test(id))throw fail(404,'Atividade não encontrada.');
    const existing=(await pool.query('SELECT * FROM activities WHERE id=$1 AND athlete_id=$2 AND deleted_at IS NULL',[id,athlete.id])).rows[0];
    if(!canReadActivity(req.user,existing))throw fail(404,'Atividade não encontrada.');
    const version=requestedVersion(req.body?.version);
    const result=await writeActivity(async client=>{
      if(isImportedActivity(existing)){if(req.user.id!==athlete.id)throw fail(403,'Somente o atleta pode excluir uma atividade sincronizada.');await purgeImportedActivity(client,id,{version});return {ok:true,analyses:[],message:'Dados importados excluídos do Cadencia. A atividade original permanece na plataforma de origem.'};}
      const {rows}=await client.query('UPDATE activities SET deleted_at=$1,updated_at=$1,updated_by=$2,version=version+1 WHERE id=$3 AND athlete_id=$4 AND version=$5 AND deleted_at IS NULL RETURNING id',[new Date(),req.user.id,id,athlete.id,version]);
      if(!rows[0])await missingOrConflict(athlete.id,id,client);
      return {ok:true,analyses:await v5.visibleAnalyses(client,await v5.activityDeleted(client,id),req.user)};
    });
    res.json(result);
  }));
  app.put('/api/athletes/:id/training-baseline',authenticated,csrf,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id,{write:true}),body=req.body;
    if(!object(body)||!validDate(body.date)||body.date>todayBR()||!finite(body.ctl)||!finite(body.atl)||body.ctl<0||body.atl<0||body.ctl>500||body.atl>500)throw fail(422,'Informe data de 2000 até hoje e valores iniciais de CTL e ATL entre 0 e 500.');
    const baseline={date:body.date,ctl:body.ctl,atl:body.atl};
    await v2.mergeProfile(athlete.id,{trainingBaseline:baseline});res.json({baseline});
  }));
  app.get('/api/athletes/:id/training-load',authenticated,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),{from,to,today}=dateRange(req.query,{defaults:true,maxDays:730});
    const maxDate=to<today?to:today;
    const planParameter=req.query.planId||null;
    if(planParameter!==null&&(typeof planParameter!=='string'||!UUID.test(planParameter)))throw fail(404,'Plano não encontrado.');
    const planId=planParameter?.toLowerCase()??null;
    const summary=req.query.activities==='summary';
    const page=Number(req.query.activityPage??1),pageSize=50;
    if(summary&&(!Number.isSafeInteger(page)||page<1))throw fail(422,'Informe uma página válida para o diário.');
    const [activities,plans,details]=await Promise.all([
      activitySummaries(athlete,maxDate,req.user,{requireStravaConnection:summary}),accessiblePlans(req,athlete,planId),
      !summary&&from<=maxDate?activityRows(athlete.id,{from,to:maxDate},req.user):[],
    ]);
    const duplicatePairs=possibleActivityDuplicates(activities);
    const duplicateIds=new Set(duplicatePairs.flatMap(pair=>pair.activityIds));
    for(const activity of activities)if(duplicateIds.has(activity.id))activity.duplicateReview=true;
    const dailyActual=aggregate(activities,a=>a.performedOn,a=>a.duplicateReview?null:a.load,'activityCount');
    const planOptions=plans.map(p=>({id:p.id,name:p.name}));
    const planned=[];let selectedPlan=null;
    if(planId){
      selectedPlan=plans.find(p=>p.id===planId);if(!selectedPlan)throw fail(404,'Plano não encontrado.');
      const doc=selectedPlan.selected_document,metrics=await v2.metricsAt(athlete,today);
      for(const [week,list] of Object.entries(doc.schedule||{}))for(const session of list){
        if(isStrengthAllocation(session))continue;
        const date=shiftDay(doc.start,(Number(week)-1)*7+session.day-1);
        if(date<=today||date>to)continue;
        const template=templates.get(session.templateId),canonical=template&&!session.custom?{...session,sport:template.sport||'run'}:session;
        const load=estimatePlannedTss(canonical,metrics,{template,asOf:today});
        planned.push({date,sessionId:session.id,load});
      }
    }
    const dailyPlanned=aggregate(planned,item=>item.date,item=>item.load,'sessionCount');
    const baseline=object(athlete.profile?.trainingBaseline)?athlete.profile.trainingBaseline:null;
    const series=buildTrainingSeries({from,to,today,dailyActual,dailyPlanned,baseline});
    const warnings=[...(series.warnings||[])];if(req.user.id!==athlete.id)warnings.push(PRIVATE_ACTIVITY_NOTICE);
    if(duplicateIds.size)warnings.unshift('Há possíveis duplicatas entre origens. As cargas desses registros ficam pendentes no total até a revisão. Consulte as atividades marcadas no diário.');
    if(!selectedPlan&&to>today)warnings.push('Nenhum plano selecionado para a projeção; os dias futuros sem sessão informada usam carga zero.');
    const diary=activities.filter(a=>a.performedOn>=from);
    const totalPages=Math.max(1,Math.ceil(diary.length/pageSize)),selectedPage=Math.min(page,totalPages);
    const activityPage=summary?{page:selectedPage,pages:totalPages,total:diary.length,
      calculated:diary.filter(a=>!a.duplicateReview&&a.load?.available).length,
      volume:summarizeActivityWeeks(diary,maxDate)}:undefined;
    const records=summary?diary.slice((selectedPage-1)*pageSize,selectedPage*pageSize):details.map(row=>({...serialize(row),...(duplicateIds.has(row.id)?{duplicateReview:true}:{})}));
    res.json({...series,athlete:{id:athlete.id,name:athlete.name},activities:records,activityPage,baseline:series.baseline??baseline,configuredBaseline:baseline,canRecord:true,canManageBaseline:req.user.role==='coach'||!athlete.coach_id,planOptions,selectedPlanId:selectedPlan?.id||null,methods:[...new Set([...activities.map(a=>a.load?.method),...planned.map(p=>p.load?.method)].filter(Boolean))],warnings});
  }));
}
