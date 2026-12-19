import { METRIC_INFO, validateMetricValue } from './fitness.mjs';
import { parseThresholdPace, formatThresholdPace } from './profile-ui.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
const number = value => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '—';
const todayBR = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dateLabel = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('/') : 'Data não informada';
const metricLabel = metric => METRIC_INFO[metric]?.label || metric;
const displayValue = (metric, value) => metric === 'CSS' ? `${formatThresholdPace(value)} min/100 m` : metric === 'LTP' ? `${formatThresholdPace(value)} min/km` : `${number(value)} ${METRIC_INFO[metric]?.unit || ''}`;
const SPORTS = { run: '🏃 Corrida', bike: '🚴 Ciclismo', swim: '🏊 Natação', strength: '🏋️ Musculação' };
const STATUSES = { scheduled: 'Teste agendado', completed: 'Teste concluído', cancelled: 'Teste cancelado' };
const safeUrl = value => { try { const url = new URL(value); return url.protocol === 'https:' ? url.href : null; } catch { return null; } };
const input = (label, name, value = '', attrs = '') => `<label class="field"><span>${esc(label)}</span><input name="${esc(name)}" value="${esc(value)}" ${attrs}></label>`;
const select = (label, name, value, options) => `<label class="field"><span>${esc(label)}</span><select name="${esc(name)}">${options.map(([id, text]) => `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></label>`;
const notes = (label, value = '', required = false) => `<label class="field full"><span>${esc(label)}</span><textarea name="notes" maxlength="2000" ${required ? 'required' : ''}>${esc(value)}</textarea></label>`;
const candidateInputs = candidate => candidate.metric === 'VDOT' ? `<p><strong>Dados usados:</strong> ${number(candidate.input?.raceDistanceMeters)} m em ${number(candidate.input?.raceTimeSeconds)} s (tempo decorrido).</p>` : candidate.metric === 'FTP' ? `<p><strong>Dados usados:</strong> ${number(candidate.input?.meanPower20min)} W de potência média em 20 minutos × fator ${number(candidate.input?.factor)}.</p>` : '';
const warnings = values => Array.isArray(values) && values.length ? `<ul class="fitness-warnings">${values.map(value => `<li>${esc(value)}</li>`).join('')}</ul>` : '';
const header = (title, subtitle = '') => `<header class="dialog-head"><div><h2 id="dialog-title">${esc(title)}</h2>${subtitle ? `<p class="subtle">${esc(subtitle)}</p>` : ''}</div><button type="button" class="icon-btn" data-action="close" aria-label="Fechar avaliações">×</button></header>`;

export function renderFitnessProtocol(protocol) {
  if (!protocol) return '<p class="subtle">Não há um protocolo disponível para esta combinação. Use uma avaliação conduzida por profissional e registre o resultado manualmente.</p>';
  const sources = (protocol.sourceUrls || []).map(safeUrl).filter(Boolean);
  return `<section class="fitness-protocol"><h3>${esc(protocol.name)}</h3><p class="subtle">${esc(SPORTS[protocol.sport] || protocol.sport)} · ${esc(metricLabel(protocol.metric))}${Number.isFinite(protocol.durationMinutes) ? ` · aproximadamente ${number(protocol.durationMinutes)} min` : ''}</p><ol>${(protocol.steps || []).map(step => `<li>${esc(step)}</li>`).join('')}</ol>${warnings(protocol.limitations)}${sources.length ? `<p class="fitness-sources">Referências: ${sources.map((source, index) => `<a href="${esc(source)}" target="_blank" rel="noopener noreferrer">fonte ${index + 1}</a>`).join(' · ')}</p>` : ''}</section>`;
}

export function renderFitnessCandidates(data = {}) {
  const candidates = Array.isArray(data.candidates) ? data.candidates : [];
  return `<section class="fitness-candidates"><p class="fitness-notice">${esc(data.notice || 'São sugestões para revisão. O registro exige confirmar as condições do esforço e aceitar as limitações; nenhuma referência é atualizada automaticamente.')}</p><p class="subtle">Janela de análise: ${Number.isInteger(data.windowDays) ? data.windowDays : 56} dias. O sistema oferece sugestões de VDOT na corrida e FTP no ciclismo. Mínimo operacional: ${Number.isInteger(data.minimumSessions) ? data.minimumSessions : 3} sessões elegíveis. Quantidade de sessões, por si só, não demonstra esforço máximo nem valida o resultado.</p>${candidates.length ? candidates.map(candidate => `<form class="fitness-candidate" data-candidate-id="${esc(candidate.id)}"><div class="fitness-candidate-head"><div><h3>${esc(metricLabel(candidate.metric))}</h3><span class="fitness-estimate-label">Estimativa de treino · requer revisão</span></div><strong>${esc(displayValue(candidate.metric, candidate.value))}</strong></div><p>Data da evidência: <strong>${dateLabel(candidate.assessedAt)}</strong>. ${Number.isInteger(candidate.eligibleSessions) ? `${candidate.eligibleSessions} sessões elegíveis.` : ''}</p>${warnings(candidate.warnings)}${Number.isFinite(candidate.details?.rSquared) ? `<p>Ajuste R²: ${number(candidate.details.rSquared)}. O ajuste não demonstra que os esforços foram máximos.</p>` : ''}<details><summary>Conferir sessões e trechos utilizados</summary>${candidateInputs(candidate)}<ul class="fitness-evidence">${(candidate.evidence || []).map(item => `<li><strong>${esc(item.name || 'Atividade')}</strong> · ${dateLabel(item.performedOn)}${item.segment ? `<span>${esc(typeof item.segment === 'string' ? item.segment : [item.segment.durationSeconds ? `${number(item.segment.durationSeconds)} s` : '', item.segment.distanceMeters ? `${number(item.segment.distanceMeters)} m` : '', item.segment.powerWatts ? `${number(item.segment.powerWatts)} W` : ''].filter(Boolean).join(' · '))}</span>` : ''}</li>`).join('')}</ul></details><label class="check-label"><input type="checkbox" name="confirmMaximalEffort" required><span>Conferi com o atleta que os esforços usados foram máximos, contínuos e realizados em condições adequadas ao método descrito.</span></label><label class="check-label"><input type="checkbox" name="confirmEstimate" required><span>Entendo as limitações e autorizo registrar este valor como estimativa de treino, preservando sua procedência.</span></label>${notes('Justificativa da aceitação e condições verificadas', '', true)}<button type="submit" class="btn primary">Aceitar e registrar estimativa</button></form>`).join('') : '<p class="fitness-empty">Ainda não há evidência suficiente para sugerir uma avaliação. Você pode inserir um resultado conhecido ou agendar um teste.</p>'}${Array.isArray(data.unavailable) && data.unavailable.length ? `<details class="fitness-unavailable" open><summary>Por que algumas métricas não foram estimadas?</summary><ul>${data.unavailable.map(item => `<li><strong>${esc(metricLabel(item.metric))}:</strong> ${esc(item.reason)}</li>`).join('')}</ul></details>` : ''}</section>`;
}

/** Markers have text and status in addition to colour; athletes can open the protocol. */
export function renderFitnessCalendarTests(tests = [], date) {
  const day = date instanceof Date ? date.toISOString().slice(0, 10) : String(date || '').slice(0, 10);
  return tests.filter(test => test.scheduledOn === day && test.status !== 'cancelled').map(test => `<button type="button" class="fitness-calendar-test ${test.status === 'completed' ? 'completed' : 'scheduled'}" data-fitness-test="${esc(test.id)}" data-fitness-athlete="${esc(test.athleteId)}" title="${esc(`${STATUSES[test.status] || 'Teste'}: ${test.protocol?.name || metricLabel(test.protocol?.metric || 'aptidão')}`)}"><span aria-hidden="true">${test.status === 'completed' ? '✅' : '🧪'}</span><span><strong>${esc(STATUSES[test.status] || 'Teste')}</strong><small>${esc(test.protocol?.name || 'Avaliação de aptidão')}</small></span></button>`).join('');
}

export function manualFitnessPayload(form) {
  const metric = form.get('metric');
  const value = ['LTP','CSS'].includes(metric) ? parseThresholdPace(form.get('value'),metric) : Number(form.get('value'));
  validateMetricValue(metric, value);
  const justification = String(form.get('notes') || '').trim();
  if (!justification) throw new Error('Informe a origem do valor e a justificativa do registro.');
  return { metric, method: 'manual', value, assessedAt: form.get('assessedAt'), notes: justification };
}

export function createFitnessWorkflowUI({ api, openDialog, closeDialog, toast, onSaved = async () => {}, onCalculate }) {
  if (typeof api !== 'function' || typeof openDialog !== 'function') throw new TypeError('A avaliação exige api e openDialog.');
  let context = null, generation = 0, pending = false, currentView = 'manual', estimates = null, testContext = null;
  const dialog = () => document.querySelector('#dialog');
  const path = () => `/api/athletes/${encodeURIComponent(context.athleteId)}`;
  const isLive = ticket => generation === ticket && dialog()?.open !== false && !!dialog()?.querySelector('[data-fitness-workflow]');
  function showError(error) {
    const target = dialog()?.querySelector('#fitness-workflow-error');
    if (target) { target.textContent = error?.message || 'Não foi possível concluir a operação.'; target.scrollIntoView?.({ block: 'nearest' }); }
    else toast?.(error?.message || 'Não foi possível concluir a operação.');
  }
  function mount(content) {
    generation++;
    openDialog(content);
    dialog()?.addEventListener?.('cancel', event => { if (pending) event.preventDefault(); }, { once: true });
    return generation;
  }
  async function run(work, success) {
    if (pending) return;
    pending = true;
    const ticket = generation, node = dialog();
    const controls = [...(node?.querySelectorAll('button,input,select,textarea') || [])].map(control => [control, control.disabled]);
    controls.forEach(([control]) => { control.disabled = true; });
    node?.setAttribute?.('aria-busy', 'true');
    try { const result = await work(); if (isLive(ticket)) await success?.(result); }
    catch (error) { if (isLive(ticket)) showError(error); }
    finally { pending = false; node?.removeAttribute?.('aria-busy'); controls.forEach(([control, disabled]) => { if (control.isConnected) control.disabled = disabled; }); }
  }
  async function changed() {
    try { await onSaved(context.athleteId); }
    catch { toast?.('Registro salvo. Atualize o painel para consultar os dados mais recentes.'); }
  }
  function shell(content) {
    return `${header('Avaliação de aptidão', context.data.profile?.name || 'Referências para prescrição e acompanhamento')}<div class="dialog-body fitness-workflow" data-fitness-workflow><div id="fitness-workflow-error" class="error-summary" role="alert"></div><p>Escolha como atualizar a referência. Avaliações anteriores e cargas já registradas serão preservadas.</p><nav class="fitness-tabs" aria-label="Forma de avaliar">${[['manual', '✍️ Inserir valor'], ['estimate', '📊 Estimar pelos treinos'], ['schedule', '📅 Agendar teste']].map(([view, label]) => `<button type="button" class="btn ${currentView === view ? 'primary' : ''}" data-fitness-view="${view}" aria-pressed="${currentView === view}">${label}</button>`).join('')}</nav>${content}</div><footer class="dialog-foot"><p class="subtle">Agendar um teste não torna uma avaliação válida.</p><button type="button" class="btn" data-action="close">Fechar</button></footer>`;
  }
  function manualForm() {
    const metric = context.metric, assessment = context.data.metrics?.[metric], info = METRIC_INFO[metric];
    return `<form id="fitness-manual-form"><h3>Registrar um valor conhecido</h3><p class="subtle">Informe um resultado já avaliado, com a data e a origem. Este registro é identificado como ajuste manual; ele não é uma medição feita pelo Cadencia.</p>${assessment ? `<p class="fitness-current">Referência registrada: <strong>${esc(displayValue(metric, assessment.value))}</strong> · ${dateLabel(assessment.assessedAt)}. Confira se ainda corresponde à aptidão atual.</p>` : ''}${select('Parâmetro', 'metric', metric, Object.entries(METRIC_INFO).map(([id, value]) => [id, value.label]))}<div class="form-grid">${input(metric === 'CSS' ? 'CSS (min:ss por 100 m)' : metric === 'LTP' ? 'Ritmo de limiar (min:ss por km)' : `Valor (${info.unit})`, 'value', '', ['LTP','CSS'].includes(metric) ? 'type="text" inputmode="text" placeholder="mm:ss" pattern="[0-9]{1,2}:[0-5][0-9]" required' : `type="number" min="${info.min}" max="${info.max}" step="any" required`)}${input('Data da avaliação realizada', 'assessedAt', todayBR(), `type="date" min="2000-01-01" max="${todayBR()}" required`)}</div>${metric === 'LTHR' ? '<p class="fitness-notice">Use a frequência cardíaca de limiar avaliada, não a FC máxima nem uma fórmula baseada na idade. Registre a modalidade da avaliação nas observações.</p>' : ''}${metric === 'VDOT' ? '<p class="fitness-notice">VDOT é um índice de desempenho de corrida; não equivale a VO₂máx medido em laboratório.</p>' : ''}${notes('Origem do valor, modalidade e justificativa', '', true)}<button type="submit" class="btn primary">Registrar avaliação manual</button></form>`;
  }
  function scheduledTests() {
    const tests = [...(context.tests || [])].sort((a, b) => a.status === b.status ? (a.status === 'scheduled' ? a.scheduledOn.localeCompare(b.scheduledOn) : b.scheduledOn.localeCompare(a.scheduledOn)) : a.status === 'scheduled' ? -1 : b.status === 'scheduled' ? 1 : b.scheduledOn.localeCompare(a.scheduledOn));
    return `<section class="fitness-test-list"><h3>Avaliações agendadas e histórico</h3><p class="subtle">Consulte ou gerencie testes mesmo fora do período de um planejamento.</p>${tests.length ? `<ul>${tests.map(test => `<li><button type="button" class="fitness-test-list-item" data-fitness-scheduled-test="${esc(test.id)}"><span><strong>${dateLabel(test.scheduledOn)} · ${esc(test.protocol?.name || 'Avaliação de aptidão')}</strong><small>${esc(STATUSES[test.status] || 'Teste')}</small></span><span aria-hidden="true">→</span></button></li>`).join('')}</ul>` : '<p class="subtle">Nenhum teste agendado até agora.</p>'}</section>`;
  }
  function scheduleForm(draft = {}) {
    const sports = Object.entries(SPORTS), sport = draft.sport || context.sport || (['FTP', 'CP'].includes(context.metric) ? 'bike' : 'run');
    const sportProtocols = context.protocols.filter(protocol => protocol.sport === sport);
    const metrics = [...new Set(sportProtocols.map(protocol => protocol.metric))];
    const metric = metrics.includes(draft.metric || context.metric) ? draft.metric || context.metric : metrics[0];
    const eligible = sportProtocols.filter(protocol => protocol.metric === metric);
    const selected = eligible.find(protocol => protocol.id === draft.protocolId) || eligible[0];
    return `<form id="fitness-schedule-form"><h3>Reservar um dia para avaliação</h3><p class="subtle">O teste aparece no calendário do atleta e do treinador. Revise as sessões já planejadas e a recuperação antes de escolher a data.</p><div class="form-grid">${select('Modalidade', 'sport', sport, sports)}${metrics.length ? select('Parâmetro a estimar', 'metric', metric, metrics.map(value => [value, metricLabel(value)])) : ''}</div>${eligible.length ? select('Protocolo', 'protocolId', selected?.id, eligible.map(protocol => [protocol.id, protocol.name])) : ''}${renderFitnessProtocol(selected)}${selected ? `${input('Dia do teste', 'scheduledOn', draft.scheduledOn || todayBR(), `type="date" min="${todayBR()}" required`)}${notes('Orientações adicionais para o atleta', draft.notes || '')}<button type="submit" class="btn primary">Agendar no calendário</button>` : '<p>Não é feita conversão de métricas de corrida ou ciclismo para esta modalidade. Cadastre manualmente resultados de avaliações apropriadas quando houver uma referência compatível no sistema.</p>'}</form>`;
  }
  function render(view = currentView, scheduleDraft) {
    currentView = view;
    mount(shell(view === 'manual' ? manualForm() : view === 'schedule' ? scheduleForm(scheduleDraft) + scheduledTests() : estimates ? renderFitnessCandidates(estimates) : '<p role="status">Consultando as sessões elegíveis…</p>'));
    bind();
  }
  async function loadEstimates() {
    estimates = null; render('estimate');
    await run(() => api(`${path()}/fitness-estimates`), data => { estimates = data; render('estimate'); });
  }
  function bind() {
    const node = dialog();
    node?.querySelectorAll('[data-fitness-view]').forEach(button => button.addEventListener('click', async () => {
      if (pending) return;
      if (button.dataset.fitnessView === 'estimate') await loadEstimates();
      else render(button.dataset.fitnessView);
    }));
    node?.querySelectorAll('[data-fitness-scheduled-test]').forEach(button => button.addEventListener('click', async () => { if (pending) return; try { await openTest(context.athleteId, button.dataset.fitnessScheduledTest, { canManage: true }); } catch (error) { showError(error); } }));
    const manual = node?.querySelector('#fitness-manual-form');
    manual?.elements.metric.addEventListener('change', () => { context.metric = manual.elements.metric.value; render('manual'); });
    manual?.addEventListener('submit', event => {
      event.preventDefault(); if (pending || !manual.reportValidity()) return;
      let body; try { body = manualFitnessPayload(new FormData(manual)); } catch (error) { showError(error); return; }
      run(() => api(`${path()}/assessments`, { method: 'POST', body }), async () => { await changed(); closeDialog?.(); toast?.('Avaliação manual registrada. O histórico anterior foi preservado.'); });
    });
    node?.querySelectorAll('[data-candidate-id]').forEach(form => form.addEventListener('submit', event => {
      event.preventDefault(); if (pending || !form.reportValidity()) return;
      const data = new FormData(form), justification = String(data.get('notes') || '').trim();
      if (!data.has('confirmEstimate') || !data.has('confirmMaximalEffort') || !justification) { showError(new Error('Confirme as condições do esforço, aceite as limitações e registre a justificativa.')); return; }
      run(() => api(`${path()}/fitness-estimates/accept`, { method: 'POST', body: { candidateId: form.dataset.candidateId, confirmEstimate: true, confirmMaximalEffort: true, notes: justification } }), async () => { await changed(); closeDialog?.(); toast?.('Estimativa registrada com sua procedência e a data da evidência.'); });
    }));
    const schedule = node?.querySelector('#fitness-schedule-form');
    if (schedule) {
      for (const name of ['sport', 'metric', 'protocolId']) schedule.elements.namedItem(name)?.addEventListener('change', () => { const draft = Object.fromEntries(new FormData(schedule)); render('schedule', draft); });
      schedule.addEventListener('submit', event => {
        event.preventDefault(); if (pending || !schedule.reportValidity()) return;
        const data = new FormData(schedule);
        run(() => api(`${path()}/fitness-tests`, { method: 'POST', body: { protocolId: data.get('protocolId'), scheduledOn: data.get('scheduledOn'), notes: data.get('notes') || '' } }), async () => { await changed(); closeDialog?.(); toast?.('Teste agendado no calendário. A avaliação será registrada depois da realização.'); });
      });
    }
  }
  async function open(athleteId, preferredMetric = 'LTP', { view = 'manual', sport } = {}) {
    if (pending) return;
    const ticket = ++generation;
    const [data, catalog, listing] = await Promise.all([api(`/api/athletes/${encodeURIComponent(athleteId)}/profile`), api('/api/fitness-protocols'), api(`/api/athletes/${encodeURIComponent(athleteId)}/fitness-tests`)]);
    if (generation !== ticket) return;
    context = { athleteId, data, tests: listing.tests || [], protocols: catalog.protocols || [], metric: Object.hasOwn(METRIC_INFO, preferredMetric) ? preferredMetric : 'LTP', sport: Object.hasOwn(SPORTS, sport) ? sport : null };
    testContext = null; estimates = null;
    if (view === 'estimate') await loadEstimates();
    else render(view === 'schedule' ? 'schedule' : 'manual');
  }
  function renderTest() {
    const { test, canManage } = testContext, protocol = test.protocol || context.protocols.find(item => item.id === test.protocolId);
    const choices = (context.data.assessments || []).filter(assessment => assessment.method !== 'training-estimate' && assessment.metric === protocol?.metric && assessment.assessedAt >= test.scheduledOn && assessment.assessedAt <= todayBR());
    mount(`${header(protocol?.name || 'Teste de aptidão', `${STATUSES[test.status] || 'Teste'} · ${dateLabel(test.scheduledOn)}`)}<div class="dialog-body fitness-workflow" data-fitness-workflow><div id="fitness-workflow-error" class="error-summary" role="alert"></div>${renderFitnessProtocol(protocol)}${test.notes ? `<p class="fitness-test-notes"><strong>Orientações do treinador:</strong><br>${esc(test.notes)}</p>` : ''}${test.status === 'completed' ? '<p class="fitness-notice">Teste concluído e vinculado a uma avaliação registrada.</p>' : ''}${canManage && test.status === 'scheduled' ? `<section class="fitness-test-management"><h3>Após realizar o teste</h3><p>Registre o resultado da avaliação e vincule-o abaixo. O agendamento, sozinho, não atualiza as referências de aptidão.</p>${protocol?.method !== 'manual' && typeof onCalculate === 'function' ? '<button type="button" class="btn primary" data-fitness-calculate-result>Calcular com o resultado do teste</button>' : ''}<button type="button" class="btn" data-fitness-record-result>Registrar resultado manual</button>${choices.length ? `<form id="fitness-complete-test">${select('Avaliação para vincular ao teste', 'assessmentId', '', [['', 'Selecione um resultado já registrado'], ...choices.map(assessment => [assessment.id, `${dateLabel(assessment.assessedAt)} · ${displayValue(assessment.metric, assessment.value)} · ${assessment.method}`])])}<button type="submit" class="btn primary">Vincular resultado e concluir teste</button></form>` : '<p class="subtle">Nenhum resultado compatível registrado na data do teste ou depois. Após registrá-lo, abra novamente este teste para concluir.</p>'}<details class="fitness-test-cancel"><summary>Cancelar este agendamento</summary><p>O teste deixará de aparecer no calendário. Avaliações já registradas serão preservadas.</p><label class="check-label"><input type="checkbox" id="fitness-confirm-cancel"><span>Confirmo o cancelamento deste teste.</span></label><button type="button" class="btn danger" data-fitness-cancel-test>Cancelar teste</button></details></section>` : !canManage ? '<p class="subtle">Seu treinador gerencia o agendamento e os resultados desta avaliação.</p>' : ''}</div><footer class="dialog-foot"><button type="button" class="btn" data-action="close">Fechar</button></footer>`);
    const node = dialog();
    node?.querySelector('[data-fitness-calculate-result]')?.addEventListener('click', async () => { if (pending) return; try { await onCalculate(context.athleteId, protocol.metric); } catch (error) { showError(error); } });
    node?.querySelector('[data-fitness-record-result]')?.addEventListener('click', () => { context.metric = protocol.metric; render('manual'); });
    node?.querySelector('#fitness-complete-test')?.addEventListener('submit', event => {
      event.preventDefault(); if (pending) return;
      const assessmentId = new FormData(event.currentTarget).get('assessmentId');
      if (!assessmentId) { showError(new Error('Selecione a avaliação realizada para concluir o teste.')); return; }
      run(() => api(`${path()}/fitness-tests/${encodeURIComponent(test.id)}`, { method: 'PATCH', body: { version: test.version, status: 'completed', assessmentId } }), async () => { await changed(); closeDialog?.(); toast?.('Teste concluído com o resultado vinculado.'); });
    });
    node?.querySelector('[data-fitness-cancel-test]')?.addEventListener('click', () => {
      if (!node.querySelector('#fitness-confirm-cancel')?.checked) { showError(new Error('Confirme o cancelamento do teste antes de continuar.')); return; }
      run(() => api(`${path()}/fitness-tests/${encodeURIComponent(test.id)}`, { method: 'PATCH', body: { version: test.version, status: 'cancelled' } }), async () => { await changed(); closeDialog?.(); toast?.('Agendamento cancelado.'); });
    });
  }
  async function openTest(athleteId, testId, { canManage = false } = {}) {
    if (pending) return;
    const ticket = ++generation;
    const base = `/api/athletes/${encodeURIComponent(athleteId)}`;
    const [data, catalog, listing] = await Promise.all([api(`${base}/profile`), api('/api/fitness-protocols'), api(`${base}/fitness-tests`)]);
    if (generation !== ticket) return;
    const test = listing.tests?.find(item => item.id === testId);
    if (!test) throw new Error('Teste não encontrado. Atualize o calendário.');
    context = { athleteId, data, tests: listing.tests || [], protocols: catalog.protocols || [], metric: test.protocol?.metric || 'LTP' };
    testContext = { test, canManage: !!canManage }; renderTest();
  }
  return { open, openTest, reset() { generation++; context = null; estimates = null; testContext = null; } };
}
