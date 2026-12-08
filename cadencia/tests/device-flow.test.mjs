import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import {createMemoryPool} from './memory-database.mjs';
import {migrate,bootstrapAdmin} from '../server/database.mjs';
import {loadConfig} from '../server/config.mjs';
import {createApp} from '../server/app.mjs';
const ORIGIN='http://localhost:3000',PASSWORD='Senha-dispositivos-testes!',real=process.env.CADENCIA_TEST_POSTGRES==='1';
async function database(){if(!real){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
 const connectionString=process.env.TEST_DATABASE_URL;assert.ok(connectionString);assert.notEqual(connectionString,process.env.DATABASE_URL);
 const schema='device_flow_'+randomUUID().replaceAll('-',''),ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
 const control=new pg.Pool({connectionString,ssl,max:1});await control.query(`CREATE SCHEMA "${schema}"`);
 const pool=new pg.Pool({connectionString,ssl,max:8,options:'-c search_path='+schema});return {pool,close:async()=>{await pool.end();try{await control.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await control.end();}}};
}
function send(actor,method,path,body={}){return actor.http[method](path).set('Origin',ORIGIN).set('X-CSRF-Token',actor.csrf||'').send(body);}
function ok(r,status=[200,201]){assert.ok(status.includes(r.status),`HTTP ${r.status}: ${JSON.stringify(r.body)}`);return r.body;}
for(const share of [false,true])test(`Polar completo: filtro, webhook e compartilhamento ${share} (${real?'PostgreSQL':'pg-mem'})`,async t=>{
 const db=await database();t.after(db.close);await migrate(db.pool);
 const config=loadConfig({APP_ORIGIN:ORIGIN,ADMIN_EMAIL:'device-coach@example.test',ADMIN_NAME:'Treinador',ADMIN_PASSWORD:PASSWORD,POLAR_ENABLED:'true',POLAR_CLIENT_ID:'fake-id',POLAR_CLIENT_SECRET:'fake-secret',POLAR_TOKEN_KEY:'a'.repeat(64),POLAR_WEBHOOK_TOKEN:'b'.repeat(43),POLAR_WEBHOOK_SECRET:'fake-signature-secret-key-at-least-32'});
 await bootstrapAdmin(db.pool,config);const calls=[],date=new Date(Date.now()-86400000).toISOString().slice(0,10);
 const fakeFetch=async(url,init={})=>{const u=new URL(url);calls.push(init.method+' '+u.pathname);const json=(data,status=200)=>new Response(JSON.stringify(data),{status});
  if(u.pathname==='/v2/oauth2/token')return json({access_token:'fake-token',token_type:'bearer',x_user_id:101});
  if(u.pathname==='/v3/users'&&init.method==='POST')return json({'polar-user-id':101,'member-id':JSON.parse(init.body)['member-id']},201);
  if(u.pathname==='/v3/users/101'&&init.method==='DELETE')return new Response(null,{status:204});
  if(u.pathname==='/v3/exercises')return json(['run1','bike1','indoor1','strength1'].map(id=>({id})));
  if(u.pathname.startsWith('/v3/exercises/')){const id=u.pathname.split('/').at(-1);return json({id,polar_user:'https://www.polaraccesslink.com/v3/users/101',device:'Polar teste',device_id:'POLAR-A',start_time:date+'T09:00:00',start_time_utc_offset:-180,duration:'PT30M',distance:6000,heart_rate:{average:145},sport:'RUNNING',detailed_sport_info:{run1:'RUNNING',bike1:'CYCLING',indoor1:'TREADMILL_RUNNING',strength1:'STRENGTH_TRAINING'}[id],samples:[{'sample-type':'0','recording-rate':30,data:Array(61).fill(145).join(',')},{'sample-type':'10','recording-rate':30,data:Array.from({length:61},(_,i)=>i*100).join(',')}]});}
  throw Error('Unexpected '+u.pathname);
 };
 const app=await createApp({pool:db.pool,config,polarFetch:fakeFetch}),coach={http:request.agent(app)},athlete={http:request.agent(app)};
 const login=ok(await send(coach,'post','/api/auth/login',{email:config.adminEmail,password:PASSWORD}));coach.csrf=login.csrfToken;
 const signup=ok(await send(athlete,'post','/api/auth/register',{name:'Atleta Polar',email:'polar-athlete@example.test',password:PASSWORD,role:'athlete',coachingPreference:'solo'}));athlete.csrf=signup.csrfToken;athlete.user=signup.user;
 await db.pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[signup.user.id]);
 const invite=ok(await send(coach,'post','/api/connections/codes',{name:'Atleta Polar',email:signup.user.email}));athlete.csrf=ok(await send(athlete,'post','/api/connections/redeem',{code:invite.code})).csrfToken;
 let info=ok(await athlete.http.get('/api/integrations/devices'));assert.equal(info.providers.find(p=>p.provider==='garmin').available,false);
 assert.equal((await send(athlete,'post','/api/integrations/garmin/connect',{consent:true,shareWithCoach:false})).status,503);
 const prefs=info.preferences.document;prefs.sources.bike='strava';prefs.sources.strength='none';prefs.devices.polar=['POLAR-A'];
 ok(await send(athlete,'put','/api/integrations/preferences',{version:info.preferences.version,document:prefs}));
 const start=ok(await send(athlete,'post','/api/integrations/polar/connect',{consent:true,shareWithCoach:share}));
 const authorization=new URL(start.authorizationUrl);assert.equal(authorization.hostname,'flow.polar.com');
 const callback=await athlete.http.get('/api/integrations/polar/callback').query({state:authorization.searchParams.get('state'),code:'fake-code'});assert.equal(callback.status,303);assert.match(callback.headers.location,/result=connected/);
 for(let i=0;i<8;i++)await app.locals.deviceSync.runOnce();
 const path='/api/athletes/'+athlete.user.id+'/activities';let activities=ok(await athlete.http.get(path)).activities;
 assert.equal(activities.length,2);assert.deepEqual(new Set(activities.map(a=>a.input.source.category)),new Set(['run','run_indoor']));assert.equal(activities[0].sourceProvider,'polar');assert.equal(activities[0].canEdit,false);
 assert.equal(ok(await coach.http.get(path)).activities.length,share?2:0);
 const stored=(await db.pool.query('SELECT access_token FROM device_connections WHERE athlete_id=$1',[athlete.user.id])).rows[0];assert.notEqual(stored.access_token,'fake-token');
 const maps=(await db.pool.query('SELECT status FROM device_imports WHERE athlete_id=$1',[athlete.user.id])).rows;assert.equal(maps.filter(m=>m.status==='filtered').length,2);
 const event={event:'EXERCISE',user_id:101,entity_id:'run1',timestamp:new Date().toISOString(),url:'https://attacker.invalid/never-fetch'},raw=JSON.stringify(event),signature=createHmac('sha256',config.polar.webhookSecret).update(raw).digest('hex');
 const endpoint='/integrations/polar/webhook/'+config.polar.webhookToken;
 assert.equal((await request(app).post(endpoint).set('Content-Type','application/json').set('Polar-Webhook-Event','EXERCISE').set('Polar-Webhook-Signature','0'.repeat(64)).send(raw)).status,403);
 for(let i=0;i<2;i++)assert.equal((await request(app).post(endpoint).set('Content-Type','application/json').set('Polar-Webhook-Event','EXERCISE').set('Polar-Webhook-Signature',signature).send(raw)).status,200);
 for(let i=0;i<3;i++)await app.locals.deviceSync.runOnce();
 activities=ok(await athlete.http.get(path)).activities;assert.equal(activities.length,2);
 assert.equal((await send(athlete,'put',path+'/'+activities[0].id,{version:activities[0].version,name:'Editado',performedOn:date,input:{sport:'run',durationSeconds:100}})).status,403);
 ok(await send(athlete,'delete',path+'/'+activities[0].id,{version:activities[0].version}));
 ok(await send(athlete,'post','/api/integrations/polar/sync'),[200,202]);for(let i=0;i<8;i++)await app.locals.deviceSync.runOnce();assert.equal(ok(await athlete.http.get(path)).activities.length,1);
 ok(await send(athlete,'post',path,{name:'Manual',performedOn:date,input:{sport:'run',durationSeconds:1200}}));
 ok(await send(athlete,'delete','/api/integrations/polar'));for(let i=0;i<3;i++)await app.locals.deviceSync.runOnce();
 activities=ok(await athlete.http.get(path)).activities;assert.equal(activities.length,1);assert.equal(activities[0].name,'Manual');assert.ok(calls.includes('DELETE /v3/users/101'));
 info=ok(await athlete.http.get('/api/integrations/devices'));assert.equal(info.providers.find(p=>p.provider==='polar').connected,false);assert.equal(info.devices.filter(d=>d.provider==='polar').length,0);
});
