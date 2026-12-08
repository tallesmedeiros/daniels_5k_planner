import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { createMemoryPool } from './memory-database.mjs';
import { createApp } from '../server/app.mjs';
import { migrate } from '../server/database.mjs';
import { loadConfig } from '../server/config.mjs';
import { fitnessToday, shiftFitnessDay } from '../server/fitness-estimates.mjs';

const real = process.env.CADENCIA_TEST_POSTGRES === '1';
const origin = 'http://localhost:3000';
const password = 'Readiness-tests-only-041!';

async function database() {
  if (!real) {
    const pool = createMemoryPool();
    return { pool, close: () => pool.end() };
  }
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString);
  assert.notEqual(connectionString, process.env.DATABASE_URL);
  const schema = `readiness_${randomUUID().replaceAll('-','')}`;
  const control = new pg.Pool({ connectionString, max: 1 });
  await control.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString, max: 6, options: `-c search_path=${schema}` });
  return { pool, close: async () => {
    await pool.end();
    try { await control.query(`DROP SCHEMA "${schema}" CASCADE`); }
    finally { await control.end(); }
  } };
}

const send = (actor, method, path, body, token=actor.csrf) => {
  const message = actor.client[method](path).set('Origin',origin);
  if (token) message.set('X-CSRF-Token',token);
  return message.send(body);
};
const ok = (response, status=200) => {
  assert.equal(response.status,status,JSON.stringify(response.body));
  return response.body;
};

test(`readiness self-report, current relationship and independent consent (${real?'PostgreSQL':'pg-mem'})`, async t => {
  const db = await database();
  t.after(db.close);
  await migrate(db.pool);
  const app = await createApp({ pool: db.pool, config: loadConfig({ NODE_ENV:'test', APP_ORIGIN:origin }) });
  async function register(name,role) {
    const actor = { client:request.agent(app) };
    const body = ok(await send(actor,'post','/api/auth/register',{ name, role, email:`${name}@example.test`, password }),201);
    if(role==='coach')await db.pool.query('UPDATE users SET professional_required=FALSE WHERE id=$1',[body.user.id]);
    actor.user = body.user;
    actor.csrf = body.csrfToken;
    return actor;
  }
  const athlete = await register('readiness-athlete','athlete');
  const coach = await register('readiness-coach','coach');
  const otherCoach = await register('readiness-next-coach','coach');
  await db.pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[athlete.user.id]);
  const { code } = ok(await send(coach,'post','/api/connections/codes',{name:athlete.user.name,email:athlete.user.email}),201);
  ok(await send(athlete,'post','/api/connections/redeem',{code}));
  const base = `/api/athletes/${athlete.user.id}/readiness`;
  const today = fitnessToday();
  const values = { date:today, sleepQuality:2, fatigue:4, discomfort:0, version:0 };
  let saved;

  await t.test('it is empty for the athlete and private by default for the linked coach', async () => {
    const own = ok(await athlete.client.get(base));
    assert.equal(own.status,'missing');
    assert.equal(own.canEdit,true);
    assert.equal(own.sharing.enabled,false);
    assert.equal(own.sharing.coachId,coach.user.id);
    assert.equal(own.sharing.version,0);
    const privateView = ok(await coach.client.get(base));
    assert.equal(privateView.status,'private');
    assert.equal(privateView.canEdit,false);
    assert.deepEqual(privateView.entries,[]);
    assert.equal(privateView.lastSessionRpe,null);
    assert.equal(Object.hasOwn(privateView,'sharing'),false);
    assert.equal((await otherCoach.client.get(base)).status,404);
    assert.equal((await request(app).get(base)).status,401);
  });

  await t.test('today accepts valid athlete values with zero discomfort and rejects unauthorized, invalid or stale writes', async () => {
    assert.equal((await send(coach,'put',`${base}/today`,values)).status,403);
    assert.equal((await send(athlete,'put',`${base}/today`,values,'invalid')).status,403);
    assert.equal((await send(athlete,'put',`${base}/today`,{...values,date:shiftFitnessDay(today,-1)})).status,409);
    assert.equal((await send(athlete,'put',`${base}/today`,{...values,sleepQuality:0})).status,422);
    saved = ok(await send(athlete,'put',`${base}/today`,values));
    assert.deepEqual(saved.latest,{ date:today, sleepQuality:2, fatigue:4, discomfort:0, version:1 });
    assert.equal(saved.status,'reported');
    assert.equal((await send(athlete,'put',`${base}/today`,values)).status,409);
    saved = ok(await send(athlete,'put',`${base}/today`,{...values,fatigue:3,version:1}));
    assert.equal(saved.latest.version,2);
    assert.equal(ok(await coach.client.get(base)).latest,null);
  });

  await t.test('only the athlete can share, and revocation immediately hides records and counts', async () => {
    const sharing = { enabled:true, coachId:coach.user.id, version:0 };
    assert.equal((await send(coach,'put',`${base}/sharing`,sharing)).status,403);
    assert.equal((await send(athlete,'put',`${base}/sharing`,{...sharing,coachId:otherCoach.user.id})).status,409);
    assert.equal(ok(await send(athlete,'put',`${base}/sharing`,sharing)).sharing.enabled,true);
    const response = await coach.client.get(base);
    assert.equal(response.headers['cache-control'],'no-store');
    const shared = ok(response);
    assert.deepEqual(shared.latest,{ date:today, sleepQuality:2, fatigue:3, discomfort:0 });
    assert.equal(shared.status,'reported');
    assert.equal(Object.hasOwn(shared,'sharing'),false);
    assert.equal((await send(athlete,'put',`${base}/sharing`,sharing)).status,409);
    assert.equal(ok(await send(athlete,'put',`${base}/sharing`,{enabled:false,version:1})).sharing.enabled,false);
    assert.deepEqual(ok(await coach.client.get(base)).entries,[]);
    assert.equal(ok(await athlete.client.get(base)).latest.version,2);
  });

  await t.test('today considers a published quality session within two days without opening its plan', async () => {
    const planId = randomUUID();
    const document = JSON.stringify({start:today,schedule:{1:[{id:'quality',day:3,classification:'Q1'}]}});
    await db.pool.query('INSERT INTO plans(id,coach_id,athlete_id,document) VALUES($1,$2,$3,$4)', [planId,coach.user.id,athlete.user.id,document]);
    assert.equal(ok(await athlete.client.get(base)).upcomingQuality,false);
    await db.pool.query("UPDATE plans SET published_document=document,published_version=version,status='published' WHERE id=$1",[planId]);
    assert.equal(ok(await athlete.client.get(base)).upcomingQuality,true);
    assert.equal(ok(await coach.client.get(base)).upcomingQuality,false);
    await db.pool.query('DELETE FROM plans WHERE id=$1',[planId]);
  });

  await t.test('stale history is dated and limited, and changing coaches does not transfer consent', async () => {
    await db.pool.query('DELETE FROM athlete_readiness WHERE athlete_id=$1',[athlete.user.id]);
    for (const offset of [-2,-30]) {
      await db.pool.query('INSERT INTO athlete_readiness(athlete_id,checked_on,sleep_quality,fatigue,discomfort) VALUES($1,$2,4,2,1)', [athlete.user.id,shiftFitnessDay(today,offset)]);
    }
    ok(await send(athlete,'put',`${base}/sharing`,{enabled:true,coachId:coach.user.id,version:2}));
    assert.equal(ok(await coach.client.get(base)).status,'stale');
    assert.deepEqual(ok(await coach.client.get(base)).entries.map(row=>row.date),[shiftFitnessDay(today,-2)]);
    await db.pool.query('UPDATE users SET coach_id=$1 WHERE id=$2',[otherCoach.user.id,athlete.user.id]);
    assert.equal((await coach.client.get(base)).status,404);
    assert.equal(ok(await otherCoach.client.get(base)).status,'private');
    const own = ok(await athlete.client.get(base));
    assert.equal(own.sharing.enabled,false);
    assert.equal(own.sharing.coachId,otherCoach.user.id);
  });

  await t.test('shared PSE uses athlete-authored dated feedback without private-source-linked executions', async () => {
    const athleteId = athlete.user.id, coachId = otherCoach.user.id;
    const planId = randomUUID();
    const document = JSON.stringify({ start:shiftFitnessDay(today,-4), schedule:{1:[{id:'native',day:1},{id:'linked-strava',day:2},{id:'auto-strava',day:3},{id:'coach-fabricated',day:4}]} });
    await db.pool.query('INSERT INTO plans(id,coach_id,athlete_id,document) VALUES($1,$2,$3,$4)',[planId,coachId,athleteId,document]);
    await db.pool.query('INSERT INTO plan_publications(plan_id,version,document) VALUES($1,1,$2)',[planId,document]);
    for (const [key,value] of [['native',5.5],['linked-strava',8],['auto-strava',9],['coach-fabricated',10]]) {
      await db.pool.query(`INSERT INTO session_executions(id,plan_id,publication_version,session_id,status,feedback,feedback_by,feedback_at,recorded_by,updated_by)
        VALUES($1,$2,1,$1,'completed',$3,$4,CURRENT_TIMESTAMP,$4,$4)`,[key,planId,JSON.stringify({rpe:value}),key==='coach-fabricated'?coachId:athleteId]);
    }
    const stravaId = randomUUID();
    await db.pool.query(`INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds,source_provider,external_id)
      VALUES($1,$2,$2,$2,'Treino',$3,'run','{}','{}','{}','strava','123456')`,[stravaId,athleteId,today]);
    await db.pool.query("INSERT INTO execution_activities(execution_id,activity_id) VALUES('linked-strava',$1)",[stravaId]);
    await db.pool.query("INSERT INTO automatic_activity_matches(activity_id,plan_id,publication_version,session_id) VALUES($1,$2,1,'auto-strava')",[stravaId,planId]);
    assert.equal(ok(await otherCoach.client.get(base)).lastSessionRpe,null);
    const own = ok(await athlete.client.get(base));
    assert.deepEqual(own.lastSessionRpe,{date:shiftFitnessDay(today,-4),value:5.5});
    ok(await send(athlete,'put',`${base}/sharing`,{enabled:true,coachId,version:own.sharing.version}));
    assert.deepEqual(ok(await otherCoach.client.get(base)).lastSessionRpe,{date:shiftFitnessDay(today,-4),value:5.5});
  });

  await t.test('a renewed trainer connection needs an independent new opt-in', async () => {
    await db.pool.query('UPDATE users SET coach_id=NULL WHERE id=$1',[athlete.user.id]);
    const { code:nextCode } = ok(await send(otherCoach,'post','/api/connections/codes',{name:athlete.user.name,email:athlete.user.email}),201);
    ok(await send(athlete,'post','/api/connections/redeem',{code:nextCode}));
    assert.equal(ok(await otherCoach.client.get(base)).status,'private');
    const own = ok(await athlete.client.get(base));
    assert.equal(own.sharing.coachId,otherCoach.user.id);
    assert.equal(own.sharing.enabled,false);
    assert.ok(own.entries.length);
  });

  await t.test('concurrent saves for one day cannot both win', { skip:!real }, async () => {
    const responses = await Promise.all([
      send(athlete,'put',`${base}/today`,values),
      send(athlete,'put',`${base}/today`,{...values,fatigue:5}),
    ]);
    assert.deepEqual(responses.map(response=>response.status).sort((a,b)=>a-b),[200,409]);
  });
});
