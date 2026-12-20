import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAthleteToday, renderAthleteToday, plannedSize, createAthleteToday } from '../public/athlete-today.mjs';

const entry = (id, date, day, week, { sport = 'run', status, canRecord, minutes = 20, time } = {}) => ({
  id, week, date, session: { id, sport, day, ...(time ? { time } : {}) }, canRecord: canRecord ?? true,
  execution: status ? { status } : null,
  comparison: { planned: { durationSeconds: minutes === null ? null : minutes * 60, distanceMeters: null } },
});
// Plan starting on Sunday 2026-12-20: week 1 = 20–26/12, week 2 = 27/12–02/01.
const plan = (sessions, today = '2026-12-22') => [{ planId: 'p1', planName: 'Plano', data: { today, publicationVersion: 3, sessions } }];
const sessions = [
  entry('a', '2026-12-21', 2, 1, { status: 'completed' }),
  entry('b', '2026-12-22', 3, 1, { sport: 'bike', minutes: 30, time: '07:00' }),
  entry('c', '2026-12-24', 5, 1, { canRecord: false }),
  entry('d', '2026-12-28', 2, 2, { canRecord: false }),
];
const describe = session => ({ name: session.sport === 'bike' ? 'Ciclismo leve' : 'Corrida leve', detail: 'PSE 3/10' });

test('dia com treino: mostra o treino, o próximo e a semana do plano', () => {
  const model = buildAthleteToday(plan(sessions));
  assert.equal(model.state, 'training');
  assert.deepEqual(model.todayItems.map(item => item.sessionId), ['b']);
  assert.equal(model.next.sessionId, 'c');
  assert.equal(model.week.start, '2026-12-20');
  assert.equal(model.week.end, '2026-12-26');
  assert.equal(model.week.total, 3);
  assert.equal(model.week.done, 1);
  assert.equal(model.week.minutes, 70);
  const html = renderAthleteToday(model, { describe });
  assert.match(html, /Seu treino de hoje/);
  assert.match(html, /Ciclismo leve/);
  assert.match(html, /30 min/);
  assert.match(html, /Registrar como foi/);
  assert.match(html, /Próximo treino/);
  assert.match(html, /1 de 3 treinos registrados · 70 min previstos/);
  assert.match(html, /data-today-record="p1" data-today-session="b"/);
});

test('dia sem treino é apresentado como livre e treinos passados sem registro são lembrados', () => {
  const model = buildAthleteToday(plan([entry('a', '2026-12-21', 2, 1), entry('c', '2026-12-24', 5, 1, { canRecord: false })], '2026-12-23'));
  assert.equal(model.state, 'rest');
  assert.equal(model.week.pending.length, 1);
  const html = renderAthleteToday(model, { describe });
  assert.match(html, /Hoje é dia livre/);
  assert.match(html, /Um treino desta semana ainda está sem registro/);
  assert.doesNotMatch(html, /Registrar como foi/);
});

test('plano futuro, plano encerrado e ausência de publicação têm mensagens próprias', () => {
  assert.match(renderAthleteToday(buildAthleteToday(plan(sessions, '2026-12-01')), { describe }), /Seu plano ainda não começou/);
  assert.match(renderAthleteToday(buildAthleteToday(plan(sessions, '2027-01-10')), { describe }), /Seu plano terminou/);
  assert.match(renderAthleteToday(buildAthleteToday([]), { hasCoach: true }), /Seu treinador ainda não liberou treinos/);
  assert.match(renderAthleteToday(buildAthleteToday([]), { hasCoach: false }), /Nenhum treino publicado ainda/);
});

test('treino já registrado oferece consulta, e duração desconhecida não vira zero', () => {
  const model = buildAthleteToday(plan([entry('b', '2026-12-22', 3, 1, { status: 'partial', minutes: null })]));
  const html = renderAthleteToday(model, { describe });
  assert.match(html, /Ver meu registro/);
  assert.match(html, /Parcial/);
  assert.match(html, /Duração a combinar/);
  assert.doesNotMatch(html, /0 min/);
  assert.equal(plannedSize({ distanceMeters: 5000 }), '5 km');
  assert.equal(plannedSize({ durationSeconds: 1500, durationEstimated: true }), '≈ 25 min');
});

test('conteúdo vindo da prescrição é escapado', () => {
  const model = buildAthleteToday(plan([entry('b', '2026-12-22', 3, 1)]));
  const html = renderAthleteToday(model, { describe: () => ({ name: '<img src=x onerror=alert(1)>', detail: '"x"' }) });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img/);
});

test('o controlador carrega apenas publicações ativas e ignora respostas antigas', async () => {
  const calls = [];
  const ui = createAthleteToday({ api: async path => { calls.push(path); return { today: '2026-12-22', sessions }; } });
  await ui.refresh({ render: false, coach: true, plans: [
    { id: 'p1', name: 'Atual', hasPublished: true, status: 'published' },
    { id: 'p2', name: 'Rascunho', hasPublished: false, status: 'draft' },
    { id: 'p3', name: 'Antigo', hasPublished: false, status: 'history', historicalPublication: true },
  ] });
  assert.deepEqual(calls, ['/api/plans/p1/execution']);
  assert.equal(ui.model.state, 'training');
  assert.match(ui.render(), /Seu treino de hoje/);

  const failing = createAthleteToday({ api: async () => { throw Error('Sem conexão.'); } });
  await failing.refresh({ render: false, plans: [{ id: 'p1', hasPublished: true, status: 'published' }] });
  assert.match(failing.render(), /Não foi possível carregar seus treinos/);
  assert.match(failing.render(), /Tentar novamente/);
});
