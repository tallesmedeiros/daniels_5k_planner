import test from 'node:test';
import assert from 'node:assert/strict';
import { createAdherenceUI, renderAdherenceBadge, renderSessionAnalysis, renderAdherenceSummary } from '../public/adherence-ui.mjs';
import { createExecutionUI } from '../public/execution-ui.mjs';

test('notas usam faixas acessíveis, distinguem zero de ausência e rejeitam números inválidos', () => {
  for (const [score, label] of [[0, 'Muito baixa'], [39.9, 'Muito baixa'], [40, 'Baixa'], [60, 'Moderada'], [80, 'Alta'], [90, 'Muito alta'], [100, 'Muito alta']]) {
    const html = renderAdherenceBadge(score);
    assert.ok(html.includes(label));
    assert.match(html, /\/100/);
  }
  for (const score of [null, undefined, NaN, Infinity, -1, 101, '90']) {
    assert.match(renderAdherenceBadge(score), /Sem nota/);
    assert.doesNotMatch(renderAdherenceBadge(score), /\/100/);
  }
  assert.match(renderAdherenceBadge(0), /<strong>0<small>\/100/);
});

test('análise parcial mostra cobertura e critérios ausentes sem inventar resultado', () => {
  const html = renderSessionAnalysis({ score: 99, coveragePercent: 35, confidence: 'partial', components: [{ key: 'duration', label: 'Duração', score: 100, coverage: 100 }, { key: 'recovery', label: 'Pausas', score: null, coverage: 0, reason: 'Arquivo sem intervalos.' }], warnings: ['A nota considera apenas os dados disponíveis.'] });
  assert.match(html, /Resultado parcial/);
  assert.match(html, /Dados avaliáveis: 35%/);
  assert.match(html, /Pausas/);
  assert.match(html, /Não avaliado/);
  assert.match(html, /Arquivo sem intervalos/);
  assert.match(html, /0–39 muito baixa/);
  assert.match(html, /90–100 muito alta/);
  assert.match(renderSessionAnalysis(), /Sem nota/);
  assert.doesNotMatch(renderSessionAnalysis(), /<strong>0<small>/);
});

test('resultados e critérios escapam texto e nunca aceitam cores vindas da API', () => {
  const html = renderSessionAnalysis({ score: 50, coveragePercent: 50, band: { color: 'red; background:url(javascript:bad())' }, confidence: 'partial', components: [{ label: '<img onerror=bad()>', reason: '<script>bad()</script>', score: null }], warnings: ['<svg onload=bad()>'] });
  assert.doesNotMatch(html, /<img|<script>|<svg|javascript:/);
  assert.match(html, /&lt;img/);
  assert.match(html, /&lt;script&gt;/);
});

const summaryFixture = {
  from: '2026-11-30', to: '2026-12-06', summary: { score: 90, expected: 10, assessed: 2, unassessed: 8, coveragePercent: 55 },
  athletes: [{ athleteId: 'a', name: 'Atleta <b>', score: 90, expected: 10, assessed: 2, unassessed: 8, coveragePercent: 55, sessions: [{ planId: 'p', sessionId: 's', publicationVersion: 3, date: '2026-12-01', name: 'Corrida <rápida>', score: 0, coveragePercent: 100 }, { planId: 'p', sessionId: 's2', date: '2026-12-02', name: 'Sem dados', score: null, coveragePercent: 0 }] }],
};

test('painel distingue média, denominador e cobertura para treinador e atleta', () => {
  for (const role of ['coach', 'athlete']) {
    const html = renderAdherenceSummary(summaryFixture, { period: 'month', date: '2026-12-01', role });
    assert.match(html, /2 de 10/);
    assert.match(html, /<strong>8<\/strong> sem nota/);
    assert.match(html, /55%/);
    assert.match(html, /Sessões futuras ficam fora/);
    assert.match(html, /falta de registro não recebe zero/);
    assert.match(html, /data-adherence-period="month" aria-pressed="true"/);
    assert.match(html, /data-adherence-period="week" aria-pressed="false"/);
    assert.match(html, /data-adherence-open-plan="p" data-adherence-session="s" data-adherence-publication="3"/);
    assert.match(html, /&lt;rápida&gt;/);
    assert.match(html, /Sem nota/);
    assert.match(html, role === 'coach' ? /Execução dos atletas/ : /Minha execução/);
  }
});

test('resumo identifica análise parcial com cobertura 100 e a publicação original da evidência', () => {
  const data = structuredClone(summaryFixture);
  data.athletes[0].sessions = [
    { planId: 'p', sessionId: 's', publicationVersion: 3, activePublicationVersion: 7, historicalEvidence: true, date: '2026-12-01', name: 'Intervalado', score: 99, coveragePercent: 100, confidence: 'partial' },
    { planId: 'p', sessionId: 's2', publicationVersion: 7, date: '2026-12-02', name: 'Não realizado', score: 0, coveragePercent: 100, confidence: 'complete' },
    { planId: 'p', sessionId: 's3', publicationVersion: 7, date: '2026-12-03', name: 'Sem dados', score: null, coveragePercent: 0, confidence: 'insufficient' },
  ];
  const html = renderAdherenceSummary(data);
  assert.match(html, /Dados avaliáveis: 100%<\/small><small class="adherence-partial">Análise parcial/);
  assert.match(html, /Prescrição analisada: publicação 3/);
  assert.match(html, /A nota pertence à prescrição original, anterior à republicação/);
  assert.match(html, /data-adherence-session="s" data-adherence-publication="3"/);
  assert.equal((html.match(/<strong>1<\/strong> análises completas · <strong>1<\/strong> parciais/g) || []).length, 2);
  assert.doesNotMatch(html, /<strong>2<\/strong> análises completas/);
});

function controllerFixture(api = async () => summaryFixture) {
  let renders = 0;
  const events = {}, value = { value: '2026-12-01' }, opened = [];
  const form = { addEventListener: (name, callback) => { events[name] = callback; } };
  const panel = { querySelector: selector => selector === '#adherence-filter' ? form : value, addEventListener: (name, callback) => { events[name] = callback; } };
  const ui = createAdherenceUI({ api, onRender: () => { renders++; }, onOpenSession: async (...args) => opened.push(args) });
  const bind = () => ui.bind({ querySelector: () => panel });
  const click = dataset => events.click({ target: { closest: () => ({ dataset }) } });
  bind();
  return { ui, bind, click, events, value, opened, get renders() { return renders; } };
}

test('controles mensal, semanal e data consultam o período solicitado e abrem a sessão', async () => {
  const calls = [], fixture = controllerFixture(async url => { calls.push(url); return summaryFixture; });
  await fixture.ui.refresh({ role: 'coach' });
  assert.match(calls.at(-1), /period=week&date=/);
  await fixture.click({ adherencePeriod: 'month' });
  assert.match(calls.at(-1), /period=month&date=/);
  fixture.value.value = '2026-11-15';
  await fixture.events.submit({ preventDefault() {} });
  assert.match(calls.at(-1), /period=month&date=2026-11-15$/);
  await fixture.click({ adherencePeriod: 'week' });
  assert.match(calls.at(-1), /period=week&date=2026-11-15$/);
  await fixture.click({ adherenceOpenPlan: 'plan', adherenceSession: 'session', adherencePublication: '7' });
  assert.deepEqual(fixture.opened, [['plan', { sessionId: 'session', publicationVersion: 7 }]]);
  const before = calls.length;
  fixture.value.value = '2026-02-30';
  await fixture.events.submit({ preventDefault() {} });
  assert.equal(calls.length, before);
  assert.match(fixture.ui.render(), /data de referência válida/);
});

test('falha pode ser repetida e reset impede que resposta antiga vaze entre contas', async () => {
  let attempts = 0;
  const fixture = controllerFixture(async () => { if (++attempts === 1) throw Error('<img> Erro temporário'); return summaryFixture; });
  assert.equal(await fixture.ui.refresh(), false);
  assert.match(fixture.ui.render(), /&lt;img&gt; Erro temporário/);
  assert.doesNotMatch(fixture.ui.render(), /<img>/);
  await fixture.click({ adherenceRetry: '' });
  assert.match(fixture.ui.render(), /2 de 10/);
  let resolve;
  const pending = controllerFixture(() => new Promise(r => { resolve = r; }));
  const request = pending.ui.refresh();
  pending.ui.reset();
  resolve(summaryFixture);
  assert.equal(await request, false);
  assert.doesNotMatch(pending.ui.render(), /Atleta &lt;b&gt;/);
});

test('sessão mostra análise para treinador e atleta e preseleciona vínculo automático sem inventar conclusão', async t => {
  const original = globalThis.document;
  globalThis.document = { querySelector: () => ({ querySelector: () => null, setAttribute() {}, removeAttribute() {} }) };
  t.after(() => { globalThis.document = original; });
  for (const canFeedback of [false, true]) {
    let html;
    const payload = {
      planId: 'p', athleteId: 'a', publicationVersion: 3, today: '2026-12-02',
      permissions: { canRecord: true, canFeedback, canComment: true }, publications: [{ version: 3 }], adherence: {},
      activities: [{ id: 'activity', name: 'Treino realizado', sport: 'run', performedOn: '2026-12-01', input: { durationSeconds: 600 } }],
      sessions: [{ id: 's', date: '2026-12-01', session: { sport: 'run' }, prescription: { name: 'Corrida' }, comparison: {}, execution: null, automaticActivityIds: ['activity'], analysis: { score: 85, coveragePercent: 75, confidence: 'partial', components: [], warnings: [] } }],
    };
    const ui = createExecutionUI({ api: async () => payload, openDialog: value => { html = value; }, closeDialog() {}, toast() {} });
    await ui.open('p', { sessionId: 's' });
    assert.match(html, /Índice de aderência à prescrição/);
    assert.match(html, /Dados avaliáveis: 75%/);
    assert.match(html, /value="activity" checked/);
    assert.match(html, /A atividade foi associada automaticamente/);
    assert.match(html, /value="unreported" selected/);
    assert.doesNotMatch(html, /value="completed" selected/);
  }
});

test('atividade rápida atualiza análise automática e conserva retorno ainda não salvo', async t => {
  const original = globalThis.document, listeners = {}, messages = [];
  const fields = {
    'execution.status': { value: 'partial' }, 'execution.reason': { value: 'Observação local' },
    'feedback.note': { value: 'Meu retorno ainda não salvo' }, 'feedback.rpe': { value: '7' },
    'quick.name': { value: 'Corrida realizada' }, 'quick.performedOn': { value: '2026-12-01' },
    'quick.sport': { value: 'run' }, 'quick.durationMinutes': { value: '10' },
    'quick.distanceKm': { value: '2' }, 'quick.pace': { value: '05:00' },
    'quick.averageHeartRate': { value: '150' },
  };
  const record = { elements: { namedItem: name => fields[name] }, querySelectorAll: () => [], addEventListener: (event, callback) => { listeners[`record.${event}`] = callback; } };
  const quick = { elements: { namedItem: name => fields[name] }, querySelector: () => ({}), addEventListener: (event, callback) => { listeners[`quick.${event}`] = callback; } };
  const panel = { querySelector: selector => selector === '#execution-record-form' ? record : selector === '#execution-quick-form' ? quick : null, addEventListener: (event, callback) => { listeners[`panel.${event}`] = callback; } };
  const dialog = { querySelector: selector => selector === '#execution-panel' ? panel : panel.querySelector(selector), setAttribute() {}, removeAttribute() {} };
  globalThis.document = { querySelector: () => dialog };
  t.after(() => { globalThis.document = original; });
  let html, created = false;
  const activity = { id: 'activity', name: 'Corrida realizada', sport: 'run', performedOn: '2026-12-01', input: { durationSeconds: 600 } };
  const payload = () => ({ planId: 'p', athleteId: 'a', publicationVersion: 3, today: '2026-12-02', permissions: { canRecord: true, canFeedback: true, canComment: true }, publications: [{ version: 3 }], adherence: {}, activities: created ? [activity] : [], sessions: [{ id: 's', date: '2026-12-01', session: { sport: 'run' }, prescription: { name: 'Corrida' }, comparison: {}, execution: null, automaticActivityIds: created ? ['activity'] : [], analysis: created ? { score: 88, coveragePercent: 60, confidence: 'partial' } : null }] });
  const api = async (url, options) => {
    if (url.endsWith('/estimate')) return { available: false, method: 'unavailable' };
    if (options?.method === 'POST') { created = true; return { activity, analysis: { state: 'matched', sessions: [{ planId: 'p', publicationVersion: 3, sessionId: 's' }] } }; }
    return payload();
  };
  const ui = createExecutionUI({ api, openDialog: value => { html = value; }, closeDialog() {}, toast: value => messages.push(value) });
  await ui.open('p', { sessionId: 's' });
  listeners['record.input']();
  await listeners['panel.click']({ target: { closest: () => ({ dataset: { executionAction: 'estimate' } }) } });
  await listeners['quick.submit']({ preventDefault() {} });
  assert.equal(created, true);
  assert.match(html, /88<small>\/100/);
  assert.match(html, /Meu retorno ainda não salvo/);
  assert.match(html, /Observação local/);
  assert.match(html, /value="activity" checked/);
  assert.match(messages.at(-1), /associada automaticamente/);
});
