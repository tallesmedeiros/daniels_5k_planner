import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import request from 'supertest';
import pg from 'pg';
import { createMemoryPool } from './memory-database.mjs';
import { migrate } from '../server/database.mjs';
import { installRunnerProfile, runnerProfileForPlanner } from '../server/runner-profile.mjs';
import { createRunnerProfileClassifier } from '../server/runner-profile-classifier.mjs';

const ORIGIN = 'http://localhost:3000', real = process.env.CADENCIA_TEST_POSTGRES === '1';
const NOW = new Date('2026-03-15T15:00:00Z');

async function database() {
  if (!real) { const pool = createMemoryPool(); return { pool, close: () => pool.end() }; }
  const connectionString = process.env.TEST_DATABASE_URL; assert.ok(connectionString); assert.notEqual(connectionString, process.env.DATABASE_URL);
  const schema = 'runner_' + randomUUID().replaceAll('-', ''), ssl = process.env.TEST_DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false;
  const control = new pg.Pool({ connectionString, ssl, max: 1 }); await control.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString, ssl, max: 8, options: '-c search_path=' + schema });
  return { pool, close: async () => { await pool.end(); try { await control.query(`DROP SCHEMA "${schema}" CASCADE`); } finally { await control.end(); } } };
}

const NARRATIVE = 'Corro há 6 anos, faço meias maratonas. Tive fascite plantar no pé esquerdo em 2024 e ela volta quando aumento o volume. Trabalho 10 horas por dia e durmo umas 5 horas por noite. Tomo propranolol há 2 anos para enxaqueca.';

/** Messages API stand-in behind the official SDK: answers from a queue and records every request. */
function fakeAnthropic() {
  const calls = [], queue = [];
  const message = (body, stop_reason = 'end_turn') => ({
    id: 'msg_' + calls.length, type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason, stop_details: null,
    content: body === null ? [] : [{ type: 'text', text: typeof body === 'string' ? body : JSON.stringify(body) }], usage: { input_tokens: 10, output_tokens: 10 },
  });
  async function fetchImpl(url, init) {
    calls.push({ url: String(url), headers: Object.fromEntries(new Headers(init.headers)), body: JSON.parse(init.body) });
    const next = queue.shift() ?? { body: { summary: 'Sem restrições.', insufficientInformation: false, restrictions: [], medicalClearance: { required: false, reasons: [] } } };
    if (next.status) return new Response(JSON.stringify({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }), { status: next.status, headers: { 'content-type': 'application/json' } });
    return new Response(JSON.stringify(message(next.body, next.stop)), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return { calls, queue, fetchImpl };
}

const classification = {
  summary: 'Corredor experiente com fascite recorrente, sono curto e betabloqueador.',
  insufficientInformation: false,
  restrictions: [
    { type: 'musculoskeletal', severity: 'moderate', summary: 'Fascite plantar recorrente com aumento de volume.', evidence: 'Tive fascite plantar no pé esquerdo em 2024 e ela volta quando aumento o volume', heartRateAffected: null },
    { type: 'sleep', severity: 'high', summary: 'Dorme cerca de 5 horas.', evidence: 'durmo umas 5 horas por noite', heartRateAffected: null },
    { type: 'medication', severity: 'moderate', summary: 'Propranolol de uso contínuo.', evidence: 'Tomo propranolol há 2 anos', heartRateAffected: true },
    // Not in the text: must be discarded, never shown as a finding.
    { type: 'medical_condition', severity: 'high', summary: 'Asma.', evidence: 'tenho asma desde criança', heartRateAffected: null },
  ],
  medicalClearance: { required: false, reasons: [] },
};

test('perfil do corredor: consentimento, análise, confirmação e calibração (' + (real ? 'PostgreSQL' : 'pg-mem') + ')', async t => {
  const db = await database(); t.after(db.close); const { pool } = db; await migrate(pool);
  const ids = { coach: randomUUID(), other: randomUUID(), a: randomUUID(), b: randomUUID(), solo: randomUUID() };
  for (const label of ['coach', 'other']) await pool.query('INSERT INTO users(id,email,name,password_hash,role) VALUES($1,$2,$3,$4,$5)', [ids[label], label + '@test.invalid', 'Treinador ' + label, 'x', 'coach']);
  for (const label of ['a', 'b']) await pool.query('INSERT INTO users(id,email,name,password_hash,role,coach_id,profile) VALUES($1,$2,$3,$4,$5,$6,$7)', [ids[label], label + '@test.invalid', 'Atleta Nome ' + label, 'x', 'athlete', ids.coach, JSON.stringify({ level: 'intermediate' })]);
  await pool.query('INSERT INTO users(id,email,name,password_hash,role,profile) VALUES($1,$2,$3,$4,$5,$6)', [ids.solo, 'solo@test.invalid', 'Solo', 'x', 'athlete', JSON.stringify({ level: 'advanced' })]);

  const api = fakeAnthropic();
  const classifier = createRunnerProfileClassifier({ config: { runnerProfile: { enabled: true, apiKey: 'sk-ant-test', model: 'claude-opus-5-6' } }, fetchImpl: api.fetchImpl });
  const v2 = {
    async authorizeAthlete(req, id) {
      const user = (await pool.query('SELECT * FROM users WHERE id=$1', [id])).rows[0];
      if (!user || user.role !== 'athlete') throw Object.assign(Error('Atleta não encontrado.'), { status: 404 });
      if (req.user.id === user.id || (req.user.role === 'coach' && user.coach_id === req.user.id)) return user;
      throw Object.assign(Error('Atleta não encontrado.'), { status: 404 });
    },
  };
  const build = selected => {
    const app = express(); app.use(express.json());
    app.use((req, _res, next) => { const label = req.headers['x-test-user']; if (ids[label]) req.user = { id: ids[label], role: ['coach', 'other'].includes(label) ? 'coach' : 'athlete' }; next(); });
    const asyncRoute = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
    const authenticated = (req, _res, next) => (req.user ? next() : next(Object.assign(Error('Login'), { status: 401 })));
    const csrf = (req, _res, next) => (req.headers['x-csrf-token'] === 'csrf' && req.headers.origin === ORIGIN ? next() : next(Object.assign(Error('CSRF'), { status: 403 })));
    const counts = new Map();
    const rateLimit = async (key, max) => { counts.set(key, (counts.get(key) || 0) + 1); if (counts.get(key) > max) throw Object.assign(Error('Muitas tentativas.'), { status: 429 }); };
    installRunnerProfile(app, { pool, authenticated, csrf, limit: () => (_req, _res, next) => next(), rateLimit, asyncRoute, v2, classifier: selected, now: () => NOW });
    app.use((error, _req, res, _next) => res.status(error.status || 500).json({ error: error.message, details: error.details }));
    return app;
  };
  const app = build(classifier);
  const send = (method, path, user, body = {}) => request(app)[method](path).set('X-Test-User', user).set('Origin', ORIGIN).set('X-CSRF-Token', 'csrf').send(body);
  const read = (path, user) => request(app).get(path).set('X-Test-User', user);
  const base = id => `/api/athletes/${id}/runner-profile`;

  await t.test('acesso: só o atleta escreve; treinador de outro atleta não enxerga', async () => {
    assert.equal((await request(app).get(base(ids.a))).status, 401);
    assert.equal((await read(base(ids.a), 'other')).status, 404);
    assert.equal((await read(base(ids.a), 'b')).status, 404);
    const empty = await read(base(ids.a), 'a');
    assert.equal(empty.status, 200);
    assert.equal(empty.body.narrative, ''); assert.equal(empty.body.consent.given, false); assert.equal(empty.body.confirmed, null);
    assert.deepEqual(empty.body.viewer, { canEditNarrative: true, canConfirm: false, canCalibrate: false });
    assert.equal(empty.body.heuristics, undefined);
    assert.equal((await send('put', base(ids.a) + '/narrative', 'coach', { narrative: 'x', consent: true })).status, 403);
    assert.equal((await send('put', base(ids.a) + '/narrative', 'a', { narrative: 'x' })).status, 422);
    assert.equal((await send('put', base(ids.a) + '/narrative', 'a', { narrative: 'x'.repeat(6001), consent: false })).status, 422);
    assert.equal((await request(app).put(base(ids.a) + '/narrative').set('X-Test-User', 'a').send({ narrative: 'x', consent: false })).status, 403);
  });

  await t.test('sem consentimento o texto é salvo e nada é enviado ao serviço de IA', async () => {
    const saved = await send('put', base(ids.a) + '/narrative', 'a', { narrative: '  ' + NARRATIVE + '  ', consent: false });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.narrative, NARRATIVE);
    assert.equal(saved.body.consent.given, false); assert.equal(saved.body.suggestion, null);
    assert.equal(api.calls.length, 0);
    assert.equal((await send('post', base(ids.a) + '/analysis', 'coach')).status, 422);
    assert.equal(api.calls.length, 0);
  });

  await t.test('com consentimento: envia só o relato e descarta achados sem trecho literal', async () => {
    api.queue.push({ body: classification });
    const saved = await send('put', base(ids.a) + '/narrative', 'a', { narrative: NARRATIVE, consent: true });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.analyzed, true);
    assert.equal(api.calls.length, 1);
    const call = api.calls[0];
    assert.match(call.url, /\/v1\/messages/);
    assert.ok([call.headers['x-api-key'], call.headers.authorization].some(value => value?.endsWith('sk-ant-test')));
    assert.equal(call.body.model, 'claude-opus-5-6');
    assert.equal(call.body.output_config.format.type, 'json_schema');
    assert.equal(call.body.output_config.effort, 'medium');
    assert.equal(call.body.fallbacks, 'default');
    assert.match(call.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
    const sent = JSON.stringify(call.body);
    assert.ok(sent.includes('fascite plantar'));
    for (const secret of ['Atleta Nome a', 'a@test.invalid', ids.a, ids.coach, 'Treinador']) assert.ok(!sent.includes(secret), 'não envia ' + secret);
    assert.equal(call.body.metadata, undefined);

    const suggestion = saved.body.suggestion;
    assert.equal(suggestion.category, 'intermediate_restricted');
    assert.deepEqual(suggestion.restrictions.map(item => item.type), ['musculoskeletal', 'sleep', 'medication']);
    assert.equal(suggestion.restrictions.find(item => item.type === 'medication').heartRateAffected, true);
    assert.equal(suggestion.discardedWithoutEvidence, 1);
    assert.equal(suggestion.stale, false);
    assert.equal(suggestion.model, 'claude-opus-5-6');
    assert.equal(saved.body.consent.given, true);

    // Same text again: no new request.
    await send('put', base(ids.a) + '/narrative', 'a', { narrative: NARRATIVE, consent: true });
    assert.equal(api.calls.length, 1);
    assert.equal((await runnerProfileForPlanner(pool, ids.a)).status, 'pending');
  });

  await t.test('o treinador confirma e calibra; o atleta não vê nem altera a calibração', async () => {
    const coachView = await read(base(ids.a), 'coach');
    assert.deepEqual(coachView.body.viewer, { canEditNarrative: false, canConfirm: true, canCalibrate: true });
    assert.equal(coachView.body.heuristics.appliesToPlans, false);
    assert.equal((await send('put', base(ids.a) + '/confirmation', 'a', { category: 'intermediate_unrestricted', restrictions: [] })).status, 403);
    assert.equal((await send('put', base(ids.a) + '/confirmation', 'coach', { category: 'intermediate_restricted', restrictions: [] })).status, 422);
    assert.equal((await send('put', base(ids.a) + '/confirmation', 'coach', { category: 'advanced_unrestricted', restrictions: [{ type: 'sleep', severity: 'low' }] })).status, 422);
    assert.equal((await send('put', base(ids.a) + '/confirmation', 'coach', { category: 'intermediate_restricted', restrictions: [{ type: 'sleep', severity: 'extreme' }] })).status, 422);

    const restrictions = coachView.body.suggestion.restrictions.map(item => ({ ...item, severity: item.type === 'sleep' ? 'moderate' : item.severity }));
    const confirmed = await send('put', base(ids.a) + '/confirmation', 'coach', { category: 'intermediate_restricted', restrictions });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.confirmed.category, 'intermediate_restricted');
    assert.equal(confirmed.body.confirmed.confirmedByName, 'Treinador coach');
    assert.equal(confirmed.body.confirmed.narrativeChanged, false);
    const values = confirmed.body.heuristics.values;
    assert.equal(values.growthPercent, 2.5); assert.equal(values.maxRunSessions, 3);
    assert.equal(values.avoidHeartRate, true); assert.equal(values.recoveryEveryWeeks, 4);
    assert.equal(confirmed.body.heuristics.sources.maxRunSessions, 'musculoskeletal');

    assert.equal((await send('put', base(ids.a) + '/calibration', 'a', { calibration: {} })).status, 403);
    const invalid = await send('put', base(ids.a) + '/calibration', 'coach', { calibration: { growthPercent: 12, crossTrainingModes: ['kayak'] } });
    assert.equal(invalid.status, 422); assert.equal(invalid.body.details.length, 2);
    const calibrated = await send('put', base(ids.a) + '/calibration', 'coach', { calibration: { maxRunSessions: 2, crossTrainingModes: ['elliptical', 'bike'], recoveryEveryWeeks: 'none', volumePercent: null } });
    assert.equal(calibrated.status, 200);
    const h = calibrated.body.heuristics;
    assert.equal(h.values.maxRunSessions, 2); assert.equal(h.defaults.maxRunSessions, 3);
    assert.deepEqual(h.values.crossTrainingModes, ['elliptical', 'bike']);
    assert.equal(h.values.recoveryEveryWeeks, null); assert.equal(h.values.volumePercent, 95);
    assert.deepEqual(h.overridden.sort(), ['crossTrainingModes', 'maxRunSessions', 'recoveryEveryWeeks']);

    const athleteView = await read(base(ids.a), 'a');
    assert.equal(athleteView.body.heuristics, undefined);
    assert.equal(athleteView.body.attentionTerms, undefined);
    assert.equal(athleteView.body.confirmed.label, 'Intermediário com restrições');

    const planner = await runnerProfileForPlanner(pool, ids.a);
    assert.equal(planner.status, 'confirmed'); assert.equal(planner.level, 'intermediate');
    assert.equal(planner.heuristics.maxRunSessions, 2); assert.equal(planner.narrativeChanged, false);
  });

  await t.test('relato alterado: nova análise e aviso de que a confirmação é anterior ao texto', async () => {
    api.queue.push({ body: { ...classification, restrictions: classification.restrictions.slice(0, 1) } });
    const changed = NARRATIVE + ' Agora durmo bem.';
    const saved = await send('put', base(ids.a) + '/narrative', 'a', { narrative: changed, consent: true });
    assert.equal(api.calls.length, 2);
    assert.equal(saved.body.confirmed.narrativeChanged, true);
    assert.equal(saved.body.suggestion.restrictions.length, 1);
    assert.equal((await runnerProfileForPlanner(pool, ids.a)).narrativeChanged, true);
  });

  await t.test('falhas da IA ficam registradas sem perder o texto', async () => {
    api.queue.push({ body: null, stop: 'refusal' });
    const refused = await send('put', base(ids.a) + '/narrative', 'a', { narrative: NARRATIVE + ' Corro de manhã.', consent: true });
    assert.equal(refused.status, 200);
    assert.equal(refused.body.analyzed, false);
    assert.match(refused.body.analysisError, /manualmente/);
    assert.match(refused.body.suggestionError, /manualmente/);
    assert.equal(refused.body.suggestion.stale, true);

    api.queue.push({ status: 401 });
    const rejected = await send('post', base(ids.a) + '/analysis', 'coach');
    assert.equal(rejected.status, 200);
    assert.match(rejected.body.analysisError, /chave da API/);

    // An answer that misses the schema is resent once.
    api.queue.push({ body: null, stop: 'schema_enforcement_failed' }, { body: classification });
    const before = api.calls.length;
    const retried = await send('post', base(ids.a) + '/analysis', 'a');
    assert.equal(api.calls.length, before + 2);
    assert.equal(retried.body.analyzed, true); assert.equal(retried.body.suggestionError, null);
  });

  await t.test('retirar o consentimento apaga a sugestão e mantém a decisão do treinador', async () => {
    const revoked = await send('put', base(ids.a) + '/narrative', 'a', { narrative: NARRATIVE, consent: false });
    assert.equal(revoked.body.consent.given, false);
    assert.equal(revoked.body.suggestion, null);
    assert.equal(revoked.body.confirmed.category, 'intermediate_restricted');
    const count = api.calls.length;
    assert.equal((await send('post', base(ids.a) + '/analysis', 'coach')).status, 422);
    assert.equal(api.calls.length, count);
  });

  await t.test('atleta sem treinador confirma a própria categoria, mas não calibra', async () => {
    api.queue.push({ body: { summary: 'Dor no peito ao correr.', insufficientInformation: false, restrictions: [], medicalClearance: { required: true, reasons: ['Dor no peito durante o esforço.'] } } });
    const saved = await send('put', base(ids.solo) + '/narrative', 'solo', { narrative: 'Sinto dor no peito em subidas fortes.', consent: true });
    assert.equal(saved.body.suggestion.category, 'medical_clearance');
    assert.deepEqual(saved.body.viewer, { canEditNarrative: true, canConfirm: true, canCalibrate: false });
    assert.deepEqual(saved.body.attentionTerms, []);
    const confirmed = await send('put', base(ids.solo) + '/confirmation', 'solo', { category: 'medical_clearance', restrictions: [] });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.heuristics, undefined);
    const planner = await runnerProfileForPlanner(pool, ids.solo);
    assert.equal(planner.level, null); assert.equal(planner.heuristics.qualitySessions, 0); assert.equal(planner.heuristics.growthPercent, 0);
    assert.equal((await send('put', base(ids.solo) + '/calibration', 'solo', { calibration: { qualitySessions: 1 } })).status, 403);
  });

  await t.test('termos de atenção avisam o treinador quando a IA não pediu liberação', async () => {
    api.queue.push({ body: { summary: 'Sem restrições.', insufficientInformation: false, restrictions: [], medicalClearance: { required: false, reasons: [] } } });
    await send('put', base(ids.b) + '/narrative', 'b', { narrative: 'Tive um desmaio depois de um treino longo no calor.', consent: true });
    const view = await read(base(ids.b), 'coach');
    assert.deepEqual(view.body.attentionTerms, ['desmaio']);
  });

  await t.test('apagar remove relato, sugestão, categoria e calibração', async () => {
    assert.equal((await send('delete', base(ids.a), 'coach')).status, 403);
    const removed = await send('delete', base(ids.a), 'a');
    assert.equal(removed.status, 200);
    assert.equal(removed.body.narrative, ''); assert.equal(removed.body.confirmed, null);
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM runner_profiles WHERE athlete_id=$1', [ids.a])).rows[0].n, 0);
    assert.deepEqual(await runnerProfileForPlanner(pool, ids.a), { status: 'none' });
  });

  await t.test('sem a chave configurada, o consentimento é guardado e nada é enviado', async () => {
    const offline = build(createRunnerProfileClassifier({ config: { runnerProfile: { enabled: true, apiKey: '' } } }));
    const saved = await request(offline).put(base(ids.a) + '/narrative').set('X-Test-User', 'a').set('Origin', ORIGIN).set('X-CSRF-Token', 'csrf').send({ narrative: NARRATIVE, consent: true });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.analysisAvailable, false); assert.equal(saved.body.consent.given, true); assert.equal(saved.body.suggestion, null);
  });
});
