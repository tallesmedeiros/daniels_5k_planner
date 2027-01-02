import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import pg from 'pg';
import { createMemoryPool } from './memory-database.mjs';
import { migrate } from '../server/database.mjs';
import { installIntervals, DAILY_CALLS, WEBHOOK_PATH } from '../server/intervals.mjs';
import { pkceChallenge } from '../server/intervals-client.mjs';
import { decryptToken } from '../server/strava-client.mjs';
import { clearCoachSharing } from '../server/athlete-connections.mjs';

const ORIGIN = 'http://localhost:3000', real = process.env.CADENCIA_TEST_POSTGRES === '1';
const KEY = 'ef'.repeat(32);
const WEBHOOK_SECRET = 'webhook-secret-for-tests';
let clock = new Date('2026-03-15T15:00:00Z'); // 2026-03-15 in São Paulo

async function database() {
  if (!real) { const pool = createMemoryPool(); return { pool, close: () => pool.end() }; }
  const connectionString = process.env.TEST_DATABASE_URL; assert.ok(connectionString); assert.notEqual(connectionString, process.env.DATABASE_URL);
  const schema = 'intervals_' + randomUUID().replaceAll('-', ''), ssl = process.env.TEST_DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false;
  const control = new pg.Pool({ connectionString, ssl, max: 1 }); await control.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString, ssl, max: 8, options: '-c search_path=' + schema });
  return { pool, close: async () => { await pool.end(); try { await control.query(`DROP SCHEMA "${schema}" CASCADE`); } finally { await control.end(); } } };
}

/**
 * intervals.icu stand-in. Each authorization code yields one token of one
 * account with the scopes the athlete granted; the exchange enforces PKCE like
 * the real server (the verifier must match the challenge sent for that state).
 */
const FULL = ['ACTIVITY:READ', 'WELLNESS:READ', 'SETTINGS:READ'];
function fakeClient() {
  const calls = [], challenges = new Map();
  const accounts = { 'oauth-token-a': 'i1001', 'oauth-token-b': 'i2002', 'oauth-token-a2': 'i1001', 'oauth-token-p': 'i4004' };
  const codes = {
    'code-a': ['oauth-token-a', FULL], 'code-b': ['oauth-token-b', ['ACTIVITY:READ', 'WELLNESS:READ']],
    'code-a2': ['oauth-token-a2', FULL], 'code-partial': ['oauth-token-p', ['ACTIVITY:READ']],
  };
  const wellness = [
    { id: '2026-03-10', ctl: 52.4, atl: 61.9, rampRate: 3.1, hrv: 68, restingHR: 48, sleepSecs: 27000, sleepScore: 81, steps: 9000 },
    { id: '2026-03-11', ctl: 53.0, atl: 64.2, rampRate: 3.4, hrv: 61, restingHR: 50 },
    { id: '2026-03-12', ctl: 52.1, atl: 57.0, hrv: 9999, restingHR: 47 }, // implausible HRV is dropped, the day stays
    { id: '2026-03-13' }, // nothing reported
    { id: 'not-a-date', ctl: 10 },
  ];
  const activities = [
    { id: 'a1', start_date_local: '2026-03-10T07:00:00', type: 'Run', name: 'Rodagem', moving_time: 3000, distance: 10000, total_elevation_gain: 85, icu_training_load: 62, icu_intensity: 78.2, average_heartrate: 148, max_heartrate: 171, calories: 640 },
    { id: 'a2', start_date_local: '2026-03-11T06:30:00', type: 'Ride', name: 'Giro', moving_time: 5400, icu_training_load: 95 },
    { id: 'a3', start_date_local: '2026-03-11T18:00:00', type: 'Run', source: 'STRAVA' }, // Strava stub, fields withheld
  ];
  return {
    calls, wellnessData: wellness, activityData: activities, failNext: null, failDisconnect: null,
    authorizationUrl(state, { codeChallenge, redirectUri }) {
      challenges.set(state, codeChallenge);
      return 'https://intervals.icu/oauth/authorize?' + new URLSearchParams({ state, code_challenge: codeChallenge, code_challenge_method: 'S256', redirect_uri: redirectUri });
    },
    async exchange(code, { codeVerifier, redirectUri }) {
      calls.push(['exchange', code, redirectUri]);
      if (![...challenges.values()].includes(pkceChallenge(codeVerifier))) throw Object.assign(Error('PKCE inválido'), { status: 502 });
      const [accessToken, scopes] = codes[code] || [];
      if (!accessToken) throw Object.assign(Error('código inválido'), { status: 502 });
      return { accessToken, athleteId: accounts[accessToken], athleteName: 'Conta ' + accessToken.slice(-1).toUpperCase(), scopes };
    },
    async athlete(auth) { calls.push(['athlete', auth.secret]); return { id: accounts[auth.secret] }; },
    async wellness(auth, oldest, newest) {
      calls.push(['wellness', auth.secret, oldest, newest]);
      if (this.failNext) { const error = this.failNext; this.failNext = null; throw error; }
      return this.wellnessData;
    },
    async activities(auth, oldest, newest) {
      calls.push(['activities', auth.secret, oldest, newest]);
      if (this.failNext) { const error = this.failNext; this.failNext = null; throw error; }
      return this.activityData;
    },
    async sportSettings(auth) { calls.push(['settings', auth.secret]); return [{ types: ['Run'], lthr: 171, threshold_pace: 1000 / 250 }, { types: ['Ride'], ftp: 240 }]; },
    async disconnect(auth) { calls.push(['disconnect', auth.secret]); if (this.failDisconnect) throw this.failDisconnect; },
  };
}

test('intervals.icu v1: OAuth com PKCE, fila, webhooks, privacidade e condição inicial (' + (real ? 'PostgreSQL' : 'pg-mem') + ')', async t => {
  const db = await database(); t.after(db.close); const { pool } = db; await migrate(pool);
  const ids = { coach: randomUUID(), coach2: randomUUID(), a: randomUUID(), b: randomUUID(), solo: randomUUID(), p: randomUUID() };
  for (const label of ['coach', 'coach2']) await pool.query('INSERT INTO users(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)', [ids[label], label + '@test.invalid', label, 'x', 'coach']);
  for (const label of ['a', 'b']) await pool.query('INSERT INTO users(id,email,name,password_hash,role,coach_id) VALUES($1,$2,$3,$4,$5,$6)', [ids[label], label + '@test.invalid', label, 'x', 'athlete', ids.coach]);
  for (const label of ['solo', 'p']) await pool.query('INSERT INTO users(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)', [ids[label], label + '@test.invalid', label, 'x', 'athlete']);
  for (const [label, id] of Object.entries(ids)) await pool.query('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,$4)', ['session-' + label, id, 'csrf', new Date(Date.now() + 3600000)]);

  const config = { origin: ORIGIN, production: false, intervals: { enabled: true, clientId: 'cadencia', clientSecret: 'secret-value', tokenKey: KEY, webhookSecret: WEBHOOK_SECRET, syncEnabled: true } };
  const client = fakeClient();
  const v2 = {
    async authorizeAthlete(req, id, { write = false } = {}) {
      const user = (await pool.query('SELECT * FROM users WHERE id=$1', [id])).rows[0];
      if (!user || user.role !== 'athlete') throw Object.assign(Error('Atleta não encontrado.'), { status: 404 });
      if (req.user.id === user.id) { if (write && user.coach_id) throw Object.assign(Error('Gerido pelo treinador.'), { status: 403 }); return user; }
      if (req.user.role === 'coach' && user.coach_id === req.user.id) return user;
      throw Object.assign(Error('Atleta não encontrado.'), { status: 404 });
    },
    async mergeProfile(id, patch) {
      const current = (await pool.query('SELECT profile FROM users WHERE id=$1', [id])).rows[0].profile || {};
      await pool.query('UPDATE users SET profile=$1 WHERE id=$2', [JSON.stringify({ ...current, ...patch }), id]);
    },
  };
  const app = express(); app.use(express.json());
  app.use((req, _res, next) => {
    const label = req.headers['x-test-user'];
    if (ids[label]) { req.user = { id: ids[label], role: label.startsWith('coach') ? 'coach' : 'athlete' }; req.session = { token_hash: 'session-' + label, csrf_token: 'csrf' }; }
    next();
  });
  const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const authenticated = (req, _res, next) => (req.user ? next() : next(Object.assign(Error('Login'), { status: 401 })));
  const csrf = (req, _res, next) => (req.headers['x-csrf-token'] === 'csrf' && req.headers.origin === ORIGIN ? next() : next(Object.assign(Error('CSRF'), { status: 403 })));
  const { jobs } = installIntervals(app, { pool, config, client, v2, asyncRoute, authenticated, csrf, limit: () => (_req, _res, next) => next(), now: () => clock });
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const send = (method, path, user = 'a', body = {}) => request(app)[method](path).set('X-Test-User', user).set('Origin', ORIGIN).set('X-CSRF-Token', 'csrf').send(body);
  const read = (path, user = 'a') => request(app).get(path).set('X-Test-User', user);
  const statusOf = async user => (await read('/api/integrations/intervals', user)).body;
  const count = async (table, id) => Number((await pool.query(`SELECT COUNT(*) AS c FROM ${table} WHERE athlete_id=$1`, [id])).rows[0].c);
  const jobsOf = async id => (await pool.query('SELECT kind,status,payload,run_after,attempts FROM intervals_jobs WHERE athlete_id=$1 ORDER BY created_at', [id])).rows;
  const callsSince = mark => client.calls.slice(mark);
  const pendingJob = async id => {
    const rows = (await pool.query("SELECT id FROM intervals_jobs WHERE athlete_id=$1 AND status='pending'", [id])).rows;
    assert.equal(rows.length, 1);
    return rows[0].id;
  };
  const jobById = async id => (await pool.query('SELECT status,run_after,attempts FROM intervals_jobs WHERE id=$1', [id])).rows[0];
  /** Starts the flow: returns the state and the authorization URL Cadencia sent the athlete to. */
  async function start(user, body = { consent: true, shareWithCoach: false, months: 3 }) {
    const connect = await send('post', '/api/integrations/intervals/connect', user, body);
    assert.equal(connect.status, 200, JSON.stringify(connect.body));
    const url = new URL(connect.body.authorizationUrl);
    return { url, state: url.searchParams.get('state') };
  }
  const callback = (user, query) => request(app).get('/api/integrations/intervals/callback?' + new URLSearchParams(query)).set('X-Test-User', user);
  async function authorize(user, code, body) {
    const { state } = await start(user, body);
    return callback(user, { code, state });
  }
  const webhook = (body, headers = {}) => request(app).post(WEBHOOK_PATH).set(headers).send(body);

  await t.test('somente o atleta gerencia; consentimento e janela explícitos; não há chave pessoal', async () => {
    assert.equal((await request(app).get('/api/integrations/intervals')).status, 401);
    assert.equal((await read('/api/integrations/intervals', 'coach')).status, 403);
    assert.equal((await request(app).post('/api/integrations/intervals/connect').send({})).status, 401, 'iniciar exige atleta autenticado');
    const status = await statusOf('a');
    assert.equal(status.available, true);
    assert.equal(status.setupProblem, null);
    assert.equal(status.connected, false);
    assert.deepEqual(status.privacy, { url: ORIGIN + '/privacidade', contact: null }, 'a política servida pelo Cadencia é o padrão');
    assert.equal((await send('post', '/api/integrations/intervals/connect', 'a', { consent: true })).status, 422);
    assert.equal((await send('post', '/api/integrations/intervals/connect', 'a', { consent: true, shareWithCoach: false, months: 7 })).status, 422);
    assert.equal((await request(app).post('/api/integrations/intervals/connect').set('X-Test-User', 'a').send({ consent: true, shareWithCoach: false })).status, 403);
    assert.equal((await send('post', '/api/integrations/intervals/api-key', 'a', { apiKey: 'personalkeya1' })).status, 404, 'a rota da chave pessoal não existe');
  });

  await t.test('início: state aleatório e ligado ao atleta; PKCE guardado só no servidor, cifrado', async () => {
    const first = await start('a'), second = await start('a');
    assert.match(first.state, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(first.state, second.state);
    assert.match(second.url.searchParams.get('code_challenge'), /^[A-Za-z0-9_-]{43}$/);
    assert.equal(second.url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(second.url.searchParams.get('redirect_uri'), ORIGIN + '/api/integrations/intervals/callback');
    const rows = (await pool.query('SELECT * FROM intervals_oauth_states WHERE athlete_id=$1', [ids.a])).rows;
    assert.equal(rows.length, 1, 'uma nova tentativa substitui a anterior');
    assert.notEqual(rows[0].state_hash, second.state, 'o state é guardado como hash');
    const verifier = decryptToken(rows[0].code_verifier, KEY);
    assert.notEqual(rows[0].code_verifier, verifier);
    assert.equal(pkceChallenge(verifier), second.url.searchParams.get('code_challenge'));
    assert.equal(rows[0].redirect_uri, ORIGIN + '/api/integrations/intervals/callback');
  });

  await t.test('retorno: state de outro atleta, expirado ou repetido é recusado; recusa não salva nada', async () => {
    const { state } = await start('b');
    assert.match((await callback('solo', { code: 'code-b', state })).headers.location, /result=error/, 'state de outro atleta');
    assert.match((await callback('b', { error: 'access_denied', state })).headers.location, /result=denied/);
    assert.match((await callback('b', { code: 'code-b', state })).headers.location, /result=error/, 'replay após uso');
    const expired = await start('b');
    await pool.query('UPDATE intervals_oauth_states SET expires_at=$1 WHERE athlete_id=$2', [new Date(clock.valueOf() - 1000), ids.b]);
    assert.match((await callback('b', { code: 'code-b', state: expired.state })).headers.location, /result=error/, 'state expirado');
    assert.match((await callback('b', { code: 'code-b', state: 'x'.repeat(43) })).headers.location, /result=error/, 'state inexistente');
    assert.equal(await count('intervals_connections', ids.b), 0);
    assert.equal(client.calls.filter(c => c[0] === 'exchange').length, 0, 'nenhum código foi trocado');
  });

  await t.test('conexão: token cifrado, conta e escopos; a importação inicial roda na fila, sem duplicar', async () => {
    const done = await authorize('a', 'code-a');
    assert.equal(done.status, 303);
    assert.equal(done.headers.location, '/?integration=intervals&result=connected', 'nada sensível na URL de retorno');
    assert.deepEqual(client.calls.find(c => c[0] === 'exchange'), ['exchange', 'code-a', ORIGIN + '/api/integrations/intervals/callback']);
    const row = (await pool.query('SELECT * FROM intervals_connections WHERE athlete_id=$1', [ids.a])).rows[0];
    assert.equal(row.auth_kind, 'oauth');
    assert.equal(row.external_athlete_id, 'i1001');
    assert.equal(row.athlete_name, 'Conta A');
    assert.notEqual(row.credential, 'oauth-token-a');
    assert.equal(decryptToken(row.credential, KEY), 'oauth-token-a');
    assert.equal(row.scopes, FULL.join(','));
    assert.equal(await count('intervals_oauth_states', ids.a), 0, 'o state foi consumido');

    let status = await statusOf('a');
    assert.equal(status.connected, true);
    assert.equal(status.syncPending, true, 'o retorno não espera a importação');
    assert.equal(status.counts.wellnessDays, 0);
    assert.equal(client.calls.filter(c => c[0] === 'wellness').length, 0);

    assert.equal(await jobs.drain(), 1);
    assert.deepEqual(client.calls.find(c => c[0] === 'wellness'), ['wellness', 'oauth-token-a', '2025-12-15', '2026-03-15']);
    status = await statusOf('a');
    assert.equal(status.syncPending, false);
    assert.deepEqual(status.parts, { activities: true, wellness: true, settings: true });
    assert.deepEqual(status.missingParts, []);
    assert.equal(status.athleteName, 'Conta A');
    assert.deepEqual(status.counts, { wellnessDays: 3, activities: 3 });
    assert.deepEqual(status.sportSettings.map(item => [item.sport, item.lthr, item.thresholdPace, item.ftp]), [['run', 171, 250, null], ['bike', null, null, 240]]);
    assert.equal(status.requestsToday, 3, 'bem-estar, atividades e limiares');
    assert.equal(status.dailyRequests, DAILY_CALLS);
    const text = JSON.stringify(status);
    assert.ok(!text.includes('oauth-token-a') && !text.includes('i1001') && !text.includes('secret-value'), 'sem token, id interno ou segredo');
    const activity = (await pool.query("SELECT elevation_gain,max_hr,calories FROM intervals_activities WHERE athlete_id=$1 AND external_id='a1'", [ids.a])).rows[0];
    assert.deepEqual([Number(activity.elevation_gain), Number(activity.max_hr), Number(activity.calories)], [85, 171, 640]);
    assert.equal(Number((await pool.query("SELECT steps FROM intervals_wellness WHERE athlete_id=$1 AND day='2026-03-10'", [ids.a])).rows[0].steps), 9000);
    assert.equal((await pool.query("SELECT hrv FROM intervals_wellness WHERE athlete_id=$1 AND day='2026-03-12'", [ids.a])).rows[0].hrv, null);

    // Repeating the same window is idempotent.
    await jobs.schedulePolls();
    assert.equal(await jobs.drain(), 1);
    await jobs.schedulePolls();
    assert.equal(await jobs.drain(), 0, 'no máximo um polling por conexão e dia');
    assert.deepEqual((await statusOf('a')).counts, { wellnessDays: 3, activities: 3 });
  });

  await t.test('permissão parcial: só a parte concedida é sincronizada, sem derrubar a conexão', async () => {
    assert.match((await authorize('p', 'code-partial')).headers.location, /result=connected/);
    const mark = client.calls.length;
    await jobs.drain();
    assert.deepEqual(callsSince(mark).map(c => c[0]), ['activities'], 'sem bem-estar e limiares');
    const status = await statusOf('p');
    assert.equal(status.connected, true);
    assert.deepEqual(status.parts, { activities: true, wellness: false, settings: false });
    assert.deepEqual(status.missingParts, ['wellness', 'settings']);
    assert.equal(status.counts.activities, 3);
    assert.equal(status.counts.wellnessDays, 0);
    assert.equal(status.requestsToday, 1);
  });

  await t.test('uma conta por atleta; reautorizar atualiza a conexão sem duplicar token', async () => {
    assert.match((await authorize('b', 'code-a2')).headers.location, /result=in_use/);
    assert.equal(await count('intervals_connections', ids.b), 0);
    const before = (await pool.query('SELECT generation FROM intervals_connections WHERE athlete_id=$1', [ids.a])).rows[0].generation;
    await jobs.schedulePolls(); // leaves nothing pending for a (already polled today)
    assert.match((await authorize('a', 'code-a2', { consent: true, shareWithCoach: false, months: 1 })).headers.location, /result=connected/);
    const rows = (await pool.query('SELECT generation,credential FROM intervals_connections WHERE athlete_id=$1', [ids.a])).rows;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].generation, before + 1);
    assert.equal(decryptToken(rows[0].credential, KEY), 'oauth-token-a2');
    assert.equal((await statusOf('a')).counts.wellnessDays, 3, 'a mesma conta mantém o histórico');
    await jobs.drain();
  });

  await t.test('acesso: atleta só vê o próprio; treinador só os seus atletas e com consentimento', async () => {
    const own = await read('/api/athletes/' + ids.a + '/intervals?days=14');
    assert.equal(own.status, 200, JSON.stringify(own.body));
    const day = own.body.days.find(d => d.date === '2026-03-11');
    assert.deepEqual({ ctl: day.ctl, atl: day.atl, form: day.form, load: day.load, count: day.activityCount, unknown: day.activitiesWithoutLoad },
      { ctl: 53, atl: 64.2, form: -11.2, load: 95, count: 2, unknown: 1 });
    assert.equal(own.body.summary.hrv7, 64.5);

    assert.equal((await read('/api/athletes/' + ids.a + '/intervals', 'b')).status, 404, 'outro atleta');
    assert.equal((await read('/api/athletes/' + ids.a + '/intervals', 'coach2')).status, 404, 'treinador de outros atletas');
    assert.equal((await read('/api/athletes/' + ids.solo + '/intervals', 'coach')).status, 404, 'atleta sem vínculo');
    const hidden = await read('/api/athletes/' + ids.a + '/intervals', 'coach');
    assert.equal(hidden.body.shared, false);
    assert.deepEqual(hidden.body.days, []);
    assert.equal(hidden.body.lastSyncAt, null);
    assert.equal(hidden.body.parts, null);

    assert.equal((await send('patch', '/api/integrations/intervals', 'a', { shareWithCoach: true })).status, 200);
    const shared = await read('/api/athletes/' + ids.a + '/intervals', 'coach');
    assert.equal(shared.body.shared, true);
    assert.equal(shared.body.connected, true);
    assert.deepEqual(shared.body.parts, { activities: true, wellness: true, settings: true });
    assert.equal(shared.body.syncError, false);
    assert.ok(!JSON.stringify(shared.body).includes('i1001'));

    const db2 = await pool.connect();
    try { await db2.query('BEGIN'); await clearCoachSharing(db2, ids.a); await db2.query('COMMIT'); } finally { db2.release(); }
    assert.equal((await read('/api/athletes/' + ids.a + '/intervals', 'coach')).body.shared, false);
    assert.equal((await send('patch', '/api/integrations/intervals', 'a', { shareWithCoach: true })).status, 200);
  });

  await t.test('condição inicial: sugere o dia anterior à primeira atividade do Cadencia e grava com procedência', async () => {
    await pool.query(`INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds) VALUES($1,$2,$2,$2,'Treino','2026-03-12','run','{}','{}','{}')`, [randomUUID(), ids.a]);
    const view = await read('/api/athletes/' + ids.a + '/intervals', 'coach');
    assert.deepEqual(view.body.baselineSuggestion, { date: '2026-03-11', ctl: 53, atl: 64.2, reason: 'before-first-activity' });
    assert.equal((await send('post', '/api/athletes/' + ids.a + '/intervals/baseline', 'a', { date: '2026-03-11' })).status, 403);
    assert.equal((await send('post', '/api/athletes/' + ids.a + '/intervals/baseline', 'coach', { date: '2026-03-13' })).status, 422);
    const saved = await send('post', '/api/athletes/' + ids.a + '/intervals/baseline', 'coach', { date: '2026-03-11' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(saved.body.baseline, { date: '2026-03-11', ctl: 53, atl: 64.2, source: 'intervals.icu' });
  });

  await t.test('webhook: segredo em tempo constante; eventos repetidos e desconhecidos não geram importação', async () => {
    const event = { athlete_id: 'i1001', type: 'ACTIVITY_UPLOADED', timestamp: '2026-03-15T10:00:00.000+00:00', activity: { id: 'a9', start_date_local: '2026-03-14T07:00:00' } };
    assert.equal((await webhook({ secret: 'wrong', events: [event] })).status, 401);
    assert.equal((await webhook({ events: [event] })).status, 401);
    assert.equal(Number((await pool.query('SELECT COUNT(*) AS c FROM intervals_webhook_events')).rows[0].c), 0, 'nada registrado com segredo errado');

    const ok = await webhook({ secret: WEBHOOK_SECRET, events: [event] });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.body, { ok: true, received: 1 });
    assert.equal((await webhook({ secret: WEBHOOK_SECRET, events: [event] })).status, 200, 'a repetição também é aceita');
    const pending = (await jobsOf(ids.a)).filter(j => j.status === 'pending');
    assert.equal(pending.length, 1, 'a mesma entrega não gera outra importação');
    assert.deepEqual(pending[0].payload, { from: '2026-03-13', to: '2026-03-15', parts: { activities: true, wellness: false, settings: false } });

    // A burst for the same athlete merges into the pending job.
    await webhook({ secret: WEBHOOK_SECRET, events: [
      { athlete_id: 'i1001', type: 'WELLNESS_UPDATED', timestamp: '2026-03-15T10:01:00.000+00:00' },
      { athlete_id: 'i1001', type: 'CALENDAR_UPDATED', timestamp: '2026-03-15T10:02:00.000+00:00', events: [] },
      { athlete_id: 'i9999', type: 'ACTIVITY_UPLOADED', timestamp: '2026-03-15T10:03:00.000+00:00' },
      { athlete_id: '../bad', type: 'ACTIVITY_UPLOADED' },
    ] });
    const merged = (await jobsOf(ids.a)).filter(j => j.status === 'pending');
    assert.equal(merged.length, 1);
    assert.deepEqual(merged[0].payload, { from: '2026-03-09', to: '2026-03-15', parts: { activities: true, wellness: true, settings: false } });
    const outcomes = (await pool.query('SELECT type,outcome,athlete_id FROM intervals_webhook_events ORDER BY type')).rows.map(r => [r.type, r.outcome, r.athlete_id === null]);
    assert.deepEqual(outcomes.sort(), [['ACTIVITY_UPLOADED', 'queued', false], ['ACTIVITY_UPLOADED', 'unknown_athlete', true], ['CALENDAR_UPDATED', 'ignored', false], ['WELLNESS_UPDATED', 'queued', false]].sort());
    const columns = (await pool.query('SELECT * FROM intervals_webhook_events LIMIT 1')).rows[0];
    assert.deepEqual(Object.keys(columns).sort(), ['athlete_id', 'event_key', 'outcome', 'received_at', 'type'], 'o payload não é guardado');

    const mark = client.calls.length;
    assert.equal(await jobs.drain(), 1);
    assert.deepEqual(callsSince(mark).map(c => [c[0], c[2], c[3]]), [['wellness', '2026-03-09', '2026-03-15'], ['activities', '2026-03-09', '2026-03-15']]);

    // Scope-filtered: athlete p granted no wellness, so a wellness event is ignored.
    await webhook({ secret: WEBHOOK_SECRET, events: [{ athlete_id: 'i4004', type: 'WELLNESS_UPDATED', timestamp: '2026-03-15T11:00:00Z' }] });
    assert.equal((await jobsOf(ids.p)).filter(j => j.status === 'pending').length, 0);
  });

  await t.test('erros: 5xx é repetido depois; cota diária adia para o dia seguinte', async () => {
    client.failNext = Object.assign(Error('O intervals.icu está temporariamente indisponível.'), { status: 503, code: 'unavailable' });
    await webhook({ secret: WEBHOOK_SECRET, events: [{ athlete_id: 'i1001', type: 'ACTIVITY_ANALYZED', timestamp: '2026-03-15T12:00:00Z' }] });
    let id = await pendingJob(ids.a);
    await jobs.drain();
    let job = await jobById(id);
    assert.equal(job.status, 'pending');
    assert.equal(job.attempts, 1);
    assert.ok(new Date(job.run_after) > clock, 'nova tentativa agendada');
    assert.equal((await statusOf('a')).lastErrorCode, 'unavailable');
    assert.equal(await jobs.drain(), 0, 'não roda antes da hora');
    clock = new Date(clock.valueOf() + 60_000);
    assert.equal(await jobs.drain(), 1);
    assert.equal((await jobById(id)).status, 'completed');
    assert.equal((await statusOf('a')).lastErrorCode, null);

    await pool.query('UPDATE intervals_connections SET api_day=$1,api_calls=$2 WHERE athlete_id=$3', ['2026-03-15', DAILY_CALLS, ids.a]);
    const blocked = await send('post', '/api/integrations/intervals/sync', 'a');
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.error, /limite diário/);
    await webhook({ secret: WEBHOOK_SECRET, events: [{ athlete_id: 'i1001', type: 'ACTIVITY_UPLOADED', timestamp: '2026-03-15T13:00:00Z' }] });
    id = await pendingJob(ids.a);
    await jobs.drain();
    job = await jobById(id);
    assert.equal(job.status, 'pending');
    assert.equal(new Date(job.run_after).toISOString(), '2026-03-16T03:05:00.000Z', 'logo depois da meia-noite em São Paulo');
    await pool.query('UPDATE intervals_connections SET api_calls=0 WHERE athlete_id=$1', [ids.a]);
    await pool.query("UPDATE intervals_jobs SET run_after=$1 WHERE athlete_id=$2 AND status='pending'", [clock, ids.a]);
    await jobs.drain();
  });

  await t.test('sincronização manual espelha exclusões; 401/403 pedem reconexão e nunca entram em laço', async () => {
    client.activityData = client.activityData.filter(a => a.id !== 'a2');
    const sync = await send('post', '/api/integrations/intervals/sync', 'a');
    assert.equal(sync.status, 200, JSON.stringify(sync.body));
    assert.equal(sync.body.imported.removed, 1);
    assert.equal(sync.body.counts.activities, 2);

    for (const [status, code] of [[401, 'unauthorized'], [403, 'forbidden']]) {
      await webhook({ secret: WEBHOOK_SECRET, events: [{ athlete_id: 'i1001', type: 'ACTIVITY_UPLOADED', timestamp: `2026-03-15T14:0${status % 10}:00Z` }] });
      client.failNext = Object.assign(Error('A autorização do intervals.icu foi recusada ou revogada.'), { status, code, reauthorize: true });
      const id = await pendingJob(ids.a);
      await jobs.drain();
      const current = await statusOf('a');
      assert.equal(current.status, 'reauthorize');
      assert.equal(current.lastErrorCode, code);
      assert.equal(current.counts.wellnessDays, 3, 'o histórico permanece');
      assert.equal((await pool.query('SELECT credential FROM intervals_connections WHERE athlete_id=$1', [ids.a])).rows[0].credential, null, 'o token é descartado');
      assert.equal((await jobById(id)).status, 'cancelled', 'nunca repetido');
      const mark = client.calls.length;
      await jobs.schedulePolls();
      await webhook({ secret: WEBHOOK_SECRET, events: [{ athlete_id: 'i1001', type: 'ACTIVITY_UPLOADED', timestamp: `2026-03-15T15:0${status % 10}:00Z` }] });
      clock = new Date(clock.valueOf() + 3_600_000);
      assert.equal(await jobs.drain(), 0);
      assert.deepEqual(callsSince(mark), [], 'nenhuma chamada depois da revogação');
      assert.equal((await send('post', '/api/integrations/intervals/sync', 'a')).status, 409);
      assert.match((await authorize('a', 'code-a', { consent: true, shareWithCoach: true, months: 1 })).headers.location, /result=connected/);
      await jobs.drain();
    }
  });

  await t.test('desconectar revoga no intervals.icu, descarta o token, para a fila e mantém o histórico', async () => {
    await webhook({ secret: WEBHOOK_SECRET, events: [{ athlete_id: 'i1001', type: 'ACTIVITY_UPLOADED', timestamp: '2026-03-15T18:00:00Z' }] });
    const removed = await send('delete', '/api/integrations/intervals', 'a');
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal(removed.body.remoteRevoked, true);
    assert.equal(removed.body.historyRemoved, false);
    assert.deepEqual(client.calls.at(-1), ['disconnect', 'oauth-token-a']);
    const after = (await pool.query('SELECT * FROM intervals_connections WHERE athlete_id=$1', [ids.a])).rows[0];
    assert.equal(after.credential, null);
    assert.equal(after.scopes, null);
    assert.equal(after.status, 'disconnected');
    assert.ok(after.disconnected_at);
    assert.ok((await jobsOf(ids.a)).every(j => j.status !== 'pending' && j.status !== 'running'), 'jobs cancelados');
    assert.equal(await count('intervals_wellness', ids.a), 3, 'revogar o acesso não apaga o histórico');
    const mark = client.calls.length;
    await webhook({ secret: WEBHOOK_SECRET, events: [{ athlete_id: 'i1001', type: 'ACTIVITY_UPLOADED', timestamp: '2026-03-15T19:00:00Z' }] });
    await jobs.schedulePolls();
    assert.equal(await jobs.drain(), 0);
    assert.deepEqual(callsSince(mark), [], 'sem acesso após desconectar');
    const coachView = await read('/api/athletes/' + ids.a + '/intervals', 'coach');
    assert.equal(coachView.body.status, 'disconnected');
    assert.equal(coachView.body.shared, true, 'o consentimento de compartilhamento continua valendo para o histórico mantido');

    // Removing the retained history is a separate action.
    assert.equal((await send('delete', '/api/integrations/intervals/history', 'a')).status, 200);
    assert.equal(await count('intervals_wellness', ids.a), 0);
    assert.equal(await count('intervals_activities', ids.a), 0);
    assert.equal((await pool.query('SELECT external_athlete_id FROM intervals_connections WHERE athlete_id=$1', [ids.a])).rows[0].external_athlete_id, null);
    assert.match((await authorize('solo', 'code-a2')).headers.location, /result=connected/, 'a conta liberada pode ser conectada por outro atleta');
  });

  await t.test('desconectar e remover de uma vez; falha remota não impede a desconexão local', async () => {
    await jobs.drain();
    client.failDisconnect = Object.assign(Error('indisponível'), { status: 503 });
    assert.equal((await send('delete', '/api/integrations/intervals/history', 'solo')).status, 409, 'conectado: desconecte antes');
    const result = await send('delete', '/api/integrations/intervals?removeHistory=true', 'solo');
    assert.equal(result.status, 200);
    assert.equal(result.body.remoteRevoked, false);
    assert.match(result.body.message, /revise os aplicativos autorizados/);
    assert.equal((await statusOf('solo')).status, 'disconnected');
    assert.equal(await count('intervals_wellness', ids.solo), 0);
    client.failDisconnect = Object.assign(Error('recusada'), { status: 401, reauthorize: true });
    assert.match((await authorize('solo', 'code-a2')).headers.location, /result=connected/);
    assert.equal((await send('delete', '/api/integrations/intervals', 'solo')).body.remoteRevoked, true, 'já revogado no intervals.icu');
    client.failDisconnect = null;
  });

  await t.test('conexões antigas por chave pessoal passam a pedir nova autorização', async () => {
    const legacy = randomUUID();
    await pool.query('INSERT INTO users(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)', [legacy, 'legacy@test.invalid', 'Legacy', 'x', 'athlete']);
    await pool.query("INSERT INTO intervals_connections(athlete_id,external_athlete_id,auth_kind,credential,status) VALUES($1,'i3003','api_key','cifrada','connected')", [legacy]);
    const sql = (await import('node:fs')).readFileSync(new URL('../migrations/020_intervals_oauth_only.sql', import.meta.url), 'utf8');
    await pool.query(sql.slice(sql.indexOf('UPDATE intervals_connections')));
    const row = (await pool.query('SELECT status,credential,last_error FROM intervals_connections WHERE athlete_id=$1', [legacy])).rows[0];
    assert.equal(row.status, 'reauthorize');
    assert.equal(row.credential, null);
  });

  await t.test('configuração ausente: integração indisponível e visível para quem administra; webhook fechado', async () => {
    config.intervals.webhookSecret = '';
    assert.equal((await webhook({ secret: '', events: [] })).status, 404);
    config.intervals.webhookSecret = WEBHOOK_SECRET;
    config.intervals.clientId = '';
    assert.equal((await send('post', '/api/integrations/intervals/connect', 'b', { consent: true, shareWithCoach: false })).status, 503);
    const status = await statusOf('b');
    assert.equal(status.available, false);
    assert.match(status.setupProblem, /INTERVALS_CLIENT_ID/);
    assert.ok(!JSON.stringify(status).includes('secret-value'));
    config.intervals.clientId = 'cadencia';
    config.production = true;
    assert.match((await statusOf('b')).setupProblem, /HTTPS/, 'em produção a redirect URI precisa de HTTPS');
  });
});
