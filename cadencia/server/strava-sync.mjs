import {randomUUID,createHash} from 'node:crypto';
import {encryptToken,decryptToken,isStravaEnabled} from './strava-client.mjs';
import {mapStravaActivity,stravaActivityId,stravaHistoryWindow} from './strava-mapping.mjs';
import {calculateActivityTss} from '../public/training-load.mjs';
import {purgePrivateActivity} from './activity-access.mjs';
import {getImportPreferences,shouldImportActivity,recordIntegrationDevice} from './import-policy.mjs';

const failure=(status,message)=>Object.assign(Error(message),{status});
const date=x=>x instanceof Date?x:new Date(x);
const fingerprint=x=>createHash('sha256').update(x).digest('hex');
const publicJob=row=>row?({id:row.id,kind:row.kind,status:row.status,processed:row.processed,months:row.payload?.months||null,lastError:row.last_error||null}):null;

/** Durable jobs, idempotent imports and connection-generation fencing. No timer in tests. */
export function createStravaSync({pool,config,v2,v5,client,now=()=>new Date()}){
 const settings=config.strava||{};let timer=null,running=null,stopping=false;
 async function transaction(work){const db=await pool.connect();try{await db.query('BEGIN');const result=await work(db);await db.query('COMMIT');return result;}catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}}
 async function connection(db,athleteId,{lock=false}={}){if(lock)await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE',[athleteId]);return (await db.query('SELECT * FROM strava_connections WHERE athlete_id=$1'+(lock?' FOR UPDATE':''),[athleteId])).rows[0]||null;}
 async function enqueue(db,athleteId,kind,payload,generation,key){
  const row=(await db.query("INSERT INTO strava_jobs(id,athlete_id,kind,dedupe_key,payload,status,run_after,generation) VALUES($1,$2,$3,$4,$5,'pending',$6,$7) ON CONFLICT(dedupe_key) DO NOTHING RETURNING *",[randomUUID(),athleteId,kind,key,JSON.stringify(payload),now(),generation])).rows[0];
  return row||(await db.query('SELECT * FROM strava_jobs WHERE dedupe_key=$1',[key])).rows[0];
 }
 async function enqueueHistory(athleteId,months){
  if(!isStravaEnabled(config))throw failure(503,'A importação do Strava não está habilitada nesta instalação.');
  const payload=stravaHistoryWindow(months,now());
  return transaction(async db=>{
   const conn=await connection(db,athleteId,{lock:true});if(!conn||conn.status!=='connected')throw failure(409,'Conecte sua conta Strava antes de importar o histórico.');
   const active=(await db.query("SELECT * FROM strava_jobs WHERE athlete_id=$1 AND kind='history' AND generation=$2 AND status IN ('pending','running') ORDER BY created_at LIMIT 1",[athleteId,conn.generation])).rows[0];
   if(active)return active;
   return enqueue(db,athleteId,'history',payload,conn.generation,`history:${athleteId}:${conn.generation}:${randomUUID()}`);
  });
 }
 async function enqueueEvent(event){
  let owner,id;try{owner=stravaActivityId(event.owner_id_str??event.owner_id);id=stravaActivityId(event.object_id_str??event.object_id);}catch{return null;}
  const conn=(await pool.query('SELECT * FROM strava_connections WHERE strava_athlete_id=$1',[owner])).rows[0];
  if(!conn||conn.status!=='connected')return null;
  const isRevoke=event.object_type==='athlete'&&event.aspect_type==='update'&&String(event.updates?.authorized)==='false';
  if(event.object_type!=='activity'&&!isRevoke)return null;
  if(!isRevoke&&!['create','update','delete'].includes(event.aspect_type))return null;
  const eventTime=Number(event.event_time);if(!Number.isSafeInteger(eventTime)||eventTime<0)return null;
  if(isRevoke&&eventTime<Math.floor(date(conn.connected_at).valueOf()/1000))return null;
  // Old activity start dates are valid: event time, rather than activity date, marks a new save.
  if(!isRevoke&&event.aspect_type!=='delete'&&eventTime<Math.floor(date(conn.connected_at).valueOf()/1000))return null;
  if(!isRevoke&&event.aspect_type!=='delete'&&!isStravaEnabled(config))return null;
  const payload=isRevoke?{localRevoke:true}:{stravaActivityId:id,aspect:event.aspect_type,eventTime};
  const key=fingerprint(JSON.stringify([owner,id,event.object_type,event.aspect_type,eventTime,event.updates||{}]));
  return publicJob(await enqueue(pool,conn.athlete_id,isRevoke?'revoke':'activity',payload,conn.generation,`event:${conn.generation}:${key}`));
 }
 async function recordBudget(){if(client.retryAt&&date(client.retryAt)>now())await pool.query('INSERT INTO strava_api_state(id,blocked_until) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET blocked_until=CASE WHEN strava_api_state.blocked_until>$2 THEN strava_api_state.blocked_until ELSE $2 END',['global',date(client.retryAt)]);}
 async function assertBudget(){const stored=(await pool.query('SELECT blocked_until FROM strava_api_state WHERE id=$1',['global'])).rows[0];const until=Math.max(stored?.blocked_until?date(stored.blocked_until).valueOf():0,client.retryAt?date(client.retryAt).valueOf():0);if(until>now().valueOf())throw Object.assign(failure(429,'Aguardando o limite de requisições do Strava.'),{retryAt:new Date(until)});}
 async function access(job){
  await assertBudget();
  return transaction(async db=>{
   const conn=await connection(db,job.athlete_id,{lock:true});
   if(!conn||conn.status!=='connected'||conn.generation!==job.generation)throw Object.assign(failure(409,'A conexão foi alterada.'),{cancelled:true});
   if(date(conn.expires_at).valueOf()>now().valueOf()+60000)return {token:decryptToken(conn.access_token,settings.tokenKey),owner:conn.strava_athlete_id};
   try{
    const token=await client.refresh(decryptToken(conn.refresh_token,settings.tokenKey));
    if(!token?.access_token||!token.refresh_token||!Number.isFinite(token.expires_at))throw failure(502,'O Strava retornou credenciais incompletas.');
    await db.query('UPDATE strava_connections SET access_token=$1,refresh_token=$2,expires_at=$3,updated_at=$4,last_error=NULL WHERE athlete_id=$5 AND generation=$6',[encryptToken(token.access_token,settings.tokenKey),encryptToken(token.refresh_token,settings.tokenKey),new Date(token.expires_at*1000),now(),job.athlete_id,job.generation]);
    return {token:token.access_token,owner:conn.strava_athlete_id};
   }finally{await recordBudget();}
  });
 }
 async function request(job,path,query){
  const credentials=await access(job);
  await assertBudget();
  try{return {data:await client.request(credentials.token,path,query),owner:credentials.owner};}
  finally{await recordBudget();}
 }
 async function purgeImport(db,athleteId,externalId,eventTime=0){
  const mapped=(await db.query('SELECT * FROM strava_imports WHERE athlete_id=$1 AND strava_activity_id=$2',[athleteId,externalId])).rows[0];
  if(mapped?.activity_id)await purgePrivateActivity(db,mapped.activity_id,{eventTime});
  await db.query('INSERT INTO strava_imports(athlete_id,strava_activity_id,activity_id,last_event_time,deleted) VALUES($1,$2,NULL,$3,TRUE) ON CONFLICT(athlete_id,strava_activity_id) DO UPDATE SET activity_id=NULL,last_event_time=$3,deleted=TRUE',[athleteId,externalId,eventTime]);
 }
 async function disconnect(athleteId,{revoke=true,expectedGeneration,reauthorize=false}={}){
  return transaction(async db=>{
   const conn=await connection(db,athleteId,{lock:true});
   if(!conn)return {ok:true,message:'Nenhuma conexão Strava ativa.'};
   if(expectedGeneration!==undefined&&conn.generation!==expectedGeneration)return {ok:true,stale:true};
   await db.query("UPDATE strava_jobs SET status='cancelled',locked_until=NULL,payload='{}',processed=0,updated_at=$1 WHERE athlete_id=$2 AND kind<>'revoke'",[now(),athleteId]);
   const rows=(await db.query("SELECT id FROM activities WHERE athlete_id=$1 AND source_provider='strava' ORDER BY id FOR UPDATE",[athleteId])).rows;
   for(const row of rows)await purgePrivateActivity(db,row.id,{forgetMapping:true});
   await db.query('DELETE FROM strava_imports WHERE athlete_id=$1',[athleteId]);
   await db.query("DELETE FROM integration_devices WHERE athlete_id=$1 AND provider='strava'",[athleteId]);
   await db.query('DELETE FROM strava_oauth_states WHERE athlete_id=$1',[athleteId]);
   const generation=conn.generation+1;
   if(revoke&&conn.refresh_token)await enqueue(db,athleteId,'revoke',{refreshToken:conn.refresh_token},generation,`revoke:${athleteId}:${conn.generation}`);
   await db.query("UPDATE strava_connections SET access_token=NULL,refresh_token=NULL,expires_at=NULL,scope='',status='disconnected',strava_athlete_id=$4,generation=$1,last_error=NULL,last_sync_at=NULL,updated_at=$2 WHERE athlete_id=$3",[generation,now(),athleteId,'disconnected:'+athleteId]);
   if(reauthorize)await db.query("UPDATE strava_connections SET status='reauthorize',last_error=$1 WHERE athlete_id=$2 AND generation=$3",['Autorize novamente a conexão com o Strava.',athleteId,generation]);
   return {ok:true,message:'Conexão encerrada e dados importados do Strava removidos do Cadencia.',remoteRevocationPending:!!(revoke&&conn.refresh_token)};
  });
 }
 async function processActivity(job){
  const {stravaActivityId:externalId,aspect,eventTime=0}=job.payload;
  if(aspect==='delete')return transaction(async db=>{const conn=await connection(db,job.athlete_id,{lock:true});if(conn?.generation!==job.generation)return;await purgeImport(db,job.athlete_id,externalId,eventTime);});
  const existing=(await pool.query('SELECT * FROM strava_imports WHERE athlete_id=$1 AND strava_activity_id=$2',[job.athlete_id,externalId])).rows[0];
  if(existing?.deleted||Number(existing?.last_event_time||0)>eventTime&&eventTime>0)return;
  let detail,owner;
  try{const found=await request(job,`/activities/${externalId}`,{});detail=found.data;owner=found.owner;}catch(error){if([403,404].includes(error.status))return transaction(async db=>{const conn=await connection(db,job.athlete_id,{lock:true});if(conn?.generation===job.generation&&conn.status==='connected')await purgeImport(db,job.athlete_id,externalId,eventTime);});throw error;}
  if(stravaActivityId(detail)!==externalId||stravaActivityId(detail.athlete)!==owner)throw failure(403,'A atividade recebida não pertence à conta conectada.');
  let streams={};
  try{streams=(await request(job,`/activities/${externalId}/streams`,{keys:'time,distance,heartrate,watts,moving',key_by_type:'true'})).data;}catch(error){if(![403,404].includes(error.status))throw error;}
  const mapped=mapStravaActivity(detail,streams);
  await transaction(async db=>{
   const conn=await connection(db,job.athlete_id,{lock:true});if(!conn||conn.status!=='connected'||conn.generation!==job.generation)return;
   const athlete=(await db.query('SELECT * FROM users WHERE id=$1 AND active=TRUE',[job.athlete_id])).rows[0];if(!athlete)return;
   const previous=(await db.query('SELECT * FROM strava_imports WHERE athlete_id=$1 AND strava_activity_id=$2',[job.athlete_id,externalId])).rows[0];if(previous?.deleted||Number(previous?.last_event_time||0)>eventTime&&eventTime>0)return;
   await recordIntegrationDevice(db,athlete.id,'strava',mapped.deviceId,mapped.deviceName);
   // Preferences govern new imports. Existing mirrors continue receiving corrections.
   if(!previous?.activity_id){const preferences=await getImportPreferences(db,athlete.id);if(!shouldImportActivity(preferences.document,{provider:'strava',category:mapped.category,deviceId:mapped.deviceId}).allowed)return;}
   const thresholds=await v2.metricsAt(athlete,mapped.performedOn),load=calculateActivityTss(mapped.input,thresholds,{asOf:mapped.performedOn});
   let saved;
   if(previous?.activity_id){
    const old=(await db.query('SELECT * FROM activities WHERE id=$1 FOR UPDATE',[previous.activity_id])).rows[0];
    if(!old||old.deleted_at||old.source_provider!=='strava')return;
    saved=(await db.query('UPDATE activities SET name=$1,performed_on=$2,sport=$3,input=$4,load=$5,thresholds=$6,updated_by=$7,updated_at=$8,version=version+1 WHERE id=$9 RETURNING *',[mapped.name,mapped.performedOn,mapped.input.sport,JSON.stringify(mapped.input),JSON.stringify(load),JSON.stringify(thresholds),athlete.id,now(),old.id])).rows[0];
   }else saved=(await db.query("INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds,source_provider,external_id) VALUES($1,$2,$2,$2,$3,$4,$5,$6,$7,$8,'strava',$9) RETURNING *",[randomUUID(),athlete.id,mapped.name,mapped.performedOn,mapped.input.sport,JSON.stringify(mapped.input),JSON.stringify(load),JSON.stringify(thresholds),externalId])).rows[0];
   await db.query('INSERT INTO strava_imports(athlete_id,strava_activity_id,activity_id,last_event_time,deleted) VALUES($1,$2,$3,$4,FALSE) ON CONFLICT(athlete_id,strava_activity_id) DO UPDATE SET activity_id=$3,last_event_time=$4,deleted=FALSE',[athlete.id,externalId,saved.id,eventTime]);
   await v5.activitySaved(db,saved,{user:{id:athlete.id,role:'athlete'}});
   await db.query('UPDATE strava_connections SET last_sync_at=$1,last_error=NULL WHERE athlete_id=$2 AND generation=$3',[now(),athlete.id,job.generation]);
  });
 }
 async function processHistory(job){
  const payload=job.payload,{data}=await request(job,'/athlete/activities',{after:payload.after,before:payload.before,page:payload.page,per_page:100});
  if(!Array.isArray(data)||data.length>100)throw failure(502,'O Strava retornou uma página de histórico inválida.');
  await transaction(async db=>{
   const conn=await connection(db,job.athlete_id,{lock:true});if(!conn||conn.status!=='connected'||conn.generation!==job.generation)return;
   for(const activity of data){const id=stravaActivityId(activity);await enqueue(db,job.athlete_id,'activity',{stravaActivityId:id,aspect:'create',eventTime:0},job.generation,`history-activity:${job.id}:${id}`);}
   await db.query('UPDATE strava_jobs SET processed=processed+$1,payload=$2 WHERE id=$3',[data.length,JSON.stringify({...payload,page:payload.page+1}),job.id]);
  });
  return data.length===100;
 }
 async function claim(){
  const clock=now(),budget=(await pool.query('SELECT blocked_until FROM strava_api_state WHERE id=$1',['global'])).rows[0];
  const cleanupOnly=budget&&date(budget.blocked_until)>clock;
  const filter=cleanupOnly?" AND ((kind='revoke' AND payload->>'localRevoke'='true') OR (kind='activity' AND payload->>'aspect'='delete'))":!isStravaEnabled(config)?" AND (kind='revoke' OR (kind='activity' AND payload->>'aspect'='delete'))":'';
  const candidates=(await pool.query("SELECT * FROM strava_jobs WHERE ((status='pending' AND run_after<=$1) OR (status='running' AND locked_until<=$1))"+filter+" ORDER BY CASE WHEN kind='revoke' OR payload->>'aspect'='delete' THEN 0 ELSE 1 END,run_after,created_at LIMIT 30",[clock])).rows;
  for(const candidate of candidates){
   const deletion=candidate.kind==='activity'&&candidate.payload.aspect==='delete';
   if(!isStravaEnabled(config)&&candidate.kind!=='revoke'&&!deletion)continue;
   if(budget&&date(budget.blocked_until)>clock&&!deletion&&!(candidate.kind==='revoke'&&candidate.payload.localRevoke))continue;
   const claimed=(await pool.query("UPDATE strava_jobs SET status='running',attempts=attempts+1,locked_until=$1,updated_at=$2 WHERE id=$3 AND status=$4 AND attempts=$5 RETURNING *",[new Date(clock.valueOf()+300000),clock,candidate.id,candidate.status,candidate.attempts])).rows[0];if(claimed)return claimed;
  }return null;
 }
 async function cleanup(){
  const before=new Date(now().valueOf()-7*86400000);
  const expired=(await pool.query("SELECT * FROM strava_jobs WHERE kind='revoke' AND created_at<$1 AND status IN ('pending','running','failed')",[before])).rows;
  for(const job of expired){await pool.query("UPDATE strava_jobs SET payload='{}',status='cancelled',locked_until=NULL,last_error=$1,updated_at=$2 WHERE id=$3",['A credencial temporária foi eliminada. Revogue o acesso também nas configurações do Strava.',now(),job.id]);await pool.query('UPDATE strava_connections SET last_error=$1 WHERE athlete_id=$2 AND generation=$3',['A credencial temporária foi eliminada. Confira a revogação nas configurações do Strava.',job.athlete_id,job.generation]);}
 }
 async function execute(){
  await cleanup();
  const job=await claim();if(!job)return false;
  try{
   let again=false;
   if(job.kind==='revoke'){
    if(job.payload.localRevoke)await disconnect(job.athlete_id,{revoke:false,expectedGeneration:job.generation});
    else if(job.payload.refreshToken){try{await client.revoke(decryptToken(job.payload.refreshToken,settings.tokenKey));}finally{await recordBudget();}}
   }else if(job.kind==='history')again=await processHistory(job);
   else await processActivity(job);
   await pool.query('UPDATE strava_jobs SET status=$1,locked_until=NULL,last_error=NULL,updated_at=$2,run_after=$2,attempts=0,payload=$3 WHERE id=$4 AND status=$5',[again?'pending':'completed',now(),JSON.stringify(again?(await pool.query('SELECT payload FROM strava_jobs WHERE id=$1',[job.id])).rows[0].payload:job.kind==='revoke'?{}:job.payload),job.id,'running']);
  }catch(error){
   // Revoke failures describe the application's request, not a new athlete authorization.
   const reauthorize=job.kind!=='revoke'&&error.reauthorize;
   if(reauthorize)await disconnect(job.athlete_id,{revoke:false,expectedGeneration:job.generation,reauthorize:true});
   const retryAt=error.retryAt?date(error.retryAt):new Date(now().valueOf()+Math.min(3600000,30000*2**Math.min(job.attempts,6)));
   const status=error.cancelled?'cancelled':reauthorize?'cancelled':job.kind!=='revoke'&&job.attempts>=5&&error.status!==429?'failed':'pending';
   const message=error.status===429?'Aguardando a renovação do limite de requisições do Strava.':reauthorize?'Autorize novamente a conexão com o Strava.':error.cancelled?'Conexão alterada; operação cancelada.':job.kind==='revoke'?'Os dados locais foram removidos. A revogação no Strava ainda está pendente; haverá novas tentativas por até sete dias.':'Não foi possível sincronizar esta atividade. Uma nova tentativa será realizada quando possível.';
   await pool.query('UPDATE strava_jobs SET status=$1,locked_until=NULL,run_after=$2,last_error=$3,updated_at=$4 WHERE id=$5 AND status=$6',[status,retryAt,message,now(),job.id,'running']);
   if(error.status===429)await pool.query('INSERT INTO strava_api_state(id,blocked_until) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET blocked_until=CASE WHEN strava_api_state.blocked_until>$2 THEN strava_api_state.blocked_until ELSE $2 END',['global',retryAt]);
   await pool.query('UPDATE strava_connections SET last_error=$1 WHERE athlete_id=$2 AND generation=$3',[message,job.athlete_id,job.generation]);
  }
  return true;
 }
 function runOnce(){if(running)return running;running=execute().finally(()=>{running=null;});return running;}
 function start(){if(timer||stopping)return;timer=setInterval(()=>{runOnce().catch(()=>{});},settings.workerIntervalMs||5000);timer.unref?.();runOnce().catch(()=>{});}
 async function stop(){stopping=true;clearInterval(timer);timer=null;if(running)await running;}
 return {enqueueHistory,enqueueEvent,runOnce,start,stop,disconnect,cleanup};
}
