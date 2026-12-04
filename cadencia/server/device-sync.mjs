import {randomUUID} from 'node:crypto';
import {decryptToken} from './strava-client.mjs';
import {isPolarEnabled} from './polar-client.mjs';
import {mapPolarExercise} from './polar-mapping.mjs';
import {calculateActivityTss} from '../public/training-load.mjs';
import {purgeImportedActivity} from './activity-access.mjs';
import {getImportPreferences,shouldImportActivity,recordIntegrationDevice} from './import-policy.mjs';

const fail=(status,message,extra={})=>Object.assign(Error(message),{status,...extra});
const date=value=>value instanceof Date?value:new Date(value);
const providerValid=provider=>provider==='polar'||provider==='garmin';
const safeJob=row=>row?{id:row.id,kind:row.kind,status:row.status,lastError:row.last_error||null}:null;

/** Persistent Polar AccessLink v3 delivery. Garmin delivery requires its partner contract. */
export function createDeviceSync({pool,config,v2,v5,clients,now=()=>new Date()}){
 let timer=null,running=null,scheduling=null,stopping=false,lastReconcile=0;
 const enabled=provider=>provider==='polar'&&isPolarEnabled(config);
 async function transaction(work){const db=await pool.connect();try{await db.query('BEGIN');const result=await work(db);await db.query('COMMIT');return result;}catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}}
 async function connection(db,athleteId,provider,lock=false){if(lock)await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE',[athleteId]);return (await db.query('SELECT * FROM device_connections WHERE athlete_id=$1 AND provider=$2'+(lock?' FOR UPDATE':''),[athleteId,provider])).rows[0];}
 async function enqueue(db,athleteId,provider,kind,payload,generation,key){
  const row=(await db.query("INSERT INTO device_jobs(id,athlete_id,provider,kind,dedupe_key,payload,status,run_after,generation) VALUES($1,$2,$3,$4,$5,$6,'pending',$7,$8) ON CONFLICT(dedupe_key) DO NOTHING RETURNING *",[randomUUID(),athleteId,provider,kind,key,JSON.stringify(payload),now(),generation])).rows[0];
  return row||(await db.query('SELECT * FROM device_jobs WHERE dedupe_key=$1',[key])).rows[0];
 }
 async function enqueueReconcile(athleteId,provider){
  if(!enabled(provider))throw fail(503,'A transferência desta integração ainda não está disponível ou configurada.');
  return transaction(async db=>{const conn=await connection(db,athleteId,provider,true);if(conn?.status!=='connected')throw fail(409,'Conecte a conta antes de sincronizar.');
   const active=(await db.query("SELECT * FROM device_jobs WHERE athlete_id=$1 AND provider=$2 AND kind='reconcile' AND generation=$3 AND status IN ('pending','running') LIMIT 1",[athleteId,provider,conn.generation])).rows[0];
   return safeJob(active||await enqueue(db,athleteId,provider,'reconcile',{},conn.generation,`reconcile:${provider}:${athleteId}:${randomUUID()}`));});
 }
 async function enqueueExercise(athleteId,provider,externalId){
  if(!enabled(provider))return null;
  if(typeof externalId!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(externalId))throw fail(422,'Identificador de atividade inválido.');
  return transaction(async db=>{const conn=await connection(db,athleteId,provider,true);if(conn?.status!=='connected')return null;
   // A signed delivery repeated after completion may refresh the mirror, never duplicate it.
   const active=(await db.query("SELECT * FROM device_jobs WHERE dedupe_key=$1",[`exercise:${provider}:${athleteId}:${conn.generation}:${externalId}`])).rows[0];
   if(active&&['completed','failed','cancelled'].includes(active.status))await db.query("UPDATE device_jobs SET status='pending',attempts=0,run_after=$1,last_error=NULL,updated_at=$1 WHERE id=$2",[now(),active.id]);
   return safeJob(await enqueue(db,athleteId,provider,'activity',{externalId},conn.generation,`exercise:${provider}:${athleteId}:${conn.generation}:${externalId}`));});
 }
 async function budget(provider){const row=(await pool.query('SELECT blocked_until FROM device_api_state WHERE provider=$1',[provider])).rows[0];const end=Math.max(row?.blocked_until?date(row.blocked_until).valueOf():0,clients[provider]?.retryAt?date(clients[provider].retryAt).valueOf():0);if(end>now().valueOf())throw fail(429,'Aguardando o limite de acesso à plataforma.',{retryAt:new Date(end)});}
 async function recordBudget(provider){const until=clients[provider]?.retryAt;if(until&&date(until)>now())await pool.query('INSERT INTO device_api_state(provider,blocked_until) VALUES($1,$2) ON CONFLICT(provider) DO UPDATE SET blocked_until=CASE WHEN device_api_state.blocked_until>$2 THEN device_api_state.blocked_until ELSE $2 END',[provider,date(until)]);}
 async function upstream(job,work){
  await budget(job.provider);const conn=await connection(pool,job.athlete_id,job.provider);
  if(conn?.status!=='connected'||conn.generation!==job.generation)throw fail(409,'Conexão alterada; operação cancelada.',{cancelled:true});
  try{return {value:await work(clients[job.provider],decryptToken(conn.access_token,config[job.provider].tokenKey)),owner:conn.external_user_id};}finally{await recordBudget(job.provider);}
 }
 async function disconnect(athleteId,provider,{revoke=true,expectedGeneration,reauthorize=false}={}){
  if(!providerValid(provider))throw fail(404,'Integração não encontrada.');
  return transaction(async db=>{
   const conn=await connection(db,athleteId,provider,true);
   if(expectedGeneration!==undefined&&conn?.generation!==expectedGeneration)return {ok:true,stale:true};
   await db.query('DELETE FROM device_oauth_states WHERE athlete_id=$1 AND provider=$2',[athleteId,provider]);
   if(!conn)return {ok:true,remoteRevocationPending:false};
   await db.query("UPDATE device_jobs SET status='cancelled',payload='{}',locked_until=NULL,updated_at=$1 WHERE athlete_id=$2 AND provider=$3 AND kind<>'revoke'",[now(),athleteId,provider]);
   const ids=(await db.query('SELECT id FROM activities WHERE athlete_id=$1 AND source_provider=$2 ORDER BY id FOR UPDATE',[athleteId,provider])).rows;
   for(const row of ids)await purgeImportedActivity(db,row.id,{forgetMapping:true});
   await db.query('DELETE FROM device_imports WHERE athlete_id=$1 AND provider=$2',[athleteId,provider]);
   await db.query('DELETE FROM integration_devices WHERE athlete_id=$1 AND provider=$2',[athleteId,provider]);
   const generation=conn.generation+1;
   if(revoke&&conn.access_token)await enqueue(db,athleteId,provider,'revoke',{accessToken:conn.access_token,externalUserId:conn.external_user_id},generation,`revoke:${provider}:${athleteId}:${conn.generation}`);
   await db.query("UPDATE device_connections SET access_token=NULL,refresh_token=NULL,expires_at=NULL,external_user_id=NULL,status=$1,generation=$2,share_with_coach=FALSE,last_sync_at=NULL,last_error=$3 WHERE athlete_id=$4 AND provider=$5",[reauthorize?'reauthorize':'disconnected',generation,reauthorize?'Autorize novamente sua conta para retomar a sincronização.':null,athleteId,provider]);
   return {ok:true,remoteRevocationPending:!!(revoke&&conn.access_token)};
  });
 }
 async function activity(job){
  if(job.provider!=='polar')throw fail(503,'A entrega Garmin ainda depende do contrato técnico do aplicativo.');
  const {value,owner}=await upstream(job,(client,token)=>client.exercise(token,job.payload.externalId));
  const mapped=mapPolarExercise(value);
  if(mapped.externalId!==job.payload.externalId||String(mapped.externalUserId)!==String(owner))throw fail(403,'A atividade não pertence à conta autorizada.');
  await transaction(async db=>{
   const conn=await connection(db,job.athlete_id,job.provider,true);if(conn?.status!=='connected'||conn.generation!==job.generation)return;
   const athlete=(await db.query('SELECT * FROM users WHERE id=$1 AND active=TRUE',[job.athlete_id])).rows[0];if(!athlete)return;
   const previous=(await db.query('SELECT * FROM device_imports WHERE athlete_id=$1 AND provider=$2 AND external_id=$3',[athlete.id,job.provider,mapped.externalId])).rows[0];if(previous?.status==='deleted')return;
   if(mapped.deviceId)await recordIntegrationDevice(db,athlete.id,job.provider,mapped.deviceId,mapped.deviceName);
   const prefs=await getImportPreferences(db,athlete.id),decision=shouldImportActivity(prefs.document,{provider:job.provider,category:mapped.category,deviceId:mapped.deviceId});
   if(!previous?.activity_id&&!decision.allowed){await db.query("INSERT INTO device_imports(athlete_id,provider,external_id,status,reason) VALUES($1,$2,$3,'filtered',$4) ON CONFLICT(athlete_id,provider,external_id) DO UPDATE SET status='filtered',reason=$4",[athlete.id,job.provider,mapped.externalId,decision.reason]);return;}
   const thresholds=await v2.metricsAt(athlete,mapped.performedOn),load=calculateActivityTss(mapped.input,thresholds,{asOf:mapped.performedOn});let saved;
   if(previous?.activity_id){const old=(await db.query('SELECT * FROM activities WHERE id=$1 FOR UPDATE',[previous.activity_id])).rows[0];if(!old||old.deleted_at||old.source_provider!==job.provider)return;
    saved=(await db.query('UPDATE activities SET name=$1,performed_on=$2,sport=$3,input=$4,load=$5,thresholds=$6,source_private=$7,updated_by=$8,updated_at=$9,version=version+1 WHERE id=$10 RETURNING *',[mapped.name,mapped.performedOn,mapped.input.sport,JSON.stringify(mapped.input),JSON.stringify(load),JSON.stringify(thresholds),!conn.share_with_coach,athlete.id,now(),old.id])).rows[0];
   }else saved=(await db.query('INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds,source_provider,external_id,source_private) VALUES($1,$2,$2,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',[randomUUID(),athlete.id,mapped.name,mapped.performedOn,mapped.input.sport,JSON.stringify(mapped.input),JSON.stringify(load),JSON.stringify(thresholds),job.provider,mapped.externalId,!conn.share_with_coach])).rows[0];
   await db.query("INSERT INTO device_imports(athlete_id,provider,external_id,activity_id,status,reason) VALUES($1,$2,$3,$4,'imported',NULL) ON CONFLICT(athlete_id,provider,external_id) DO UPDATE SET activity_id=$4,status='imported',reason=NULL",[athlete.id,job.provider,mapped.externalId,saved.id]);
   await v5.activitySaved(db,saved,{user:{id:athlete.id,role:'athlete'}});
   await db.query('UPDATE device_connections SET last_sync_at=$1,last_error=NULL WHERE athlete_id=$2 AND provider=$3 AND generation=$4',[now(),athlete.id,job.provider,job.generation]);
  });
 }
 async function reconcile(job){
  const {value}=await upstream(job,(client,token)=>client.listExercises(token));
  if(!Array.isArray(value)||value.length>10000)throw fail(502,'A plataforma retornou uma lista de atividades inválida.');
  await transaction(async db=>{const conn=await connection(db,job.athlete_id,job.provider,true);if(conn?.status!=='connected'||conn.generation!==job.generation)return;
   for(const item of value){const externalId=String(item.id??'');if(!/^[A-Za-z0-9_-]{1,128}$/.test(externalId))throw fail(502,'Identificador de exercício inválido.');
    await enqueue(db,job.athlete_id,job.provider,'activity',{externalId},job.generation,`reconcile-activity:${job.id}:${externalId}`);
   }
  });
 }
 async function cleanup(){
  await pool.query('DELETE FROM device_oauth_states WHERE expires_at<$1',[now()]);
  const cutoff=new Date(now().valueOf()-7*86400000),rows=(await pool.query("SELECT * FROM device_jobs WHERE kind='revoke' AND created_at<$1 AND status IN ('pending','running','failed')",[cutoff])).rows;
  for(const job of rows){await pool.query("UPDATE device_jobs SET status='cancelled',payload='{}',locked_until=NULL,last_error=$1,updated_at=$2 WHERE id=$3",['Credencial temporária eliminada; confira a revogação na plataforma.',now(),job.id]);await pool.query('UPDATE device_connections SET last_error=$1 WHERE athlete_id=$2 AND provider=$3 AND generation=$4',['Confira a revogação do acesso nas configurações da plataforma.',job.athlete_id,job.provider,job.generation]);}
 }
 async function claim(){
  const rows=(await pool.query("SELECT * FROM device_jobs WHERE ((status='pending' AND run_after<=$1) OR (status='running' AND locked_until<=$1)) ORDER BY CASE WHEN kind='revoke' THEN 0 ELSE 1 END,run_after,created_at LIMIT 200",[now()])).rows;
  for(const job of rows){if(job.kind!=='revoke'&&!enabled(job.provider))continue;
   try{await budget(job.provider);}catch(error){if(error.status===429)continue;throw error;}
   const saved=(await pool.query("UPDATE device_jobs SET status='running',attempts=attempts+1,locked_until=$1,updated_at=$2 WHERE id=$3 AND status=$4 AND attempts=$5 RETURNING *",[new Date(now().valueOf()+300000),now(),job.id,job.status,job.attempts])).rows[0];if(saved)return saved;
  }return null;
 }
 async function execute(){
  await cleanup();const job=await claim();if(!job)return false;
  try{
   if(job.kind==='revoke'){if(job.payload.accessToken)try{await clients[job.provider].revoke(decryptToken(job.payload.accessToken,config[job.provider].tokenKey),job.payload.externalUserId);}finally{await recordBudget(job.provider);}}
   else if(job.kind==='reconcile')await reconcile(job);else await activity(job);
   await pool.query("UPDATE device_jobs SET status='completed',locked_until=NULL,last_error=NULL,payload=$1,updated_at=$2 WHERE id=$3 AND status='running'",[JSON.stringify(job.kind==='revoke'?{}:job.payload),now(),job.id]);
  }catch(error){
   const reauthorize=job.kind!=='revoke'&&error.reauthorize;if(reauthorize)await disconnect(job.athlete_id,job.provider,{revoke:false,expectedGeneration:job.generation,reauthorize:true});
   const until=error.retryAt?date(error.retryAt):new Date(now().valueOf()+Math.min(3600000,30000*2**Math.min(job.attempts,6)));
   const status=error.cancelled||reauthorize?'cancelled':job.kind!=='revoke'&&job.attempts>=5&&error.status!==429?'failed':'pending';
   const message=error.status===429?'Aguardando o limite da plataforma.':reauthorize?'Autorize novamente sua conta.':job.kind==='revoke'?'Revogação remota pendente; novas tentativas ocorrerão por até sete dias.':status==='failed'?'Não foi possível importar. Solicite novamente a sincronização para tentar.':'Falha temporária de sincronização; uma nova tentativa será feita.';
   await pool.query("UPDATE device_jobs SET status=$1,run_after=$2,locked_until=NULL,last_error=$3,updated_at=$4 WHERE id=$5 AND status='running'",[status,until,message,now(),job.id]);
   if(error.status===429)await pool.query('INSERT INTO device_api_state(provider,blocked_until) VALUES($1,$2) ON CONFLICT(provider) DO UPDATE SET blocked_until=CASE WHEN device_api_state.blocked_until>$2 THEN device_api_state.blocked_until ELSE $2 END',[job.provider,until]);
   await pool.query('UPDATE device_connections SET last_error=$1 WHERE athlete_id=$2 AND provider=$3 AND generation=$4',[message,job.athlete_id,job.provider,job.generation]);
  }return true;
 }
 function runOnce(){if(running)return running;running=execute().finally(()=>{running=null;});return running;}
 async function schedule(){if(stopping)return;if(now().valueOf()-lastReconcile>=3600000){lastReconcile=now().valueOf();const rows=(await pool.query("SELECT athlete_id,provider FROM device_connections WHERE status='connected'")).rows;for(const row of rows)if(enabled(row.provider))await enqueueReconcile(row.athlete_id,row.provider).catch(()=>{});}await runOnce();}
 function tick(){if(stopping||scheduling)return;scheduling=schedule().catch(()=>{}).finally(()=>{scheduling=null;});}
 function start(){if(timer||stopping)return;timer=setInterval(tick,5000);timer.unref?.();tick();}
 async function stop(){stopping=true;clearInterval(timer);timer=null;if(scheduling)await scheduling;if(running)await running;}
 return {enqueueReconcile,enqueueExercise,disconnect,cleanup,runOnce,start,stop};
}
