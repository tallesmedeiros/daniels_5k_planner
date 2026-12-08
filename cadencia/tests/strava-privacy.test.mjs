import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import {createMemoryPool} from './memory-database.mjs';
import {createApp} from '../server/app.mjs';
import {migrate,bootstrapAdmin} from '../server/database.mjs';
import {loadConfig} from '../server/config.mjs';
import {purgePrivateActivity} from '../server/activity-access.mjs';

const ORIGIN='http://localhost:3000',PASSWORD='Senha-privacidade-exclusiva!',real=process.env.CADENCIA_TEST_POSTGRES==='1';
const TODAY=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const shift=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*86400000).toISOString().slice(0,10),start=shift(TODAY,-21);
async function database(){
  if(!real){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
  const connectionString=process.env.TEST_DATABASE_URL;assert.ok(connectionString);assert.notEqual(connectionString,process.env.DATABASE_URL);
  const schema='strava_privacy_'+randomUUID().replaceAll('-',''),ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
  const admin=new pg.Pool({connectionString,ssl,max:1});await admin.query('CREATE SCHEMA "'+schema+'"');
  const pool=new pg.Pool({connectionString,ssl,max:6,options:'-c search_path='+schema});
  return {pool,close:async()=>{await pool.end();try{await admin.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await admin.end();}}};
}
function send(actor,method,path,body={}){return actor.client[method](path).set('Origin',ORIGIN).set('X-CSRF-Token',actor.csrf||'').send(body);}
function ok(r){assert.ok([200,201,202].includes(r.status),JSON.stringify({status:r.status,body:r.body}));return r.body;}
function document(){
  const custom={name:'Treino compartilhado',sport:'run',classification:'E',notes:'',blocks:[{stage:'main',kind:'continuous',work:{value:60,unit:'min'},prescription:'pace',intensity:{paceFast:'5:00',paceSlow:'5:00'}}]};
  return {schema:1,name:'Plano privado e compartilhado',athlete:'Atleta',start,totalWeeks:2,frequency:3,mesocycles:[{id:randomUUID(),phase:'Base',weeks:2}],weekPhases:{},schedule:Object.fromEntries([1,2].map(w=>[w,[1,3,5].map(day=>({id:randomUUID(),day,sport:'run',classification:'E',custom:structuredClone(custom)}))])),completed:false};
}
const input={sport:'run',durationSeconds:3600,distanceMeters:12000,paceSecondsPerKm:300,averageHeartRate:173,blocks:[{kind:'work',durationSeconds:3600,distanceMeters:12000,paceSecondsPerKm:300,heartRate:173}]};

test('Strava provenance protects raw data, derived indicators and mutations ('+(real?'PostgreSQL':'pg-mem')+')',async t=>{
  const db=await database();t.after(db.close);const {pool}=db;await migrate(pool);
  const config=loadConfig({NODE_ENV:'test',APP_ORIGIN:ORIGIN,ADMIN_EMAIL:'privacy-coach@example.test',ADMIN_NAME:'Coach',ADMIN_PASSWORD:PASSWORD});await bootstrapAdmin(pool,config);
  const app=await createApp({pool,config}),coach={client:request.agent(app)},athlete={client:request.agent(app)};
  const login=ok(await send(coach,'post','/api/auth/login',{email:config.adminEmail,password:PASSWORD}));coach.user=login.user;coach.csrf=login.csrfToken;
  const signup=ok(await send(athlete,'post','/api/auth/register',{name:'Atleta privado',email:'privacy-athlete@example.test',password:PASSWORD,role:'athlete',coachingPreference:'solo'}));athlete.user=signup.user;athlete.csrf=signup.csrfToken;
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[athlete.user.id]);
  const code=ok(await send(coach,'post','/api/connections/codes',{name:athlete.user.name,email:athlete.user.email}));const linked=ok(await send(athlete,'post','/api/connections/redeem',{code:code.code}));athlete.user=linked.user;athlete.csrf=linked.csrfToken;
  let plan=ok(await send(coach,'post','/api/plans',{athleteId:athlete.user.id,document:document()})).plan;
  plan=ok(await send(coach,'post','/api/plans/'+plan.id+'/publish',{version:plan.version})).plan;
  const sessionId=plan.document.schedule[1][0].id,path='/api/athletes/'+athlete.user.id+'/activities',report='/api/plans/'+plan.id+'/execution';
  const manual=ok(await send(athlete,'post',path,{name:'Registro manual visível',performedOn:shift(start,1),input})).activity;
  await pool.query('UPDATE activities SET load=$1 WHERE id=$2',[JSON.stringify({available:true,points:25,method:'tss-pace-average'}),manual.id]);
  const baseline=ok(await coach.client.get('/api/athletes/'+athlete.user.id+'/training-load?from='+start+'&to='+TODAY));
  let secret=ok(await send(athlete,'post',path,{name:'SEGREDO_STRAVA_MEDIDO',performedOn:start,input})).activity;
  await pool.query('UPDATE activities SET source_provider=$1,external_id=$2,load=$3 WHERE id=$4',['strava','88888888888888888',JSON.stringify({available:true,points:987.6,method:'tss-pace-average'}),secret.id]);
  await pool.query('INSERT INTO strava_imports(athlete_id,strava_activity_id,activity_id) VALUES($1,$2,$3)',[athlete.user.id,'88888888888888888',secret.id]);
  const noSecret=body=>{const text=JSON.stringify(body);for(const value of ['SEGREDO_STRAVA_MEDIDO','88888888888888888',secret.id,'987.6'])assert.ok(!text.includes(value),'Private value leaked: '+value);};

  await t.test('athlete sees trusted provenance; coach lists and load series exclude it',async()=>{
    const own=ok(await athlete.client.get(path)).activities.find(a=>a.id===secret.id);assert.equal(own.sourceProvider,'strava');assert.equal(own.canEdit,false);assert.equal(own.externalUrl,'https://www.strava.com/activities/88888888888888888');
    const list=ok(await coach.client.get(path));assert.deepEqual(list.activities.map(a=>a.id),[manual.id]);noSecret(list);
    const load=ok(await coach.client.get('/api/athletes/'+athlete.user.id+'/training-load?from='+start+'&to='+TODAY));assert.deepEqual(load.days,baseline.days);noSecret(load);assert.ok(load.warnings.some(w=>w.includes('integrações privadas')));
    assert.ok(ok(await athlete.client.get('/api/athletes/'+athlete.user.id+'/training-load?from='+start+'&to='+TODAY)).days.some(d=>d.actualTss===987.6));
  });
  await t.test('coach cannot read derived analyses or reanalyze and mutate private activity',async()=>{
    const own=ok(await athlete.client.get(report)).sessions.find(s=>s.id===sessionId);assert.equal(own.analysis.score,100);assert.ok(own.automaticActivityIds.includes(secret.id));
    const shared=ok(await coach.client.get(report));noSecret(shared);const item=shared.sessions.find(s=>s.id===sessionId);assert.equal(item.analysis.score,null);assert.equal(item.comparison.actual.durationSeconds,null);assert.equal(item.canRecord,false);assert.deepEqual(item.automaticActivityIds,[]);
    const summary=ok(await coach.client.get('/api/adherence/summary?period=month&date='+start));noSecret(summary);assert.equal(summary.summary.assessed,0);assert.equal(summary.summary.score,null);
    assert.equal((await send(coach,'post',path+'/'+secret.id+'/analyze',{version:secret.version})).status,404);
    assert.equal((await send(coach,'put',path+'/'+secret.id,{})).status,404);
    assert.equal((await send(coach,'delete',path+'/'+secret.id,{version:secret.version})).status,404);
    assert.equal((await send(athlete,'put',path+'/'+secret.id,{version:secret.version,name:'Changed',performedOn:start,input})).status,403);
  });
  await t.test('private historical evidence does not select an earlier publication in coach summaries',async()=>{
    const originalVersion=plan.publishedVersion,document=structuredClone(plan.document);
    document.schedule[1][0].custom.name='Prescrição atual compartilhada';
    plan=ok(await send(coach,'put','/api/plans/'+plan.id,{version:plan.version,document})).plan;
    plan=ok(await send(coach,'post','/api/plans/'+plan.id+'/publish',{version:plan.version})).plan;
    const own=ok(await athlete.client.get('/api/adherence/summary?period=month&date='+start)).athletes[0].sessions.find(s=>s.sessionId===sessionId);
    assert.equal(own.publicationVersion,originalVersion);assert.equal(own.historicalEvidence,true);assert.equal(own.score,100);
    const shared=ok(await coach.client.get('/api/adherence/summary?period=month&date='+start));noSecret(shared);
    const item=shared.athletes[0].sessions.find(s=>s.sessionId===sessionId);assert.equal(item.publicationVersion,plan.publishedVersion);assert.equal(item.historicalEvidence,false);assert.equal(item.name,'Prescrição atual compartilhada');assert.equal(item.score,null);
  });
  await t.test('manual feedback remains visible while mixed activity totals and links remain private',async()=>{
    const result=ok(await send(athlete,'put','/api/plans/'+plan.id+'/executions/'+sessionId,{publicationVersion:plan.publishedVersion,version:0,status:'completed',reason:'Registro do atleta',activityIds:[manual.id,secret.id],feedback:{rpe:4,discomfort:0,note:'Retorno manual compartilhável'}}));
    const shared=ok(await coach.client.get(report));noSecret(shared);const item=shared.sessions.find(s=>s.id===sessionId);assert.deepEqual(item.execution.activityIds,[manual.id]);assert.equal(item.execution.feedback.note,'Retorno manual compartilhável');assert.equal(item.analysis.score,null);assert.equal(item.comparison.actual.durationSeconds,null);
    assert.equal((await send(coach,'put','/api/plans/'+plan.id+'/executions/'+sessionId,{publicationVersion:plan.publishedVersion,version:result.execution.version,status:'completed',reason:'Não pode apagar vínculo oculto',activityIds:[manual.id]})).status,403);
    assert.equal((await send(coach,'put','/api/plans/'+plan.id+'/executions/'+plan.document.schedule[1][1].id,{publicationVersion:plan.publishedVersion,version:0,status:'completed',activityIds:[secret.id]})).status,422);
    const updated=ok(await send(coach,'put',path+'/'+manual.id,{version:manual.version,name:'Manual atualizado',performedOn:manual.performedOn,input}));noSecret(updated);assert.equal(updated.analysis.sessions[0].analysis.score,null);
  });
  await t.test('client supplied provenance cannot promote manual files to trusted Strava records',async()=>{
    const saved=ok(await send(athlete,'post',path,{name:'Arquivo próprio',performedOn:shift(start,-1),source_provider:'strava',sourceProvider:'strava',external_id:'88888888888888888',input:{...input,source:{format:'json',fileName:'arquivo.json'}}}));
    assert.equal(saved.activity.sourceProvider,null);assert.equal(saved.activity.externalId,null);assert.equal(saved.activity.canEdit,true);
    assert.ok(ok(await coach.client.get(path)).activities.some(a=>a.id===saved.activity.id));
  });
  await t.test('purge discovers a manual link committed just before its activity lock',async()=>{
    const lateSession=plan.document.schedule[2][0].id;
    const late=ok(await send(athlete,'post',path,{name:'Importação com vínculo concorrente',performedOn:shift(start,7),input})).activity;
    await pool.query('UPDATE activities SET source_provider=$1,external_id=$2 WHERE id=$3',['strava','77777777777777777',late.id]);
    await pool.query('INSERT INTO strava_imports(athlete_id,strava_activity_id,activity_id) VALUES($1,$2,$3)',[athlete.user.id,'77777777777777777',late.id]);
    const client=await pool.connect();let interleaved=false;
    try{
      await client.query('BEGIN');
      const controlled={query:async(sql,values)=>{
        if(!interleaved&&sql==='SELECT * FROM activities WHERE id=$1 FOR UPDATE'){
          interleaved=true;
          ok(await send(athlete,'put','/api/plans/'+plan.id+'/executions/'+lateSession,{publicationVersion:plan.publishedVersion,version:0,status:'completed',activityIds:[late.id],feedback:{note:'Feedback preservado após exclusão concorrente'}}));
          assert.equal((await pool.query('SELECT * FROM session_analyses WHERE plan_id=$1 AND session_id=$2',[plan.id,lateSession])).rows.length,1);
        }
        return client.query(sql,values);
      }};
      await purgePrivateActivity(controlled,late.id);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    assert.equal(interleaved,true);
    assert.equal((await pool.query('SELECT * FROM session_analyses WHERE plan_id=$1 AND session_id=$2',[plan.id,lateSession])).rows.length,0);
    assert.equal((await pool.query('SELECT * FROM execution_activities WHERE activity_id=$1',[late.id])).rows.length,0);
    const execution=(await pool.query('SELECT * FROM session_executions WHERE plan_id=$1 AND session_id=$2',[plan.id,lateSession])).rows[0];assert.equal(execution.feedback.note,'Feedback preservado após exclusão concorrente');assert.equal(execution.version,2);
  });
  await t.test('athlete local deletion purges measurements and analyses while retaining feedback and tombstone',async()=>{
    ok(await send(athlete,'delete',path+'/'+secret.id,{version:secret.version}));
    assert.equal((await pool.query('SELECT id FROM activities WHERE id=$1',[secret.id])).rows.length,0);
    assert.equal((await pool.query('SELECT activity_id FROM execution_activities WHERE activity_id=$1',[secret.id])).rows.length,0);
    assert.equal((await pool.query('SELECT activity_id FROM activity_assignments WHERE activity_id=$1',[secret.id])).rows.length,0);
    const mapping=(await pool.query('SELECT * FROM strava_imports WHERE strava_activity_id=$1',['88888888888888888'])).rows[0];assert.equal(mapping.activity_id,null);assert.equal(mapping.deleted,true);
    assert.equal((await pool.query('SELECT * FROM session_analyses WHERE plan_id=$1 AND session_id=$2',[plan.id,sessionId])).rows.length,0);
    const shared=ok(await coach.client.get(report)).sessions.find(s=>s.id===sessionId);assert.equal(shared.execution.feedback.note,'Retorno manual compartilhável');assert.equal(shared.analysis.score,100);
  });
});
