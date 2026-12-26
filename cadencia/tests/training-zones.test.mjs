import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../server/app.mjs';
import { loadConfig } from '../server/config.mjs';
import { bootstrapAdmin, migrate } from '../server/database.mjs';
import { fitnessToday } from '../server/fitness-estimates.mjs';
import { normalizeDocument } from '../server/validation.mjs';
import { keepBlockZoneSnapshot, resolveZoneSelection, zonePrescription, normalizeTrainingZoneProfile } from '../public/training-zones.mjs';
import { renderZonePicker } from '../public/training-zones-ui.mjs';
import { estimatePlannedTss } from '../public/training-load.mjs';
import { validateSession } from '../public/validation.mjs';
import { createMemoryPool } from './memory-database.mjs';

const origin = 'http://localhost:3000', password = 'Cadencia-zones-test-only!';
const real = process.env.CADENCIA_TEST_POSTGRES === '1';
const zone = (lower, upper, id = 'easy', name = 'Leve') => ({ id, name, lower, upper });
const profile = (sport, basis, reference, zones = [zone(70, 80)]) => ({ id: 'zone-profile', version: 1, name: 'Configuração do atleta', sport, basis, reference, zones });
const session = (sport, prescription) => ({
  name: 'Sessão de teste', sport, classification: 'E', notes: '',
  blocks: [{ stage: 'main', kind: 'continuous', work: { value: 60, unit: 'min' }, ...prescription }],
});
const manual = value => ({ type: 'manual', value });
const documentFor = custom => ({
  schema: 1, name: 'Plano', athlete: 'Atleta', start: fitnessToday(), totalWeeks: 2, frequency: 3,
  mesocycles: [{ id: randomUUID(), phase: 'Base', weeks: 2 }], schedule: { 1: [{ id: randomUUID(), day: 1, sport: custom.sport, classification: custom.classification, custom }], 2: [] }, completed: false,
});

test('as referências resolvem alvos concretos adequados a cada modalidade e preservam a base da prescrição', () => {
  const ft = zonePrescription(profile('bike', 'ftp', manual(250)), 'easy');
  assert.deepEqual(ft.intensity, { powerMin: 175, powerMax: 200 });
  assert.equal(ft.zoneSnapshot.basis, 'ftp');
  const cp = zonePrescription(profile('bike', 'cp', manual(300), [zone(79, 81)]), 'easy');
  assert.deepEqual(cp.intensity, { powerMin: 237, powerMax: 243 });
  const load = estimatePlannedTss(session('bike', cp), { FTP: 300 });
  assert.equal(load.points, 64);
  assert.equal(load.basis, 'FTP');
  assert.equal(estimatePlannedTss(session('bike', cp), { CP: 300 }).available, false);

  const hr = zonePrescription(profile('general', 'lthr', manual(160)), 'easy');
  assert.deepEqual(hr.intensity, { hrMin: 112, hrMax: 128 });
  assert.deepEqual(zonePrescription(profile('bike', 'lthr', manual(170)), 'easy').intensity, { hrMin: 119, hrMax: 136 });
  assert.deepEqual(zonePrescription(profile('general', 'hr', null, [zone(130, 142)]), 'easy').intensity, { hrMin: 130, hrMax: 142 });
  assert.deepEqual(zonePrescription(profile('general', 'rpe', null, [zone(3, 4)]), 'easy').intensity, { rpe: 3.5 });
  assert.equal(validateSession(session('strength', hr)).length, 0);
  assert.equal(validateSession(session('run', hr))[0].field, 'blocks.0.zoneSnapshot');
  assert.throws(() => resolveZoneSelection([profile('bike', 'ftp', manual(250))], 'run', 'zone-profile:easy'), { status: 422 });

  const cs = zonePrescription(profile('run', 'cs', manual(4), [zone(80, 100)]), 'easy');
  assert.deepEqual(cs.intensity, { paceFast: '4:10', paceSlow: '5:13' });
  const ltp = zonePrescription(profile('run', 'ltp', manual(280), [zone(80, 100)]), 'easy');
  assert.deepEqual(ltp.intensity, { paceFast: '4:40', paceSlow: '5:50' });
  for (const [raceDistanceMeters, raceTimeSeconds] of [[5000, 1170], [10000, 2410], [21097.5, 5460], [42195, 12000]]) {
    const applied = zonePrescription(profile('run', 'vdot', { type: 'race', raceDistanceMeters, raceTimeSeconds }), 'easy');
    assert.equal(applied.prescription, 'pace');
    assert.equal(applied.zoneSnapshot.reference.raceDistanceMeters, raceDistanceMeters);
    assert.ok(applied.zoneSnapshot.reference.value > 40);
  }
});

test('as faixas são normalizadas e o snapshot continua coerente sem consultar o perfil atual', () => {
  const own = profile('run', 'pace', null, [zone(245, 270, 'fast', 'Rápido'), zone(300, 350)]);
  assert.deepEqual(normalizeTrainingZoneProfile(own).zones.map(item => item.id), ['easy', 'fast']);
  assert.throws(() => normalizeTrainingZoneProfile({ ...own, zones: [zone(250, 300), zone(280, 350, 'other', 'Outra')] }), /sobrepor/);
  assert.throws(() => normalizeTrainingZoneProfile({ ...own, sport: 'bike' }), /modalidade/);
  assert.throws(() => normalizeTrainingZoneProfile(profile('run', 'lthr', manual(65), [zone(30, 50)])), /editor aceita/);
  const block = { ...zonePrescription(own, 'easy'), stage: 'main', kind: 'continuous', work: { value: 30, unit: 'min' } };
  assert.deepEqual(keepBlockZoneSnapshot(block, { ...block, work: { value: 45, unit: 'min' } }, 'run'), block.zoneSnapshot);
  assert.equal(keepBlockZoneSnapshot(block, { ...block, intensity: { ...block.intensity, paceFast: '4:30' } }, 'run'), null);
  const rendered = renderZonePicker(block, 0, [], 'run');
  assert.match(rendered, /Zona aplicada.*Configuração do atleta.*Leve/);
  assert.doesNotMatch(rendered, /<select/);
  assert.match(renderZonePicker({}, 2, [own], 'run'), /data-training-zone-block="2"/);
  assert.equal(renderZonePicker({}, 0, [own], 'bike'), '');
  const doc = documentFor({ ...session('run', block), blocks: [{ ...block, zoneSnapshot: { ...block.zoneSnapshot, ignored: true } }] });
  assert.deepEqual(normalizeDocument(doc, 'Atleta').schedule[1][0].custom.blocks[0].zoneSnapshot, block.zoneSnapshot);
});

async function database() {
  if (!real) { const pool = createMemoryPool(); return { pool, close: () => pool.end() }; }
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString);
  assert.notEqual(connectionString, process.env.DATABASE_URL);
  const schema = `training_zones_${randomUUID().replaceAll('-', '')}`;
  const ssl = process.env.TEST_DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false;
  const control = new pg.Pool({ connectionString, ssl, max: 1 });
  await control.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString, ssl, max: 4, options: `-c search_path=${schema}` });
  return { pool, close: async () => {
    await pool.end();
    try { await control.query(`DROP SCHEMA "${schema}" CASCADE`); } finally { await control.end(); }
  } };
}

const send = (actor, method, path, body) => {
  let req = actor.client[method](path).set('Origin', origin);
  if (actor.csrf) req = req.set('X-CSRF-Token', actor.csrf);
  return body === undefined ? req : req.send(body);
};
const ok = (response, status = 200) => {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
};

test(`perfis por atleta, permissões, versões e alvo preservado no plano e biblioteca (${real ? 'PostgreSQL' : 'pg-mem'})`, async t => {
  const db = await database();
  t.after(db.close);
  await migrate(db.pool);
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: origin, ADMIN_EMAIL: 'coach-zone@example.test', ADMIN_NAME: 'Treinador treinador', ADMIN_PASSWORD: password });
  await bootstrapAdmin(db.pool, config);
  const app = await createApp({ pool: db.pool, config });
  const coach = { client: request.agent(app) };
  coach.csrf = ok(await send(coach, 'post', '/api/auth/login', { email: config.adminEmail, password })).csrfToken;
  async function register(name) {
    const actor = { client: request.agent(app) };
    const { user, csrfToken } = ok(await send(actor, 'post', '/api/auth/register', { role: 'athlete', name, email: `${name}@example.test`, password }), 201);
    return { ...actor, user, csrf: csrfToken };
  }
  const athlete = await register('zonas-atleta');
  const other = await register('zonas-outro');
  await db.pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[athlete.user.id]);
  const code = ok(await send(coach, 'post', '/api/connections/codes', { email: athlete.user.email, name: athlete.user.name }), 201).code;
  athlete.csrf = ok(await send(athlete, 'post', '/api/connections/redeem', { code })).csrfToken;
  const base = `/api/athletes/${athlete.user.id}`, endpoint = `${base}/training-zones`;
  const otherBase = `/api/athletes/${other.user.id}`;
  const date = fitnessToday();
  const assess = (actor, path, value) => send(actor, 'post', `${path}/assessments`, { metric: 'FTP', method: 'manual', value, assessedAt: date, notes: 'Aferido em avaliação de teste.' });
  const measured = ok(await assess(coach, base, 240), 201).assessment;
  const foreign = ok(await assess(other, otherBase, 200), 201).assessment;
  const input = { sport: 'bike', name: 'Potência principal', basis: 'ftp', reference: { type: 'assessment', assessmentId: measured.id, value: 999 }, zones: [zone(75, 85)] };
  assert.equal((await request(app).get(endpoint)).status, 401);
  assert.equal((await other.client.get(endpoint)).status, 404);
  assert.equal((await send(athlete, 'post', endpoint, input)).status, 403);
  assert.equal((await send(coach, 'post', endpoint, { ...input, reference: { type: 'assessment', assessmentId: foreign.id } })).status, 422);
  const inserted = ok(await send(coach, 'post', endpoint, input), 201).profile;
  assert.equal(inserted.reference.value, 240);
  assert.equal(inserted.reference.assessedAt, date);
  assert.equal(inserted.version, 1);
  const athleteView = ok(await athlete.client.get(endpoint));
  assert.equal(athleteView.canManage, false);
  assert.deepEqual(athleteView.profiles[0], inserted);
  assert.equal(athleteView.references.FTP.value, 240);
  // FTP saved by the coach gives Coggan's levels at once, for athlete and coach alike.
  const coggan = athleteView.standard.find(system => system.id === 'coggan');
  assert.equal(coggan.reference.value, 240);
  assert.deepEqual(coggan.zones.map(item => item.wattsUpper), [132, 180, 216, 252, 288, 360, null]);
  assert.equal(coggan.profile.id, 'auto-coggan');
  assert.deepEqual(ok(await coach.client.get(endpoint)).standard.map(system => system.id), ['coggan']);
  assert.equal(ok(await coach.client.get(endpoint)).canManage, true);
  const otherOwn = { name: 'FC geral', sport: 'general', basis: 'hr', zones: [zone(120, 140)] };
  assert.equal(ok(await send(other, 'post', `${otherBase}/training-zones`, otherOwn), 201).profile.sport, 'general');

  const savedZone = zonePrescription(inserted, 'easy');
  const custom = session('bike', savedZone), draft = documentFor(custom);
  const savedPlan = ok(await send(coach, 'post', '/api/plans', { athleteId: athlete.user.id, document: draft }), 201).plan;
  const library = ok(await send(coach, 'post', `${base}/library`, { name: custom.name, type: 'easy', levels: ['intermediate'], session: custom }), 201).personalSession;
  assert.deepEqual(library.session.blocks[0].zoneSnapshot, savedZone.zoneSnapshot);
  const itemUrl = `${endpoint}/${inserted.id}`, edited = { ...input, name: 'FTP ajustada', zones: [zone(80, 90)], version: inserted.version };
  assert.equal(ok(await send(coach, 'put', itemUrl, edited)).profile.version, 2);
  assert.equal((await send(coach, 'put', itemUrl, edited)).status, 409);
  assert.equal((await send(coach, 'delete', itemUrl, { version: 1 })).status, 409);
  assert.equal(ok(await send(coach, 'delete', itemUrl, { version: 2 })).deleted, true);
  assert.deepEqual(ok(await athlete.client.get(endpoint)).profiles, []);
  const frozen = ok(await coach.client.get(`/api/plans/${savedPlan.id}`)).plan.document.schedule[1][0].custom.blocks[0];
  assert.deepEqual(frozen.zoneSnapshot, savedZone.zoneSnapshot);
  assert.deepEqual(frozen.intensity, { powerMin: 180, powerMax: 204 });
});
