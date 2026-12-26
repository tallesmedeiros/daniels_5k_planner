/** Athlete preferences and assessment history. Server remains the authority. */
import { renderProfileAvatar } from './profile-appearance.mjs';
import { renderStandardZones } from './standard-zones-ui.mjs';
const METRICS = ['LTP', 'CSS', 'LTHR', 'VDOT', 'FTP', 'CP', 'CS'];
const LABELS = { CSS: 'Ritmo crítico · natação (CSS)', LTP: 'Ritmo de limiar · corrida', LTHR: 'FC de limiar · corrida e outros', VDOT: 'VDOT · corrida', FTP: 'FTP · ciclismo', CP: 'Potência crítica · ciclismo', CS: 'Velocidade crítica · corrida' };
const UNITS = { CSS: 's/100 m', LTP: 's/km', LTHR: 'bpm', VDOT: '', FTP: 'W', CP: 'W', CS: 'm/s' };
const DAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
const AVAILABILITY_SPORTS = { run: 'Corrida', bike: 'Ciclismo', swim: 'Natação', strength: 'Força / musculação' };
const LEVELS = { beginner: 'Iniciante', intermediate: 'Intermediário', advanced: 'Avançado' };
const METHOD_LABELS = { manual: 'Ajuste manual', race: 'Resultado de corrida', critical: 'Modelo de esforços', ftp20: 'Potência média de 20 minutos', 'training-estimate': 'Estimativa de treino aceita após revisão' };
const METHODS = { CSS: ['manual'], LTP: ['manual'], LTHR: ['manual'], VDOT: ['race', 'manual'], FTP: ['ftp20', 'manual'], CP: ['critical', 'manual'], CS: ['critical', 'manual'] };
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = value => Number.isFinite(Number(value)) ? Number(value).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) : '—';
/** Manual threshold pace is entered as min:ss and sent to the API as seconds/km for LTP or seconds/100 m for CSS. */
export function parseThresholdPace(value,metric='LTP') {
  if (typeof value !== 'string' || !/^\d{1,2}:[0-5]\d$/.test(value.trim())) throw new Error('Informe o ritmo no formato min:ss, por exemplo 4:30.');
  const [minutes, seconds] = value.trim().split(':').map(Number);
  const total = minutes * 60 + seconds;
  if(metric==='CSS'){
    if(total<30||total>1800)throw new Error('Use uma CSS entre 0:30 e 30:00 por 100 m.');
    return total;
  }
  if (total < 120 || total > 1800) throw new Error('O ritmo de limiar deve ficar entre 2:00 e 30:00 min/km.');
  return total;
}
export function formatThresholdPace(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return '—';
  const seconds = Math.round(value);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
const metricValueLabel = (metric, value) => ['CSS','LTP'].includes(metric) ? formatThresholdPace(value) : num(value);
const metricUnitLabel = (metric, unit) => metric === 'CSS' ? 'min/100 m' : metric === 'LTP' ? 'min/km' : unit ?? UNITS[metric];
const dateLabel = value => {
  if (!value) return 'Sem data';
  const text = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return 'Data indisponível';
  return new Date(text + 'T12:00:00Z').toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
};
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const input = (label, name, value = '', attrs = '', help = '') => `<div class="field"><label for="pf-${esc(name)}">${esc(label)}</label><input id="pf-${esc(name)}" name="${esc(name)}" value="${esc(value)}" ${attrs}>${help ? `<small>${esc(help)}</small>` : ''}</div>`;
const select = (label, name, value, options) => `<div class="field"><label for="pf-${esc(name)}">${esc(label)}</label><select id="pf-${esc(name)}" name="${esc(name)}">${options.map(([key, text]) => `<option value="${esc(key)}" ${key === value ? 'selected' : ''}>${esc(text)}</option>`).join('')}</select></div>`;
const textArea = (label, name, value, help = '') => `<div class="field full"><label for="pf-${esc(name)}">${esc(label)}</label><textarea id="pf-${esc(name)}" name="${esc(name)}" maxlength="2000">${esc(value)}</textarea>${help ? `<small>${esc(help)}</small>` : ''}</div>`;
const header = (title, subtitle, person) => `<header class="dialog-head"><div class="person-with-avatar">${person ? renderProfileAvatar(person, { size: 'medium', decorative: true }) : ''}<div><h2 id="dialog-title">${esc(title)}</h2><p class="subtle">${esc(subtitle)}</p></div></div><button type="button" class="icon-btn" data-action="close" aria-label="Fechar perfil">×</button></header>`;

function assessmentProvenance(assessment) {
  if (!assessment) return '';
  const estimated = assessment.method === 'training-estimate';
  const warnings = Array.isArray(assessment.details?.warnings) ? assessment.details.warnings.filter(value => typeof value === 'string').slice(0, 12) : [];
  if (!estimated && !warnings.length) return '';
  const details = assessment.details || {};
  const count = Number.isInteger(details.eligibleSessions) ? `${details.eligibleSessions} sessões elegíveis${Number.isInteger(details.eligibleDays) ? ` em ${details.eligibleDays} dias` : ''}` : '';
  return `${estimated ? '<p class="profile-estimate-note">Estimativa derivada de treinos, aceita após revisão. Não é uma medição laboratorial.</p>' : ''}<details class="profile-provenance"><summary>Procedência e limitações</summary>${count ? `<p class="subtle">Base de análise: ${esc(count)}.${Number.isInteger(details.algorithmVersion) ? ` Algoritmo: versão ${details.algorithmVersion}.` : ''}</p>` : ''}${warnings.length ? `<ul>${warnings.map(warning => `<li>${esc(warning)}</li>`).join('')}</ul>` : ''}</details>`;
}

function statusDisplay(alert, assessment) {
  if (!assessment) return { css: 'missing', label: 'Avaliação pendente', text: 'Ainda não há uma avaliação registrada.' };
  if (alert?.status === 'due') return { css: 'due', label: 'Reavaliar', text: `Avaliação registrada há ${num(alert.ageDays)} dias. Prazo definido: ${num(alert.reviewDays)} dias.` };
  if (alert?.status === 'invalid') return { css: 'due', label: 'Conferir avaliação', text: 'A data ou o valor desta avaliação precisa de revisão.' };
  return { css: 'current', label: 'Dentro do prazo', text: alert?.dueAt ? `Próxima revisão prevista para ${dateLabel(alert.dueAt)}.` : 'Consulte a data e o prazo de revisão.' };
}

function metricCard(metric, data, canManageFitness) {
  const assessment = data.metrics?.[metric];
  const alert = data.alerts?.find(item => item.metric === metric);
  const status = statusDisplay(alert, assessment);
  const unit = metricUnitLabel(metric, assessment?.unit);
  let secondary = '';
  if (metric === 'CS' && assessment?.value > 0) {
    const seconds = Math.round(1000 / Number(assessment.value));
    secondary = `<span class="profile-pace">${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')} min/km</span>`;
  }
  return `<article class="profile-metric"><div class="profile-card-head"><h3>${esc(LABELS[metric])}</h3><span class="assessment-status ${status.css}">${esc(status.label)}</span></div><div class="profile-metric-value">${assessment ? metricValueLabel(metric, assessment.value) : '—'} <small>${esc(unit)}</small></div>${secondary}<p class="subtle">${assessment ? `Avaliada em ${dateLabel(assessment.assessedAt)} · ${esc(METHOD_LABELS[assessment.method] || assessment.method)}` : 'Sem medida disponível'}</p><p class="profile-card-note">${esc(status.text)}</p>${assessmentProvenance(assessment)}${canManageFitness ? `<button type="button" class="btn small" data-profile-action="assess" data-metric="${metric}">${assessment ? 'Nova avaliação / ajuste' : 'Registrar avaliação'}</button>` : ''}</article>`;
}

function availabilityTable(availability, editable) {
  return `<div class="profile-table-wrap"><table class="availability-table"><caption>Dias disponíveis por modalidade</caption><thead><tr><th scope="col">Dia</th>${Object.values(AVAILABILITY_SPORTS).map(label => `<th scope="col">${label}</th>`).join('')}</tr></thead><tbody>${DAYS.map((day, index) => `<tr><th scope="row">${day}</th>${Object.keys(AVAILABILITY_SPORTS).map(sport => {
    const informed = Array.isArray(availability?.[sport]);
    const available = availability?.[sport]?.includes(index + 1) === true;
    return `<td>${editable ? `<label class="availability-check"><input type="checkbox" name="${sport}Days" value="${index + 1}" ${available ? 'checked' : ''}><span class="visually-hidden">${day} disponível para ${AVAILABILITY_SPORTS[sport].toLowerCase()}</span></label>` : `<span class="availability-label ${available ? 'available' : ''}">${!informed ? 'Não informado' : available ? 'Disponível' : 'Não indicado'}</span>`}</td>`;
  }).join('')}</tr>`).join('')}</tbody></table></div>`;
}

function renderPreferences(profile, editable) {
  if (!editable) return `<section class="profile-section"><h3>Preferências do atleta</h3><p class="subtle">Nível informado: ${esc(LEVELS[profile.level] || 'Não informado')}. As preferências são atualizadas pelo próprio atleta. Várias modalidades podem estar disponíveis no mesmo dia; cada uma pode receber sessões independentes. As preferências orientam o planejamento, sem impedir agendamentos.</p>${availabilityTable(profile.availability ?? null, false)}${profile.notes ? `<p class="profile-notes">${esc(profile.notes)}</p>` : ''}</section>`;
  const specified = profile.availability != null;
  const strengthInformed = Array.isArray(profile.availability?.strength);
  const strengthControl = strengthInformed
    ? '<input type="hidden" name="strengthSpecified" value="true"><p class="subtle profile-hint">Disponibilidade de musculação informada. Para indicar nenhum dia, desmarque todos os dias dessa coluna.</p>'
    : '<label class="check-label profile-strength-toggle"><input type="checkbox" name="strengthSpecified"><span>Informar também minha disponibilidade de força / musculação</span></label><p class="subtle profile-hint">Musculação ainda não informada. Marque a opção acima para preencher a coluna; nenhum dia marcado passa a indicar que você não tem disponibilidade para essa modalidade.</p>';
  const swimControl = Array.isArray(profile.availability?.swim)
    ? '<input type="hidden" name="swimSpecified" value="true"><p class="subtle profile-hint">Disponibilidade de natação informada. Para indicar nenhum dia, desmarque todos os dias dessa coluna.</p>'
    : '<label class="check-label"><input type="checkbox" name="swimSpecified"><span>Informar também minha disponibilidade de natação</span></label><p class="subtle profile-hint">Natação ainda não informada. Marque a opção acima para preencher a coluna; nenhum dia marcado passa a indicar que você não tem disponibilidade para essa modalidade.</p>';
  return `<section class="profile-section"><h3>Minha disponibilidade</h3><p class="subtle">Esses dias ficam visíveis no calendário do treinador. Você pode marcar corrida, ciclismo, natação e musculação no mesmo dia: são preferências independentes para planejar uma ou mais sessões. Alterar preferências não move nem bloqueia treinos.</p><form id="profile-preferences"><div class="profile-inline-fields">${select('Nível de experiência', 'level', profile.level || 'beginner', Object.entries(LEVELS))}</div><label class="check-label"><input type="checkbox" name="availabilitySpecified" ${specified ? 'checked' : ''}><span>Informar meus dias disponíveis</span></label>${swimControl}${strengthControl}${availabilityTable(profile.availability ?? null, true)}<p class="subtle profile-hint">Marque todas as modalidades e dias em que pode treinar. Desmarcar a opção “Informar meus dias disponíveis” remove toda a disponibilidade informada.</p>${textArea('Observações sobre a disponibilidade', 'notes', profile.notes || '', 'Exemplo: disponível após as 18h; sábado pela manhã.')}<div class="profile-form-actions"><button type="submit" class="btn primary">Salvar preferências</button><span class="profile-form-feedback" role="status"></span></div></form></section>`;
}

/** Omitting optional sports preserves a legacy unknown value; an empty array is explicit. */
export function profilePreferencesPayload(form) {
  const availability = form.has('availabilitySpecified') ? {
    run: form.getAll('runDays').map(Number),
    bike: form.getAll('bikeDays').map(Number),
    ...(form.has('swimSpecified') ? { swim: form.getAll('swimDays').map(Number) } : {}),
    ...(form.has('strengthSpecified') ? { strength: form.getAll('strengthDays').map(Number) } : {}),
  } : null;
  return { level: form.get('level'), notes: form.get('notes') || '', availability };
}

/** Availability is informational; controls only distinguish omitted from explicit days. */
export function bindAvailabilityControls(preferences) {
  const availabilityToggle = preferences.elements.availabilitySpecified;
  const optionalToggles = ['swim', 'strength'].map(sport => [sport, preferences.elements[`${sport}Specified`]]).filter(([, control]) => control);
  const updateAvailability = () => {
    for (const [, control] of optionalToggles) control.disabled = !availabilityToggle.checked;
    const enabled = Object.fromEntries(optionalToggles.map(([sport, control]) => [`${sport}Days`, control.type === 'hidden' || control.checked]));
    preferences.querySelectorAll('[name="runDays"],[name="bikeDays"],[name="swimDays"],[name="strengthDays"]').forEach(input => {
      input.disabled = !availabilityToggle.checked || enabled[input.name] === false;
    });
  };
  availabilityToggle.addEventListener('change', updateAvailability);
  for (const [, control] of optionalToggles) control.addEventListener('change', updateAvailability);
  updateAvailability();
}

function renderSettings(profile) {
  return `<section class="profile-section"><h3>Referências de carga e prazos</h3><p class="subtle">O TSS de corrida usa o ritmo de limiar (LTP) quando há ritmo confiável; sem esse canal, usa a FC de limiar (LTHR) quando há frequência cardíaca disponível. Ciclismo usa FTP. Natação usa o ritmo crítico (CSS) por 100 m. Musculação e outras atividades usam LTHR. LTP e LTHR são registrados a partir de avaliações próprias, sem conversão automática de VDOT ou velocidade crítica.</p><form id="profile-settings"><details class="profile-legacy-settings"><summary>Referências do cálculo anterior</summary><p class="subtle">Estas opções são mantidas como metadados do método anterior de carga. Elas não mudam as referências usadas pelo novo TSS; resultados históricos preservam o método registrado.</p><div class="form-grid">${select('Corrida · referência legada', 'runBasis', profile.runBasis || 'VDOT', [['VDOT', 'VDOT'], ['CS', 'Velocidade crítica']])}${select('Ciclismo · referência legada', 'bikeBasis', profile.bikeBasis || 'FTP', [['FTP', 'FTP'], ['CP', 'Potência crítica']])}</div></details><fieldset class="profile-review-days"><legend>Prazo para solicitar nova avaliação</legend><p class="subtle">Prazos operacionais de acompanhamento, configuráveis para cada métrica.</p><div class="profile-review-grid">${METRICS.map(metric => input(`${metric} · dias`, `review-${metric}`, profile.reviewDays?.[metric] ?? 84, 'type="number" min="1" max="730" step="1" required')).join('')}</div></fieldset><div class="profile-form-actions"><button type="submit" class="btn">Salvar prazos e opções legadas</button><span class="profile-form-feedback" role="status"></span></div></form></section>`;
}

function renderHistory(assessments = []) {
  if (!assessments.length) return '<section class="profile-section"><h3>Histórico de avaliações</h3><p class="subtle">As avaliações e os ajustes manuais aparecerão aqui, sem apagar os resultados anteriores.</p></section>';
  const rows = [...assessments].sort((a, b) => {
    const dateOrder = String(b.assessedAt).localeCompare(String(a.assessedAt));
    if (dateOrder) return dateOrder;
    if (/^\d+$/.test(String(a.recordOrder)) && /^\d+$/.test(String(b.recordOrder))) {
      const aOrder = BigInt(a.recordOrder), bOrder = BigInt(b.recordOrder);
      if (aOrder !== bOrder) return aOrder > bOrder ? -1 : 1;
    }
    return String(b.createdAt).localeCompare(String(a.createdAt));
  }).slice(0, 100);
  return `<section class="profile-section"><h3>Histórico de avaliações</h3><p class="subtle">Resultados anteriores são preservados. A referência atual usa a avaliação mais recente por data de avaliação.</p><div class="profile-history">${rows.map(item => `<article><div><strong>${esc(LABELS[item.metric] || item.metric)}</strong><span>${metricValueLabel(item.metric, item.value)} ${esc(metricUnitLabel(item.metric, item.unit))}</span></div><p class="subtle">${dateLabel(item.assessedAt)} · ${esc(METHOD_LABELS[item.method] || item.method)}${item.recordedByName ? ` · registrado por ${esc(item.recordedByName)}` : ''}</p>${assessmentProvenance(item)}${item.notes ? `<p>${esc(item.notes)}</p>` : ''}</article>`).join('')}</div>${assessments.length > 100 ? '<p class="subtle">Exibindo as 100 avaliações mais recentes.</p>' : ''}</section>`;
}

/** No global role assumptions: callers pass visible controls, API enforces access. */
export function renderProfile(data, permissions = {}) {
  const profile = data.profile || {};
  return `${header(profile.name || 'Perfil do atleta', profile.email || 'Preferências e avaliações de aptidão', profile)}<div class="dialog-body profile-content" data-profile-view="overview"><div id="profile-error" class="error-summary" role="alert"></div><section class="profile-section profile-first"><div class="profile-section-head"><h3>Aptidão e avaliações</h3><span class="profile-association">${profile.coachId ? 'Atleta acompanhado' : 'Sem treinador vinculado'}</span></div><p class="subtle">CSS, LTP, LTHR e FTP são referências para o TSS conforme a modalidade. VDOT, velocidade crítica e potência crítica continuam disponíveis para acompanhar a aptidão. Novas avaliações atualizam cálculos seguintes; atividades já registradas preservam suas referências e cargas.</p><div class="profile-metrics">${METRICS.map(metric => metricCard(metric, data, permissions.canManageFitness)).join('')}</div></section>${renderStandardZones(data.metrics)}${renderPreferences(profile, permissions.canEditPreferences)}<div data-runner-profile-slot></div>${permissions.canManageFitness ? renderSettings(profile) : ''}${renderHistory(data.assessments)}</div><footer class="dialog-foot"><p class="subtle">Disponibilidade, aptidão e histórico em um só lugar.</p><button type="button" class="btn" data-action="close">Fechar perfil</button></footer>`;
}

export function createProfileUI({ api, openDialog, closeDialog, toast, onChanged = async () => {}, onDirtyChange = () => {}, onZones, runnerProfileUI }) {
  if (typeof api !== 'function' || typeof openDialog !== 'function') throw new TypeError('O perfil exige api e openDialog.');
  let context = null;
  let serial = 0;
  let requestPending = false;
  let estimated = null;
  let assessmentDraft = null;
  let cleanup = null;
  let dirty = false;
  const dialog = () => document.querySelector('#dialog');
  const setDirty = value => { dirty = value; onDirtyChange(value); };
  const canDiscard = () => !dirty || confirm('Descartar os ajustes ainda não aplicados nesta janela?');
  const live = token => serial === token && dialog()?.open === true && !!dialog()?.querySelector('[data-profile-view]');
  const showError = error => {
    const node = dialog()?.querySelector('#profile-error');
    if (!node) { toast?.(error?.message || 'Não foi possível concluir a operação.'); return; }
    const details = Array.isArray(error?.details) ? error.details.map(item => item?.message).filter(Boolean).join(' ') : '';
    node.textContent = [error?.message || 'Não foi possível concluir a operação.', details].filter(Boolean).join(' ');
    node.scrollIntoView({ block: 'nearest' });
  };
  function mount(html, { preserveDirty = false } = {}) {
    const retainedDirty = preserveDirty && dirty;
    cleanup?.();
    serial++;
    openDialog(html);
    setDirty(retainedDirty);
    const node = dialog();
    const onCancel = event => { if (requestPending) event.preventDefault(); };
    const onEdit = event => {
      if (!requestPending && node.contains(event.target) && event.target.closest('form')) setDirty(true);
    };
    node.addEventListener('cancel', onCancel);
    node.addEventListener('input', onEdit);
    node.addEventListener('change', onEdit);
    cleanup = () => {
      node.removeEventListener('cancel', onCancel);
      node.removeEventListener('input', onEdit);
      node.removeEventListener('change', onEdit);
    };
    return serial;
  }
  async function execute(work, after) {
    if (requestPending) return;
    const token = serial;
    const node = dialog();
    const controls = [...node.querySelectorAll('button,input,select,textarea')].map(element => [element, element.disabled]);
    requestPending = true;
    node.setAttribute('aria-busy', 'true');
    for (const [element] of controls) element.disabled = true;
    node.querySelector('#profile-error')?.replaceChildren();
    try {
      const result = await work();
      if (live(token)) await after?.(result);
    } catch (error) { if (live(token)) showError(error); }
    finally {
      requestPending = false;
      node.removeAttribute('aria-busy');
      for (const [element, disabled] of controls) if (element.isConnected) element.disabled = disabled;
    }
  }
  async function fetchProfile(athleteId) {
    return api(`/api/athletes/${encodeURIComponent(athleteId)}/profile`);
  }
  async function notifyChange(athleteId) {
    try { await onChanged(athleteId); } catch { toast?.('Dados salvos. Atualize o painel para ver os indicadores mais recentes.'); }
  }
  async function openProfile(athleteId, permissions = {}) {
    if (requestPending) return;
    const data = await fetchProfile(athleteId);
    context = { athleteId, data, permissions: { canEditPreferences: !!permissions.canEditPreferences, canManageFitness: !!permissions.canManageFitness } };
    mount(renderProfile(data, context.permissions));
    bindProfile();
    runnerProfileUI?.mount(dialog()?.querySelector('[data-runner-profile-slot]'), athleteId, { setDirty });
  }
  function bindProfile() {
    const node = dialog();
    if (onZones) {
      const action = document.createElement('button');
      action.type = 'button';
      action.className = 'btn';
      action.textContent = 'Zonas de treino';
      node.querySelector('.dialog-foot button').before(action);
      action.addEventListener('click', async () => {
        if (requestPending || !canDiscard()) return;
        const { athleteId, permissions } = context;
        setDirty(false);
        cleanup?.();
        const back = () => openProfile(athleteId, permissions);
        try { await onZones(athleteId, { back }); } catch (error) { showError(error); }
      });
    }
    node.querySelectorAll('[data-profile-action="assess"]').forEach(button => button.addEventListener('click', () => openAssessment(context.athleteId, button.dataset.metric)));
    const preferences = node.querySelector('#profile-preferences');
    if (preferences) {
      bindAvailabilityControls(preferences);
      preferences.addEventListener('submit', event => {
        event.preventDefault();
        if (!preferences.reportValidity()) return;
        const form = new FormData(preferences);
        const body = profilePreferencesPayload(form);
        execute(() => api('/api/profile', { method: 'PUT', body }), async () => {
          await notifyChange(context.athleteId);
          context.data = await fetchProfile(context.athleteId);
          mount(renderProfile(context.data, context.permissions));
          bindProfile();
          toast?.('Preferências salvas. O calendário usará os dias informados.');
        });
      });
    }
    const settings = node.querySelector('#profile-settings');
    settings?.addEventListener('submit', event => {
      event.preventDefault();
      if (!settings.reportValidity()) return;
      const form = new FormData(settings);
      const body = { runBasis: form.get('runBasis'), bikeBasis: form.get('bikeBasis'), reviewDays: Object.fromEntries(METRICS.map(metric => [metric, Number(form.get(`review-${metric}`))])) };
      execute(() => api(`/api/athletes/${encodeURIComponent(context.athleteId)}/profile`, { method: 'PUT', body }), async () => {
        await notifyChange(context.athleteId);
        context.data = await fetchProfile(context.athleteId);
        mount(renderProfile(context.data, context.permissions));
        bindProfile();
        toast?.('Referências e prazos de reavaliação atualizados.');
      });
    });
  }

  function assessmentFields(draft) {
    const { metric, method } = draft;
    if (method === 'manual' && metric === 'CSS') return input('CSS (min:ss por 100 m)', 'value', draft.value === '' ? '' : formatThresholdPace(draft.value), 'type="text" placeholder="1:45" pattern="[0-9]{1,2}:[0-5][0-9]" required', 'Informe o ritmo crítico de natação avaliado. A referência de corrida é independente.');
    if (method === 'manual' && metric === 'LTP') return input('Ritmo de limiar (min:ss por km)', 'value', draft.value === '' ? '' : formatThresholdPace(draft.value), 'type="text" inputmode="text" pattern="[0-9]{1,2}:[0-5][0-9]" placeholder="4:30" required', 'Use de 2:00 a 30:00 min/km. Registre um limiar avaliado; ele não é convertido automaticamente de VDOT ou velocidade crítica.');
    if (method === 'manual' && metric === 'LTHR') return input('Frequência cardíaca de limiar (bpm)', 'value', draft.value ?? '', 'type="number" min="40" max="230" step="any" required', 'Referência para corrida, musculação e outras atividades. Use a FC de limiar avaliada, e não a frequência cardíaca máxima.');
    if (method === 'manual') return input(`Valor de ${metric}${UNITS[metric] ? ` (${UNITS[metric]})` : ''}`, 'value', draft.value ?? '', 'type="number" min="0.01" step="any" required', 'Informe o valor avaliado; registre abaixo o resultado que justifica o ajuste.');
    if (method === 'race') return `<div class="form-grid">${input('Distância da corrida (m)', 'raceDistanceMeters', draft.raceDistanceMeters ?? 5000, 'type="number" min="1500" max="42195" step="any" required', 'Use de 1.500 m a 42.195 m.')}${input('Tempo da corrida (s)', 'raceTimeSeconds', draft.raceTimeSeconds ?? '', 'type="number" min="1" step="any" required', 'Exemplo: 20 minutos = 1.200 segundos.')}</div><p class="subtle profile-hint">O VDOT é estimado pelo resultado de corrida informado. Ele não representa uma medição direta de VO₂máx.</p>`;
    if (method === 'ftp20') return `<div class="form-grid">${input('Potência média de 20 minutos (W)', 'meanPower20min', draft.meanPower20min ?? '', 'type="number" min="1" step="any" required')}${input('Fator de conversão', 'factor', draft.factor ?? 0.95, 'type="number" min="0.80" max="1" step="0.01" required', 'Padrão: 0,95. Ajustável de 0,80 a 1,00.')}</div><p class="subtle profile-hint">Estimativa inicial: 95% da potência média informada. O fator não garante equivalência individual com a FTP; use ajuste manual quando houver avaliação mais adequada.</p>`;
    return `<p class="subtle">Informe pelo menos dois esforços de durações diferentes. O sistema ajustará a relação ${metric === 'CP' ? 'trabalho–tempo para estimar potência crítica' : 'distância–tempo para estimar velocidade crítica'}.</p><div class="profile-table-wrap"><table class="efforts-table"><caption>Resultados de esforços já realizados</caption><thead><tr><th scope="col">Esforço</th><th scope="col">Duração (s)</th><th scope="col">${metric === 'CP' ? 'Potência média (W)' : 'Distância (m)'}</th><th scope="col">Ação</th></tr></thead><tbody>${draft.efforts.map((effort, index) => `<tr><th scope="row">${index + 1}</th><td><input type="number" name="duration-${index}" value="${esc(effort.durationSeconds ?? '')}" min="1" step="any" aria-label="Duração do esforço ${index + 1} em segundos" required></td><td><input type="number" name="result-${index}" value="${esc(effort[metric === 'CP' ? 'powerWatts' : 'distanceMeters'] ?? '')}" min="1" step="any" aria-label="${metric === 'CP' ? 'Potência média' : 'Distância'} do esforço ${index + 1}" required></td><td><button type="button" class="btn small" data-profile-action="remove-effort" data-index="${index}" ${draft.efforts.length <= 2 ? 'disabled' : ''} aria-label="Remover esforço ${index + 1}">Remover</button></td></tr>`).join('')}</tbody></table></div><button type="button" class="btn small" data-profile-action="add-effort" ${draft.efforts.length >= 8 ? 'disabled' : ''}>Adicionar esforço</button>`;
  }
  function renderAssessment({ preserveDirty = false } = {}) {
    estimated = null;
    const draft = assessmentDraft;
    mount(`${header(`Registrar ${LABELS[draft.metric]}`, context.data.profile.name || 'Avaliação de aptidão')}<form id="assessment-form" data-profile-view="assessment"><div class="dialog-body profile-content"><div id="profile-error" class="error-summary" role="alert"></div>${select('Método da avaliação', 'method', draft.method, METHODS[draft.metric].map(method => [method, METHOD_LABELS[method]]))}<div class="assessment-inputs">${assessmentFields(draft)}</div><div class="form-grid profile-assessment-meta">${input('Data da avaliação', 'assessedAt', draft.assessedAt, `type="date" max="${today()}" required`)}</div>${textArea(draft.method === 'manual' ? 'Justificativa do ajuste manual' : 'Observações da avaliação', 'notes', draft.notes, 'Descreva a prova, teste ou resultado utilizado. O histórico anterior será preservado.')}<div class="assessment-preview" id="assessment-preview" role="status">${draft.method === 'manual' ? 'Confira o valor, a data e a justificativa antes de validar o registro.' : 'Confira os dados e calcule a estimativa antes de registrar.'}</div></div><footer class="dialog-foot"><button type="button" class="btn" data-profile-action="back-profile">Voltar ao perfil</button><div class="button-group"><button type="button" class="btn" data-profile-action="estimate">${draft.method === 'manual' ? 'Validar avaliação' : 'Calcular estimativa'}</button><button type="submit" class="btn primary" id="save-assessment" disabled>Registrar avaliação</button></div></footer></form>`, { preserveDirty });
    const form = dialog().querySelector('#assessment-form');
    if (draft.method === 'manual') form.elements.notes.required = true;
    if (['CSS','LTP'].includes(draft.metric)) {
      const paceInput = form.elements.value;
      const validatePace = () => {
        try { if (paceInput.value.trim()) parseThresholdPace(paceInput.value,draft.metric); paceInput.setCustomValidity(''); }
        catch (error) { paceInput.setCustomValidity(error.message); }
      };
      paceInput.addEventListener('input', validatePace);
      validatePace();
    }
    form.elements.method.addEventListener('change', () => { collectAssessment(); assessmentDraft.method = form.elements.method.value; setDirty(true); renderAssessment({ preserveDirty: true }); });
    form.addEventListener('input', event => {
      if (['assessedAt', 'notes'].includes(event.target.name)) return;
      estimated = null;
      form.querySelector('#save-assessment').disabled = true;
      form.querySelector('#assessment-preview').textContent = draft.method === 'manual' ? 'O valor mudou. Valide novamente antes de registrar.' : 'Os dados mudaram. Calcule novamente antes de registrar.';
    });
    form.querySelectorAll('[data-profile-action]').forEach(button => button.addEventListener('click', async () => {
      if (requestPending) return;
      const action = button.dataset.profileAction;
      if (action === 'back-profile') { if (!canDiscard()) return; mount(renderProfile(context.data, context.permissions)); bindProfile(); return; }
      if (action === 'add-effort' || action === 'remove-effort') {
        collectAssessment();
        if (action === 'add-effort') assessmentDraft.efforts.push({ durationSeconds: '', powerWatts: '', distanceMeters: '' });
        else assessmentDraft.efforts.splice(Number(button.dataset.index), 1);
        setDirty(true);
        renderAssessment({ preserveDirty: true });
        return;
      }
      if (action === 'estimate') {
        if (!form.reportValidity()) return;
        const body = collectAssessment();
        if (body.method === 'manual' && !body.notes.trim()) { showError(new Error('Registre a justificativa do ajuste manual.')); return; }
        await execute(() => api('/api/assessments/estimate', { method: 'POST', body }), result => {
          const estimate = result.estimate || result.assessment || result;
          if (!Number.isFinite(Number(estimate.value))) throw new Error('O servidor não retornou uma estimativa válida.');
          estimated = { body, result: estimate };
          const preview = form.querySelector('#assessment-preview');
          preview.innerHTML = `<strong>${esc(LABELS[body.metric])}: ${metricValueLabel(body.metric, estimate.value)} ${esc(metricUnitLabel(body.metric, estimate.unit))}</strong><p>${body.method === 'manual' ? 'Valor validado.' : 'Resultado calculado.'} Ao registrar, será acrescentada uma avaliação ao histórico.</p>`;
          if (Number.isFinite(estimate.details?.rSquared)) { const p = document.createElement('p'); p.className = 'subtle'; p.textContent = `Ajuste: R² = ${num(estimate.details.rSquared)}; ${body.metric === 'CP' ? 'W′' : 'D′'} = ${num(estimate.details.intercept)} ${estimate.details.interceptUnit || ''}.`; preview.append(p); }
          const warnings = Array.isArray(estimate.details?.warnings) ? estimate.details.warnings : Array.isArray(estimate.warnings) ? estimate.warnings : [];
          for (const warning of warnings) { const p = document.createElement('p'); p.className = 'subtle'; p.textContent = String(warning); preview.append(p); }
        });
        if (estimated && form.isConnected) form.querySelector('#save-assessment').disabled = false;
      }
    }));
    form.addEventListener('submit', event => {
      event.preventDefault();
      if (!estimated || !form.reportValidity()) return;
      const body = collectAssessment();
      if (body.method === 'manual' && !body.notes.trim()) { showError(new Error('Registre a justificativa do ajuste manual.')); return; }
      execute(() => api(`/api/athletes/${encodeURIComponent(context.athleteId)}/assessments`, { method: 'POST', body }), async () => {
        await notifyChange(context.athleteId);
        context.data = await fetchProfile(context.athleteId);
        mount(renderProfile(context.data, context.permissions)); bindProfile();
        toast?.('Avaliação registrada. O histórico anterior foi preservado.');
      });
    });
  }
  function collectAssessment() {
    const form = dialog().querySelector('#assessment-form');
    const draft = assessmentDraft;
    if (!form) return draft;
    const field = name => form.elements.namedItem(name)?.value;
    draft.assessedAt = field('assessedAt') || draft.assessedAt;
    draft.notes = field('notes') ?? draft.notes;
    if (draft.method === 'manual') draft.value = ['CSS','LTP'].includes(draft.metric) ? parseThresholdPace(field('value'),draft.metric) : Number(field('value'));
    else if (draft.method === 'race') { draft.raceDistanceMeters = Number(field('raceDistanceMeters')); draft.raceTimeSeconds = Number(field('raceTimeSeconds')); }
    else if (draft.method === 'ftp20') { draft.meanPower20min = Number(field('meanPower20min')); draft.factor = Number(field('factor')); }
    else draft.efforts = draft.efforts.map((old, index) => ({ durationSeconds: field(`duration-${index}`) === '' ? '' : Number(field(`duration-${index}`)), [draft.metric === 'CP' ? 'powerWatts' : 'distanceMeters']: field(`result-${index}`) === '' ? '' : Number(field(`result-${index}`)) }));
    const body = { metric: draft.metric, method: draft.method, assessedAt: draft.assessedAt, notes: draft.notes };
    if (draft.method === 'manual') body.value = draft.value;
    else if (draft.method === 'race') { body.raceDistanceMeters = draft.raceDistanceMeters; body.raceTimeSeconds = draft.raceTimeSeconds; }
    else if (draft.method === 'ftp20') { body.meanPower20min = draft.meanPower20min; body.factor = draft.factor; }
    else body.efforts = draft.efforts;
    return body;
  }
  async function openAssessment(athleteId, metric) {
    if (requestPending || !METRICS.includes(metric)) return;
    if (!context || context.athleteId !== athleteId || !context.permissions.canManageFitness) { toast?.('Abra o perfil autorizado para registrar uma avaliação.'); return; }
    if (!canDiscard()) return;
    assessmentDraft = { metric, method: METHODS[metric][0], assessedAt: today(), notes: '', value: context.data.metrics?.[metric]?.value ?? '', efforts: [{ durationSeconds: '', distanceMeters: '', powerWatts: '' }, { durationSeconds: '', distanceMeters: '', powerWatts: '' }] };
    renderAssessment();
  }
  return { openProfile, openAssessment, renderProfile, bindProfile };
}
