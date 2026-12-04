import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import {createMemoryPool} from './memory-database.mjs';
import {migrate} from '../server/database.mjs';
import {defaultImportPreferences,normalizeImportPreferences,shouldImportActivity,getImportPreferences,saveImportPreferences,recordIntegrationDevice,listIntegrationDevices} from '../server/import-policy.mjs';
import {isImportedActivity,isPrivateActivity,canReadActivity,activitySource,purgeImportedActivity} from '../server/activity-access.mjs';
import {stravaImportMetadata} from '../server/strava-mapping.mjs';
import {createStravaSync} from '../server/strava-sync.mjs';
import {encryptToken} from '../server/strava-client.mjs';
const real=process.env.CADENCIA_TEST_POSTGRES==='1';
async function setup(t){
 let pool,close;
 if(real){const schema='import_policy_'+randomUUID().replaceAll('-',''),connectionString=process.env.TEST_DATABASE_URL;assert.ok(connectionString);assert.notEqual(connectionString,process.env.DATABASE_URL);const ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false,control=new pg.Pool({connectionString,ssl,max:1});await control.query(`CREATE SCHEMA "${schema}"`);pool=new pg.Pool({connectionString,ssl,options:'-c search_path='+schema,max:8});close=async()=>{await pool.end();try{await control.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await control.end();}};}else{pool=createMemoryPool();close=()=>pool.end();}
 t.after(close);await migrate(pool);const athleteId=randomUUID();await pool.query("INSERT INTO users(id,name,email,password_hash,role,coaching_preference) VALUES($1,'Atleta','policy@example.test','unused','athlete','solo')",[athleteId]);return {pool,athleteId};
}
test('roteamento distingue modalidades indoor e plataformas sem fallback silencioso',()=>{
 const prefs=defaultImportPreferences();prefs.sources.run='polar';prefs.sources.run_indoor='garmin';prefs.sources.bike='strava';prefs.sources.bike_indoor='none';
 assert.equal(shouldImportActivity(prefs,{provider:'polar',category:'run'}).allowed,true);
 assert.equal(shouldImportActivity(prefs,{provider:'strava',category:'run'}).allowed,false);
 assert.equal(shouldImportActivity(prefs,{provider:'garmin',category:'run_indoor'}).allowed,true);
 assert.equal(shouldImportActivity(prefs,{provider:'strava',category:'bike'}).allowed,true);
 assert.equal(shouldImportActivity(prefs,{provider:'garmin',category:'bike_indoor'}).allowed,false);
 prefs.sources.unknown='none';assert.equal(shouldImportActivity(prefs,{provider:'polar',category:'unrecognized'}).allowed,false);
 assert.equal(shouldImportActivity(prefs,{provider:'untrusted',category:'run'}).allowed,false);
});
test('filtro estrito rejeita dispositivo desconhecido e preserva IDs exatos',()=>{
 const prefs=defaultImportPreferences();prefs.devices.polar=['AA11','model:Polar X'];
 assert.equal(shouldImportActivity(prefs,{provider:'polar',category:'run',deviceId:'AA11'}).allowed,true);
 assert.equal(shouldImportActivity(prefs,{provider:'polar',category:'run',deviceId:'aa11'}).allowed,false);
 assert.equal(shouldImportActivity(prefs,{provider:'polar',category:'run',deviceId:null}).allowed,false);
 assert.equal(shouldImportActivity(prefs,{provider:'strava',category:'run',deviceId:null}).allowed,true);
});
test('preferências validam estrutura, limites e protótipos sem alterar o objeto original',()=>{
 const input=defaultImportPreferences();input.devices.polar=['AA11','AA11'];const before=structuredClone(input),normalized=normalizeImportPreferences(input);assert.deepEqual(input,before);assert.deepEqual(normalized.devices.polar,['AA11']);
 const invalid=[null,[],{sources:[],devices:{}},{sources:{invalid:'polar'},devices:{}},{sources:{run:'fallback'},devices:{}},{sources:{},devices:{polar:['  id']}},{sources:{},devices:{polar:['\u0000']}},{sources:{},devices:{polar:Array(33).fill('a')}},JSON.parse('{"sources":{"__proto__":"polar"},"devices":{}}')];
 for(const value of invalid)assert.throws(()=>normalizeImportPreferences(value),error=>error.status===422);
 assert.equal(Object.prototype.polar,undefined);const one=defaultImportPreferences();one.devices.polar.push('foo');assert.deepEqual(defaultImportPreferences().devices.polar,[]);
});
test('preferências persistem versão e rejeitam atualização obsoleta inclusive primeiro salvamento',async t=>{
 const {pool,athleteId}=await setup(t),first=await getImportPreferences(pool,athleteId);assert.equal(first.version,1);
 await assert.rejects(saveImportPreferences(pool,athleteId,first.document,9),error=>error.status===409);
 first.document.sources.run='polar';let saved=await saveImportPreferences(pool,athleteId,first.document,first.version);assert.equal(saved.version,2);
 await assert.rejects(saveImportPreferences(pool,athleteId,defaultImportPreferences(),1),error=>error.status===409);
 saved.document.sources.bike='garmin';saved=await saveImportPreferences(pool,athleteId,saved.document,2);assert.equal(saved.version,3);
 assert.deepEqual(await getImportPreferences(pool,athleteId),saved);
 if(real){const results=await Promise.allSettled([saveImportPreferences(pool,athleteId,saved.document,3),saveImportPreferences(pool,athleteId,saved.document,3)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.status===409).length,1);}
});
test('dispositivos descobertos ficam isolados por atleta e plataforma, sem entradas desconhecidas',async t=>{
 const {pool,athleteId}=await setup(t);
 assert.equal(await recordIntegrationDevice(pool,athleteId,'polar',null,'Sem ID'),false);
 await recordIntegrationDevice(pool,athleteId,'polar','AA11','Polar X');await recordIntegrationDevice(pool,athleteId,'polar','AA11','Polar Y');await recordIntegrationDevice(pool,athleteId,'strava','model:Polar Y','Polar Y (modelo)');
 const devices=await listIntegrationDevices(pool,athleteId);assert.equal(devices.length,2);assert.deepEqual(devices[0],{provider:'polar',deviceId:'AA11',name:'Polar Y'});assert.deepEqual(await listIntegrationDevices(pool,randomUUID()),[]);
});
test('proveniência confiável controla privacidade e impede edição de todos os espelhos',()=>{
 const owner={id:'athlete'},coach={id:'coach'},base={athlete_id:'athlete',external_id:'AB_123'};
 for(const provider of ['polar','garmin']){
  const shared={...base,source_provider:provider,source_private:false},privateRow={...shared,source_private:true};assert.equal(isImportedActivity(shared),true);assert.equal(isPrivateActivity(shared),false);assert.equal(canReadActivity(coach,shared),true);assert.equal(canReadActivity(coach,privateRow),false);assert.equal(canReadActivity(owner,privateRow),true);assert.equal(activitySource(shared).canEdit,false);assert.equal(activitySource(privateRow).sourcePrivate,true);assert.equal(activitySource(shared).externalUrl,null);
 }
 assert.equal(canReadActivity(coach,{...base,source_provider:'strava',source_private:false}),false);
 const forged={...base,input:{source:{format:'polar'},source_private:true}};assert.equal(isImportedActivity(forged),false);assert.equal(activitySource(forged).canEdit,true);
});
test('exclusão de espelho compartilhado Polar mantém tombstone e não afeta registro manual',async t=>{
 const {pool,athleteId}=await setup(t),imported=randomUUID(),manual=randomUUID();
 for(const [id,source]of [[imported,'polar'],[manual,null]])await pool.query("INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds,source_provider) VALUES($1,$2,$2,$2,'Atividade','2026-01-01','run','{}','{}','{}',$3)",[id,athleteId,source]);
 await pool.query("INSERT INTO device_imports(athlete_id,provider,external_id,activity_id,status) VALUES($1,'polar','EX1',$2,'imported')",[athleteId,imported]);
 await assert.rejects(purgeImportedActivity(pool,imported,{version:99}),error=>error.status===409);
 const result=await purgeImportedActivity(pool,imported,{version:1});assert.equal(result.deleted,true);assert.equal((await pool.query('SELECT * FROM activities WHERE id=$1',[manual])).rows.length,1);assert.equal((await pool.query('SELECT * FROM activities WHERE id=$1',[imported])).rows.length,0);
 const tombstone=(await pool.query('SELECT * FROM device_imports')).rows[0];assert.equal(tombstone.activity_id,null);assert.equal(tombstone.status,'deleted');assert.equal((await purgeImportedActivity(pool,manual)).deleted,false);
});
test('metadados Strava separam indoor e identificam modelo sem inventar serial do relógio',()=>{
 assert.equal(stravaImportMetadata({sport_type:'VirtualRun'}).category,'run_indoor');assert.equal(stravaImportMetadata({sport_type:'Ride',trainer:true}).category,'bike_indoor');assert.equal(stravaImportMetadata({sport_type:'WeightTraining'}).category,'strength');assert.equal(stravaImportMetadata({sport_type:'Swim'}).category,'swim');assert.equal(stravaImportMetadata({}).category,'unknown');
 const device=stravaImportMetadata({sport_type:'Run',device_name:'Polar X'});assert.equal(device.deviceId,'model:Polar X');assert.equal(device.deviceName,'Polar X (modelo)');assert.equal(stravaImportMetadata({device_id:123}).deviceId,null);
});
test('worker Strava aplica escolha na primeira importação e conserva atualizações de espelhos existentes',async t=>{
 const {pool,athleteId}=await setup(t),key='a'.repeat(64),clock=new Date(),config={strava:{enabled:true,usageApproved:true,clientId:'1',clientSecret:'secret',tokenKey:key,webhookToken:'w'.repeat(43),verifyToken:'v'.repeat(43),subscriptionId:'1'}};
 await pool.query("INSERT INTO strava_connections(athlete_id,strava_athlete_id,access_token,refresh_token,expires_at,scope,connected_at,status,generation) VALUES($1,'77',$2,$3,$4,'activity:read_all',$5,'connected',1)",[athleteId,encryptToken('access',key),encryptToken('refresh',key),new Date(clock.valueOf()+3600000),new Date(clock.valueOf()-10000)]);
 const client={retryAt:null,request:async(_token,path)=>path.endsWith('/streams')?{}:{id:123,athlete:{id:77},name:'Treino',device_name:'Polar X',sport_type:'Run',start_date:new Date(clock.valueOf()-86400000).toISOString(),elapsed_time:1800,distance:6000}};
 const sync=createStravaSync({pool,config,client,v2:{metricsAt:async()=>({})},v5:{activitySaved:async()=>{}},now:()=>clock});
 const event=time=>({owner_id:77,object_id:123,object_type:'activity',aspect_type:'update',event_time:time,updates:{}}),time=Math.floor(clock.valueOf()/1000),preferences=defaultImportPreferences();preferences.sources.run='polar';
 let saved=await saveImportPreferences(pool,athleteId,preferences,1);await sync.enqueueEvent(event(time));await sync.runOnce();assert.equal((await pool.query('SELECT * FROM activities')).rows.length,0);assert.equal((await listIntegrationDevices(pool,athleteId)).length,1);
 preferences.sources.run='strava';saved=await saveImportPreferences(pool,athleteId,preferences,saved.version);await sync.enqueueEvent(event(time+1));await sync.runOnce();assert.equal((await pool.query('SELECT * FROM activities')).rows.length,1);
 preferences.sources.run='none';await saveImportPreferences(pool,athleteId,preferences,saved.version);await sync.enqueueEvent(event(time+2));await sync.runOnce();assert.equal((await pool.query('SELECT * FROM activities')).rows[0].version,2);
 await sync.disconnect(athleteId,{revoke:false});assert.deepEqual(await listIntegrationDevices(pool,athleteId),[]);
});
