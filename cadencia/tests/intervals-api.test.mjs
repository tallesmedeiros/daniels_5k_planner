import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import pg from 'pg';
import { createMemoryPool } from './memory-database.mjs';
import { migrate } from '../server/database.mjs';
import { installIntervals, DAILY_CALLS } from '../server/intervals.mjs';
import { decryptToken } from '../server/strava-client.mjs';
import { clearCoachSharing } from '../server/athlete-connections.mjs';

const ORIGIN = 'http://localhost:3000', real = process.env.CADENCIA_TEST_POSTGRES === '1';
const NOW = new Date('2026-03-15T15:00:00Z'); // 2026-03-15 in São Paulo
const KEY = 'ef'.repeat(32);

async function database() {
  if (!real) { const pool = createMemoryPool(); return { pool, close: () => pool.end() }; }
  const connectionString = process.env.TEST_DATABASE_URL; assert.ok(connectionString); assert.notEqual(connectionString, process.env.DATABASE_URL);
  const schema = 'intervals_' + randomUUID().replaceAll('-', ''), ssl = process.env.TEST_DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false;
  const control = new pg.Pool({ connectionString, ssl, max: 1 }); await control.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString, ssl, max: 8, options: '-c search_path=' + schema });
  return { pool, close: async () => { await pool.end(); try { await control.query(`DROP SCHEMA "${schema}" CASCADE`); } finally { await control.end(); } } };
}

/** intervals.icu stand-in: each authorization code yields one OAuth token of one account. */
const FULL = ['ACTIVITY:READ', 'WELLNESS:READ', 'SETTINGS:READ'];
function fakeClient() {
  const calls = [];
  const accounts = { 'oauth-token-a': 'i1001', 'oauth-token-b': 'i2002', 'oauth-token-a2': 'i1001' };
  const codes = { 'code-a': ['oauth-token-a', FULL], 'code-b': ['oauth-token-b', ['ACTIVITY:READ', 'WELLNESS:READ']], 'code-a2': ['oauth-token-a2', FULL], 'code-partial': ['oauth-token-b', ['ACTIVITY:READ']] };
  const wellness = [
    { id: '2026-03-10', ctl: 52.4, atl: 61.9, rampRate: 3.1, hrv: 68, restingHR: 48, sleepSecs: 27000, sleepScore: 81 },
    { id: '2026-03-11', ctl: 53.0, atl: 64.2, rampRate: 3.4, hrv: 61, restingHR: 50 },
    { id: '2026-03-12', ctl: 52.1, atl: 57.0, hrv: 9999, restingHR: 47 }, // implausible HRV is dropped, the day stays
    { id: '2026-03-13' }, // nothing reported
    { id: 'not-a-date', ctl: 10 },
  ];
  const activities = [
    { id: 'a1', start_date_local: '2026-03-10T07:00:00', type: 'Run', name: 'Rodagem', moving_time: 3000, distance: 10000, icu_training_load: 62, icu_intensity: 78.2, average_heartrate: 148 },
    { id: 'a2', start_date_local: '2026-03-11T06:30:00', type: 'Ride', name: 'Giro', moving_time: 5400, icu_training_load: 95 },
    { id: 'a3', start_date_local: '2026-03-11T18:00:00', type: 'Run', source: 'STRAVA' }, // Strava-sourced, fields withheld
  ];
  return {
    calls, wellnessData: wellness, activityData: activities, failNext: null,
    authorizationUrl: state => 'https://intervals.icu/oauth/authorize?state=' + state,
    async exchange(code) {
      calls.push(['exchange', code]);
      const [accessToken, scopes] = codes[code] || [];
      if (!accessToken) throw Object.assign(Error('código inválido'), { status: 502 });
      if (!scopes.includes('WELLNESS:READ')) throw Object.assign(Error('A autorização do intervals.icu não incluiu atividades e bem-estar.'), { status: 403 });
      return { accessToken, athleteId: null, scopes };
    },
    async athlete(auth) {
      calls.push(['athlete', auth.kind]);
      if (!accounts[auth.secret]) throw Object.assign(Error('recusada'), { status: 401, reauthorize: true });
      return { id: accounts[auth.secret] };
    },
    async wellness(auth, oldest, newest) {
      calls.push(['wellness', auth.secret, oldest, newest]);
      if (this.failNext) { const error = this.failNext; this.failNext = null; throw error; }
      return this.wellnessData;
    },
    async activities(auth, oldest, newest) { calls.push(['activities', auth.secret, oldest, newest]); return this.activityData; },
    async sportSettings(auth) { calls.push(['settings', auth.secret]); return [{ types: ['Run'], lthr: 171, threshold_pace: 1000 / 250 }, { types: ['Ride'], ftp: 240 }]; },
    async disconnect(auth) { calls.push(['disconnect', auth.secret]); },
  };
}

test('intervals.icu: conexão, importação, privacidade e condição inicial (' + (real ? 'PostgreSQL' : 'pg-mem') + ')', async t => {
  const db = await database(); t.after(db.close); const { pool } = db; await migrate(pool);
  const ids = { coach: randomUUID(), a: randomUUID(), b: randomUUID(), solo: randomUUID() };
  await pool.query('INSERT INTO users(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)', [ids.coach, 'coach@test.invalid', 'Coach', 'x', 'coach']);
  for (const label of ['a', 'b']) await pool.query('INSERT INTO users(id,email,name,password_hash,role,coach_id) VALUES($1,$2,$3,$4,$5,$6)', [ids[label], label + '@test.invalid', label, 'x', 'athlete', ids.coach]);
  await pool.query('INSERT INTO users(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)', [ids.solo, 'solo@test.invalid', 'Solo', 'x', 'athlete']);
  for (const [label, id] of Object.entries(ids)) await pool.query('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,$4)', ['session-' + label, id, 'csrf', new Date(Date.now() + 3600000)]);

  const config = { origin: ORIGIN, intervals: { enabled: true, clientId: 'cadencia', clientSecret: 'secret-value', tokenKey: KEY } };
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
    if (ids[label]) { req.user = { id: ids[label], role: label === 'coach' ? 'coach' : 'athlete' }; req.session = { token_hash: 'session-' + label, csrf_token: 'csrf' }; }
    next();
  });
  const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
  const authenticated = (req, _res, next) => (req.user ? next() : next(Object.assign(Error('Login'), { status: 401 })));
  const csrf = (req, _res, next) => (req.headers['x-csrf-token'] === 'csrf' && req.headers.origin === ORIGIN ? next() : next(Object.assign(Error('CSRF'), { status: 403 })));
  installIntervals(app, { pool, config, client, v2, asyncRoute, authenticated, csrf, limit: () => (_req, _res, next) => next(), now: () => NOW });
  app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message }));
  const send = (method, path, user = 'a', body = {}) => request(app)[method](path).set('X-Test-User', user).set('Origin', ORIGIN).set('X-CSRF-Token', 'csrf').send(body);
  const read = (path, user = 'a') => request(app).get(path).set('X-Test-User', user);
  /** The full OAuth round trip: Cadencia issues the state, intervals.icu returns with a code. */
  async function authorize(user, code, body = { consent: true, shareWithCoach: false, months: 3 }) {
    const connect = await send('post', '/api/integrations/intervals/connect', user, body);
    assert.equal(connect.status, 200, JSON.stringify(connect.body));
    const state = new URL(connect.body.authorizationUrl).searchParams.get('state');
    return request(app).get(`/api/integrations/intervals/callback?code=${code}&state=${state}`).set('X-Test-User', user);
  }

  await t.test('somente o atleta gerencia; consentimento e janela são explícitos; não há chave pessoal', async () => {
    assert.equal((await request(app).get('/api/integrations/intervals')).status, 401);
    assert.equal((await read('/api/integrations/intervals', 'coach')).status, 403);
    const status = await read('/api/integrations/intervals');
    assert.equal(status.status, 200);
    assert.equal(status.body.available, true);
    assert.equal(status.body.connected, false);
    assert.equal('modes' in status.body, false);
    assert.equal((await send('post', '/api/integrations/intervals/connect', 'a', { consent: true })).status, 422);
    assert.equal((await send('post', '/api/integrations/intervals/connect', 'a', { consent: true, shareWithCoach: false, months: 7 })).status, 422);
    assert.equal((await request(app).post('/api/integrations/intervals/connect').set('X-Test-User', 'a').send({ consent: true, shareWithCoach: false })).status, 403);
    assert.equal((await send('post', '/api/integrations/intervals/api-key', 'a', { apiKey: 'personalkeya1', consent: true, shareWithCoach: false })).status, 404, 'a rota da chave pessoal não existe');
  });

  await t.test('OAuth: guarda o token cifrado e os escopos concedidos, importa histórico e limiares', async () => {
    const done = await authorize('a', 'code-a');
    assert.equal(done.status, 303);
    assert.match(done.headers.location, /integration=intervals&result=connected/);
    assert.deepEqual(client.calls.find(c => c[0] === 'wellness'), ['wellness', 'oauth-token-a', '2025-12-15', '2026-03-15']);
    const row = (await pool.query('SELECT * FROM intervals_connections WHERE athlete_id=$1', [ids.a])).rows[0];
    assert.equal(row.auth_kind, 'oauth');
    assert.equal(row.external_athlete_id, 'i1001');
    assert.notEqual(row.credential, 'oauth-token-a');
    assert.equal(decryptToken(row.credential, KEY), 'oauth-token-a');
    assert.equal(row.scopes, FULL.join(','));
    const status = (await read('/api/integrations/intervals')).body;
    assert.equal(status.connected, true);
    assert.deepEqual(status.scopes, FULL);
    assert.deepEqual(status.sportSettings.map(item => [item.sport, item.lthr, item.thresholdPace, item.ftp]), [['run', 171, 250, null], ['bike', null, null, 240]]);
    assert.equal(status.requestsToday, 3, 'bem-estar, atividades e limiares');
    assert.equal(status.dailyRequests, DAILY_CALLS);
    assert.ok(!JSON.stringify(status).includes('oauth-token-a'));
    assert.ok(!JSON.stringify(status).includes('i1001'));
    const hrv = (await pool.query("SELECT hrv,resting_hr FROM intervals_wellness WHERE athlete_id=$1 AND day='2026-03-12'", [ids.a])).rows[0];
    assert.equal(hrv.hrv, null);
    assert.equal(Number(hrv.resting_hr), 47);
  });

  await t.test('estado do OAuth: ligado à sessão do atleta, de uso único; recusa e escopos insuficientes', async () => {
    const connect = await send('post', '/api/integrations/intervals/connect', 'b', { consent: true, shareWithCoach: false });
    const state = new URL(connect.body.authorizationUrl).searchParams.get('state');
    const stolen = await request(app).get('/api/integrations/intervals/callback?code=code-b&state=' + state).set('X-Test-User', 'solo');
    assert.match(stolen.headers.location, /result=error/);
    const denied = await request(app).get('/api/integrations/intervals/callback?error=access_denied&state=' + state).set('X-Test-User', 'b');
    assert.match(denied.headers.location, /result=denied/);
    const replay = await request(app).get('/api/integrations/intervals/callback?code=code-b&state=' + state).set('X-Test-User', 'b');
    assert.match(replay.headers.location, /result=error/);
    assert.match((await authorize('b', 'code-partial')).headers.location, /result=error/, 'sem bem-estar, a conexão é recusada');
    assert.equal((await read('/api/integrations/intervals', 'b')).body.connected, false);
  });

  await t.test('a mesma conta não serve a dois atletas; reconexão exige desconectar', async () => {
    assert.match((await authorize('b', 'code-a2')).headers.location, /result=error/);
    assert.equal((await read('/api/integrations/intervals', 'b')).body.connected, false);
    assert.equal((await send('post', '/api/integrations/intervals/connect', 'a', { consent: true, shareWithCoach: false })).status, 409);
  });

  await t.test('histórico: atleta vê; treinador só com consentimento, revogado ao encerrar o vínculo', async () => {
    const own = await read('/api/athletes/' + ids.a + '/intervals?days=14');
    assert.equal(own.status, 200, JSON.stringify(own.body));
    assert.equal(own.body.days.length, 14);
    const day = own.body.days.find(d => d.date === '2026-03-11');
    assert.deepEqual({ ctl: day.ctl, atl: day.atl, form: day.form, load: day.load, count: day.activityCount, unknown: day.activitiesWithoutLoad },
      { ctl: 53, atl: 64.2, form: -11.2, load: 95, count: 2, unknown: 1 });
    assert.equal(own.body.days.find(d => d.date === '2026-03-14').load, 0);
    assert.equal(own.body.summary.latest.date, '2026-03-12');
    assert.equal(own.body.summary.hrv7, 64.5);

    const hidden = await read('/api/athletes/' + ids.a + '/intervals', 'coach');
    assert.equal(hidden.status, 200);
    assert.equal(hidden.body.shared, false);
    assert.deepEqual(hidden.body.days, []);
    assert.equal(hidden.body.lastSyncAt, null);
    assert.equal((await read('/api/athletes/' + ids.a + '/intervals', 'b')).status, 404);

    assert.equal((await send('patch', '/api/integrations/intervals', 'a', { shareWithCoach: true })).status, 200);
    const shared = await read('/api/athletes/' + ids.a + '/intervals', 'coach');
    assert.equal(shared.body.shared, true);
    assert.equal(shared.body.days.length, 180);
    assert.equal(shared.body.canApplyBaseline, true);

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
    assert.equal((await send('post', '/api/athletes/' + ids.a + '/intervals/baseline', 'coach', { date: '2026-03-15' })).status, 422);
    const saved = await send('post', '/api/athletes/' + ids.a + '/intervals/baseline', 'coach', { date: '2026-03-11' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.deepEqual(saved.body.baseline, { date: '2026-03-11', ctl: 53, atl: 64.2, source: 'intervals.icu' });
    assert.deepEqual((await pool.query('SELECT profile FROM users WHERE id=$1', [ids.a])).rows[0].profile.trainingBaseline, saved.body.baseline);
    await send('patch', '/api/integrations/intervals', 'a', { shareWithCoach: false });
    assert.equal((await send('post', '/api/athletes/' + ids.a + '/intervals/baseline', 'coach', { date: '2026-03-11' })).status, 403);
  });

  await t.test('sincronização incremental espelha exclusões e marca autorização revogada', async () => {
    client.activityData = client.activityData.filter(a => a.id !== 'a2');
    const sync = await send('post', '/api/integrations/intervals/sync', 'a');
    assert.equal(sync.status, 200, JSON.stringify(sync.body));
    assert.equal(sync.body.imported.from, '2026-03-01');
    assert.equal(sync.body.imported.removed, 1);
    assert.equal(sync.body.counts.activities, 2);

    client.failNext = Object.assign(Error('A autorização do intervals.icu foi recusada ou revogada.'), { status: 401, reauthorize: true });
    assert.equal((await send('post', '/api/integrations/intervals/sync', 'a')).status, 401);
    const status = (await read('/api/integrations/intervals')).body;
    assert.equal(status.status, 'reauthorize');
    assert.equal(status.connected, false);
    assert.equal(status.counts.wellnessDays, 3, 'o histórico permanece até o atleta desconectar');
    assert.equal((await send('post', '/api/integrations/intervals/sync', 'a')).status, 409);
  });

  await t.test('autorização revogada: autorizar de novo retoma a mesma conta e mantém o histórico', async () => {
    const again = await authorize('a', 'code-a', { consent: true, shareWithCoach: true, months: 1 });
    assert.match(again.headers.location, /result=connected/);
    const status = (await read('/api/integrations/intervals')).body;
    assert.equal(status.connected, true);
    assert.equal(status.counts.wellnessDays, 3);
  });

  await t.test('cota diária: as importações param antes do limite do intervals.icu', async () => {
    await pool.query('UPDATE intervals_connections SET api_day=$1,api_calls=$2 WHERE athlete_id=$3', ['2026-03-15', DAILY_CALLS - 2, ids.a]);
    const blocked = await send('post', '/api/integrations/intervals/sync', 'a');
    assert.equal(blocked.status, 429);
    assert.match(blocked.body.error, /limite diário/);
    await pool.query('UPDATE intervals_connections SET api_day=$1 WHERE athlete_id=$2', ['2026-03-14', ids.a]);
    assert.equal((await send('post', '/api/integrations/intervals/sync', 'a')).status, 200, 'um novo dia libera a cota');
  });

  await t.test('sem SETTINGS:READ o Cadencia não pede os limiares', async () => {
    assert.match((await authorize('b', 'code-b')).headers.location, /result=connected/);
    assert.equal(client.calls.filter(c => c[0] === 'settings' && c[1] === 'oauth-token-b').length, 0);
    const status = (await read('/api/integrations/intervals', 'b')).body;
    assert.deepEqual(status.sportSettings, []);
    assert.equal(status.requestsToday, 2);
  });

  await t.test('desconectar apaga o histórico e revoga o acesso no intervals.icu', async () => {
    const removed = await send('delete', '/api/integrations/intervals', 'a');
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal(removed.body.remoteRevoked, true);
    assert.deepEqual(client.calls.at(-1), ['disconnect', 'oauth-token-a']);
    for (const table of ['intervals_wellness', 'intervals_activities'])
      assert.equal(Number((await pool.query(`SELECT COUNT(*) AS c FROM ${table} WHERE athlete_id=$1`, [ids.a])).rows[0].c), 0);
    const after = (await pool.query('SELECT * FROM intervals_connections WHERE athlete_id=$1', [ids.a])).rows[0];
    assert.equal(after.credential, null);
    assert.equal(after.external_athlete_id, null);
    assert.equal(after.scopes, null);
    assert.equal(after.sport_settings, null);
    assert.equal(after.status, 'disconnected');
    assert.match((await authorize('solo', 'code-a2')).headers.location, /result=connected/, 'a conta liberada pode ser conectada por outro atleta');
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
    assert.match(row.last_error, /chave pessoal foi desativada/);
  });

  await t.test('sem o aplicativo OAuth registrado a conexão fica indisponível', async () => {
    config.intervals.clientId = '';
    const coachless = randomUUID();
    await pool.query('INSERT INTO users(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)', [coachless, 'c2@test.invalid', 'C2', 'x', 'athlete']);
    await pool.query('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,$4)', ['session-c2', coachless, 'csrf', new Date(Date.now() + 3600000)]);
    ids.c2 = coachless;
    assert.equal((await send('post', '/api/integrations/intervals/connect', 'c2', { consent: true, shareWithCoach: false })).status, 503);
    assert.equal((await read('/api/integrations/intervals', 'c2')).body.available, false);
  });
});
