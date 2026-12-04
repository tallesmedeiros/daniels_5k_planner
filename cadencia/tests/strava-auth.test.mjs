import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import express from 'express';
import request from 'supertest';
import pg from 'pg';
import {createMemoryPool} from './memory-database.mjs';
import {migrate} from '../server/database.mjs';
import {installStrava} from '../server/strava.mjs';
import {createStravaClient,encryptToken,decryptToken,stravaId,isStravaEnabled} from '../server/strava-client.mjs';

const ORIGIN='http://localhost:3000';
const settings=()=>({origin:ORIGIN,strava:{enabled:true,usageApproved:true,clientId:'123',clientSecret:'client-secret-test',tokenKey:'ab'.repeat(32),webhookToken:'w'.repeat(43),verifyToken:'v'.repeat(43),subscriptionId:'456'}});
const reply=(data,status=200,headers={})=>new Response(data===null?null:JSON.stringify(data),{status,headers:{'Content-Type':'application/json',...headers}});
const real=process.env.CADENCIA_TEST_POSTGRES==='1';
async function database() {
  if(!real){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
  const connectionString=process.env.TEST_DATABASE_URL;assert.ok(connectionString);assert.notEqual(connectionString,process.env.DATABASE_URL);
  const schema='strava_auth_'+randomUUID().replaceAll('-',''),ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
  const control=new pg.Pool({connectionString,ssl,max:1});await control.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString,ssl,max:5,options:'-c search_path='+schema});
  return {pool,close:async()=>{await pool.end();try{await control.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await control.end();}}};
}

test('tokens usam criptografia autenticada, não expõem valores e detectam adulteração',()=>{
  const key=settings().strava.tokenKey,value='secreto-do-atleta',first=encryptToken(value,key),second=encryptToken(value,key);
  assert.notEqual(first,second);assert.ok(!first.includes(value));assert.equal(decryptToken(first,key),value);
  const parts=first.split('.');parts[2]=(parts[2][0]==='a'?'b':'a')+parts[2].slice(1);
  assert.throws(()=>decryptToken(parts.join('.'),key),/autorização Strava/);
  assert.throws(()=>decryptToken(first,'cd'.repeat(32)),/autorização Strava/);
  assert.throws(()=>encryptToken(value,'bad'));
  assert.equal(stravaId({id:9007199254740992,id_str:'9007199254740992'}),'9007199254740992');
  assert.throws(()=>stravaId(9007199254740992));
});

test('cliente usa endpoints fixos, formulário OAuth, revogação nova e limites globais',async()=>{
  const config=settings(),seen=[],now=new Date('2026-12-04T10:14:20Z');
  let response=reply({access_token:'access',refresh_token:'refresh'});
  const client=createStravaClient({config,now:()=>now,fetchImpl:async(url,init)=>{seen.push({url,init});return response;}});
  const url=new URL(client.authorizationUrl('state-test'));assert.equal(url.origin,'https://www.strava.com');assert.equal(url.searchParams.get('scope'),'activity:read,activity:read_all');assert.equal(url.searchParams.get('redirect_uri'),ORIGIN+'/api/integrations/strava/callback');
  await client.exchange('one-time-code');assert.equal(seen[0].url,'https://www.strava.com/oauth/token');assert.equal(new URLSearchParams(seen[0].init.body).get('grant_type'),'authorization_code');assert.equal(seen[0].init.redirect,'error');
  response=reply({});await client.refresh('last-refresh');assert.equal(new URLSearchParams(seen[1].init.body).get('refresh_token'),'last-refresh');
  response=reply(null);await client.revoke('last-refresh');assert.equal(seen[2].url,'https://www.strava.com/oauth/revoke');assert.equal(seen[2].init.headers.Authorization,'Basic '+Buffer.from('123:client-secret-test').toString('base64'));assert.equal(new URLSearchParams(seen[2].init.body).get('token_type_hint'),'refresh_token');
  response=reply([] ,200,{'X-ReadRateLimit-Limit':'100,1000','X-ReadRateLimit-Usage':'100,1000'});await client.request('access','/athlete/activities',{page:2});assert.equal(client.retryAt.toISOString(),'2026-12-05T00:00:01.000Z');
  response=reply({message:'client-secret-test access refresh'},429,{'X-ReadRateLimit-Limit':'100,1000','X-ReadRateLimit-Usage':'100,20'});
  await assert.rejects(client.request('access','/activities/123'),e=>e.status===429&&e.retryAt.toISOString()==='2026-12-04T10:15:01.000Z'&&!e.message.includes('client-secret-test'));
  assert.throws(()=>client.request('access','//evil.example/steal'));
  response=reply({errors:[{resource:'RefreshToken',field:'refresh_token',code:'invalid'}]},400);await assert.rejects(client.refresh('expired'),e=>e.reauthorize===true&&e.status===401);
  response=reply({errors:[{resource:'Application',field:'client_secret',code:'invalid'}]},400);await assert.rejects(client.refresh('valid'),e=>!e.reauthorize&&e.status===400);
  response=reply({secret:'access'},401);await assert.rejects(client.request('access','/athlete'),e=>e.reauthorize===true&&!e.message.includes('access'));
});

test('integração desabilitada ou sem autorização específica não fica operacional',()=>{
  assert.equal(isStravaEnabled(settings()),true);
  assert.equal(isStravaEnabled({...settings(),strava:{...settings().strava,usageApproved:false}}),false);
  assert.equal(isStravaEnabled({origin:ORIGIN}),false);
});

test('OAuth e webhook preservam autorização, identidade e cancelamento ('+(real?'PostgreSQL':'pg-mem')+')',async t=>{
  const db=await database();t.after(db.close);const {pool}=db;await migrate(pool);
  const ids={a:randomUUID(),b:randomUUID(),coach:randomUUID()},sessions={a:'session-a',b:'session-b',coach:'session-coach'};
  for(const [label,id] of Object.entries(ids)){
    await pool.query('INSERT INTO users(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)',[id,label+'@test.invalid',label,'test-hash',label==='coach'?'coach':'athlete']);
    await pool.query('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,$4)',[sessions[label],id,'csrf',new Date(Date.now()+3600000)]);
  }
  const config=settings(),events=[],history=[],disconnects=[];let exchanges=0,deferred=null,stravaAccount='9001',grantedScope='activity:read activity:read_all';
  const realClient=createStravaClient({config,fetchImpl:async()=>{throw Error('No network');}});
  const client={...realClient,exchange:async()=>{exchanges++;if(deferred)await deferred;return {access_token:'athlete-access',refresh_token:'athlete-refresh',expires_at:Math.floor(Date.now()/1000)+21600,scope:grantedScope,athlete:{id_str:stravaAccount}};}};
  const sync={enqueueHistory:async(id,months)=>{history.push({id,months});return {id:'job',kind:'history',payload:{months},status:'pending',processed:0};},enqueueEvent:async event=>{events.push(event);return {id:'event-job'};},disconnect:async id=>{disconnects.push(id);await pool.query("UPDATE strava_connections SET status='disconnected',access_token=NULL,refresh_token=NULL,generation=generation+1 WHERE athlete_id=$1",[id]);}};
  const app=express();app.use(express.json());
  app.use((req,_res,next)=>{const label=req.headers['x-test-user'];if(ids[label]){req.user={id:ids[label],role:label==='coach'?'coach':'athlete'};req.session={token_hash:req.headers['x-test-session']||sessions[label],csrf_token:'csrf'};}next();});
  const asyncRoute=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next),authenticated=(req,_res,next)=>req.user?next():next(Object.assign(Error('Login'),{status:401})),csrf=(req,_res,next)=>req.headers['x-csrf-token']==='csrf'&&req.headers.origin===ORIGIN?next():next(Object.assign(Error('CSRF'),{status:403}));
  installStrava(app,{pool,config,client,sync,asyncRoute,authenticated,csrf,limit:()=> (_req,_res,next)=>next()});
  app.use((error,_req,res,_next)=>res.status(error.status||500).json({error:error.message}));
  const send=(method,path,user='a',body={})=>request(app)[method](path).set('X-Test-User',user).set('Origin',ORIGIN).set('X-CSRF-Token','csrf').send(body);
  const start=async(user='a',months=0)=>{const result=await send('post','/api/integrations/strava/connect',user,{consent:true,historyMonths:months});assert.equal(result.status,200,JSON.stringify(result.body));return new URL(result.body.authorizationUrl).searchParams.get('state');};
  const callback=(state,user='a',extra='')=>request(app).get('/api/integrations/strava/callback?state='+state+'&code=code&scope=activity:read,activity:read_all'+extra).set('X-Test-User',user);

  await t.test('CSRF, atleta próprio, consentimento e janelas permitidas',async()=>{
    assert.equal((await request(app).get('/api/integrations/strava')).status,401);
    assert.equal((await send('get','/api/integrations/strava','coach')).status,403);
    assert.equal((await request(app).post('/api/integrations/strava/connect').set('X-Test-User','a').send({consent:true})).status,403);
    assert.equal((await send('post','/api/integrations/strava/connect','a',{historyMonths:4,consent:true})).status,422);
    assert.equal((await send('post','/api/integrations/strava/connect','a',{historyMonths:1})).status,422);
    config.strava.usageApproved=false;assert.equal((await send('post','/api/integrations/strava/connect','a',{consent:true})).status,503);config.strava.usageApproved=true;
    const sub=config.strava.subscriptionId;delete config.strava.subscriptionId;assert.equal((await send('post','/api/integrations/strava/connect','a',{consent:true})).status,503);config.strava.subscriptionId=sub;
  });
  await t.test('estado vinculado ao atleta e à sessão, criptografia e histórico escolhido',async()=>{
    const state=await start('a',3);
    assert.equal((await callback(state,'b')).headers.location,'/?strava=error');
    assert.equal((await callback(state).set('X-Test-Session','other-login')).headers.location,'/?strava=error');
    assert.equal(exchanges,0);
    assert.equal((await callback(state)).headers.location,'/?strava=connected');assert.equal(exchanges,1);assert.deepEqual(history,[{id:ids.a,months:3}]);
    assert.equal((await callback(state)).headers.location,'/?strava=error');assert.equal(exchanges,1);
    const row=(await pool.query('SELECT * FROM strava_connections WHERE athlete_id=$1',[ids.a])).rows[0];assert.ok(!JSON.stringify(row).includes('athlete-access'));assert.equal(decryptToken(row.refresh_token,config.strava.tokenKey),'athlete-refresh');
    const status=await send('get','/api/integrations/strava');assert.equal(status.body.automaticSync,true);assert.ok(!JSON.stringify(status.body).includes('9001'));assert.ok(!JSON.stringify(status.body).includes('token'));
  });
  await t.test('recusa, escopo insuficiente e conta duplicada não autorizam importação',async()=>{
    let state=await start('b');assert.equal((await callback(state,'b','&error=access_denied')).headers.location,'/?strava=denied');
    state=await start('b');grantedScope='activity:read';assert.equal((await callback(state,'b')).headers.location,'/?strava=error');grantedScope='activity:read activity:read_all';
    state=await start('b');assert.equal((await callback(state,'b')).headers.location,'/?strava=error');
    assert.equal((await pool.query('SELECT * FROM strava_connections WHERE athlete_id=$1',[ids.b])).rows.length,0);
  });
  await t.test('activity:read_all isolado inclui leitura comum e permite a conexão',async()=>{
    const state=await start();grantedScope='activity:read_all';
    const result=await request(app).get('/api/integrations/strava/callback?state='+state+'&code=code&scope=activity:read_all').set('X-Test-User','a');
    assert.equal(result.headers.location,'/?strava=connected');
    const saved=(await pool.query('SELECT scope FROM strava_connections WHERE athlete_id=$1',[ids.a])).rows[0];assert.equal(saved.scope,'activity:read_all');
    grantedScope='activity:read activity:read_all';
  });
  await t.test('cancelamento durante troca de código impede reconexão e novo histórico',async()=>{
    let release,started;const begun=new Promise(resolve=>started=resolve);deferred=new Promise(resolve=>release=resolve);
    const original=client.exchange;client.exchange=async(...args)=>{started();return original(...args);};
    const state=await start('a',6),pending=callback(state).then(r=>r);await begun;
    assert.equal((await send('delete','/api/integrations/strava')).status,200);release();const result=await pending;
    assert.equal(result.headers.location,'/?strava=error');assert.equal(history.length,1);
    const row=(await pool.query('SELECT * FROM strava_connections WHERE athlete_id=$1',[ids.a])).rows[0];assert.equal(row.status,'disconnected');assert.equal(row.access_token,null);
    deferred=null;client.exchange=original;
    assert.equal((await callback(await start())).headers.location,'/?strava=connected');
  });
  await t.test('status mantém histórico visível e contagem da fila sem expor payloads',async()=>{
    const historyId=randomUUID();
    await pool.query("INSERT INTO strava_jobs(id,athlete_id,kind,dedupe_key,payload,status,generation,created_at) VALUES($1,$2,'history',$1,$3,'completed',1,$4)",[historyId,ids.a,JSON.stringify({months:6,after:123,before:456}),new Date(Date.now()-10000)]);
    for(let i=0;i<12;i++){
      const id=randomUUID();await pool.query("INSERT INTO strava_jobs(id,athlete_id,kind,dedupe_key,payload,status,generation) VALUES($1,$2,'activity',$1,$3,'pending',1)",[id,ids.a,JSON.stringify({stravaActivityId:String(i+1),hidden:'never-return'})]);
    }
    const result=await send('get','/api/integrations/strava');assert.equal(result.status,200);assert.ok(result.body.jobs.some(j=>j.id===historyId));assert.equal(result.body.syncProgress.pending,12);assert.ok(!JSON.stringify(result.body).includes('never-return'));
  });
  await t.test('revogação remota pendente impede reconectar ou concluir callback novo',async()=>{
    const state=await start(),job=randomUUID(),before=exchanges;
    await pool.query("INSERT INTO strava_jobs(id,athlete_id,kind,dedupe_key,payload,status,generation) VALUES($1,$2,'revoke',$1,$3,'pending',1)",[job,ids.a,JSON.stringify({refreshToken:'encrypted-only'})]);
    assert.equal((await send('post','/api/integrations/strava/connect','a',{consent:true})).status,409);
    assert.equal((await callback(state)).headers.location,'/?strava=error');assert.equal(exchanges,before);
    const status=await send('get','/api/integrations/strava');assert.equal(status.body.remoteRevocationPending,true);assert.ok(!JSON.stringify(status.body).includes('encrypted-only'));
    await pool.query('DELETE FROM strava_jobs WHERE id=$1',[job]);
  });
  await t.test('webhook valida desafio, segredo de caminho, assinatura e proprietário sem API remota',async()=>{
    const path='/integrations/strava/webhook/'+config.strava.webhookToken;
    assert.equal((await request(app).get(path+'?hub.mode=subscribe&hub.challenge=challenge&hub.verify_token=bad')).status,403);
    const challenge=await request(app).get(path+'?hub.mode=subscribe&hub.challenge=challenge&hub.verify_token='+config.strava.verifyToken);assert.deepEqual(challenge.body,{'hub.challenge':'challenge'});
    const event={object_type:'activity',aspect_type:'create',object_id:'12345',owner_id:'9001',subscription_id:'456',event_time:Math.floor(Date.now()/1000),updates:{title:'ignored'}};
    const count=exchanges;
    assert.equal((await request(app).post(path).send({...event,subscription_id:'999'})).status,403);
    assert.equal((await request(app).post(path).send({...event,owner_id:'9002'})).status,200);assert.equal(events.length,0);
    assert.equal((await request(app).post(path).send(event)).status,200);assert.equal(events.length,1);assert.equal(exchanges,count);assert.deepEqual(events[0].updates,{});
    assert.equal((await request(app).post(path).send({...event,object_type:'athlete',object_id:'9002',aspect_type:'update',updates:{authorized:'false'}})).status,400);
    config.strava.enabled=false;
    assert.equal((await request(app).post(path).send(event)).status,200);assert.equal(events.length,1);
    assert.equal((await request(app).post(path).send({...event,aspect_type:'delete'})).status,200);assert.equal(events.length,2);
    assert.equal((await request(app).post(path).send({...event,object_type:'athlete',object_id:'9001',aspect_type:'update',updates:{authorized:'false'}})).status,200);assert.equal(events.length,3);
    config.strava.enabled=true;
  });
  await t.test('histórico só aceita janelas suportadas e desconexão continua permitida desabilitada',async()=>{
    for(const month of [1,2,3,6]){const result=await send('post','/api/integrations/strava/history','a',{months:month});assert.equal(result.status,202);assert.equal(result.body.job.months,month);}
    assert.equal((await send('post','/api/integrations/strava/history','a',{months:12})).status,422);
    config.strava.enabled=false;assert.equal((await send('delete','/api/integrations/strava')).status,200);assert.ok(disconnects.length>=2);config.strava.enabled=true;
  });
});
