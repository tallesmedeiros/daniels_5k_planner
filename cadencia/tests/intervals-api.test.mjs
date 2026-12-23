import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import pg from 'pg';
import { createMemoryPool } from './memory-database.mjs';
import { migrate } from '../server/database.mjs';
import { installIntervals } from '../server/intervals.mjs';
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

/** intervals.icu stand-in: one account per credential, a fixed 2026 history. */
function fakeClient() {
  const calls = [];
  const accounts = { 'personalkeya1': 'i1001', 'personalkeyb2': 'i2002', 'oauth-token-a': 'i1001' };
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
    async exchange(code) { calls.push(['exchange', code]); return { accessToken: 'oauth-token-a', athleteId: null }; },
    async athlete(auth) {
      calls.push(['athlete', auth.kind]);
      if (!accounts[auth.secret]) throw Object.assign(Error('recusada'), { status: 401, reauthorize: true });
      return { id: accounts[auth.secret] };
    },
    async wellness(auth, id, oldest, newest) {
      calls.push(['wellness', id, oldest, newest]);
      if (this.failNext) { const error = this.failNext; this.failNext = null; throw error; }
      return this.wellnessData;
    },
    async activities(auth, id, oldest, newest) { calls.push(['activities', id, oldest, newest]); return this.activityData; },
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

  const config = { origin: ORIGIN, intervals: { enabled: true, allowApiKey: true, clientId: 'cadencia', clientSecret: 'secret-value', tokenKey: KEY } };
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

  await t.test('somente o atleta gerencia; consentimento e janela são explícitos', async () => {
    assert.equal((await request(app).get('/api/integrations/intervals')).status, 401);
    assert.equal((await read('/api/integrations/intervals', 'coach')).status, 403);
    const status = await read('/api/integrations/intervals');
    assert.equal(status.status, 200);
    assert.deepEqual(status.body.modes, { oauth: true, apiKey: true });
    assert.equal(status.body.connected, false);
    assert.equal((await send('post', '/api/integrations/intervals/api-key', 'a', { apiKey: 'personalkeya1', consent: true })).status, 422);
    assert.equal((await send('post', '/api/integrations/intervals/api-key', 'a', { apiKey: 'personalkeya1', consent: true, shareWithCoach: false, months: 7 })).status, 422);
    assert.equal((await request(app).post('/api/integrations/intervals/api-key').set('X-Test-User', 'a').send({ apiKey: 'personalkeya1', consent: true, shareWithCoach: false })).status, 403);
  });

  await t.test('chave pessoal: valida a conta, cifra a credencial e importa a janela escolhida', async () => {
    const refused = await send('post', '/api/integrations/intervals/api-key', 'a', { apiKey: 'wrongkey000', consent: true, shareWithCoach: false });
    assert.equal(refused.status, 422);
    const response = await send('post', '/api/integrations/intervals/api-key', 'a', { apiKey: 'personalkeya1', consent: true, shareWithCoach: false, months: 3 });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.connected, true);
    assert.equal(response.body.authKind, 'api_key');
    assert.deepEqual(response.body.imported, { from: '2025-12-15', to: '2026-03-15', wellnessDays: 3, activities: 3, removed: 0 });
    assert.deepEqual(client.calls.find(c => c[0] === 'wellness'), ['wellness', 'i1001', '2025-12-15', '2026-03-15']);
    const row = (await pool.query('SELECT * FROM intervals_connections WHERE athlete_id=$1', [ids.a])).rows[0];
    assert.notEqual(row.credential, 'personalkeya1');
    assert.equal(decryptToken(row.credential, KEY), 'personalkeya1');
    assert.ok(!JSON.stringify(response.body).includes('personalkeya1'));
    assert.ok(!JSON.stringify(response.body).includes('i1001'));
    const hrv = (await pool.query("SELECT hrv,resting_hr FROM intervals_wellness WHERE athlete_id=$1 AND day='2026-03-12'", [ids.a])).rows[0];
    assert.equal(hrv.hrv, null);
    assert.equal(Number(hrv.resting_hr), 47);
  });

  await t.test('a mesma conta não serve a dois atletas; reconexão exige desconectar', async () => {
    assert.equal((await send('post', '/api/integrations/intervals/api-key', 'b', { apiKey: 'personalkeya1', consent: true, shareWithCoach: false })).status, 409);
    assert.equal((await send('post', '/api/integrations/intervals/api-key', 'a', { apiKey: 'personalkeya1', consent: true, shareWithCoach: false })).status, 409);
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

  await t.test('OAuth: estado ligado à sessão; desconectar apaga o histórico e revoga no intervals.icu', async () => {
    const connect = await send('post', '/api/integrations/intervals/connect', 'a', { consent: true, shareWithCoach: false, months: 1 });
    assert.equal(connect.status, 200, JSON.stringify(connect.body));
    const state = new URL(connect.body.authorizationUrl).searchParams.get('state');
    const stolen = await request(app).get('/api/integrations/intervals/callback?code=c&state=' + state).set('X-Test-User', 'b');
    assert.match(stolen.headers.location, /result=error/);
    const done = await request(app).get('/api/integrations/intervals/callback?code=c&state=' + state).set('X-Test-User', 'a');
    assert.equal(done.status, 303);
    assert.match(done.headers.location, /integration=intervals&result=connected/);
    const replay = await request(app).get('/api/integrations/intervals/callback?code=c&state=' + state).set('X-Test-User', 'a');
    assert.match(replay.headers.location, /result=error/);
    const status = (await read('/api/integrations/intervals')).body;
    assert.equal(status.authKind, 'oauth');
    assert.equal(status.connected, true);

    const removed = await send('delete', '/api/integrations/intervals', 'a');
    assert.equal(removed.status, 200, JSON.stringify(removed.body));
    assert.equal(removed.body.remoteRevoked, true);
    assert.deepEqual(client.calls.at(-1), ['disconnect', 'oauth-token-a']);
    for (const table of ['intervals_wellness', 'intervals_activities'])
      assert.equal(Number((await pool.query(`SELECT COUNT(*) AS c FROM ${table} WHERE athlete_id=$1`, [ids.a])).rows[0].c), 0);
    const after = (await pool.query('SELECT * FROM intervals_connections WHERE athlete_id=$1', [ids.a])).rows[0];
    assert.equal(after.credential, null);
    assert.equal(after.external_athlete_id, null);
    assert.equal(after.status, 'disconnected');
    assert.equal((await send('post', '/api/integrations/intervals/api-key', 'b', { apiKey: 'personalkeya1', consent: true, shareWithCoach: false })).status, 200, 'a conta liberada pode ser conectada por outro atleta');
  });

  await t.test('modos desligados na instalação', async () => {
    config.intervals.allowApiKey = false; config.intervals.clientId = '';
    assert.equal((await send('post', '/api/integrations/intervals/api-key', 'solo', { apiKey: 'personalkeyb2', consent: true, shareWithCoach: false })).status, 503);
    assert.equal((await send('post', '/api/integrations/intervals/connect', 'solo', { consent: true, shareWithCoach: false })).status, 503);
    assert.equal((await read('/api/integrations/intervals', 'solo')).body.available, false);
  });
});
