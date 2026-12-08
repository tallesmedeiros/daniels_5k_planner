import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import request from 'supertest';
import {createApp} from '../server/app.mjs';
import {loadConfig} from '../server/config.mjs';
import {bootstrapAdmin,migrate} from '../server/database.mjs';
import {createMemoryPool} from './memory-database.mjs';

const origin='http://localhost:3000',password='Senha de fixture do vínculo Cadencia!';
const real=process.env.CADENCIA_TEST_POSTGRES==='1';

async function database(){
  if(!real){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
  const connectionString=process.env.TEST_DATABASE_URL;
  assert.ok(connectionString);
  assert.notEqual(connectionString,process.env.DATABASE_URL);
  const schema='connection_end_'+randomUUID().replaceAll('-','');
  const ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
  const admin=new pg.Pool({connectionString,ssl,max:1});
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString,ssl,max:4,options:`-c search_path=${schema}`});
  return {pool,close:async()=>{await pool.end();try{await admin.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await admin.end();}}};
}

function send(actor,method,path,body){
  const call=actor.client[method](path).set('Origin',origin).set('X-CSRF-Token',actor.csrf??'');
  return body===undefined?call:call.send(body);
}
function ok(result,status=200){assert.equal(result.status,status,JSON.stringify(result.body));return result.body;}

function document(name){
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const start=new Date(Date.parse(today+'T12:00:00Z')-20*86400000).toISOString().slice(0,10);
  const custom={name:'Corrida leve',sport:'run',classification:'E',notes:'',blocks:[{stage:'main',kind:'continuous',work:{value:30,unit:'min'},prescription:'rpe',intensity:{rpe:3}}]};
  return {schema:1,name,athlete:'Atleta',start,totalWeeks:2,frequency:3,mesocycles:[{id:randomUUID(),phase:'Base',weeks:2}],weekPhases:{},
    schedule:Object.fromEntries([1,2].map(week=>[week,[1,3,5].map(day=>({id:randomUUID(),day,sport:'run',classification:'E',custom}))])),completed:false};
}

test(`encerrar vínculo revoga o acesso e mantém o histórico do atleta (${real?'PostgreSQL':'pg-mem'})`,async t=>{
  const {pool,close}=await database();t.after(close);await migrate(pool);
  const config=loadConfig({NODE_ENV:'test',APP_ORIGIN:origin,ADMIN_EMAIL:'treinador-vinculo@example.test',ADMIN_PASSWORD:password});
  await bootstrapAdmin(pool,config);
  const app=await createApp({pool,config});
  const coach={client:request.agent(app)},athlete={client:request.agent(app)};
  const login=ok(await send(coach,'post','/api/auth/login',{email:config.adminEmail,password}));coach.csrf=login.csrfToken;
  const signup=ok(await send(athlete,'post','/api/auth/register',{name:'Atleta do histórico',email:'atleta-vinculo@example.test',password,role:'athlete'}),201);athlete.csrf=signup.csrfToken;
  const athleteId=signup.user.id,coachId=login.user.id;
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[athleteId]);
  const invite={name:signup.user.name,email:signup.user.email};
  const {code}=ok(await send(coach,'post','/api/connections/codes',invite),201);
  const spare=ok(await send(coach,'post','/api/connections/codes',invite),201).code;
  ok(await send(athlete,'post','/api/connections/redeem',{code}));
  const created=ok(await send(coach,'post','/api/plans',{athleteId,document:document('Plano publicado')}),201).plan;
  const path='/api/plans/'+created.id;
  const published=ok(await send(coach,'post',path+'/publish',{version:created.version})).plan;
  const sessionId=published.document.schedule[1][0].id;
  const body={publicationVersion:published.publishedVersion,version:0,status:'completed',reason:'',activityIds:[]};
  ok(await send(athlete,'put',path+'/executions/'+sessionId,body));
  ok(await send(coach,'put',path,{version:published.version,document:{...published.document,name:'Rascunho reservado'}}));
  const unpublished=ok(await send(coach,'post','/api/plans',{athleteId,document:document('Plano nunca publicado')}),201).plan;
  await pool.query('INSERT INTO athlete_readiness_sharing(athlete_id,coach_id) VALUES($1,$2)',[athleteId,coachId]);
  await pool.query("INSERT INTO device_connections(athlete_id,provider,status,share_with_coach) VALUES($1,'polar','connected',TRUE)",[athleteId]);
  const activityId=randomUUID();
  await pool.query("INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds,source_provider,external_id) VALUES($1,$2,$2,$2,'Treino Polar',$3,'run','{}','{}','{}','polar','fixture')",[activityId,athleteId,published.document.start]);
  assert.equal((await send(coach,'delete','/api/connections/current',{coachId})).status,403);
  assert.equal((await send(athlete,'delete','/api/connections/current',{coachId:randomUUID()})).status,409);
  assert.equal(ok(await send(athlete,'delete','/api/connections/current',{coachId})).user.coachId,null);
  assert.equal(ok(await send(athlete,'delete','/api/connections/current',{coachId})).user.coachId,null);
  assert.equal((await send(athlete,'post','/api/connections/redeem',{code:spare})).status,400);
  assert.equal((await send(coach,'get',`/api/athletes/${athleteId}/profile`)).status,404);
  assert.equal((await send(coach,'get',path+'/execution')).status,404);
  assert.deepEqual(ok(await send(coach,'get','/api/plans')).plans,[]);
  const athletePlans=ok(await send(athlete,'get','/api/plans')).plans;
  assert.deepEqual(athletePlans.map(plan=>[plan.id,plan.name,plan.status]),[[created.id,'Plano publicado','history']]);
  const archived=ok(await send(athlete,'get',path)).plan;
  assert.equal(archived.document.name,'Plano publicado');
  assert.equal(archived.canEdit,false);
  assert.equal((await send(athlete,'get','/api/plans/'+unpublished.id)).status,404);
  const history=ok(await send(athlete,'get',path+'/execution'));
  assert.equal(history.permissions.canRecord,false);
  assert.equal(history.sessions.find(session=>session.id===sessionId).execution.status,'completed');
  assert.equal((await send(athlete,'put',path+'/executions/'+sessionId,{...body,version:1})).status,403);
  assert.equal((await pool.query('SELECT coach_id FROM athlete_readiness_sharing WHERE athlete_id=$1',[athleteId])).rows[0].coach_id,null);
  assert.equal((await pool.query('SELECT share_with_coach FROM device_connections WHERE athlete_id=$1',[athleteId])).rows[0].share_with_coach,false);
  assert.equal((await pool.query('SELECT source_private FROM activities WHERE id=$1',[activityId])).rows[0].source_private,true);
  assert.equal((await send(athlete,'post','/api/plans',{athleteId,document:document('Plano independente')})).status,201);
});
