import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { createMemoryPool } from './memory-database.mjs';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../server/app.mjs';
import { migrate, bootstrapAdmin } from '../server/database.mjs';
import { loadConfig } from '../server/config.mjs';
import { digest, hashPassword, randomToken } from '../server/security.mjs';
import { issuePasswordReset } from '../server/password-recovery.mjs';

const ORIGIN = 'http://localhost:3000';
const PASSWORD = 'Senha-exclusiva-dos-testes-2026!';
const NEW_PASSWORD = 'Outra-senha-exclusiva-dos-testes-2026!';
const clone = value => JSON.parse(JSON.stringify(value));

async function testDatabase() {
  if (process.env.CADENCIA_TEST_POSTGRES !== '1') {
    const pool = createMemoryPool();
    return { pool, close: () => pool.end() };
  }
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString, 'Configure TEST_DATABASE_URL apontando para um banco exclusivo de testes.');
  assert.notEqual(connectionString, process.env.DATABASE_URL, 'Não use a conexão de produção nos testes.');
  const schema = `cadencia_test_${randomUUID().replaceAll('-', '')}`;
  const ssl = process.env.TEST_DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false;
  const control = new pg.Pool({ connectionString, ssl, max: 1 });
  // Only this randomly named schema is created and removed. Existing schemas
  // and their tables are never migrated, truncated or dropped by this suite.
  await control.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString, ssl, max: 4, options: `-c search_path=${schema}` });
  return { pool, close: async () => {
    await pool.end();
    try { await control.query(`DROP SCHEMA "${schema}" CASCADE`); }
    finally { await control.end(); }
  } };
}

function customSession(sport = 'run') {
  return {
    name: 'Sessão manual sem observações', sport, classification: 'E',
    prescription: 'rpe', reps: 1, lastRecovery: false,
    warmup: { value: 5, unit: 'min' }, work: { value: 20, unit: 'min' },
    recovery: { value: 1, unit: 'min' }, cooldown: { value: 5, unit: 'min' },
    intensity: { rpe: 4 }, notes: '',
  };
}
function planDocument() {
  const schedule = {};
  for (let week = 1; week <= 2; week++) {
    schedule[week] = [2, 4, 6].map(day => {
      const sport = day === 4 ? 'bike' : 'run';
      return { id: randomUUID(), day, sport, classification: 'E', custom: customSession(sport) };
    });
  }
  return {
    schema: 1, name: 'Plano de teste', athlete: 'Nome recebido do cliente não é autoritativo',
    start: '2026-11-30', totalWeeks: 2, frequency: 3,
    mesocycles: [{ id: randomUUID(), phase: 'Base', weeks: 2 }], schedule, completed: false,
  };
}
function unsafe(actor, method, url, body, csrf = actor.csrf) {
  let req = actor.client[method](url).set('Origin', ORIGIN);
  if (csrf) req = req.set('X-CSRF-Token', csrf);
  return req.send(body ?? {});
}
function rejected(response, statuses = [400, 401, 403, 404, 409, 410, 422]) {
  assert.ok(statuses.includes(response.status), `Requisição indevida retornou ${response.status}: ${JSON.stringify(response.body)}`);
  assert.equal(typeof response.body.error, 'string');
}

const mode = process.env.CADENCIA_TEST_POSTGRES === '1' ? 'PostgreSQL real, esquema isolado' : 'pg-mem, integração HTTP';
test(`Autenticação, permissões e publicação (${mode})`, async t => {
  const database = await testDatabase();
  const { pool } = database;
  t.after(database.close);
  await migrate(pool);
  // pg-mem currently rejects the AST of a repeated CREATE TABLE IF NOT EXISTS.
  // Exercise migration idempotence against actual PostgreSQL, without bypassing
  // the emulator's AST coverage checks for the other queries.
  if (process.env.CADENCIA_TEST_POSTGRES === '1') await migrate(pool);
  const config = loadConfig({
    NODE_ENV: 'test', APP_ORIGIN: ORIGIN, ADMIN_EMAIL: 'coach@example.test',
    ADMIN_NAME: 'Treinador de teste', ADMIN_PASSWORD: PASSWORD, SMTP_HOST: 'smtp.example.test', SMTP_FROM: 'acesso@example.test',
  });
  assert.equal(await bootstrapAdmin(pool, config), true);
  assert.equal(await bootstrapAdmin(pool, { ...config, adminPassword: NEW_PASSWORD }), false);
  const mailbox = new EventEmitter();
  const app = await createApp({ pool, config, smtpTransport: { async sendMail(message) { mailbox.emit('message', message); } } });
  const anonymous = { client: request.agent(app) };
  const coach = { client: request.agent(app) };
  let athlete, secondCoach, secondAthlete, plan, publishedName;

  async function login(actor, email, password = PASSWORD) {
    const response = await unsafe(actor, 'post', '/api/auth/login', { email, password });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    actor.csrf = response.body.csrfToken;
    actor.user = response.body.user;
    assert.equal(typeof actor.csrf, 'string');
    assert.ok(actor.csrf.length >= 20);
    return response;
  }
  async function inviteAndAccept(owner, email, name) {
    const { token } = await deliveredAfter(unsafe(owner, 'post', '/api/invitations', { email, name }), { email,key:'invite',status:201 });
    const actor = { client: request.agent(app) };
    const accepted = await unsafe(actor, 'post', '/api/auth/accept-invite', { token, name, password: PASSWORD, role: 'coach' });
    assert.ok([200, 201].includes(accepted.status), JSON.stringify(accepted.body));
    actor.csrf = accepted.body.csrfToken;
    actor.user = accepted.body.user;
    assert.equal(actor.user.role, 'athlete', 'Um convite de atleta não pode elevar privilégios.');
    assert.equal(actor.user.emailVerified,true);
    return { actor, token };
  }

  await t.test('saúde sem dados privados e sessão anônima não permitem ler planos', async () => {
    const health = await request(app).get('/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { status: 'ok' });
    const session = await anonymous.client.get('/api/session');
    assert.equal(session.body.user, null);
    assert.equal((await anonymous.client.get('/api/plans')).status, 401);
    assert.equal((await anonymous.client.get('/api/athletes')).status, 401);
  });

  await t.test('login rejeita senha incorreta e origens externas, inclusive sem cookie', async () => {
    rejected(await unsafe(anonymous, 'post', '/api/auth/login', { email: config.adminEmail, password: 'senha-incorreta' }), [401]);
    const foreign = await anonymous.client.post('/api/auth/login').set('Origin', 'https://outro-site.example').send({ email: config.adminEmail, password: PASSWORD });
    rejected(foreign, [403]);
    const missing = await anonymous.client.post('/api/auth/login').send({ email: config.adminEmail, password: PASSWORD });
    rejected(missing, [403]);
  });

  await t.test('login autentica treinador e usa cookie HttpOnly e SameSite', async () => {
    const response = await login(coach, config.adminEmail);
    assert.equal(coach.user.role, 'coach');
    const cookies = response.headers['set-cookie'] ?? [];
    assert.ok(cookies.some(cookie => /HttpOnly/i.test(cookie) && /SameSite=Lax/i.test(cookie)));
    const session = await coach.client.get('/api/session');
    assert.equal(session.body.user.id, coach.user.id);
    assert.equal(session.body.csrfToken, coach.csrf);
    assert.match(session.headers['cache-control'] ?? '', /no-store/);
    assert.equal(session.headers['x-content-type-options'], 'nosniff');
  });

  await t.test('mutações autenticadas exigem CSRF e origem correta', async () => {
    const payload = { email: 'blocked@example.test', name: 'Bloqueado' };
    rejected(await unsafe(coach, 'post', '/api/invitations', payload, null), [403]);
    rejected(await unsafe(coach, 'post', '/api/invitations', payload, 'incorrect-token'), [403]);
    rejected(await coach.client.post('/api/invitations').set('Origin', 'https://outro-site.example').set('X-CSRF-Token', coach.csrf).send(payload), [403]);
    const users = await coach.client.get('/api/athletes');
    assert.equal(users.body.athletes.length, 0);
  });

  await t.test('convite cria atleta vinculado, impede elevação de papel e não pode ser reutilizado', async () => {
    const result = await inviteAndAccept(coach, 'athlete@example.test', 'Atleta de teste');
    athlete = result.actor;
    rejected(await unsafe(anonymous, 'post', '/api/auth/accept-invite', { token: result.token, name: 'Outro', password: PASSWORD }));
    const listed = await coach.client.get('/api/athletes');
    assert.equal(listed.body.athletes.length, 1);
    assert.equal(listed.body.athletes[0].id, athlete.user.id);
    const stored = await pool.query('SELECT coach_id, role, password_hash FROM users WHERE id=$1', [athlete.user.id]);
    assert.equal(stored.rows[0].coach_id, coach.user.id);
    assert.equal(stored.rows[0].role, 'athlete');
    assert.match(stored.rows[0].password_hash, /^scrypt\$/);
    assert.notEqual(stored.rows[0].password_hash, PASSWORD);
  });

  await t.test('convites expirados são rejeitados', async () => {
    const email='expired@example.test';
    const { token } = await deliveredAfter(unsafe(coach, 'post', '/api/invitations', { email, name:'Convite expirado' }), { email,key:'invite',status:201 });
    await pool.query('UPDATE invitations SET expires_at=$1 WHERE token_hash=$2', [new Date(Date.now() - 60_000), digest(token)]);
    rejected(await unsafe(anonymous, 'post', '/api/auth/accept-invite', { token, name: 'Expirado', password: PASSWORD }));
  });

  await t.test('convite antigo entregue ao treinador não prova a posse do e-mail', async () => {
    const legacy=randomToken();
    await pool.query('INSERT INTO invitations(token_hash,coach_id,email,name,expires_at) VALUES($1,$2,$3,$4,$5)',
      [digest(legacy),coach.user.id,'legacy@example.test','Convite antigo',new Date(Date.now()+60_000)]);
    rejected(await unsafe(anonymous, 'post', '/api/auth/accept-invite', { token:legacy,name:'Convite antigo',password:PASSWORD }),[400]);
  });

  await t.test('rascunho é persistido e não é disponibilizado ao atleta', async () => {
    const created = await unsafe(coach, 'post', '/api/plans', { athleteId: athlete.user.id, document: planDocument() });
    assert.ok([200, 201].includes(created.status), JSON.stringify(created.body));
    plan = created.body.plan;
    assert.equal(plan.status, 'draft');
    assert.equal(plan.document.athlete, athlete.user.name);
    assert.equal(plan.document.schedule[1][0].custom.notes, '');
    assert.equal((await coach.client.get(`/api/plans/${plan.id}`)).body.plan.document.name, plan.document.name);
    assert.deepEqual((await athlete.client.get('/api/plans')).body.plans, []);
    rejected(await athlete.client.get(`/api/plans/${plan.id}`), [403, 404]);
  });

  await t.test('aluno não pode criar, alterar, publicar, retirar ou convidar, mesmo chamando API diretamente', async () => {
    for (const [method, url, payload] of [
      ['post', '/api/plans', { athleteId: athlete.user.id, document: planDocument() }],
      ['put', `/api/plans/${plan.id}`, { version: plan.version, document: planDocument() }],
      ['post', `/api/plans/${plan.id}/publish`, { version: plan.version }],
      ['post', `/api/plans/${plan.id}/unpublish`, { version: plan.version }],
      ['post', '/api/invitations', { email: 'unauthorized@example.test', name: 'Sem permissão' }],
      ['post', `/api/athletes/${athlete.user.id}/request-password-reset`, {}],
    ]) rejected(await unsafe(athlete, method, url, payload), [403]);
  });

  await t.test('publicação disponibiliza snapshot validado e lista somente os planos atribuídos', async () => {
    const result = await unsafe(coach, 'post', `/api/plans/${plan.id}/publish`, { version: plan.version });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    plan = result.body.plan;
    publishedName = plan.document.name;
    assert.equal(plan.status, 'published');
    const visible = await athlete.client.get(`/api/plans/${plan.id}`);
    assert.equal(visible.status, 200);
    assert.equal(visible.body.plan.document.name, publishedName);
    assert.equal(visible.body.plan.document.completed, true);
    assert.equal((await athlete.client.get('/api/plans')).body.plans.length, 1);
  });

  await t.test('editar rascunho não altera plano publicado e conflito 409 preserva edição mais recente', async () => {
    const oldVersion = plan.version;
    const changed = clone(plan.document);
    changed.name = 'Alteração ainda não publicada';
    const result = await unsafe(coach, 'put', `/api/plans/${plan.id}`, { version: oldVersion, document: changed });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    plan = result.body.plan;
    assert.equal(plan.status, 'changes');
    assert.ok(plan.version > oldVersion);
    assert.equal((await athlete.client.get(`/api/plans/${plan.id}`)).body.plan.document.name, publishedName);
    rejected(await unsafe(coach, 'put', `/api/plans/${plan.id}`, { version: oldVersion, document: { ...changed, name: 'Sobrescrita obsoleta' } }), [409]);
    rejected(await unsafe(coach, 'post', `/api/plans/${plan.id}/publish`, { version: oldVersion }), [409]);
    assert.equal((await coach.client.get(`/api/plans/${plan.id}`)).body.plan.document.name, changed.name);
  });

  await t.test('servidor impede menos de duas semanas e rejeita referências e blocos inválidos', async () => {
    const mutations = [
      p => { p.totalWeeks = 1; },
      p => { p.schema = 99; },
      p => { p.frequency = 2; },
      p => { p.schedule[1][0].custom.work.value = -1; },
      p => { p.schedule[1][0].custom.reps = 1.5; },
      p => { delete p.schedule[1][0].custom; p.schedule[1][0].templateId = 'unknown-template'; },
      p => { p.schedule[1][0].id = p.mesocycles[0].id; },
      p => { p.schedule[1][0].custom.sport = 'bike'; },
      p => { p.schedule[1][1].time = '25:00'; },
      p => { p.mesocycles[0].weeks = 3; },
      p => { p.name = 'x'.repeat(101); },
    ];
    for (const mutate of mutations) {
      const document = planDocument(); mutate(document);
      rejected(await unsafe(coach, 'post', '/api/plans', { athleteId: athlete.user.id, document }), [422]);
    }
  });

  await t.test('rascunho incompleto pode ser salvo mas publicar exige três sessões em cada semana', async () => {
    const document = planDocument(); document.schedule[2] = [];
    const created = await unsafe(coach, 'post', '/api/plans', { athleteId: athlete.user.id, document });
    assert.ok([200, 201].includes(created.status), JSON.stringify(created.body));
    const draft = created.body.plan;
    rejected(await unsafe(coach, 'post', `/api/plans/${draft.id}/publish`, { version: draft.version }), [422]);
    rejected(await athlete.client.get(`/api/plans/${draft.id}`), [403, 404]);
  });

  await t.test('outro treinador e seus atletas não conseguem acessar nem alterar registros alheios', async () => {
    const id = randomUUID();
    await pool.query('INSERT INTO users(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)', [id, 'second-coach@example.test', 'Outro treinador', await hashPassword(PASSWORD), 'coach']);
    secondCoach = { client: request.agent(app) };
    await login(secondCoach, 'second-coach@example.test');
    secondAthlete = (await inviteAndAccept(secondCoach, 'second-athlete@example.test', 'Outro atleta')).actor;
    assert.deepEqual((await secondCoach.client.get('/api/plans')).body.plans, []);
    assert.deepEqual((await secondAthlete.client.get('/api/plans')).body.plans, []);
    for (const actor of [secondCoach, secondAthlete]) rejected(await actor.client.get(`/api/plans/${plan.id}`), [403, 404]);
    rejected(await unsafe(secondCoach, 'put', `/api/plans/${plan.id}`, { version: plan.version, document: planDocument() }), [403, 404]);
    rejected(await unsafe(secondCoach, 'post', `/api/plans/${plan.id}/publish`, { version: plan.version }), [403, 404]);
    rejected(await unsafe(secondCoach, 'post', `/api/athletes/${athlete.user.id}/request-password-reset`, {}), [403, 404]);
    rejected(await unsafe(coach, 'post', '/api/plans', { athleteId: secondAthlete.user.id, document: planDocument() }), [403, 404]);
    assert.deepEqual((await coach.client.get('/api/athletes')).body.athletes.map(a => a.id), [athlete.user.id]);
  });

  await t.test('republicar atualiza snapshot e retirar publicação preserva histórico sem expor rascunho', async () => {
    const result = await unsafe(coach, 'post', `/api/plans/${plan.id}/publish`, { version: plan.version });
    assert.equal(result.status, 200); plan = result.body.plan;
    assert.equal((await athlete.client.get(`/api/plans/${plan.id}`)).body.plan.document.name, 'Alteração ainda não publicada');
    const removed = await unsafe(coach, 'post', `/api/plans/${plan.id}/unpublish`, { version: plan.version });
    assert.equal(removed.status, 200); plan = removed.body.plan;
    assert.equal(plan.status, 'draft');
    const historic = await athlete.client.get(`/api/plans/${plan.id}`);
    assert.equal(historic.status, 200);
    assert.equal(historic.body.plan.status, 'history');
    assert.equal(historic.body.plan.canEdit, false);
    assert.equal(historic.body.plan.hasPublished, false);
    assert.equal(historic.body.plan.hasExecutionHistory, true);
    assert.equal(historic.body.plan.document.name, 'Alteração ainda não publicada');
    assert.equal((await athlete.client.get('/api/plans')).body.plans[0].status, 'history');
    assert.equal((await coach.client.get(`/api/plans/${plan.id}`)).status, 200);
  });

  async function deliveredAfter(response, {email=athlete.user.email,key='reset',status=200}={}) {
    const [httpResponse,[message]] = await Promise.all([response,once(mailbox,'message',{signal:AbortSignal.timeout(3000)})]);
    assert.equal(httpResponse.status, status, JSON.stringify(httpResponse.body));
    assert.equal(message.to, email);
    const token = new URL(message.text.split('\n').find(line => line.startsWith(ORIGIN))).searchParams.get(key);
    assert.ok(token);
    assert.ok(!JSON.stringify(httpResponse.body).includes(token));
    assert.doesNotMatch(JSON.stringify(httpResponse.body), /reset=|invite=|verify-email=|"url"|"token"|expiresAt/);
    return { response:httpResponse, token };
  }

  await t.test('recuperação do titular responde de modo neutro e entrega instruções apenas por e-mail', async () => {
    const { response:known } = await deliveredAfter(unsafe(anonymous, 'post', '/api/auth/forgot-password', { email: athlete.user.email }));
    const unknown = await unsafe(anonymous, 'post', '/api/auth/forgot-password', { email: 'missing@example.test' });
    assert.equal(known.status, 200); assert.equal(unknown.status, 200);
    assert.deepEqual(known.body, unknown.body);
  });

  await t.test('a posse da caixa postal libera pendências e novos vínculos; o uso independente já funciona', async () => {
    const requestProof='/api/auth/request-email-verification', confirmProof='/api/auth/confirm-email';
    async function newAthlete(email) {
      const actor={client:request.agent(app)};
      const response=await unsafe(actor,'post','/api/auth/register',{role:'athlete',name:'Atleta de verificação',email,password:PASSWORD});
      assert.equal(response.status,201,JSON.stringify(response.body));
      actor.user=response.body.user;actor.csrf=response.body.csrfToken;
      return actor;
    }
    const email='proof-owner@example.test';
    const owner=await newAthlete(email), another=await newAthlete('proof-second@example.test');
    assert.equal(owner.user.emailVerified,false);
    const code=(await unsafe(coach,'post','/api/connections/codes',{name:owner.user.name,email})).body.code;
    assert.ok(code);
    assert.deepEqual((await owner.client.get('/api/connections')).body.pending,[]);
    rejected(await unsafe(owner,'post','/api/connections/redeem',{code}),[403]);
    assert.equal((await unsafe(owner,'post','/api/plans',{athleteId:owner.user.id,document:planDocument()})).status,201);

    rejected(await unsafe(owner,'post',requestProof,{email:'redirect@example.test'},'csrf-inválido'),[403]);
    const sendProof=()=>deliveredAfter(unsafe(owner,'post',requestProof,{email:'redirect@example.test'}),{email,key:'verify-email'});
    const {token:expired}=await sendProof();
    await pool.query('UPDATE email_verifications SET expires_at=$1 WHERE token_hash=$2',[new Date(Date.now()-60_000),digest(expired)]);
    rejected(await unsafe(owner,'post',confirmProof,{token:expired}),[400]);
    const {token}=await sendProof();
    rejected(await unsafe(another,'post',confirmProof,{token}),[400]);
    rejected(await unsafe(anonymous,'post',confirmProof,{token}),[401]);
    assert.equal((await owner.client.get('/api/session')).body.user.emailVerified,false);
    assert.deepEqual((await unsafe(owner,'post',confirmProof,{token})).body,{ok:true,emailVerified:true});
    rejected(await unsafe(owner,'post',confirmProof,{token}),[400]);
    assert.equal((await owner.client.get('/api/session')).body.user.emailVerified,true);
    const connections=(await owner.client.get('/api/connections')).body;
    assert.equal(connections.pending.length,1);
    assert.equal(connections.pending[0].coachName,coach.user.name);
    const result=await unsafe(owner,'post','/api/connections/redeem',{code});
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(result.body.user.emailVerified,true);
    assert.equal(result.body.user.coachId,coach.user.id);
  });

  await t.test('treinador pede envio ao endereço cadastrado e a rota antiga fica indisponível', async () => {
    const route = `/api/athletes/${athlete.user.id}/request-password-reset`;
    rejected(await unsafe(coach, 'post', `/api/athletes/${athlete.user.id}/reset-link`, {}), [404]);
    rejected(await unsafe(coach, 'post', route, {}, 'missing-token'), [403]);
    rejected(await coach.client.post(route).set('Origin', 'http://example.test').set('X-CSRF-Token', coach.csrf).send({}), [403]);
    const { response } = await deliveredAfter(unsafe(coach, 'post', route, { email:'nao-e-o-titular@example.test' }));
    assert.deepEqual(response.body, { ok:true, message:'As instruções de recuperação foram enviadas ao e-mail cadastrado do atleta.' });
  });

  await t.test('instalação sem SMTP indica o suporte e conserva os tokens existentes', async () => {
    const noMailApp = await createApp({ pool, config:{ ...config,smtp:null } });
    const noMailCoach = { client:request.agent(noMailApp) };
    await login(noMailCoach, config.adminEmail);
    const before = await pool.query('SELECT token_hash FROM password_resets WHERE user_id=$1',[athlete.user.id]);
    const response = await unsafe(noMailCoach, 'post', `/api/athletes/${athlete.user.id}/request-password-reset`, {});
    rejected(response, [503]);
    assert.match(response.body.error, /suporte da instalação/);
    assert.deepEqual(Object.keys(response.body), ['error']);
    const noMailAnonymous = { client:request.agent(noMailApp) };
    const self = await unsafe(noMailAnonymous, 'post', '/api/auth/forgot-password',{email:athlete.user.email});
    assert.equal(self.status, 200);
    assert.match(self.body.message, /suporte da instalação/);
    const after = await pool.query('SELECT token_hash FROM password_resets WHERE user_id=$1',[athlete.user.id]);
    assert.deepEqual(after.rows, before.rows);

    const noMailAthlete = {client:request.agent(noMailApp)};
    const enrolled=await unsafe(noMailAthlete,'post','/api/auth/register',{role:'athlete',name:'Atleta sem SMTP',email:'solo-no-mail@example.test',password:PASSWORD});
    assert.equal(enrolled.status,201);
    noMailAthlete.csrf=enrolled.body.csrfToken;
    const proof=await unsafe(noMailAthlete,'post','/api/auth/request-email-verification',{});
    rejected(proof,[503]);
    assert.match(proof.body.error,/suporte da instalação/);
    assert.equal((await noMailAthlete.client.get('/api/plans')).status,200);
  });

  await t.test('token legado sem canal de entrega fica inoperante e seu registro permanece', async () => {
    const legacy = randomToken();
    await pool.query('INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES($1,$2,$3)',[digest(legacy),athlete.user.id,new Date(Date.now()+60_000)]);
    rejected(await unsafe(anonymous, 'post', '/api/auth/reset-password', { token:legacy, password:NEW_PASSWORD }), [400]);
    const { rows:[stored] } = await pool.query('SELECT used_at,delivery_method FROM password_resets WHERE token_hash=$1',[digest(legacy)]);
    assert.deepEqual(stored, { used_at:null, delivery_method:null });
  });

  await t.test('link de recuperação tem expiração, uso único e revoga sessões antigas', async () => {
    const route = `/api/athletes/${athlete.user.id}/request-password-reset`;
    const { token:expiredToken } = await deliveredAfter(unsafe(coach, 'post', route, {}));
    await pool.query('UPDATE password_resets SET expires_at=$1 WHERE token_hash=$2', [new Date(Date.now() - 60_000), digest(expiredToken)]);
    rejected(await unsafe(anonymous, 'post', '/api/auth/reset-password', { token: expiredToken, password: NEW_PASSWORD }));
    const { token } = await deliveredAfter(unsafe(coach, 'post', route, {}));
    rejected(await unsafe(anonymous, 'post', '/api/auth/reset-password', { token, password: 'short' }), [422]);
    const changed = await unsafe(anonymous, 'post', '/api/auth/reset-password', { token, password: NEW_PASSWORD });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assert.equal((await athlete.client.get('/api/session')).body.user, null);
    rejected(await unsafe(anonymous, 'post', '/api/auth/reset-password', { token, password: PASSWORD }));
    rejected(await unsafe(anonymous, 'post', '/api/auth/login', { email: athlete.user.email, password: PASSWORD }), [401]);
    await login(athlete, athlete.user.email, NEW_PASSWORD);
  });

  await t.test('redefinições simultâneas para uma conta aceitam apenas um token', { skip:process.env.CADENCIA_TEST_POSTGRES !== '1' }, async () => {
    const [first,second] = await Promise.all(Array.from({length:2},()=>issuePasswordReset(pool,{
      origin:ORIGIN,userId:athlete.user.id,deliveryMethod:'support_operator',
    })));
    const results = await Promise.all([first,second].map(url=>unsafe(anonymous, 'post', '/api/auth/reset-password', {
      token:new URL(url).searchParams.get('reset'),password:NEW_PASSWORD,
    })));
    assert.deepEqual(results.map(result=>result.status).sort(),[200,400]);
    await login(athlete, athlete.user.email, NEW_PASSWORD);
  });

  await t.test('troca de senha exige a senha atual e encerra sessões anteriores', async () => {
    rejected(await unsafe(athlete, 'post', '/api/auth/change-password', { currentPassword: PASSWORD, password: PASSWORD }), [401, 422]);
    const result = await unsafe(athlete, 'post', '/api/auth/change-password', { currentPassword: NEW_PASSWORD, password: PASSWORD });
    assert.equal(result.status, 200);
    assert.equal((await athlete.client.get('/api/session')).body.user, null);
    await login(athlete, athlete.user.email);
  });

  await t.test('logout invalida sessão no servidor', async () => {
    assert.equal((await unsafe(athlete, 'post', '/api/auth/logout')).status, 200);
    assert.equal((await athlete.client.get('/api/session')).body.user, null);
    assert.equal((await athlete.client.get('/api/plans')).status, 401);
  });

  await t.test('sessões expiradas não autenticam requisições', async () => {
    await pool.query('UPDATE sessions SET expires_at=$1 WHERE user_id=$2', [new Date(Date.now() - 60_000), secondCoach.user.id]);
    assert.equal((await secondCoach.client.get('/api/session')).body.user, null);
    assert.equal((await secondCoach.client.get('/api/plans')).status, 401);
  });

  await t.test('tentativas repetidas de login são limitadas e contador fica no banco', async () => {
    await pool.query('DELETE FROM rate_limits');
    let limited = false;
    for (let attempt = 0; attempt < 35; attempt++) {
      const response = await unsafe(anonymous, 'post', '/api/auth/login', { email: 'rate-limit@example.test', password: 'invalid-password' });
      if (response.status === 429) { limited = true; break; }
      assert.equal(response.status, 401);
    }
    assert.equal(limited, true, 'O limite deve interromper tentativas repetidas.');
    assert.ok((await pool.query('SELECT key FROM rate_limits')).rowCount > 0);
  });
});
