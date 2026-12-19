import { loadMethodLabel } from './load-ui.mjs';
import { renderSessionAnalysis } from './adherence-ui.mjs';

const SPORTS = { run: 'Corrida', bike: 'Bicicleta', swim: 'Natação', strength: 'Musculação', other: 'Outra atividade' };
const STATUSES = { unreported: 'Ainda não informado', completed: 'Concluído', partial: 'Parcialmente realizado', substituted: 'Substituído', not_done: 'Não realizado' };
const DIFFICULTIES = { easier: 'Mais fácil que o esperado', as_expected: 'Como esperado', harder: 'Mais difícil que o esperado' };
const OBJECTIVES = { yes: 'Sim', partly: 'Parcialmente', no: 'Não' };
const finite = value => typeof value === 'number' && Number.isFinite(value);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const copy = value => JSON.parse(JSON.stringify(value));
const number = value => finite(value) ? value.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : 'Indisponível';
const todayBr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dateLabel = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? new Date(`${value}T12:00:00Z`).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : 'Data não informada';
const timestamp = value => value && Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : 'Data não informada';
const duration = value => finite(value) ? `${number(value / 60)} min` : 'Indisponível';
const distance = value => finite(value) ? `${number(value / 1000)} km` : 'Indisponível';
const signed = (value, formatter) => finite(value) ? `${value > 0 ? '+' : ''}${formatter(value)}` : '—';
const field = (label, name, value, attrs = '', hint = '') => `<label class="field"><span>${esc(label)}</span><input name="${esc(name)}" value="${esc(value)}" ${attrs}>${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
const select = (label, name, value, entries, attrs = '') => `<label class="field"><span>${esc(label)}</span><select name="${esc(name)}" ${attrs}>${entries.map(([id, title]) => `<option value="${esc(id)}" ${String(id) === String(value ?? '') ? 'selected' : ''}>${esc(title)}</option>`).join('')}</select></label>`;
const textarea = (label, name, value, hint = '') => `<label class="field execution-wide"><span>${esc(label)}</span><textarea name="${esc(name)}" maxlength="2000" rows="3">${esc(value)}</textarea>${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
const blankFeedback = () => ({ rpe: null, discomfort: null, difficulty: null, objectiveMet: null, note: '' });
const sessionName = item => item?.prescription?.name || item?.session?.custom?.name || item?.name || 'Treino prescrito';
const activityIdList = execution => execution?.activityIds || execution?.activities?.map(a => a.id) || [];

/** Render only known fields. No HTML supplied by a user or API is trusted. */
export function renderExecutionComparison(comparison = {}) {
  const planned = comparison.planned || {}, actual = comparison.actual || {}, delta = comparison.delta || {};
  const intensity = values => Array.isArray(values) && values.length ? `<ul class="execution-intensity">${values.map(value => `<li>${esc(value)}</li>`).join('')}</ul>` : '<span class="subtle">Indisponível</span>';
  const methods = Array.isArray(actual.methods) ? [...new Set(actual.methods)] : [];
  const load = value => finite(value) ? `${number(value)} TSS` : 'Indisponível';
  return `<div class="execution-table-scroll"><table class="execution-comparison"><caption>Comparação com a prescrição publicada</caption><thead><tr><th scope="col">Medida</th><th scope="col">Prescrito</th><th scope="col">Realizado</th><th scope="col">Diferença</th></tr></thead><tbody>
    <tr><th scope="row">Duração</th><td>${duration(planned.durationSeconds)}${planned.durationEstimated ? '<small>Estimativa</small>' : ''}</td><td>${duration(actual.durationSeconds)}${actual.durationEstimated ? '<small>Estimativa</small>' : ''}</td><td>${signed(delta.durationSeconds, duration)}</td></tr>
    <tr><th scope="row">Distância</th><td>${distance(planned.distanceMeters)}${planned.distanceEstimated ? '<small>Estimativa</small>' : ''}</td><td>${distance(actual.distanceMeters)}${actual.distanceEstimated ? '<small>Estimativa</small>' : ''}</td><td>${signed(delta.distanceMeters, distance)}</td></tr>
    <tr><th scope="row">Carga</th><td>${load(planned.loadPoints)}${planned.method ? `<small>${esc(loadMethodLabel(planned.method))}</small>` : ''}</td><td>${load(actual.loadPoints)}${methods.map(method => `<small>${esc(loadMethodLabel(method))}</small>`).join('')}</td><td>${signed(delta.loadPoints, load)}</td></tr>
    <tr><th scope="row">Intensidade</th><td>${intensity(planned.intensity)}</td><td>${intensity(actual.intensity)}</td><td>Por modalidade</td></tr>
  </tbody></table></div><p class="footer-minor">${finite(actual.activityCount) ? `${number(actual.activityCount)} atividade(s) disponível(is) associada(s). ` : ''}Diferença = realizado − prescrito. Dados ausentes não são tratados como zero. Os métodos e as estimativas devem ser considerados na interpretação.</p>
  ${(comparison.warnings || []).length ? `<ul class="execution-warnings">${comparison.warnings.map(warning => `<li>${esc(warning)}</li>`).join('')}</ul>` : ''}`;
}

export function renderExecutionComments(comments = []) {
  return comments.length ? `<ol class="execution-comments">${comments.map(comment => `<li><div class="execution-comment-meta"><strong>${esc(comment.authorName || 'Usuário')}</strong><span>${comment.authorRole === 'coach' ? 'Treinador' : 'Atleta'}</span><time>${esc(timestamp(comment.createdAt))}</time></div><p>${esc(comment.body)}</p></li>`).join('')}</ol>` : '<p class="execution-empty">Nenhum comentário nesta sessão e publicação. Use este espaço para esclarecer o treino ou conversar sobre sua execução.</p>';
}

export function renderExecutionAdherence(adherence = {}) {
  const cards = [
    ['Sessões até hoje', adherence.due], ['Execuções informadas', adherence.reported],
    ['Concluídas', adherence.completed], ['Ainda não informadas', adherence.unreported],
  ];
  return `<section class="execution-adherence" aria-label="Aderência da publicação"><div class="execution-metrics">${cards.map(([label, value]) => `<div><span>${esc(label)}</span><strong>${number(value)}</strong></div>`).join('')}</div><p class="footer-minor">${number(adherence.partial)} parcialmente realizadas · ${number(adherence.substituted)} substituídas · ${number(adherence.notDone)} não realizadas. ${finite(adherence.completionPercent) ? `Conclusão integral: ${number(adherence.completionPercent)}%. ` : ''}Sessões futuras não entram na aderência. Ausência de registro não significa treino não realizado.</p></section>`;
}

/** Registration, comparison and a conversation belong to one immutable publication. */
export function createExecutionUI({ api, openDialog, closeDialog, toast, onDirtyChange = () => {}, onChanged = async () => {} }) {
  let planId = null, data = null, selectedId = null, requestedVersion = null, generation = 0;
  let busy = false, recordDirty = false, commentDirty = false, quickDirty = false;
  let recordDraft = null, commentDraft = '', quickDraft = null, quickOpen = false;
  let preview = null, previewKey = '', createdActivity = null, conflict = false, errorText = '';
  const modal = () => document.querySelector('#dialog');
  const current = () => data?.sessions?.find(item => item.id === selectedId) || null;
  const endpoint = (suffix = '') => `/api/plans/${encodeURIComponent(planId)}/executions/${encodeURIComponent(selectedId)}${suffix}`;
  const canRecord = () => !!data?.permissions?.canRecord && !!current() && current().date <= (data.today || todayBr());
  const canFeedback = () => canRecord() && !!data?.permissions?.canFeedback;
  const anyDirty = () => recordDirty || commentDirty || quickDirty;
  const signalDirty = () => onDirtyChange(anyDirty());
  function setBusy(value) {
    busy = value;
    const dialog = modal();
    if (dialog) { dialog.setAttribute('aria-busy', String(value)); dialog.inert = value; }
  }
  function reset() {
    generation++;
    planId = data = selectedId = requestedVersion = recordDraft = quickDraft = preview = createdActivity = null;
    previewKey = commentDraft = errorText = '';
    busy = recordDirty = commentDirty = quickDirty = quickOpen = conflict = false;
    const dialog = modal();
    if (dialog?.querySelector('#execution-panel')) { dialog.inert = false; dialog.removeAttribute('aria-busy'); }
    onDirtyChange(false);
  }
  function initializeDraft() {
    const item = current(), record = item?.execution;
    recordDraft = { status: record?.status || 'unreported', reason: record?.reason || '', activityIds: record ? [...activityIdList(record)] : [...(item?.automaticActivityIds || [])], feedback: { ...blankFeedback(), ...(record?.feedback || {}) } };
    commentDraft = '';
    quickDraft = { name: sessionName(item), performedOn: item?.date || todayBr(), sport: item?.session?.sport || item?.prescription?.sport || 'run', durationMinutes: '', distanceKm: '', pace: '', normalizedPowerWatts: '', averagePowerWatts: '', averageHeartRate: '', paceUnreliable: false };
    recordDirty = commentDirty = quickDirty = quickOpen = conflict = false;
    preview = createdActivity = null; previewKey = errorText = '';
    signalDirty();
  }
  function heading(subtitle = 'Compare a versão publicada, registre a execução e converse sobre a sessão.') {
    return `<header class="dialog-head"><div><h2 id="dialog-title">Execução e comentários</h2><p class="subtle">${esc(subtitle)}</p></div><button type="button" class="icon-btn" data-action="close" aria-label="Fechar janela">✕</button></header>`;
  }
  async function fetchData({ preserve = false } = {}) {
    const ticket = generation, id = planId;
    const query = requestedVersion ? `?publicationVersion=${encodeURIComponent(requestedVersion)}` : '';
    const result = await api(`/api/plans/${encodeURIComponent(id)}/execution${query}`);
    if (ticket !== generation || id !== planId) return false;
    data = result;
    requestedVersion = result.publicationVersion;
    if (!result.sessions?.some(item => item.id === selectedId)) selectedId = result.sessions?.[0]?.id || null;
    if (!preserve || !recordDraft) initializeDraft();
    return true;
  }
  async function open(id, options = {}) {
    reset(); planId = id; selectedId = options.sessionId || null; requestedVersion = options.publicationVersion || null;
    const ticket = generation;
    openDialog(`${heading()}<div class="dialog-body" id="execution-panel"><p role="status">Carregando a publicação e seus registros…</p></div>`);
    setBusy(true);
    try { if (await fetchData()) render(); }
    catch (error) {
      if (ticket !== generation) return;
      errorText = error.message || 'Não foi possível carregar o acompanhamento.';
      openDialog(`${heading()}<div class="dialog-body" id="execution-panel"><p class="execution-error" role="alert">${esc(errorText)}</p><p>O acompanhamento precisa de uma versão publicada. Se o plano ainda for rascunho, revise-o e publique antes de registrar a execução.</p><button class="btn" type="button" id="execution-retry-open">Tentar novamente</button></div><footer class="dialog-foot"><button class="btn" data-action="close">Fechar</button></footer>`);
      modal()?.querySelector('#execution-retry-open')?.addEventListener('click', () => open(id, options));
    } finally { if (ticket === generation) setBusy(false); }
  }
  function showError(error) {
    errorText = error.message || String(error);
    if (error.status === 409) { conflict = true; errorText += ' Seus campos foram preservados. Recarregue o registro atual antes de tentar novamente.'; }
    const box = modal()?.querySelector('#execution-error');
    if (box) { box.textContent = errorText; box.hidden = false; box.focus(); }
    const reload = modal()?.querySelector('[data-execution-action="reload"]');
    if (reload) reload.hidden = !conflict;
  }
  function readRecord() {
    const form = modal()?.querySelector('#execution-record-form');
    if (!form) return recordDraft;
    const value = name => form.elements.namedItem(name)?.value ?? '';
    const feedback = canFeedback() ? {
      rpe: value('feedback.rpe') === '' ? null : Number(value('feedback.rpe')),
      discomfort: value('feedback.discomfort') === '' ? null : Number(value('feedback.discomfort')),
      difficulty: value('feedback.difficulty') || null,
      objectiveMet: value('feedback.objectiveMet') || null,
      note: value('feedback.note'),
    } : recordDraft.feedback;
    recordDraft = { status: value('execution.status') || 'unreported', reason: value('execution.reason'), activityIds: [...form.querySelectorAll('[name="execution.activityIds"]:checked')].map(input => input.value), feedback };
    return recordDraft;
  }
  function readQuick() {
    const form = modal()?.querySelector('#execution-quick-form');
    if (!form) return quickDraft;
    for (const key of Object.keys(quickDraft)) {
      const control = form.elements.namedItem(`quick.${key}`);
      if (control) quickDraft[key] = control.type === 'checkbox' ? control.checked : control.value;
    }
    return quickDraft;
  }
  function readComment() {
    const input = modal()?.querySelector('[name="comment.body"]');
    if (input) commentDraft = input.value;
  }
  function stash() { readRecord(); readQuick(); readComment(); }
  function activityOptions() {
    const ids = new Set(recordDraft.activityIds), choices = [...(data.activities || [])];
    choices.sort((a, b) => Number(ids.has(b.id)) - Number(ids.has(a.id)) || Number(b.performedOn === current().date) - Number(a.performedOn === current().date) || b.performedOn.localeCompare(a.performedOn));
    const known = new Set(choices.map(item => item.id));
    const missing = [...ids].filter(id => !known.has(id));
    return `${choices.length ? `<div class="execution-activity-options">${choices.map(activity => {
      const linkedElsewhere = activity.linkedElsewhere || (activity.linkedSessionId && activity.linkedSessionId !== selectedId) || (activity.linkedPlanId && activity.linkedPlanId !== planId);
      return `<label class="execution-activity-option"><input type="checkbox" name="execution.activityIds" value="${esc(activity.id)}" ${ids.has(activity.id) ? 'checked' : ''} ${linkedElsewhere && !ids.has(activity.id) ? 'disabled' : ''}><span><strong>${esc(activity.name || SPORTS[activity.sport])}</strong><small>${dateLabel(activity.performedOn)} · ${esc(SPORTS[activity.sport] || activity.sport)} · ${duration(activity.input?.durationSeconds)}${activity.load?.available && finite(activity.load.points) ? ` · ${number(activity.load.points)} ${String(activity.load.method).startsWith('tss-') ? 'TSS' : 'pontos'}` : ' · carga indisponível'}${linkedElsewhere ? ' · associada a outro treino' : ''}</small></span></label>`;
    }).join('')}</div>` : '<p class="execution-empty">Ainda não há atividades disponíveis. Registre uma atividade abaixo ou em Carga e evolução.</p>'}
      ${missing.map(id => `<label class="execution-activity-option execution-missing"><input type="checkbox" name="execution.activityIds" value="${esc(id)}" checked><span><strong>Atividade associada indisponível</strong><small>Ela pode ter sido excluída. Desmarque para remover este vínculo; a ausência não equivale a carga zero.</small></span></label>`).join('')}`;
  }
  function feedbackMarkup() {
    const feedback = recordDraft.feedback || blankFeedback();
    if (canFeedback()) return `<section class="execution-section"><h3>Seu retorno sobre o treino</h3><p class="subtle">Campos opcionais. Deixe em branco o que não deseja informar; zero é uma resposta válida.</p><div class="form-grid">
      ${field('Percepção de esforço · 0 a 10', 'feedback.rpe', feedback.rpe ?? '', 'type="number" min="0" max="10" step="0.5"', '0: nenhum esforço · 10: esforço máximo percebido.')}
      ${field('Desconforto · 0 a 10', 'feedback.discomfort', feedback.discomfort ?? '', 'type="number" min="0" max="10" step="0.5"', '0: nenhum desconforto · 10: máximo percebido.')}
      ${select('Dificuldade da sessão', 'feedback.difficulty', feedback.difficulty, [['', 'Não informado'], ...Object.entries(DIFFICULTIES)])}
      ${select('Conseguiu cumprir o objetivo?', 'feedback.objectiveMet', feedback.objectiveMet, [['', 'Não informado'], ...Object.entries(OBJECTIVES)])}
      ${textarea('Observações do atleta', 'feedback.note', feedback.note, 'Conte o que dificultou ou facilitou o treino. Até 2.000 caracteres.')}
      </div><p class="footer-minor">O retorno é um relato do atleta para acompanhamento; não produz diagnóstico automático.</p></section>`;
    return `<section class="execution-section"><h3>Retorno do atleta</h3><dl class="execution-feedback-readonly"><div><dt>Percepção de esforço</dt><dd>${feedback.rpe === null || feedback.rpe === undefined ? 'Não informado' : number(feedback.rpe) + ' / 10'}</dd></div><div><dt>Desconforto</dt><dd>${feedback.discomfort === null || feedback.discomfort === undefined ? 'Não informado' : number(feedback.discomfort) + ' / 10'}</dd></div><div><dt>Dificuldade</dt><dd>${esc(DIFFICULTIES[feedback.difficulty] || 'Não informado')}</dd></div><div><dt>Objetivo cumprido</dt><dd>${esc(OBJECTIVES[feedback.objectiveMet] || 'Não informado')}</dd></div></dl>${feedback.note ? `<p class="execution-note">${esc(feedback.note)}</p>` : ''}<p class="footer-minor">Somente o atleta pode preencher ou alterar este retorno.</p></section>`;
  }
  function recordMarkup() {
    const item = current(), future = item.date > (data.today || todayBr()), editable = canRecord();
    return `<form id="execution-record-form"><fieldset class="execution-fieldset" ${editable ? '' : 'disabled'}><legend class="visually-hidden">Registro da execução</legend><section class="execution-section"><div class="section-top"><h3>Registrar execução</h3><span class="execution-status">${future && !item.execution ? 'Sessão futura' : esc(STATUSES[item.execution?.status || 'unreported'])}</span></div>
      ${future ? '<p class="execution-notice">A execução e o retorno estarão disponíveis na data do treino. Você já pode deixar comentários abaixo.</p>' : !editable ? '<p class="execution-notice">Este acompanhamento está disponível somente para consulta.</p>' : ''}
      <div class="form-grid">${select('Situação do treino', 'execution.status', recordDraft.status, Object.entries(STATUSES))}${textarea('Motivo ou observação sobre a execução', 'execution.reason', recordDraft.reason, 'Explique uma execução parcial, substituição ou ausência. Até 2.000 caracteres.')}</div>
      ${!item.execution && item.automaticActivityIds?.length ? '<p class="execution-notice">A atividade foi associada automaticamente para análise. A situação do treino ainda não foi informada: escolha uma situação antes de salvar a execução e o retorno.</p>' : ''}<h4>Atividades associadas</h4><p class="subtle">Selecione os registros que correspondem a esta sessão. Uma atividade não pode representar dois treinos diferentes. A associação será gravada ao salvar a execução.</p>
      <div id="execution-activities">${activityOptions()}</div><p class="footer-minor">“Não realizado” e “Ainda não informado” não aceitam atividades associadas. Concluir sem atividade é permitido, mas a comparação ficará indisponível.</p>
      ${item.execution?.updatedAt ? `<p class="footer-minor">Última atualização: ${esc(timestamp(item.execution.updatedAt))}${item.execution.updatedByName ? ` · ${esc(item.execution.updatedByName)}${item.execution.updatedByRole === 'coach' ? ' (treinador)' : item.execution.updatedByRole === 'athlete' ? ' (atleta)' : ''}` : ''}.</p>` : ''}
      </section>${feedbackMarkup()}
      ${editable ? '<div class="execution-save-row"><p class="footer-minor" id="execution-draft-status">' + (recordDirty ? 'Alterações ainda não salvas.' : 'Registro carregado do servidor.') + '</p><button class="btn primary" type="submit">' + (canFeedback() ? 'Salvar execução e retorno' : 'Salvar execução') + '</button></div>' : ''}
      </fieldset></form>`;
  }
  function quickMarkup() {
    if (!canRecord()) return '';
    const q = quickDraft;
    return `<section class="execution-section execution-quick"><div class="section-top"><div><h3>Precisa registrar uma atividade?</h3><p class="subtle">Crie o registro realizado. O sistema o analisa e associa automaticamente quando encontra uma única sessão compatível.</p></div><button class="btn small" type="button" data-execution-action="toggle-quick" aria-expanded="${quickOpen}">${quickOpen ? 'Ocultar formulário' : 'Nova atividade'}</button></div>
      ${createdActivity ? `<div class="execution-created" role="status"><p><strong>${esc(createdActivity.name)}</strong> foi salva no diário. ${recordDraft.activityIds.includes(createdActivity.id) ? 'Selecionada para associação; salve a execução para confirmar.' : 'Ela ainda precisa ser associada à sessão.'}</p><button class="btn small" type="button" data-execution-action="link-created" ${recordDraft.activityIds.includes(createdActivity.id) ? 'disabled' : ''}>Associar à sessão selecionada</button></div>` : ''}
      <form id="execution-quick-form" ${quickOpen ? '' : 'hidden'}><div class="form-grid">
      ${field('Nome da atividade', 'quick.name', q.name, 'type="text" maxlength="100" required')}${field('Data em que treinou', 'quick.performedOn', q.performedOn, `type="date" min="2000-01-01" max="${todayBr()}" required`)}
      ${select('Modalidade realizada', 'quick.sport', q.sport, Object.entries(SPORTS))}${field('Duração realizada · minutos', 'quick.durationMinutes', q.durationMinutes, 'type="number" min="0.016667" max="1440" step="any" required')}
      ${['run', 'bike', 'swim'].includes(q.sport) ? field(q.sport==='swim'?'Distância realizada · m':'Distância realizada · km', 'quick.distanceKm', q.distanceKm, q.sport==='swim'?'type="number" min="1" max="1000000" step="any"':'type="number" min="0.001" max="1000" step="any"', 'Opcional. Informe a medida da atividade, não a meta prescrita.') : ''}
      ${['run','swim'].includes(q.sport) ? field(q.sport==='swim'?'Ritmo médio · min:seg/100 m':'Ritmo médio · min:seg/km', 'quick.pace', q.pace, 'type="text" placeholder="05:30" pattern="[0-9]{1,2}:[0-5][0-9]"') : ''}
      ${q.sport === 'bike' ? field('Potência normalizada · W', 'quick.normalizedPowerWatts', q.normalizedPowerWatts, 'type="number" min="0" max="3000" step="any"') + field('Potência média · W', 'quick.averagePowerWatts', q.averagePowerWatts, 'type="number" min="0" max="3000" step="any"', 'Sem potência normalizada, permite uma estimativa.') : field('Frequência cardíaca média · bpm', 'quick.averageHeartRate', q.averageHeartRate, 'type="number" min="1" max="250" step="any"')}
      </div>${['run','swim'].includes(q.sport) ? `<label class="execution-checkbox"><input type="checkbox" name="quick.paceUnreliable" ${q.paceUnreliable ? 'checked' : ''}>Ritmo não confiável; avaliar carga pela frequência cardíaca</label>` : ''}
      <p class="footer-minor">Informe apenas os dados medidos disponíveis. Limiares da data são consultados pelo servidor. Para atividades detalhadas por blocos, use Carga e evolução.</p><div class="execution-preview" id="execution-quick-preview" aria-live="polite">${previewMarkup()}</div><div class="button-group"><button class="btn" type="button" data-execution-action="estimate">Calcular prévia</button><button class="btn primary" type="submit" ${preview ? '' : 'disabled'}>Salvar atividade no diário</button></div></form></section>`;
  }
  function previewMarkup() {
    if (!preview) return '<p>Calcule a prévia antes de salvar. Carga indisponível não impede o registro da atividade.</p>';
    return `<p><strong>${preview.available ? `${number(preview.points)} ${String(preview.method).startsWith('tss-') ? 'TSS' : 'pontos'}` : 'Carga indisponível'}</strong> · ${esc(loadMethodLabel(preview.method))}</p>${preview.reason ? `<p>${esc(preview.reason)}</p>` : ''}${preview.warnings?.length ? `<ul>${preview.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`;
  }
  function commentsMarkup() {
    return `<section class="execution-section execution-conversation" aria-labelledby="execution-comments-title"><h3 id="execution-comments-title">Comentários da sessão</h3><p class="subtle">Conversa associada à publicação ${esc(data.publicationVersion)}. Os comentários permanecem neste histórico.</p><div id="execution-thread">${renderExecutionComments(current().comments || [])}</div>
      ${data.permissions?.canComment ? `<form id="execution-comment-form">${textarea('Escrever comentário', 'comment.body', commentDraft, 'Até 2.000 caracteres. Seu nome e a data acompanham a mensagem.')}<button class="btn" type="submit">Enviar comentário</button></form>` : '<p class="footer-minor">Comentários disponíveis somente para consulta.</p>'}</section>`;
  }
  function render() {
    if (!data) return;
    const item = current(), publications = data.publications || [], last = Math.max(...publications.map(p => p.version));
    const pubOptions = publications.map(p => [p.version, `Versão ${p.version} · ${timestamp(p.publishedAt)}`]);
    const options = (data.sessions || []).map(s => [s.id, `${dateLabel(s.date)}${s.session?.time ? ' · ' + s.session.time : ''} · ${sessionName(s)} · ${STATUSES[s.execution?.status || 'unreported']}`]);
    openDialog(`${heading()}<div class="dialog-body execution-panel" id="execution-panel"><div class="execution-publication-note"><strong>Prescrição publicada · versão ${esc(data.publicationVersion)}</strong><p>${requestedVersion !== last ? 'Você está consultando uma publicação histórica. ' : ''}Rascunhos não alteram esta prescrição. O registro de execução e a conversa pertencem à versão selecionada.</p></div>
      <div class="execution-selectors">${select('Publicação', 'execution.publication', data.publicationVersion, pubOptions)}${select('Sessão', 'execution.session', selectedId, options)}</div>${renderExecutionAdherence(data.adherence)}
      <div id="execution-error" class="execution-error" role="alert" tabindex="-1" ${errorText ? '' : 'hidden'}>${esc(errorText)}</div><button class="btn small" type="button" data-execution-action="reload" ${conflict ? '' : 'hidden'}>Recarregar registro do servidor</button>
      ${item ? `<section class="execution-section"><div class="section-top"><div><h3>${esc(sessionName(item))}</h3><p class="subtle">${dateLabel(item.date)}${item.session?.time ? ' · ' + esc(item.session.time) : ''} · ${esc(SPORTS[item.session?.sport || item.prescription?.sport] || 'Atividade')}</p></div></div>${item.session?.combination ? `<p class="execution-combination">${esc(item.session.combination.name)} · etapa ${esc(item.session.combination.order)}${item.session.combination.transitionMinutes ? ` · ${number(item.session.combination.transitionMinutes)} min de transição antes desta etapa` : ''}</p>` : ''}
      ${renderSessionAnalysis(item.analysis)}${renderExecutionComparison(item.comparison)}<p class="footer-minor">A comparação acima usa os vínculos já salvos. Alterações no formulário só entram após salvar a execução.</p></section>${recordMarkup()}${quickMarkup()}${commentsMarkup()}` : '<p class="execution-empty">Esta publicação não possui sessões disponíveis.</p>'}
      </div><footer class="dialog-foot"><span class="footer-minor">Dados e comentários protegidos pelas permissões do vínculo.</span><button type="button" class="btn" data-action="close">Fechar</button></footer>`);
    bind(); signalDirty();
  }
  function bind() {
    const panel = modal()?.querySelector('#execution-panel');
    if (!panel) return;
    panel.querySelector('[name="execution.publication"]')?.addEventListener('change', e => changePublication(Number(e.target.value)));
    panel.querySelector('[name="execution.session"]')?.addEventListener('change', e => changeSession(e.target.value));
    const record = panel.querySelector('#execution-record-form');
    record?.addEventListener('input', () => { readRecord(); recordDirty = true; signalDirty(); const hint = panel.querySelector('#execution-draft-status'); if (hint) hint.textContent = 'Alterações ainda não salvas.'; });
    record?.addEventListener('change', () => { readRecord(); recordDirty = true; signalDirty(); });
    record?.addEventListener('submit', saveRecord);
    const quick = panel.querySelector('#execution-quick-form');
    quick?.addEventListener('input', () => { readQuick(); quickDirty = true; invalidatePreview(); signalDirty(); });
    quick?.addEventListener('change', e => {
      readQuick(); quickDirty = true; invalidatePreview(); signalDirty();
      if (e.target.name === 'quick.sport') { stash(); quickDraft.pace=''; quickDraft.distanceKm=''; render(); }
    });
    quick?.addEventListener('submit', saveQuickActivity);
    panel.querySelector('#execution-comment-form')?.addEventListener('input', () => { readComment(); commentDirty = commentDraft.length > 0; signalDirty(); });
    panel.querySelector('#execution-comment-form')?.addEventListener('submit', postComment);
    panel.addEventListener('click', async e => {
      const button = e.target.closest('[data-execution-action]');
      if (!button || button.disabled || busy) return;
      const action = button.dataset.executionAction;
      if (action === 'toggle-quick') { stash(); quickOpen = !quickOpen; render(); }
      else if (action === 'estimate') await estimateQuick();
      else if (action === 'reload') await reload();
      else if (action === 'link-created' && createdActivity) {
        stash();
        if (!recordDraft.activityIds.includes(createdActivity.id)) recordDraft.activityIds.push(createdActivity.id);
        if (['unreported', 'not_done'].includes(recordDraft.status)) recordDraft.status = 'partial';
        recordDirty = true; render();
        modal()?.querySelector('#execution-record-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  }
  function discardAllowed() { return !anyDirty() || globalThis.confirm('Há alterações não salvas nesta janela. Deseja descartá-las para continuar?'); }
  async function changePublication(version) {
    if (busy) return;
    stash();
    if (!discardAllowed()) { render(); return; }
    const previous = requestedVersion; requestedVersion = version; setBusy(true); errorText = '';
    try { if (await fetchData()) render(); }
    catch (error) { requestedVersion = previous; render(); showError(error); }
    finally { setBusy(false); }
  }
  function changeSession(id) {
    if (busy) return;
    stash();
    if (!discardAllowed()) { render(); return; }
    selectedId = id; initializeDraft(); render();
  }
  async function changed() {
    try { await onChanged(); }
    catch { toast('Registro salvo. Não foi possível atualizar todos os indicadores; atualize o painel quando terminar.'); }
  }
  async function reload() {
    stash();
    if (!discardAllowed()) return;
    setBusy(true);
    try { if (await fetchData()) render(); }
    catch (error) { showError(error); }
    finally { setBusy(false); }
  }
  async function saveRecord(event) {
    event.preventDefault(); if (busy || !canRecord()) return;
    stash();
    const draft = copy(recordDraft), ticket = generation;
    if (['not_done', 'unreported'].includes(draft.status) && draft.activityIds.length) { showError(Error('Desmarque as atividades associadas antes de indicar “Não realizado” ou “Ainda não informado”.')); return; }
    const body = { publicationVersion: data.publicationVersion, version: current().execution?.version || 0, status: draft.status, reason: draft.reason, activityIds: draft.activityIds, ...(canFeedback() ? { feedback: draft.feedback } : {}) };
    setBusy(true);
    let saved = false;
    try {
      const result = await api(endpoint(), { method: 'PUT', body }); saved = true;
      if (ticket !== generation) return;
      if (result.execution) current().execution = result.execution;
      recordDirty = false; errorText = ''; conflict = false; signalDirty();
      if (await fetchData({ preserve: true })) render();
      toast('Execução e retorno salvos nesta publicação.'); await changed();
    } catch (error) {
      if (ticket !== generation) return;
      if (saved) { errorText = 'Registro salvo. A atualização da comparação falhou; recarregue para conferir.'; conflict = true; render(); }
      else showError(error);
    } finally { if (ticket === generation) setBusy(false); }
  }
  async function postComment(event) {
    event.preventDefault(); if (busy || !data.permissions?.canComment) return;
    stash();
    const text = commentDraft.trim(), ticket = generation;
    if (!text || text.length > 2000) { showError(Error('Escreva um comentário de 1 a 2.000 caracteres.')); return; }
    setBusy(true); let saved = false;
    try {
      const result = await api(endpoint('/comments'), { method: 'POST', body: { publicationVersion: data.publicationVersion, body: text } }); saved = true;
      if (ticket !== generation) return;
      commentDraft = ''; commentDirty = false; errorText = '';
      if (result.comment) current().comments = [...(current().comments || []), result.comment];
      if (await fetchData({ preserve: true })) render();
      toast('Comentário enviado.'); await changed();
    } catch (error) {
      if (ticket !== generation) return;
      if (saved) { render(); showError(Error('Comentário enviado. Não foi possível atualizar a conversa; reabra o acompanhamento para conferir.')); }
      else showError(error);
    } finally { if (ticket === generation) setBusy(false); signalDirty(); }
  }
  function quickPayload() {
    readQuick();
    const q = quickDraft, numeric = (key, positive = false) => {
      const raw = String(q[key] ?? '').trim(); if (!raw) return undefined;
      const value = Number(raw.replace(',', '.'));
      if (!finite(value) || value < 0 || (positive && value === 0)) throw Error('Confira os valores da atividade. Use medidas válidas e duração positiva.');
      return value;
    };
    const minutes = numeric('durationMinutes', true);
    if (minutes === undefined || minutes > 1440) throw Error('Informe uma duração entre 1 segundo e 24 horas.');
    const input = { sport: q.sport, durationSeconds: Math.round(minutes * 60) };
    if (input.durationSeconds < 1) throw Error('A duração precisa ser de pelo menos 1 segundo.');
    if (['run', 'bike', 'swim'].includes(q.sport)) { const km = numeric('distanceKm', true); if (km !== undefined) input.distanceMeters = km * (q.sport==='swim'?1:1000); }
    if (['run','swim'].includes(q.sport)) {
      if (q.pace.trim()) { if (!/^\d{1,2}:[0-5]\d$/.test(q.pace.trim())) throw Error('Informe o ritmo em min:seg, como 05:30.'); const [m, s] = q.pace.trim().split(':').map(Number); input.paceSecondsPerKm = (m * 60 + s) * (q.sport==='swim'?10:1); if (!input.paceSecondsPerKm) throw Error('O ritmo precisa ser maior que zero.'); }
      input.paceReliable = !q.paceUnreliable;
    }
    for (const key of q.sport === 'bike' ? ['normalizedPowerWatts', 'averagePowerWatts'] : ['averageHeartRate']) { const value = numeric(key, key === 'averageHeartRate'); if (value !== undefined) input[key] = value; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(q.performedOn) || q.performedOn > (data.today || todayBr())) throw Error('Escolha a data realizada, até hoje.');
    return { name: q.name.trim() || SPORTS[q.sport], performedOn: q.performedOn, input };
  }
  function invalidatePreview() {
    preview = null; previewKey = '';
    const form = modal()?.querySelector('#execution-quick-form');
    if (form) { form.querySelector('[type="submit"]').disabled = true; form.querySelector('#execution-quick-preview').innerHTML = previewMarkup(); }
  }
  async function estimateQuick() {
    if (busy || !canRecord()) return;
    stash(); const ticket = generation;
    try {
      const payload = quickPayload(); setBusy(true);
      const result = await api(`/api/athletes/${encodeURIComponent(data.athleteId)}/activities/estimate`, { method: 'POST', body: { performedOn: payload.performedOn, input: payload.input } });
      if (ticket !== generation) return;
      preview = result; previewKey = JSON.stringify(payload); errorText = ''; render();
    } catch (error) { if (ticket === generation) showError(error); }
    finally { if (ticket === generation) setBusy(false); }
  }
  async function saveQuickActivity(event) {
    event.preventDefault(); if (busy || !canRecord()) return;
    stash(); const ticket = generation;
    let saved = false;
    try {
      const payload = quickPayload();
      if (!preview || previewKey !== JSON.stringify(payload)) throw Error('Calcule uma nova prévia antes de salvar a atividade.');
      setBusy(true);
      const result = await api(`/api/athletes/${encodeURIComponent(data.athleteId)}/activities`, { method: 'POST', body: payload });
      saved = true;
      if (ticket !== generation) return;
      createdActivity = result.activity;
      if (!createdActivity?.id) throw Error('A resposta não trouxe a atividade criada. Confira o diário antes de tentar novamente.');
      data.activities = [...(data.activities || []).filter(a => a.id !== createdActivity.id), createdActivity];
      quickDirty = false; quickOpen = false; preview = null; previewKey = ''; errorText = '';
      const automatic = result.analysis?.state === 'matched';
      const matchedCurrent = automatic && result.analysis.sessions?.some(session => session.planId === planId && session.publicationVersion === data.publicationVersion && session.sessionId === selectedId);
      if (matchedCurrent && !recordDraft.activityIds.includes(createdActivity.id)) recordDraft.activityIds.push(createdActivity.id);
      if (automatic) createdActivity = null;
      if (await fetchData({ preserve: true })) {
        if (!recordDirty) {
          const item = current(), record = item?.execution;
          recordDraft = { status: record?.status || 'unreported', reason: record?.reason || '', activityIds: record ? [...activityIdList(record)] : [...(item?.automaticActivityIds || [])], feedback: { ...blankFeedback(), ...(record?.feedback || {}) } };
        }
        render();
      }
      toast(automatic ? 'Atividade salva e associada automaticamente. A análise foi atualizada.' : 'Atividade salva no diário. Use “Associar à sessão selecionada” para vinculá-la.'); await changed();
    } catch (error) {
      if (ticket === generation) {
        if (saved) {
          quickDirty = false; quickOpen = false; preview = null; previewKey = ''; conflict = true; render();
          showError(Error('Atividade salva no diário. Não foi possível atualizar a análise; recarregue o acompanhamento para conferir.'));
          await changed();
        } else if (!error.status && busy) {
          invalidatePreview();
          showError(Error('Não foi possível confirmar o salvamento da atividade. Confira o diário em Carga e evolução antes de tentar novamente.'));
        } else showError(error);
      }
    }
    finally { if (ticket === generation) setBusy(false); signalDirty(); }
  }
  return { open, reset };
}
