/**
 * Runner profile section of the athlete profile dialog: the athlete's own
 * account (with a specific consent for the AI analysis), the suggestion and
 * its evidence, the confirmation by the coach and the coach-only calibration
 * of the planning heuristics. The server decides who sees and changes what.
 */
import {
  CROSS_TRAINING_MODES, HEURISTICS, RESTRICTION_TYPES, RUNNER_CATEGORIES, SEVERITIES, describeHeuristic,
} from './runner-profile.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const when = value => value ? new Date(value).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' }) : '';
const options = (entries, selected) => entries.map(([value, label]) => `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`).join('');
const SOURCE_LABELS = { base: 'Padrão geral', medical_clearance: 'Liberação médica', coach: 'Treinador', ...RESTRICTION_TYPES };

const TOPICS = [
  'Suas maiores limitações para treinar até hoje',
  'Questões médicas e lesões esportivas anteriores',
  'Estilo de vida fora do esporte, vida familiar e vida profissional',
  'O nível de estresse que você vive',
  'A qualidade média do seu sono',
  'Medicação de uso regular: qual e há quanto tempo',
];

export const CONSENT_TEXT = 'Autorizo o envio deste relato ao serviço de inteligência artificial Claude, da Anthropic, contratado por esta instalação do Cadencia, para sugerir minha categoria de corredor. O texto vai sem meu nome e sem meu e-mail. A sugestão só vale depois da confirmação do treinador. Posso retirar esta autorização quando quiser; a sugestão gerada é apagada.';

function restrictionList(restrictions, { evidence = true } = {}) {
  if (!restrictions?.length) return '<p class="subtle">Nenhuma restrição.</p>';
  return `<ul class="runner-restrictions">${restrictions.map(item => `<li><strong>${esc(RESTRICTION_TYPES[item.type])}</strong> · ${esc(SEVERITIES[item.severity])}<br>${esc(item.summary)}${item.type === 'medication' && item.heartRateAffected ? '<br><em>Pode alterar a frequência cardíaca.</em>' : ''}${evidence && item.evidence ? `<blockquote>“${esc(item.evidence)}”</blockquote>` : ''}</li>`).join('')}</ul>`;
}

function narrativeBlock(data) {
  if (data.viewer.canEditNarrative) {
    const analysisNote = data.analysisAvailable
      ? 'Com a autorização abaixo, o texto é analisado ao salvar.'
      : 'A análise automática não está ligada nesta instalação: o texto fica guardado e a categoria é escolhida manualmente.';
    return `<form id="runner-narrative" class="runner-form"><p class="subtle">Escreva com suas palavras. Quanto mais concreto, melhor a sugestão. Não inclua nomes de outras pessoas.</p><ul class="runner-topics">${TOPICS.map(topic => `<li>${esc(topic)}</li>`).join('')}</ul><div class="field"><label for="runner-narrative-text">Meu relato</label><textarea id="runner-narrative-text" name="narrative" rows="9" maxlength="6000" placeholder="Exemplo: corro há 3 anos; tive fascite plantar em 2024; trabalho em turnos e durmo cerca de 6 horas; tomo losartana há 2 anos.">${esc(data.narrative)}</textarea><small>Até 6.000 caracteres. Visível para você e para o seu treinador. ${esc(analysisNote)}</small></div><label class="check-label runner-consent"><input type="checkbox" name="consent" ${data.consent.given ? 'checked' : ''}><span>${esc(CONSENT_TEXT)}</span></label>${data.consent.given ? `<p class="subtle">Autorização dada em ${esc(when(data.consent.at))}.</p>` : ''}<div class="profile-form-actions"><button type="submit" class="btn primary">Salvar relato</button>${data.narrative ? '<button type="button" class="btn" data-runner-action="delete">Apagar relato e categoria</button>' : ''}<span class="profile-form-feedback" role="status"></span></div></form>`;
  }
  if (!data.narrative) return '<p class="subtle">O atleta ainda não escreveu o relato.</p>';
  return `<div class="runner-narrative-read"><h4>Relato do atleta</h4><p class="profile-notes">${esc(data.narrative)}</p><small class="subtle">Atualizado em ${esc(when(data.narrativeUpdatedAt))}. ${data.consent.given ? 'O atleta autorizou a análise automática.' : 'O atleta não autorizou a análise automática.'}</small></div>`;
}

function suggestionBlock(data) {
  const s = data.suggestion;
  const parts = [];
  if (data.suggestionError) parts.push(`<p class="runner-alert" role="status">${esc(data.suggestionError)}</p>`);
  if (!s) return parts.join('');
  parts.push(`<div class="runner-suggestion"><h4>Sugestão da análise automática${s.stale ? ' (relato alterado depois)' : ''}</h4><p><strong>${esc(RUNNER_CATEGORIES[s.category]?.label)}</strong></p>${s.summary ? `<p>${esc(s.summary)}</p>` : ''}${s.insufficientInformation ? '<p class="runner-alert">O relato parece curto ou vago para uma avaliação confiável.</p>' : ''}${s.medicalClearance?.required ? `<p class="runner-alert"><strong>Sugere liberação médica:</strong> ${esc(s.medicalClearance.reasons.join(' '))}</p>` : ''}${restrictionList(s.restrictions)}${s.discardedWithoutEvidence ? `<p class="subtle">${s.discardedWithoutEvidence} achado${s.discardedWithoutEvidence > 1 ? 's foram descartados' : ' foi descartado'} por não citar um trecho do relato.</p>` : ''}<small class="subtle">Sugestão de ${esc(s.model)} em ${esc(when(s.createdAt))}. É uma leitura do texto, não um diagnóstico.</small></div>`);
  return parts.join('');
}

function confirmedBlock(data) {
  const c = data.confirmed;
  if (!c) return `<p class="subtle">${data.suggestion ? 'A sugestão ainda não foi confirmada; o planejamento não a usa.' : 'Nenhuma categoria confirmada; o planejamento usa só o nível e a disponibilidade.'}</p>`;
  return `<div class="runner-confirmed"><h4>Categoria em uso no planejamento</h4><p><strong>${esc(c.label)}</strong></p>${restrictionList(c.restrictions, { evidence: false })}<small class="subtle">Confirmada${c.confirmedByName ? ` por ${esc(c.confirmedByName)}` : ''} em ${esc(when(c.confirmedAt))}.</small>${c.narrativeChanged ? '<p class="runner-alert">O relato mudou depois desta confirmação. Revise a categoria.</p>' : ''}</div>`;
}

function confirmationForm(data) {
  const source = data.confirmed ?? data.suggestion;
  const current = new Map((source?.restrictions ?? []).map(item => [item.type, item]));
  const evidence = new Map((data.suggestion?.restrictions ?? []).map(item => [item.type, item.evidence]));
  const attention = data.attentionTerms?.length ? `<p class="runner-alert">O relato menciona: ${esc(data.attentionTerms.join(', '))}. A análise não pediu liberação médica; confira o contexto (pode ser uma negação).</p>` : '';
  const rows = Object.entries(RESTRICTION_TYPES).map(([type, label]) => {
    const item = current.get(type);
    return `<fieldset class="runner-restriction" data-type="${type}"><legend><label class="check-label"><input type="checkbox" name="r-${type}" ${item ? 'checked' : ''}><span>${esc(label)}</span></label></legend><div class="form-grid"><div class="field"><label for="rs-${type}">Gravidade</label><select id="rs-${type}" name="rs-${type}">${options(Object.entries(SEVERITIES), item?.severity ?? 'moderate')}</select></div><div class="field"><label for="rd-${type}">Resumo</label><input id="rd-${type}" name="rd-${type}" maxlength="400" value="${esc(item?.summary ?? '')}"></div></div>${type === 'medication' ? `<label class="check-label"><input type="checkbox" name="r-hr" ${item?.heartRateAffected ? 'checked' : ''}><span>Altera a frequência cardíaca (por exemplo, betabloqueador)</span></label>` : ''}${evidence.get(type) ? `<input type="hidden" name="re-${type}" value="${esc(evidence.get(type))}">` : ''}</fieldset>`;
  }).join('');
  return `<form id="runner-confirmation" class="runner-form"><h4>${data.confirmed ? 'Revisar a categoria' : 'Confirmar a categoria'}</h4>${attention}<div class="field"><label for="runner-category">Categoria</label><select id="runner-category" name="category">${options(Object.entries(RUNNER_CATEGORIES).map(([id, item]) => [id, item.label]), source?.category ?? '')}</select><small>"Requer liberação médica" mantém só treinos leves até você trocar a categoria.</small></div>${rows}<div class="profile-form-actions"><button type="submit" class="btn primary">${data.confirmed ? 'Salvar categoria' : 'Confirmar categoria'}</button>${data.confirmed ? '<button type="button" class="btn" data-runner-action="unconfirm">Remover a categoria do planejamento</button>' : ''}<span class="profile-form-feedback" role="status"></span></div></form>`;
}

function heuristicControl(key, h) {
  const spec = HEURISTICS[key], calibrated = h.calibration?.[key], fallback = `Padrão do perfil (${describeHeuristic(key, h.defaults[key])})`;
  if (spec.list) {
    const chosen = Array.isArray(calibrated) ? calibrated : [];
    const slots = [0, 1, 2].map(index => `<select name="h-${key}-${index}" aria-label="${index + 1}ª opção">${options([['', '—'], ...Object.entries(CROSS_TRAINING_MODES).map(([id, item]) => [id, item.label])], chosen[index] ?? '')}</select>`).join('');
    return `<label class="check-label"><input type="checkbox" name="h-${key}-default" ${Array.isArray(calibrated) ? '' : 'checked'}><span>${esc(fallback)}</span></label><div class="runner-modes">${slots}</div>`;
  }
  if (spec.boolean) return `<select name="h-${key}">${options([['', fallback], ['true', 'Sim'], ['false', 'Não']], calibrated === undefined ? '' : String(calibrated))}</select>`;
  const values = [];
  for (let value = spec.min; value <= spec.max + 1e-9; value += spec.step) values.push(Math.round(value * 10) / 10);
  const entries = [['', fallback], ...(spec.nullable ? [['none', 'Sem limite']] : []), ...values.map(value => [value, describeHeuristic(key, value)])];
  return `<select name="h-${key}">${options(entries, calibrated ?? '')}</select>`;
}

function calibrationForm(data) {
  const h = data.heuristics;
  const rows = Object.entries(HEURISTICS).map(([key, spec]) => `<tr><th scope="row">${esc(spec.label)}<small>${esc(spec.help)}</small></th><td>${esc(describeHeuristic(key, h.defaults[key]))}<small>${esc(SOURCE_LABELS[h.defaultSources[key]] ?? '')}</small></td><td>${heuristicControl(key, h)}</td><td><strong>${esc(describeHeuristic(key, h.values[key]))}</strong></td></tr>`).join('');
  return `<form id="runner-calibration" class="runner-form"><h4>Calibração das heurísticas <span class="runner-badge">visível só para o treinador</span></h4><p class="subtle">Os padrões vêm das restrições confirmadas: para cada ajuste vale o valor mais conservador. Escolha outro valor para este atleta ou deixe o padrão. ${h.appliesToPlans ? 'O gerador de semanas usa a coluna "Em uso".' : 'Sem categoria confirmada, estes valores ainda não afetam o planejamento.'}</p><div class="runner-table-wrap"><table class="runner-heuristics"><thead><tr><th scope="col">Ajuste</th><th scope="col">Padrão do perfil</th><th scope="col">Calibração</th><th scope="col">Em uso</th></tr></thead><tbody>${rows}</tbody></table></div><div class="profile-form-actions"><button type="submit" class="btn primary">Salvar calibração</button><span class="profile-form-feedback" role="status"></span></div>${h.calibratedAt ? `<small class="subtle">Última calibração em ${esc(when(h.calibratedAt))}.</small>` : ''}<p class="subtle">Heurísticas do Cadencia para começar de forma conservadora, não limites clínicos nem um modelo validado de risco de lesão.</p></form>`;
}

export function renderRunnerProfile(data) {
  if (!data) return '';
  return `<section class="profile-section runner-profile" id="runner-profile"><div class="profile-section-head"><h3>Perfil do corredor</h3>${data.confirmed ? `<span class="profile-association">${esc(data.confirmed.label)}</span>` : ''}</div><div id="runner-error" class="error-summary" role="alert"></div>${narrativeBlock(data)}${suggestionBlock(data)}${confirmedBlock(data)}${data.viewer.canConfirm ? confirmationForm(data) : ''}${data.viewer.canCalibrate && data.heuristics ? calibrationForm(data) : ''}</section>`;
}

/** Reads the confirmation form into the API body. */
export function confirmationPayload(form) {
  const restrictions = Object.keys(RESTRICTION_TYPES).filter(type => form.get(`r-${type}`)).map(type => ({
    type, severity: form.get(`rs-${type}`), summary: String(form.get(`rd-${type}`) ?? '').trim(),
    evidence: form.get(`re-${type}`) || null, ...(type === 'medication' ? { heartRateAffected: !!form.get('r-hr') } : {}),
  }));
  return { category: form.get('category'), restrictions };
}

/** Reads the calibration form: empty means "use the profile default". */
export function calibrationPayload(form) {
  const calibration = {};
  for (const [key, spec] of Object.entries(HEURISTICS)) {
    if (spec.list) {
      if (form.get(`h-${key}-default`)) continue;
      calibration[key] = [...new Set([0, 1, 2].map(index => form.get(`h-${key}-${index}`)).filter(Boolean))];
      continue;
    }
    const raw = form.get(`h-${key}`);
    if (raw === null || raw === '') continue;
    calibration[key] = spec.boolean ? raw === 'true' : raw === 'none' ? 'none' : Number(raw);
  }
  return { calibration };
}

export function createRunnerProfileUI({ api, toast }) {
  if (typeof api !== 'function') throw new TypeError('O perfil do corredor exige api.');
  function mount(slot, athleteId, { setDirty = () => {} } = {}) {
    if (!slot) return;
    const base = `/api/athletes/${encodeURIComponent(athleteId)}/runner-profile`;
    let busy = false;
    const render = data => {
      if (!slot.isConnected) return;
      slot.innerHTML = renderRunnerProfile(data);
      bind();
    };
    const showError = error => {
      const node = slot.querySelector('#runner-error');
      const details = Array.isArray(error?.details) ? error.details.map(item => item?.message).filter(Boolean).join(' ') : '';
      if (node) { node.textContent = [error?.message || 'Não foi possível concluir a operação.', details].filter(Boolean).join(' '); node.scrollIntoView?.({ block: 'nearest' }); }
      else toast?.(error?.message);
    };
    async function run(form, work, done) {
      if (busy) return;
      busy = true;
      const controls = [...slot.querySelectorAll('button,input,select,textarea')];
      controls.forEach(element => { element.disabled = true; });
      slot.setAttribute('aria-busy', 'true');
      const feedback = form?.querySelector('.profile-form-feedback');
      if (feedback) feedback.textContent = 'Salvando…';
      try {
        const data = await work();
        setDirty(false);
        render(data);
        done?.(data);
      } catch (error) {
        controls.forEach(element => { element.disabled = false; });
        if (feedback) feedback.textContent = '';
        showError(error);
      } finally { busy = false; slot.removeAttribute('aria-busy'); }
    }
    function bind() {
      const narrative = slot.querySelector('#runner-narrative');
      narrative?.addEventListener('submit', event => {
        event.preventDefault();
        const form = new FormData(narrative);
        const consent = !!form.get('consent');
        if (consent && form.get('narrative')) narrative.querySelector('.profile-form-feedback').textContent = 'Salvando e analisando…';
        run(narrative, () => api(`${base}/narrative`, { method: 'PUT', body: { narrative: String(form.get('narrative') ?? ''), consent } }), data => {
          if (data.analysisError) toast?.(`Relato salvo. ${data.analysisError}`);
          else toast?.(data.analyzed ? 'Relato salvo e analisado. A sugestão aguarda a confirmação do treinador.' : 'Relato salvo.');
        });
      });
      slot.querySelector('[data-runner-action="delete"]')?.addEventListener('click', () => {
        if (!confirm('Apagar o relato, a sugestão, a categoria confirmada e a calibração do treinador? Esta ação não pode ser desfeita.')) return;
        run(narrative, () => api(base, { method: 'DELETE' }), () => toast?.('Relato e categoria apagados.'));
      });
      const confirmation = slot.querySelector('#runner-confirmation');
      confirmation?.addEventListener('submit', event => {
        event.preventDefault();
        // Read before run() disables the controls: disabled fields are left out of FormData.
        const body = confirmationPayload(new FormData(confirmation));
        run(confirmation, () => api(`${base}/confirmation`, { method: 'PUT', body }), () => toast?.('Categoria confirmada. As próximas propostas de semana passam a considerá-la.'));
      });
      slot.querySelector('[data-runner-action="unconfirm"]')?.addEventListener('click', () => {
        run(confirmation, () => api(`${base}/confirmation`, { method: 'DELETE' }), () => toast?.('A categoria deixou de valer para o planejamento.'));
      });
      const calibration = slot.querySelector('#runner-calibration');
      calibration?.addEventListener('submit', event => {
        event.preventDefault();
        const body = calibrationPayload(new FormData(calibration));
        run(calibration, () => api(`${base}/calibration`, { method: 'PUT', body }), () => toast?.('Calibração salva para este atleta.'));
      });
    }
    slot.innerHTML = '<section class="profile-section runner-profile"><h3>Perfil do corredor</h3><p class="subtle">Carregando…</p></section>';
    api(base).then(render, error => { slot.innerHTML = `<section class="profile-section runner-profile"><h3>Perfil do corredor</h3><p class="runner-alert">${esc(error?.message || 'Não foi possível carregar o perfil do corredor.')}</p></section>`; });
  }
  return { mount };
}
