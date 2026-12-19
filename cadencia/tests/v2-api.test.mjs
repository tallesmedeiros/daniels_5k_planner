import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createMemoryPool } from './memory-database.mjs';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../server/app.mjs';
import { migrate, bootstrapAdmin } from '../server/database.mjs';
import { loadConfig } from '../server/config.mjs';

const ORIGIN = 'http://localhost:3000';
const PASSWORD = 'Senha-v2-exclusiva-para-testes!';
const realPostgres = process.env.CADENCIA_TEST_POSTGRES === '1';
const clone = value => JSON.parse(JSON.stringify(value));
const dateOffset = days => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const closeTo = (actual, expected, tolerance = 0.02) => assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, `Valor ${actual} deve ser próximo de ${expected}.`);

async function testDatabase() {
  if (!realPostgres) {
    const pool = createMemoryPool();
    return { pool, close: () => pool.end() };
  }
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString, 'Configure TEST_DATABASE_URL para um banco exclusivo de testes.');
  assert.notEqual(connectionString, process.env.DATABASE_URL, 'Não use a conexão de produção nos testes.');
  const schema = `cadencia_v2_${randomUUID().replaceAll('-', '')}`;
  const ssl = process.env.TEST_DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false;
  const control = new pg.Pool({ connectionString, ssl, max: 1 });
  await control.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString, ssl, max: 6, options: `-c search_path=${schema}` });
  return { pool, close: async () => {
    await pool.end();
    try { await control.query(`DROP SCHEMA "${schema}" CASCADE`); }
    finally { await control.end(); }
  } };
}

function send(actor, method, path, body = {}, csrf = actor.csrf) {
  let req = actor.client[method](path).set('Origin', ORIGIN);
  if (csrf) req = req.set('X-CSRF-Token', csrf);
  return req.send(body);
}
function success(response, statuses = [200, 201]) {
  assert.ok(statuses.includes(response.status), `Esperado sucesso HTTP, recebido ${response.status}: ${JSON.stringify(response.body)}`);
  return response.body;
}
function rejected(response, statuses = [400, 401, 403, 404, 409, 410, 422]) {
  assert.ok(statuses.includes(response.status), `Requisição indevida retornou ${response.status}: ${JSON.stringify(response.body)}`);
  assert.equal(typeof response.body.error, 'string');
}
function manualSession(power = 240) {
  return {
    name: 'Ciclismo contínuo', sport: 'bike', classification: 'E', notes: '',
    blocks: [{stage:'main',kind:'continuous',work:{value:60,unit:'min'},prescription:'power',intensity:{powerMin:power,powerMax:power}}],
  };
}
function planDocument(session = manualSession()) {
  const schedule = {};
  for (let week = 1; week <= 2; week++) schedule[week] = [2,4,6].map(day => ({id:randomUUID(),day,sport:session.sport,classification:session.classification,custom:clone(session)}));
  return {
    schema:1,name:'Plano v2',athlete:'Nome forjado deve ser substituído',start:'2026-11-30',
    totalWeeks:2,frequency:3,mesocycles:[{id:randomUUID(),phase:'Base',weeks:2}],
    weekPhases:{'1':'Base','2':'Threshold'},schedule,completed:false,
  };
}

const mode = realPostgres ? 'PostgreSQL real' : 'pg-mem';
test(`Cadastro, vínculo, aptidão e biblioteca v2 (${mode})`, async t => {
  const database = await testDatabase();
  const {pool} = database;
  t.after(database.close);
  await migrate(pool);
  if (realPostgres) await migrate(pool);
  const config = loadConfig({NODE_ENV:'test',APP_ORIGIN:ORIGIN,ADMIN_EMAIL:'owner-v2@example.test',ADMIN_NAME:'Treinador principal',ADMIN_PASSWORD:PASSWORD});
  await bootstrapAdmin(pool, config);
  const app = await createApp({pool,config});
  const anonymous = {client:request.agent(app)};
  const owner = {client:request.agent(app)};
  const logged = success(await send(owner,'post','/api/auth/login',{email:config.adminEmail,password:PASSWORD}));
  owner.user=logged.user;owner.csrf=logged.csrfToken;
  let solo, athlete, otherCoach, stranger, ownPlan, coachPlan, personalized;

  async function register(email, role='athlete', extra={}) {
    const actor={client:request.agent(app)};
    const body=success(await send(actor,'post','/api/auth/register',{email,name:email.split('@')[0],password:PASSWORD,role,coachingPreference:'solo',...extra}));
    if(role==='coach')await pool.query('UPDATE users SET professional_required=FALSE WHERE id=$1',[body.user.id]);
    else await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[body.user.id]);
    actor.user=body.user;actor.csrf=body.csrfToken;
    assert.equal(actor.user.role,role);
    assert.equal(typeof actor.csrf,'string');
    return actor;
  }
  async function issue(actor,email,name='Atleta convidado') {
    const body=success(await send(actor,'post','/api/connections/codes',{email,name}));
    assert.match(body.code,/^[A-Z0-9-]{12,40}$/);
    assert.ok(Date.parse(body.expiresAt)>Date.now());
    return body;
  }
  async function profile(actor,id) {
    return success(await actor.client.get(`/api/athletes/${id}/profile`));
  }
  async function assess(actor,id,metric,value,date=dateOffset(-1),notes='Ajuste justificado pelo resultado recente.') {
    return success(await send(actor,'post',`/api/athletes/${id}/assessments`,{metric,method:'manual',value,assessedAt:date,notes}));
  }

  await t.test('cadastro independente não aceita vínculo ou elevação para papéis inexistentes', async()=>{
    solo=await register('solo-v2@example.test','athlete',{coachId:owner.user.id,coach_id:owner.user.id});
    assert.equal(solo.user.coachId,null);
    assert.equal(solo.user.coachingPreference,'solo');
    const initialProfile=await profile(solo,solo.user.id);
    assert.equal(initialProfile.profile.coachId,null);
    assert.deepEqual(initialProfile.profile.reviewDays,{VDOT:84,FTP:84,CP:84,CS:84,LTP:84,LTHR:84,CSS:84},'Novas contas começam com reavaliação a cada 12 semanas para as sete métricas.');
    assert.deepEqual(initialProfile.alerts.map(alert=>alert.reviewDays),[84,84,84,84,84,84]);
    otherCoach=await register('other-coach-v2@example.test','coach',{coachId:owner.user.id});
    assert.deepEqual(success(await otherCoach.client.get('/api/athletes')).athletes,[]);
    rejected(await send(anonymous,'post','/api/auth/register',{name:'Invasor',email:'badrole@example.test',password:PASSWORD,role:'admin'}),[400,422]);
    rejected(await send(anonymous,'post','/api/auth/register',{name:'Duplicado',email:solo.user.email,password:PASSWORD,role:'athlete'}),[409]);
    const noOrigin=await anonymous.client.post('/api/auth/register').send({name:'Sem origem',email:'noorigin@example.test',password:PASSWORD,role:'athlete'});
    rejected(noOrigin,[403]);
  });

  await t.test('atleta sem treinador pode planejar para si, sem acessar outra conta', async()=>{
    ownPlan=success(await send(solo,'post','/api/plans',{athleteId:solo.user.id,document:planDocument()})).plan;
    assert.equal(ownPlan.athleteId,solo.user.id);
    assert.equal(success(await solo.client.get(`/api/plans/${ownPlan.id}`)).plan.id,ownPlan.id);
    stranger=await register('stranger-v2@example.test');
    rejected(await send(solo,'post','/api/plans',{athleteId:stranger.user.id,document:planDocument()}),[403,404]);
    rejected(await stranger.client.get(`/api/plans/${ownPlan.id}`),[403,404]);
    rejected(await otherCoach.client.get(`/api/plans/${ownPlan.id}`),[403,404]);
  });

  await t.test('código exige e-mail correspondente, uso único e aceitação explícita do atleta', async()=>{
    athlete=await register('linked-v2@example.test','athlete',{coachingPreference:'coach'});
    const invite=await issue(owner,athlete.user.email);
    const pending=success(await athlete.client.get('/api/connections'));
    assert.ok(pending.pending.some(p=>p.coachName===owner.user.name));
    assert.ok(!JSON.stringify(pending).includes(invite.code),'A conta não deve receber automaticamente o segredo de vinculação.');
    assert.equal(success(await owner.client.get('/api/athletes')).athletes.length,0);
    rejected(await send(stranger,'post','/api/connections/redeem',{code:invite.code}),[400,403,404,409,422]);
    rejected(await send(athlete,'post','/api/connections/redeem',{code:invite.code},null),[403]);
    const accepted=success(await send(athlete,'post','/api/connections/redeem',{code:invite.code}));
    athlete.user=accepted.user;athlete.csrf=accepted.csrfToken;
    assert.equal(athlete.user.coachId,owner.user.id);
    rejected(await send(athlete,'post','/api/connections/redeem',{code:invite.code}));
    assert.equal(success(await owner.client.get('/api/athletes')).athletes[0].id,athlete.user.id);
    const stored=await pool.query('SELECT code_hash FROM connection_codes WHERE email=$1',[athlete.user.email]);
    assert.ok(stored.rows.length);
    assert.ok(stored.rows.every(r=>r.code_hash!==invite.code && !r.code_hash.includes('-')));
    const connections=success(await athlete.client.get('/api/connections'));
    assert.equal(connections.coach.id,owner.user.id);
  });

  await t.test('código expirado e tentativa de trocar treinador não alteram vínculo', async()=>{
    const expiry=await issue(owner,stranger.user.email);
    await pool.query('UPDATE connection_codes SET expires_at=$1 WHERE email=$2 AND used_at IS NULL',[new Date(Date.now()-60_000),stranger.user.email]);
    rejected(await send(stranger,'post','/api/connections/redeem',{code:expiry.code}));
    assert.equal((await profile(stranger,stranger.user.id)).profile.coachId,null);
    const replacement=await send(otherCoach,'post','/api/connections/codes',{email:athlete.user.email,name:'Troca indevida'});
    if([200,201].includes(replacement.status)) rejected(await send(athlete,'post','/api/connections/redeem',{code:replacement.body.code}));
    else rejected(replacement,[403,409]);
    assert.equal((await profile(athlete,athlete.user.id)).profile.coachId,owner.user.id);
  });

  await t.test('duas aceitações simultâneas consomem o código uma única vez',{skip:!realPostgres},async()=>{
    const concurrent=await register('race-v2@example.test');
    const code=await issue(owner,concurrent.user.email);
    const responses=await Promise.all([
      send(concurrent,'post','/api/connections/redeem',{code:code.code}),
      send(concurrent,'post','/api/connections/redeem',{code:code.code}),
    ]);
    assert.equal(responses.filter(r=>[200,201].includes(r.status)).length,1);
    const failed=responses.find(r=>![200,201].includes(r.status));rejected(failed);
    const count=await pool.query('SELECT id FROM connection_codes WHERE email=$1 AND used_at IS NOT NULL',[concurrent.user.email]);
    assert.equal(count.rowCount,1);
  });

  await t.test('disponibilidade pertence ao atleta e só o treinador vinculado pode consultá-la', async()=>{
    const availability={run:[2,4,6],bike:[1,3,5],strength:[2,5]};
    success(await send(athlete,'put','/api/profile',{level:'intermediate',availability,notes:'Preferência de dias do aluno.'}));
    const own=await profile(athlete,athlete.user.id), visible=await profile(owner,athlete.user.id);
    assert.deepEqual(own.profile.availability,availability);
    assert.deepEqual(visible.profile.availability,availability);
    assert.equal(visible.profile.level,'intermediate');
    rejected(await otherCoach.client.get(`/api/athletes/${athlete.user.id}/profile`),[403,404]);
    rejected(await stranger.client.get(`/api/athletes/${athlete.user.id}/profile`),[403,404]);
    rejected(await send(athlete,'put','/api/profile',{availability:{run:[0,8],bike:[1]},level:'intermediate'}),[400,422]);
    const coachAttempt=await send(owner,'put',`/api/athletes/${athlete.user.id}/profile`,{availability:{run:[7],bike:[7],strength:[7]},level:'advanced'});
    if(![200,201].includes(coachAttempt.status))rejected(coachAttempt,[400,422]);
    assert.deepEqual((await profile(owner,athlete.user.id)).profile.availability,availability);
    rejected(await send(owner,'put','/api/profile',{availability:{run:[],bike:[],strength:[7]}}),[403]);
    assert.deepEqual((await profile(athlete,athlete.user.id)).profile.availability,availability);
    const hijack=await send(athlete,'put','/api/profile',{role:'coach',coachId:otherCoach.user.id,runBasis:'CS'});
    if(![200,201].includes(hijack.status))rejected(hijack,[400,422]);
    assert.equal((await athlete.client.get('/api/session')).body.user.role,'athlete');
    assert.equal((await profile(athlete,athlete.user.id)).profile.coachId,owner.user.id);
  });

  await t.test('corrida, ciclismo e força podem compartilhar o dia e a força tem disponibilidade independente', async()=>{
    const saved=success(await send(solo,'put','/api/profile',{availability:{run:[4,2],bike:[6,2],strength:[7,4,2]}}));
    const expected={run:[2,4],bike:[2,6],strength:[2,4,7]};
    assert.deepEqual(saved.profile.availability,expected);
    assert.deepEqual((await profile(solo,solo.user.id)).profile.availability,expected);
    const strengthOnly={run:[],bike:[],strength:[1,5]};
    success(await send(solo,'put','/api/profile',{availability:strengthOnly}));
    assert.deepEqual((await profile(solo,solo.user.id)).profile.availability,strengthOnly);
  });

  await t.test('clientes antigos preservam força informada e a ausência permanece desconhecida até ser preenchida', async()=>{
    const legacy={run:[2,4],bike:[1,5]};
    success(await send(solo,'put','/api/profile',{availability:null}));
    assert.equal((await profile(solo,solo.user.id)).profile.availability,null);
    success(await send(solo,'put','/api/profile',{availability:legacy}));
    let saved=(await profile(solo,solo.user.id)).profile.availability;
    assert.deepEqual(saved,legacy);
    assert.equal(Object.hasOwn(saved,'strength'),false,'Omissão não equivale a nenhum dia disponível.');
    success(await send(solo,'put','/api/profile',{availability:{...legacy,strength:[3,7]}}));
    const updatedLegacy={run:[6],bike:[]};
    success(await send(solo,'put','/api/profile',{availability:updatedLegacy}));
    assert.deepEqual((await profile(solo,solo.user.id)).profile.availability,{...updatedLegacy,strength:[3,7]});
    success(await send(solo,'put','/api/profile',{availability:{...legacy,strength:[]}}));
    success(await send(solo,'put','/api/profile',{availability:updatedLegacy}));
    assert.deepEqual((await profile(solo,solo.user.id)).profile.availability,{...updatedLegacy,strength:[]});
    success(await send(solo,'put','/api/profile',{availability:null}));
    assert.equal((await profile(solo,solo.user.id)).profile.availability,null);
    success(await send(solo,'put','/api/profile',{availability:legacy}));
    saved=(await profile(solo,solo.user.id)).profile.availability;
    assert.deepEqual(saved,legacy,'Limpar tudo também remove a preferência de força anteriormente informada.');
    assert.equal(Object.hasOwn(saved,'strength'),false);
  });

  await t.test('disponibilidade de força rejeita tipos, duplicatas e dias inválidos sem alterar dados salvos', async()=>{
    const availability={run:[1],bike:[1],strength:[1,3,7]};
    success(await send(solo,'put','/api/profile',{availability}));
    for(const strength of [null,'terça',3,true,{},[1,1],[0],[8],[-1],[1.5],['2'],[true],[null],[1,2,3,4,5,6,7,8]]){
      rejected(await send(solo,'put','/api/profile',{availability:{run:[],bike:[],strength}}),[422]);
    }
    assert.deepEqual((await profile(solo,solo.user.id)).profile.availability,availability);
  });

  await t.test('natação é independente, validada e preservada nas atualizações de clientes antigos', async()=>{
    const swimmer=await register('swim-availability@example.test');
    const initial={run:[1],bike:[1],swim:[1,3,7],strength:[1]};
    success(await send(swimmer,'put','/api/profile',{availability:initial}));
    assert.deepEqual((await profile(swimmer,swimmer.user.id)).profile.availability,initial);
    for(const swim of [null,'segunda',2,true,{},[1,1],[0],[8],[1.5],['2'],[null]]){
      rejected(await send(swimmer,'put','/api/profile',{availability:{run:[],bike:[],swim}}),[422]);
    }
    assert.deepEqual((await profile(swimmer,swimmer.user.id)).profile.availability,initial);
    const legacy={run:[2],bike:[4]};
    success(await send(swimmer,'put','/api/profile',{availability:legacy}));
    assert.deepEqual((await profile(swimmer,swimmer.user.id)).profile.availability,{...legacy,swim:[1,3,7],strength:[1]});
    success(await send(swimmer,'put','/api/profile',{availability:{...legacy,swim:[]}}));
    success(await send(swimmer,'put','/api/profile',{availability:legacy}));
    assert.deepEqual((await profile(swimmer,swimmer.user.id)).profile.availability,{...legacy,swim:[],strength:[1]});
    success(await send(swimmer,'put','/api/profile',{availability:null}));
    success(await send(swimmer,'put','/api/profile',{availability:legacy}));
    assert.deepEqual((await profile(swimmer,swimmer.user.id)).profile.availability,legacy);
    rejected(await send(otherCoach,'get',`/api/athletes/${swimmer.user.id}/profile`),[403,404]);
  });

  await t.test('avaliações são calculadas no servidor e mudanças manuais exigem justificativa', async()=>{
    const ftp=success(await send(owner,'post','/api/assessments/estimate',{metric:'FTP',method:'ftp20',meanPower20min:300,value:999}));
    closeTo(ftp.value,285);
    const cs=success(await send(owner,'post','/api/assessments/estimate',{metric:'CS',method:'critical',efforts:[{durationSeconds:180,distanceMeters:900},{durationSeconds:600,distanceMeters:2700}]}));
    closeTo(cs.value,1800/420);
    const cp=success(await send(owner,'post','/api/assessments/estimate',{metric:'CP',method:'critical',efforts:[{durationSeconds:180,powerWatts:400},{durationSeconds:600,powerWatts:300}]}));
    closeTo(cp.value,108000/420);
    const vdot=success(await send(owner,'post','/api/assessments/estimate',{metric:'VDOT',method:'race',raceDistanceMeters:5000,raceTimeSeconds:1200}));
    assert.ok(vdot.value>45&&vdot.value<60);
    rejected(await send(owner,'post',`/api/athletes/${athlete.user.id}/assessments`,{metric:'FTP',method:'manual',value:300,assessedAt:dateOffset(-1),notes:''}),[400,422]);
    rejected(await send(owner,'post',`/api/athletes/${athlete.user.id}/assessments`,{metric:'FTP',method:'manual',value:300,assessedAt:dateOffset(3),notes:'Data futura'}),[400,422]);
    rejected(await send(owner,'post','/api/assessments/estimate',{metric:'CS',method:'critical',efforts:[{durationSeconds:180,distanceMeters:900},{durationSeconds:180,distanceMeters:1200}]}),[400,422]);
    await assess(owner,athlete.user.id,'FTP',300);
    const saved=success(await send(owner,'post',`/api/athletes/${athlete.user.id}/assessments`,{metric:'VDOT',method:'race',raceDistanceMeters:5000,raceTimeSeconds:1200,value:99,assessedAt:dateOffset(-1),notes:'Resultado recente'}));
    closeTo(saved.assessment.value,vdot.value);
    rejected(await send(athlete,'post',`/api/athletes/${athlete.user.id}/assessments`,{metric:'FTP',method:'manual',value:350,assessedAt:dateOffset(-1),notes:'Sem autorização'}),[403,404]);
    rejected(await send(otherCoach,'post',`/api/athletes/${athlete.user.id}/assessments`,{metric:'FTP',method:'manual',value:350,assessedAt:dateOffset(-1),notes:'Outro treinador'}),[403,404]);
  });

  await t.test('datas impossíveis e configurações malformadas são rejeitadas sem alterar o perfil', async()=>{
    for (const assessedAt of ['2026-02-30','not-a-date','2026-13-01']) {
      rejected(await send(owner,'post',`/api/athletes/${athlete.user.id}/assessments`,{metric:'FTP',method:'manual',value:300,assessedAt,notes:'Data inválida.'}),[400,422]);
    }
    for (const payload of [
      {availability:{run:'terça',bike:[1]}},
      {availability:{run:[1.5],bike:[1]}},
      {level:'superhero'},
    ]) rejected(await send(athlete,'put','/api/profile',payload),[400,422]);
    rejected(await send(owner,'put',`/api/athletes/${athlete.user.id}/profile`,{reviewDays:{FTP:999999}}),[400,422]);
    const restored=await profile(owner,athlete.user.id);
    assert.deepEqual(restored.profile.availability,{run:[2,4,6],bike:[1,3,5],strength:[2,5]});
    assert.equal(restored.profile.level,'intermediate');
  });

  await t.test('histórico conserva autor e avaliação retroativa não substitui resultado mais recente', async()=>{
    const before=await profile(owner,athlete.user.id);
    const currentFtp=before.metrics.FTP;
    await assess(owner,athlete.user.id,'FTP',250,dateOffset(-100),'Avaliação anterior importada.');
    const after=await profile(owner,athlete.user.id);
    assert.equal(after.metrics.FTP.value,300);
    assert.equal(after.metrics.FTP.id,currentFtp.id);
    assert.ok(after.assessments.length>before.assessments.length);
    const imported=after.assessments.find(a=>a.metric==='FTP'&&a.value===250);
    assert.equal(imported.recordedBy,owner.user.id);
    assert.equal(imported.notes,'Avaliação anterior importada.');
    await assess(solo,solo.user.id,'FTP',200);
    assert.equal((await profile(solo,solo.user.id)).metrics.FTP.value,200);
  });

  await t.test('ajustes da mesma data e instante usam ordem de registro, não UUID aleatório', async()=>{
    const assessedAt=dateOffset(-2);
    const first=(await assess(stranger,stranger.user.id,'FTP',210,assessedAt)).assessment;
    const second=(await assess(stranger,stranger.user.id,'FTP',230,assessedAt)).assessment;
    // Force a timestamp tie and adversarial UUID order: id DESC would choose the older result.
    const olderId='ffffffff-ffff-4fff-8fff-ffffffffffff';
    const newerId='00000000-0000-4000-8000-000000000000';
    const identicalTimestamp=new Date('2026-01-01T12:00:00.000Z');
    await pool.query('UPDATE assessments SET id=$1,created_at=$2 WHERE id=$3',[olderId,identicalTimestamp,first.id]);
    await pool.query('UPDATE assessments SET id=$1,created_at=$2 WHERE id=$3',[newerId,identicalTimestamp,second.id]);
    const saved=await profile(stranger,stranger.user.id);
    assert.equal(saved.metrics.FTP.id,newerId);
    assert.equal(saved.metrics.FTP.value,230);
    const newer=saved.assessments.find(a=>a.id===newerId);
    const older=saved.assessments.find(a=>a.id===olderId);
    assert.equal(newer.assessedAt,assessedAt);
    assert.equal(newer.createdAt,older.createdAt);
    assert.ok(BigInt(newer.recordOrder)>BigInt(older.recordOrder));
  });

  await t.test('alertas usam data e prazo configurado e não vazam atletas de outros treinadores', async()=>{
    await assess(owner,athlete.user.id,'CP',260,dateOffset(-30));
    success(await send(owner,'put',`/api/athletes/${athlete.user.id}/profile`,{reviewDays:{VDOT:56,FTP:56,CP:14,CS:56},runBasis:'VDOT',bikeBasis:'FTP'}));
    const dashboard=success(await owner.client.get('/api/dashboard'));
    assert.ok(dashboard.alerts.some(a=>a.athleteId===athlete.user.id&&a.metric==='CP'&&a.status==='due'));
    assert.ok(!dashboard.alerts.some(a=>a.athleteId===solo.user.id));
    assert.ok(!success(await otherCoach.client.get('/api/dashboard')).alerts.some(a=>a.athleteId===athlete.user.id));
    rejected(await send(athlete,'put',`/api/athletes/${athlete.user.id}/profile`,{reviewDays:{FTP:365},bikeBasis:'CP'}),[403,404]);
    rejected(await send(owner,'put',`/api/athletes/${athlete.user.id}/profile`,{reviewDays:{FTP:0}}),[400,422]);
  });

  await t.test('biblioteca agrupa tipos e níveis, mantendo personalizações privadas por atleta', async()=>{
    const library=success(await owner.client.get(`/api/library?athleteId=${athlete.user.id}`));
    assert.ok(library.sessions.length>=100);
    assert.ok(library.sessions.every(s=>typeof s.type==='string'&&Array.isArray(s.levels)&&s.levels.length));
    assert.ok(new Set(library.sessions.map(s=>s.type)).size>=4);
    personalized=success(await send(owner,'post',`/api/athletes/${athlete.user.id}/library`,{name:'Pedal individual',type:'easy',levels:['intermediate'],session:manualSession()})).personalSession;
    assert.equal(personalized.athleteId,athlete.user.id);
    const visible=success(await athlete.client.get(`/api/library?athleteId=${athlete.user.id}`));
    assert.ok(visible.personalSessions.some(s=>s.id===personalized.id));
    rejected(await otherCoach.client.get(`/api/library?athleteId=${athlete.user.id}`),[403,404]);
    rejected(await stranger.client.get(`/api/library?athleteId=${athlete.user.id}`),[403,404]);
    rejected(await send(athlete,'post',`/api/athletes/${athlete.user.id}/library`,{name:'Indevido',type:'easy',levels:['beginner'],session:manualSession()}),[403,404]);
    rejected(await send(owner,'post',`/api/athletes/${athlete.user.id}/library`,{name:'Inválido',type:'invented',levels:['superhero'],session:manualSession()}),[400,422]);
  });

  await t.test('carga usa aptidão do servidor e não aceita FTP forjado no corpo da requisição', async()=>{
    const payload={session:{id:randomUUID(),sport:'bike',classification:'E',custom:manualSession()},metrics:{FTP:{value:1}},bikeBasis:'CP'};
    const load=success(await send(owner,'post',`/api/athletes/${athlete.user.id}/load`,payload));
    assert.equal(load.available,true);
    closeTo(load.points,64);
    closeTo(load.durationMinutes,60);
    const athleteLoad=success(await send(athlete,'post',`/api/athletes/${athlete.user.id}/load`,payload));
    closeTo(athleteLoad.points,64);
    rejected(await send(otherCoach,'post',`/api/athletes/${athlete.user.id}/load`,payload),[403,404]);
    const unknown=clone(payload);unknown.session.custom.blocks[0].prescription='rpe';unknown.session.custom.blocks[0].intensity={rpe:5};
    const missing=success(await send(owner,'post',`/api/athletes/${athlete.user.id}/load`,unknown));
    assert.equal(missing.available,false);
    assert.ok(missing.reason||missing.warnings?.length);
  });

  await t.test('fases semanais e sessões de múltiplos blocos sobrevivem à gravação validada', async()=>{
    const multi=manualSession();multi.name='Sessão com blocos variados';
    multi.blocks.unshift({stage:'warmup',kind:'continuous',work:{value:10,unit:'min'},prescription:'powerPct',intensity:{percentMin:50,percentMax:50,basis:'FTP'}});
    multi.blocks.push({stage:'main',kind:'interval',reps:3,work:{value:3,unit:'min'},recovery:{value:2,unit:'min'},lastRecovery:false,prescription:'powerPct',intensity:{percentMin:100,percentMax:100,basis:'FTP'}});
    multi.blocks.push({stage:'cooldown',kind:'continuous',work:{value:5,unit:'min'},prescription:'powerPct',intensity:{percentMin:40,percentMax:40,basis:'FTP'}});
    const saved=success(await send(owner,'post','/api/plans',{athleteId:athlete.user.id,document:planDocument(multi)})).plan;
    assert.equal(saved.document.weekPhases['2'],'Threshold');
    assert.equal(saved.document.schedule['1'][0].custom.blocks.length,4);
    const invalid=planDocument();invalid.weekPhases['3']='Base';
    rejected(await send(owner,'post','/api/plans',{athleteId:athlete.user.id,document:invalid}),[422]);
    const invalidPhase=planDocument();invalidPhase.weekPhases['2']='Invented';
    rejected(await send(owner,'post','/api/plans',{athleteId:athlete.user.id,document:invalidPhase}),[422]);
  });

  await t.test('publicação fixa carga e sessão, preservando o histórico após novas avaliações e modelos', async()=>{
    coachPlan=success(await send(owner,'post','/api/plans',{athleteId:athlete.user.id,document:planDocument(personalized.session)})).plan;
    coachPlan=success(await send(owner,'post',`/api/plans/${coachPlan.id}/publish`,{version:coachPlan.version})).plan;
    const first=success(await athlete.client.get(`/api/plans/${coachPlan.id}`)).plan;
    const slotId=first.document.schedule['1'][0].id;
    assert.ok(first.loads?.[slotId]);
    closeTo(first.loads[slotId].points,64);
    const captured=clone(first.loads);
    await assess(owner,athlete.user.id,'FTP',320);
    const current=success(await send(owner,'post',`/api/athletes/${athlete.user.id}/load`,{session:{sport:'bike',classification:'E',custom:manualSession()}}));
    closeTo(current.points,56.25);
    const edited=clone(personalized.session);edited.blocks[0].intensity={powerMin:200,powerMax:200};
    success(await send(owner,'put',`/api/athletes/${athlete.user.id}/library/${personalized.id}`,{name:'Modelo revisto',type:'easy',levels:['intermediate'],session:edited}));
    const unchanged=success(await athlete.client.get(`/api/plans/${coachPlan.id}`)).plan;
    assert.deepEqual(unchanged.loads,captured);
    assert.equal(unchanged.document.schedule['1'][0].custom.blocks[0].intensity.powerMin,240);
  });

  await t.test('vínculo posterior retira autoria independente sem transferir planos privados ao treinador', async()=>{
    const code=await issue(owner,solo.user.email);
    const result=success(await send(solo,'post','/api/connections/redeem',{code:code.code}));solo.user=result.user;solo.csrf=result.csrfToken;
    rejected(await send(solo,'put',`/api/plans/${ownPlan.id}`,{version:ownPlan.version,document:ownPlan.document}),[403,404]);
    rejected(await send(solo,'post',`/api/athletes/${solo.user.id}/assessments`,{metric:'FTP',method:'manual',value:300,assessedAt:dateOffset(-1),notes:'Agora deve depender do treinador.'}),[403,404]);
    rejected(await owner.client.get(`/api/plans/${ownPlan.id}`),[403,404]);
    const kept=await solo.client.get(`/api/plans/${ownPlan.id}`);
    assert.equal(kept.status,200,'O atleta deve continuar podendo consultar seu antigo plano próprio.');
  });
});
