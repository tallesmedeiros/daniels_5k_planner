import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { createMemoryPool } from './memory-database.mjs';
import { createApp } from '../server/app.mjs';
import { migrate, bootstrapAdmin } from '../server/database.mjs';
import { loadConfig } from '../server/config.mjs';

const ORIGIN='http://localhost:3000';
const PASSWORD='Senha-v3-exclusiva-para-testes!';
const realPostgres=process.env.CADENCIA_TEST_POSTGRES==='1';
const parts=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(part=>[part.type,part.value]));
const TODAY=`${parts.year}-${parts.month}-${parts.day}`;
const day=offset=>new Date(Date.parse(`${TODAY}T12:00:00Z`)+offset*86400000).toISOString().slice(0,10);
const clone=value=>JSON.parse(JSON.stringify(value));
const near=(actual,expected,tolerance=0.0001)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<=tolerance,`Esperado ${expected}, recebido ${actual}.`);

async function databaseForTest(){
  if(!realPostgres){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
  const connectionString=process.env.TEST_DATABASE_URL;
  assert.ok(connectionString,'Configure um PostgreSQL exclusivo de testes.');
  assert.notEqual(connectionString,process.env.DATABASE_URL,'Não execute testes no banco de produção.');
  const schema=`cadencia_v3_${randomUUID().replaceAll('-','')}`;
  const ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
  const control=new pg.Pool({connectionString,ssl,max:1});
  await control.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString,ssl,max:6,options:`-c search_path=${schema}`});
  return {pool,close:async()=>{await pool.end();try{await control.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await control.end();}}};
}
function send(actor,method,path,body={},csrf=actor.csrf){
  let req=actor.client[method](path).set('Origin',ORIGIN);
  if(csrf)req=req.set('X-CSRF-Token',csrf);
  return req.send(body);
}
function ok(response,statuses=[200,201]){
  assert.ok(statuses.includes(response.status),`HTTP ${response.status}: ${JSON.stringify(response.body)}`);
  return response.body;
}
function denied(response,statuses=[400,401,403,404,409,422]){
  assert.ok(statuses.includes(response.status),`Requisição indevida retornou HTTP ${response.status}: ${JSON.stringify(response.body)}`);
  assert.equal(typeof response.body.error,'string');
}
const bike=(power=250,durationSeconds=3600)=>({sport:'bike',durationSeconds,normalizedPowerWatts:power});
function planDocument(start,power=400){
  const custom={name:'Pedal prescrito',sport:'bike',classification:'E',notes:'',blocks:[{stage:'main',kind:'continuous',work:{value:60,unit:'min'},prescription:'power',intensity:{powerMin:power,powerMax:power}}]};
  return {schema:1,name:'Planejamento para projeção',athlete:'Atleta',start,totalWeeks:2,frequency:3,mesocycles:[{id:randomUUID(),phase:'Base',weeks:2}],weekPhases:{},schedule:Object.fromEntries([1,2].map(week=>[week,[1,3,5].map(weekday=>({id:randomUUID(),day:weekday,sport:'bike',classification:'E',custom:clone(custom)}))])),completed:false};
}

test(`Atividades realizadas, TSS e evolução de carga (${realPostgres?'PostgreSQL real':'pg-mem'})`,async t=>{
  const database=await databaseForTest();t.after(database.close);
  const {pool}=database;
  await migrate(pool);if(realPostgres)await migrate(pool);
  const config=loadConfig({NODE_ENV:'test',APP_ORIGIN:ORIGIN,ADMIN_EMAIL:'owner-v3@example.test',ADMIN_NAME:'Treinador v3',ADMIN_PASSWORD:PASSWORD});
  await bootstrapAdmin(pool,config);
  const app=await createApp({pool,config});
  const owner={client:request.agent(app)};
  const login=ok(await send(owner,'post','/api/auth/login',{email:config.adminEmail,password:PASSWORD}));
  owner.user=login.user;owner.csrf=login.csrfToken;
  const anonymous={client:request.agent(app)};
  async function register(name,role='athlete'){
    const actor={client:request.agent(app)};
    const result=ok(await send(actor,'post','/api/auth/register',{name,email:`${name}@example.test`,password:PASSWORD,role,coachingPreference:'solo'}));
    if(role==='coach')await pool.query('UPDATE users SET professional_required=FALSE WHERE id=$1',[result.user.id]);
    actor.user=result.user;actor.csrf=result.csrfToken;return actor;
  }
  const athlete=await register('linked-v3');
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[athlete.user.id]);
  const solo=await register('solo-v3');
  const stranger=await register('stranger-v3');
  const otherCoach=await register('other-coach-v3','coach');
  const history=await register('history-v3');
  const empty=await register('empty-v3');
  const code=ok(await send(owner,'post','/api/connections/codes',{name:'Atleta vinculado',email:athlete.user.email}));
  const connected=ok(await send(athlete,'post','/api/connections/redeem',{code:code.code}));
  athlete.user=connected.user;athlete.csrf=connected.csrfToken;
  const base=id=>`/api/athletes/${id}`;
  async function assess(actor,target,metric,value,offset=-60){
    return ok(await send(actor,'post',`${base(target.user.id)}/assessments`,{metric,method:'manual',value,assessedAt:day(offset),notes:'Limiar verificado em avaliação individual.'})).assessment;
  }
  async function estimate(actor,target,input,offset=-10,extra={}){
    return ok(await send(actor,'post',`${base(target.user.id)}/activities/estimate`,{performedOn:day(offset),input,...extra}));
  }
  async function create(actor,target,input,offset=-10,extra={}){
    return ok(await send(actor,'post',`${base(target.user.id)}/activities`,{name:'Atividade realizada',performedOn:day(offset),input,...extra})).activity;
  }
  async function list(actor,target,query=''){
    return ok(await actor.client.get(`${base(target.user.id)}/activities${query}`)).activities;
  }
  async function series(actor,target,from=-30,to=7,planId){
    return ok(await actor.client.get(`${base(target.user.id)}/training-load`).query({from:day(from),to:day(to),...(planId?{planId}:{})}));
  }
  const seriesDay=(result,offset)=>{const found=result.days.find(item=>item.date===day(offset));assert.ok(found,`Série deve conter ${day(offset)}.`);return found;};
  let fixedActivity,unknownActivity,publishedPlan;

  await t.test('novos limiares coexistem com métricas anteriores e mantêm prazo padrão de 12 semanas',async()=>{
    const profile=ok(await athlete.client.get(`${base(athlete.user.id)}/profile`));
    assert.deepEqual(profile.profile.reviewDays,{VDOT:84,FTP:84,CP:84,CS:84,LTP:84,LTHR:84,CSS:84});
    for(const [metric,value] of [['LTP',300],['LTHR',170],['FTP',250],['CP',350]])await assess(owner,athlete,metric,value);
    await assess(history,history,'FTP',250,-90);
    await assess(empty,empty,'FTP',250,-90);
    await assess(solo,solo,'CP',300,-90);
    await assess(solo,solo,'LTHR',170,-90);
    await assess(solo,solo,'VDOT',50,-90);
    await assess(solo,solo,'CS',4,-90);
    denied(await send(athlete,'post',`${base(athlete.user.id)}/assessments`,{metric:'LTP',method:'manual',value:280,assessedAt:day(-1),notes:'Não pode prescrever.'}),[403,404]);
    for(const [metric,value] of [['LTP',119],['LTP',1801],['LTHR',39],['LTHR',231]])denied(await send(owner,'post',`${base(athlete.user.id)}/assessments`,{metric,method:'manual',value,assessedAt:day(-1),notes:'Fora dos limites.'}),[422]);
  });

  await t.test('atleta vinculado registra o próprio treino realizado sem ganhar permissão de prescrição',async()=>{
    fixedActivity=await create(athlete,athlete,bike(200),-10,{athleteId:stranger.user.id,load:{available:true,points:9999},thresholds:{FTP:{value:1}}});
    assert.equal(fixedActivity.athleteId,athlete.user.id);assert.equal(fixedActivity.performedOn,day(-10));
    near(fixedActivity.load.points,64);assert.equal(fixedActivity.thresholds.FTP.value,250);
    assert.equal(fixedActivity.version,1);
    assert.equal(fixedActivity.load.method,'tss-power-np-v1');
    assert.equal((await list(owner,athlete))[0].id,fixedActivity.id);
    const fromCoach=await create(owner,athlete,{sport:'run',durationSeconds:1800,paceSecondsPerKm:300,distanceMeters:6000},-9);
    assert.equal(fromCoach.athleteId,athlete.user.id);
    assert.equal(fromCoach.input.distanceMeters,6000);
    denied(await send(athlete,'post','/api/plans',{athleteId:athlete.user.id,document:planDocument(day(1))}),[403,404]);
    const report=await series(athlete,athlete);
    assert.equal(report.canRecord,true);assert.equal(report.canManageBaseline,false);
  });

  await t.test('leituras e alterações ficam restritas ao atleta e ao treinador responsável',async()=>{
    for(const actor of [otherCoach,stranger]){
      denied(await actor.client.get(`${base(athlete.user.id)}/activities`),[403,404]);
      denied(await actor.client.get(`${base(athlete.user.id)}/training-load`),[403,404]);
      denied(await send(actor,'post',`${base(athlete.user.id)}/activities`,{name:'Indevida',performedOn:day(-1),input:bike()}),[403,404]);
      denied(await send(actor,'put',`${base(athlete.user.id)}/activities/${fixedActivity.id}`,{version:1,name:'Indevida',performedOn:day(-10),input:bike()}),[403,404]);
      denied(await send(actor,'delete',`${base(athlete.user.id)}/activities/${fixedActivity.id}`,{version:1}),[403,404]);
    }
    denied(await anonymous.client.get(`${base(athlete.user.id)}/activities`),[401]);
    denied(await send(owner,'post',`${base(stranger.user.id)}/activities`,{name:'Outro grupo',performedOn:day(-1),input:bike()}),[403,404]);
    assert.equal((await list(athlete,athlete)).find(a=>a.id===fixedActivity.id).version,1);
  });

  await t.test('mutações exigem CSRF e origem correta, e datas e durações inválidas são rejeitadas',async()=>{
    const path=`${base(athlete.user.id)}/activities`;
    const valid={name:'Teste de validação',performedOn:day(-1),input:bike()};
    denied(await send(athlete,'post',path,valid,null),[403]);
    denied(await athlete.client.post(path).set('Origin','https://externo.example').set('X-CSRF-Token',athlete.csrf).send(valid),[403]);
    for(const changed of [
      {performedOn:'2026-02-30'},{performedOn:day(1)},{performedOn:'30/11/2026'},
      {input:{...bike(),durationSeconds:0}},{input:{...bike(),durationSeconds:86401}},
      {input:{...bike(),distanceMeters:-1}},{input:{...bike(),distanceMeters:'6000'}},{input:{...bike(),distanceMeters:2000001}},
      {input:{...bike(),durationSeconds:'3600'}},{input:{...bike(),sport:'triathlon'}},
      {input:{sport:'run',durationSeconds:100,blocks:[{durationSeconds:90,paceSecondsPerKm:300}]}},
    ])denied(await send(athlete,'post',path,{...valid,...changed}),[422]);
    denied(await send(athlete,'put',`${path}/${fixedActivity.id}`,{...valid,version:1},null),[403]);
    denied(await send(athlete,'delete',`${path}/${fixedActivity.id}`,{version:1},null),[403]);
  });

  await t.test('corrida prioriza ritmo confiável e usa FC quando o ritmo não pode ser usado',async()=>{
    const pace=await estimate(athlete,athlete,{sport:'run',durationSeconds:3600,paceSecondsPerKm:600,averageHeartRate:170});
    near(pace.points,25);assert.equal(pace.basis,'LTP');assert.equal(pace.method,'tss-pace-estimate-v1');assert.equal(pace.estimated,true);
    const hr=await estimate(athlete,athlete,{sport:'run',durationSeconds:3600,paceSecondsPerKm:600,paceReliable:false,averageHeartRate:170});
    near(hr.points,100);assert.equal(hr.basis,'LTHR');assert.equal(hr.method,'tss-hr-estimate-v1');
    assert.ok(hr.warnings.length>0);
    const missingPace=await estimate(athlete,athlete,{sport:'run',durationSeconds:3600,averageHeartRate:170});
    near(missingPace.points,100);
    const noLtp=await estimate(solo,solo,{sport:'run',durationSeconds:3600,paceSecondsPerKm:300,averageHeartRate:170});
    assert.equal(noLtp.basis,'LTHR');near(noLtp.points,100);
    const noMeasuredThreshold=await estimate(solo,solo,{sport:'run',durationSeconds:3600,paceSecondsPerKm:300});
    assert.equal(noMeasuredThreshold.available,false,'VDOT e CS não substituem automaticamente o limiar de ritmo medido.');
  });

  await t.test('ciclismo exige FTP e prioriza NP; musculação e outras modalidades usam limiar cardíaco',async()=>{
    const np=await estimate(athlete,athlete,{...bike(200),averagePowerWatts:100});
    near(np.points,64);assert.equal(np.method,'tss-power-np-v1');assert.equal(np.estimated,false);
    const average=await estimate(athlete,athlete,{sport:'bike',durationSeconds:3600,averagePowerWatts:200});
    near(average.points,64);assert.equal(average.method,'tss-power-average-estimate-v1');assert.equal(average.estimated,true);
    const noFtp=await estimate(solo,solo,{...bike(200),averageHeartRate:170});
    assert.equal(noFtp.available,false);assert.equal(noFtp.points,null);
    for(const sport of ['strength','other']){
      const load=await estimate(athlete,athlete,{sport,durationSeconds:3600,averageHeartRate:170});
      near(load.points,100);assert.equal(load.method,'tss-hr-estimate-v1');assert.equal(load.basis,'LTHR');
    }
    const missing=await create(solo,solo,{sport:'other',durationSeconds:1800},-4);
    assert.equal(missing.load.available,false);assert.equal(missing.load.points,null);
  });

  await t.test('avaliação usada respeita a data da atividade e a carga gravada não muda retroativamente',async()=>{
    await assess(owner,athlete,'FTP',400,-5);
    const historical=await create(athlete,athlete,bike(200),-10);
    near(historical.load.points,64);assert.equal(historical.thresholds.FTP.value,250);
    await assess(owner,athlete,'FTP',300,-20);
    const records=await list(athlete,athlete);
    const stillFixed=records.find(a=>a.id===fixedActivity.id);
    near(stillFixed.load.points,64);assert.equal(stillFixed.thresholds.FTP.value,250);
    assert.equal(stillFixed.thresholds.FTP.id,fixedActivity.thresholds.FTP.id);
    const recalculated=ok(await send(athlete,'put',`${base(athlete.user.id)}/activities/${fixedActivity.id}`,{version:1,name:'Recalculado explicitamente',performedOn:day(-10),input:bike(200),load:{points:9999}})).activity;
    near(recalculated.load.points,100*(200/300)**2,0.005);assert.equal(recalculated.thresholds.FTP.value,300);assert.equal(recalculated.version,2);
    fixedActivity=recalculated;
    const beforeTests=await estimate(athlete,athlete,bike(200),-100);
    assert.equal(beforeTests.available,false);assert.equal(beforeTests.points,null);
  });

  await t.test('versões impedem sobrescrita e exclusão com estado antigo',async()=>{
    const path=`${base(athlete.user.id)}/activities/${fixedActivity.id}`;
    for(const version of [0,1.5,'2',2147483648,1e20]){
      denied(await send(owner,'put',path,{version,name:'Versão inválida',performedOn:day(-10),input:bike(100)}),[422]);
      denied(await send(owner,'delete',path,{version}),[422]);
    }
    denied(await send(owner,'put',path,{version:1,name:'Alteração obsoleta',performedOn:day(-10),input:bike(100)}),[409]);
    denied(await send(owner,'delete',path,{version:1}),[409]);
    const disposable=await create(athlete,athlete,bike(200),-8);
    const deleted=ok(await send(owner,'delete',`${base(athlete.user.id)}/activities/${disposable.id}`,{version:disposable.version}));
    assert.equal(deleted.ok,true);
    assert.ok(!(await list(athlete,athlete)).some(a=>a.id===disposable.id));
    denied(await send(athlete,'put',`${base(athlete.user.id)}/activities/${disposable.id}`,{version:disposable.version,name:'Ressuscitar',performedOn:day(-8),input:bike()}),[404,409]);
  });

  await t.test('duas edições simultâneas da mesma versão permitem apenas uma gravação',async()=>{
    const activity=await create(history,history,bike(250),-25);
    const path=`${base(history.user.id)}/activities/${activity.id}`;
    const responses=await Promise.all([200,225].map(power=>send(history,'put',path,{version:1,name:`Edição ${power}`,performedOn:day(-25),input:bike(power)})));
    assert.deepEqual(responses.map(r=>r.status).sort((a,b)=>a-b),[200,409]);
    const current=(await list(history,history)).find(a=>a.id===activity.id);
    assert.equal(current.version,2);
    ok(await send(history,'delete',path,{version:2}));
  });

  await t.test('múltiplas atividades somam no dia e a janela visual não reinicia ATL e CTL',async()=>{
    await create(history,history,bike(250),-20);
    await create(history,history,bike(250),-20);
    const wide=await series(history,history,-25,-17);
    const first=seriesDay(wide,-20),rest=seriesDay(wide,-19);
    assert.equal(first.activityCount,2);near(first.actualTss,200);near(first.tss,200);
    near(first.ctl,200/42);near(first.atl,200/7);near(first.tsb,0);
    near(rest.tss,0);near(rest.ctl,(200/42)*(41/42));near(rest.atl,(200/7)*(6/7));near(rest.tsb,200/42-200/7);
    const narrow=await series(history,history,-18,-17);
    for(const offset of [-18,-17])for(const key of ['ctl','atl','tsb'])near(seriesDay(narrow,offset)[key],seriesDay(wide,offset)[key]);
    const filtered=await list(history,history,`?from=${day(-20)}&to=${day(-20)}`);
    assert.equal(filtered.length,2);assert.ok(filtered.every(item=>item.performedOn===day(-20)));
  });

  await t.test('baseline representa fim do dia anterior e só pode ser gerida por treinador ou atleta independente',async()=>{
    const baseline={date:day(-21),ctl:40,atl:60};
    assert.deepEqual(ok(await send(history,'put',`${base(history.user.id)}/training-baseline`,baseline)).baseline,baseline);
    const result=await series(history,history,-20,-19);
    assert.equal(result.canManageBaseline,true);assert.deepEqual(result.baseline,baseline);
    const first=seriesDay(result,-20);
    near(first.tsb,-20);near(first.ctl,40+(200-40)/42);near(first.atl,60+(200-60)/7);
    denied(await send(athlete,'put',`${base(athlete.user.id)}/training-baseline`,baseline),[403,404]);
    denied(await send(otherCoach,'put',`${base(athlete.user.id)}/training-baseline`,baseline),[403,404]);
    for(const invalid of [{...baseline,date:day(1)},{...baseline,date:'2026-02-30'},{...baseline,ctl:-1},{...baseline,atl:501},{...baseline,ctl:'40'}])denied(await send(history,'put',`${base(history.user.id)}/training-baseline`,invalid),[422]);
    denied(await send(history,'put',`${base(history.user.id)}/training-baseline`,baseline,null),[403]);
  });

  await t.test('atividade sem carga calculável preserva a incerteza da série em vez de equivaler a descanso',async()=>{
    unknownActivity=await create(history,history,{sport:'other',durationSeconds:1800},-19);
    assert.equal(unknownActivity.load.available,false);
    const result=await series(history,history,-20,-17);
    const unknown=seriesDay(result,-19),following=seriesDay(result,-18);
    assert.equal(unknown.missingCount,1);assert.equal(unknown.tss,null);assert.equal(unknown.ctl,null);assert.equal(unknown.atl,null);
    assert.ok(Number.isFinite(unknown.tsb),'TSB desse dia ainda usa o estado conhecido da véspera.');
    assert.equal(following.ctl,null);assert.equal(following.atl,null);assert.equal(following.tsb,null);
    ok(await send(history,'delete',`${base(history.user.id)}/activities/${unknownActivity.id}`,{version:unknownActivity.version}));
    assert.ok(Number.isFinite(seriesDay(await series(history,history,-20,-17),-18).ctl));
  });

  await t.test('projeção usa somente o plano escolhido e o atleta vê a versão publicada',async()=>{
    publishedPlan=ok(await send(owner,'post','/api/plans',{athleteId:athlete.user.id,document:planDocument(day(-7),400)})).plan;
    publishedPlan=ok(await send(owner,'post',`/api/plans/${publishedPlan.id}/publish`,{version:publishedPlan.version})).plan;
    // Simulate an already published v2 snapshot: reading or projecting must not relabel it as TSS.
    const legacySession=publishedPlan.document.schedule['1'][0].id;
    const legacyLoad={available:true,points:73,durationMinutes:60,basis:'FTP',method:'normalized-block-load-v1',warnings:[]};
    await pool.query('UPDATE plans SET published_loads=$1 WHERE id=$2',[JSON.stringify({calculatedAt:new Date().toISOString(),metrics:{FTP:{value:250}},runBasis:'VDOT',bikeBasis:'FTP',sessions:{[legacySession]:legacyLoad}}),publishedPlan.id]);
    assert.deepEqual(ok(await athlete.client.get(`/api/plans/${publishedPlan.id}`)).plan.loads[legacySession],legacyLoad);
    const duplicate=ok(await send(owner,'post','/api/plans',{athleteId:athlete.user.id,document:planDocument(day(-7),800)})).plan;
    ok(await send(owner,'post',`/api/plans/${duplicate.id}/publish`,{version:duplicate.version}));
    const draft=clone(publishedPlan.document);
    for(const sessions of Object.values(draft.schedule))for(const session of sessions){session.custom.blocks[0].intensity={powerMin:200,powerMax:200};}
    publishedPlan=ok(await send(owner,'put',`/api/plans/${publishedPlan.id}`,{version:publishedPlan.version,document:draft})).plan;
    const actualView=await series(athlete,athlete,-7,7,publishedPlan.id);
    const coachView=await series(owner,athlete,-7,7,publishedPlan.id);
    const publishedFuture=seriesDay(actualView,2),draftFuture=seriesDay(coachView,2);
    near(publishedFuture.plannedTss,100);near(draftFuture.plannedTss,25);
    assert.equal(publishedFuture.projected,true);assert.equal(publishedFuture.activityCount,0);
    const noPlan=await series(athlete,athlete,-7,7);
    assert.ok(noPlan.days.filter(item=>item.date>TODAY).every(item=>item.plannedTss==null||item.plannedTss===0));
    const foreignPlan=ok(await send(stranger,'post','/api/plans',{athleteId:stranger.user.id,document:planDocument(day(1),250)})).plan;
    denied(await athlete.client.get(`${base(athlete.user.id)}/training-load`).query({from:day(-7),to:day(7),planId:foreignPlan.id}),[403,404]);
  });

  await t.test('treinos planejados no passado não criam atividades realizadas nem histórico observado',async()=>{
    let plan=ok(await send(empty,'post','/api/plans',{athleteId:empty.user.id,document:planDocument(day(-7),250)})).plan;
    plan=ok(await send(empty,'post',`/api/plans/${plan.id}/publish`,{version:plan.version})).plan;
    const result=await series(empty,empty,-7,7,plan.id);
    assert.deepEqual(result.activities,[]);
    for(const row of result.days.filter(item=>item.date<=TODAY)){
      assert.equal(row.activityCount,0);assert.ok(row.actualTss==null||row.actualTss===0);
      assert.equal(row.ctl,null);assert.equal(row.atl,null);
    }
    assert.ok(result.warnings.length>0,'Sem histórico realizado, a inicialização projetada precisa ser explicitada.');
  });

  await t.test('filtros de datas rejeitam intervalos inválidos e excessivos sem expor outras contas',async()=>{
    const path=`${base(athlete.user.id)}/training-load`;
    for(const query of [{from:'2026-02-30',to:TODAY},{from:day(1),to:day(-1)},{from:day(-730),to:TODAY}])denied(await athlete.client.get(path).query(query),[422]);
    const defaultRange=ok(await athlete.client.get(path));
    assert.equal(defaultRange.days[0].date,day(-89));assert.equal(defaultRange.days.at(-1).date,day(28));
    assert.ok(defaultRange.activities.every(activity=>activity.athleteId===athlete.user.id));
    assert.equal(defaultRange.athlete.id,athlete.user.id);
  });

  await t.test('diário resumido pagina atividades visíveis e conserva série, referência e detalhe',async()=>{
    const path=`${base(athlete.user.id)}/training-load`,detail=id=>`${base(athlete.user.id)}/activities/${id}`;
    const samples=Array.from({length:501},(_,i)=>({elapsedSeconds:2*i,distanceMeters:5*i,heartRate:140+i%10}));
    const detailedInput={
      sport:'run',durationSeconds:1000,distanceMeters:2500,paceSecondsPerKm:400,averageHeartRate:145,
      source:{format:'tcx',fileName:'sensor-atleta.tcx'},importWarnings:['Aviso do arquivo de teste.'],samples,
      blocks:[{kind:'work',durationSeconds:1000,distanceMeters:2500,heartRate:145}],
    };
    const sensor=await create(athlete,athlete,detailedInput,-1,{name:'Corrida com amostras de sensor'});
    const hidden=await create(athlete,athlete,detailedInput,-2,{name:'Atividade Polar particular'});
    await pool.query("UPDATE activities SET source_provider='polar',source_private=TRUE,external_id='polar-privado' WHERE id=$1",[hidden.id]);
    const rows=[athlete.user.id,day(-2),JSON.stringify(bike(200,1800)),
      JSON.stringify({available:true,points:20,method:'tss-power-np-v1'}),JSON.stringify(sensor.thresholds)];
    const placeholders=Array.from({length:50},(_,index)=>{
      const next=rows.length+1;
      rows.push(randomUUID(),`Atividade paginada ${index+1}`);
      return `($${next},$1,$1,$1,$${next+1},$2,'bike',$3,$4,$5)`;
    });
    await pool.query(`INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds)
      VALUES ${placeholders.join(',')}`,rows);
    const window={from:day(-4),to:day(7),planId:publishedPlan.id};
    const report=async(actor,page)=>ok(await actor.client.get(path).query({...window,activities:'summary',activityPage:page}));
    const [first,last,legacy]=await Promise.all([
      report(athlete,1),report(athlete,2),series(athlete,athlete,-4,7,publishedPlan.id),
    ]);
    assert.equal(first.activityPage.total,52);
    assert.equal(first.activityPage.pages,2);
    assert.equal(first.activities.length,50);
    assert.equal(last.activities.length,2);
    assert.equal(last.activityPage.page,2);
    assert.equal(legacy.activityPage,undefined);
    assert.deepEqual(first.activities.concat(last.activities).map(item=>item.id),legacy.activities.map(item=>item.id));
    assert.deepEqual(first.days,legacy.days);
    assert.deepEqual(last.days,legacy.days);
    assert.deepEqual(last.activityPage.volume,first.activityPage.volume);
    assert.deepEqual(last.activityPage,(await report(athlete,999)).activityPage);
    assert.ok(first.days.some(item=>item.projected&&item.plannedTss>0));
    for(const invalid of ['0','1.5','-1','depois'])denied(await athlete.client.get(path).query({...window,activities:'summary',activityPage:invalid}),[422]);

    const summary=first.activities.find(item=>item.id===sensor.id);
    assert.equal(summary.input.durationSeconds,detailedInput.durationSeconds);
    assert.equal(summary.input.distanceMeters,detailedInput.distanceMeters);
    assert.deepEqual(summary.input.source,{format:'tcx'});
    for(const key of ['samples','blocks','averageHeartRate','importWarnings'])assert.equal(Object.hasOwn(summary.input,key),false);
    assert.equal(Object.hasOwn(summary,'thresholds'),false);
    assert.ok(legacy.activities.find(item=>item.id===sensor.id).thresholds.LTP);
    for(const reader of [athlete,owner]){
      const {activity}=ok(await reader.client.get(detail(sensor.id)));
      assert.deepEqual(activity.input,sensor.input);
      assert.deepEqual(activity.thresholds,sensor.thresholds);
    }
    const coachReport=await report(owner,1);
    assert.equal(coachReport.activityPage.total,51);
    assert.deepEqual(coachReport.days,(await series(owner,athlete,-4,7,publishedPlan.id)).days);
    const coachDiary=coachReport.activities.concat((await report(owner,2)).activities);
    assert.equal(coachDiary.length,51);
    assert.ok(!JSON.stringify(coachDiary).includes('polar-privado'));
    assert.equal(seriesDay(coachReport,-2).activityCount,50);
    assert.equal(seriesDay(first,-2).activityCount,51);
    assert.deepEqual(ok(await athlete.client.get(detail(hidden.id))).activity.input.samples,samples);
    for(const reader of [owner,stranger])denied(await reader.client.get(detail(hidden.id)),[403,404]);
    denied(await stranger.client.get(path).query({...window,activities:'summary'}),[403,404]);
    denied(await anonymous.client.get(path).query({...window,activities:'summary'}),[401]);

    const residual=await create(athlete,athlete,detailedInput,-3,{name:'Espelho Strava sem conexão vigente'});
    await pool.query("UPDATE activities SET source_provider='strava',external_id='444444' WHERE id=$1",[residual.id]);
    const protectedReport=await report(athlete,1);
    assert.deepEqual(protectedReport.activityPage,first.activityPage);
    assert.deepEqual(protectedReport.days,first.days);
    assert.ok(!protectedReport.activities.some(item=>item.id===residual.id));
    assert.ok((await series(athlete,athlete,-4,7,publishedPlan.id)).activities.some(item=>item.id===residual.id));
    denied(await athlete.client.get(detail(residual.id)),[404]);
  });
});
