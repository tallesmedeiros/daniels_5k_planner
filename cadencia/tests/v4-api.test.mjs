import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import pg from 'pg';
import request from 'supertest';
import {createMemoryPool,withQueryOverride} from './memory-database.mjs';
import {createApp} from '../server/app.mjs';
import {migrate,bootstrapAdmin} from '../server/database.mjs';
import {loadConfig} from '../server/config.mjs';
import {hashPassword} from '../server/security.mjs';

const ORIGIN='http://localhost:3000';
const PASSWORD='Senha-v4-exclusiva-para-testes!';
const realPostgres=process.env.CADENCIA_TEST_POSTGRES==='1';
const TODAY=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const day=offset=>new Date(Date.parse(TODAY+'T12:00:00Z')+offset*86400000).toISOString().slice(0,10);
const clone=value=>JSON.parse(JSON.stringify(value));

async function databaseForTest(){
  if(!realPostgres){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
  const connectionString=process.env.TEST_DATABASE_URL;
  assert.ok(connectionString,'Configure um banco PostgreSQL exclusivo de testes.');
  assert.notEqual(connectionString,process.env.DATABASE_URL,'O banco de testes não pode ser o de produção.');
  const schema='cadencia_v4_'+randomUUID().replaceAll('-','');
  const ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
  const control=new pg.Pool({connectionString,ssl,max:1});
  await control.query('CREATE SCHEMA "'+schema+'"');
  const pool=new pg.Pool({connectionString,ssl,max:6,options:'-c search_path='+schema});
  return {pool,close:async()=>{await pool.end();try{await control.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await control.end();}}};
}
function send(actor,method,path,body={},csrf=actor.csrf){
  let req=actor.client[method](path).set('Origin',ORIGIN);
  if(csrf)req=req.set('X-CSRF-Token',csrf);
  return req.send(body);
}
function ok(response,statuses=[200,201]){
  assert.ok(statuses.includes(response.status),'HTTP '+response.status+': '+JSON.stringify(response.body));
  return response.body;
}
function denied(response,statuses){
  assert.ok(statuses.includes(response.status),'Requisição indevida retornou HTTP '+response.status+': '+JSON.stringify(response.body));
  assert.equal(typeof response.body.error,'string');
}
function planDocument(start=day(-20),minutes=60){
  const custom={name:'Pedal prescrito',sport:'bike',classification:'E',notes:'Orientação original.',blocks:[{stage:'main',kind:'continuous',work:{value:minutes,unit:'min'},prescription:'power',intensity:{powerMin:250,powerMax:250}}]};
  return {schema:1,name:'Planejamento de execução',athlete:'Atleta',start,totalWeeks:2,frequency:3,mesocycles:[{id:randomUUID(),phase:'Base',weeks:2}],weekPhases:{},schedule:Object.fromEntries([1,2].map(week=>[week,[1,3,5].map(weekday=>({id:randomUUID(),day:weekday,sport:'bike',classification:'E',custom:clone(custom)}))])),completed:false};
}
const configFor=suffix=>loadConfig({NODE_ENV:'test',APP_ORIGIN:ORIGIN,ADMIN_EMAIL:'owner-'+suffix+'@example.test',ADMIN_NAME:'Treinador v4',ADMIN_PASSWORD:PASSWORD});
const reportPath=(plan,version)=>'/api/plans/'+plan.id+'/execution'+(version===undefined?'':'?publicationVersion='+version);
const executionPath=(plan,sessionId)=>'/api/plans/'+plan.id+'/executions/'+sessionId;
const sampleFeedback={rpe:7,discomfort:2,difficulty:'harder',objectiveMet:'partly',note:'Completei com uma pausa adicional.'};

test('Acompanhamento, publicação imutável e comentários ('+(realPostgres?'PostgreSQL real':'pg-mem')+')',async t=>{
  const database=await databaseForTest();t.after(database.close);
  const {pool}=database;await migrate(pool);if(realPostgres)await migrate(pool);
  const config=configFor('v4');
  await bootstrapAdmin(pool,config);
  const app=await createApp({pool,config});
  const owner={client:request.agent(app)};
  const login=ok(await send(owner,'post','/api/auth/login',{email:config.adminEmail,password:PASSWORD}));
  owner.user=login.user;owner.csrf=login.csrfToken;
  const anonymous={client:request.agent(app)};
  async function register(name,role='athlete'){
    const actor={client:request.agent(app)};
    const result=ok(await send(actor,'post','/api/auth/register',{name,email:name+'@example.test',password:PASSWORD,role,coachingPreference:'solo'}));
    if(role==='coach')await pool.query('UPDATE users SET professional_required=FALSE WHERE id=$1',[result.user.id]);
    actor.user=result.user;actor.csrf=result.csrfToken;return actor;
  }
  async function connect(actor){
    await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[actor.user.id]);
    const code=ok(await send(owner,'post','/api/connections/codes',{name:actor.user.name,email:actor.user.email}));
    const result=ok(await send(actor,'post','/api/connections/redeem',{code:code.code}));
    actor.user=result.user;actor.csrf=result.csrfToken;
  }
  const athlete=await register('atleta-v4'),solo=await register('solo-v4'),stranger=await register('externo-v4'),otherCoach=await register('outro-coach-v4','coach');
  await connect(athlete);
  for(const target of [athlete,solo]){
    ok(await send(target===solo?solo:owner,'post','/api/athletes/'+target.user.id+'/assessments',{metric:'FTP',method:'manual',value:250,assessedAt:day(-70),notes:'Avaliação antes do período.'}));
  }
  async function createPlan(actor,target,document=planDocument(),publish=true){
    let plan=ok(await send(actor,'post','/api/plans',{athleteId:target.user.id,document})).plan;
    if(publish)plan=ok(await send(actor,'post','/api/plans/'+plan.id+'/publish',{version:plan.version})).plan;
    return plan;
  }
  async function report(actor,plan,version){
    return ok(await actor.client.get(reportPath(plan,version)));
  }
  async function activity(actor,target,seconds=1800,offset=-20){
    return ok(await send(actor,'post','/api/athletes/'+target.user.id+'/activities',{name:'Atividade registrada',performedOn:day(offset),input:{sport:'bike',durationSeconds:seconds,normalizedPowerWatts:200}})).activity;
  }
  const plan=await createPlan(owner,athlete);
  const publishedVersion=plan.publishedVersion;
  assert.ok(Number.isInteger(publishedVersion));
  const sessionId=plan.document.schedule[1][0].id;
  const otherSessionId=plan.document.schedule[1][1].id;
  const payload=(extra={})=>({publicationVersion:publishedVersion,version:0,status:'completed',reason:'',activityIds:[],...extra});
  const currentExecution=async(actor=athlete,target=plan,id=sessionId,version=publishedVersion)=>(await report(actor,target,version)).sessions.find(s=>s.id===id).execution;

  await t.test('disponibilidade conjunta permite corrida, bicicleta ou ambas e força sem substituir sessões',async()=>{
    const availability={run:[1,3,5],bike:[1,3,5],strength:[1]};
    ok(await send(athlete,'put','/api/profile',{availability}));
    const readProfile=()=>owner.client.get('/api/athletes/'+athlete.user.id+'/profile');
    assert.deepEqual(ok(await readProfile()).profile.availability,availability);
    const monday=day(-14-((new Date(TODAY+'T12:00:00Z').getUTCDay()+6)%7));
    const slot=(sport,weekday)=>({id:randomUUID(),day:weekday,sport,classification:'E',custom:{
      name:'Sessão independente de '+sport,sport,classification:'E',notes:'',
      blocks:[{stage:'main',kind:'continuous',work:{value:30,unit:'min'},prescription:'rpe',intensity:{rpe:4}}],
    }});
    for(const initialSport of ['run','bike']){
      const document=planDocument(monday);
      document.schedule=Object.fromEntries([1,2].map(week=>[week,[slot(initialSport,1),slot('run',3),slot('bike',5)]]));
      let target=await createPlan(owner,athlete,document,false);
      const originalIds=Object.values(target.document.schedule).flat().map(s=>s.id);
      target=ok(await send(owner,'post','/api/plans/'+target.id+'/publish',{version:target.version})).plan;
      const only=ok(await athlete.client.get('/api/plans/'+target.id)).plan;
      assert.deepEqual(only.document.schedule[1].filter(s=>s.day===1).map(s=>s.sport),[initialSport]);
      const firstVersion=target.publishedVersion;
      for(const nextSport of [initialSport==='run'?'bike':'run','strength']){
        const changed=clone(target.document);
        for(const sessions of Object.values(changed.schedule))sessions.push(slot(nextSport,1));
        target=ok(await send(owner,'put','/api/plans/'+target.id,{version:target.version,document:changed})).plan;
      }
      target=ok(await send(owner,'post','/api/plans/'+target.id+'/publish',{version:target.version})).plan;
      const visible=ok(await athlete.client.get('/api/plans/'+target.id)).plan;
      for(const sessions of Object.values(visible.document.schedule)){
        assert.deepEqual(sessions.filter(s=>s.day===1).map(s=>s.sport).sort(),['bike','run','strength']);
        assert.equal(new Set(sessions.map(s=>s.id)).size,sessions.length);
      }
      const finalIds=Object.values(visible.document.schedule).flat().map(s=>s.id);
      assert.ok(originalIds.every(id=>finalIds.includes(id)),'Adicionar outra modalidade deve conservar as sessões anteriores.');
      assert.equal((await report(athlete,target)).sessions.length,10);
      assert.equal((await report(athlete,target,firstVersion)).sessions.length,6);
      assert.deepEqual(ok(await readProfile()).profile.availability,availability,'Prescrever não consome nem altera a disponibilidade.');
    }
  });

  await t.test('exibe somente publicação com ausência de execução distinta de falta',async()=>{
    const result=await report(athlete,plan);
    assert.equal(result.planId,plan.id);assert.equal(result.athleteId,athlete.user.id);
    assert.equal(result.publicationVersion,publishedVersion);assert.equal(result.sessions.length,6);
    assert.equal(result.sessions[0].execution,null);
    assert.equal(result.permissions.canFeedback,true);
    assert.equal((await report(owner,plan)).permissions.canFeedback,false);
    assert.equal(result.adherence.due,6);assert.equal(result.adherence.unreported,6);assert.equal(result.adherence.notDone,0);
    const draft=await createPlan(owner,athlete,planDocument(),false);
    denied(await athlete.client.get(reportPath(draft)),[404,409]);
    denied(await owner.client.get(reportPath(draft)),[404,409]);
    denied(await athlete.client.get(reportPath(plan,999999)),[404]);
    denied(await athlete.client.get(reportPath(plan,'banana')),[400,404,422]);
  });

  await t.test('ACL, origem e CSRF protegem registros e comentários',async()=>{
    const path=executionPath(plan,sessionId),comment={publicationVersion:publishedVersion,body:'Comentário'};
    for(const actor of [stranger,otherCoach]){
      denied(await actor.client.get(reportPath(plan)),[403,404]);
      denied(await send(actor,'put',path,payload()),[403,404]);
      denied(await send(actor,'post',path+'/comments',comment),[403,404]);
    }
    denied(await anonymous.client.get(reportPath(plan)),[401]);
    denied(await send(athlete,'put',path,payload(),null),[403]);
    denied(await send(athlete,'post',path+'/comments',comment,null),[403]);
    denied(await athlete.client.put(path).set('Origin','https://externo.example').set('X-CSRF-Token',athlete.csrf).send(payload()),[403]);
    denied(await athlete.client.post(path+'/comments').set('Origin','https://externo.example').set('X-CSRF-Token',athlete.csrf).send(comment),[403]);
    denied(await send(athlete,'put',executionPath(plan,randomUUID()),payload()),[404]);
    assert.equal(await currentExecution(),null);
  });

  await t.test('identificador __proto__ preserva prescrição e carga como propriedades próprias',{
    skip:!realPostgres?'pg-mem transforma a chave JSONB __proto__ em protótipo na leitura; cenário exercitado no PostgreSQL real.':false,
  },async()=>{
    const document=planDocument(day(-12),30);
    document.schedule[1][0].id='__proto__';
    document.schedule[1][0].custom.name='Bike com identificador especial';
    const special=await createPlan(owner,athlete,document);
    assert.equal(Object.hasOwn(special.loads,'__proto__'),true);
    assert.equal(special.loads.__proto__.points,50);
    const session=(await report(athlete,special)).sessions.find(s=>s.id==='__proto__');
    assert.equal(session.prescription.name,'Bike com identificador especial');
    assert.equal(session.prescription.sport,'bike');
    assert.equal(session.plannedLoad.points,50);
    assert.equal(session.comparison.planned.durationSeconds,1800);
    assert.equal(session.comparison.planned.loadPoints,50);
    const stored=(await pool.query('SELECT prescriptions,loads FROM plan_publications WHERE plan_id=$1 AND version=$2',[special.id,special.publishedVersion])).rows[0];
    assert.equal(Object.hasOwn(stored.prescriptions,'__proto__'),true);
    assert.equal(Object.hasOwn(stored.loads.sessions,'__proto__'),true);
  });

  await t.test('constructor e toString permanecem identificadores de sessão próprios',async()=>{
    const document=planDocument(day(-12),30);
    document.schedule[1][0].id='constructor';
    document.schedule[1][1].id='toString';
    const special=await createPlan(owner,athlete,document);
    const reportData=await report(athlete,special);
    for(const id of ['constructor','toString']) {
      const session=reportData.sessions.find(s=>s.id===id);
      assert.equal(Object.hasOwn(special.loads,id),true);
      assert.equal(special.loads[id].points,50);
      assert.equal(session.prescription.name,'Pedal prescrito');
      assert.equal(session.plannedLoad.points,50);
      assert.equal(session.comparison.planned.durationSeconds,1800);
    }
  });

  let linkedFirst,linkedSecond;
  await t.test('associa várias atividades próprias sem inventar medidas nem contar a carga duas vezes',async()=>{
    linkedFirst=await activity(athlete,athlete,1800);
    linkedSecond=await activity(owner,athlete,900,-19);
    ok(await send(athlete,'put',executionPath(plan,sessionId),payload({activityIds:[linkedFirst.id,linkedSecond.id],feedback:sampleFeedback,athleteId:stranger.user.id})));
    const result=await report(owner,plan,publishedVersion);
    const session=result.sessions.find(s=>s.id===sessionId);
    assert.equal(session.execution.status,'completed');
    assert.deepEqual([...session.execution.activityIds].sort(),[linkedFirst.id,linkedSecond.id].sort());
    assert.equal(session.execution.feedback.rpe,7);
    assert.equal(session.comparison.planned.durationSeconds,3600);
    assert.equal(session.comparison.actual.durationSeconds,2700);
    assert.equal(session.comparison.actual.activityCount,2);
    assert.ok(Math.abs(session.comparison.actual.loadPoints-48)<0.00001);
    assert.equal(result.adherence.completed,1);assert.equal(result.adherence.unreported,5);
    const series=ok(await athlete.client.get('/api/athletes/'+athlete.user.id+'/training-load').query({from:day(-20),to:day(-19)}));
    assert.ok(Math.abs(series.days.reduce((sum,d)=>sum+(d.actualTss||0),0)-48)<0.00001);
  });

  await t.test('bloqueia atividade de outro atleta, duplicatas e uso em outra sessão',async()=>{
    const foreign=await activity(stranger,stranger);
    const sameVersion=(await currentExecution()).version;
    denied(await send(athlete,'put',executionPath(plan,sessionId),payload({version:sameVersion,activityIds:[foreign.id]})),[403,404,422]);
    denied(await send(athlete,'put',executionPath(plan,otherSessionId),payload({activityIds:[linkedFirst.id]})),[409]);
    denied(await send(athlete,'put',executionPath(plan,otherSessionId),payload({activityIds:[linkedSecond.id,linkedSecond.id]})),[422]);
    const anotherPlan=await createPlan(owner,athlete);
    denied(await send(athlete,'put',executionPath(anotherPlan,anotherPlan.document.schedule[1][0].id),{publicationVersion:anotherPlan.publishedVersion,version:0,status:'completed',reason:'',activityIds:[linkedFirst.id]}),[409]);
    assert.equal((await currentExecution()).version,sameVersion);
    assert.equal(await currentExecution(athlete,plan,otherSessionId),null);
  });

  await t.test('concorrência otimista rejeita versão antiga e mantém feedback exclusivo do atleta',async()=>{
    const existing=await currentExecution();
    denied(await send(owner,'put',executionPath(plan,sessionId),payload({version:existing.version,feedback:{...sampleFeedback,rpe:1}})),[403]);
    assert.equal((await currentExecution()).version,existing.version);
    ok(await send(owner,'put',executionPath(plan,sessionId),payload({version:existing.version,status:'partial',reason:'Treinador confirmou execução parcial.',activityIds:[linkedFirst.id,linkedSecond.id]})));
    const updated=await currentExecution();
    assert.equal(updated.status,'partial');assert.deepEqual(updated.feedback,existing.feedback);assert.equal(updated.version,existing.version+1);
    denied(await send(athlete,'put',executionPath(plan,sessionId),payload({version:existing.version,feedback:{...sampleFeedback,rpe:6}})),[409]);
    assert.equal((await currentExecution()).feedback.rpe,7);
    denied(await send(athlete,'put',executionPath(plan,otherSessionId),payload({version:-1})),[422]);
    denied(await send(athlete,'put',executionPath(plan,otherSessionId),payload({version:0.5})),[422]);
  });

  await t.test('valida respostas sem atribuir valores ausentes e distingue falta de não informado',async()=>{
    for(const badFeedback of [
      {...sampleFeedback,rpe:11},{...sampleFeedback,rpe:'7'},{...sampleFeedback,discomfort:-1},
      {...sampleFeedback,difficulty:'invalid'},{...sampleFeedback,objectiveMet:'invalid'},{...sampleFeedback,note:'x'.repeat(2001)}
    ])denied(await send(athlete,'put',executionPath(plan,otherSessionId),payload({feedback:badFeedback})),[422]);
    for(const invalid of [
      {status:'unknown'},{reason:'x'.repeat(2001)},{status:'not_done',activityIds:[linkedFirst.id]},
      {status:'unreported',activityIds:[linkedFirst.id]},{activityIds:['not-a-uuid']}
    ])denied(await send(athlete,'put',executionPath(plan,otherSessionId),payload(invalid)),[422]);
    ok(await send(athlete,'put',executionPath(plan,otherSessionId),payload({status:'not_done',reason:'Indisponibilidade pessoal.'})));
    let result=await report(athlete,plan,publishedVersion);
    assert.equal(result.adherence.notDone,1);assert.equal(result.adherence.unreported,4);
    let record=result.sessions.find(s=>s.id===otherSessionId);
    assert.equal(record.comparison.actual.durationSeconds,null);
    const version=record.execution.version;
    ok(await send(athlete,'put',executionPath(plan,otherSessionId),payload({version,status:'unreported',reason:''})));
    result=await report(athlete,plan,publishedVersion);
    assert.equal(result.adherence.notDone,0);assert.equal(result.adherence.unreported,5);
  });

  await t.test('comentários preservam autor e texto, sem permitir falsificação ou corpo vazio',async()=>{
    const path=executionPath(plan,sessionId)+'/comments';
    const raw='<img src=x onerror=alert(1)> Observação do atleta.';
    ok(await send(athlete,'post',path,{publicationVersion:publishedVersion,body:raw,authorId:owner.user.id,authorRole:'coach'}));
    ok(await send(owner,'post',path,{publicationVersion:publishedVersion,body:'Vamos revisar a próxima sessão.'}));
    for(const body of ['', ' ', 'x'.repeat(2001),{text:'objeto'}])denied(await send(athlete,'post',path,{publicationVersion:publishedVersion,body}),[422]);
    const comments=(await report(athlete,plan,publishedVersion)).sessions.find(s=>s.id===sessionId).comments;
    assert.equal(comments.length,2);
    const athleteComment=comments.find(c=>c.authorId===athlete.user.id);
    const coachComment=comments.find(c=>c.authorId===owner.user.id);
    assert.equal(athleteComment?.body,raw);assert.equal(athleteComment?.authorRole,'athlete');
    assert.equal(coachComment?.body,'Vamos revisar a próxima sessão.');assert.equal(coachComment?.authorRole,'coach');
    assert.ok(comments.every(c=>c.id&&c.createdAt&&c.authorName));
  });

  let latestPlan;
  await t.test('edição e republicação preservam prescrição, cargas e comentários da versão anterior',async()=>{
    const original=(await report(athlete,plan,publishedVersion)).sessions.find(s=>s.id===sessionId);
    const document=clone(plan.document);
    document.schedule[1][0].custom.name='Treino alterado somente no rascunho';
    document.schedule[1][0].custom.blocks[0].work.value=90;
    latestPlan=ok(await send(owner,'put','/api/plans/'+plan.id,{version:plan.version,document})).plan;
    const stillOld=(await report(athlete,plan)).sessions.find(s=>s.id===sessionId);
    assert.equal(stillOld.prescription.name,original.prescription.name);
    assert.deepEqual(stillOld.plannedLoad,original.plannedLoad);
    latestPlan=ok(await send(owner,'post','/api/plans/'+plan.id+'/publish',{version:latestPlan.version})).plan;
    const current=await report(athlete,plan);
    assert.equal(current.publicationVersion,latestPlan.publishedVersion);
    assert.equal(current.publications.length,2);
    assert.equal(current.sessions.find(s=>s.id===sessionId).execution,null);
    assert.equal(current.sessions.find(s=>s.id===sessionId).comments.length,0);
    const history=(await report(athlete,plan,publishedVersion)).sessions.find(s=>s.id===sessionId);
    assert.equal(history.prescription.name,original.prescription.name);assert.deepEqual(history.plannedLoad,original.plannedLoad);
    assert.equal(history.execution.status,'partial');assert.equal(history.comments.length,2);
    ok(await send(athlete,'put',executionPath(plan,sessionId),{publicationVersion:latestPlan.publishedVersion,version:0,status:'completed',reason:'Conferido nesta publicação.',activityIds:[linkedFirst.id]}));
    assert.equal((await report(athlete,plan)).sessions.find(s=>s.id===sessionId).execution.status,'completed');
    assert.equal((await currentExecution()).status,'partial');
  });

  await t.test('editar ou remover atividade atualiza comparação, conservando a prescrição congelada',async()=>{
    const old=(await report(athlete,plan,publishedVersion)).sessions.find(s=>s.id===sessionId);
    linkedFirst=ok(await send(athlete,'put','/api/athletes/'+athlete.user.id+'/activities/'+linkedFirst.id,{version:linkedFirst.version,name:'Atividade corrigida',performedOn:day(-20),input:{sport:'bike',durationSeconds:2400,normalizedPowerWatts:200}})).activity;
    let session=(await report(athlete,plan,publishedVersion)).sessions.find(s=>s.id===sessionId);
    assert.equal(session.comparison.actual.durationSeconds,3300);
    assert.deepEqual(session.plannedLoad,old.plannedLoad);
    ok(await send(athlete,'delete','/api/athletes/'+athlete.user.id+'/activities/'+linkedSecond.id,{version:linkedSecond.version}));
    session=(await report(athlete,plan,publishedVersion)).sessions.find(s=>s.id===sessionId);
    assert.ok(session.execution.activityIds.includes(linkedSecond.id),'A referência histórica não deve sumir.');
    assert.ok(session.comparison.warnings.length>0,'Atividade excluída deve aparecer como dado indisponível.');
    assert.deepEqual(session.plannedLoad,old.plannedLoad);
  });

  await t.test('retorno pode ser corrigido mantendo vínculo excluído, mas novo vínculo excluído é rejeitado',async()=>{
    const prior=await currentExecution();
    assert.ok(prior.activityIds.includes(linkedSecond.id));
    ok(await send(athlete,'put',executionPath(plan,sessionId),payload({
      version:prior.version,status:prior.status,reason:prior.reason,activityIds:prior.activityIds,
      feedback:{...prior.feedback,rpe:6,note:'Retorno corrigido após excluir uma atividade duplicada.'},
    })));
    const updated=(await report(athlete,plan,publishedVersion)).sessions.find(s=>s.id===sessionId);
    assert.equal(updated.execution.version,prior.version+1);
    assert.equal(updated.execution.feedback.rpe,6);
    assert.ok(updated.execution.activityIds.includes(linkedSecond.id));
    assert.ok(updated.comparison.warnings.length>0);
    const other=await currentExecution(athlete,plan,otherSessionId);
    denied(await send(athlete,'put',executionPath(plan,otherSessionId),payload({version:other.version,activityIds:[linkedSecond.id]})),[422]);
    // The same logical session in another publication also cannot acquire a new
    // unavailable link just because an older publication retains that reference.
    const latest=(await report(athlete,plan,latestPlan.publishedVersion)).sessions.find(s=>s.id===sessionId).execution;
    denied(await send(athlete,'put',executionPath(plan,sessionId),{
      publicationVersion:latestPlan.publishedVersion,version:latest.version,status:latest.status,
      reason:latest.reason,activityIds:[...latest.activityIds,linkedSecond.id],
    }),[422]);
    assert.deepEqual((await currentExecution()).activityIds,prior.activityIds);
  });

  await t.test('retirar publicação preserva acesso ao histórico sem expor novo rascunho',async()=>{
    const doc=clone(latestPlan.document);doc.name='Rascunho privado após retirada';
    latestPlan=ok(await send(owner,'put','/api/plans/'+plan.id,{version:latestPlan.version,document:doc})).plan;
    latestPlan=ok(await send(owner,'post','/api/plans/'+plan.id+'/unpublish',{version:latestPlan.version})).plan;
    assert.equal(latestPlan.hasPublished,false);assert.equal(latestPlan.hasExecutionHistory,true);
    const historical=await report(athlete,plan,publishedVersion);
    assert.equal(historical.sessions.find(s=>s.id===sessionId).prescription.name,'Pedal prescrito');
    assert.ok(!JSON.stringify(historical).includes('Rascunho privado após retirada'));
  });

  await t.test('sessão futura aceita discussão mas rejeita execução e retorno antecipados',async()=>{
    const future=await createPlan(owner,athlete,planDocument(day(5)));
    const id=future.document.schedule[1][0].id;
    denied(await send(athlete,'put',executionPath(future,id),{publicationVersion:future.publishedVersion,version:0,status:'completed',reason:'',activityIds:[],feedback:sampleFeedback}),[422]);
    ok(await send(athlete,'post',executionPath(future,id)+'/comments',{publicationVersion:future.publishedVersion,body:'Podemos mudar o horário?'}));
    const result=await report(athlete,future);
    assert.equal(result.adherence.due,0);assert.equal(result.adherence.completionPercent,null);
    assert.equal(result.sessions.find(s=>s.id===id).comments.length,1);
  });

  await t.test('planos próprios anteriores ao vínculo permanecem privados para o treinador',async()=>{
    const personal=await createPlan(solo,solo);
    const id=personal.document.schedule[1][0].id;
    ok(await send(solo,'put',executionPath(personal,id),{publicationVersion:personal.publishedVersion,version:0,status:'completed',reason:'Treino pessoal.',activityIds:[],feedback:{...sampleFeedback,note:'Relato privado.'}}));
    await connect(solo);
    const result=await report(solo,personal);
    assert.equal(result.sessions.find(s=>s.id===id).execution.feedback.note,'Relato privado.');
    denied(await owner.client.get(reportPath(personal)),[403,404]);
    denied(await send(owner,'put',executionPath(personal,id),{publicationVersion:personal.publishedVersion,version:1,status:'not_done',reason:'Não deve acessar.',activityIds:[]}),[403,404]);
    denied(await send(owner,'post',executionPath(personal,id)+'/comments',{publicationVersion:personal.publishedVersion,body:'Não deve acessar.'}),[403,404]);
  });

  if(realPostgres)await t.test('requisições concorrentes não atribuem uma atividade a duas sessões',async()=>{
    const target=await createPlan(owner,athlete);
    const added=await activity(athlete,athlete,600,-15);
    const ids=target.document.schedule[1].slice(0,2).map(s=>s.id);
    const responses=await Promise.all(ids.map(id=>send(athlete,'put',executionPath(target,id),{publicationVersion:target.publishedVersion,version:0,status:'completed',reason:'',activityIds:[added.id]})));
    assert.deepEqual(responses.map(r=>r.status).sort(),[200,409]);
    const sessions=(await report(athlete,target)).sessions.filter(s=>s.execution?.activityIds.includes(added.id));
    assert.equal(sessions.length,1);
  });
});

test('Migração v3 preserva a publicação existente para acompanhamento ('+(realPostgres?'PostgreSQL real':'pg-mem')+')',async t=>{
  const database=await databaseForTest();t.after(database.close);
  const {pool}=database;
  await pool.query('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  for(const name of ['001_initial.sql','002_athletes_fitness.sql','003_training_load.sql']){
    await pool.query(await readFile(new URL('../migrations/'+name,import.meta.url),'utf8'));
    await pool.query('INSERT INTO schema_migrations(name) VALUES($1)',[name]);
  }
  const athleteId=randomUUID(),planId=randomUUID(),document=planDocument();
  const hash=await hashPassword(PASSWORD);
  await pool.query("INSERT INTO users(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,'athlete')",[athleteId,'legacy-v4@example.test','Atleta legado',hash]);
  const load={available:true,points:99,method:'tss-power-blocks-estimate-v1',durationMinutes:60};
  const loads={sessions:Object.fromEntries(Object.values(document.schedule).flat().map(s=>[s.id,load]))};
  await pool.query("INSERT INTO plans(id,coach_id,athlete_id,document,published_document,published_loads,status,version,published_version) VALUES($1,$2,$2,$3,$3,$4,'published',4,4)",[planId,athleteId,JSON.stringify(document),JSON.stringify(loads)]);
  // pg-mem cannot plan this idempotent CREATE after this fixture created the
  // migration table. Model only that known no-op; every migration query and
  // transaction still runs. PostgreSQL exercises migrate() unmodified twice.
  const migrationPool=realPostgres?pool:withQueryOverride(pool,sql=>sql==='CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)'
    ?{rows:[],rowCount:0}:null);
  await migrate(migrationPool);if(realPostgres)await migrate(pool);
  const app=await createApp({pool,config:configFor('legacy-v4')});
  const actor={client:request.agent(app)};
  const login=ok(await send(actor,'post','/api/auth/login',{email:'legacy-v4@example.test',password:PASSWORD}));
  actor.user=login.user;actor.csrf=login.csrfToken;
  const result=ok(await actor.client.get(reportPath({id:planId},4)));
  assert.equal(result.publicationVersion,4);assert.equal(result.publications.length,1);assert.equal(result.sessions.length,6);
  assert.equal(result.sessions[0].plannedLoad.points,99);assert.equal(result.sessions[0].execution,null);
  assert.equal(result.sessions[0].prescription.name,'Pedal prescrito');
});
