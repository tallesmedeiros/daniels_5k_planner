import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../server/app.mjs';
import { loadConfig } from '../server/config.mjs';
import { migrate } from '../server/database.mjs';
import { fitnessToday, shiftFitnessDay } from '../server/fitness-estimates.mjs';
import { createRealizedCalendarUI, realizedCalendarWindow, renderRealizedActivity } from '../public/realized-calendar.mjs';
import { createMemoryPool } from './memory-database.mjs';

const origin = 'http://localhost:3000';
const password = 'Realized-calendar-tests-only!';
const today = '2026-12-07';
const real = process.env.CADENCIA_TEST_POSTGRES === '1';

async function database() {
  if (!real) {
    const pool = createMemoryPool();
    return { pool, close: () => pool.end() };
  }
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString);
  assert.notEqual(connectionString, process.env.DATABASE_URL);
  const schema = `realized_calendar_${randomUUID().replaceAll('-', '')}`;
  const ssl = process.env.TEST_DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false;
  const control = new pg.Pool({ connectionString, ssl, max: 1 });
  await control.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString, ssl, max: 4, options: `-c search_path=${schema}` });
  return { pool, close: async () => {
    await pool.end();
    try { await control.query(`DROP SCHEMA "${schema}" CASCADE`); } finally { await control.end(); }
  } };
}

test('calendário calcula semana civil e grade mensal completa', () => {
  assert.deepEqual(realizedCalendarWindow('week', '2026-12-06'), { start: '2026-11-30', end: '2026-12-06', days: ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06'] });
  const grid = realizedCalendarWindow('month', '2026-08-23');
  assert.equal(grid.start, '2026-07-27');
  assert.equal(grid.end, '2026-09-06');
  assert.equal(grid.days.length, 42);
  assert.equal(realizedCalendarWindow('week', '2026-02-30'), null);
});

test('cartão mantém proveniência, TSS desconhecido e vínculo à versão publicada correspondente', () => {
  const activity = { id: 'a', name: '<img src=x>', sport: 'other', category: 'swim', sourceProvider: 'strava', durationSeconds: 2700, distanceMeters: 5000, distanceEstimated: true, loadPoints: null, duplicateReview: true, match: { planId: 'p', publicationVersion: 4 } };
  const html = renderRealizedActivity(activity, { planId: 'p', publicationVersion: 4 });
  assert.match(html, /Natação · Strava/);
  assert.match(html, /45 min · ≈ 5 km · TSS indisponível/);
  assert.match(html, /Vinculada à prescrição/);
  assert.match(html, /Possível duplicidade/);
  assert.match(html, /&lt;img/);
  assert.doesNotMatch(html, /<img|TSS 0/);
  assert.doesNotMatch(renderRealizedActivity(activity, { planId: 'p', publicationVersion: 5 }), /Vinculada/);
  assert.match(renderRealizedActivity({ ...activity, loadPoints: 0 }), /0 TSS/);
});

test('consulta repetida usa o mesmo pedido e invalidação apaga resultado e respostas atrasadas', async () => {
  const pending = [], refreshes = [];
  const ui = createRealizedCalendarUI({
    today: () => today,
    api: url => new Promise(resolve => pending.push({ url, resolve })),
    onRender: () => refreshes.push(true),
  });
  const window = { viewerId: 'atleta', athleteId: 'atleta', start: today, end: '2026-12-13' };
  const first = ui.loadWindow(window);
  assert.match(ui.renderStatus(), /Consultando/);
  assert.equal(ui.loadWindow(window), first);
  await Promise.resolve();
  assert.equal(pending.length, 1);
  ui.invalidate();
  const second = ui.refresh(); await Promise.resolve();
  assert.equal(pending.length, 2);
  pending[0].resolve({ activities: [{ id: 'a', name: 'Treino privado excluído', performedOn: today }] });
  await first;
  assert.doesNotMatch(ui.renderDay(today), /Treino privado/);
  pending[1].resolve({ activities: [] }); await second;
  assert.match(ui.renderStatus(), /Nenhuma atividade/);

  const third = ui.openStandalone({ viewerId: 'treinador', athleteId: 'outro', period: 'month', date: today });
  await Promise.resolve();
  assert.match(pending[2].url, /\/athletes\/outro/);
  ui.reset();
  pending[2].resolve({ activities: [{ id: 'b', name: 'Outro treino', performedOn: today }] });
  await third;
  assert.equal(ui.renderDay(today), '');
  assert.equal(ui.renderStatus(), '');
  assert.ok(refreshes.length);
});

test(`servidor limita o calendário por data, permissão, origem e vínculo publicado (${real ? 'PostgreSQL' : 'pg-mem'})`, async t => {
  const { pool, close } = await database();
  t.after(close);
  await migrate(pool);
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: origin, STRAVA_ENABLED: 'true', STRAVA_USAGE_APPROVED: 'true', STRAVA_CLIENT_ID: '123', STRAVA_CLIENT_SECRET: 'not-a-real-secret', STRAVA_TOKEN_KEY: 'a'.repeat(64), STRAVA_WEBHOOK_TOKEN: 'b'.repeat(43), STRAVA_VERIFY_TOKEN: 'c'.repeat(43), STRAVA_SUBSCRIPTION_ID: '999' });
  const app = await createApp({ pool, config });
  async function send(actor, method, path, body) {
    let req = actor.client[method](path).set('Origin', origin);
    if (actor.csrf) req = req.set('X-CSRF-Token', actor.csrf);
    return body === undefined ? req : req.send(body);
  }
  function ok(response, expected = [200, 201]) {
    assert.ok(expected.includes(response.status), `HTTP ${response.status}: ${JSON.stringify(response.body)}`);
    return response.body;
  }
  async function register(name, role) {
    const actor = { client: request.agent(app) };
    const result = ok(await send(actor, 'post', '/api/auth/register', { name, role, email: `${name}@example.test`, password }));
    if(role==='coach')await pool.query('UPDATE users SET professional_required=FALSE WHERE id=$1',[result.user.id]);
    return { ...actor, ...result, csrf: result.csrfToken };
  }
  const coach = await register('Treinador', 'coach');
  const athlete = await register('Atleta', 'athlete');
  const other = await register('Outro', 'coach');
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[athlete.user.id]);
  const { code } = ok(await send(coach, 'post', '/api/connections/codes', { name: athlete.user.name, email: athlete.user.email }));
  athlete.csrf = ok(await send(athlete, 'post', '/api/connections/redeem', { code })).csrfToken;
  const athleteId = athlete.user.id;
  const start = shiftFitnessDay(fitnessToday(), -14);
  const matchingDay = start, ambiguousDay = shiftFitnessDay(start, 2), unlinkedDay = shiftFitnessDay(start, 3);
  const slot = (day, sport) => ({ id: randomUUID(), day, sport, classification: 'E', custom: { name: 'Treino planejado', sport, classification: 'E', notes: '', blocks: [{ stage: 'main', kind: 'continuous', work: { value: 30, unit: 'min' }, prescription: 'rpe', intensity: { rpe: 3 } }] } });
  const matched = slot(1, 'run');
  const schedule = { 1: [matched, slot(3, 'run'), slot(3, 'run'), slot(5, 'bike')], 2: [slot(1, 'run'), slot(3, 'run'), slot(5, 'bike')] };
  const doc = { schema: 1, name: 'Plano para calendário realizado', athlete: athlete.user.name, start, totalWeeks: 2, frequency: 3, mesocycles: [{ id: randomUUID(), phase: 'Base', weeks: 2 }], weekPhases: {}, schedule, completed: false };
  const { plan: draft } = ok(await send(coach, 'post', '/api/plans', { athleteId, document: doc }));
  const { plan: published } = ok(await send(coach, 'post', `/api/plans/${draft.id}/publish`, { version: draft.version }));
  const base = `/api/athletes/${athleteId}`;
  const manual = async (name, performedOn, source) => ok(await send(athlete, 'post', `${base}/activities`, { name, performedOn, input: { sport: 'run', durationSeconds: 1800, distanceMeters: 5500, ...(source ? { source } : {}) } }));
  const auto = await manual('Atividade vinculada', matchingDay);
  const ambiguous = await manual('Atividade ambígua', ambiguousDay, { format: 'gpx', fileName: 'export.gpx' });
  assert.equal(ambiguous.analysis.state, 'pending');
  await pool.query("INSERT INTO strava_connections(athlete_id,strava_athlete_id,scope,connected_at,status) VALUES($1,$2,$3,$4,'connected')", [athleteId, '5559', 'activity:read_all', new Date()]);
  const stravaId = randomUUID(), filterId = randomUUID();
  const privateInput = JSON.stringify({ sport: 'bike', startedAt: `${unlinkedDay}T12:00:00Z`, durationSeconds: 1850, distanceMeters: 9000, source: { format: 'strava', category: 'bike_indoor' }, samples: [{ secret: 'privado' }] });
  await pool.query("INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds,source_provider,external_id) VALUES($1,$2,$2,$2,$3,$4,'bike',$5,$6,'{}','strava','42')", [stravaId, athleteId, 'Treino privado', unlinkedDay, privateInput, JSON.stringify({ available: true, points: 0 })]);
  const duplicate = ok(await send(athlete, 'post', `${base}/activities`, { name: 'Possível duplicidade de atividade', performedOn: unlinkedDay, input: { sport: 'bike', startedAt: `${unlinkedDay}T12:00:00Z`, durationSeconds: 1850, distanceMeters: 9000, source: { format: 'tcx', fileName: 'bike.tcx' } } })).activity;
  await pool.query("INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds) VALUES($1,$2,$2,$2,$3,$4,'bike',$5,'{}','{}')", [filterId, athleteId, 'Fora do intervalo', shiftFitnessDay(start, 9), privateInput]);
  const url = `${base}/realized-calendar?from=${start}&to=${shiftFitnessDay(start, 5)}`;
  const rows = ok(await send(athlete, 'get', url)).activities;
  assert.deepEqual(new Set(rows.map(row => row.id)), new Set([auto.activity.id, ambiguous.activity.id, stravaId, duplicate.id]));
  assert.deepEqual(rows[0].match, { planId: draft.id, sessionId: matched.id, publicationVersion: published.publishedVersion, kind: 'automatic' });
  assert.equal(rows[0].durationSeconds, 1800);
  assert.equal(rows[0].distanceMeters, 5500);
  assert.equal(rows[1].sourceFormat, 'gpx');
  assert.equal(rows[1].match, null);
  const strava = rows.find(row => row.id === stravaId);
  assert.equal(strava.category, 'bike_indoor');
  assert.equal(strava.loadPoints, 0);
  assert.equal(strava.externalUrl, 'https://www.strava.com/activities/42');
  assert.ok(strava.duplicateReview && rows.find(row => row.id === duplicate.id).duplicateReview);
  assert.equal(ok(await send(athlete, 'get', `${base}/activities/${stravaId}`)).activity.duplicateReview, true);
  assert.equal((await send(coach, 'get', `${base}/activities/${stravaId}`)).status, 404);
  assert.equal(ok(await send(coach, 'get', `${base}/activities/${duplicate.id}`)).activity.duplicateReview, undefined);
  assert.doesNotMatch(JSON.stringify(rows), /samples|thresholds|export\.gpx|Fora do intervalo|startedAt/);
  const coachReport = await send(coach, 'get', url);
  const visible = ok(coachReport);
  assert.equal(coachReport.headers['cache-control'], 'no-store');
  assert.deepEqual(visible.activities.map(row => row.id), [auto.activity.id, ambiguous.activity.id, duplicate.id]);
  assert.doesNotMatch(JSON.stringify(visible), /Treino privado|www\.strava\.com|bike_indoor|duplicateReview/);
  assert.equal((await send(other, 'get', url)).status, 404);
  assert.equal((await send(athlete, 'get', `${base}/realized-calendar?from=${start}&to=${shiftFitnessDay(start, 42)}`)).status, 422);
  assert.equal((await send(athlete, 'get', `${base}/realized-calendar`)).status, 422);

  config.strava.usageApproved = false;
  assert.deepEqual(ok(await send(athlete, 'get', url)).activities.map(row => row.id), [auto.activity.id, ambiguous.activity.id, duplicate.id]);
  assert.equal((await send(athlete, 'get', `${base}/activities/${stravaId}`)).status, 404);
  config.strava.usageApproved = true;
  await pool.query("UPDATE strava_connections SET status='reauthorize' WHERE athlete_id=$1", [athleteId]);
  assert.deepEqual(ok(await send(athlete, 'get', url)).activities.map(row => row.id), [auto.activity.id, ambiguous.activity.id, duplicate.id]);
  assert.equal((await send(athlete, 'get', `${base}/activities/${stravaId}`)).status, 404);
  assert.equal((await pool.query('SELECT id FROM session_executions WHERE plan_id=$1', [draft.id])).rows.length, 0);
});
