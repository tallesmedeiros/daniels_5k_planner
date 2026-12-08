import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createMemoryPool} from './memory-database.mjs';
import {migrate} from '../server/database.mjs';
import {createDeviceSync} from '../server/device-sync.mjs';
import {encryptToken,decryptToken} from '../server/strava-client.mjs';
import {defaultImportPreferences,saveImportPreferences} from '../server/import-policy.mjs';
import {purgeImportedActivity,canReadActivity} from '../server/activity-access.mjs';

const real=process.env.CADENCIA_TEST_POSTGRES==='1',key='b'.repeat(64);
async function setup(t,{shareWithCoach=false}={}){
  let pool,close;
  if(real){
    const schema='device_sync_'+randomUUID().replaceAll('-',''),control=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:1});
    await control.query('CREATE SCHEMA "'+schema+'"');
    pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,options:'-c search_path='+schema,max:8});
    close=async()=>{await pool.end();try{await control.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await control.end();}};
  }else{pool=createMemoryPool();close=()=>pool.end();}
  t.after(close);await migrate(pool);
  let clock=new Date();const athlete=randomUUID(),calls=[],analyses=[];
  await pool.query("INSERT INTO users(id,name,email,password_hash,role,coaching_preference) VALUES($1,'Atleta','polar-sync@example.test','unused','athlete','solo')",[athlete]);
  await pool.query("INSERT INTO device_connections(athlete_id,provider,external_user_id,access_token,connected_at,status,generation,share_with_coach) VALUES($1,'polar','77',$2,$3,'connected',1,$4)",[athlete,encryptToken('access',key),clock,shareWithCoach]);
  const detail=(id='exercise-1',extra={})=>({id,polar_user:'https://www.polaraccesslink.com/v3/users/77',start_time:'2026-01-01T09:00:00',start_time_utc_offset:-180,duration:'PT30M',distance:6000,sport:'RUNNING',detailed_sport_info:'ROAD_RUNNING',device:'Polar Pacer Pro',device_id:'watch-1',heart_rate:{average:145},...extra});
  const client={retryAt:null,
    exercise:async(token,id)=>{calls.push(['exercise',token,id]);return detail(id);},
    listExercises:async token=>{calls.push(['list',token]);return [{id:'exercise-1'}];},
    revoke:async(token,owner)=>{calls.push(['revoke',token,owner]);}
  };
  const config={polar:{enabled:true,clientId:'client',clientSecret:'secret',tokenKey:key,webhookToken:'w'.repeat(43),webhookSecret:'s'.repeat(64)}};
  let metrics={LTP:{value:300},LTHR:{value:170}};
  const worker=polar=>createDeviceSync({pool,config,clients:{polar},v2:{metricsAt:async()=>metrics},v5:{activitySaved:async(_db,row)=>analyses.push(row.id)},now:()=>clock});
  const sync=worker(client);
  return {pool,sync,worker,client,config,athlete,calls,analyses,detail,setMetrics:value=>{metrics=value;},now:()=>clock,advance:ms=>{clock=new Date(clock.valueOf()+ms);}};
}
const activities=async f=>(await f.pool.query('SELECT * FROM activities')).rows;
const connection=async f=>(await f.pool.query("SELECT * FROM device_connections WHERE athlete_id=$1 AND provider='polar'",[f.athlete])).rows[0];
const jobs=async f=>(await f.pool.query('SELECT * FROM device_jobs')).rows;

test('repetições com o mesmo exercício preservam a carga e a versão, e mudanças reais atualizam o espelho',async t=>{
  const f=await setup(t),a=await f.sync.enqueueReconcile(f.athlete,'polar'),b=await f.sync.enqueueReconcile(f.athlete,'polar');
  assert.equal(a.id,b.id);assert.equal(await f.sync.runOnce(),true);assert.equal(await f.sync.runOnce(),true);
  let rows=await activities(f);const original=rows[0];assert.equal(rows.length,1);assert.equal(original.source_provider,'polar');assert.equal(original.external_id,'exercise-1');assert.equal(f.analyses.length,1);
  f.setMetrics({LTP:{value:250},LTHR:{value:160}});
  const first=await f.sync.enqueueExercise(f.athlete,'polar','exercise-1'),duplicate=await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');assert.equal(first.id,duplicate.id);
  await f.sync.runOnce();await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();
  rows=await activities(f);assert.deepEqual(rows,[original]);assert.equal(f.analyses.length,1);assert.equal(await f.sync.runOnce(),false);
  f.client.exercise=async(_token,id)=>f.detail(id,{distance:6500});
  await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();
  const [updated]=await activities(f);assert.equal(updated.version,2);assert.equal(updated.input.distanceMeters,6500);
  assert.deepEqual(updated.thresholds,original.thresholds);assert.ok(updated.load.points>original.load.points);assert.equal(f.analyses.length,2);
});

test('buscas automáticas reaproveitam a fila, ignoram itens conhecidos e preservam o refresco manual',async t=>{
  const f=await setup(t),first=await f.sync.enqueueReconcile(f.athlete,'polar',{automatic:true});
  await f.sync.runOnce();await f.sync.runOnce();
  assert.equal((await jobs(f)).length,2);
  await f.pool.query("INSERT INTO device_imports(athlete_id,provider,external_id,status) VALUES($1,'polar','filtered','filtered'),($1,'polar','deleted','deleted')",[f.athlete]);
  f.client.listExercises=async()=>['exercise-1','filtered','deleted','recent','recent'].map(id=>({id}));
  f.advance(3600001);
  const next=await f.sync.enqueueReconcile(f.athlete,'polar',{automatic:true});
  assert.equal(next.id,first.id);await f.sync.runOnce();await f.sync.runOnce();assert.equal(await f.sync.runOnce(),false);
  assert.deepEqual(f.calls.filter(call=>call[0]==='exercise').map(call=>call[2]),['exercise-1','recent']);
  assert.equal((await jobs(f)).length,3);
  const listStarted=Promise.withResolvers(),releaseList=Promise.withResolvers();
  f.client.listExercises=async()=>{listStarted.resolve();await releaseList.promise;return [{id:'exercise-1'},{id:'filtered'},{id:'deleted'}];};
  const automatic=await f.sync.enqueueReconcile(f.athlete,'polar',{automatic:true});
  const running=f.sync.runOnce();await listStarted.promise;
  try{
    const manual=await f.sync.enqueueReconcile(f.athlete,'polar');assert.equal(manual.id,automatic.id);
  }finally{releaseList.resolve();await running;}
  await f.sync.runOnce();await f.sync.runOnce();assert.equal(await f.sync.runOnce(),false);
  assert.deepEqual(f.calls.filter(call=>call[0]==='exercise').map(call=>call[2]).sort(),['exercise-1','exercise-1','filtered','recent']);
  assert.deepEqual((await activities(f)).map(row=>[row.external_id,row.version]).sort(),[['exercise-1',1],['filtered',1],['recent',1]]);
  assert.equal((await jobs(f)).length,4);
});

test('escolhas de fonte, modalidade indoor e dispositivo filtram antes de criar medidas',async t=>{
  const f=await setup(t),prefs=defaultImportPreferences();prefs.sources.run='garmin';prefs.sources.run_indoor='polar';prefs.devices.polar=['watch-1'];
  await saveImportPreferences(f.pool,f.athlete,prefs,1);
  const values={outdoor:{},indoor:{detailed_sport_info:'TREADMILL_RUNNING'},wrong_device:{detailed_sport_info:'TREADMILL_RUNNING',device_id:'watch-2'},unknown_device:{detailed_sport_info:'TREADMILL_RUNNING',device_id:null,device:null}};
  f.client.exercise=async(_token,id)=>f.detail(id,values[id]);
  for(const id of Object.keys(values)){await f.sync.enqueueExercise(f.athlete,'polar',id);await f.sync.runOnce();}
  const rows=await activities(f);assert.equal(rows.length,1);assert.equal(rows[0].external_id,'indoor');assert.equal(f.analyses.length,1);
  const imports=(await f.pool.query('SELECT * FROM device_imports')).rows;assert.equal(imports.filter(row=>row.status==='filtered').length,3);
  const devices=(await f.pool.query('SELECT * FROM integration_devices')).rows;assert.deepEqual(devices.map(row=>row.device_id).sort(),['watch-1','watch-2']);
});

test('atividade filtrada pode ser importada após mudança explícita de preferência',async t=>{
  const f=await setup(t),prefs=defaultImportPreferences();prefs.sources.run='none';
  const saved=await saveImportPreferences(f.pool,f.athlete,prefs,1);await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();assert.equal((await activities(f)).length,0);
  prefs.sources.run='polar';await saveImportPreferences(f.pool,f.athlete,prefs,saved.version);await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();
  assert.equal((await activities(f)).length,1);assert.equal((await f.pool.query('SELECT * FROM device_imports')).rows[0].status,'imported');
});

test('compartilhamento só é concedido por consentimento armazenado na conexão',async t=>{
  const f=await setup(t);await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();
  let row=(await activities(f))[0];assert.equal(row.source_private,true);assert.equal(canReadActivity({id:f.athlete},row),true);assert.equal(canReadActivity({id:'coach'},row),false);
  await f.pool.query('UPDATE device_connections SET share_with_coach=TRUE WHERE athlete_id=$1',[f.athlete]);
  await f.sync.enqueueExercise(f.athlete,'polar','exercise-2');await f.sync.runOnce();row=(await activities(f)).find(activity=>activity.external_id==='exercise-2');assert.equal(row.source_private,false);assert.equal(canReadActivity({id:'coach'},row),true);
});

test('exclusão local mantém marca que impede ressurreição por webhook e reconciliação',async t=>{
  const f=await setup(t);await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();const row=(await activities(f))[0];
  const db=await f.pool.connect();try{await db.query('BEGIN');await purgeImportedActivity(db,row.id);await db.query('COMMIT');}finally{db.release();}
  await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();await f.sync.enqueueReconcile(f.athlete,'polar');await f.sync.runOnce();await f.sync.runOnce();
  assert.equal((await activities(f)).length,0);assert.equal(f.analyses.length,1);const mapping=(await f.pool.query('SELECT * FROM device_imports')).rows[0];assert.equal(mapping.status,'deleted');assert.equal(mapping.activity_id,null);
});

test('resposta recebida depois da desconexão não recria dados nem dispositivo',async t=>{
  const f=await setup(t);f.client.exercise=async(_token,id)=>{await f.sync.disconnect(f.athlete,'polar',{revoke:false});return f.detail(id);};
  await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();assert.equal((await activities(f)).length,0);assert.equal((await f.pool.query('SELECT * FROM integration_devices')).rows.length,0);assert.equal((await connection(f)).status,'disconnected');assert.equal((await jobs(f))[0].status,'cancelled');
});

test('401 de geração antiga preserva a conexão, os dados e a autorização pendente atuais',async t=>{
  const f=await setup(t);await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();
  f.client.exercise=async()=>{
    await f.pool.query("UPDATE device_connections SET generation=2,status='connected',access_token=$1 WHERE athlete_id=$2",[encryptToken('new-access',key),f.athlete]);
    await f.pool.query("INSERT INTO device_oauth_states(state_hash,athlete_id,provider,session_hash,expires_at) VALUES('current-state',$1,'polar','current-session',$2)",[f.athlete,new Date(f.now().valueOf()+600000)]);
    throw Object.assign(Error('expired'),{status:401,reauthorize:true});
  };
  await f.sync.enqueueExercise(f.athlete,'polar','exercise-2');await f.sync.runOnce();const conn=await connection(f);
  assert.equal(conn.status,'connected');assert.equal(conn.generation,2);assert.equal(decryptToken(conn.access_token,key),'new-access');assert.equal((await activities(f)).length,1);assert.equal((await f.pool.query('SELECT * FROM device_oauth_states')).rows.length,1);
});

test('resposta da reserva expirada preserva a atividade gravada por outro worker',async t=>{
  const f=await setup(t),started=Promise.withResolvers(),release=Promise.withResolvers();
  f.client.exercise=async(_token,id)=>{started.resolve();await release.promise;return f.detail(id,{distance:5000});};
  const current=f.worker({exercise:async(_token,id)=>f.detail(id,{distance:7000})});
  const job=await f.sync.enqueueExercise(f.athlete,'polar','exercise-1'),old=f.sync.runOnce();
  await started.promise;
  try{
    f.advance(300001);assert.equal(await current.runOnce(),true);
  }finally{release.resolve();await old;}
  const [row]=await activities(f),[stored]=await jobs(f);
  assert.equal(row.input.distanceMeters,7000);assert.equal(row.version,1);assert.equal(f.analyses.length,1);
  assert.equal(stored.id,job.id);assert.equal(stored.status,'completed');assert.equal(stored.attempts,2);
});

for(const reauthorize of [false,true])test(`falha da reserva expirada ${reauthorize?'preserva a autorização':'preserva o prazo do segundo worker'}`,async t=>{
  const f=await setup(t),oldStarted=Promise.withResolvers(),currentStarted=Promise.withResolvers();
  const releaseOld=Promise.withResolvers(),releaseCurrent=Promise.withResolvers();
  f.client.exercise=async()=>{oldStarted.resolve();await releaseOld.promise;throw Object.assign(Error('late'),{status:reauthorize?401:503,reauthorize});};
  const worker=f.worker({exercise:async(_token,id)=>{currentStarted.resolve();await releaseCurrent.promise;return f.detail(id);}});
  await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');const old=f.sync.runOnce();await oldStarted.promise;
  f.advance(300001);const current=worker.runOnce();await currentStarted.promise;
  try{
    releaseOld.resolve();await old;
    const [job]=await jobs(f),conn=await connection(f);
    assert.equal(job.status,'running');assert.equal(job.attempts,2);assert.equal(conn.status,'connected');assert.equal(conn.last_error,null);
  }finally{releaseCurrent.resolve();await current;}
  assert.equal((await jobs(f))[0].status,'completed');assert.equal((await activities(f)).length,1);
});

test('reserva vigente ainda pode marcar a conexão Polar para reautorização',async t=>{
  const f=await setup(t);await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();
  f.client.exercise=async()=>{throw Object.assign(Error('expired'),{status:401,reauthorize:true});};
  await f.sync.enqueueExercise(f.athlete,'polar','exercise-2');await f.sync.runOnce();
  const conn=await connection(f);
  assert.equal(conn.status,'reauthorize');assert.equal(conn.access_token,null);assert.equal(conn.generation,2);
  assert.equal((await activities(f)).length,0);
  assert.ok((await jobs(f)).every(job=>job.status==='cancelled'&&Object.keys(job.payload).length===0));
});

test('atividade de outra conta não é importada nem aciona análise',async t=>{
  const f=await setup(t);f.client.exercise=async(_token,id)=>f.detail(id,{polar_user:'https://www.polaraccesslink.com/v3/users/99'});
  await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();assert.equal((await activities(f)).length,0);assert.equal(f.analyses.length,0);assert.equal((await f.pool.query('SELECT * FROM integration_devices')).rows.length,0);
});

test('desconexão remove somente dados Polar e revoga com credencial criptografada mesmo desabilitada',async t=>{
  const f=await setup(t);await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();
  await f.pool.query("INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds) VALUES($1,$2,$2,$2,'Manual','2026-01-01','run','{}','{}','{}')",[randomUUID(),f.athlete]);
  const result=await f.sync.disconnect(f.athlete,'polar');assert.equal(result.remoteRevocationPending,true);assert.deepEqual((await activities(f)).map(row=>row.name),['Manual']);
  const conn=await connection(f);assert.equal(conn.access_token,null);assert.equal(conn.external_user_id,null);assert.equal(conn.generation,2);assert.equal(conn.share_with_coach,false);
  let job=(await jobs(f)).find(row=>row.kind==='revoke');assert.notEqual(job.payload.accessToken,'access');assert.equal(decryptToken(job.payload.accessToken,key),'access');assert.equal(job.payload.externalUserId,'77');
  assert.equal((await f.pool.query('SELECT * FROM device_imports')).rows.length,0);assert.equal((await f.pool.query('SELECT * FROM integration_devices')).rows.length,0);
  f.config.polar.enabled=false;await f.sync.runOnce();assert.deepEqual(f.calls.find(call=>call[0]==='revoke'),['revoke','access','77']);job=(await jobs(f)).find(row=>row.kind==='revoke');assert.equal(job.status,'completed');assert.deepEqual(job.payload,{});
});

test('revogação continua tentando após cinco falhas e elimina o token no limite de sete dias',async t=>{
  const f=await setup(t);await f.sync.disconnect(f.athlete,'polar');f.client.revoke=async()=>{throw Object.assign(Error('remote unavailable'),{status:401,reauthorize:true});};
  for(let i=0;i<6;i++){await f.sync.runOnce();f.advance(3600001);}
  let job=(await jobs(f)).find(row=>row.kind==='revoke');assert.equal(job.status,'pending');assert.equal(job.attempts,6);assert.equal(decryptToken(job.payload.accessToken,key),'access');assert.equal((await connection(f)).status,'disconnected');
  f.advance(8*86400000);await f.sync.cleanup();job=(await jobs(f)).find(row=>row.kind==='revoke');assert.equal(job.status,'cancelled');assert.deepEqual(job.payload,{});assert.match((await connection(f)).last_error,/revogação/);
});

test('conclusão remota tardia preserva o reagendamento de revogação do segundo worker',async t=>{
  const f=await setup(t),started=Promise.withResolvers(),release=Promise.withResolvers();
  await f.sync.disconnect(f.athlete,'polar');
  f.client.revoke=async()=>{started.resolve();await release.promise;};
  const second=f.worker({revoke:async()=>{throw Object.assign(Error('retry'),{status:503});}});
  const old=f.sync.runOnce();await started.promise;
  try{
    f.advance(300001);assert.equal(await second.runOnce(),true);
  }finally{release.resolve();await old;}
  const [job]=await jobs(f);
  assert.equal(job.status,'pending');assert.equal(job.attempts,2);assert.ok(job.run_after>f.now());
  assert.equal(decryptToken(job.payload.accessToken,key),'access');
});

test('limite persistido suspende chamadas e preserva a fila para retomada',async t=>{
  const f=await setup(t);f.client.exercise=async()=>{f.calls.push(['limited']);throw Object.assign(Error('quota'),{status:429,retryAt:new Date(f.now().valueOf()+60000)});};
  await f.sync.enqueueExercise(f.athlete,'polar','exercise-1');await f.sync.runOnce();let job=(await jobs(f))[0];assert.equal(job.status,'pending');assert.equal(job.attempts,1);
  await f.sync.enqueueExercise(f.athlete,'polar','exercise-2');assert.equal(await f.sync.runOnce(),false);assert.equal(f.calls.length,1);
  f.advance(60001);f.client.exercise=async(_token,id)=>f.detail(id);await f.sync.runOnce();assert.equal((await activities(f)).length,1);
});
