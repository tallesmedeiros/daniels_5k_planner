const firstDate = '2000-01-01';
const DAY = 86400000;
const CACHE_WINDOWS = 6;
const CACHE_TTL = 30_000;
const DAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const SPORTS = { run: 'Corrida', run_indoor: 'Corrida indoor', bike: 'Ciclismo', bike_indoor: 'Ciclismo indoor', swim: 'Natação', strength: 'Musculação', other: 'Outra atividade' };
const PROVIDERS = { strava: 'Strava', polar: 'Polar Flow', garmin: 'Garmin Connect' };
const FORMATS = { tcx: 'Arquivo TCX', gpx: 'Arquivo GPX', json: 'Arquivo JSON' };
const lookup = (values, key) => Object.hasOwn(values, key) ? values[key] : null;
const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const finite = value => typeof value === 'number' && Number.isFinite(value);
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const todayBR = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const noon = day => new Date(`${day}T12:00:00Z`);
const shift = (day, days) => new Date(noon(day).valueOf() + days * DAY).toISOString().slice(0, 10);
const weekday = day => (noon(day).getUTCDay() + 6) % 7;
const monthDate = (day, months) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + months, 1, 12)).toISOString().slice(0, 10);
const fullDay = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', day: '2-digit', month: '2-digit', year: 'numeric' });
const monthAndYear = new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC', month: 'long', year: 'numeric' });

function civilDate(value) {
  if (value instanceof Date && !Number.isNaN(value.valueOf())) value = value.toISOString().slice(0, 10);
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(noon(value).valueOf())) return null;
  return noon(value).toISOString().slice(0, 10) === value ? value : null;
}

export function realizedCalendarWindow(period, date) {
  const anchor = civilDate(date);
  if (!anchor || !['week', 'month'].includes(period)) return null;
  const first = period === 'month' ? monthDate(anchor, 0) : anchor;
  const last = period === 'month' ? shift(monthDate(anchor, 1), -1) : anchor;
  const start = shift(first, -weekday(first));
  const end = shift(last, 6 - weekday(last));
  return { start, end, days: Array.from({ length: Math.round((noon(end) - noon(start)) / DAY) + 1 }, (_, offset) => shift(start, offset)) };
}

export function renderRealizedActivity(activity, { planId, publicationVersion } = {}) {
  const sport = lookup(SPORTS, activity.category) || lookup(SPORTS, activity.sport) || 'Atividade';
  const source = lookup(PROVIDERS, activity.sourceProvider) || lookup(FORMATS, activity.sourceFormat) || 'Registro manual';
  const name = activity.name || sport;
  const match = activity.match && (!planId || activity.match.planId === planId && activity.match.publicationVersion === publicationVersion);
  const distance = finite(activity.distanceMeters) ? `${activity.distanceEstimated ? '≈ ' : ''}${activity.sport==='swim'?number.format(activity.distanceMeters)+' m':number.format(activity.distanceMeters/1000)+' km'}` : '';
  const duration = finite(activity.durationSeconds) ? `${number.format(activity.durationSeconds / 60)} min` : '';
  const load = finite(activity.loadPoints) ? `${number.format(activity.loadPoints)} TSS` : 'TSS indisponível';
  return `<button type="button" class="realized-activity" data-realized-activity="${esc(activity.id)}"><strong>${esc(name)}</strong><span>${esc(sport)} · ${esc(source)}</span><span>${[duration, distance, load].filter(Boolean).join(' · ')}</span>${match ? '<span>Vinculada à prescrição</span>' : ''}${activity.duplicateReview === true ? '<span class="realized-duplicate">Possível duplicidade</span>' : ''}</button>`;
}

export function createRealizedCalendarUI({ api, onRender = () => {}, onActivity = () => {}, today = todayBR }) {
  const cache = new Map();
  let active = null, standalone = null, boundRoot = null;

  function remember(key, data, expires) {
    cache.delete(key);
    cache.set(key, { data, expires });
    while (cache.size > CACHE_WINDOWS) cache.delete(cache.keys().next().value);
  }

  function changed(entry) {
    queueMicrotask(() => { if (active === entry) onRender(); });
  }

  function loadWindow({ viewerId, athleteId, start, end, force = false }) {
    const from = civilDate(start), to = civilDate(end);
    if (!viewerId || !athleteId || !from || !to) { active = null; cache.clear(); return Promise.resolve(false); }
    const scope = JSON.stringify([viewerId, athleteId]);
    const key = JSON.stringify([viewerId, athleteId, from, to]);
    if (active?.scope !== scope) cache.clear();
    if (!force && active?.key === key && active.promise && (active.status !== 'ready' || active.expires > Date.now())) return active.promise;
    const cached = !force && cache.get(key);
    const entry = { scope, key, viewerId, athleteId, from, to, byDay: new Map(), ids: new Set(), status: 'loading', notice: '', promise: null };
    active = entry;

    function accept(data, expires) {
      if (active !== entry) return false;
      if (!Array.isArray(data?.activities)) throw new Error('Não foi possível ler as atividades do período.');
      for (const activity of data.activities) {
        if (typeof activity?.id !== 'string' || !civilDate(activity.performedOn)) continue;
        if (!entry.byDay.has(activity.performedOn)) entry.byDay.set(activity.performedOn, []);
        entry.byDay.get(activity.performedOn).push(activity);
        entry.ids.add(activity.id);
      }
      entry.status = 'ready';
      entry.expires = expires;
      entry.notice = typeof data.notice === 'string' ? data.notice : '';
      remember(key, data, expires);
      return true;
    }

    entry.promise = Promise.resolve().then(async () => {
      if (cached && cached.expires > Date.now()) return accept(cached.data, cached.expires);
      const params = new URLSearchParams({ from, to });
      return accept(await api(`/api/athletes/${encodeURIComponent(athleteId)}/realized-calendar?${params}`), Date.now() + CACHE_TTL);
    }).catch(error => {
      if (active === entry) {
        entry.status = 'error';
        entry.error = error?.message || 'Não foi possível consultar as atividades realizadas.';
      }
      return false;
    }).finally(() => changed(entry));
    changed(entry);
    return entry.promise;
  }

  function refresh() {
    invalidate();
    if (!active) return Promise.resolve(false);
    return loadWindow({ viewerId: active.viewerId, athleteId: active.athleteId, start: active.from, end: active.to, force: true });
  }

  function invalidate() {
    cache.clear();
    if (!active) return;
    active = { ...active, byDay: new Map(), ids: new Set(), status: 'loading', notice: '', error: '', promise: null };
    changed(active);
  }

  function reset() { active = null; standalone = null; cache.clear(); }

  function renderStatus() {
    if (!active) return '';
    if (active.status === 'loading') return '<p class="realized-status" role="status">Consultando atividades realizadas…</p>';
    if (active.status === 'error') return `<div class="realized-status" role="alert">${esc(active.error)} <button type="button" class="btn small" data-realized-action="refresh">Tentar novamente</button></div>`;
    const empty = active.ids.size ? '' : '<p class="realized-status" role="status">Nenhuma atividade realizada neste período.</p>';
    return `${active.notice ? `<p class="realized-status subtle">${esc(active.notice)}</p>` : ''}${empty}`;
  }

  function renderDay(date, options) {
    const activities = active?.byDay.get(civilDate(date));
    if (!activities?.length) return '';
    return `<section class="realized-day" aria-label="Atividades realizadas"><span class="realized-day-label">Realizado</span>${activities.map(activity => renderRealizedActivity(activity, options)).join('')}</section>`;
  }

  function loadStandalone() {
    const { viewerId, athleteId, date, period } = standalone;
    const { start, end } = realizedCalendarWindow(period, date);
    return loadWindow({ viewerId, athleteId, start: start < firstDate ? firstDate : start, end });
  }

  function openStandalone({ viewerId, athleteId, period = 'week', date = today() }) {
    standalone = { viewerId, athleteId, period: period === 'month' ? 'month' : 'week', date: civilDate(date) || today() };
    return loadStandalone();
  }

  function renderStandalone({ athletes = [] } = {}) {
    const heading = '<div class="page-heading"><div><h1>Atividades realizadas</h1><p class="subtle">Consulte os registros do período, com ou sem vínculo a uma prescrição.</p></div></div>';
    if (!standalone?.athleteId) return `${heading}<section class="panel realized-standalone"><p>Selecione um atleta vinculado para consultar as atividades.</p></section>`;
    const { date, athleteId, period } = standalone;
    const { start, end, days } = realizedCalendarWindow(period, date);
    const monthly = period === 'month';
    const label = monthly ? monthAndYear.format(noon(date)) : `${shortDate.format(noon(start))} a ${shortDate.format(noon(end))}`;
    const picker = athletes.length ? `<label class="field">Atleta<select data-realized-athlete>${athletes.map(athlete => `<option value="${esc(athlete.id)}" ${athlete.id === athleteId ? 'selected' : ''}>${esc(athlete.name)}</option>`).join('')}</select></label>` : '';
    const monthHead = monthly ? DAYS.map(day => `<div class="realized-weekday" aria-hidden="true">${day}</div>`).join('') : '';
    const dates = days.map(day => `<div class="realized-cell${monthly && day.slice(0, 7) !== date.slice(0, 7) ? ' realized-adjacent-month' : ''}"><time datetime="${day}" ${monthly ? `aria-label="${esc(fullDay.format(noon(day)))}"` : ''}>${monthly ? Number(day.slice(-2)) : esc(fullDay.format(noon(day)))}</time>${renderDay(day)}</div>`).join('');
    return `${heading}<section class="panel realized-standalone" aria-label="Calendário de atividades realizadas">
      <div class="realized-controls">${picker}<div class="button-group" role="group" aria-label="Visualização do calendário realizado"><button type="button" class="btn" data-realized-action="week" aria-pressed="${!monthly}">Semanal</button><button type="button" class="btn" data-realized-action="month" aria-pressed="${monthly}">Mensal</button></div>
      <div class="button-group" role="group" aria-label="Navegar no período"><button type="button" class="btn small" data-realized-action="previous" ${start <= firstDate ? 'disabled' : ''}>Anterior</button><button type="button" class="btn small" data-realized-action="today">Hoje</button><button type="button" class="btn small" data-realized-action="next" ${(monthly ? monthDate(date, 1) : shift(start, 7)) > today() ? 'disabled' : ''}>Próximo</button></div><label class="field">Ir para data<input type="date" data-realized-date min="${firstDate}" max="${today()}" value="${date}"></label><button type="button" class="btn small" data-realized-action="refresh">Atualizar</button></div>
      <h2>${esc(label)}</h2>${renderStatus()}<div class="realized-period ${monthly ? 'realized-month' : 'realized-week'}"><div class="realized-grid">${monthHead}${dates}</div></div></section>`;
  }

  function bind(root) {
    if (boundRoot === root) return;
    boundRoot = root;
    root.addEventListener('click', event => {
      const button = event.target.closest?.('[data-realized-activity],[data-realized-action]');
      if (!button || button.disabled) return;
      const { realizedActivity, realizedAction } = button.dataset;
      if (realizedActivity) {
        if (active?.ids.has(realizedActivity)) void onActivity(active.athleteId, realizedActivity);
        return;
      }
      if (realizedAction === 'refresh') { void refresh(); return; }
      if (!standalone) return;
      if (realizedAction === 'week' || realizedAction === 'month') {
        if (standalone.period === realizedAction) return;
        standalone.period = realizedAction;
      } else if (realizedAction === 'today') standalone.date = today();
      else {
        const direction = realizedAction === 'next' ? 1 : -1;
        standalone.date = standalone.period === 'month' ? monthDate(standalone.date, direction) : shift(standalone.date, direction * 7);
      }
      void loadStandalone();
    });
    root.addEventListener('change', event => {
      if (!standalone) return;
      const input = event.target;
      if (input.matches?.('[data-realized-athlete]')) standalone.athleteId = input.value;
      else if (input.matches?.('[data-realized-date]') && civilDate(input.value) && input.value >= firstDate && input.value <= today()) standalone.date = input.value;
      else return;
      void loadStandalone();
    });
  }

  return { loadWindow, renderDay, renderStatus, renderStandalone, openStandalone, refresh, invalidate, reset, bind };
}
