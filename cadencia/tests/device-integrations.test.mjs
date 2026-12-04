import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import express from 'express';
import request from 'supertest';
import pg from 'pg';
import {createMemoryPool} from './memory-database.mjs';
import {migrate} from '../server/database.mjs';
import {installDeviceIntegrations} from '../server/device-integrations.mjs';
import {decryptToken} from '../server/strava-client.mjs';

const ORIGIN='http://localhost:3000',real=process.env.CADENCIA_TEST_POSTGRES==='1';
async function database(){
  if(!real){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
  const connectionString=process.env.TEST_DATABASE_URL;assert.ok(connectionString);assert.notEqual(connectionString,process.env.DATABASE_URL);
  const schema='devices_auth_'+randomUUID().replaceAll('-',''),ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
  const control=new pg.Pool({connectionString,ssl,max:1});await control.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString,ssl,max:8,options:'-c search_path='+schema});
  return {pool,close:async()=>{await pool.end();try{await control.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await control.end();}}};
}

test('conexões, consentimento, preferências e webhook Polar ('+(real?'PostgreSQL':'pg-mem')+')',async t=>{
  const db=await database();t.after(db.close);const {pool}=db;await migrate(pool);
  const ids={a:randomUUID(),b:randomUUID(),coach:randomUUID()},sessions={a:'session-a',b:'session-b',coach:'session-coach'};
  for(const [label,id] of Object.entries(ids)){
    await pool.query('INSERT INTO users(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)',[id,label+'@test.invalid',label,'test-hash',label==='coach'?'coach':'athlete']);
    await pool.query('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,$4)',[sessions[label],id,'csrf',new Date(Date.now()+3600000)]);
  }
  const config={origin:ORIGIN,polar:{enabled:true,clientId:'polar-client',clientSecret:'polar-secret-test',tokenKey:'ab'.repeat(32),webhookToken:'w'.repeat(43),webhookSecret:'s'.repeat(64)},garmin:{enabled:true,clientId:'garmin-client',clientSecret:'garmin-secret-test',tokenKey:'cd'.repeat(32)}};
  const events=[],reconciles=[],registrations=[];let exchanges=0,deferred=null,externalUser='9001',grant='accesslink.read_all';
  const clients={polar:{authorizationUrl:state=>'https://flow.polar.com/oauth2/authorization?state='+state,exchange:async()=>{exchanges++;if(deferred)await deferred;return {access_token:'polar-athlete-access',x_user_id:externalUser,scope:grant};},register:async(...args)=>{registrations.push(args);return {};}}};
  const sync={enqueueReconcile:async(id,provider)=>{reconciles.push({id,provider});return {id:'job',kind:'reconcile',status:'pending'};},enqueueExercise:async(...args)=>{events.push(args);return {id:'exercise-job'};},disconnect:async(id,provider)=>{await pool.query("UPDATE device_connections SET status='disconnected',external_user_id=NULL,access_token=NULL,refresh_token=NULL,generation=generation+1 WHERE athlete_id=$1 AND provider=$2",[id,provider]);return {remoteRevocationPending:false};}};
  const app=express();app.use(express.json({verify:(req,_res,buf)=>{req.rawBody=Buffer.from(buf);}}));
  app.use((req,_res,next)=>{const label=req.headers['x-test-user'];if(ids[label]){req.user={id:ids[label],role:label==='coach'?'coach':'athlete'};req.session={token_hash:req.headers['x-test-session']||sessions[label],csrf_token:'csrf'};}next();});
  const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next),authenticated=(req,_res,next)=>req.user?next():next(Object.assign(Error('Login'),{status:401})),csrf=(req,_res,next)=>req.headers['x-csrf-token']==='csrf'&&req.headers.origin===ORIGIN?next():next(Object.assign(Error('CSRF'),{status:403}));
  installDeviceIntegrations(app,{pool,config,clients,sync,asyncRoute,authenticated,csrf,limit:()=> (_req,_res,next)=>next()});
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({error:error.message}));
  const send=(method,path,user='a',body={})=>request(app)[method](path).set('X-Test-User',user).set('Origin',ORIGIN).set('X-CSRF-Token','csrf').send(body);
  const start=async(user='a',shareWithCoach=false)=>{const r=await send('post','/api/integrations/polar/connect',user,{consent:true,shareWithCoach});assert.equal(r.status,200,JSON.stringify(r.body));return new URL(r.body.authorizationUrl).searchParams.get('state');};
  const callback=(state,user='a',extra='')=>request(app).get('/api/integrations/polar/callback?state='+state+'&code=code'+extra).set('X-Test-User',user);

  await t.test('somente atleta próprio, CSRF e consentimento explícito; Garmin não promete transferência',async()=>{
    assert.equal((await request(app).get('/api/integrations/devices')).status,401);
    assert.equal((await send('get','/api/integrations/devices','coach')).status,403);
    assert.equal((await request(app).post('/api/integrations/polar/connect').set('X-Test-User','a').send({consent:true,shareWithCoach:false})).status,403);
    assert.equal((await send('post','/api/integrations/polar/connect','a',{consent:true})).status,422);
    assert.equal((await send('post','/api/integrations/polar/connect','a',{consent:false,shareWithCoach:false})).status,422);
    config.polar.enabled=false;assert.equal((await send('post','/api/integrations/polar/connect','a',{consent:true,shareWithCoach:false})).status,503);config.polar.enabled=true;
    assert.equal((await send('post','/api/integrations/garmin/connect','a',{consent:true,shareWithCoach:false})).status,503);
    const status=await send('get','/api/integrations/devices');assert.equal(status.status,200);assert.equal(status.body.providers.find(p=>p.provider==='garmin').available,false);assert.equal(status.body.providers.find(p=>p.provider==='garmin').ready,false);
    assert.match(status.body.providers.find(p=>p.provider==='polar').historyNotice,/após|depois/);
  });
  await t.test('preferências independem da conexão, têm versão e são isoladas',async()=>{
    const initial=(await send('get','/api/integrations/devices')).body.preferences,document=structuredClone(initial.document);document.sources.run='polar';document.sources.bike_indoor='garmin';
    const saved=await send('put','/api/integrations/preferences','a',{version:initial.version,document});assert.equal(saved.status,200,JSON.stringify(saved.body));assert.equal(saved.body.preferences.document.sources.run,'polar');
    assert.equal((await send('put','/api/integrations/preferences','a',{version:initial.version,document})).status,409);
    assert.notEqual((await send('get','/api/integrations/devices','b')).body.preferences.document.sources.run,'polar');
    assert.equal((await send('put','/api/integrations/preferences','coach',{version:1,document})).status,403);
  });
  await t.test('OAuth vincula estado à sessão e ao atleta; tokens e identidade externa não são expostos',async()=>{
    const state=await start('a',true);
    assert.equal((await callback(state,'b')).headers.location,'/?integration=polar&result=error');
    assert.equal((await callback(state).set('X-Test-Session','other-login')).headers.location,'/?integration=polar&result=error');assert.equal(exchanges,0);
    assert.equal((await callback(state)).headers.location,'/?integration=polar&result=connected');assert.equal(exchanges,1);assert.equal(registrations.length,1);assert.deepEqual(reconciles,[{id:ids.a,provider:'polar'}]);
    assert.equal((await callback(state)).headers.location,'/?integration=polar&result=error');assert.equal(exchanges,1);
    const row=(await pool.query("SELECT * FROM device_connections WHERE athlete_id=$1 AND provider='polar'",[ids.a])).rows[0];assert.equal(row.share_with_coach,true);assert.notEqual(row.access_token,'polar-athlete-access');assert.equal(decryptToken(row.access_token,config.polar.tokenKey),'polar-athlete-access');
    const status=(await send('get','/api/integrations/devices')).body;assert.equal(status.providers[0].automaticSync,true);assert.equal(status.providers[0].shareWithCoach,true);assert.doesNotMatch(JSON.stringify(status),/polar-athlete-access|9001|polar-secret-test/);
    assert.equal((await send('post','/api/integrations/polar/connect','a',{consent:true,shareWithCoach:false})).status,409);
  });
  await t.test('negação, escopo insuficiente e conta já vinculada não registram outro atleta',async()=>{
    let state=await start('b');assert.equal((await callback(state,'b','&error=access_denied')).headers.location,'/?integration=polar&result=denied');
    state=await start('b');grant='other';assert.equal((await callback(state,'b')).headers.location,'/?integration=polar&result=error');grant='accesslink.read_all';
    const before=registrations.length;state=await start('b');assert.equal((await callback(state,'b')).headers.location,'/?integration=polar&result=error');assert.equal(registrations.length,before);
    assert.equal((await pool.query('SELECT * FROM device_connections WHERE athlete_id=$1',[ids.b])).rows.length,0);
  });
  await t.test('cancelamento durante troca do código impede registro, conexão e busca posterior',async()=>{
    await send('delete','/api/integrations/polar');
    let release,started;const begun=new Promise(resolve=>started=resolve);deferred=new Promise(resolve=>release=resolve);const original=clients.polar.exchange;clients.polar.exchange=async(...args)=>{started();return original(...args);};
    const before=registrations.length,searches=reconciles.length,state=await start(),pending=callback(state).then(r=>r);await begun;
    assert.equal((await send('delete','/api/integrations/polar')).status,200);release();assert.equal((await pending).headers.location,'/?integration=polar&result=error');assert.equal(registrations.length,before);assert.equal(reconciles.length,searches);
    assert.equal((await pool.query('SELECT status FROM device_connections WHERE athlete_id=$1',[ids.a])).rows[0].status,'disconnected');
    deferred=null;clients.polar.exchange=original;
    assert.equal((await callback(await start())).headers.location,'/?integration=polar&result=connected');
  });
  await t.test('webhook exige corpo bruto assinado, proprietário correto e não confia em URL recebida',async()=>{
    const endpoint='/integrations/polar/webhook/'+config.polar.webhookToken;
    const payload={event:'EXERCISE',user_id:'9001',entity_id:'abc123',timestamp:new Date().toISOString(),url:'https://evil.invalid/credential-theft'};
    const webhook=(body,{signature,header=body.event,path=endpoint}={})=>{const raw=JSON.stringify(body);return request(app).post(path).set('Content-Type','application/json').set('Polar-Webhook-Event',header).set('Polar-Webhook-Signature',signature||createHmac('sha256',config.polar.webhookSecret).update(raw).digest('hex')).send(raw);};
    assert.equal((await webhook(payload,{signature:'0'.repeat(64)})).status,403);
    assert.equal((await webhook(payload,{header:'PING'})).status,400);
    assert.equal((await webhook(payload,{path:endpoint+'bad'})).status,403);
    assert.equal((await webhook({...payload,user_id:'9002'})).status,200);assert.equal(events.length,0);
    assert.equal((await webhook(payload)).status,200);assert.deepEqual(events,[[ids.a,'polar','abc123']]);
    assert.equal((await webhook({...payload,entity_id:'../bad'})).status,400);
    config.polar.enabled=false;assert.equal((await webhook(payload)).status,200);assert.equal(events.length,1);config.polar.enabled=true;
    const secret=config.polar.webhookSecret;delete config.polar.webhookSecret;
    assert.equal((await request(app).post(endpoint).set('Polar-Webhook-Event','PING').send({event:'PING'})).status,200);
    assert.equal((await request(app).post(endpoint).set('Polar-Webhook-Event','EXERCISE').send(payload)).status,403);
    config.polar.webhookSecret=secret;
    assert.equal((await request(app).post(endpoint).set('Polar-Webhook-Event','PING').send({event:'PING'})).status,403);
    assert.equal((await webhook({event:'PING'})).status,200);
  });
  await t.test('revogação pendente bloqueia conexão e callback sem expor credencial',async()=>{
    await send('delete','/api/integrations/polar');const state=await start(),job=randomUUID(),before=exchanges;
    await pool.query("INSERT INTO device_jobs(id,athlete_id,provider,kind,dedupe_key,payload,status,generation) VALUES($1,$2,'polar','revoke',$1,$3,'pending',1)",[job,ids.a,JSON.stringify({accessToken:'encrypted-private',externalUserId:'9001'})]);
    assert.equal((await send('post','/api/integrations/polar/connect','a',{consent:true,shareWithCoach:false})).status,409);
    assert.equal((await callback(state)).headers.location,'/?integration=polar&result=error');assert.equal(exchanges,before);
    const status=(await send('get','/api/integrations/devices')).body;assert.equal(status.providers[0].remoteRevocationPending,true);assert.doesNotMatch(JSON.stringify(status),/encrypted-private|9001/);
    await pool.query('DELETE FROM device_jobs WHERE id=$1',[job]);assert.equal((await callback(await start())).headers.location,'/?integration=polar&result=connected');
  });
  await t.test('registro remoto sem gravação local fica em fila de revogação criptografada',{timeout:10000},async()=>{
    externalUser='9010';const state=await start('b'),originalConnect=pool.connect.bind(pool);let injected=false;
    pool.connect=function(callback){
      // pg.Pool.query uses connect(callback); leave its lifecycle untouched.
      // Only promise-based transaction clients receive the injected write error.
      if(typeof callback==='function')return originalConnect(callback);
      return originalConnect().then(client=>{const query=client.query.bind(client);return {query:async(sql,...params)=>{if(!injected&&String(sql).startsWith('INSERT INTO device_connections')){injected=true;throw Error('Simulated local write failure');}return query(sql,...params);},release:()=>client.release()};});
    };
    try{assert.equal((await callback(state,'b').timeout({deadline:5000})).headers.location,'/?integration=polar&result=error');}finally{pool.connect=originalConnect;}
    assert.equal(injected,true);assert.equal((await pool.query('SELECT * FROM device_connections WHERE athlete_id=$1',[ids.b])).rows.length,0);
    const jobs=(await pool.query("SELECT payload,status FROM device_jobs WHERE athlete_id=$1 AND kind='revoke'",[ids.b])).rows;assert.equal(jobs.length,1);assert.equal(jobs[0].status,'pending');assert.equal(jobs[0].payload.externalUserId,'9010');assert.notEqual(jobs[0].payload.accessToken,'polar-athlete-access');assert.equal(decryptToken(jobs[0].payload.accessToken,config.polar.tokenKey),'polar-athlete-access');
    externalUser='9001';
  });
  await t.test('sincronização declara limite de histórico e desconexão funciona desabilitada',async()=>{
    assert.equal((await send('post','/api/integrations/polar/sync','a',{months:6})).status,422);
    assert.equal((await send('post','/api/integrations/polar/sync')).status,202);
    assert.equal((await send('post','/api/integrations/garmin/sync')).status,503);
    config.polar.enabled=false;assert.equal((await send('delete','/api/integrations/polar')).status,200);config.polar.enabled=true;
  });
});
