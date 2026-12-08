import test from 'node:test';
import assert from 'node:assert/strict';
import { createWeekPlannerUI, eligibleProposalWeeks, renderWeekProposal, renderWeekHistory, renderWeekSessions } from '../public/week-planner-ui.mjs';

const today = '2026-12-04';
const document = { name: 'Plano do atleta', athlete: 'Atleta', start: '2026-12-01', totalWeeks: 8, schedule: { 2: [] } };
const plan = { id: 'plan-id', athleteName: 'Atleta', version: 3, canEdit: true, document };
const session = { id: 'suggested-session', day: 1, sport: 'run', classification: 'E', custom: { name: 'Corrida leve', sport: 'run', classification: 'E', notes: 'Conferir sensação de esforço.', blocks: [{ stage: 'main', kind: 'continuous', work: { value: 30, unit: 'min' }, prescription: 'rpe', intensity: { rpe: 3 } }] } };
const proposal = { proposalId: 'server-fingerprint', planId: 'plan-id', planVersion: 3, week: 2, targetWeek: 2, start: '2026-12-08', end: '2026-12-14', phase: 'Base', currentPhase: 'Base', sessions: [session], sessionDetails: [{ sessionId: session.id, date: '2026-12-08', sport: 'run', durationMinutes: 30, estimatedTss: null, reason: 'Mantida a duração observada.' }], analysis: { weeks: [{ start: '2026-11-24', end: '2026-11-30', complete: true, activityCount: 3, recordedDays: 3, durationMinutes: 150, knownTss: 75, tss: null, missingLoadCount: 1 }], sports: [{ sport: 'run', referenceMinutes: 150, targetMinutes: 140, proposedMinutes: 140, referenceSessions: 3, proposedSessions: 3, availableDays: [2, 4, 6], habitualDays: [{ day: 2, count: 4 }], estimatedTss: null, adjustmentPercent: -6.7, reason: 'Redução conservadora para revisão.' }], load: { recent7Minutes: 150, referenceWeeklyMinutes: 160, recent7Tss: null, referenceWeeklyTss: null, ctl: null, atl: null, tsb: null, proposedMinutes: 140, proposedTss: null, modelNotice: 'Sem carga completa para o modelo.' } }, warnings: ['Uma atividade sem carga calculada.'], reasons: ['Disponibilidade e rotina recente consideradas.'], blockedReasons: [], canApply: true, existingSessions: [], privacyNotice: 'Somente registros compartilháveis.' };

const clone = value => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(resolve => setImmediate(resolve));
function element(extra = {}) { return { disabled: false, isConnected: true, events: {}, addEventListener(name, callback) { this.events[name] = callback; }, ...extra }; }
function fixture(apiHandler) {
  let html = '', opened = 0, closed = 0;
  const calls = [], applied = [], messages = [], nodes = new Map();
  const dialog = { open: false, attributes: {}, querySelector(selector) { if (selector === '[data-week-planner]') return html.includes('data-week-planner') ? {} : null; return nodes.get(selector) || null; }, querySelectorAll() { return [...nodes.values()].filter(node => Object.hasOwn(node, 'disabled')); }, setAttribute(key, value) { this.attributes[key] = value; }, removeAttribute(key) { delete this.attributes[key]; } };
  const ui = createWeekPlannerUI({
    today: () => today,
    getDialog: () => dialog,
    api: async (url, options) => {
      calls.push({ url, options });
      if (apiHandler) return apiHandler(url, options);
      if (url.endsWith('/apply')) return { plan: { ...plan, version: 4 }, appliedWeek: 2 };
      if (options?.method === 'POST') return { proposal: clone(proposal) };
      return { plan: clone(plan) };
    },
    openDialog(value) {
      for (const node of nodes.values()) node.isConnected = false;
      nodes.clear(); html = value; opened++; dialog.open = true;
      nodes.set('#week-planner-error', { textContent: '', scrollIntoView() {} });
      if (html.includes('id="week-proposal-week"')) nodes.set('#week-proposal-week', element({ value: '2' }));
      if (html.includes('data-week-regenerate')) nodes.set('[data-week-regenerate]', element());
      if (html.includes('id="week-proposal-apply"')) {
        const reviewed = element({ checked: false }), replacement = element({ checked: false });
        const fields = { namedItem: name => name === 'confirmReviewed' ? reviewed : name === 'replaceExisting' && html.includes('name="replaceExisting"') ? replacement : null };
        nodes.set('#week-proposal-apply', element({ elements: fields }));
        nodes.set('#week-proposal-apply button[type="submit"]', element({ matches: selector => selector === '#week-proposal-apply button[type="submit"]' }));
      }
    },
    closeDialog() { closed++; dialog.open = false; },
    toast: value => messages.push(value),
    onApplied: async (saved, week) => applied.push({ saved, week }),
  });
  return { ui, calls, nodes, dialog, applied, messages, get html() { return html; }, get opened() { return opened; }, get closed() { return closed; } };
}
function submit(f) { const form = f.nodes.get('#week-proposal-apply'); return form.events.submit({ preventDefault() {}, currentTarget: form }); }

test('semanas elegíveis respeitam a data inicial real do plano e a janela futura de 14 dias', () => {
  assert.deepEqual(eligibleProposalWeeks(document, { today }), [{ week: 2, start: '2026-12-08', end: '2026-12-14' }, { week: 3, start: '2026-12-15', end: '2026-12-21' }]);
  assert.deepEqual(eligibleProposalWeeks({ ...document, start: today, totalWeeks: 2 }, { today }), [{ week: 2, start: '2026-12-11', end: '2026-12-17' }]);
  assert.deepEqual(eligibleProposalWeeks({ ...document, start: '2026-12-19' }, { today }), []);
  assert.deepEqual(eligibleProposalWeeks({ ...document, start: '2026-02-30' }, { today }), []);
  assert.deepEqual(eligibleProposalWeeks({ ...document, totalWeeks: 1000 }, { today }), []);
});

test('prévia distingue carga desconhecida, parcial, modelo indisponível e tempo observado', () => {
  const html = renderWeekHistory(proposal.analysis);
  assert.match(html, /Dias sem registro não comprovam descanso/);
  assert.match(html, /carga indisponível não é carga zero/);
  assert.match(html, /Parcial conhecido: 75/);
  assert.match(html, /1 sem carga calculada/);
  assert.match(html, /ATL indisponível · CTL indisponível/);
  assert.match(html, /150 min/);
  assert.match(html, /Total sugerido para revisão/);
  assert.match(html, /140 min/);
  assert.doesNotMatch(html, /ATL 0|CTL 0|TSB 0/);
  const pending = { ...proposal.analysis, weeks: proposal.analysis.weeks.map(week => ({ ...week, duplicateReviewCount: 2 })) };
  assert.match(renderWeekHistory(pending), /2 em revisão por possível duplicidade/);
});

test('proposta exibe dias reais, blocos, disponibilidade, fase e justificativas', () => {
  const html = renderWeekProposal(proposal);
  assert.match(html, /08\/12\/2026 a 14\/12\/2026/);
  assert.match(html, /Base aeróbica/);
  assert.match(html, /Ter, Qui, Sáb/);
  assert.match(html, /Ter \(4\)/);
  assert.match(html, /150 → 140 min/);
  assert.match(html, /Mantida a duração observada/);
  assert.match(html, /PSE 3\/10/);
  assert.match(html, /TSS indisponível/);
  assert.match(html, /Aplicar ao rascunho/);
  assert.match(html, /name="confirmReviewed" required/);
  assert.doesNotMatch(html, /name="replaceExisting"/);
});

test('bloqueios não oferecem aplicação e substituição de semana existente exige confirmação própria', () => {
  const blocked = renderWeekProposal({ ...proposal, canApply: false, sessions: [], blockedReasons: ['Histórico insuficiente.'] });
  assert.match(blocked, /Histórico insuficiente/);
  assert.doesNotMatch(blocked, /id="week-proposal-apply"|Aplicar ao rascunho/);
  const existing = renderWeekProposal({ ...proposal, existingSessions: [{ id: 'old', name: 'Longo planejado', sport: 'run', day: 6 }] });
  assert.match(existing, /já tem 1 sessão/);
  assert.match(existing, /Longo planejado/);
  assert.match(existing, /name="replaceExisting" required/);
  assert.match(existing, /publicação existente permanecem como estão/);
});

test('textos e blocos externos são escapados em todos os pontos de apresentação', () => {
  const hostile = '<img src=x onerror="bad()">';
  const html = renderWeekProposal({ ...proposal, phase: hostile, currentPhase: hostile, privacyNotice: hostile, warnings: [hostile], reasons: [hostile], blockedReasons: [hostile], sessions: [{ ...session, classification: hostile, custom: { ...session.custom, name: hostile, notes: hostile, blocks: [{ stage: 'main', kind: 'continuous', work: { value: 20, unit: hostile }, prescription: 'powerPct', intensity: { percentMin: 50, percentMax: 60, basis: hostile } }] } }], existingSessions: [{ id: 'old', name: hostile, sport: hostile, day: 4 }] });
  assert.doesNotMatch(html, /<img|<script|onerror="bad/);
  assert.match(html, /&lt;img/);
  assert.equal(renderWeekSessions({ sessions: [] }).includes('Nenhuma sessão'), true);
});

test('abrir o gerador só solicita prévia; aplicação requer revisão e nunca publica', async () => {
  const f = fixture();
  await f.ui.open({ plan });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, '/api/plans/plan-id/week-proposal');
  assert.deepEqual(f.calls[0].options.body, { version: 3, week: 2 });
  submit(f); await settle();
  assert.equal(f.calls.length, 1);
  assert.match(f.nodes.get('#week-planner-error').textContent, /Confirme a revisão/);
  f.nodes.get('#week-proposal-apply').elements.namedItem('confirmReviewed').checked = true;
  submit(f); await settle();
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.calls[1].options.body, { version: 3, week: 2, proposalId: 'server-fingerprint', confirmReviewed: true, replaceExisting: false });
  assert.equal(f.calls.some(call => /publish/.test(call.url) || call.options?.method === 'PUT'), false);
  assert.equal(f.closed, 1);
  assert.equal(f.applied[0].saved.version, 4);
  assert.equal(f.applied[0].week, 2);
});

test('rascunho existente não pode ser substituído apenas com a confirmação geral', async () => {
  const f = fixture((url) => url.endsWith('/apply') ? { plan, appliedWeek: 2 } : { proposal: { ...clone(proposal), existingSessions: [{ id: 'old', name: 'Sessão anterior', sport: 'run', day: 1 }] } });
  await f.ui.open({ plan, week: 2 });
  const form = f.nodes.get('#week-proposal-apply');
  form.elements.namedItem('confirmReviewed').checked = true;
  submit(f); await settle();
  assert.equal(f.calls.length, 1);
  assert.match(f.nodes.get('#week-planner-error').textContent, /Confirme a substituição/);
  form.elements.namedItem('replaceExisting').checked = true;
  submit(f); await settle();
  assert.equal(f.calls[1].options.body.replaceExisting, true);
});

test('conflito de versão impede reutilizar a prévia; atualizar recarrega o plano e exige nova revisão', async () => {
  let previews = 0, applies = 0;
  const f = fixture((url, options) => {
    if (url.endsWith('/apply')) { applies++; throw Object.assign(new Error('O histórico mudou. Gere uma nova proposta.'), { status: 409 }); }
    if (!options) return { plan: { ...plan, version: 5 } };
    previews++;
    return { proposal: { ...clone(proposal), proposalId: `proposal-${previews}`, planVersion: previews > 1 ? 5 : 3 } };
  });
  await f.ui.open({ plan });
  f.nodes.get('#week-proposal-apply').elements.namedItem('confirmReviewed').checked = true;
  submit(f); await settle();
  assert.equal(applies, 1);
  assert.equal(f.closed, 0);
  assert.equal(f.applied.length, 0);
  assert.equal(f.nodes.get('#week-proposal-apply button[type="submit"]').disabled, true);
  submit(f); await settle();
  assert.equal(applies, 1);
  f.nodes.get('[data-week-regenerate]').events.click(); await settle();
  assert.equal(f.calls.at(-2).options, undefined);
  assert.equal(f.calls.at(-1).options.body.version, 5);
  assert.equal(f.nodes.get('#week-proposal-apply').elements.namedItem('confirmReviewed').checked, false);
  assert.equal(f.nodes.get('#week-proposal-apply button[type="submit"]').disabled, false);
});

test('fechar ou resetar durante a consulta impede uma resposta antiga de reabrir o diálogo', async () => {
  let resolve;
  const f = fixture(() => new Promise(done => { resolve = done; }));
  const opening = f.ui.open({ plan });
  f.dialog.open = false;
  const count = f.opened;
  resolve({ proposal: clone(proposal) }); await opening;
  assert.equal(f.opened, count);
  assert.equal(f.closed, 0);
  let complete;
  const g = fixture(() => new Promise(done => { complete = done; }));
  const request = g.ui.open({ plan });
  g.ui.reset(); const previous = g.opened;
  complete({ proposal: clone(proposal) }); await request;
  assert.equal(g.opened, previous);
});

test('período sem semana futura explica o limite e não faz chamadas de rede', async () => {
  const f = fixture();
  await f.ui.open({ plan: { ...plan, document: { ...document, start: '2026-01-01', totalWeeks: 2 } } });
  assert.equal(f.calls.length, 0);
  assert.match(f.html, /Não há semana futura/);
  assert.doesNotMatch(f.html, /id="week-proposal-apply"/);
  await assert.rejects(f.ui.open({ plan: { ...plan, canEdit: false } }), /possa editar/);
});

test('erro na prévia termina o estado de consulta e conserva possibilidade de atualizar', async () => {
  const f = fixture(() => { throw Object.assign(new Error('Dados indisponíveis.'), { status: 503 }); });
  await f.ui.open({ plan });
  assert.match(f.html, /Dados indisponíveis/);
  assert.doesNotMatch(f.html, /Analisando registros/);
  assert.ok(f.nodes.get('[data-week-regenerate]'));
  assert.equal(f.applied.length, 0);
});

test('alterar a semana consulta a nova proposta sem aplicar ou preservar confirmações anteriores', async () => {
  const f = fixture((url, options) => ({ proposal: { ...clone(proposal), week: options.body.week, targetWeek: options.body.week } }));
  await f.ui.open({ plan });
  f.nodes.get('#week-proposal-apply').elements.namedItem('confirmReviewed').checked = true;
  f.nodes.get('#week-proposal-week').events.change({ target: { value: '3' } }); await settle();
  assert.equal(f.calls.at(-1).options.body.week, 3);
  assert.equal(f.calls.every(call => call.url.endsWith('/week-proposal')), true);
  assert.equal(f.nodes.get('#week-proposal-apply').elements.namedItem('confirmReviewed').checked, false);
});

test('abrir o rascunho ampliado sugere a semana vazia e só aplica ao documento local', async () => {
  const saved = { ...plan, document: { ...document, start: '2026-12-08', totalWeeks: 2, schedule: { 1: [clone(session)], 2: [clone(session)] } } };
  const draft = { ...clone(saved.document), name: 'Plano ampliado', totalWeeks: 3, schedule: { ...saved.document.schedule, 3: [] }, weekPhases: { 3: 'Threshold' } };
  const snapshot = clone(draft);
  const applied = { ...snapshot, schedule: { ...snapshot.schedule, 3: [clone(session)] } };
  const f = fixture((url, options) => {
    assert.deepEqual(options.body.draft, snapshot);
    assert.equal(options.body.version, saved.version);
    assert.equal(options.body.week, 3);
    return url.endsWith('/apply') ? { document: applied, appliedWeek: 3 } : { proposal: { ...clone(proposal), week: 3, targetWeek: 3, phase: 'Threshold' } };
  });

  await f.ui.open({ plan: saved, draft, week: 2 });
  assert.match(f.html, /Plano ampliado/);
  assert.match(f.html, /value="3" selected>Semana 3 · 22\/12\/2026–28\/12\/2026 · sem sessões/);
  assert.match(f.html, /Limiar/);
  assert.match(f.html, /Use Salvar rascunho/);
  draft.name = 'Alteração posterior ao pedido';
  f.nodes.get('#week-proposal-apply').elements.namedItem('confirmReviewed').checked = true;
  submit(f); await settle();
  assert.deepEqual(f.calls.map(call => call.url), ['/api/plans/plan-id/week-proposal', '/api/plans/plan-id/week-proposal/apply']);
  assert.deepEqual(f.applied, [{ saved: applied, week: 3 }]);
  assert.equal(f.closed, 1);
  assert.equal(saved.document.totalWeeks, 2);
});

test('atualizar após conflito preserva a versão de base e todas as alterações locais', async () => {
  const draft = { ...clone(document), start: today, schedule: { 1: [], 2: [] } };
  const f = fixture((url) => {
    if (url.endsWith('/apply')) throw Object.assign(new Error('O planejamento mudou desde a análise.'), { status: 409 });
    return { proposal: { ...clone(proposal), week: 1, targetWeek: 1, start: today } };
  });
  await f.ui.open({ plan, draft });
  assert.equal(f.calls[0].options.body.week, 1);
  f.nodes.get('#week-proposal-apply').elements.namedItem('confirmReviewed').checked = true;
  submit(f); await settle();
  assert.equal(f.nodes.get('#week-proposal-apply button[type="submit"]').disabled, true);
  assert.match(f.nodes.get('#week-planner-error').textContent, /As alterações continuam no rascunho aberto/);
  f.nodes.get('[data-week-regenerate]').events.click(); await settle();
  assert.deepEqual(f.calls.at(-1).options.body, { version: plan.version, week: 1, draft });
  assert.equal(f.calls.every(call => call.options?.method === 'POST'), true);
  assert.equal(f.nodes.get('#week-proposal-apply').elements.namedItem('confirmReviewed').checked, false);
  assert.equal(f.applied.length, 0);
});

test('a revisão distingue a base planejada, a proposta inicial e a reserva de musculação', () => {
  const strength = { id: 'strength', day: 5, sport: 'strength', custom: { name: 'Musculação · dia reservado', allocationOnly: true } };
  const sports = [
    { ...proposal.analysis.sports[0], referenceSource: 'planned', referenceWeeks: [1] },
    { sport: 'bike', referenceSource: 'starter', proposedMinutes: 60, proposedSessions: 2, availableDays: [1, 5] },
    { sport: 'strength', referenceSource: 'allocation', proposedSessions: 1, availableDays: [5] },
  ];
  const html = renderWeekProposal({ ...proposal, analysis: { ...proposal.analysis, sports } });
  assert.match(html, /Sessões planejadas · semana 1/);
  assert.match(html, /Dias usados nas semanas planejadas/);
  assert.match(html, /Proposta inicial pelo nível e disponibilidade/);
  assert.match(html, /1 dia reservado/);
  const slot = renderWeekSessions({ ...proposal, sessions: [strength], sessionDetails: [{ sessionId: 'strength', allocationOnly: true }] });
  assert.match(slot, /Dia reservado para a musculação/);
  assert.doesNotMatch(slot, /TSS|PSE|Conferir blocos|indisponível/);
});


test('compromissos de avaliação e dia livre aparecem sem presumir que são sessões geradas', () => {
  const html = renderWeekProposal({ ...proposal, analysis: { ...proposal.analysis, reservedTestDates: ['2026-12-10'], freeDay: 7 } });
  assert.match(html, /Testes já agendados/);
  assert.match(html, /10\/12\/2026/);
  assert.match(html, /Dia preservado sem sessão sugerida: 14\/12\/2026/);
});


test('limite de carga e minutos não distribuídos ficam explícitos na revisão por modalidade', () => {
  const html = renderWeekProposal({ ...proposal, analysis: { ...proposal.analysis, sports: [{ ...proposal.analysis.sports[0], referenceMinutes: 90, proposedMinutes: 57.6, adjustmentPercent: -36, targetTss: 42.5, estimatedTss: 42.4, unscheduledMinutes: 32.4, deltaFromHistoryMinutes: -32.4 }] } });
  assert.match(html, /90 → 57,6 min/);
  assert.match(html, /-36%/);
  assert.match(html, /TSS proposto: 42,4/);
  assert.match(html, /Limite usado nesta proposta: 42,5 TSS/);
  assert.match(html, /32,4 min da duração inicialmente considerada não foram distribuídos/);
  assert.match(html, /proposta foi limitada pela disponibilidade, pelos compromissos ou pelo limite de carga/);
});
