/**
 * intervals.icu in the interface:
 * - the athlete's connection card (home panel);
 * - the history panel (Carga e evolução), shown to the athlete and, with the
 *   athlete's consent, to the coach.
 * Every number comes from the API; this module only formats and draws.
 */
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const finite = value => typeof value === 'number' && Number.isFinite(value);
const num = (value, digits = 1) => (finite(value) ? value.toLocaleString('pt-BR', { maximumFractionDigits: digits }) : '—');
const signed = value => (finite(value) ? (value > 0 ? '+' : '') + num(value) : '—');
const dateLabel = date => (/^\d{4}-\d{2}-\d{2}$/.test(String(date)) ? new Date(date + 'T12:00:00Z').toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '—');
const shortDate = date => (/^\d{4}-\d{2}-\d{2}$/.test(String(date)) ? new Date(date + 'T12:00:00Z').toLocaleDateString('pt-BR', { timeZone: 'UTC', day: '2-digit', month: '2-digit' }) : '');
const dateTime = value => (value && Number.isFinite(new Date(value).valueOf()) ? new Date(value).toLocaleString('pt-BR') : 'Ainda não realizada');

const MONTH_LABELS = { 1: '1 mês', 3: '3 meses', 6: '6 meses', 12: '12 meses', 24: '24 meses' };
const PERIODS = [[90, '90 dias'], [180, '6 meses'], [365, '12 meses'], [730, '24 meses']];
export const LOAD_SERIES = {
  ctl: { label: 'CTL · condicionamento', color: '#3279c6' },
  atl: { label: 'ATL · fadiga', color: '#9054bd' },
  form: { label: 'TSB · forma (CTL − ATL)', color: '#b77a18' },
};
export const WELLNESS_SERIES = {
  hrv: { label: 'VFC (rMSSD, ms)', color: '#2f8f6b' },
  restingHR: { label: 'FC de repouso (bpm)', color: '#c0483f' },
};

export function safeIntervalsAuthorizationUrl(value) {
  try {
    const url = new URL(value);
    return url.origin === 'https://intervals.icu' && url.pathname === '/oauth/authorize' && !url.username && !url.password && !url.hash ? url.href : null;
  } catch {
    return null;
  }
}

export function intervalsCallbackNotice(provider, result) {
  if (provider !== 'intervals') return '';
  return {
    connected: 'intervals.icu conectado. A importação do seu histórico começou e leva alguns instantes.',
    import_pending: 'intervals.icu conectado, mas a importação não terminou. Use Importar novidades para tentar de novo.',
    in_use: 'Esta conta do intervals.icu já está conectada a outro atleta do Cadencia.',
    denied: 'Você não autorizou a conexão com o intervals.icu.',
    error: 'Não foi possível concluir a conexão com o intervals.icu. Tente novamente.',
  }[result] || '';
}

// ---- Connection card ---------------------------------------------------------

function badge(status) {
  if (!status?.available && !status?.connected) return 'Indisponível nesta instalação';
  if (status.connected) return 'Conectado';
  if (status.status === 'reauthorize') return 'Autorize novamente';
  return 'Não conectado';
}

function monthsSelect(name, status, value) {
  const options = Array.isArray(status?.historyMonths) ? status.historyMonths : [1, 3, 6, 12, 24];
  const selected = value ?? status?.defaultMonths ?? 12;
  return `<select id="intervals-${name}" name="${name}">${options.map(m => `<option value="${m}" ${m === selected ? 'selected' : ''}>${MONTH_LABELS[m] || m + ' meses'}</option>`).join('')}</select>`;
}

const listLabel = items => (items.length > 1 ? items.slice(0, -1).join(', ') + ' e ' + items.at(-1) : items[0] || '');
const SCOPE_LABELS = { ACTIVITY: 'atividades', WELLNESS: 'bem-estar', SETTINGS: 'limiares', CALENDAR: 'calendário' };
const PART_LABELS = { activities: 'atividades concluídas', wellness: 'bem-estar (wellness)', settings: 'limiares e configurações de atleta' };
const STRAVA_NOTE = 'Atividades que chegam ao intervals.icu pelo Strava não são repassadas pela API dele. Para o Cadencia receber seus treinos completos, conecte o relógio ou o aplicativo do dispositivo (Garmin, Polar, Coros, Suunto, Wahoo…) diretamente no intervals.icu.';

/** What the athlete authorizes, before going to intervals.icu (API terms: purpose, data, retention, revocation). */
function transparency(status) {
  const privacy = status?.privacy || {};
  const link = privacy.url ? `<a href="${esc(privacy.url)}" target="_blank" rel="noopener noreferrer">aviso de privacidade</a>` : '';
  const contact = privacy.contact ? `<a href="mailto:${esc(privacy.contact)}">${esc(privacy.contact)}</a>` : '';
  return `<div class="intervals-transparency">
    <p>Ao conectar, você autoriza o Cadencia a acessar, na sua conta do intervals.icu, suas atividades concluídas, dados de bem-estar (wellness) e configurações de atleta. Usamos esses dados apenas para o seu treinador acompanhar sua evolução dentro do Cadencia. Não pedimos sua senha nem sua chave pessoal de API: a autorização é feita na página do intervals.icu e você pode revogá-la a qualquer momento, aqui no Cadencia ou no intervals.icu. Ao revogar, paramos de acessar sua conta imediatamente. A conexão não tem custo.</p>
    <p>${link ? `Detalhes de retenção e exclusão estão no nosso ${link}.` : 'O aviso de privacidade desta instalação ainda não foi publicado pelo responsável.'} ${contact ? `Dúvidas ou pedidos sobre seus dados: ${contact}.` : ''}</p>
    <p class="footer-minor">${esc(STRAVA_NOTE)}</p>
  </div>`;
}

function connectForm(status, inactive, { again = false } = {}) {
  return `${transparency(status)}<form class="intervals-connect" data-intervals-connect>
    <div class="field"><label for="intervals-months">Histórico a importar</label>${monthsSelect('months', status)}<small>Você pode importar um período maior depois.</small></div>
    <label class="check-label"><input type="checkbox" name="consent" required ${inactive ? 'disabled' : ''}> Autorizo o Cadencia a ler e armazenar meu histórico de carga e bem-estar do intervals.icu.</label>
    <label class="check-label"><input type="checkbox" name="shareWithCoach" ${status.shareWithCoach ? 'checked' : ''} ${inactive ? 'disabled' : ''}> Permito que meu treinador vinculado consulte esse histórico. <small>Opcional; você pode mudar depois.</small></label>
    <button class="btn primary" type="submit" ${inactive ? 'disabled' : ''}>${again ? 'Reconectar intervals.icu' : 'Conectar intervals.icu'}</button>
    <p class="subtle intervals-oauth-note">Você entra na sua conta do intervals.icu e escolhe o que autorizar. O Cadencia nunca pede sua senha nem sua chave de API.</p>
  </form>`;
}

/** Thresholds read from the athlete's intervals.icu sport settings. */
const SPORT_NAMES = { run: 'Corrida', bike: 'Ciclismo', swim: 'Natação', other: 'Outros' };
const paceLabel = (seconds, swim) => {
  const value = swim ? seconds / 10 : seconds;
  return `${Math.floor(value / 60)}:${String(Math.round(value % 60)).padStart(2, '0')} ${swim ? '/100 m' : '/km'}`;
};
export function renderSportSettings(list) {
  if (!Array.isArray(list) || !list.length) return '';
  const rows = list.map(item => {
    const parts = [
      finite(item.ftp) ? `FTP ${num(item.ftp, 0)} W` : '',
      finite(item.lthr) ? `FC de limiar ${num(item.lthr, 0)} bpm` : '',
      finite(item.thresholdPace) ? `ritmo de limiar ${paceLabel(item.thresholdPace, item.sport === 'swim')}` : '',
      finite(item.maxHr) ? `FC máxima ${num(item.maxHr, 0)} bpm` : '',
    ].filter(Boolean);
    return `<li><strong>${esc(SPORT_NAMES[item.sport] || 'Outros')}</strong>${item.types?.length ? ` <small>(${esc(item.types.join(', '))})</small>` : ''}: ${esc(parts.join(' · '))}</li>`;
  }).join('');
  return `<div class="intervals-settings"><h3>Limiares no intervals.icu</h3><ul>${rows}</ul><p class="footer-minor">Valores configurados pelo atleta no intervals.icu, mostrados como referência. As zonas do Cadencia usam as avaliações registradas aqui.</p></div>`;
}

function connectedDetails(status, inactive, confirming) {
  const counts = status.counts || {};
  const scopes = Array.isArray(status.scopes) && status.scopes.length
    ? listLabel(status.scopes.map(scope => SCOPE_LABELS[scope.split(':')[0]] || scope)) : 'atividades e bem-estar';
  const missing = Array.isArray(status.missingParts) ? status.missingParts : [];
  return `${status.syncPending ? '<p class="notice info" role="status">Importação em andamento. Os dados aparecem aqui assim que ela terminar.</p>' : ''}
    ${missing.length ? `<div class="notice warning intervals-partial"><p>Você não autorizou a leitura de ${esc(listLabel(missing.map(part => PART_LABELS[part] || part)))}; essa parte não será importada.</p>
      <button class="btn small" type="button" data-intervals-action="reauthorize" ${inactive ? 'disabled' : ''}>Revisar permissões no intervals.icu</button></div>` : ''}
    <dl class="intervals-facts">
      ${status.athleteName ? `<div><dt>Conta</dt><dd>${esc(status.athleteName)}</dd></div>` : ''}
      <div><dt>Conectado em</dt><dd>${esc(dateTime(status.connectedAt))}</dd></div>
      <div><dt>Acesso autorizado</dt><dd>Leitura de ${esc(scopes)}</dd></div>
      <div><dt>Período importado</dt><dd>${status.historyFrom ? `${dateLabel(status.historyFrom)} a ${dateLabel(status.historyTo)}` : 'Nenhum ainda'}</dd></div>
      <div><dt>Dias com bem-estar</dt><dd>${num(counts.wellnessDays, 0)}</dd></div>
      <div><dt>Atividades</dt><dd>${num(counts.activities, 0)}</dd></div>
      <div><dt>Última sincronização</dt><dd>${esc(dateTime(status.lastSyncAt))}</dd></div>
    </dl>
    ${renderSportSettings(status.sportSettings)}
    <label class="check-label"><input type="checkbox" data-intervals-share ${status.shareWithCoach ? 'checked' : ''} ${inactive ? 'disabled' : ''}> Permito que meu treinador vinculado consulte esse histórico.</label>
    <div class="intervals-actions">
      <button class="btn small primary" type="button" data-intervals-action="sync" ${inactive ? 'disabled' : ''}>Sincronizar agora</button>
      <span class="intervals-reimport"><label for="intervals-reimport" class="visually-hidden">Período para reimportar</label>${monthsSelect('reimport', status)}<button class="btn small" type="button" data-intervals-action="reimport" ${inactive ? 'disabled' : ''}>Reimportar período</button></span>
      <button class="btn small" type="button" data-intervals-action="history" ${inactive ? 'disabled' : ''}>Ver histórico</button>
      ${disconnectControls(inactive, confirming)}
    </div>
    <p class="footer-minor">${esc(STRAVA_NOTE)}</p>`;
}

function disconnectControls(inactive, confirming) {
  if (!confirming) return `<button class="btn small danger" type="button" data-intervals-action="disconnect" ${inactive ? 'disabled' : ''}>Desconectar</button>`;
  return `<div class="intervals-confirm" role="alert"><p>O Cadencia deixa de acessar sua conta do intervals.icu e pede a revogação lá. Escolha o que fazer com o histórico já importado. Uma condição inicial já aplicada continua salva.</p>
    <button class="btn small" type="button" data-intervals-action="confirm-disconnect" ${inactive ? 'disabled' : ''}>Desconectar e manter o histórico</button>
    <button class="btn small danger" type="button" data-intervals-action="confirm-disconnect-remove" ${inactive ? 'disabled' : ''}>Desconectar e remover o histórico</button>
    <button class="btn small" type="button" data-intervals-action="cancel-disconnect" ${inactive ? 'disabled' : ''}>Cancelar</button></div>`;
}

/** History kept after disconnecting: still the athlete's, removable at any time. */
function retainedHistory(status, inactive) {
  const counts = status.counts || {};
  if (!(counts.wellnessDays > 0 || counts.activities > 0)) return '';
  return `<div class="intervals-retained"><h3>Histórico mantido</h3>
    <p>O Cadencia não acessa mais sua conta, mas guarda o que já foi importado: ${num(counts.wellnessDays, 0)} dias de bem-estar e ${num(counts.activities, 0)} atividades${status.historyFrom ? `, de ${dateLabel(status.historyFrom)} a ${dateLabel(status.historyTo)}` : ''}.</p>
    <label class="check-label"><input type="checkbox" data-intervals-share ${status.shareWithCoach ? 'checked' : ''} ${inactive ? 'disabled' : ''}> Permito que meu treinador vinculado consulte esse histórico.</label>
    <div class="intervals-actions"><button class="btn small" type="button" data-intervals-action="history" ${inactive ? 'disabled' : ''}>Ver histórico</button>
    <button class="btn small danger" type="button" data-intervals-action="remove-history" ${inactive ? 'disabled' : ''}>Remover histórico importado</button></div></div>`;
}

export function renderIntervalsCard(status, { role = null, loading = false, busy = false, error = '', notice = '', confirming = false } = {}) {
  if (role !== 'athlete') return '';
  const inactive = loading || busy;
  let body;
  if (!status) body = loading ? '<p class="subtle">Consultando a conexão…</p>' : '';
  else if (status.connected) body = connectedDetails(status, inactive, confirming);
  else if (status.status === 'reauthorize') body = `<p class="notice error">${esc(status.lastError || 'A autorização foi revogada no intervals.icu.')} Seu histórico continua salvo no Cadencia; autorize de novo para retomar a importação.</p>${status.available ? connectForm(status, inactive, { again: true }) : ''}<div class="intervals-actions">${disconnectControls(inactive, confirming)}</div>`;
  else if (!status.available) body = retainedHistory(status, inactive) + '<p class="subtle">O responsável pela instalação ainda não habilitou o intervals.icu. Quando a conexão for ligada no servidor, o botão para conectar sua conta aparece aqui.</p><p class="subtle">Para quem administra: registre o Cadencia como aplicativo OAuth em intervals.icu/oauth/apply e defina <code>INTERVALS_ENABLED=true</code>, <code>INTERVALS_CLIENT_ID</code>, <code>INTERVALS_CLIENT_SECRET</code> e <code>INTERVALS_TOKEN_KEY</code>. Os passos estão em <code>docs/INTERVALS.md</code>.</p>' + (status.setupProblem ? `<p class="subtle">Configuração pendente: ${esc(status.setupProblem)}</p>` : '');
  else body = connectForm(status, inactive) + retainedHistory(status, inactive);
  return `<section id="intervals-panel" class="panel intervals-panel" aria-label="intervals.icu" aria-busy="${inactive}">
    <div class="section-top"><div><p class="eyebrow">Histórico de treinamento</p><h2>intervals.icu</h2></div><span class="badge">${badge(status)}</span></div>
    <p>Traga do intervals.icu seu histórico de carga (CTL, ATL, TSB e rampa) e de bem-estar (VFC, FC de repouso e sono). O Cadencia só lê esses dados; nada é enviado de volta.</p>
    ${notice ? `<p class="notice info" role="status">${esc(notice)}</p>` : ''}${error ? `<p class="notice error" role="alert">${esc(error)}</p>` : ''}
    ${status?.connected && status.lastError ? `<p class="notice error">${esc(status.lastError)}</p>` : ''}
    ${body}
  </section>`;
}

// ---- History panel -------------------------------------------------------------

/** Line chart with gaps where a value is missing; y-range adapts to the shown series. */
export function lineChart(days, series, { height = 240, label, zeroLine = false } = {}) {
  const keys = Object.keys(series);
  const values = days.flatMap(d => keys.map(k => d[k]).filter(finite));
  if (!values.length) return '<p class="empty-state">Sem valores neste período.</p>';
  const W = 980, H = height, L = 48, R = 16, T = 16, B = 30, pw = W - L - R, ph = H - T - B;
  let low = Math.min(...values), high = Math.max(...values);
  if (zeroLine) { low = Math.min(0, low); high = Math.max(0, high); }
  const pad = Math.max(1, (high - low) * 0.1);
  low -= pad; high += pad;
  const x = i => L + (days.length === 1 ? pw / 2 : (i / (days.length - 1)) * pw);
  const y = v => T + ((high - v) / (high - low)) * ph;
  const paths = keys.map(key => {
    const parts = [];
    let open = false;
    days.forEach((d, i) => {
      if (!finite(d[key])) { open = false; return; }
      parts.push(`${open ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`);
      open = true;
    });
    return `<path d="${parts.join('')}" fill="none" stroke="${series[key].color}" stroke-width="2.2" stroke-linejoin="round"/>`;
  }).join('');
  const ticks = Array.from({ length: 4 }, (_, i) => low + ((high - low) * i) / 3);
  const dateTicks = [...new Set([0, Math.floor((days.length - 1) / 3), Math.floor(((days.length - 1) * 2) / 3), days.length - 1])];
  return `<svg class="intervals-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
    ${ticks.map(t => `<line x1="${L}" x2="${W - R}" y1="${y(t).toFixed(1)}" y2="${y(t).toFixed(1)}" stroke="#e6e1d6"/><text x="${L - 6}" y="${(y(t) + 4).toFixed(1)}" text-anchor="end" font-size="12" fill="#6b6457">${num(t, 0)}</text>`).join('')}
    ${zeroLine && low < 0 && high > 0 ? `<line x1="${L}" x2="${W - R}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="#a69f91" stroke-dasharray="4 4"/>` : ''}
    ${dateTicks.map(i => `<text x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="12" fill="#6b6457">${shortDate(days[i].date)}</text>`).join('')}
    ${paths}
  </svg><ul class="intervals-legend">${keys.map(k => `<li><span style="background:${series[k].color}" aria-hidden="true"></span>${esc(series[k].label)}</li>`).join('')}</ul>`;
}

function tile(label, value, detail = '') {
  return `<div class="intervals-tile"><span>${esc(label)}</span><strong>${value}</strong>${detail ? `<small>${detail}</small>` : ''}</div>`;
}

function summaryTiles(summary) {
  const latest = summary?.latest;
  return `<div class="intervals-tiles">
    ${tile('CTL', num(latest?.ctl), latest ? `em ${dateLabel(latest.date)}` : 'sem dado')}
    ${tile('ATL', num(latest?.atl))}
    ${tile('TSB (CTL − ATL)', signed(latest?.form))}
    ${tile('Rampa de CTL', signed(latest?.rampRate), 'por semana')}
    ${tile('VFC · 7 dias', num(summary?.hrv7), `60 dias: ${num(summary?.hrv60)} ms`)}
    ${tile('FC de repouso · 7 dias', num(summary?.restingHR7, 0), `60 dias: ${num(summary?.restingHR60, 0)} bpm`)}
    ${tile('Sono · média de 7 dias', finite(summary?.sleep7) ? num(summary.sleep7) + ' h' : '—')}
    ${tile('Carga · 7 e 28 dias', `${num(summary?.load7, 0)} · ${num(summary?.load28, 0)}`, 'soma da carga do intervals.icu')}
  </div>`;
}

function baselineBlock(history, busy) {
  const suggestion = history.baselineSuggestion, current = history.currentBaseline;
  const currentText = current
    ? `<p>Condição inicial atual do Cadencia: CTL ${num(current.ctl)} e ATL ${num(current.atl)} no fim de ${dateLabel(current.date)}${current.source === 'intervals.icu' ? ' (do intervals.icu)' : ''}.</p>`
    : '<p>O Cadencia ainda não tem condição inicial: sem ela, CTL e ATL começam em zero antes da primeira atividade registrada aqui.</p>';
  if (!suggestion) return `<div class="intervals-baseline">${currentText}</div>`;
  if (current && current.date === suggestion.date && current.ctl === suggestion.ctl && current.atl === suggestion.atl)
    return `<div class="intervals-baseline"><h3>Continuar a curva no Cadencia</h3>${currentText}<p>A condição inicial já usa o dia mais adequado do histórico importado.</p></div>`;
  const why = suggestion.reason === 'before-first-activity' ? 'é o dia anterior à primeira atividade registrada no Cadencia' : 'é o dia mais recente com CTL e ATL importados';
  const action = history.canApplyBaseline
    ? `<button class="btn small primary" type="button" data-intervals-action="baseline" data-date="${esc(suggestion.date)}" ${busy ? 'disabled' : ''}>Usar como condição inicial</button>`
    : '<p class="subtle">A condição inicial é definida pelo treinador.</p>';
  return `<div class="intervals-baseline"><h3>Continuar a curva no Cadencia</h3>${currentText}
    <p>Sugestão: CTL ${num(suggestion.ctl)} e ATL ${num(suggestion.atl)} no fim de ${dateLabel(suggestion.date)}, que ${why}. Assim o Cadencia continua a curva a partir do histórico do intervals.icu, em vez de partir de zero.</p>${action}</div>`;
}

function dailyTable(days) {
  const rows = days.slice(-21).reverse();
  return `<details class="intervals-table"><summary>Ver os últimos 21 dias em tabela</summary><div class="load-table-wrap"><table>
    <thead><tr><th scope="col">Data</th><th scope="col">Carga</th><th scope="col">CTL</th><th scope="col">ATL</th><th scope="col">TSB</th><th scope="col">VFC</th><th scope="col">FC rep.</th><th scope="col">Sono (h)</th></tr></thead>
    <tbody>${rows.map(d => `<tr><th scope="row">${dateLabel(d.date)}</th><td>${d.activitiesWithoutLoad ? num(d.load, 0) + '*' : num(d.load, 0)}</td><td>${num(d.ctl)}</td><td>${num(d.atl)}</td><td>${signed(d.form)}</td><td>${num(d.hrv)}</td><td>${num(d.restingHR, 0)}</td><td>${num(d.sleepHours)}</td></tr>`).join('')}</tbody>
  </table></div><p class="footer-minor">* Dia com atividade sem carga informada pelo intervals.icu (por exemplo, atividades recebidas do Strava, que a API do intervals.icu não repassa).</p></details>`;
}

export function renderIntervalsHistory(history, { loading = false, error = '', busy = false, notice = '', days = 180 } = {}) {
  const head = `<div class="section-top"><div><p class="eyebrow">Histórico importado</p><h2>intervals.icu</h2></div>
    <div class="field compact"><label for="intervals-period">Período</label><select id="intervals-period" data-intervals-period ${loading ? 'disabled' : ''}>${PERIODS.map(([value, text]) => `<option value="${value}" ${value === days ? 'selected' : ''}>${text}</option>`).join('')}</select></div></div>`;
  const wrap = content => `<section id="intervals-history" class="panel intervals-history" aria-busy="${loading || busy}">${head}${notice ? `<p class="notice info" role="status">${esc(notice)}</p>` : ''}${error ? `<p class="notice error" role="alert">${esc(error)}</p>` : ''}${content}</section>`;
  if (!history) return loading ? wrap('<p class="subtle">Carregando o histórico…</p>') : error ? wrap('') : '';
  if (!history.shared) return wrap(`<p class="subtle">${history.connected ? 'O atleta conectou o intervals.icu, mas não autorizou o compartilhamento com o treinador.'
    : history.status === 'reauthorize' ? 'A autorização do atleta no intervals.icu foi revogada; ele precisa reconectar a conta.' : 'O atleta ainda não conectou o intervals.icu.'}</p>`);
  // Connection facts first, so "no data" is never mistaken for "not granted" or "sync failing".
  const parts = history.parts || null, who = history.own ? 'Você' : 'O atleta';
  const missing = parts ? Object.keys(parts).filter(part => !parts[part]) : [];
  const facts = [
    history.status === 'reauthorize' ? `<p class="notice error">A autorização no intervals.icu foi revogada. ${history.own ? 'Reconecte a conta' : 'O atleta precisa reconectar a conta'} para retomar a sincronização; os dados abaixo vão até a última importação.</p>` : '',
    history.status === 'disconnected' ? `<p class="notice info">${who} desconectou o intervals.icu. Os dados abaixo foram importados antes da desconexão.</p>` : '',
    missing.length ? `<p class="notice info">${who} não autorizou a leitura de ${esc(listLabel(missing.map(part => PART_LABELS[part] || part)))}; essa parte não é sincronizada.</p>` : '',
    history.syncError ? '<p class="notice error">A última sincronização com o intervals.icu falhou. Uma nova tentativa é feita automaticamente.</p>' : '',
  ].join('');
  if (!history.days?.some(d => finite(d.ctl) || finite(d.hrv) || finite(d.load) && d.load > 0)) {
    const nothingGranted = parts && !parts.activities && !parts.wellness;
    return wrap(facts + `<p class="subtle">${nothingGranted ? `${who} não autorizou atividades nem bem-estar; não há o que sincronizar.`
      : history.own ? (history.connected ? 'Nenhum dado importado neste período. Use Sincronizar agora em Integrações ou escolha um período maior.' : 'Conecte o intervals.icu em Integrações para trazer seu histórico.')
      : 'Sem atividades nem dados de bem-estar importados neste período.'}</p>`);
  }
  // The chart starts at the first day with any imported value, not at the period start.
  const first = history.days.findIndex(d => finite(d.ctl) || finite(d.hrv) || finite(d.restingHR));
  const shown = first > 0 ? history.days.slice(first) : history.days;
  return wrap(facts + `<p class="subtle">${history.lastSyncAt ? `Importado em ${esc(dateTime(history.lastSyncAt))}. ` : ''}Valores calculados pelo intervals.icu com o modelo de carga e as constantes de tempo configurados na conta do atleta.</p>
    ${summaryTiles(history.summary)}
    <h3>Carga, condicionamento e forma</h3>${lineChart(shown, LOAD_SERIES, { label: 'CTL, ATL e TSB diários importados do intervals.icu', zeroLine: true })}
    <h3>Bem-estar</h3>${lineChart(shown, WELLNESS_SERIES, { height: 200, label: 'VFC e FC de repouso diárias importadas do intervals.icu' })}
    ${renderSportSettings(history.sportSettings)}
    ${baselineBlock(history, busy)}
    ${dailyTable(history.days)}
    <p class="footer-minor">Estes valores não são somados às cargas registradas no Cadencia. O TSB mostrado aqui é CTL − ATL do mesmo dia. No gráfico do Cadencia, o TSB de um dia usa CTL e ATL do fim do dia anterior.</p>`);
}

// ---- Controller --------------------------------------------------------------

const POLL_MS = 4000, MAX_POLLS = 30;

export function createIntervalsUI({ api, onRender = () => {}, onOpenHistory = () => {}, onBaselineApplied = async () => {}, navigate = url => globalThis.location.assign(url) }) {
  let role = null, status = null, loading = false, busy = false, error = '', notice = '', confirming = false, epoch = 0, polls = 0, pollTimer = null;
  const history = { athleteId: null, data: null, loading: false, error: '', busy: false, notice: '', days: 180, ticket: 0 };

  /** While an import job runs, the card refreshes itself a limited number of times. */
  function schedulePoll() {
    clearTimeout(pollTimer); pollTimer = null;
    if (!status?.syncPending || polls >= MAX_POLLS) return;
    polls++;
    pollTimer = setTimeout(() => { void refresh().then(ok => { if (ok && !status?.syncPending) history.data = null; }); }, POLL_MS);
  }

  function reset() {
    clearTimeout(pollTimer); pollTimer = null; polls = 0;
    epoch++;
    role = null; status = null; loading = false; busy = false; error = ''; notice = ''; confirming = false;
    Object.assign(history, { athleteId: null, data: null, loading: false, error: '', busy: false, notice: '', days: 180, ticket: history.ticket + 1 });
  }
  function setCallback(provider, result) {
    const message = intervalsCallbackNotice(provider, result);
    if (message) notice = message;
  }

  async function refresh({ render = true, role: nextRole = role } = {}) {
    if (nextRole !== 'athlete') { role = nextRole; status = null; return false; }
    role = nextRole;
    const session = epoch;
    loading = true;
    if (render) onRender();
    try {
      const result = await api('/api/integrations/intervals');
      if (session !== epoch) return false;
      status = result; error = '';
      if (!status.syncPending) polls = 0;
      schedulePoll();
      return true;
    } catch (cause) {
      if (session === epoch) error = cause?.message || 'Não foi possível consultar o intervals.icu.';
      return false;
    } finally {
      if (session === epoch) { loading = false; if (render) onRender(); }
    }
  }

  async function act(work) {
    if (busy || loading) return;
    const session = epoch;
    busy = true; error = ''; onRender();
    try {
      const message = await work();
      if (session !== epoch) return;
      if (message) notice = message;
      history.data = null; // forces the history panel to reload
    } catch (cause) {
      if (session === epoch) error = cause?.message || 'Não foi possível concluir a operação.';
    } finally {
      if (session === epoch) { busy = false; onRender(); }
    }
  }

  const importMessage = result => (result?.imported
    ? `Importação concluída: ${result.imported.wellnessDays} dias de bem-estar e ${result.imported.activities} atividades entre ${dateLabel(result.imported.from)} e ${dateLabel(result.imported.to)}.`
    : '');

  function bind(root) {
    const panel = root?.querySelector?.('#intervals-panel');
    if (!panel || role !== 'athlete') return;
    panel.querySelector('[data-intervals-connect]')?.addEventListener('submit', event => {
      event.preventDefault();
      const form = event.currentTarget;
      if (form.elements.consent?.checked !== true) { error = 'Confirme a autorização para importar seu histórico.'; onRender(); return; }
      const body = { consent: true, shareWithCoach: form.elements.shareWithCoach?.checked === true, months: Number(form.elements.months?.value) };
      void act(async () => {
        const result = await api('/api/integrations/intervals/connect', { method: 'POST', body });
        const url = safeIntervalsAuthorizationUrl(result.authorizationUrl);
        if (!url) throw Error('O servidor não retornou um endereço válido de autorização.');
        navigate(url);
        return '';
      });
    });
    panel.querySelector('[data-intervals-share]')?.addEventListener('change', event => {
      const shareWithCoach = event.target.checked === true;
      void act(async () => {
        status = await api('/api/integrations/intervals', { method: 'PATCH', body: { shareWithCoach } });
        return shareWithCoach ? 'Seu treinador vinculado pode consultar o histórico do intervals.icu.' : 'O histórico do intervals.icu deixou de ser compartilhado com o treinador.';
      });
    });
    panel.addEventListener('click', event => {
      const button = event.target.closest('[data-intervals-action]');
      if (!button || button.disabled) return;
      const action = button.dataset.intervalsAction;
      if (action === 'history') { onOpenHistory(); return; }
      if (action === 'disconnect') { confirming = true; onRender(); return; }
      if (action === 'cancel-disconnect') { confirming = false; onRender(); return; }
      if (action === 'reauthorize') {
        void act(async () => {
          const result = await api('/api/integrations/intervals/connect', { method: 'POST', body: { consent: true, shareWithCoach: status?.shareWithCoach === true, months: 1 } });
          const url = safeIntervalsAuthorizationUrl(result.authorizationUrl);
          if (!url) throw Error('O servidor não retornou um endereço válido de autorização.');
          navigate(url);
          return '';
        });
      }
      if (action === 'remove-history') {
        void act(async () => {
          const result = await api('/api/integrations/intervals/history', { method: 'DELETE' });
          status = result;
          return result.message;
        });
      }
      if (action === 'confirm-disconnect' || action === 'confirm-disconnect-remove') {
        const remove = action === 'confirm-disconnect-remove';
        void act(async () => {
          const result = await api('/api/integrations/intervals' + (remove ? '?removeHistory=true' : ''), { method: 'DELETE' });
          confirming = false;
          await refresh({ render: false });
          return result.message;
        });
      }
      if (action === 'sync' || action === 'reimport') {
        const months = action === 'reimport' ? Number(panel.querySelector('[name="reimport"]')?.value) : undefined;
        void act(async () => {
          const result = await api('/api/integrations/intervals/sync', { method: 'POST', body: months ? { months } : {} });
          status = result;
          return importMessage(result);
        });
      }
    });
  }

  // History: requested by whichever screen shows an athlete's load.
  async function loadHistory(athleteId, { render = true } = {}) {
    const ticket = ++history.ticket;
    history.athleteId = athleteId; history.loading = true; history.error = '';
    if (render) onRender();
    try {
      const result = await api(`/api/athletes/${encodeURIComponent(athleteId)}/intervals?days=${history.days}`);
      if (ticket !== history.ticket) return;
      history.data = result;
    } catch (cause) {
      if (ticket === history.ticket) { history.data = null; history.error = cause?.message || 'Não foi possível carregar o histórico do intervals.icu.'; }
    } finally {
      if (ticket === history.ticket) { history.loading = false; onRender(); }
    }
  }

  function renderHistory(athleteId) {
    if (!athleteId) return '';
    if (history.athleteId !== athleteId) {
      history.data = null; history.notice = '';
      void loadHistory(athleteId, { render: false });
    } else if (!history.data && !history.loading && !history.error) void loadHistory(athleteId, { render: false });
    return renderIntervalsHistory(history.data, history);
  }

  function bindHistory(root) {
    const panel = root?.querySelector?.('#intervals-history');
    if (!panel || !history.athleteId) return;
    panel.querySelector('[data-intervals-period]')?.addEventListener('change', event => {
      history.days = Number(event.target.value);
      void loadHistory(history.athleteId);
    });
    panel.addEventListener('click', async event => {
      const button = event.target.closest('[data-intervals-action="baseline"]');
      if (!button || button.disabled || history.busy) return;
      const id = history.athleteId;
      history.busy = true; history.error = ''; onRender();
      try {
        await api(`/api/athletes/${encodeURIComponent(id)}/intervals/baseline`, { method: 'POST', body: { date: button.dataset.date } });
        history.notice = 'Condição inicial atualizada a partir do intervals.icu. O gráfico de carga do Cadencia foi recalculado.';
        await onBaselineApplied(id);
        await loadHistory(id, { render: false });
      } catch (cause) {
        history.error = cause?.message || 'Não foi possível aplicar a condição inicial.';
      } finally {
        history.busy = false; onRender();
      }
    });
  }

  return {
    refresh, reset, setCallback, bind, bindHistory, renderHistory,
    render: () => renderIntervalsCard(status, { role, loading, busy, error, notice, confirming }),
    get status() { return status; },
  };
}
