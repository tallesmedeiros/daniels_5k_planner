import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAthleteToday, renderAthleteToday, createAthleteToday, prescriptionVolume, weekStart, addDays, planPositionForDate, pickCalendarPlanId } from '../public/athlete-today.mjs';

// 2026-12-16 é uma quarta-feira.
const TODAY = '2026-12-16';
const plan = { id: 'plan-1', name: 'Ciclo 5K', status: 'published' };
const entry = (id, date, { time = '07:00', sport = 'run', name = `Treino ${id}`, status = null, canRecord = date <= TODAY, prescription } = {}) => ({
  id, date, canRecord,
  session: { id, sport, time },
  prescription: prescription || { name, sport, warmup: [{ duration_min: 10, kind: 'continuous' }], main: [{ duration_min: 20, kind: 'continuous' }], cooldown: [{ duration_min: 10, kind: 'continuous' }] },
  execution: status ? { status } : null,
});
const source = sessions => [{ plan, execution: { publicationVersion: 3, today: TODAY, sessions } }];

test('datas usam semanas de segunda a domingo sem depender do fuso', () => {
  assert.equal(weekStart('2026-12-16'), '2026-12-14');
  assert.equal(weekStart('2026-12-14'), '2026-12-14');
  assert.equal(weekStart('2026-12-20'), '2026-12-14');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
});

test('o treino de hoje, o próximo e os lembretes vêm da publicação, em ordem', () => {
  const model = buildAthleteToday(source([
    entry('old', '2026-12-01'),
    entry('missing', '2026-12-14'),
    entry('reported', '2026-12-15', { status: 'completed' }),
    entry('skipped', '2026-12-13', { status: 'not_done' }),
    entry('late', TODAY, { time: '18:00' }),
    entry('early', TODAY, { time: '06:30', sport: 'swim' }),
    entry('next', '2026-12-18'),
    entry('after', '2026-12-22'),
  ]), TODAY);
  assert.equal(model.state, 'training');
  assert.deepEqual(model.todayItems.map(item => item.sessionId), ['early', 'late']);
  assert.equal(model.next.sessionId, 'next');
  // Só treinos dos últimos 7 dias, pendentes e registráveis; "não realizado" já é um registro.
  assert.deepEqual(model.overdue.map(item => item.sessionId), ['missing']);
  assert.equal(model.todayItems[1].volume, '~40 min');
  assert.equal(model.todayItems[0].publicationVersion, 3);
  const monday = model.week[0], tuesday = model.week[1], wednesday = model.week[2];
  assert.equal(monday.date, '2026-12-14');
  assert.equal(monday.sessions, 1);
  assert.equal(tuesday.done, 1);
  assert.ok(wednesday.isToday);
  assert.equal(wednesday.sessions, 2);
});

test('estados vazios distinguem plano ausente, ainda não iniciado, encerrado e dia sem treino', () => {
  assert.equal(buildAthleteToday([], TODAY).state, 'no-plan');
  const notStarted = buildAthleteToday(source([entry('a', '2027-01-04')]), TODAY);
  assert.equal(notStarted.state, 'not-started');
  assert.equal(notStarted.firstDate, '2027-01-04');
  assert.equal(buildAthleteToday(source([entry('a', '2026-11-01', { status: 'completed' })]), TODAY).state, 'finished');
  const rest = buildAthleteToday(source([entry('a', '2026-12-15', { status: 'completed' }), entry('b', '2026-12-17')]), TODAY);
  assert.equal(rest.state, 'rest');
  assert.equal(rest.next.sessionId, 'b');

  const coachedHtml = renderAthleteToday(buildAthleteToday([], TODAY), { coached: true });
  assert.match(coachedHtml, /Seu treinador ainda não publicou um plano/);
  assert.doesNotMatch(coachedHtml, /Crie e publique/);
  assert.match(renderAthleteToday(buildAthleteToday([], TODAY), { coached: false }), /Crie e publique um plano/);
  const restHtml = renderAthleteToday(rest);
  assert.match(restHtml, /Dia sem treino prescrito/);
  assert.match(restHtml, /Próximo treino/);
  // A tela Hoje não repete a lista de planejamentos.
  assert.doesNotMatch(restHtml, /Planejamentos|plan-tile/);
  assert.match(renderAthleteToday(notStarted), /Seu plano começa em/);
});

test('o texto vindo da API é escapado e só campos conhecidos são exibidos', () => {
  const hostile = '<img src=x onerror=alert(1)>';
  const html = renderAthleteToday(buildAthleteToday([{ plan: { id: 'p"x', name: hostile }, execution: { sessions: [entry('s"1', TODAY, { sport: '<b>', prescription: { name: hostile } })] } }], TODAY));
  assert.doesNotMatch(html, /<img|<b>/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.match(html, /data-today-open="p&quot;x"/);
  assert.match(html, /today-sport-other/);
});

test('o volume estimado considera modelos com tiros e sessões próprias em blocos', () => {
  assert.deepEqual(prescriptionVolume({ main: [{ duration_min: 25, kind: 'continuous' }, { kind: 'interval', reps: 6, work_duration_min: 1, recovery_duration_min: 1.5 }] }), { durationMin: 40, distanceM: 0 });
  assert.deepEqual(prescriptionVolume({ blocks: [{ kind: 'interval', reps: 4, work: { unit: 'm', value: 400 }, recovery: { unit: 'min', value: 2 } }] }), { durationMin: 6, distanceM: 1600 });
  assert.deepEqual(prescriptionVolume({ name: 'Prescrição indisponível', unavailable: true }), { durationMin: 0, distanceM: 0 });
  assert.deepEqual(prescriptionVolume(null), { durationMin: 0, distanceM: 0 });
});

test('o controlador consulta só planos publicados e abre a sessão escolhida', async () => {
  const requests = [], opened = [];
  const plans = [plan, { id: 'draft', status: 'draft' }, { id: 'old', status: 'history' }];
  const ui = createAthleteToday({
    api: async path => { requests.push(path); return { publicationVersion: 3, today: TODAY, sessions: [entry('s1', TODAY)] }; },
    getPlans: () => plans,
    onOpenSession: async (id, options) => opened.push({ id, options }),
    today: () => '2000-01-01',
  });
  assert.equal(await ui.refresh({ render: false }), true);
  assert.deepEqual(requests, ['/api/plans/plan-1/execution']);
  // A data do servidor prevalece sobre o relógio do navegador.
  assert.equal(ui.model.today, TODAY);
  assert.match(ui.render(), /Treino s1/);

  let listener;
  const button = { disabled: false, dataset: { todayOpen: 'plan-1', todaySession: 's1', todayPublication: '3' }, hasAttribute: () => false };
  ui.bind({ querySelector: () => ({ addEventListener: (type, callback) => { listener = callback; } }) });
  await listener({ target: { closest: () => button } });
  assert.deepEqual(opened, [{ id: 'plan-1', options: { sessionId: 's1', publicationVersion: 3 } }]);

  const failing = createAthleteToday({ api: async () => { throw Error('offline'); }, getPlans: () => [plan] });
  assert.equal(await failing.refresh({ render: false }), false);
  assert.equal(failing.model, null);
  assert.match(failing.render(), /Não foi possível carregar seus treinos[\s\S]*Tentar novamente/);
});

test('a posição no plano usa semana e dia relativos ao início e limita datas fora do período', () => {
  // Plano de 2 semanas iniciado em 14/12/2026.
  assert.deepEqual(planPositionForDate('2026-12-14', 2, '2026-12-14'), { week: 1, day: 1, within: true });
  assert.deepEqual(planPositionForDate('2026-12-14', 2, '2026-12-20'), { week: 1, day: 7, within: true });
  assert.deepEqual(planPositionForDate('2026-12-14', 2, '2026-12-23'), { week: 2, day: 3, within: true });
  assert.deepEqual(planPositionForDate('2026-12-14', 2, '2026-12-01'), { week: 1, day: 1, within: false });
  assert.deepEqual(planPositionForDate('2026-12-14', 2, '2026-12-28'), { week: 2, day: 7, within: false });
  // A virada de ano não desloca o dia.
  assert.deepEqual(planPositionForDate('2026-12-28', 4, '2027-01-04'), { week: 2, day: 1, within: true });
  assert.deepEqual(planPositionForDate('inválida', 2, '2026-12-14'), { week: 1, day: 1, within: false });
});

test('o Calendário do atleta abre o plano do treino de hoje, depois o do próximo e por fim o mais recente', () => {
  const plans = [
    { id: 'recent', status: 'published' },
    { id: 'withdrawn', status: 'history', hasPublished: false },
    { id: 'today', status: 'published' },
    { id: 'own', status: 'changes', hasPublished: true },
    { id: 'draft', status: 'draft', hasPublished: false },
  ];
  assert.equal(pickCalendarPlanId(plans, { todayItems: [{ planId: 'today' }], next: { planId: 'recent' }, overdue: [] }), 'today');
  assert.equal(pickCalendarPlanId(plans, { todayItems: [], next: { planId: 'own' }, overdue: [] }), 'own');
  assert.equal(pickCalendarPlanId(plans, { todayItems: [], next: null, overdue: [{ planId: 'today' }] }), 'today');
  // Sem modelo carregado, ou com plano que saiu da lista, vale o publicado mais recente.
  assert.equal(pickCalendarPlanId(plans, null), 'recent');
  assert.equal(pickCalendarPlanId(plans, { todayItems: [{ planId: 'withdrawn' }] }), 'recent');
  // Rascunhos e publicações retiradas nunca são abertos como plano vigente.
  assert.equal(pickCalendarPlanId([{ id: 'draft', status: 'draft' }, { id: 'withdrawn', status: 'history' }], null), null);
  assert.equal(pickCalendarPlanId(undefined, undefined), null);
});

test('a faixa da semana tem legenda visível só com os estados presentes', () => {
  const html = renderAthleteToday(buildAthleteToday(source([
    entry('done', '2026-12-14', { status: 'completed' }),
    entry('pending', '2026-12-15'),
    entry('future', '2026-12-18'),
  ]), TODAY));
  const legend = /<ul class="today-legend" aria-hidden="true">([\s\S]*?)<\/ul>/.exec(html)?.[1] || '';
  assert.match(legend, /Registrado/);
  assert.match(legend, /Sem registro/);
  assert.match(legend, /Treino planejado/);
  assert.doesNotMatch(legend, /Não realizado/);
  // O texto para leitores de tela também diz que o treino passado está sem registro.
  assert.match(html, /<span class="visually-hidden">1 treino\(s\), sem registro<\/span>/);
  assert.doesNotMatch(renderAthleteToday(buildAthleteToday([], TODAY)), /today-legend/);
});

test('com liberação semanal, o fim das semanas liberadas não é tratado como fim do plano', () => {
  const release = { start: '2026-12-07', totalWeeks: 4, releasedWeeks: 1 };
  const sources = [{ plan, execution: { publicationVersion: 2, today: TODAY, release, sessions: [entry('a', '2026-12-08', { status: 'completed' })] } }];
  const waiting = buildAthleteToday(sources, TODAY);
  assert.equal(waiting.state, 'awaiting-release');
  assert.match(renderAthleteToday(waiting, { coached: true }), /assim que seu treinador liberá-las/);
  assert.doesNotMatch(renderAthleteToday(waiting, { coached: true }), /já passaram/);
  // Com todas as semanas liberadas, o fim do plano continua sendo o fim.
  const full = [{ plan, execution: { ...sources[0].execution, release: { ...release, releasedWeeks: 4 } } }];
  assert.equal(buildAthleteToday(full, TODAY).state, 'finished');
  // Depois do período total do plano, também.
  assert.equal(buildAthleteToday(sources, '2027-01-10').state, 'finished');
  // No último treino liberado, a tela avisa que as próximas semanas ainda virão.
  const lastToday = [{ plan, execution: { ...sources[0].execution, sessions: [entry('b', TODAY)] } }];
  assert.match(renderAthleteToday(buildAthleteToday(lastToday, TODAY), { coached: true }), /último treino liberado/);
});
