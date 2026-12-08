import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import {createMemoryPool} from './memory-database.mjs';
import {createApp} from '../server/app.mjs';
import {migrate} from '../server/database.mjs';
import {loadConfig} from '../server/config.mjs';
import {fitnessToday,shiftFitnessDay} from '../server/fitness-estimates.mjs';
const real=process.env.CADENCIA_TEST_POSTGRES==='1',ORIGIN='http://localhost:3000',PASSWORD='Test-fitness-workflow-unique!';
async function database(){
  if(!real){const pool=createMemoryPool();return{pool,close:()=>pool.end()};}
  const connectionString=process.env.TEST_DATABASE_URL;assert.ok(connectionString);assert.notEqual(connectionString,process.env.DATABASE_URL);
  const schema=`fitness_${randomUUID().replaceAll('-','')}`,control=new pg.Pool({connectionString,max:1});await control.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString,max:6,options:`-c search_path=${schema}`});return{pool,close:async()=>{await pool.end();try{await control.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await control.end();}}};
}
function send(actor,method,path,body={},token=actor.csrf){let call=actor.client[method](path).set('Origin',ORIGIN);if(token)call=call.set('X-CSRF-Token',token);return call.send(body);}
function ok(response,status=200){assert.equal(response.status,status,JSON.stringify(response.body));return response.body;}
test(`fitness workflow permissions, provenance and calendar lifecycle (${real?'PostgreSQL':'pg-mem'})`,async t=>{
  const db=await database();t.after(db.close);await migrate(db.pool);if(real)await migrate(db.pool);
  const config=loadConfig({NODE_ENV:'test',APP_ORIGIN:ORIGIN}),app=await createApp({pool:db.pool,config}),today=fitnessToday();
  async function register(name,role='athlete'){
    const actor={client:request.agent(app)};const body=ok(await send(actor,'post','/api/auth/register',{name,email:`${name}@example.test`,password:PASSWORD,role}),201);if(role==='coach')await db.pool.query('UPDATE users SET professional_required=FALSE WHERE id=$1',[body.user.id]);
    actor.user=body.user;actor.csrf=body.csrfToken;return actor;
  }
  const coach=await register('fitness-coach','coach'),athlete=await register('fitness-athlete'),stranger=await register('fitness-stranger'),solo=await register('fitness-solo');
  await db.pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[athlete.user.id]);
  const code=ok(await send(coach,'post','/api/connections/codes',{name:athlete.user.name,email:athlete.user.email}),201);
  ok(await send(athlete,'post','/api/connections/redeem',{code:code.code}));
  const base=id=>`/api/athletes/${id}`;
  async function activity(actor,target,days,input={}){return ok(await send(actor,'post',`${base(target.user.id)}/activities`,{name:`Corrida ${days}`,performedOn:shiftFitnessDay(today,days),input:{sport:'run',durationSeconds:1500,distanceMeters:5000,...input}}),201).activity;}
  async function assess(actor,target,metric='VDOT',assessedAt=today){return ok(await send(actor,'post',`${base(target.user.id)}/assessments`,{metric,method:'manual',value:metric==='VDOT'?50:250,assessedAt,notes:'Resultado do teste conferido pelo treinador.'}),201).assessment;}
  let candidate,scheduled;
  await t.test('catalog is authenticated and restrictions remain explicit',async()=>{
    assert.equal((await request(app).get('/api/fitness-protocols')).status,401);
    const body=ok(await coach.client.get('/api/fitness-protocols'));assert.equal(body.protocols.length,6);assert.ok(body.limitations[0].includes('Natação'));
  });
  await t.test('three local sessions offer a reviewable candidate; other athletes cannot read it',async()=>{
    await activity(athlete,athlete,-3);await activity(athlete,athlete,-2);await activity(athlete,athlete,-1,{durationSeconds:1200});
    const response=ok(await coach.client.get(`${base(athlete.user.id)}/fitness-estimates`));candidate=response.candidates[0];assert.equal(candidate.metric,'VDOT');assert.equal(candidate.assessedAt,shiftFitnessDay(today,-1));
    assert.equal((await stranger.client.get(`${base(athlete.user.id)}/fitness-estimates`)).status,404);
    assert.equal((await coach.client.get(`${base(athlete.user.id)}/fitness-estimates?metric=bad`)).status,422);
    assert.equal((await db.pool.query('SELECT id FROM assessments WHERE athlete_id=$1',[athlete.user.id])).rowCount,0);
  });
  await t.test('acceptance enforces ownership, CSRF, explicit judgment and server recomputation',async()=>{
    const path=`${base(athlete.user.id)}/fitness-estimates/accept`,body={candidateId:candidate.id,confirmEstimate:true,confirmMaximalEffort:true,notes:'Contrarrelógio contínuo em percurso aferido; esforço máximo confirmado.'};
    assert.equal((await send(athlete,'post',path,body)).status,403);
    assert.equal((await send(coach,'post',path,body,'invalid')).status,403);
    assert.equal((await send(coach,'post',path,{...body,confirmMaximalEffort:false})).status,422);
    assert.equal((await send(coach,'post',path,{...body,confirmEstimate:false})).status,422);
    assert.equal((await send(coach,'post',path,{...body,notes:''})).status,422);
    assert.equal((await send(coach,'post',path,{...body,candidateId:'0'.repeat(64)})).status,409);
    const saved=ok(await send(coach,'post',path,{...body,value:150,assessedAt:today}),201).assessment;
    assert.equal(saved.value,candidate.value);assert.equal(saved.assessedAt,candidate.assessedAt);assert.equal(saved.method,'training-estimate');assert.equal(saved.details.provenance,'local-training-observation');
    assert.equal((await send(coach,'post',path,body)).status,409);
    const profile=ok(await coach.client.get(`${base(athlete.user.id)}/profile`));assert.equal(profile.metrics.VDOT.id,saved.id);assert.equal(profile.metrics.VDOT.method,'training-estimate');
  });
  await t.test('changed evidence and a newer assessment cannot be overwritten by an old candidate',async()=>{
    await activity(solo,solo,-4);await activity(solo,solo,-3);const newest=await activity(solo,solo,-2);
    const before=ok(await solo.client.get(`${base(solo.user.id)}/fitness-estimates`)).candidates[0];
    await db.pool.query('UPDATE activities SET version=version+1 WHERE id=$1',[newest.id]);
    const body={candidateId:before.id,confirmEstimate:true,confirmMaximalEffort:true,notes:'Condições revistas.'};
    assert.equal((await send(solo,'post',`${base(solo.user.id)}/fitness-estimates/accept`,body)).status,409);
    const fresh=ok(await solo.client.get(`${base(solo.user.id)}/fitness-estimates`)).candidates[0];await assess(solo,solo);
    assert.equal((await send(solo,'post',`${base(solo.user.id)}/fitness-estimates/accept`,{...body,candidateId:fresh.id})).status,409);
  });
  await t.test('provider-owned measurements cannot leak into permanent assessments, even to the owner',async()=>{
    const privateAthlete=await register('fitness-private');
    for(const [offset,provider] of [[-3,'strava'],[-2,'polar'],[-1,'garmin']]){const item=await activity(privateAthlete,privateAthlete,offset);await db.pool.query('UPDATE activities SET source_provider=$1,source_private=TRUE WHERE id=$2',[provider,item.id]);}
    const body=ok(await privateAthlete.client.get(`${base(privateAthlete.user.id)}/fitness-estimates`));assert.equal(body.candidates.length,0);assert.ok(body.notice.includes('integrações externas'));
  });
  await t.test('coach schedules independent appointment visible to athlete; invalid/duplicate dates are rejected',async()=>{
    const path=`${base(athlete.user.id)}/fitness-tests`,body={protocolId:'run-vdot-5k',scheduledOn:today,notes:'Pista aferida.'};
    assert.equal((await send(athlete,'post',path,body)).status,403);
    assert.equal((await send(stranger,'post',path,body)).status,404);
    assert.equal((await send(coach,'post',path,{...body,protocolId:'swim-css'})).status,422);
    assert.equal((await send(coach,'post',path,{...body,scheduledOn:shiftFitnessDay(today,-1)})).status,422);
    assert.equal((await send(coach,'post',path,{...body,scheduledOn:'2026-02-30'})).status,422);
    scheduled=ok(await send(coach,'post',path,body),201).test;assert.equal(scheduled.status,'scheduled');assert.equal(scheduled.protocol.metric,'VDOT');
    assert.equal((await send(coach,'post',path,body)).status,409);
    const visible=ok(await athlete.client.get(path));assert.equal(visible.tests[0].id,scheduled.id);
    assert.equal((await stranger.client.get(path)).status,404);
    assert.equal(ok(await athlete.client.get(`${path}?from=${shiftFitnessDay(today,1)}`)).tests.length,0);
  });
  await t.test('test completion requires matching actual assessment and optimistic version',async()=>{
    const path=`${base(athlete.user.id)}/fitness-tests/${scheduled.id}`,body={version:1,status:'completed'};
    assert.equal((await send(coach,'patch',path,body)).status,422);
    const wrongMetric=await assess(coach,athlete,'FTP');assert.equal((await send(coach,'patch',path,{...body,assessmentId:wrongMetric.id})).status,422);
    const other=await assess(solo,solo);assert.equal((await send(coach,'patch',path,{...body,assessmentId:other.id})).status,422);
    const old=await assess(coach,athlete,'VDOT',shiftFitnessDay(today,-1));assert.equal((await send(coach,'patch',path,{...body,assessmentId:old.id})).status,422);
    const valid=await assess(coach,athlete);
    assert.equal((await send(coach,'patch',path,{...body,version:2,assessmentId:valid.id})).status,409);
    const completed=ok(await send(coach,'patch',path,{...body,assessmentId:valid.id})).test;assert.equal(completed.status,'completed');assert.equal(completed.assessmentId,valid.id);assert.equal(completed.version,2);
    assert.equal((await send(coach,'patch',path,{version:2,status:'cancelled'})).status,409);
  });
  await t.test('solo athlete can schedule and cancel while linked athlete cannot alter coach appointment',async()=>{
    const path=`${base(solo.user.id)}/fitness-tests`,body={protocolId:'bike-ftp-20',scheduledOn:shiftFitnessDay(today,7)};
    const item=ok(await send(solo,'post',path,body),201).test;
    const cancelled=ok(await send(solo,'patch',`${path}/${item.id}`,{version:1,status:'cancelled'})).test;assert.equal(cancelled.status,'cancelled');assert.equal(cancelled.assessmentId,null);
    const again=ok(await send(solo,'post',path,body),201).test;assert.notEqual(again.id,item.id);
    assert.equal((await send(athlete,'patch',`${base(athlete.user.id)}/fitness-tests/${scheduled.id}`,{version:scheduled.version,status:'cancelled'})).status,403);
  });
});
