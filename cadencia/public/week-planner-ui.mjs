import { sessionTotals } from './validation.mjs';
import { CROSS_TRAINING_MODES, HEURISTICS, describeHeuristic } from './runner-profile.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const finite = value => typeof value === 'number' && Number.isFinite(value);
const number = value => finite(value) ? value.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : 'indisponível';
const dateLabel = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('/') : 'Data não informada';
const todayBR = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const addDays = (day, days) => new Date(Date.parse(`${day}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
const DAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const SPORTS = { run: '🏃 Corrida', bike: '🚴 Ciclismo', strength: '🏋️ Musculação', swim: '🏊 Natação', other: 'Outra modalidade' };
const PHASES = { Base: 'Base aeróbica', EarlyQ: 'Introdução à qualidade', Threshold: 'Limiar', Interval: 'Intervalados', Repetition: 'Repetições', RS: 'Específico', Taper: 'Polimento' };
const REFERENCE_SOURCES = { observed: 'Treinos realizados', planned: 'Sessões planejadas', starter: 'Proposta inicial pelo nível e disponibilidade', allocation: 'Reserva de dias para o treinador detalhar' };
const list = values => Array.isArray(values) && values.length ? `<ul>${values.map(value => `<li>${esc(value)}</li>`).join('')}</ul>` : '';
const phase = value => PHASES[value] || value || 'Não informado';
const sport = value => SPORTS[value] || value || 'Não informada';
const daysLabel = values => Array.isArray(values) && values.length ? values.map(day => DAYS[day - 1]).filter(Boolean).join(', ') : 'não informados';
const delta = value => finite(value) ? `${value > 0 ? '+' : ''}${number(value)}%` : 'sem comparação';
const dayLabel = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? new Date(`${value}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }) : 'Dia não informado';

/** Plan weeks are seven-day blocks from plan.start, not assumed ISO calendar weeks. */
export function eligibleProposalWeeks(document, { today = todayBR(), draft = false } = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(document?.start || '') || !Number.isInteger(document?.totalWeeks) || document.totalWeeks < 1 || document.totalWeeks > 52 || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return [];
  const parsed = Date.parse(`${document.start}T12:00:00Z`);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== document.start) return [];
  const limit = draft ? null : addDays(today, 14);
  return Array.from({ length: document.totalWeeks }, (_, index) => ({ week: index + 1, start: addDays(document.start, index * 7), end: addDays(document.start, index * 7 + 6) })).filter(item => draft ? item.start >= today : item.start > today && item.start <= limit);
}

function blockLabel(block) {
  const work = block.work || {}, recovery = block.recovery || {}, intensity = block.intensity || {};
  const quantity = part => finite(part.value) ? `${number(part.value)} ${{ min: 'min', m: 'm', km: 'km' }[part.unit] || part.unit || ''}` : 'duração a revisar';
  const target = block.prescription === 'rpe' ? `PSE ${number(intensity.rpe)}/10` : block.prescription === 'pace' ? `${intensity.paceFast || '—'}–${intensity.paceSlow || '—'} min/km` : block.prescription === 'hr' ? `${number(intensity.hrMin)}–${number(intensity.hrMax)} bpm` : block.prescription === 'powerPct' ? `${number(intensity.percentMin)}–${number(intensity.percentMax)}% ${intensity.basis || 'FTP'}` : block.prescription === 'power' ? `${number(intensity.powerMin)}–${number(intensity.powerMax)} W` : `Zona ${intensity.zone || 'a revisar'}`;
  return `${{ warmup: 'Aquecimento', main: 'Principal', cooldown: 'Desaquecimento' }[block.stage] || 'Bloco'}: ${block.kind === 'interval' ? `${number(block.reps)} × ` : ''}${quantity(work)} · ${target}${block.kind === 'interval' ? ` · pausa ${quantity(recovery)}${block.lastRecovery ? ', incluindo a última' : ', entre estímulos'}` : ''}`;
}

export function renderWeekHistory(analysis = {}) {
  const weeks = Array.isArray(analysis.weeks) ? analysis.weeks : [], load = analysis.load || {};
  return `<section class="week-proposal-history"><h3>O que foi observado</h3><p class="subtle">São os registros disponíveis ao treinador. Dias sem registro não comprovam descanso; carga indisponível não é carga zero.</p>${weeks.length ? `<div class="week-proposal-table-wrap"><table><caption>Semanas anteriores realizadas — dados registrados</caption><thead><tr><th scope="col">Período</th><th scope="col">Sessões</th><th scope="col">Dias com registro</th><th scope="col">Tempo</th><th scope="col">TSS registrado</th></tr></thead><tbody>${weeks.map(week => `<tr><th scope="row">${dateLabel(week.start)}–${dateLabel(week.end)}${week.complete === false ? '<small>Período ainda não encerrado</small>' : ''}</th><td>${number(week.activityCount)}</td><td>${number(week.recordedDays)}</td><td>${number(week.durationMinutes)} min</td><td>${finite(week.tss) ? number(week.tss) : `indisponível${finite(week.knownTss) ? `<small>Parcial conhecido: ${number(week.knownTss)}</small>` : ''}`}${week.missingLoadCount > 0 ? `<small>${number(week.missingLoadCount)} sem carga calculada</small>` : ''}${week.duplicateReviewCount > 0 ? `<small>${number(week.duplicateReviewCount)} em revisão por possível duplicidade</small>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<p>Não há semanas suficientes com registros para caracterizar o histórico.</p>'}<div class="week-proposal-metrics"><div><span>Últimos 7 dias registrados</span><strong>${number(load.recent7Minutes)} min</strong><small>${number(load.recent7Tss)} TSS</small></div><div><span>Referência semanal observada</span><strong>${number(load.referenceWeeklyMinutes)} min</strong><small>${number(load.referenceWeeklyTss)} TSS</small></div><div><span>Modelo de carga</span><strong>ATL ${number(load.atl)} · CTL ${number(load.ctl)}</strong><small>TSB ${number(load.tsb)}</small></div><div><span>Total sugerido para revisão</span><strong>${number(load.proposedMinutes)} min</strong><small>${number(load.proposedTss)} TSS estimado</small></div></div>${load.modelNotice ? `<p class="week-proposal-note">${esc(load.modelNotice)}</p>` : '<p class="week-proposal-note">Indicadores de carga descrevem um modelo; não determinam prontidão, diagnóstico ou risco individual de lesão.</p>'}</section>`;
}

export function renderWeekSports(analysis = {}) {
  const rows = Array.isArray(analysis.sports) ? analysis.sports : [];
  if (!rows.length) return '';
  return `<section><h3>Distribuição por modalidade</h3><div class="week-proposal-sports">${rows.map(row => {
    const source = Object.hasOwn(REFERENCE_SOURCES, row.referenceSource) ? REFERENCE_SOURCES[row.referenceSource] : '';
    const priorWeeks = Array.isArray(row.referenceWeeks) ? row.referenceWeeks.filter(week => Number.isInteger(week) && week >= 1 && week <= 52) : [];
    const sourceText = source ? `<p class="subtle">${esc(source)}${row.referenceSource === 'planned' && priorWeeks.length ? ` · semana${priorWeeks.length === 1 ? '' : 's'} ${priorWeeks.join(', ')}` : ''}</p>` : '';
    const availability = `<div><dt>Disponibilidade informada</dt><dd>${esc(daysLabel(row.availableDays))}</dd></div>`;
    const reason = row.reason ? `<p class="subtle">${esc(row.reason)}</p>` : '';
    const heading = `<h4>${esc(sport(row.sport))}</h4>${sourceText}`;
    if (row.referenceSource === 'allocation') return `<article>${heading}<p>${number(row.proposedSessions)} ${row.proposedSessions === 1 ? 'dia reservado' : 'dias reservados'}.</p><dl>${availability}</dl>${reason}</article>`;
    const habitualDays = Array.isArray(row.habitualDays) && row.habitualDays.length ? row.habitualDays.map(item => `${esc(DAYS[item.day - 1] || 'Dia')} (${number(item.count)})`).join(', ') : 'sem frequência suficiente';
    const habitLabel = row.referenceSource === 'planned' ? 'Dias usados nas semanas planejadas' : 'Dias observados no histórico';
    const minutes = finite(row.referenceMinutes) ? `${number(row.referenceMinutes)} → ${number(row.proposedMinutes)} min` : `${number(row.proposedMinutes)} min propostos`;
    const sourceSessions = finite(row.referenceSessions) ? `${number(row.referenceSessions)} sessões de referência → ` : '';
    return `<article>${heading}<p><strong>${minutes}</strong>${finite(row.adjustmentPercent) ? ` · ${delta(row.adjustmentPercent)}` : ''}</p><p>${sourceSessions}${number(row.proposedSessions)} sessões propostas.<br>TSS proposto: ${number(row.estimatedTss)}.${finite(row.targetTss) ? `<br>Limite usado nesta proposta: ${number(row.targetTss)} TSS.` : ''}</p>${finite(row.unscheduledMinutes) && row.unscheduledMinutes > 0 ? `<p class="week-proposal-note">${number(row.unscheduledMinutes)} min da duração inicialmente considerada não foram distribuídos. A proposta foi limitada pela disponibilidade, pelos compromissos ou pelo limite de carga. Confira a justificativa antes de aplicar.</p>` : ''}<dl>${availability}${row.referenceSource === 'starter' ? '' : `<div><dt>${habitLabel}</dt><dd>${habitualDays}</dd></div>`}</dl>${reason}</article>`;
  }).join('')}</div></section>`;
}

export function renderWeekSessions(proposal = {}) {
  const sessions = Array.isArray(proposal.sessions) ? proposal.sessions : [], details = Array.isArray(proposal.sessionDetails) ? proposal.sessionDetails : [];
  if (!sessions.length) return '<section><h3>Proposta de sessões</h3><p>Nenhuma sessão foi proposta. Consulte os motivos e revise os dados do atleta.</p></section>';
  return `<section><h3>Proposta de sessões</h3><p class="subtle">Após aplicar, ajuste dias, blocos e intensidades no calendário. A publicação continuará dependendo da sua revisão.</p><div class="week-proposal-days">${Array.from({ length: 7 }, (_, index) => {
    const day = index + 1, daySessions = sessions.filter(session => session.day === day);
    if (!daySessions.length) return '';
    const date = /^\d{4}-\d{2}-\d{2}$/.test(proposal.start || '') ? addDays(proposal.start, index) : '';
    return `<section class="week-proposal-day"><h4>${esc(dayLabel(date))}</h4>${daySessions.map(session => {
      const item = details.find(value => value.sessionId === session.id) || {}, custom = session.custom || {};
      const reason = item.reason ? `<p class="week-proposal-session-reason">${esc(item.reason)}</p>` : '';
      if (item.allocationOnly || custom.allocationOnly) return `<article><strong>${esc(custom.name || session.name || 'Musculação · dia reservado')}</strong><p>Dia reservado para a musculação. Defina a sessão no calendário.</p>${reason}</article>`;
      const totals = sessionTotals(custom);
      return `<article><div class="week-proposal-session-title"><strong>${esc(custom.name || session.name || 'Sessão sugerida')}</strong><span>${esc(sport(session.sport))} · ${esc(session.classification || 'E')}</span></div><p>${number(finite(item.durationMinutes) ? item.durationMinutes : totals.durationMin)} min · ${finite(item.estimatedTss) ? `${number(item.estimatedTss)} TSS estimado` : 'TSS indisponível'}${item.loadMethod ? `<small>Método: ${esc(item.loadMethod)}</small>` : ''}</p>${reason}<details><summary>Conferir blocos e orientações</summary>${Array.isArray(custom.blocks) ? `<ol>${custom.blocks.map(block => `<li>${esc(blockLabel(block))}</li>`).join('')}</ol>` : '<p>Revise os blocos no calendário.</p>'}${custom.notes ? `<p>${esc(custom.notes)}</p>` : ''}</details></article>`;
    }).join('')}</section>`;
  }).join('')}</div></section>`;
}

/** What the confirmed runner category changed in this proposal. */
export function renderWeekRunnerProfile(analysis = {}) {
  const profile = analysis.runnerProfile;
  if (profile?.status !== 'confirmed') return '';
  const values = profile.heuristics || {}, swaps = Array.isArray(profile.substitutions) ? profile.substitutions : [];
  const shown = ['volumePercent', 'growthPercent', 'qualitySessions', 'maxRunSessions', 'minFreeDays', 'recoveryEveryWeeks'];
  const items = shown.filter(key => Object.hasOwn(values, key)).map(key => `<div><dt>${esc(HEURISTICS[key].label)}</dt><dd>${esc(describeHeuristic(key, values[key]))}</dd></div>`).join('');
  const swapText = swaps.length ? `<p>${swaps.map(item => `${esc(DAYS[item.day - 1] || 'Dia')}: ${item.mode ? `corrida trocada por ${esc((CROSS_TRAINING_MODES[item.mode]?.label || item.mode).toLowerCase())}` : 'corrida retirada'}`).join('; ')}.</p>` : '';
  return `<section class="week-proposal-runner"><h3>Perfil do corredor</h3><p><strong>${esc(profile.label)}</strong>${profile.recoveryWeek ? ' · semana de recuperação' : ''}${values.avoidHeartRate ? ' · intensidade sem FC' : ''}</p><dl class="week-proposal-runner-values">${items}</dl>${swapText}<p class="subtle">Valores da categoria confirmada e da sua calibração no perfil do atleta.</p></section>`;
}

export function renderWeekProposal(proposal = {}) {
  const existing = Array.isArray(proposal.existingSessions) ? proposal.existingSessions : [];
  return `<div class="week-proposal-overview"><span class="week-proposal-badge">Proposta · revisão do treinador</span><h3>Semana ${number(proposal.week ?? proposal.targetWeek)} · ${dateLabel(proposal.start || proposal.target?.start)} a ${dateLabel(proposal.end || proposal.target?.end)}</h3><p>Fase da proposta: <strong>${esc(phase(proposal.phase))}</strong>${proposal.currentPhase ? ` · fase atual: ${esc(phase(proposal.currentPhase))}` : ''}.</p><p>Confira a fase, a disponibilidade e a referência usada para cada modalidade antes de aplicar.</p></div>${proposal.analysis?.reservedTestDates?.length ? `<p class="week-proposal-note"><strong>Testes já agendados:</strong> ${proposal.analysis.reservedTestDates.map(dateLabel).join(', ')}. Esses compromissos continuam no calendário e foram considerados na distribuição.</p>` : ''}${Number.isInteger(proposal.analysis?.freeDay) && proposal.analysis.freeDay >= 1 && proposal.analysis.freeDay <= 7 && /^\d{4}-\d{2}-\d{2}$/.test(proposal.start || '') ? `<p class="subtle">Dia preservado sem sessão sugerida: ${dateLabel(addDays(proposal.start, proposal.analysis.freeDay - 1))}.</p>` : ''}${proposal.privacyNotice ? `<p class="week-proposal-note">${esc(proposal.privacyNotice)}</p>` : ''}${proposal.blockedReasons?.length ? `<section class="week-proposal-blocked" role="status"><h3>Revise estes pontos antes de gerar a semana</h3>${list(proposal.blockedReasons)}</section>` : ''}${proposal.warnings?.length ? `<section class="week-proposal-warnings"><h3>Pontos de atenção</h3>${list(proposal.warnings)}</section>` : ''}${proposal.reasons?.length ? `<section><h3>Por que esta proposta?</h3>${list(proposal.reasons)}</section>` : ''}${renderWeekHistory(proposal.analysis)}${renderWeekRunnerProfile(proposal.analysis)}${renderWeekSports(proposal.analysis)}${renderWeekSessions(proposal)}${existing.length ? `<section class="week-proposal-existing"><h3>A semana já tem ${existing.length} sessão(ões) no rascunho</h3><p>Aplicar esta proposta substituirá somente as sessões desta semana no rascunho. As demais semanas e a publicação existente permanecem como estão.</p><ul>${existing.map(item => `<li>${esc(item.name || 'Sessão')} · ${esc(sport(item.sport))} · dia ${number(item.day)}</li>`).join('')}</ul></section>` : ''}${proposal.canApply === true ? `<form id="week-proposal-apply"><label class="check-label"><input type="checkbox" name="confirmReviewed" required><span>Revisei o histórico, a disponibilidade, os parâmetros de aptidão e os pontos de atenção. Quero aplicar esta proposta ao rascunho para conferi-la no calendário antes de publicar.</span></label>${existing.length ? '<label class="check-label"><input type="checkbox" name="replaceExisting" required><span>Confirmo a substituição das sessões já existentes nesta semana do rascunho.</span></label>' : ''}<button type="submit" class="btn primary">Aplicar ao rascunho</button></form>` : '<p class="week-proposal-note">A proposta não pode ser aplicada enquanto os pontos indicados não forem resolvidos. Você pode planejar manualmente.</p>'}`;
}

export function createWeekPlannerUI({ api, openDialog, closeDialog, toast, onApplied = async () => {}, getDialog = () => document.querySelector('#dialog'), today = todayBR }) {
  if (typeof api !== 'function' || typeof openDialog !== 'function') throw new TypeError('O gerador exige api e openDialog.');
  let context = null, proposal = null, generation = 0, pending = false, stale = false;
  const live = ticket => generation === ticket && getDialog()?.open !== false && !!getDialog()?.querySelector('[data-week-planner]');
  function showError(error) {
    const node = getDialog()?.querySelector('#week-planner-error');
    if (node) { node.textContent = error?.message || 'Não foi possível concluir a operação.'; node.scrollIntoView?.({ block: 'nearest' }); }
    else toast?.(error?.message || 'Não foi possível concluir a operação.');
  }
  function render({ loading = false, error = '' } = {}) {
    generation++;
    const { plan, draft, week } = context;
    const document = draft || plan.document;
    const options = eligibleProposalWeeks(document, { today: today(), draft: Boolean(draft) });
    const optionMarkup = options.map(item => {
      const status = draft ? (draft.schedule?.[item.week]?.length ? ' · com sessões' : ' · sem sessões') : '';
      return `<option value="${item.week}" ${item.week === week ? 'selected' : ''}>Semana ${item.week} · ${dateLabel(item.start)}–${dateLabel(item.end)}${status}</option>`;
    }).join('');
    const controls = options.length
      ? `<div class="week-proposal-controls"><label class="field"><span>Semana a preparar</span><select id="week-proposal-week">${optionMarkup}</select></label><button type="button" class="btn" data-week-regenerate>Atualizar análise</button></div>${draft ? '' : '<p class="subtle">A proposta usa uma semana do planejamento iniciada nos próximos 14 dias. A data inicial do plano define os períodos de sete dias.</p>'}`
      : `<p class="week-proposal-note">${draft ? 'Não há semana com início hoje ou mais adiante neste planejamento. Ajuste as datas do plano ou acrescente uma semana.' : 'Não há semana futura nos próximos 14 dias dentro deste planejamento. Ajuste o período do plano antes de solicitar uma proposta.'}</p>`;
    const html = `<header class="dialog-head"><div><h2 id="dialog-title">Gerar semana assistida</h2><p class="subtle">${esc(plan.athleteName || document?.athlete || 'Atleta')} · ${esc(document?.name || plan.name || 'Planejamento')}</p></div><button type="button" class="icon-btn" data-action="close" aria-label="Fechar proposta">×</button></header>
      <div class="dialog-body week-planner" data-week-planner><p class="week-planner-intro">${draft ? 'Prepare uma semana por vez no rascunho aberto. Revise a proposta antes de aplicar.' : 'Analise a proposta, aplique ao rascunho e revise o calendário. Esta ferramenta não publica treinos.'}</p><div id="week-planner-error" class="error-summary" role="alert">${esc(error)}</div>${controls}${loading ? '<p role="status">Analisando registros, carga e disponibilidade…</p>' : proposal ? renderWeekProposal(proposal) : ''}</div>
      <footer class="dialog-foot"><p class="subtle">${draft ? 'Use Salvar rascunho no calendário quando quiser gravar as alterações.' : 'A publicação continua sendo uma ação separada do treinador.'}</p><button type="button" class="btn" data-action="close">Fechar</button></footer>`;
    openDialog(html);
    const node = getDialog();
    node?.querySelector('#week-proposal-week')?.addEventListener('change', event => { if (!pending) { context.week = Number(event.target.value); void generate(false); } });
    node?.querySelector('[data-week-regenerate]')?.addEventListener('click', () => { if (!pending) void generate(true); });
    node?.querySelector('#week-proposal-apply')?.addEventListener('submit', event => { event.preventDefault(); void apply(event.currentTarget); });
  }
  async function run(work, success) {
    if (pending) return;
    pending = true;
    const ticket = generation, node = getDialog(), controls = [...(node?.querySelectorAll('button,input,select,textarea') || [])].map(control => [control, control.disabled]);
    controls.forEach(([control]) => { control.disabled = true; });
    node?.setAttribute?.('aria-busy', 'true');
    try { const result = await work(); if (live(ticket)) await success(result); }
    catch (error) {
      if (live(ticket)) {
        if (error?.status === 409) { stale = true; const submit = node?.querySelector('#week-proposal-apply button[type="submit"]'); if (submit) submit.disabled = true; }
        const message = error?.message || 'Não foi possível gerar a proposta. Atualize a análise.';
        const feedback = error?.status === 409 && context.draft ? `${message} As alterações continuam no rascunho aberto.` : message;
        if (proposal) showError(new Error(feedback));
        else render({ error: feedback });
      }
    } finally {
      pending = false; node?.removeAttribute?.('aria-busy');
      controls.forEach(([control, disabled]) => { if (control.isConnected) control.disabled = stale && control.matches?.('#week-proposal-apply button[type="submit"]') ? true : disabled; });
    }
  }
  async function generate(refreshPlan) {
    proposal = null; stale = false; render({ loading: true });
    await run(async () => {
      const request = context;
      const path = `/api/plans/${encodeURIComponent(request.plan.id)}`;
      if (refreshPlan && !request.draft) {
        const response = await api(path);
        if (context !== request) return { noWeek: true };
        request.plan = response.plan;
        const options = eligibleProposalWeeks(request.plan.document, { today: today() });
        if (!options.some(item => item.week === request.week)) request.week = options[0]?.week;
        if (!request.week) return { noWeek: true };
      }
      const body = { version: request.plan.version, week: request.week };
      if (request.draft) body.draft = request.draft;
      return api(`${path}/week-proposal`, { method: 'POST', body });
    }, response => {
      if (response.noWeek) { render(); return; }
      proposal = response.proposal;
      if (!proposal || typeof proposal.proposalId !== 'string') throw new Error('O servidor não retornou uma proposta válida. Atualize a análise.');
      context.week = proposal.week ?? proposal.targetWeek ?? context.week;
      render();
    });
  }
  async function apply(form) {
    if (pending || !proposal || proposal.canApply !== true || stale) return;
    const reviewed = form.elements.namedItem('confirmReviewed')?.checked === true;
    const replacement = Array.isArray(proposal.existingSessions) && proposal.existingSessions.length > 0;
    const replaceExisting = form.elements.namedItem('replaceExisting')?.checked === true;
    if (!reviewed || (replacement && !replaceExisting)) { showError(new Error(replacement && !replaceExisting ? 'Confirme a substituição das sessões existentes antes de aplicar.' : 'Confirme a revisão da proposta antes de aplicar ao rascunho.')); return; }
    const { plan, draft, week } = context;
    const version = draft ? plan.version : proposal.planVersion ?? plan.version;
    const body = { version, week: proposal.week ?? proposal.targetWeek ?? week, proposalId: proposal.proposalId, confirmReviewed: true, replaceExisting };
    if (draft) body.draft = draft;
    await run(() => api(`/api/plans/${encodeURIComponent(plan.id)}/week-proposal/apply`, { method: 'POST', body }), async response => {
      const updated = draft ? response?.document : response?.plan;
      if (draft && !updated?.schedule) throw new Error('Não foi possível receber a semana para o rascunho. Gere uma nova proposta.');
      closeDialog?.();
      try { await onApplied(updated, response.appliedWeek ?? week); }
      catch { toast?.(draft ? 'Confira o rascunho no calendário antes de continuar.' : 'Proposta salva no rascunho. Reabra o planejamento para consultar a semana atualizada.'); return; }
      if (!draft) toast?.('Semana aplicada ao rascunho. Confira o calendário antes de publicar.');
    });
  }
  async function open({ plan, draft, week } = {}) {
    if (pending) return;
    if (!plan?.id || !Number.isInteger(plan.version) || plan.canEdit === false) throw new Error('Abra um planejamento que você possa editar.');
    const snapshot = draft ? structuredClone(draft) : null;
    const options = eligibleProposalWeeks(snapshot || plan.document, { today: today(), draft: Boolean(snapshot) });
    const requested = options.find(item => item.week === week);
    const empty = snapshot && options.find(item => !snapshot.schedule?.[item.week]?.length);
    const preferred = snapshot && requested && !snapshot.schedule?.[requested.week]?.length ? requested : empty || requested || options[0];
    context = { plan: { ...plan }, draft: snapshot, week: preferred?.week };
    proposal = null; stale = false;
    if (!context.week) { render(); return; }
    await generate(false);
  }
  return { open, reset() { generation++; context = null; proposal = null; stale = false; } };
}
