import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { createMemoryPool } from './memory-database.mjs';
import { createApp } from '../server/app.mjs';
import { migrate, bootstrapAdmin } from '../server/database.mjs';
import { loadConfig } from '../server/config.mjs';
import { validatePlan, isRestorablePlan, releasedPlanCopy } from '../public/validation.mjs';

const ORIGIN = 'http://localhost:3000';
const PASSWORD = 'Senha-liberacao-semanal-2026!';
const clone = value => JSON.parse(JSON.stringify(value));

const slot = day => ({ id: randomUUID(), day, sport: 'run', classification: 'E', custom: {
  name: `Rodagem do dia ${day}`, sport: 'run', classification: 'E', notes: '',
  blocks: [{ stage: 'main', kind: 'continuous', work: { value: 40, unit: 'min' }, prescription: 'rpe', intensity: { rpe: 3 } }],
} });
/** Plano de 3 semanas: só a semana 1 está completa; a 2 tem 1 sessão; a 3 está vazia. */
const planDocument = () => ({
  schema: 1, name: 'Plano liberado por semana', athlete: 'Atleta', start: '2026-11-02', totalWeeks: 3, frequency: 3,
  mesocycles: [{ id: 'base', phase: 'Base', weeks: 3 }], weekPhases: {},
  schedule: { 1: [slot(1), slot(3), slot(5)], 2: [slot(2)], 3: [] }, completed: false,
});

test('validação compartilhada exige sessões só nas semanas liberadas', () => {
  const document = planDocument();
  const minimum = errors => errors.filter(error => error.code === 'minimum-endurance-sessions').map(error => error.field);
  assert.deepEqual(minimum(validatePlan(document)), ['schedule.2', 'schedule.3']);
  assert.deepEqual(minimum(validatePlan({ ...document, releasedWeeks: 1 })), []);
  assert.deepEqual(minimum(validatePlan({ ...document, releasedWeeks: 2 })), ['schedule.2']);
  for (const releasedWeeks of [0, 4, 1.5, '1', null]) assert.ok(validatePlan({ ...document, releasedWeeks }).some(error => error.field === 'releasedWeeks'), String(releasedWeeks));

  const copy = releasedPlanCopy({ ...document, releasedWeeks: 1 });
  assert.equal(copy.schedule[1].length, 3);
  assert.deepEqual(copy.schedule[2], []);
  assert.equal(document.schedule[2].length, 1, 'A cópia não altera o rascunho.');
  assert.equal(releasedPlanCopy(document), document, 'Sem liberação parcial, o documento volta igual.');
  assert.ok(isRestorablePlan(copy, []));
  assert.equal(isRestorablePlan({ ...copy, releasedWeeks: 9 }, []), false);
});

test('a publicação libera as semanas escolhidas e esconde as demais do atleta (pg-mem)', async t => {
  const pool = createMemoryPool();
  t.after(() => pool.end());
  await migrate(pool);
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: ORIGIN, ADMIN_EMAIL: 'coach-liberacao@example.test', ADMIN_NAME: 'Treinador', ADMIN_PASSWORD: PASSWORD });
  await bootstrapAdmin(pool, config);
  const app = await createApp({ pool, config });
  const send = (actor, method, path, body = {}) => actor.client[method](path).set('Origin', ORIGIN).set('X-CSRF-Token', actor.csrf || '').send(body);
  const ok = response => { assert.ok([200, 201].includes(response.status), `HTTP ${response.status}: ${JSON.stringify(response.body)}`); return response.body; };
  const unprocessable = (response, field) => {
    assert.equal(response.status, 422, JSON.stringify(response.body));
    if (field) assert.ok(response.body.details?.some(detail => detail.field === field), JSON.stringify(response.body.details));
  };

  const coach = { client: request.agent(app) };
  coach.csrf = ok(await send(coach, 'post', '/api/auth/login', { email: config.adminEmail, password: PASSWORD })).csrfToken;
  const athlete = { client: request.agent(app) };
  const registered = ok(await send(athlete, 'post', '/api/auth/register', { name: 'Atleta liberado', email: 'atleta-liberado@example.test', password: PASSWORD, role: 'athlete', coachingPreference: 'solo' }));
  athlete.csrf = registered.csrfToken;
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1', [registered.user.id]);
  const { code } = ok(await send(coach, 'post', '/api/connections/codes', { name: 'Atleta liberado', email: 'atleta-liberado@example.test' }));
  athlete.csrf = ok(await send(athlete, 'post', '/api/connections/redeem', { code })).csrfToken;

  let plan = ok(await send(coach, 'post', '/api/plans', { athleteId: registered.user.id, document: planDocument() })).plan;
  const publish = body => send(coach, 'post', `/api/plans/${plan.id}/publish`, { version: plan.version, ...body });

  await t.test('sem escolher semanas, o plano incompleto continua bloqueado', async () => {
    unprocessable(await publish({}), 'schedule.2');
    unprocessable(await publish({ releasedWeeks: 2 }), 'schedule.2');
    for (const releasedWeeks of [0, 4, 1.5, '1']) unprocessable(await publish({ releasedWeeks }), 'releasedWeeks');
  });

  await t.test('liberar a semana 1 publica só ela e preserva o rascunho completo', async () => {
    plan = ok(await publish({ releasedWeeks: 1 })).plan;
    assert.equal(plan.status, 'published');
    assert.equal(plan.releasedWeeks, 1);
    assert.equal(plan.document.schedule[2].length, 1, 'O treinador continua vendo o rascunho das próximas semanas.');
    assert.equal(plan.document.releasedWeeks, undefined, 'A liberação pertence à publicação, não ao rascunho.');

    const visible = ok(await athlete.client.get(`/api/plans/${plan.id}`)).plan;
    assert.equal(visible.releasedWeeks, 1);
    assert.equal(visible.document.releasedWeeks, 1);
    assert.equal(visible.document.schedule[1].length, 3);
    assert.deepEqual(visible.document.schedule[2], []);
    assert.deepEqual(visible.document.schedule[3], []);

    const execution = ok(await athlete.client.get(`/api/plans/${plan.id}/execution`));
    assert.equal(execution.sessions.length, 3);
    assert.ok(execution.sessions.every(session => session.week === 1));

    const [listed] = ok(await athlete.client.get('/api/plans')).plans;
    assert.equal(listed.releasedWeeks, 1);
    assert.equal(listed.publishedTotalWeeks, 3);
    const [coachListed] = ok(await coach.client.get('/api/plans')).plans;
    assert.equal(coachListed.releasedWeeks, 1);
  });

  await t.test('completar e liberar a semana seguinte amplia o que o atleta vê', async () => {
    const document = clone(plan.document);
    document.schedule[2].push(slot(4), slot(6));
    plan = ok(await send(coach, 'put', `/api/plans/${plan.id}`, { version: plan.version, document })).plan;
    plan = ok(await publish({ releasedWeeks: 2 })).plan;
    assert.equal(plan.releasedWeeks, 2);
    const visible = ok(await athlete.client.get(`/api/plans/${plan.id}`)).plan;
    assert.equal(visible.document.schedule[2].length, 3);
    assert.deepEqual(visible.document.schedule[3], []);
    assert.equal(ok(await athlete.client.get(`/api/plans/${plan.id}/execution`)).sessions.length, 6);
  });

  await t.test('publicar todas as semanas volta ao formato completo, sem limite', async () => {
    const document = clone(plan.document);
    document.schedule[3].push(slot(1), slot(3), slot(5));
    plan = ok(await send(coach, 'put', `/api/plans/${plan.id}`, { version: plan.version, document })).plan;
    plan = ok(await publish({ releasedWeeks: 3 })).plan;
    const visible = ok(await athlete.client.get(`/api/plans/${plan.id}`)).plan;
    assert.equal(visible.releasedWeeks, 3);
    assert.equal(visible.document.releasedWeeks, undefined);
    assert.equal(visible.document.schedule[3].length, 3);
  });
});
