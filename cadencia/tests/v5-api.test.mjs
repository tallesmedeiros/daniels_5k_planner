import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import {createMemoryPool} from './memory-database.mjs';
import {createApp} from '../server/app.mjs';
import {migrate,bootstrapAdmin} from '../server/database.mjs';
import {loadConfig} from '../server/config.mjs';
import {adherencePeriod,aggregateAdherence} from '../server/v5.mjs';

const ORIGIN='http://localhost:3000',PASSWORD='Senha-v5-exclusiva-testes!',realPostgres=process.env.CADENCIA_TEST_POSTGRES==='1';
const TODAY=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const shift=(date,offset)=>new Date(Date.parse(date+'T12:00:00Z')+offset*86400000).toISOString().slice(0,10);
const start=shift(TODAY,-21),clone=x=>JSON.parse(JSON.stringify(x));
async function databaseForTest(){
 if(!realPostgres){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
 const connectionString=process.env.TEST_DATABASE_URL;assert.ok(connectionString);assert.notEqual(connectionString,process.env.DATABASE_URL);
 const schema='cadencia_v5_'+randomUUID().replaceAll('-',''),ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
 const control=new pg.Pool({connectionString,ssl,max:1});await control.query('CREATE SCHEMA "'+schema+'"');
 const pool=new pg.Pool({connectionString,ssl,max:6,options:'-c search_path='+schema});return {pool,close:async()=>{await pool.end();try{await control.query('DROP SCHEMA "'+schema+'" CASCADE');}finally{await control.end();}}};
}
function send(actor,method,path,body={},csrf=actor.csrf){let req=actor.client[method](path).set('Origin',ORIGIN);if(csrf)req=req.set('X-CSRF-Token',csrf);return req.send(body);}
function ok(response,status=[200,201]){assert.ok(status.includes(response.status),'HTTP '+response.status+': '+JSON.stringify(response.body));return response.body;}
function doc(){
 const custom={name:'Corrida prescrita',sport:'run',classification:'E',notes:'',blocks:[{stage:'main',kind:'continuous',work:{value:60,unit:'min'},prescription:'pace',intensity:{paceFast:'5:00',paceSlow:'5:00'}}]};
 return {schema:1,name:'Plano de aderência',athlete:'Atleta',start,totalWeeks:2,frequency:3,mesocycles:[{id:randomUUID(),phase:'Base',weeks:2}],weekPhases:{},schedule:Object.fromEntries([1,2].map(week=>[week,[1,3,5].map(day=>({id:randomUUID(),day,sport:'run',classification:'E',custom:clone(custom)}))])),completed:false};
}
const input={sport:'run',durationSeconds:3600,distanceMeters:12000,paceSecondsPerKm:300,averageHeartRate:140,samples:[{elapsedSeconds:0,distanceMeters:0,heartRate:140},{elapsedSeconds:1800,distanceMeters:6000,heartRate:140},{elapsedSeconds:3600,distanceMeters:12000,heartRate:140}]};

test('Períodos civis e média sem transformar ausência em zero',()=>{
 assert.deepEqual(adherencePeriod('week','2026-12-03'),{from:'2026-11-30',to:'2026-12-06'});
 assert.deepEqual(adherencePeriod('month','2024-02-29'),{from:'2024-02-01',to:'2024-02-29'});
 assert.throws(()=>adherencePeriod('month','2026-02-30'));
 assert.deepEqual(aggregateAdherence([{score:100,coveragePercent:100},{score:0,coveragePercent:100},{score:null,coveragePercent:0}]),{score:50,assessed:2,expected:3,unassessed:1,coveragePercent:100});
});

test('Análise automática, associação explícita e resumo ('+(realPostgres?'PostgreSQL real':'pg-mem')+')',async t=>{
 const database=await databaseForTest();t.after(database.close);const {pool}=database;await migrate(pool);if(realPostgres)await migrate(pool);
 const config=loadConfig({NODE_ENV:'test',APP_ORIGIN:ORIGIN,ADMIN_EMAIL:'owner-v5@example.test',ADMIN_NAME:'Treinador v5',ADMIN_PASSWORD:PASSWORD});await bootstrapAdmin(pool,config);
 const app=await createApp({pool,config}),owner={client:request.agent(app)};
 const login=ok(await send(owner,'post','/api/auth/login',{email:config.adminEmail,password:PASSWORD}));owner.user=login.user;owner.csrf=login.csrfToken;
 async function register(name,role='athlete') {const actor={client:request.agent(app)},r=ok(await send(actor,'post','/api/auth/register',{name,email:name+'@example.test',password:PASSWORD,role,coachingPreference:'solo'}));if(role==='coach')await pool.query('UPDATE users SET professional_required=FALSE WHERE id=$1',[r.user.id]);
    actor.user=r.user;actor.csrf=r.csrfToken;return actor;}
 async function connect(actor){await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[actor.user.id]);const code=ok(await send(owner,'post','/api/connections/codes',{name:actor.user.name,email:actor.user.email}));const r=ok(await send(actor,'post','/api/connections/redeem',{code:code.code}));actor.user=r.user;actor.csrf=r.csrfToken;}
 const athlete=await register('atleta-v5'),stranger=await register('externo-v5'),otherCoach=await register('outro-v5','coach');await connect(athlete);
 const path='/api/athletes/'+athlete.user.id+'/activities';
 async function createPlan(document=doc(),publish=true){let p=ok(await send(owner,'post','/api/plans',{athleteId:athlete.user.id,document})).plan;if(publish)p=ok(await send(owner,'post','/api/plans/'+p.id+'/publish',{version:p.version})).plan;return p;}
 let plan=await createPlan();const sessionId=plan.document.schedule[1][0].id,target={planId:plan.id,publicationVersion:plan.publishedVersion,sessionId};
 const report=async()=>ok(await athlete.client.get('/api/plans/'+plan.id+'/execution'));
 let first;
 await t.test('upload único avalia imediatamente sem inventar execução ou retorno',async()=>{
   const r=ok(await send(athlete,'post',path,{name:'Arquivo importado',performedOn:start,input}));first=r.activity;
   assert.equal(r.analysis.state,'matched');assert.equal(r.analysis.sessions[0].sessionId,sessionId);assert.equal(typeof r.analysis.sessions[0].analysis.score,'number');
   const item=(await report()).sessions.find(s=>s.id===sessionId);assert.equal(item.execution,null);assert.deepEqual(item.automaticActivityIds,[first.id]);assert.equal(item.comparison.actual.durationSeconds,3600);assert.equal(item.analysis.automatic,true);
   const stored=(await pool.query('SELECT result FROM session_analyses WHERE plan_id=$1 AND session_id=$2',[plan.id,sessionId])).rows;assert.equal(stored.length,1);assert.equal(stored[0].result.score,item.analysis.score);
 });
 await t.test('edição recalcula e exclusão deixa a avaliação indisponível',async()=>{
   const previous=(await report()).sessions.find(s=>s.id===sessionId).analysis.score;
   first=ok(await send(athlete,'put',path+'/'+first.id,{version:first.version,name:first.name,performedOn:start,input:{...input,durationSeconds:1800,distanceMeters:6000,samples:[{elapsedSeconds:0,distanceMeters:0},{elapsedSeconds:1800,distanceMeters:6000}]}})).activity;
   const changed=(await report()).sessions.find(s=>s.id===sessionId).analysis;assert.ok(changed.score<previous);
   ok(await send(athlete,'delete',path+'/'+first.id,{version:first.version}));const removed=(await report()).sessions.find(s=>s.id===sessionId).analysis;assert.equal(removed.score,null);
   const replacement=ok(await send(athlete,'post',path,{name:'Arquivo corrigido',performedOn:start,input})).activity;assert.equal(typeof (await report()).sessions.find(s=>s.id===sessionId).analysis.score,'number');
   ok(await send(athlete,'delete',path+'/'+replacement.id,{version:replacement.version}));
 });
 await t.test('sessões da mesma modalidade no dia exigem escolha, sem adivinhar pelo nome',async()=>{
   const duplicate=clone(plan.document);duplicate.schedule[1].push({...clone(duplicate.schedule[1][0]),id:randomUUID()});
   plan=ok(await send(owner,'put','/api/plans/'+plan.id,{version:plan.version,document:duplicate})).plan;plan=ok(await send(owner,'post','/api/plans/'+plan.id+'/publish',{version:plan.version})).plan;
   target.publicationVersion=plan.publishedVersion;
   const r=ok(await send(athlete,'post',path,{name:'Corrida prescrita',performedOn:start,input}));first=r.activity;
   assert.equal(r.analysis.state,'pending');assert.equal(r.analysis.candidates.length,2);
   const selected=ok(await send(athlete,'post',path+'/'+first.id+'/analyze',{version:first.version,sessionTarget:target}));assert.equal(selected.analysis.state,'matched');assert.equal(selected.analysis.sessions[0].sessionId,sessionId);
 });
 await t.test('reanálise mantém escolha em dia ambíguo e republicação preserva análise histórica',async()=>{
   const oldVersion=plan.publishedVersion;
   const oldScore=(await report()).sessions.find(s=>s.id===sessionId).analysis.score;
   const repeated=ok(await send(athlete,'post',path+'/'+first.id+'/analyze',{version:first.version}));assert.equal(repeated.analysis.state,'matched');assert.equal(repeated.analysis.sessions[0].sessionId,sessionId);
   const document=clone(plan.document);document.schedule[1][0].custom.blocks[0].work.value=30;
   plan=ok(await send(owner,'put','/api/plans/'+plan.id,{version:plan.version,document})).plan;plan=ok(await send(owner,'post','/api/plans/'+plan.id+'/publish',{version:plan.version})).plan;target.publicationVersion=plan.publishedVersion;
   const summaryBefore=ok(await athlete.client.get('/api/adherence/summary?period=month&date='+start));const summarySlot=summaryBefore.athletes[0].sessions.find(s=>s.sessionId===sessionId);assert.equal(summarySlot.score,oldScore);assert.equal(summarySlot.publicationVersion,oldVersion);
   ok(await send(athlete,'post',path+'/'+first.id+'/analyze',{version:first.version}));
   const oldReport=ok(await athlete.client.get('/api/plans/'+plan.id+'/execution?publicationVersion='+oldVersion));assert.equal(oldReport.sessions.find(s=>s.id===sessionId).analysis.score,oldScore);assert.deepEqual(oldReport.sessions.find(s=>s.id===sessionId).automaticActivityIds,[first.id]);
   assert.equal((await report()).sessions.find(s=>s.id===sessionId).analysis.score,null);
   ok(await send(athlete,'post',path+'/'+first.id+'/analyze',{version:first.version,sessionTarget:target}));
   const current=(await report()).sessions.find(s=>s.id===sessionId);assert.deepEqual(current.automaticActivityIds,[first.id]);assert.ok(current.analysis.score<oldScore);
 });
 await t.test('alvo explícito inválido, origem e acesso são recusados',async()=>{
   assert.equal((await send(stranger,'post',path+'/'+first.id+'/analyze',{version:first.version,sessionTarget:target})).status,404);
   assert.equal((await send(otherCoach,'post',path+'/'+first.id+'/analyze',{version:first.version,sessionTarget:target})).status,404);
   assert.equal((await send(athlete,'post',path+'/'+first.id+'/analyze',{version:first.version},'bad')).status,403);
   assert.equal((await send(athlete,'post',path+'/'+first.id+'/analyze',{version:first.version+1,sessionTarget:target})).status,409);
   assert.equal((await send(athlete,'post',path+'/'+first.id+'/analyze',{version:first.version,sessionTarget:{...target,sessionId:'missing'}})).status,422);
   assert.equal((await send(athlete,'post',path,{name:'Modalidade divergente',performedOn:start,input:{sport:'bike',durationSeconds:3600},sessionTarget:target})).status,422);
 });
 await t.test('vínculo manual substitui o automático e mantém retorno ao editar atividade',async()=>{
   const alternate=plan.document.schedule[1].at(-1).id;
   ok(await send(athlete,'put','/api/plans/'+plan.id+'/executions/'+alternate,{publicationVersion:plan.publishedVersion,version:0,status:'completed',reason:'Escolha revisada',activityIds:[first.id],feedback:{rpe:5,discomfort:0,difficulty:'as_expected',objectiveMet:'yes',note:'Retorno preservado'}}));
   first=ok(await send(athlete,'put',path+'/'+first.id,{version:first.version,name:first.name,performedOn:start,input})).activity;
   const result=await report(),chosen=result.sessions.find(s=>s.id===alternate);assert.equal(chosen.execution.feedback.note,'Retorno preservado');assert.equal(chosen.execution.status,'completed');assert.equal(chosen.analysis.automatic,false);assert.equal(result.sessions.find(s=>s.id===sessionId).analysis.score,null);
   assert.equal((await send(athlete,'post',path+'/'+first.id+'/analyze',{version:first.version,sessionTarget:target})).status,409);
 });
 await t.test('resumos isolam atletas e usam sessões vencidas da publicação ativa',async()=>{
   const week=ok(await owner.client.get('/api/adherence/summary?period=week&date='+start));assert.equal(week.athletes.length,1);assert.equal(week.athletes[0].athleteId,athlete.user.id);assert.equal(week.summary.assessed,1);assert.ok(week.summary.expected>week.summary.assessed);
   const self=ok(await athlete.client.get('/api/adherence/summary?period=month&date='+start));assert.equal(self.athletes.length,1);assert.equal(self.athletes[0].athleteId,athlete.user.id);
   assert.equal(ok(await otherCoach.client.get('/api/adherence/summary?period=month&date='+start)).summary.expected,0);
   assert.equal(ok(await stranger.client.get('/api/adherence/summary?period=month&date='+start)).summary.expected,0);
   assert.equal((await athlete.client.get('/api/adherence/summary?period=year')).status,422);
 });
 await t.test('republicação mantém resumo do registro manual e versão original de evidência',async()=>{
   const originalVersion=plan.publishedVersion;const alternate=plan.document.schedule[1].at(-1).id;
   const before=ok(await athlete.client.get('/api/adherence/summary?period=month&date='+start)).athletes[0].sessions.find(s=>s.sessionId===alternate).score;
   const document=clone(plan.document);document.name='Mesmo calendário republicado';plan=ok(await send(owner,'put','/api/plans/'+plan.id,{version:plan.version,document})).plan;plan=ok(await send(owner,'post','/api/plans/'+plan.id+'/publish',{version:plan.version})).plan;target.publicationVersion=plan.publishedVersion;
   const after=ok(await athlete.client.get('/api/adherence/summary?period=month&date='+start)).athletes[0].sessions.find(s=>s.sessionId===alternate);assert.equal(after.score,before);assert.equal(after.publicationVersion,originalVersion);assert.equal(after.historicalEvidence,true);
 });
 await t.test('não realizado explícito recebe zero; ausência e futuro permanecem fora da média',async()=>{
   const second=plan.document.schedule[1][1];
   ok(await send(athlete,'put','/api/plans/'+plan.id+'/executions/'+second.id,{publicationVersion:plan.publishedVersion,version:0,status:'not_done',reason:'Não realizei',activityIds:[]}));
   assert.equal((await report()).sessions.find(s=>s.id===second.id).analysis.score,0);
   const future=doc();future.start=shift(TODAY,1);await createPlan(future);
   const result=ok(await owner.client.get('/api/adherence/summary?period=month&date='+TODAY));assert.ok(result.athletes.flatMap(a=>a.sessions).every(s=>s.date<=TODAY));
 });
 await t.test('séries inválidas são rejeitadas; dados e origem do importador são preservados',async()=>{
   for(const samples of [[{elapsedSeconds:0},{elapsedSeconds:0}],[{elapsedSeconds:0,distanceMeters:100},{elapsedSeconds:30,distanceMeters:50}],[{elapsedSeconds:0,heartRate:999},{elapsedSeconds:30}],[{elapsedSeconds:0},{elapsedSeconds:3700}]])assert.equal((await send(athlete,'post',path,{name:'Série inválida',performedOn:start,input:{...input,samples}})).status,422);
   assert.equal((await send(athlete,'post',path,{name:'Totais incompatíveis',performedOn:start,input:{...input,blocks:[{durationSeconds:3600,distanceMeters:0,paceSecondsPerKm:300}]}})).status,422);
   assert.equal((await send(athlete,'post',path,{name:'Série incompatível',performedOn:start,input:{...input,samples:[{elapsedSeconds:0,distanceMeters:0},{elapsedSeconds:3600,distanceMeters:10000}]}})).status,422);
   const r=ok(await send(athlete,'post',path,{name:'Importado sem plano',performedOn:shift(start,-1),input:{...input,distanceEstimated:true,source:{format:'gpx',fileName:'treino.gpx'},importWarnings:['Distância estimada por GPS.'],blocks:[{durationSeconds:3600,distanceMeters:12000,kind:'work',heartRate:140,paceSecondsPerKm:300}]}}));assert.equal(r.analysis.state,'unmatched');assert.equal(r.activity.input.distanceEstimated,true);assert.equal(r.activity.input.blocks[0].kind,'work');assert.equal(r.activity.input.source.format,'gpx');
 });
 await t.test('vínculo histórico privado não vaza pelo endpoint de análise do treinador',async()=>{
   const solo=await register('historico-v5');let personal=ok(await send(solo,'post','/api/plans',{athleteId:solo.user.id,document:doc()})).plan;personal=ok(await send(solo,'post','/api/plans/'+personal.id+'/publish',{version:personal.version})).plan;
   const soloPath='/api/athletes/'+solo.user.id+'/activities';const record=ok(await send(solo,'post',soloPath,{name:'Treino pessoal',performedOn:start,input})).activity;
   ok(await send(solo,'put','/api/plans/'+personal.id+'/executions/'+personal.document.schedule[1][0].id,{publicationVersion:personal.publishedVersion,version:0,status:'completed',reason:'',activityIds:[record.id],feedback:{rpe:5,note:'Privado'}}));
   await connect(solo);
   const result=ok(await send(owner,'post',soloPath+'/'+record.id+'/analyze',{version:record.version}));assert.deepEqual(result.analysis.sessions,[]);assert.deepEqual(result.analysis.candidates,[]);assert.ok(!JSON.stringify(result).includes(personal.id));
 });
 await t.test('publicação retirada não cria associação automática',async()=>{
   plan=ok(await send(owner,'post','/api/plans/'+plan.id+'/unpublish',{version:plan.version})).plan;
   const r=ok(await send(athlete,'post',path,{name:'Atividade com plano retirado',performedOn:start,input}));assert.equal(r.analysis.state,'unmatched');
   const summary=ok(await owner.client.get('/api/adherence/summary?period=month&date='+start));assert.equal(summary.summary.expected,0);
 });
 if(realPostgres)await t.test('uploads simultâneos persistem análise com ambas as atividades sem duplicar a sessão',async()=>{
   const concurrent=await createPlan();const id=concurrent.document.schedule[1][0].id;
   const half={...input,durationSeconds:1800,distanceMeters:6000,samples:Array.from({length:31},(_,index)=>({elapsedSeconds:index*60,distanceMeters:index*200,heartRate:140}))};
   const responses=await Promise.all([0,1].map(index=>send(athlete,'post',path,{name:'Metade '+(index+1),performedOn:start,input:{...half,startedAt:start+'T'+(index?'09':'08')+':00:00Z'}})));
   const records=responses.map(response=>ok(response));assert.ok(records.every(r=>r.analysis.state==='matched'));
   const ids=records.map(r=>r.activity.id).sort();
   const stored=(await pool.query('SELECT result FROM session_analyses WHERE plan_id=$1 AND publication_version=$2 AND session_id=$3',[concurrent.id,concurrent.publishedVersion,id])).rows[0].result;
   assert.deepEqual([...stored.activityIds].sort(),ids);assert.ok(stored.score>=90);
   const current=ok(await athlete.client.get('/api/plans/'+concurrent.id+'/execution')).sessions.find(s=>s.id===id);assert.deepEqual([...current.automaticActivityIds].sort(),ids);assert.equal(current.analysis.score,stored.score);
   const summary=ok(await athlete.client.get('/api/adherence/summary?period=month&date='+start));assert.equal(summary.athletes[0].sessions.filter(s=>s.planId===concurrent.id&&s.sessionId===id).length,1);
 });


 await t.test('CSS, publicação, registro na piscina e análise automática são independentes da corrida',async()=>{
   const reference={metric:'CSS',method:'manual',value:100,assessedAt:shift(start,-2),notes:'Referência da piscina'};
   const base='/api/athletes/'+athlete.user.id;
   const css=ok(await send(owner,'post',base+'/assessments',reference)).assessment;
   assert.equal(css.unit,'s/100 m');
   const document=doc();
   const id=randomUUID();
   const custom={name:'Piscina',sport:'swim',classification:'E',poolLengthMeters:50,
     blocks:[{stage:'main',kind:'continuous',work:{value:400,unit:'m'},prescription:'pace',intensity:{paceFast:'1:40',paceSlow:'1:40'}}]};
   document.schedule[1].push({id,day:1,sport:'swim',classification:'E',custom});
   const swimming=await createPlan(document);
   const result=ok(await send(athlete,'post',path,{name:'Piscina',performedOn:start,input:{
     sport:'swim',durationSeconds:400,distanceMeters:400,paceSecondsPerKm:1000,
   }}));
   assert.equal(result.activity.load.basis,'CSS');
   assert.equal(result.activity.load.points,11.11);
   assert.equal(result.analysis.state,'matched');
   assert.equal(result.analysis.sessions[0].sessionId,id);
   // A summary alone cannot prove a constant pace throughout the session.
   assert.equal(result.analysis.sessions[0].analysis.score,99);
   assert.equal(result.analysis.sessions[0].analysis.confidence,'partial');
   const samples=Array.from({length:9},(_,i)=>({elapsedSeconds:50*i,distanceMeters:50*i}));
   ok(await send(athlete,'put',path+'/'+result.activity.id,{
     version:result.activity.version,name:'Piscina',performedOn:start,input:{...result.activity.input,samples},
   }));
   for(const actor of [owner,athlete]){
     const item=ok(await actor.client.get('/api/plans/'+swimming.id+'/execution')).sessions.find(s=>s.id===id);
     assert.equal(item.analysis.score,100);
     assert.equal(item.comparison.planned.durationSeconds,400);
     assert.equal(item.comparison.delta.loadPoints,0);
   }
 });
});
