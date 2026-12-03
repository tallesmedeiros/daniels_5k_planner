const finite = value => typeof value === 'number' && Number.isFinite(value);
const scoreValue = value => finite(value) && value >= 0 && value <= 100 ? value : null;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const number = value => finite(value) ? value.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) : '—';
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const dateLabel = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') ? value.split('-').reverse().join('/') : 'Data não informada';
const todayBr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Fixed presentation classes, never CSS or markup taken from an activity/API.
function band(score) {
  if (score === null) return { key: 'unknown', label: 'Sem dados suficientes' };
  if (score < 40) return { key: 'very-low', label: 'Muito baixa' };
  if (score < 60) return { key: 'low', label: 'Baixa' };
  if (score < 80) return { key: 'moderate', label: 'Moderada' };
  if (score < 90) return { key: 'high', label: 'Alta' };
  return { key: 'very-high', label: 'Muito alta' };
}

export function renderAdherenceBadge(value, { compact = false } = {}) {
  const score = scoreValue(value), range = band(score);
  return `<span class="adherence-badge adherence-${range.key}${compact ? ' adherence-compact' : ''}"><strong>${score === null ? 'Sem nota' : `${number(score)}<small>/100</small>`}</strong><span>${range.label}</span></span>`;
}

function legend() {
  return '<div class="adherence-legend"><div class="adherence-gradient" aria-hidden="true"></div><p>0–39 muito baixa · 40–59 baixa · 60–79 moderada · 80–89 alta · 90–100 muito alta</p></div>';
}

/** One rendering path is shared by athlete and coach. Unknown is never zero. */
export function renderSessionAnalysis(analysis) {
  const result = analysis || {}, score = scoreValue(result.score), coverage = scoreValue(result.coveragePercent);
  const partial = score !== null && result.confidence !== 'complete';
  const components = Array.isArray(result.components) ? result.components : [];
  const warnings = Array.isArray(result.warnings) ? result.warnings : [];
  return `<section class="session-analysis" aria-label="Índice de aderência à prescrição"><div class="adherence-score-header"><div><p class="eyebrow">Análise automática</p><h4>Índice de aderência à prescrição</h4><p>${score === null ? 'A nota estará disponível quando houver atividade associada e dados comparáveis.' : partial ? '<strong>Resultado parcial.</strong> Há partes da prescrição que os dados disponíveis não permitem verificar.' : 'Comparação da atividade associada com a prescrição desta publicação.'}</p></div>${renderAdherenceBadge(score)}</div>
    <div class="adherence-coverage"><strong>Dados avaliáveis: ${coverage === null ? 'não informados' : `${number(coverage)}%`}</strong><span>da prescrição aplicável${partial ? ' · consulte as limitações abaixo' : ''}</span></div>
    ${legend()}<p class="footer-minor">100 indica correspondência completa nos critérios avaliados. Uma nota maior não significa maior esforço: tempo, intensidade e pausas devem corresponder ao que foi prescrito.</p>
    ${components.length ? `<details class="adherence-details"><summary>Entender a nota por critério</summary><div class="adherence-table-scroll"><table><caption>Critérios da análise automática</caption><thead><tr><th scope="col">Critério</th><th scope="col">Nota</th><th scope="col">Dados avaliáveis</th><th scope="col">Observação</th></tr></thead><tbody>${components.map(component => {
      const value = scoreValue(component.score), available = scoreValue(component.coverage);
      return `<tr><th scope="row">${esc(component.label || component.key || 'Critério')}</th><td>${value === null ? 'Não avaliado' : `${number(value)}/100`}</td><td>${available === null ? '—' : `${number(available)}%`}</td><td>${esc(component.reason || (value === null ? 'Dados insuficientes para este critério.' : 'Comparado com a prescrição publicada.'))}</td></tr>`;
    }).join('')}</tbody></table></div></details>` : ''}
    ${warnings.length ? `<ul class="adherence-warnings">${warnings.map(warning => `<li>${esc(warning)}</li>`).join('')}</ul>` : ''}
  </section>`;
}

function statistics(stats = {}, sessions = []) {
  const assessed = sessions.filter(session => scoreValue(session.score) !== null);
  const complete = assessed.filter(session => session.confidence === 'complete').length, partial = assessed.filter(session => session.confidence === 'partial').length;
  const unknown = assessed.length - complete - partial;
  return `<div class="adherence-counts"><span><strong>${count(stats.assessed)} de ${count(stats.expected)}</strong> sessões avaliadas até hoje</span><span><strong>${count(stats.unassessed)}</strong> sem nota</span><span><strong>${complete}</strong> análises completas · <strong>${partial}</strong> parciais${unknown ? ` · <strong>${unknown}</strong> sem classificação` : ''}</span><span><strong>${scoreValue(stats.coveragePercent) === null ? '—' : `${number(stats.coveragePercent)}%`}</strong> de dados avaliáveis nas análises</span></div>`;
}

export function renderAdherenceSummary(data, { period = 'week', date = todayBr(), role = 'coach', loading = false, error = '' } = {}) {
  const monthly = period === 'month', summary = data?.summary || {}, athletes = Array.isArray(data?.athletes) ? data.athletes : [];
  return `<section class="panel adherence-dashboard" id="adherence-dashboard" aria-label="Resumo da aderência à prescrição" aria-busy="${loading}"><div class="section-top"><div><p class="eyebrow">${role === 'coach' ? 'Execução dos atletas' : 'Minha execução'}</p><h2>Aderência à prescrição</h2></div><div class="button-group" aria-label="Período do resumo"><button type="button" class="btn small ${!monthly ? 'primary' : ''}" data-adherence-period="week" aria-pressed="${!monthly}" ${loading ? 'disabled' : ''}>Semanal</button><button type="button" class="btn small ${monthly ? 'primary' : ''}" data-adherence-period="month" aria-pressed="${monthly}" ${loading ? 'disabled' : ''}>Mensal</button></div></div>
    <form id="adherence-filter" class="adherence-filter"><label class="field"><span>Data de referência</span><input name="adherence.date" type="date" value="${esc(date)}" min="2000-01-01" required ${loading ? 'disabled' : ''}></label><button class="btn small" type="submit" ${loading ? 'disabled' : ''}>Atualizar resumo</button></form>
    ${error ? `<div class="notice error" role="alert">${esc(error)} <button type="button" class="inline-link" data-adherence-retry>Tentar novamente</button></div>` : ''}
    ${loading ? '<p role="status">Analisando os registros do período…</p>' : data ? `<div class="adherence-summary-top"><div><h3>${monthly ? 'Mês' : 'Semana'} · ${dateLabel(data.from)} a ${dateLabel(data.to)}</h3><p>Média das notas de cada sessão avaliada${role === 'coach' ? ' no grupo' : ''}.</p>${statistics(summary, athletes.flatMap(athlete => Array.isArray(athlete.sessions) ? athlete.sessions : []))}</div>${renderAdherenceBadge(summary.score)}</div>
      ${legend()}<p class="footer-minor">Cada sessão avaliada tem o mesmo peso na média. Sessões futuras ficam fora do resumo; falta de registro não recebe zero. “Não realizado”, quando informado, recebe zero. Notas parciais devem ser lidas junto à cobertura dos dados.</p>
      ${athletes.length ? `<div class="adherence-athletes">${athletes.map(athlete => `<article class="adherence-athlete"><div class="adherence-athlete-heading"><div><h3>${esc(athlete.name || 'Atleta')}</h3>${statistics(athlete, Array.isArray(athlete.sessions) ? athlete.sessions : [])}</div>${renderAdherenceBadge(athlete.score, { compact: true })}</div>${Array.isArray(athlete.sessions) && athlete.sessions.length ? `<details><summary>Ver ${athlete.sessions.length} sessão(ões) do período</summary><ul class="adherence-session-list">${athlete.sessions.map(session => `<li><div><time>${dateLabel(session.date)}</time><strong>${esc(session.name || 'Treino prescrito')}</strong><small>Dados avaliáveis: ${scoreValue(session.coveragePercent) === null ? '—' : `${number(session.coveragePercent)}%`}</small>${scoreValue(session.score) !== null ? `<small class="${session.confidence === 'partial' ? 'adherence-partial' : ''}">${session.confidence === 'partial' ? 'Análise parcial' : session.confidence === 'complete' ? 'Análise completa' : 'Classificação da análise não informada'}</small>` : ''}${session.historicalEvidence ? `<small class="adherence-evidence">Prescrição analisada: publicação ${esc(session.publicationVersion)}. A nota pertence à prescrição original, anterior à republicação.</small>` : ''}</div>${renderAdherenceBadge(session.score, { compact: true })}<button type="button" class="btn small" data-adherence-open-plan="${esc(session.planId)}" data-adherence-session="${esc(session.sessionId)}" ${session.publicationVersion ? `data-adherence-publication="${esc(session.publicationVersion)}"` : ''}>Ver análise</button></li>`).join('')}</ul></details>` : '<p class="subtle">Nenhuma sessão publicada até hoje neste período.</p>'}</article>`).join('')}</div>` : '<p class="subtle">Nenhum atleta com sessões disponíveis neste período.</p>'}` : !error ? '<p role="status">Carregando o resumo…</p>' : ''}
  </section>`;
}

export function createAdherenceUI({ api, onRender = () => {}, onOpenSession = async () => {} }) {
  let data = null, period = 'week', date = todayBr(), role = 'coach', loading = false, error = '', generation = 0;
  function reset() { generation++; data = null; period = 'week'; date = todayBr(); role = 'coach'; loading = false; error = ''; }
  async function refresh({ render = true, role: nextRole = role } = {}) {
    role = nextRole; const ticket = ++generation; loading = true; error = ''; data = null;
    if (render) onRender();
    try {
      const response = await api(`/api/adherence/summary?period=${period}&date=${encodeURIComponent(date)}`);
      if (ticket !== generation) return false;
      data = response; return true;
    } catch (cause) {
      if (ticket !== generation) return false;
      error = cause?.message || 'Não foi possível carregar o resumo de aderência.'; return false;
    } finally { if (ticket === generation) { loading = false; if (render) onRender(); } }
  }
  function render() { return renderAdherenceSummary(data, { period, date, role, loading, error }); }
  function bind(root) {
    const panel = root.querySelector('#adherence-dashboard'); if (!panel) return;
    panel.querySelector('#adherence-filter')?.addEventListener('submit', async event => {
      event.preventDefault(); if (loading) return;
      const value = panel.querySelector('[name="adherence.date"]')?.value;
      const parsed = typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00Z`) : null;
      if (!parsed || !Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== value || value < '2000-01-01') { error = 'Informe uma data de referência válida.'; onRender(); return; }
      date = value; await refresh();
    });
    panel.addEventListener('click', async event => {
      const button = event.target.closest('[data-adherence-period],[data-adherence-retry],[data-adherence-open-plan]');
      if (!button || button.disabled || loading) return;
      if (button.dataset.adherencePeriod) { period = button.dataset.adherencePeriod === 'month' ? 'month' : 'week'; await refresh(); }
      else if (button.dataset.adherenceOpenPlan) {
        await onOpenSession(button.dataset.adherenceOpenPlan, { sessionId: button.dataset.adherenceSession, ...(Number.isSafeInteger(Number(button.dataset.adherencePublication)) && Number(button.dataset.adherencePublication) > 0 ? { publicationVersion: Number(button.dataset.adherencePublication) } : {}) });
      } else await refresh();
    });
  }
  return { reset, refresh, render, bind };
}
