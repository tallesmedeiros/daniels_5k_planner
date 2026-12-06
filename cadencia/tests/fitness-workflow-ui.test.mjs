import test from 'node:test';
import assert from 'node:assert/strict';
import { createFitnessWorkflowUI, manualFitnessPayload, renderFitnessCalendarTests, renderFitnessCandidates, renderFitnessProtocol } from '../public/fitness-workflow-ui.mjs';

const protocol = { id: 'run-ltp-30', name: 'Ritmo · 30 minutos', sport: 'run', metric: 'LTP', method: 'manual', durationMinutes: 60, steps: ['Aquecer.', 'Registrar o ritmo.'], limitations: ['Estimativa de campo, não medição de lactato.'], sourceUrls: ['https://example.org/protocol'] };
const candidate = { id: 'candidate-hash', metric: 'FTP', value: 270, unit: 'W', assessedAt: '2026-11-20', eligibleSessions: 3, evidence: [{ activityId: 'a', name: 'Teste de 20 minutos', performedOn: '2026-11-20', segment: 'bloco 2' }], warnings: ['O fator depende do atleta.'] };

test('protocolo mantém etapas, limitações e fontes HTTPS e escapa textos externos', () => {
  const html = renderFitnessProtocol({ ...protocol, name: '<img src=x onerror=bad()>', steps: ['<script>x</script>'], limitations: ['<svg onload=bad()>'], sourceUrls: ['javascript:alert(1)', 'data:text/html,evil', 'http://unsafe.test', 'https://example.org/?x="test"'] });
  assert.doesNotMatch(html, /<img|<script>|<svg|javascript:|data:text|http:\/\//);
  assert.match(html, /&lt;img/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /aproximadamente 60 min/);
  assert.equal((html.match(/target="_blank"/g) || []).length, 1);
  assert.match(renderFitnessProtocol(null), /Não há um protocolo disponível/);
});

test('estimativa mostra a data da evidência, limitações e exige duas confirmações separadas', () => {
  const html = renderFitnessCandidates({ windowDays: 56, minimumSessions: 3, candidates: [candidate], unavailable: [{ metric: 'LTHR', reason: 'Sem protocolo de esforço adequado.' }] });
  assert.match(html, /20\/11\/2026/);
  assert.match(html, /270 W/);
  assert.match(html, /Estimativa de treino · requer revisão/);
  assert.match(html, /name="confirmMaximalEffort" required/);
  assert.match(html, /name="confirmEstimate" required/);
  assert.match(html, /name="notes" maxlength="2000" required/);
  assert.match(html, /Quantidade de sessões, por si só, não demonstra esforço máximo/);
  assert.match(html, /O fator depende do atleta/);
  assert.match(html, /Sem protocolo de esforço adequado/);
  assert.match(renderFitnessCandidates({ candidates: [] }), /Ainda não há evidência suficiente/);
  assert.doesNotMatch(renderFitnessCandidates({ candidates: [] }), /Aceitar e registrar/);
});

test('candidatos e calendário escapam títulos, identificadores, evidências e avisos', () => {
  const html = renderFitnessCandidates({ candidates: [{ ...candidate, id: '" onclick="bad()', evidence: [{ name: '<img src=x>', performedOn: 'invalid-date', segment: '<svg/>' }], warnings: ['<script>bad()</script>'] }] });
  assert.doesNotMatch(html, /<img|<svg|<script>|id="" onclick/);
  assert.match(html, /&lt;img/);
  const marker = renderFitnessCalendarTests([{ id: '<script>', athleteId: '" onclick="x', scheduledOn: '2026-12-01', status: 'scheduled', protocol: { name: '<img>' } }], '2026-12-01');
  assert.doesNotMatch(marker, /<img|<script>|athlete="" onclick/);
  assert.match(marker, /Teste agendado/);
});

test('calendário inclui apenas o dia correto e distingue agendado, concluído e cancelado', () => {
  const common = { athleteId: 'athlete', scheduledOn: '2026-12-01', protocol };
  const html = renderFitnessCalendarTests([{ ...common, id: '1', status: 'scheduled' }, { ...common, id: '2', status: 'completed' }, { ...common, id: '3', status: 'cancelled' }, { ...common, id: '4', status: 'scheduled', scheduledOn: '2026-12-02' }], new Date('2026-12-01T12:00:00Z'));
  assert.match(html, /data-fitness-test="1"/);
  assert.match(html, /data-fitness-test="2"/);
  assert.doesNotMatch(html, /data-fitness-test="3"|data-fitness-test="4"/);
  assert.match(html, /Teste concluído/);
  assert.match(html, /Teste agendado/);
  assert.equal((html.match(/type="button"/g) || []).length, 2);
});

test('registro manual converte min:ss e preserva data real e procedência; rejeita valor sem justificativa', () => {
  const form = new Map([['metric', 'LTP'], ['value', '4:30'], ['assessedAt', '2026-11-20'], ['notes', ' Teste em pista. ']]);
  assert.deepEqual(manualFitnessPayload(form), { metric: 'LTP', method: 'manual', value: 270, assessedAt: '2026-11-20', notes: 'Teste em pista.' });
  form.set('value', '4:99'); assert.throws(() => manualFitnessPayload(form), /min:ss/);
  form.set('metric', 'LTHR'); form.set('value', '175'); form.set('notes', ''); assert.throws(() => manualFitnessPayload(form), /origem do valor/);
  form.set('notes', 'Referência medida.'); form.set('value', '500'); assert.throws(() => manualFitnessPayload(form), /entre 40 e 230/);
});

function element(extra = {}) {
  return { disabled: false, isConnected: true, events: {}, addEventListener(name, callback) { this.events[name] = callback; }, ...extra };
}
function form(values = {}, extra = {}) {
  const fields = Object.fromEntries(Object.entries(values).map(([name, value]) => [name, element({ value, name })]));
  fields.namedItem = name => fields[name] || null;
  return element({ values, elements: fields, reportValidity: () => true, ...extra });
}
function fixture(t, api, options = {}) {
  const originalDocument = globalThis.document, OriginalFormData = globalThis.FormData;
  let html = '', closed = 0;
  const calls = [], nodes = {}, tabs = ['manual', 'estimate', 'schedule'].map(view => element({ dataset: { fitnessView: view } }));
  const error = { textContent: '', scrollIntoView() {} };
  const node = { querySelector(selector) { if (selector === '[data-fitness-workflow]') return html.includes('data-fitness-workflow') ? {} : null; if (selector === '#fitness-workflow-error') return error; return nodes[selector] || null; }, querySelectorAll(selector) { if (selector === '[data-fitness-view]') return tabs; if (selector === '[data-candidate-id]') return nodes.candidates || []; return []; }, addEventListener() {}, setAttribute() {}, removeAttribute() {} };
  globalThis.document = { querySelector: () => node };
  globalThis.FormData = class { constructor(source) { this.values = source.values; } get(name) { return this.values[name] ?? null; } has(name) { return !!this.values[name]; } *[Symbol.iterator]() { yield* Object.entries(this.values); } };
  t.after(() => { globalThis.document = originalDocument; globalThis.FormData = OriginalFormData; });
  const profile = { profile: { name: 'Atleta' }, metrics: {}, assessments: [] };
  const ui = createFitnessWorkflowUI({
    ...options,
    api: async (url, options) => { calls.push({ url, options }); return api ? api(url, options, profile) : url.endsWith('/profile') ? profile : url === '/api/fitness-protocols' ? { protocols: [protocol] } : url.endsWith('/fitness-estimates') ? { candidates: [candidate] } : {}; },
    openDialog: value => {
      html = value;
      for (const key of Object.keys(nodes)) delete nodes[key];
      if (html.includes('id="fitness-manual-form"')) nodes['#fitness-manual-form'] = form({ metric: 'LTP', value: '4:30', assessedAt: '2026-11-20', notes: 'Teste em pista.' });
      if (html.includes('data-candidate-id=')) nodes.candidates = [form({ confirmEstimate: true, confirmMaximalEffort: true, notes: 'Esforço verificado com atleta.' }, { dataset: { candidateId: 'candidate-hash' } })];
      if (html.includes('id="fitness-schedule-form"')) nodes['#fitness-schedule-form'] = form({ sport: 'run', metric: 'LTP', protocolId: protocol.id, scheduledOn: '2027-01-10', notes: 'Pista às 8h.' });
      if (html.includes('data-fitness-cancel-test')) { nodes['[data-fitness-cancel-test]'] = element(); nodes['#fitness-confirm-cancel'] = { checked: false }; }
      if (html.includes('data-fitness-record-result')) nodes['[data-fitness-record-result]'] = element();
      if (html.includes('data-fitness-calculate-result')) nodes['[data-fitness-calculate-result]'] = element();
      if (html.includes('id="fitness-complete-test"')) nodes['#fitness-complete-test'] = form({ assessmentId: 'assessment' });
    },
    closeDialog: () => { closed++; },
  });
  return { ui, calls, nodes, tabs, error, get html() { return html; }, get closed() { return closed; } };
}
const submit = form => form.events.submit({ preventDefault() {}, currentTarget: form });
const settle = () => new Promise(resolve => setImmediate(resolve));

test('atalhos abrem a estimativa ou o agendamento sem registrar uma avaliação', async t => {
  const f = fixture(t);
  await f.ui.open('athlete', 'FTP', { view: 'estimate', sport: 'bike' });
  assert.match(f.html, /data-fitness-view="estimate" aria-pressed="true"/);
  assert.match(f.html, /data-candidate-id="candidate-hash"/);
  assert.equal(f.calls.at(-1).url, '/api/athletes/athlete/fitness-estimates');

  await f.ui.open('athlete', 'FTP', { view: 'schedule', sport: 'run' });
  assert.match(f.html, /data-fitness-view="schedule" aria-pressed="true"/);
  assert.match(f.html, /<option value="run" selected>/);
  assert.match(f.html, /<option value="run-ltp-30" selected>/);
  assert.ok(f.calls.every(call => !call.options?.method));
});

test('aceitação envia apenas identificador para recomputação, confirmações e justificativa', async t => {
  const f = fixture(t);
  await f.ui.open('athlete');
  await f.tabs[1].events.click();
  const candidateForm = f.nodes.candidates[0];
  candidateForm.values.confirmEstimate = false;
  submit(candidateForm); await settle();
  assert.equal(f.calls.filter(call => call.options?.method === 'POST').length, 0);
  assert.match(f.error.textContent, /Confirme as condições/);
  candidateForm.values.confirmEstimate = true;
  submit(candidateForm); await settle();
  const request = f.calls.at(-1);
  assert.equal(request.url, '/api/athletes/athlete/fitness-estimates/accept');
  assert.deepEqual(request.options.body, { candidateId: 'candidate-hash', confirmEstimate: true, confirmMaximalEffort: true, notes: 'Esforço verificado com atleta.' });
  assert.equal(f.closed, 1);
});

test('agendamento envia protocolo e data sem criar avaliação futura', async t => {
  const f = fixture(t);
  await f.ui.open('athlete');
  await f.tabs[2].events.click();
  submit(f.nodes['#fitness-schedule-form']); await settle();
  assert.equal(f.calls.at(-1).url, '/api/athletes/athlete/fitness-tests');
  assert.deepEqual(f.calls.at(-1).options.body, { protocolId: protocol.id, scheduledOn: '2027-01-10', notes: 'Pista às 8h.' });
  assert.equal(f.calls.filter(call => call.url.endsWith('/assessments')).length, 0);
});

test('atleta consulta protocolo sem ações; treinador cancela só após confirmação e com versão', async t => {
  const f = fixture(t, (url, options, profile) => url.endsWith('/profile') ? profile : url === '/api/fitness-protocols' ? { protocols: [protocol] } : url.endsWith('/fitness-tests') ? { tests: [{ id: 'test', athleteId: 'athlete', scheduledOn: '2026-11-01', status: 'scheduled', version: 7, protocol }] } : {});
  await f.ui.openTest('athlete', 'test');
  assert.match(f.html, /Seu treinador gerencia/);
  assert.doesNotMatch(f.html, /data-fitness-cancel-test|data-fitness-record-result/);
  await f.ui.openTest('athlete', 'test', { canManage: true });
  f.nodes['[data-fitness-cancel-test]'].events.click(); await settle();
  assert.equal(f.calls.filter(call => call.options?.method === 'PATCH').length, 0);
  f.nodes['#fitness-confirm-cancel'].checked = true;
  f.nodes['[data-fitness-cancel-test]'].events.click(); await settle();
  assert.deepEqual(f.calls.at(-1).options.body, { version: 7, status: 'cancelled' });
});

test('conclusão oferece apenas resultados compatíveis, sem estimativas dos treinos nem resultado anterior ao teste', async t => {
  const f = fixture(t, (url, options, profile) => url.endsWith('/profile') ? { ...profile, assessments: [
    { id: 'before', metric: 'LTP', value: 270, method: 'manual', assessedAt: '2026-10-01' },
    { id: 'other', metric: 'FTP', value: 270, method: 'manual', assessedAt: '2026-11-10' },
    { id: 'estimate', metric: 'LTP', value: 270, method: 'training-estimate', assessedAt: '2026-11-10' },
    { id: 'assessment', metric: 'LTP', value: 270, method: 'manual', assessedAt: '2026-11-10' },
  ] } : url === '/api/fitness-protocols' ? { protocols: [protocol] } : url.endsWith('/fitness-tests') ? { tests: [{ id: 'test', athleteId: 'athlete', scheduledOn: '2026-11-01', status: 'scheduled', version: 2, protocol }] } : {});
  await f.ui.openTest('athlete', 'test', { canManage: true });
  assert.match(f.html, /option value="assessment"/);
  assert.doesNotMatch(f.html, /option value="before"|option value="other"|option value="estimate"/);
  submit(f.nodes['#fitness-complete-test']); await settle();
  assert.deepEqual(f.calls.at(-1).options.body, { version: 2, status: 'completed', assessmentId: 'assessment' });
});

test('fluxo permite consultar todos os agendamentos sem depender de planejamento aberto', async t => {
  const f = fixture(t, (url, options, profile) => url.endsWith('/profile') ? profile : url === '/api/fitness-protocols' ? { protocols: [protocol] } : url.endsWith('/fitness-tests') ? { tests: [
    { id: 'outside-plan', scheduledOn: '2027-07-20', status: 'scheduled', protocol },
    { id: 'old-completed', scheduledOn: '2026-10-20', status: 'completed', protocol },
    { id: 'old-cancelled', scheduledOn: '2026-09-20', status: 'cancelled', protocol },
  ] } : {});
  await f.ui.open('athlete');
  await f.tabs[2].events.click();
  assert.match(f.html, /mesmo fora do período de um planejamento/);
  assert.match(f.html, /data-fitness-scheduled-test="outside-plan"/);
  assert.match(f.html, /20\/07\/2027/);
  assert.match(f.html, /Teste concluído/);
  assert.match(f.html, /Teste cancelado/);
});

test('mudança da evidência retorna erro visível e não fecha o diálogo nem repete aceitação', async t => {
  const f = fixture(t, (url, options, profile) => {
    if (url.endsWith('/fitness-estimates/accept')) throw new Error('A sugestão mudou. Atualize a análise antes de confirmar.');
    return url.endsWith('/profile') ? profile : url === '/api/fitness-protocols' ? { protocols: [protocol] } : url.endsWith('/fitness-estimates') ? { candidates: [candidate] } : {};
  });
  await f.ui.open('athlete');
  await f.tabs[1].events.click();
  submit(f.nodes.candidates[0]); await settle();
  assert.match(f.error.textContent, /A sugestão mudou/);
  assert.equal(f.closed, 0);
  assert.equal(f.calls.filter(call => call.options?.method === 'POST').length, 1);
});

test('dados concretos usados pelo algoritmo ficam visíveis antes da aceitação', () => {
  const html = renderFitnessCandidates({ candidates: [
    { ...candidate, input: { meanPower20min: 300, factor: 0.95 } },
    { ...candidate, id: 'vdot', metric: 'VDOT', value: 61, input: { raceDistanceMeters: 5000, raceTimeSeconds: 1000 } },
  ] });
  assert.match(html, /300 W de potência média em 20 minutos × fator 0,95/);
  assert.match(html, /5\.000 m em 1\.000 s \(tempo decorrido\)/);
  assert.match(html, /máximos, contínuos e realizados em condições adequadas/);
});

test('resultado de teste calculável abre calculadora existente com atleta e métrica, sem criar avaliação automaticamente', async t => {
  const calculated = [], ftpProtocol = { ...protocol, id: 'bike-ftp-20', sport: 'bike', metric: 'FTP', method: 'ftp20' };
  const f = fixture(t, (url, options, profile) => url.endsWith('/profile') ? profile : url === '/api/fitness-protocols' ? { protocols: [ftpProtocol] } : url.endsWith('/fitness-tests') ? { tests: [{ id: 'test', athleteId: 'athlete', scheduledOn: '2026-11-01', status: 'scheduled', version: 2, protocol: ftpProtocol }] } : {}, { onCalculate: async (...args) => { calculated.push(args); } });
  await f.ui.openTest('athlete', 'test', { canManage: true });
  assert.match(f.html, /Calcular com o resultado do teste/);
  await f.nodes['[data-fitness-calculate-result]'].events.click();
  assert.deepEqual(calculated, [['athlete', 'FTP']]);
  assert.equal(f.calls.filter(call => call.options?.method).length, 0);
  await f.ui.openTest('athlete', 'test', { canManage: false });
  assert.doesNotMatch(f.html, /data-fitness-calculate-result/);
});

test('métrica registrada manualmente não oferece calculadora incompatível', async t => {
  const f = fixture(t, (url, options, profile) => url.endsWith('/profile') ? profile : url === '/api/fitness-protocols' ? { protocols: [protocol] } : url.endsWith('/fitness-tests') ? { tests: [{ id: 'test', athleteId: 'athlete', scheduledOn: '2026-11-01', status: 'scheduled', version: 2, protocol }] } : {}, { onCalculate: async () => {} });
  await f.ui.openTest('athlete', 'test', { canManage: true });
  assert.doesNotMatch(f.html, /data-fitness-calculate-result/);
  assert.match(f.html, /data-fitness-record-result/);
});
