import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import {createMemoryPool} from './memory-database.mjs';
import {migrate,bootstrapAdmin} from '../server/database.mjs';
import {loadConfig} from '../server/config.mjs';
import {createApp} from '../server/app.mjs';
const ORIGIN='http://localhost:3000',PASSWORD='Senha-integracao-strava-testes!',real=process.env.CADENCIA_TEST_POSTGRES==='1';
const past=new Date(Date.now()-3*86400000);past.setUTCHours(12,0,0,0);
const day=past.toISOString().slice(0,10);
async function database(){
  if(!real){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
  const connectionString=process.env.TEST_DATABASE_URL;assert.ok(connectionString);assert.notEqual(connectionString,process.env.DATABASE_URL);
  const schema='strava_flow_'+randomUUID().replaceAll('-',''),ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
  const control=new pg.Pool({connectionString,ssl,max:1});await control.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString,ssl,max:8,options:'-c search_path='+schema});
  return {pool,close:async()=>{await pool.end();try{await control.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await control.end();}}};
}
function send(actor,method,path,body={}){let req=actor.http[method](path).set('Origin',ORIGIN);if(actor.csrf)req=req.set('X-CSRF-Token',actor.csrf);return req.send(body);}
function ok(r,status=[200,201]){assert.ok(status.includes(r.status),`HTTP ${r.status}: ${JSON.stringify(r.body)}`);return r.body;}
test(`fluxo completo Strava: autorização, histórico, webhook, privacidade e desconexão (${real?'PostgreSQL':'pg-mem'})`,async t=>{
  const db=await database();t.after(db.close);await migrate(db.pool);
  const config=loadConfig({NODE_ENV:'test',APP_ORIGIN:ORIGIN,ADMIN_EMAIL:'strava-owner@example.test',ADMIN_NAME:'Treinador',ADMIN_PASSWORD:PASSWORD,STRAVA_ENABLED:'true',STRAVA_USAGE_APPROVED:'true',STRAVA_CLIENT_ID:'123',STRAVA_CLIENT_SECRET:'fake-client-secret',STRAVA_TOKEN_KEY:'a'.repeat(64),STRAVA_WEBHOOK_TOKEN:'b'.repeat(43),STRAVA_VERIFY_TOKEN:'c'.repeat(43),STRAVA_SUBSCRIPTION_ID:'999'});
  await bootstrapAdmin(db.pool,config);const calls=[];
  const fakeFetch=async(url,init={})=>{
    const u=new URL(url);calls.push(u.pathname);
    if(u.pathname==='/oauth/token')return new Response(JSON.stringify({access_token:'fake-access-token',refresh_token:'fake-refresh-token',expires_at:Math.floor(Date.now()/1000)+21600,scope:'activity:read activity:read_all',athlete:{id:101}}),{status:200});
    if(u.pathname==='/oauth/revoke')return new Response('',{status:200});
    if(u.pathname==='/api/v3/athlete/activities')return new Response(JSON.stringify([{id:201}]),{status:200});
    if(/^\/api\/v3\/activities\/(201|202)$/.test(u.pathname))return new Response(JSON.stringify({id:Number(u.pathname.split('/').at(-1)),athlete:{id:101},name:'Treino privado do Strava',sport_type:'Run',start_date:past.toISOString(),elapsed_time:1800,moving_time:1800,distance:6000,average_heartrate:142}),{status:200});
    if(u.pathname.endsWith('/streams'))return new Response(JSON.stringify({time:{data:Array.from({length:61},(_,i)=>i*30)},distance:{data:Array.from({length:61},(_,i)=>i*100)},heartrate:{data:Array(61).fill(142)}}),{status:200});
    throw Error('Unexpected test URL '+u.pathname);
  };
  const app=await createApp({pool:db.pool,config,stravaFetch:fakeFetch}),coach={http:request.agent(app)},athlete={http:request.agent(app)};
  const login=ok(await send(coach,'post','/api/auth/login',{email:config.adminEmail,password:PASSWORD}));coach.csrf=login.csrfToken;coach.user=login.user;
  const signup=ok(await send(athlete,'post','/api/auth/register',{name:'Atleta Strava',email:'strava-athlete@example.test',password:PASSWORD,role:'athlete',coachingPreference:'solo'}));athlete.csrf=signup.csrfToken;athlete.user=signup.user;
  await db.pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[athlete.user.id]);
  const invite=ok(await send(coach,'post','/api/connections/codes',{name:athlete.user.name,email:athlete.user.email}));const connected=ok(await send(athlete,'post','/api/connections/redeem',{code:invite.code}));athlete.csrf=connected.csrfToken;
  const activityPath='/api/athletes/'+athlete.user.id+'/activities';
  const start=ok(await send(athlete,'post','/api/integrations/strava/connect',{consent:true,historyMonths:1}));
  const authorization=new URL(start.authorizationUrl);assert.equal(authorization.hostname,'www.strava.com');
  const callback=await athlete.http.get('/api/integrations/strava/callback').query({state:authorization.searchParams.get('state'),code:'fake-code',scope:'activity:read,activity:read_all'});
  assert.equal(callback.status,303);assert.equal(callback.headers.location,'/?strava=connected');
  let status=ok(await athlete.http.get('/api/integrations/strava'));assert.equal(status.connected,true);assert.equal(status.automaticSync,true);assert.equal(status.jobs[0].months,1);
  assert.ok(Date.parse(status.jobs[0].startAt)<Date.parse(status.jobs[0].endAt));assert.equal(status.jobs[0].progress.discovered,0);
  const retryPath=`/api/integrations/strava/history/${status.jobs[0].id}/retry`;
  assert.equal((await send(coach,'post',retryPath)).status,403);
  assert.equal((await send(athlete,'post',retryPath)).status,409);
  const stored=(await db.pool.query('SELECT access_token,refresh_token FROM strava_connections WHERE athlete_id=$1',[athlete.user.id])).rows[0];assert.notEqual(stored.access_token,'fake-access-token');assert.notEqual(stored.refresh_token,'fake-refresh-token');
  for(let i=0;i<4;i++)await app.locals.stravaSync.runOnce();
  status=ok(await athlete.http.get('/api/integrations/strava'));
  assert.equal(status.jobs[0].progress.discovered,1);assert.equal(status.jobs[0].progress.imported,1);assert.equal(status.syncProgress.material,1);
  let activities=ok(await athlete.http.get(activityPath)).activities;assert.equal(activities.length,1);assert.equal(activities[0].sourceProvider,'strava');assert.equal(activities[0].performedOn,day);assert.equal(activities[0].input.distanceMeters,6000);
  assert.equal(ok(await coach.http.get(activityPath)).activities.length,0);
  assert.equal((await send(coach,'put',activityPath+'/'+activities[0].id,{version:activities[0].version,name:'Changed',performedOn:day,input:{sport:'run',durationSeconds:100}})).status,404);
  const event={object_type:'activity',aspect_type:'create',object_id:202,owner_id:101,subscription_id:999,event_time:Math.floor(Date.now()/1000),updates:{}};
  const endpoint='/integrations/strava/webhook/'+config.strava.webhookToken;
  assert.equal((await request(app).post(endpoint).send(event)).status,200);assert.equal((await request(app).post(endpoint).send(event)).status,200);
  for(let i=0;i<3;i++)await app.locals.stravaSync.runOnce();
  activities=ok(await athlete.http.get(activityPath)).activities;assert.equal(activities.length,2);assert.equal(new Set(activities.map(a=>a.externalId)).size,2);
  const coachLoad=ok(await coach.http.get('/api/athletes/'+athlete.user.id+'/training-load?from='+day+'&to='+day));assert.equal(coachLoad.activities.length,0);assert.doesNotMatch(JSON.stringify(coachLoad),/Treino privado do Strava|fake-access-token|fake-refresh-token/);
  ok(await send(athlete,'post',activityPath,{name:'Atividade manual preservada',performedOn:day,input:{sport:'run',durationSeconds:1200}}));
  ok(await send(athlete,'delete','/api/integrations/strava'));
  activities=ok(await athlete.http.get(activityPath)).activities;assert.equal(activities.length,1);assert.equal(activities[0].name,'Atividade manual preservada');
  for(let i=0;i<3;i++)await app.locals.stravaSync.runOnce();
  assert.ok(calls.includes('/oauth/revoke'));
  status=ok(await athlete.http.get('/api/integrations/strava'));assert.equal(status.connected,false);
  assert.equal((await db.pool.query("SELECT id FROM activities WHERE source_provider='strava'")).rows.length,0);
  const cleared=(await db.pool.query("SELECT id,payload,dedupe_key,history_job_id FROM strava_jobs WHERE kind='activity'")).rows;
  assert.ok(cleared.every(job=>job.dedupe_key===`cancelled:${job.id}`&&job.history_job_id===null&&Object.keys(job.payload).length===0));
});
