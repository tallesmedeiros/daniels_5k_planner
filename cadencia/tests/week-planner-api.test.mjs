import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import {createMemoryPool} from './memory-database.mjs';
import {migrate} from '../server/database.mjs';
import {createApp} from '../server/app.mjs';
import {loadConfig} from '../server/config.mjs';
import {hashPassword} from '../server/security.mjs';
import {calculateActivityTss} from '../public/training-load.mjs';
import {proposalTarget} from '../server/week-planner.mjs';

const real=process.env.CADENCIA_TEST_POSTGRES==='1';
const ORIGIN='http://localhost:3000',PASSWORD='Assisted-week-tests-only!';
const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const shift=(date,days)=>new Date(Date.parse(`${date}T12:00:00Z`)+days*86400000).toISOString().slice(0,10);
async function database(){
  if(!real){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
  const connectionString=process.env.TEST_DATABASE_URL;assert.ok(connectionString);assert.notEqual(connectionString,process.env.DATABASE_URL);
  const schema='cadencia_week_'+randomUUID().replaceAll('-',''),control=new pg.Pool({connectionString,max:1});
  await control.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString,max:8,options:`-c search_path=${schema}`});
  return {pool,close:async()=>{await pool.end();try{await control.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await control.end();}}};
}
const send=(actor,method,path,body={},token=actor.csrf)=>{let req=actor.client[method](path).set('Origin',ORIGIN);if(token)req=req.set('X-CSRF-Token',token);return req.send(body);};
const ok=(response,status=200)=>{assert.equal(response.status,status,JSON.stringify(response.body));return response.body;};
function slot(day=1){const id=randomUUID();return {id,day,sport:'run',classification:'E',custom:{name:'Corrida habitual',sport:'run',classification:'E',notes:'Sessão registrada pelo treinador.',blocks:[{stage:'main',kind:'continuous',work:{value:30,unit:'min'},prescription:'rpe',intensity:{rpe:3}}]}};}
function document(day,{filled=false}={}){return {schema:1,name:'Planejamento assistido',athlete:'Atleta',start:shift(day,-28),totalWeeks:8,frequency:3,mesocycles:[{id:randomUUID(),phase:'Base',weeks:4},{id:randomUUID(),phase:'Threshold',weeks:4}],weekPhases:{},schedule:Object.fromEntries(Array.from({length:8},(_,i)=>[i+1,filled?[slot(1),slot(3),slot(5)]:[]])),completed:false};}

test('target selection uses plan weeks and requires a future fortnight',()=>{
  const doc=document('2026-12-04');
  assert.deepEqual(proposalTarget(doc,undefined,'2026-12-04'),{week:6,start:'2026-12-11',end:'2026-12-17'});
  assert.equal(proposalTarget({...doc,start:'2026-12-08'},undefined,'2026-12-04').week,1);
  assert.throws(()=>proposalTarget(doc,5,'2026-12-04'),/ainda não começou/);
  assert.throws(()=>proposalTarget(doc,8,'2026-12-04'),/14 dias/);
  assert.throws(()=>proposalTarget(doc,9,'2026-12-04'),/fora do planejamento/);
});

test('draft target selects the first empty eligible week without a two-week horizon',()=>{
  const day='2026-12-04',doc={...document(day,{filled:true}),start:day};
  const draft={draft:true};
  assert.equal(proposalTarget(doc,undefined,day,draft).week,1);
  doc.schedule[4]=[];
  doc.schedule[5]=[];
  assert.deepEqual(proposalTarget(doc,undefined,day,draft),{week:4,start:'2026-12-25',end:'2026-12-31'});
  assert.equal(proposalTarget(doc,8,day,draft).week,8);
  assert.throws(()=>proposalTarget(doc,1,shift(day,1),draft),/ainda não começou/);
});

test('assisted week API enforces privacy, review and draft isolation ('+(real?'PostgreSQL':'pg-mem')+')',async t=>{
  const db=await database();t.after(db.close);const pool=db.pool;await migrate(pool);
  const app=await createApp({pool,config:loadConfig({NODE_ENV:'test',APP_ORIGIN:ORIGIN})}),day=today(),encoded=await hashPassword(PASSWORD);
  async function actor(name,role,coachId=null){
    const id=randomUUID(),email=`${name}@example.test`;
    await pool.query('INSERT INTO users(id,name,email,password_hash,role,coach_id) VALUES($1,$2,$3,$4,$5,$6)',[id,name,email,encoded,role,coachId]);
    const result={id,client:request.agent(app)};result.csrf=ok(await send(result,'post','/api/auth/login',{email,password:PASSWORD})).csrfToken;return result;
  }
  const coach=await actor('week-coach','coach'),other=await actor('week-other-coach','coach'),athlete=await actor('week-athlete','athlete',coach.id),solo=await actor('week-solo','athlete'),anonymous={client:request.agent(app)};
  const athletePath=`/api/athletes/${athlete.id}`;
  await pool.query('UPDATE users SET profile=$1 WHERE id=$2',[JSON.stringify({availability:{run:[1,2,3,4,5,6,7],bike:[],strength:[],swim:[]},level:'intermediate'}),athlete.id]);
  const threshold=ok(await send(coach,'post',athletePath+'/assessments',{metric:'LTP',method:'manual',value:240,assessedAt:shift(day,-60),notes:'Teste recente'}),201).assessment;
  async function makePlan(filled=false){return ok(await send(coach,'post','/api/plans',{athleteId:athlete.id,document:document(day,{filled})}),201).plan;}
  let plan=await makePlan();
  const endpoint=()=>`/api/plans/${plan.id}/week-proposal`;
  const preview=async()=>ok(await send(coach,'post',endpoint(),{version:plan.version,week:6})).proposal;
  const apply=(proposal,extras={})=>send(coach,'post',endpoint()+'/apply',{version:plan.version,week:6,proposalId:proposal.proposalId,confirmReviewed:true,...extras});
  async function activity(offset,{provider=null,privateSource=false,duration=1800,started=false}={}){
    const id=randomUUID(),performedOn=shift(day,offset),input={sport:'run',durationSeconds:duration,distanceMeters:duration/300*1000,paceSecondsPerKm:300};
    if(started)input.startedAt=`${performedOn}T12:00:00Z`;
    const load=calculateActivityTss(input,{LTP:{...threshold,reviewDays:84}},{asOf:performedOn});
    await pool.query('INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds,source_provider,source_private) VALUES($1,$2,$2,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[id,athlete.id,'Atividade '+id,performedOn,'run',JSON.stringify(input),JSON.stringify(load),'{}',provider,privateSource]);
    return id;
  }
  await t.test('only current owning coach can generate; csrf/version/date are validated',async()=>{
    ok(await send(anonymous,'post',endpoint(),{version:1,week:6}),401);
    ok(await send(athlete,'post',endpoint(),{version:1,week:6}),403);
    ok(await send(solo,'post',endpoint(),{version:1,week:6}),403);
    ok(await send(other,'post',endpoint(),{version:1,week:6}),404);
    ok(await send(coach,'post',endpoint(),{version:1,week:6},'invalid'),403);
    ok(await send(coach,'post',endpoint(),{version:'1',week:6}),422);
    ok(await send(coach,'post',endpoint(),{version:2,week:6}),409);
    ok(await send(coach,'post',endpoint(),{version:1,week:5}),422);
    ok(await send(coach,'post',endpoint(),{version:1,week:8}),422);
    ok(await send(coach,'post','/api/plans/invalid/week-proposal',{version:1,week:6}),404);
  });
  await t.test('insufficient history is explained without creating a week or treating absence as zero',async()=>{
    const proposal=await preview();assert.equal(proposal.canApply,false);assert.deepEqual(proposal.sessions,[]);assert.ok(proposal.blockedReasons.length);
    ok(await apply(proposal),422);
    const row=(await pool.query('SELECT document,version FROM plans WHERE id=$1',[plan.id])).rows[0];assert.equal(row.version,1);assert.deepEqual(row.document.schedule[6],[]);
  });
  await t.test('a local extension can be reviewed and applied without saving or changing the publication',async()=>{
    const baseDocument={...document(day),start:shift(day,15),totalWeeks:2,
      mesocycles:[{id:randomUUID(),phase:'Base',weeks:2}],schedule:{1:[slot(1),slot(3),slot(5)],2:[slot(1),slot(3),slot(5)]}};
    const created=ok(await send(coach,'post','/api/plans',{athleteId:athlete.id,document:baseDocument}),201).plan;
    const path=`/api/plans/${created.id}`;
    const saved=ok(await send(coach,'post',path+'/publish',{version:created.version})).plan;
    const draft={...saved.document,name:'Planejamento ampliado',totalWeeks:3,
      mesocycles:[...saved.document.mesocycles,{id:randomUUID(),phase:'Threshold',weeks:1}],schedule:{...saved.document.schedule,3:[]}};
    const {proposal}=ok(await send(coach,'post',path+'/week-proposal',{version:saved.version,draft}));
    assert.equal(proposal.week,3);
    assert.equal(proposal.phase,'Threshold');
    assert.equal(proposal.canApply,true,JSON.stringify(proposal.blockedReasons));
    const running=proposal.analysis.sports.find(item=>item.sport==='run');
    assert.equal(running.referenceSource,'planned');
    assert.deepEqual(running.referenceWeeks,[1,2]);
    assert.ok(proposal.sessions.length);

    const body={version:saved.version,week:3,proposalId:proposal.proposalId,confirmReviewed:true,draft};
    ok(await send(coach,'post',path+'/week-proposal/apply',{...body,version:saved.version+1}),409);
    ok(await send(coach,'post',path+'/week-proposal/apply',{...body,draft:{...draft,weekPhases:{3:'Interval'}}}),409);
    ok(await send(other,'post',path+'/week-proposal/apply',body),404);
    const result=ok(await send(coach,'post',path+'/week-proposal/apply',body));
    assert.equal(result.appliedWeek,3);
    assert.equal(result.plan,undefined);
    assert.deepEqual(result.document,{...draft,completed:false,schedule:{...draft.schedule,3:proposal.sessions}});

    const unchanged=ok(await coach.client.get(path)).plan;
    assert.equal(unchanged.version,saved.version);
    assert.deepEqual(unchanged.document,saved.document);
    const persisted=ok(await send(coach,'put',path,{version:saved.version,document:result.document})).plan;
    assert.equal(persisted.version,saved.version+1);
    assert.deepEqual(persisted.document,result.document);
    const viewed=ok(await athlete.client.get(path)).plan;
    assert.deepEqual(viewed.document,saved.document);
  });
  await t.test('weekly evidence excludes unresolved visible duplicates; a private copy never changes the proposal',async()=>{
    const body={version:plan.version,week:5,draft:plan.document};
    const getProposal=async()=>ok(await send(coach,'post',endpoint(),body)).proposal;
    const applyDraft=proposal=>send(coach,'post',endpoint()+'/apply',{...body,proposalId:proposal.proposalId,confirmReviewed:true});
    const running=proposal=>proposal.analysis.sports.find(item=>item.sport==='run');
    const fixtureIds=[];
    const seed=async(offset,options)=>{const id=await activity(offset,options);fixtureIds.push(id);return id;};
    const copy=async offset=>{
      const date=shift(day,offset),result=ok(await send(coach,'post',athletePath+'/activities',{name:'Cópia do esforço',performedOn:date,input:{
        sport:'run',durationSeconds:1800,distanceMeters:6000,paceSecondsPerKm:300,startedAt:`${date}T12:00:00Z`,source:{format:'tcx',fileName:'treino.tcx'},
      }}),201);
      fixtureIds.push(result.activity.id);
      return result.activity;
    };
    const remove=activity=>send(coach,'delete',`${athletePath}/activities/${activity.id}`,{version:activity.version});
    try{
      await seed(-2,{started:true});await seed(-9,{started:true});
      const single=await getProposal();
      assert.equal(running(single).referenceSource,'starter');
      assert.equal(single.analysis.referenceWeekCount,0);
      const copies=[await copy(-2),await copy(-9)];
      const unresolved=await getProposal();
      assert.equal(running(unresolved).referenceSource,'starter');
      assert.equal(unresolved.analysis.referenceWeekCount,0);
      assert.equal(unresolved.analysis.load.recent7Minutes,0);
      assert.equal(unresolved.analysis.load.recent7Tss,null);
      assert.equal(unresolved.analysis.weeks.filter(week=>week.duplicateReviewCount===2).length,2);
      assert.ok(unresolved.warnings.some(message=>message.includes('possíveis duplicatas')));
      ok(await applyDraft(single),409);
      for(const activity of copies)ok(await remove(activity));
      assert.deepEqual(await getProposal(),single);
      ok(await applyDraft(unresolved),409);

      await seed(-3,{started:true});await seed(-10,{started:true});
      const observed=await getProposal();
      assert.equal(running(observed).referenceSource,'observed');
      assert.equal(observed.analysis.referenceWeekCount,2);
      assert.equal(observed.analysis.load.referenceWeeklyMinutes,60);
      assert.equal(observed.analysis.load.recent7Tss,64);
      assert.ok(Number.isFinite(observed.analysis.load.ctl));
      await seed(-2,{started:true,provider:'strava'});
      await seed(-9,{started:true,provider:'polar',privateSource:true});
      assert.deepEqual(await getProposal(),observed);

      const latestCopy=await copy(-2),affected=await getProposal();
      assert.equal(affected.analysis.referenceWeekCount,1);
      assert.equal(affected.analysis.load.recent7Minutes,30);
      assert.equal(affected.analysis.load.recent7Tss,null);
      assert.equal(affected.analysis.load.knownRecent7Tss,32);
      assert.equal(affected.analysis.load.ctl,null);
      assert.equal(running(affected).referenceSource,'starter');
      ok(await remove(latestCopy));
      assert.deepEqual(await getProposal(),observed);
      ok(await applyDraft(affected),409);
    }finally{
      for(const id of fixtureIds)await pool.query('DELETE FROM activities WHERE id=$1',[id]);
    }
  });
  const ids=[];for(const offset of [-21,-19,-17,-14,-12,-10,-7,-5,-3])ids.push(await activity(offset));
  await t.test('proposal is deterministic, quantified when available and detached from persistence',async()=>{
    const first=await preview(),second=await preview();assert.deepEqual(first,second);assert.equal(first.canApply,true,JSON.stringify(first.blockedReasons));
    assert.equal(first.phase,'Threshold');assert.equal(first.currentPhase,'Threshold');assert.ok(first.sessions.length);
    for(const detail of first.sessionDetails)assert.ok(first.sessions.some(session=>session.id===detail.sessionId),'detail id must follow remapped session id');
    assert.equal((await pool.query('SELECT version FROM plans WHERE id=$1',[plan.id])).rows[0].version,1);
    const omitted=ok(await send(coach,'post',endpoint(),{version:1})).proposal;assert.equal(omitted.week,6);
  });
  await t.test('private source activities and unprovenanced baseline never influence content or fingerprint',async()=>{
    const before=await preview();
    const privateIds=[await activity(-1,{provider:'strava',duration:14400}),await activity(-2,{provider:'polar',privateSource:true,duration:14400}),await activity(-4,{provider:'garmin',privateSource:true,duration:14400})];
    assert.deepEqual(await preview(),before);
    const profile=(await pool.query('SELECT profile FROM users WHERE id=$1',[athlete.id])).rows[0].profile;
    await pool.query('UPDATE users SET profile=$1 WHERE id=$2',[JSON.stringify({...profile,trainingBaseline:{date:shift(day,-10),ctl:450,atl:450},appearance:{kind:'avatar',avatar:'runner',color:'green'}}),athlete.id]);
    assert.deepEqual(await preview(),before);
    for(const id of privateIds)await pool.query('DELETE FROM activities WHERE id=$1',[id]);
    assert.deepEqual(await preview(),before);
  });
  await t.test('visible activity edits, additions and deletion invalidate an earlier review',async()=>{
    let proposal=await preview();await pool.query('UPDATE activities SET version=version+1 WHERE id=$1',[ids[0]]);ok(await apply(proposal),409);
    proposal=await preview();const id=await activity(-2);ok(await apply(proposal),409);
    proposal=await preview();await pool.query('DELETE FROM activities WHERE id=$1',[id]);ok(await apply(proposal),409);
    proposal=await preview();await pool.query("UPDATE activities SET source_provider='polar',source_private=FALSE WHERE id=$1",[ids[0]]);
    // A shared provider has the same authorized measurements; provenance alone is not a load change.
    assert.deepEqual(await preview(),proposal);
    await pool.query("UPDATE activities SET source_private=TRUE WHERE id=$1",[ids[0]]);ok(await apply(proposal),409);
    await pool.query('UPDATE activities SET source_provider=NULL,source_private=FALSE WHERE id=$1',[ids[0]]);
  });
  await t.test('new assessments, preferences and test appointments invalidate stale proposals',async()=>{
    let proposal=await preview();
    ok(await send(coach,'post',athletePath+'/assessments',{metric:'LTP',method:'manual',value:245,assessedAt:day,notes:'Reavaliação'}),201);ok(await apply(proposal),409);
    proposal=await preview();const profile=(await pool.query('SELECT profile FROM users WHERE id=$1',[athlete.id])).rows[0].profile;
    await pool.query('UPDATE users SET profile=$1 WHERE id=$2',[JSON.stringify({...profile,availability:{...profile.availability,run:[1,2,3,4,5,6]}}),athlete.id]);ok(await apply(proposal),409);
    proposal=await preview();const scheduled=ok(await send(coach,'post',athletePath+'/fitness-tests',{protocolId:'run-ltp-30',scheduledOn:shift(day,9),notes:'Teste de aptidão'}),201).test;ok(await apply(proposal),409);
    const withTest=await preview();assert.ok(withTest.analysis.reservedTestDates.includes(shift(day,9)));
    ok(await send(coach,'patch',athletePath+'/fitness-tests/'+scheduled.id,{version:1,status:'cancelled'}));
  });
  await t.test('authorization is rechecked when applying after athlete changes coach',async()=>{
    const proposal=await preview();await pool.query('UPDATE users SET coach_id=$1 WHERE id=$2',[other.id,athlete.id]);
    ok(await apply(proposal),404);ok(await send(other,'post',endpoint(),{version:1,week:6}),404);
    await pool.query('UPDATE users SET coach_id=$1 WHERE id=$2',[coach.id,athlete.id]);
  });
  await t.test('explicit review required and arbitrary supplied sessions cannot bypass generation',async()=>{
    const proposal=await preview();ok(await apply(proposal,{confirmReviewed:false}),422);ok(await apply(proposal,{confirmReviewed:'true'}),422);
    const result=ok(await apply(proposal,{sessions:[{id:'forged'}],document:{name:'forged'}}));
    assert.equal(result.appliedWeek,6);assert.equal(result.plan.status,'draft');assert.equal(result.plan.version,2);assert.equal(result.plan.document.completed,false);
    assert.deepEqual(result.plan.document.schedule[6],proposal.sessions);assert.equal(result.plan.hasPublished,false);
    ok(await apply(proposal),409);plan=result.plan;
  });
  await t.test('replacement needs separate confirmation and never changes published prescription or realized load',async()=>{
    plan=await makePlan(true);plan=ok(await send(coach,'post',`/api/plans/${plan.id}/publish`,{version:plan.version})).plan;
    const before=(await pool.query('SELECT * FROM plans WHERE id=$1',[plan.id])).rows[0],activityBefore=(await pool.query('SELECT id,input,load,version FROM activities WHERE athlete_id=$1 ORDER BY id',[athlete.id])).rows;
    const publicationsBefore=(await pool.query('SELECT * FROM plan_publications WHERE plan_id=$1 ORDER BY version',[plan.id])).rows;
    const proposal=await preview();assert.equal(proposal.existingSessions.length,3);assert.equal(proposal.canApply,true);
    ok(await apply(proposal),422);ok(await apply(proposal,{replaceExisting:'true'}),422);
    const result=ok(await apply(proposal,{replaceExisting:true}));assert.equal(result.plan.status,'changes');assert.equal(result.plan.document.completed,false);
    const after=(await pool.query('SELECT * FROM plans WHERE id=$1',[plan.id])).rows[0];
    for(const key of ['published_document','published_loads','published_version'])assert.deepEqual(after[key],before[key]);
    for(const week of [1,2,3,4,5,7,8])assert.deepEqual(after.document.schedule[week],before.document.schedule[week]);
    assert.deepEqual(after.document.mesocycles,before.document.mesocycles);
    assert.deepEqual((await pool.query('SELECT * FROM plan_publications WHERE plan_id=$1 ORDER BY version',[plan.id])).rows,publicationsBefore);
    assert.deepEqual((await pool.query('SELECT id,input,load,version FROM activities WHERE athlete_id=$1 ORDER BY id',[athlete.id])).rows,activityBefore);
    const viewed=ok(await athlete.client.get('/api/plans/'+plan.id)).plan;assert.deepEqual(viewed.document,before.published_document);
    plan=result.plan;
  });
  await t.test('feedback uses frozen session date, deduplicates publications and invalidates review',async()=>{
    const proposal=await preview(),publication=(await pool.query('SELECT * FROM plan_publications WHERE plan_id=$1 ORDER BY version DESC',[plan.id])).rows[0];
    const session=publication.document.schedule[4][0],id=randomUUID();
    await pool.query('INSERT INTO session_executions(id,plan_id,publication_version,session_id,status,feedback,feedback_by,recorded_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$7,$7)',[id,plan.id,publication.version,session.id,'completed',JSON.stringify({rpe:9,discomfort:7,difficulty:'harder',objectiveMet:'partly'}),athlete.id]);
    ok(await apply(proposal,{replaceExisting:true}),409);
    const revised=await preview();assert.equal(revised.canApply,false);assert.ok(revised.blockedReasons.some(reason=>/desconforto/i.test(reason)));assert.equal(revised.analysis.feedbackCount,1);
    const nextPublication=publication.version+100,nextId=randomUUID();
    await pool.query('INSERT INTO plan_publications(plan_id,version,document,loads,prescriptions) VALUES($1,$2,$3,$4,$5)',[plan.id,nextPublication,JSON.stringify(publication.document),JSON.stringify(publication.loads),JSON.stringify(publication.prescriptions)]);
    await pool.query('INSERT INTO session_executions(id,plan_id,publication_version,session_id,status,recorded_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$6)',[nextId,plan.id,nextPublication,session.id,'completed',coach.id]);
    const withCoachEntry=await preview();assert.equal(withCoachEntry.canApply,false);assert.equal(withCoachEntry.analysis.feedbackCount,1);
    await pool.query('UPDATE session_executions SET feedback=$1,feedback_by=$2 WHERE id=$3',[JSON.stringify({rpe:null,discomfort:null,difficulty:null,objectiveMet:null}),athlete.id,nextId]);
    const cleared=await preview();assert.equal(cleared.analysis.feedbackCount,0);assert.equal(cleared.canApply,true);
    await pool.query('DELETE FROM session_executions WHERE id=$1',[nextId]);
    await pool.query('DELETE FROM plan_publications WHERE plan_id=$1 AND version=$2',[plan.id,nextPublication]);
    await pool.query('DELETE FROM session_executions WHERE id=$1',[id]);
  });
  await t.test('concurrent applications cannot both overwrite the reviewed week',{skip:!real},async()=>{
    const proposal=await preview(),responses=await Promise.all([apply(proposal,{replaceExisting:true}),apply(proposal,{replaceExisting:true})]);
    assert.deepEqual(responses.map(response=>response.status).sort(),[200,409]);
    plan=responses.find(response=>response.status===200).body.plan;
  });
  await t.test('published strength reservations stay in the calendar and out of training metrics',async()=>{
    const custom={name:'Musculação · dia reservado',sport:'strength',classification:'E',allocationOnly:true,blocks:[],notes:''};
    const reserve=day=>({id:randomUUID(),day,sport:'strength',classification:'E',custom});
    const todayReservation=reserve(1),tomorrowReservation=reserve(2);
    const doc={...document(day,{filled:true}),start:day};
    doc.schedule[1].push(todayReservation,tomorrowReservation);
    const created=ok(await send(coach,'post','/api/plans',{athleteId:athlete.id,document:doc}),201).plan;
    const path=`/api/plans/${created.id}`;
    const published=ok(await send(coach,'post',path+'/publish',{version:created.version})).plan;
    const viewed=ok(await athlete.client.get(path)).plan;
    assert.deepEqual(viewed.document.schedule[1].slice(-2),[todayReservation,tomorrowReservation]);
    assert.equal(Object.hasOwn(viewed.loads,todayReservation.id),false);
    assert.equal(Object.hasOwn(viewed.loads,doc.schedule[1][0].id),true);
    const {sessions}=ok(await athlete.client.get(path+'/execution'));
    assert.equal(sessions.length,doc.totalWeeks*3);
    ok(await send(athlete,'put',`${path}/executions/${todayReservation.id}`,{publicationVersion:published.publishedVersion,version:0,status:'completed',activityIds:[]}),404);

    const projected=ok(await athlete.client.get(`${athletePath}/training-load`).query({from:day,to:shift(day,2),planId:created.id}));
    const tomorrow=projected.days.find(item=>item.date===shift(day,1));
    assert.equal(tomorrow.sessionCount,0);
    assert.equal(tomorrow.plannedMissingCount,0);
    const {athletes}=ok(await athlete.client.get('/api/adherence/summary').query({period:'week',date:day}));
    assert.ok(athletes[0].sessions.some(item=>item.sessionId===doc.schedule[1][0].id));
    assert.ok(athletes[0].sessions.every(item=>item.sessionId!==todayReservation.id));
    const saved=ok(await send(athlete,'post',athletePath+'/activities',{name:'Musculação realizada',performedOn:day,input:{sport:'strength',durationSeconds:1800}}),201);
    assert.equal(saved.analysis.state,'unmatched');
    ok(await send(coach,'post',athletePath+'/library',{name:'Musculação reservada',type:'easy',levels:['beginner'],session:custom}),422);
  });
});
