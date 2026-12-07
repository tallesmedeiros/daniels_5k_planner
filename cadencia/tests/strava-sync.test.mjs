import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import {createMemoryPool} from './memory-database.mjs';
import {migrate} from '../server/database.mjs';
import {createStravaSync} from '../server/strava-sync.mjs';
import {encryptToken,decryptToken} from '../server/strava-client.mjs';
const real=process.env.CADENCIA_TEST_POSTGRES==='1',key='a'.repeat(64);
const settings={enabled:true,usageApproved:true,clientId:'1',clientSecret:'secret',tokenKey:key,webhookToken:'w'.repeat(43),verifyToken:'v'.repeat(43),subscriptionId:'1'};
const progressMigration='010_strava_history_progress.sql';
async function setup(t,{expired=false,legacy=false}={}){
 let pool,close;
 if(real){const schema='strava_sync_'+randomUUID().replaceAll('-',''),control=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,max:1});await control.query('CREATE SCHEMA "'+schema+'"');pool=new pg.Pool({connectionString:process.env.TEST_DATABASE_URL,options:'-c search_path='+schema,max:8});close=async()=>{await pool.end();try{await control.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await control.end();}};}else{pool=createMemoryPool();close=()=>pool.end();}
 t.after(close);
 const legacyPool={
  connect:()=>pool.connect(),
  query:(sql,params)=>legacy&&sql==='SELECT name FROM schema_migrations WHERE name = $1'&&params?.[0]===progressMigration?{rowCount:1}:pool.query(sql,params)
 };
 await migrate(legacy?legacyPool:pool);let clock=new Date();const athlete=randomUUID();
 await pool.query("INSERT INTO users(id,name,email,password_hash,role,coaching_preference) VALUES($1,'Atleta','sync@example.test','unused','athlete','solo')",[athlete]);
 await pool.query("INSERT INTO strava_connections(athlete_id,strava_athlete_id,access_token,refresh_token,expires_at,scope,connected_at,status,generation) VALUES($1,'77',$2,$3,$4,'activity:read activity:read_all',$5,'connected',1)",[athlete,encryptToken('access',key),encryptToken('refresh',key),new Date(clock.valueOf()+(expired?-1000:3600000)),new Date(clock.valueOf()-10000)]);
 const calls=[],analyses=[];
 const detail=id=>({id_str:id,athlete:{id:77},name:'Corrida importada',sport_type:'Run',start_date:new Date(clock.valueOf()-86400000).toISOString(),elapsed_time:1800,distance:6000,average_heartrate:145});
 const client={retryAt:null,refresh:async token=>{calls.push(['refresh',token]);return {access_token:'newaccess',refresh_token:'newrefresh',expires_at:Math.floor(clock.valueOf()/1000)+21600};},revoke:async token=>{calls.push(['revoke',token]);},request:async(token,path,query)=>{calls.push([path,query,token]);if(path==='/athlete/activities')return [{id:123}];if(path.endsWith('/streams'))return {time:{data:[0,60,1800]},distance:{data:[0,200,6000]},heartrate:{data:[140,145,145]}};return detail(path.split('/')[2]);}};
 const config={strava:{...settings}},sync=createStravaSync({pool,config,client,v2:{metricsAt:async()=>({LTP:{value:300},LTHR:{value:170}})},v5:{activitySaved:async(_db,row)=>analyses.push(row.id)},now:()=>clock});
 const event=(id=123,aspect='create')=>({owner_id:77,object_id:id,object_type:'activity',aspect_type:aspect,event_time:Math.floor(clock.valueOf()/1000),updates:{}});
 return {pool,sync,client,calls,analyses,athlete,config,detail,event,advance:ms=>{clock=new Date(clock.valueOf()+ms);},now:()=>clock};
}
test('fila de histórico é durável e pagina com janela fixa, sem duplicar importações',async t=>{
 const f=await setup(t);const first=await f.sync.enqueueHistory(f.athlete,3),again=await f.sync.enqueueHistory(f.athlete,3);assert.equal(first.id,again.id);
 await assert.rejects(f.sync.enqueueHistory(f.athlete,1),{status:409});
 assert.equal(await f.sync.runOnce(),true);const page=f.calls.find(c=>c[0]==='/athlete/activities');assert.equal(page[1].after,first.payload.after);assert.equal(page[1].before,first.payload.before);
 assert.equal((await f.sync.enqueueHistory(f.athlete,3)).id,first.id);
 await f.sync.runOnce();let rows=(await f.pool.query('SELECT * FROM activities')).rows;assert.equal(rows.length,1);assert.equal(rows[0].source_provider,'strava');assert.equal(rows[0].external_id,'123');assert.equal(f.analyses.length,1);
 await f.sync.enqueueEvent(f.event());await f.sync.runOnce();rows=(await f.pool.query('SELECT * FROM activities')).rows;assert.equal(rows.length,1);assert.equal(rows[0].version,1);
 const second=await f.sync.enqueueHistory(f.athlete,6);assert.notEqual(second.id,first.id);
 await f.sync.runOnce();await f.sync.runOnce();
 const jobs=(await f.pool.query('SELECT outcome FROM strava_jobs WHERE history_job_id=$1',[second.id])).rows;
 assert.deepEqual(jobs,[{outcome:'existing'}]);
 assert.equal(f.calls.filter(call=>call[0]==='/activities/123').length,2);
 assert.equal(f.analyses.length,1);
});
test('migração vincula filas legadas e retoma o cursor com as atividades das páginas anteriores',async t=>{
 const f=await setup(t,{legacy:true}),id=randomUUID(),previousChild=randomUUID(),foreignChild=randomUUID();
 const before=Math.floor(f.now().valueOf()/1000),payload={months:3,after:before-8000000,before,page:2};
 await f.pool.query("INSERT INTO strava_jobs(id,athlete_id,kind,dedupe_key,payload,status,generation,processed,run_after) VALUES($1,$2,'history',$1,$3,'pending',1,1,$4)",[id,f.athlete,JSON.stringify(payload),f.now()]);
 const addChild=(child,externalId,generation)=>f.pool.query("INSERT INTO strava_jobs(id,athlete_id,kind,dedupe_key,payload,status,generation) VALUES($1,$2,'activity',$3,$4,'completed',$5)",[child,f.athlete,`history-activity:${id}:${externalId}`,JSON.stringify({stravaActivityId:externalId,aspect:'create',eventTime:0}),generation]);
 await addChild(previousChild,'122',1);await addChild(foreignChild,'124',2);
 await f.pool.query(await readFile(new URL(`../migrations/${progressMigration}`,import.meta.url),'utf8'));
 const migrated=(await f.pool.query("SELECT id,history_job_id,outcome FROM strava_jobs WHERE kind='activity'")).rows;
 assert.equal(migrated.find(job=>job.id===previousChild).history_job_id,id);
 assert.equal(migrated.find(job=>job.id===previousChild).outcome,null);
 assert.equal(migrated.find(job=>job.id===foreignChild).history_job_id,null);
 await f.sync.runOnce();
 const resumed=(await f.pool.query('SELECT * FROM strava_jobs WHERE id=$1',[id])).rows[0];
 assert.equal(resumed.status,'completed');assert.equal(resumed.processed,2);
 assert.equal(f.calls[0][1].page,2);assert.equal(f.calls[0][1].after,payload.after);assert.equal(f.calls[0][1].before,payload.before);
 await assert.rejects(f.sync.enqueueHistory(f.athlete,1),{status:409});
 await f.sync.runOnce();assert.equal((await f.pool.query('SELECT COUNT(*) AS count FROM activities')).rows[0].count.toString(),'1');
});
test('webhook update posterior conserva a carga histórica quando as medições são iguais',async t=>{
 const f=await setup(t);await f.sync.enqueueEvent(f.event());await f.sync.runOnce();
 const initial=(await f.pool.query('SELECT * FROM activities')).rows[0],stored={...initial.load,points:37.5};
 await f.pool.query('UPDATE activities SET load=$1 WHERE id=$2',[JSON.stringify(stored),initial.id]);
 f.advance(1000);const job=await f.sync.enqueueEvent(f.event(123,'update'));await f.sync.runOnce();
 const updated=(await f.pool.query('SELECT * FROM activities')).rows[0];
 assert.equal(updated.version,2);assert.deepEqual(updated.load,stored);assert.deepEqual(updated.thresholds,initial.thresholds);
 assert.equal((await f.pool.query('SELECT outcome FROM strava_jobs WHERE id=$1',[job.id])).rows[0].outcome,'updated');
});
test('histórico registra resultados distintos e repete somente a falha na janela original',async t=>{
 const f=await setup(t),original=f.client.request;
 let failed=true;
 await f.pool.query('INSERT INTO import_preferences(athlete_id,document,version) VALUES($1,$2,2)',[f.athlete,JSON.stringify({sources:{bike:'none'},devices:{}})]);
 await f.sync.enqueueEvent(f.event(125,'delete'));await f.sync.runOnce();
 f.client.request=async(...args)=>{
  const path=args[1];
  if(path==='/athlete/activities')return [123,124,125,126,127].map(id=>({id}));
  if(path==='/activities/124')return {...f.detail('124'),sport_type:'Ride'};
  if(path==='/activities/126')throw Object.assign(Error('Unavailable'),{status:404});
  if(path==='/activities/127'&&failed)throw Object.assign(Error('Temporary failure'),{status:502});
  return original(...args);
 };
 const history=await f.sync.enqueueHistory(f.athlete,3);await f.sync.runOnce();
 for(let i=0;i<9;i++){await f.sync.runOnce();f.advance(3600001);}
 const getJobs=async()=>(await f.pool.query('SELECT id,status,outcome,payload FROM strava_jobs WHERE history_job_id=$1',[history.id])).rows;
 const results=await getJobs(),byId=Object.fromEntries(results.map(row=>[row.payload.stravaActivityId,row]));
 assert.deepEqual(Object.fromEntries(Object.entries(byId).map(([id,row])=>[id,row.outcome])),{'123':'imported','124':'filtered','125':'removed','126':'unavailable','127':null});
 assert.equal(byId['127'].status,'failed');
 await assert.rejects(f.sync.retryHistory(f.athlete,randomUUID()),{status:404});
 const retried=await f.sync.retryHistory(f.athlete,history.id);
 assert.equal(retried.payload.after,history.payload.after);assert.equal(retried.payload.before,history.payload.before);
 assert.equal(retried.payload.page,2);
 assert.equal((await getJobs()).filter(row=>row.status==='pending').length,1);
 failed=false;await f.sync.runOnce();
 assert.equal((await getJobs()).find(row=>row.id===byId['127'].id).outcome,'imported');
 assert.equal((await getJobs()).length,5);
 await assert.rejects(f.sync.retryHistory(f.athlete,history.id),{status:409});
});
test('webhooks duplicados não duplicam atividade e atividade antiga salva agora é aceita',async t=>{
 const f=await setup(t);const a=await f.sync.enqueueEvent(f.event()),b=await f.sync.enqueueEvent(f.event());assert.equal(a.id,b.id);
 assert.equal(await f.sync.enqueueEvent({...f.event(),owner_id:88}),null);assert.equal(await f.sync.enqueueEvent({...f.event(),event_time:1}),null);
 await f.sync.runOnce();assert.equal((await f.pool.query('SELECT * FROM activities')).rows.length,1);assert.equal(await f.sync.runOnce(),false);
});
test('renovação conserva o refresh token rotativo criptografado',async t=>{
 const f=await setup(t,{expired:true});await f.sync.enqueueEvent(f.event());await f.sync.runOnce();const conn=(await f.pool.query('SELECT * FROM strava_connections')).rows[0];
 assert.equal(decryptToken(conn.refresh_token,key),'newrefresh');assert.notEqual(conn.refresh_token,'newrefresh');assert.equal(f.calls.filter(x=>x[0]==='refresh').length,1);assert.ok(f.calls.filter(x=>x[0].startsWith('/activities')).every(x=>x[2]==='newaccess'));
});
test('quota impede requisições adicionais no mesmo trabalho e preserva fila para retomada',async t=>{
 const f=await setup(t);const original=f.client.request;f.client.request=async(...args)=>{const value=await original(...args);if(!args[1].endsWith('/streams'))f.client.retryAt=new Date(f.now().valueOf()+60000);return value;};
 await f.sync.enqueueEvent(f.event());await f.sync.runOnce();assert.equal(f.calls.filter(c=>c[0].endsWith('/streams')).length,0);
 const job=(await f.pool.query('SELECT * FROM strava_jobs')).rows[0];assert.equal(job.status,'pending');assert.equal((await f.pool.query('SELECT * FROM activities')).rows.length,0);
 const day=new Date(f.now().valueOf()+86400000);await f.pool.query('UPDATE strava_api_state SET blocked_until=$1',[day]);await f.sync.runOnce();assert.equal(f.calls.length,1);
});
test('exclusão no Strava remove medidas e impede ressurreição por evento atrasado',async t=>{
 const f=await setup(t);await f.sync.enqueueEvent(f.event());await f.sync.runOnce();f.advance(1000);await f.sync.enqueueEvent(f.event(123,'delete'));await f.sync.runOnce();assert.equal((await f.pool.query('SELECT * FROM activities')).rows.length,0);
 f.advance(1000);await f.sync.enqueueEvent(f.event(123,'update'));await f.sync.runOnce();assert.equal((await f.pool.query('SELECT * FROM activities')).rows.length,0);assert.equal((await f.pool.query('SELECT * FROM strava_imports')).rows[0].deleted,true);
});
test('desconexão apaga dados, credenciais e ID remoto, mantendo atividade manual',async t=>{
 const f=await setup(t);await f.sync.enqueueEvent(f.event());await f.sync.runOnce();
 await f.pool.query("INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds) VALUES($1,$2,$2,$2,'Manual','2026-01-01','run','{}','{}','{}')",[randomUUID(),f.athlete]);
 const result=await f.sync.disconnect(f.athlete);assert.equal(result.remoteRevocationPending,true);
 const rows=(await f.pool.query('SELECT * FROM activities')).rows;assert.equal(rows.length,1);assert.equal(rows[0].name,'Manual');const conn=(await f.pool.query('SELECT * FROM strava_connections')).rows[0];assert.equal(conn.access_token,null);assert.equal(conn.refresh_token,null);assert.equal(conn.strava_athlete_id,'disconnected:'+f.athlete);assert.equal(conn.generation,2);
 f.config.strava.enabled=false;await f.sync.runOnce();assert.ok(f.calls.some(c=>c[0]==='revoke'&&c[1]==='refresh'));const jobs=(await f.pool.query("SELECT * FROM strava_jobs WHERE kind='revoke'")).rows;assert.deepEqual(jobs[0].payload,{});
});
test('resposta em trânsito não recria atividade após desconexão',async t=>{
 const f=await setup(t),original=f.client.request;let changed=false;f.client.request=async(...args)=>{const value=await original(...args);if(!changed&&args[1].endsWith('/streams')){changed=true;await f.sync.disconnect(f.athlete,{revoke:false});}return value;};
 await f.sync.enqueueEvent(f.event());await f.sync.runOnce();assert.equal((await f.pool.query('SELECT * FROM activities')).rows.length,0);
});
test('credencial temporária de revogação é eliminada após sete dias',async t=>{
 const f=await setup(t);await f.sync.disconnect(f.athlete);f.advance(8*86400000);await f.sync.cleanup();const job=(await f.pool.query("SELECT * FROM strava_jobs WHERE kind='revoke'")).rows[0];assert.deepEqual(job.payload,{});assert.equal(job.status,'cancelled');
});
test('falha de revogação remota não confirma sucesso nem solicita reautorização do atleta',async t=>{
 const f=await setup(t);await f.sync.disconnect(f.athlete);f.client.revoke=async()=>{throw Object.assign(Error('invalid application authorization'),{status:401,reauthorize:true});};
 for(let attempt=0;attempt<6;attempt++){await f.sync.runOnce();f.advance(3600001);}
 let job=(await f.pool.query("SELECT * FROM strava_jobs WHERE kind='revoke'")).rows[0];assert.equal(job.status,'pending');assert.equal(job.attempts,6);assert.equal(decryptToken(job.payload.refreshToken,key),'refresh');
 const conn=(await f.pool.query('SELECT * FROM strava_connections')).rows[0];assert.equal(conn.status,'disconnected');assert.equal(conn.generation,2);assert.match(conn.last_error,/revogação no Strava ainda está pendente/);
 f.client.revoke=async()=>{};await f.sync.runOnce();job=(await f.pool.query("SELECT * FROM strava_jobs WHERE kind='revoke'")).rows[0];assert.equal(job.status,'completed');assert.deepEqual(job.payload,{});
});
test('401 tardio de geração anterior não revoga conexão nova nem apaga dados',async t=>{
 const f=await setup(t);await f.sync.enqueueEvent(f.event());await f.sync.runOnce();
 f.client.request=async()=>{await f.pool.query("UPDATE strava_connections SET generation=2,status='connected' WHERE athlete_id=$1",[f.athlete]);throw Object.assign(Error('expired'),{status:401,reauthorize:true});};
 await f.sync.enqueueEvent(f.event(124));await f.sync.runOnce();const conn=(await f.pool.query('SELECT * FROM strava_connections')).rows[0];assert.equal(conn.status,'connected');assert.equal(conn.generation,2);assert.equal((await f.pool.query('SELECT * FROM activities')).rows.length,1);
});
test('404 tardio de geração anterior não exclui atividade da conexão atual',async t=>{
 const f=await setup(t);await f.sync.enqueueEvent(f.event());await f.sync.runOnce();f.advance(1000);
 f.client.request=async()=>{await f.pool.query('UPDATE strava_connections SET generation=2 WHERE athlete_id=$1',[f.athlete]);throw Object.assign(Error('unavailable'),{status:404});};
 await f.sync.enqueueEvent(f.event(123,'update'));await f.sync.runOnce();assert.equal((await f.pool.query('SELECT * FROM activities')).rows.length,1);
});
test('exclusões e revogação não ficam bloqueadas atrás de mais de30 importações suspensas',async t=>{
 const f=await setup(t);await f.sync.enqueueEvent(f.event());await f.sync.runOnce();
 for(let i=200;i<235;i++)await f.sync.enqueueEvent(f.event(i));
 f.config.strava.enabled=false;await f.pool.query('INSERT INTO strava_api_state(id,blocked_until) VALUES($1,$2)',['global',new Date(f.now().valueOf()+86400000)]);
 f.advance(1000);await f.sync.enqueueEvent(f.event(123,'delete'));await f.sync.runOnce();assert.equal((await f.pool.query('SELECT * FROM activities')).rows.length,0);
 await f.sync.enqueueEvent({...f.event(77,'update'),object_type:'athlete',updates:{authorized:'false'}});await f.sync.runOnce();assert.equal((await f.pool.query('SELECT * FROM strava_connections')).rows[0].status,'disconnected');
});
test('histórico completo pagina sem mudar os limites e continua importando em fila separada',async t=>{
 const f=await setup(t),pages=[];f.client.request=async(_token,path,query)=>{assert.equal(path,'/athlete/activities');pages.push(query);return query.page===1?Array.from({length:100},(_,i)=>({id:1000+i})):[];};
 const history=await f.sync.enqueueHistory(f.athlete,6);await f.sync.runOnce();await f.pool.query("UPDATE strava_jobs SET run_after=$1 WHERE kind='activity'",[new Date(f.now().valueOf()+3600000)]);await f.sync.runOnce();assert.equal(pages.length,2);assert.equal(pages[1].page,2);assert.equal(pages[1].after,pages[0].after);assert.equal(pages[1].before,pages[0].before);
 const jobs=(await f.pool.query('SELECT * FROM strava_jobs')).rows;assert.equal(jobs.filter(j=>j.kind==='activity').length,100);assert.equal(jobs.find(j=>j.id===history.id).processed,100);assert.equal(jobs.find(j=>j.id===history.id).status,'completed');
});

test('notificação de revogação anterior à reconexão não afeta autorização atual',async t=>{
 const f=await setup(t),old=f.event(77,'update');f.advance(60000);await f.pool.query('UPDATE strava_connections SET connected_at=$1,generation=2 WHERE athlete_id=$2',[f.now(),f.athlete]);
 assert.equal(await f.sync.enqueueEvent({...old,object_type:'athlete',updates:{authorized:'false'}}),null);assert.equal((await f.pool.query('SELECT * FROM strava_connections')).rows[0].status,'connected');
});
