import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import request from 'supertest';
import { fetchAthleteLibrary, planLibraryCandidates } from '../public/plan-library-ui.mjs';
import { zonePrescription } from '../public/training-zones.mjs';
import { createApp } from '../server/app.mjs';
import { loadConfig } from '../server/config.mjs';
import { bootstrapAdmin, migrate } from '../server/database.mjs';
import { createMemoryPool } from './memory-database.mjs';

const ORIGIN = 'http://localhost:3000';
const PASSWORD = 'library-batch-tests-only--1';
const postgres = process.env.CADENCIA_TEST_POSTGRES === '1';

async function makeTestDatabase() {
  if (!postgres) {
    const pool = createMemoryPool();
    return { pool, close: () => pool.end() };
  }
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString);
  assert.notEqual(connectionString, process.env.DATABASE_URL);
  const schema = `plan_library_${randomUUID().replaceAll('-', '')}`;
  const ssl = process.env.TEST_DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false;
  const control = new pg.Pool({ connectionString, ssl, max: 1 });
  await control.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString, ssl, max: 6, options: `-c search_path=${schema}` });
  return { pool, close: async () => {
    await pool.end();
    try { await control.query(`DROP SCHEMA "${schema}" CASCADE`); }
    finally { await control.end(); }
  }};
}

function world(app) {
  return { client: request.agent(app) };
}

function send(actor, method, url, body) {
  const msg = actor.client[method](url).set('Origin', ORIGIN);
  if (actor.csrf) msg.set('X-CSRF-Token', actor.csrf);
  return body === undefined ? msg : msg.send(body);
}

function expectStatus(response, status) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
}

function makeSlot(name, sport, id, day, classification = 'E') {
  return {
    id, day, sport, classification,
    custom: {
      name, sport, classification, notes: 'Orientação preservada.',
      blocks: [{ stage: 'main', kind: 'continuous', work: { value: 30, unit: 'min' }, prescription: 'rpe', intensity: { rpe: 3 } }],
    },
  };
}

function planDocument(name, templateId) {
  const run = makeSlot('Corrida contínua', 'run', 'corrida-prova', 2);
  const bike = makeSlot('Pedal longo', 'bike', 'pedal-longo', 2, 'L');
  run.time = '07:00';
  bike.time = '08:00';
  run.combination = { id: 'combinado', name: 'Combinado', order: 1, transitionMinutes: 0 };
  bike.combination = { ...run.combination, order: 2, transitionMinutes: 12 };
  const template = { id: 'modelo-intacto', day: 4, sport: 'run', classification: 'E', templateId };
  const strength = { id: 'reserva-de-forca', day: 6, sport: 'strength', classification: 'E', custom: { name: 'Musculação', sport: 'strength', classification: 'E', notes: '', allocationOnly: true, blocks: [] } };
  return {
    schema: 1, name: 'Treinos do atleta', athlete: name, start: '2026-11-30', totalWeeks: 2, frequency: 3,
    mesocycles: [{ id: 'base', phase: 'Base', weeks: 2 }], weekPhases: {},
    schedule: { 1: [bike, template, run, strength], 2: [makeSlot('Corrida regenerativa', 'run', 'regenerativo', 1)] },
    completed: false,
  };
}

test('prévia separa etapas prescritas de modelos intactos e reservas', () => {
  const plan = planDocument('Atleta', 'catalog-test');
  const before = structuredClone(plan);
  const week = planLibraryCandidates(plan, { selectedWeek: 1, scope: 'week', level: 'intermediate' });
  assert.deepEqual(week.map(item => [item.sessionId, item.type, item.levels]), [
    ['corrida-prova', 'easy', ['intermediate']], ['pedal-longo', 'long', ['intermediate']],
  ]);
  assert.deepEqual(week.map(item => item.order), [1, 2]);
  assert.deepEqual(planLibraryCandidates(plan, { scope: 'plan' }).map(item => item.sessionId), ['corrida-prova', 'pedal-longo', 'regenerativo']);
  assert.deepEqual(plan, before);
});

test(`biblioteca grava uma seleção de rascunho com autorização e idempotência (${postgres ? 'PostgreSQL' : 'pg-mem'})`, async t => {
  const { pool, close } = await makeTestDatabase();
  t.after(close);
  await migrate(pool);
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: ORIGIN, ADMIN_EMAIL: 'library-owner@example.test', ADMIN_NAME: 'Treinador', ADMIN_PASSWORD: PASSWORD });
  await bootstrapAdmin(pool, config);
  const app = await createApp({ pool, config });
  const coach = world(app);
  const login = expectStatus(await send(coach, 'post', '/api/auth/login', { email: config.adminEmail, password: PASSWORD }), 200);
  coach.csrf = login.csrfToken;
  const register = async (name, email) => {
    const actor = world(app);
    const result = expectStatus(await send(actor, 'post', '/api/auth/register', { name, email, password: PASSWORD, role: 'athlete', coachingPreference: 'solo' }), 201);
    return { ...actor, csrf: result.csrfToken, user: result.user };
  };
  const linked = await register('Atleta vinculado', 'library-linked@example.test');
  const solo = await register('Atleta independente', 'library-solo@example.test');
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[linked.user.id]);
  const { code } = expectStatus(await send(coach, 'post', '/api/connections/codes', { name: linked.user.name, email: linked.user.email }), 201);
  const accepted = expectStatus(await send(linked, 'post', '/api/connections/redeem', { code }), 200);
  linked.csrf = accepted.csrfToken;
  const global = expectStatus(await send(coach, 'get', '/api/library'), 200);
  const document = planDocument(linked.user.name, global.sessions[0].id);
  const { plan } = expectStatus(await send(coach, 'post', '/api/plans', { athleteId: linked.user.id, document }), 201);
  const draft = structuredClone(plan.document);
  const block = draft.schedule[1].find(slot => slot.id === 'corrida-prova').custom.blocks[0];
  block.work.value = 42;
  const target = zonePrescription({
    id: randomUUID(), version: 1, name: 'FC corrida', sport: 'run', basis: 'hr',
    zones: [{ id: 'leve', name: 'Leve', lower: 130, upper: 150 }],
  }, 'leve');
  Object.assign(block, target);
  const items = [
    { sessionId: 'corrida-prova', type: 'easy', levels: ['beginner', 'advanced'] },
    { sessionId: 'pedal-longo', type: 'long', levels: ['intermediate'] },
    { sessionId: 'regenerativo', type: 'easy', levels: ['beginner'] },
  ];
  const body = { planId: plan.id, version: plan.version, batchId: randomUUID(), document: draft, items };
  const path = `/api/athletes/${linked.user.id}/library/batch`;
  const library = `/api/library?athleteId=${linked.user.id}`;
  assert.equal((await send(linked, 'post', path, body)).status, 403);
  assert.equal((await send(solo, 'post', path, body)).status, 404);
  assert.equal((await send(coach, 'post', path, { ...body, planId: randomUUID() })).status, 404);
  assert.equal((await send(coach, 'post', path, { ...body, version: plan.version + 1 })).status, 409);
  assert.equal((await send(coach, 'post', path, { ...body, items: [items[0], items[0]] })).status, 422);
  for (const sessionId of ['modelo-intacto', 'reserva-de-forca', 'fora-do-plano']) {
    assert.equal((await send(coach, 'post', path, { ...body, items: [items[0], { ...items[1], sessionId }] })).status, 422);
  }
  assert.equal(expectStatus(await send(coach, 'get', library), 200).personalSessions.length, 0);

  const first = expectStatus(await send(coach, 'post', path, body), 201);
  const retry = expectStatus(await send(coach, 'post', path, body), 200);
  assert.equal(first.replayed, false);
  assert.deepEqual(retry, { ...first, replayed: true });
  const conflict = await send(coach, 'post', path, { ...body, items: items.slice(0, 1) });
  assert.equal(conflict.status, 409);
  const copies = expectStatus(await send(coach, 'get', library), 200).personalSessions;
  assert.equal(copies.length, items.length);
  const renamed = copies.find(model => model.name === 'Corrida contínua');
  assert.equal(renamed.session.blocks[0].work.value, 42);
  assert.deepEqual(renamed.session.blocks[0].zoneSnapshot, target.zoneSnapshot);
  assert.deepEqual(renamed.levels, ['beginner', 'advanced']);
  assert.equal(renamed.session.notes, 'Orientação preservada.');
  assert.equal(renamed.session.day, undefined);
  assert.equal(renamed.session.time, undefined);
  assert.equal(renamed.session.combination, undefined);
  const unchanged = expectStatus(await send(coach, 'get', `/api/plans/${plan.id}`), 200).plan;
  assert.equal(unchanged.version, plan.version);
  assert.equal(unchanged.hasPublished, false);
  assert.deepEqual(unchanged.document, plan.document);

  const seen = await fetchAthleteLibrary(async url => expectStatus(await send(coach, 'get', `${url}&personalPageSize=1`), 200), linked.user.id);
  assert.deepEqual(seen.personalSessions.map(row => row.id), copies.map(row => row.id));

  const ownDocument = planDocument(solo.user.name, global.sessions[0].id);
  const { plan: ownPlan } = expectStatus(await send(solo, 'post', '/api/plans', { athleteId: solo.user.id, document: ownDocument }), 201);
  const ownPath = `/api/athletes/${solo.user.id}/library/batch`;
  assert.equal((await send(solo, 'post', ownPath, { ...body, planId: ownPlan.id, version: ownPlan.version, document: ownPlan.document, items: items.slice(0, 1) })).status, 201);

  await t.test('requisições simultâneas ao mesmo lote criam uma única cópia', { skip: !postgres }, async () => {
    const concurrent = { ...body, batchId: randomUUID(), items: items.slice(0, 1) };
    const responses = await Promise.all([send(coach, 'post', path, concurrent), send(coach, 'post', path, concurrent)]);
    assert.deepEqual(responses.map(reply => reply.status).sort(), [200, 201]);
    assert.deepEqual(responses[0].body.saved, responses[1].body.saved);
  });
});
