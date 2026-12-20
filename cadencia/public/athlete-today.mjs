// "Hoje": the athlete's first screen. It reads only published prescriptions
// (the execution endpoint), so drafts and coach-only notes never appear here.
const DAY = 86400000;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const finite = value => typeof value === 'number' && Number.isFinite(value);
const validDate = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00Z`));
const shift = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const todayBr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const weekdayIndex = date => (new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7;

export const SPORTS = Object.freeze({
  run: { icon: '🏃', label: 'Corrida' }, bike: { icon: '🚴', label: 'Ciclismo' }, swim: { icon: '🏊', label: 'Natação' },
  strength: { icon: '🏋️', label: 'Musculação' }, other: { icon: '✳️', label: 'Outra atividade' },
});
export const STATUS = Object.freeze({
  unreported: 'Sem registro', completed: 'Concluído', partial: 'Parcial', substituted: 'Substituído', not_done: 'Não realizado',
});
const DONE = new Set(['completed', 'partial', 'substituted']);

export function dayLabel(date, { long = false } = {}) {
  if (!validDate(date)) return 'Data não informada';
  return new Intl.DateTimeFormat('pt-BR', long ? { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' } : { weekday: 'short', day: '2-digit', month: '2-digit', timeZone: 'UTC' }).format(new Date(`${date}T12:00:00Z`));
}

/** Planned size in the athlete's words: duration first, then distance; never an invented value. */
export function plannedSize(planned = {}) {
  const minutes = finite(planned.durationSeconds) && planned.durationSeconds > 0 ? Math.round(planned.durationSeconds / 60) : null;
  if (minutes !== null) return `${planned.durationEstimated ? '≈ ' : ''}${minutes} min`;
  if (finite(planned.distanceMeters) && planned.distanceMeters > 0) {
    const km = planned.distanceMeters / 1000;
    return `${planned.distanceEstimated ? '≈ ' : ''}${km.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} km`;
  }
  return 'Duração a combinar';
}

/**
 * Builds the "Hoje" view from execution responses: [{ planId, planName, data }].
 * `data.today` (server date, São Paulo) wins over the client clock.
 */
export function buildAthleteToday(plans = [], { today: fallbackToday = todayBr() } = {}) {
  const list = Array.isArray(plans) ? plans.filter(plan => plan && Array.isArray(plan.data?.sessions)) : [];
  const today = list.map(plan => plan.data.today).find(validDate) || fallbackToday;
  const items = list.flatMap(plan => plan.data.sessions.filter(entry => validDate(entry?.date) && entry.session).map(entry => ({
    planId: plan.planId, planName: plan.planName, publicationVersion: plan.data.publicationVersion ?? null,
    sessionId: entry.id, week: entry.week, date: entry.date, session: entry.session,
    sport: SPORTS[entry.session.sport] ? entry.session.sport : 'other',
    time: typeof entry.session.time === 'string' ? entry.session.time : '',
    status: STATUS[entry.execution?.status] ? entry.execution.status : 'unreported',
    canRecord: entry.canRecord === true, size: plannedSize(entry.comparison?.planned),
    minutes: finite(entry.comparison?.planned?.durationSeconds) ? entry.comparison.planned.durationSeconds / 60 : null,
  }))).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || (a.session.combination?.order || 0) - (b.session.combination?.order || 0));

  const todayItems = items.filter(item => item.date === today);
  const next = items.find(item => item.date > today) || null;
  // The plan week holding today; plans may start on any weekday.
  const anchor = todayItems[0] || items.find(item => {
    const start = shift(item.date, -((item.session.day || 1) - 1));
    return start <= today && today <= shift(start, 6);
  });
  const weekStart = anchor ? shift(anchor.date, -((anchor.session.day || 1) - 1)) : shift(today, -weekdayIndex(today));
  const weekEnd = shift(weekStart, 6);
  const weekItems = items.filter(item => item.date >= weekStart && item.date <= weekEnd);
  const pending = weekItems.filter(item => item.date < today && item.status === 'unreported' && item.canRecord);
  const known = weekItems.filter(item => item.minutes !== null);
  const week = {
    start: weekStart, end: weekEnd,
    days: Array.from({ length: 7 }, (_, index) => { const date = shift(weekStart, index); return { date, isToday: date === today, isPast: date < today, items: weekItems.filter(item => item.date === date) }; }),
    total: weekItems.length,
    done: weekItems.filter(item => DONE.has(item.status)).length,
    minutes: Math.round(known.reduce((sum, item) => sum + item.minutes, 0)),
    minutesComplete: known.length === weekItems.length,
    pending,
  };
  const state = !list.length ? 'none' : todayItems.length ? 'training' : next ? (items.some(item => item.date < today) ? 'rest' : 'upcoming') : items.length ? 'finished' : 'empty';
  return { today, state, todayItems, next, week, last: items.at(-1) || null };
}

function sessionLine(item, describe) {
  let info = {};
  try { info = describe(item.session) || {}; } catch { info = {}; }
  return { name: info.name || SPORTS[item.sport].label, detail: info.detail || '' };
}

function todayCard(item, describe) {
  const { name, detail } = sessionLine(item, describe), sport = SPORTS[item.sport];
  const recorded = item.status !== 'unreported';
  return `<article class="today-session"><div class="today-session-icon" aria-hidden="true">${sport.icon}</div><div class="today-session-body">
    <p class="today-session-meta">${esc(sport.label)}${item.time ? ` · ${esc(item.time)}` : ''}${item.session.combination ? ` · etapa ${esc(item.session.combination.order)} de ${esc(item.session.combination.name)}` : ''}</p>
    <h3>${esc(name)}</h3><p class="today-session-size"><strong>${esc(item.size)}</strong>${detail ? ` · ${esc(detail)}` : ''}</p>
    ${recorded ? `<span class="today-status today-status-${esc(item.status)}">${esc(STATUS[item.status])}</span>` : ''}
    <div class="button-group">${item.canRecord ? `<button class="btn ${recorded ? '' : 'primary'}" type="button" data-today-record="${esc(item.planId)}" data-today-session="${esc(item.sessionId)}">${recorded ? 'Ver meu registro' : 'Registrar como foi'}</button>` : ''}
    <button class="btn" type="button" data-today-details="${esc(item.planId)}" data-today-week="${esc(item.week)}" data-today-session="${esc(item.sessionId)}">Ver treino completo</button></div>
  </div></article>`;
}

function weekStrip(week, describe) {
  return `<ol class="today-week" aria-label="Treinos desta semana">${week.days.map(day => `<li class="${day.isToday ? 'is-today' : ''}${day.isPast ? ' is-past' : ''}">
    <span class="today-week-day">${esc(dayLabel(day.date).replace(/\.,? .*/, ''))}<small>${esc(day.date.slice(8))}</small></span>
    ${day.items.length ? day.items.map(item => { const { name } = sessionLine(item, describe); const done = DONE.has(item.status); return `<button type="button" class="today-week-item${done ? ' is-done' : item.status === 'not_done' ? ' is-missed' : ''}" data-today-details="${esc(item.planId)}" data-today-week="${esc(item.week)}" data-today-session="${esc(item.sessionId)}" title="${esc(`${name} · ${item.size} · ${STATUS[item.status]}`)}"><span aria-hidden="true">${SPORTS[item.sport].icon}</span><span class="visually-hidden">${esc(`${name}, ${item.size}, ${STATUS[item.status]}`)}</span>${done ? '<span class="today-check" aria-hidden="true">✓</span>' : ''}</button>`; }).join('') : '<span class="today-week-rest">Livre</span>'}
  </li>`).join('')}</ol>`;
}

/** Pure renderer. `describe(session)` returns { name, detail } from the app's catalog helpers. */
export function renderAthleteToday(model, { loading = false, error = '', hasCoach = false, describe = () => ({}) } = {}) {
  const head = (title, subtitle = '') => `<div class="section-top"><div><p class="eyebrow">Hoje · ${esc(dayLabel(model?.today || todayBr(), { long: true }))}</p><h2>${title}</h2>${subtitle ? `<p class="subtle">${subtitle}</p>` : ''}</div></div>`;
  if (loading && !model) return `<section class="panel athlete-today" id="athlete-today" aria-busy="true">${head('Carregando seus treinos…')}</section>`;
  if (error) return `<section class="panel athlete-today" id="athlete-today">${head('Não foi possível carregar seus treinos.', esc(error))}<button class="btn" type="button" data-today-retry>Tentar novamente</button></section>`;
  if (!model || model.state === 'none' || model.state === 'empty') {
    return `<section class="panel athlete-today" id="athlete-today">${head(hasCoach ? 'Seu treinador ainda não liberou treinos.' : 'Nenhum treino publicado ainda.', hasCoach ? 'Assim que um plano for publicado, o treino do dia aparece aqui.' : 'Crie um plano e publique-o para ver aqui o treino de cada dia.')}</section>`;
  }
  const { state, todayItems, next, week } = model;
  const title = state === 'training' ? (todayItems.length > 1 ? `Hoje você tem ${todayItems.length} treinos.` : 'Seu treino de hoje.')
    : state === 'upcoming' ? 'Seu plano ainda não começou.' : state === 'finished' ? 'Seu plano terminou.' : 'Hoje é dia livre.';
  const subtitle = state === 'finished' ? `O último treino foi em ${esc(dayLabel(model.last.date, { long: true }))}.` : state === 'rest' ? 'Nenhum treino previsto para hoje. Descanse ou siga as orientações do seu treinador.' : '';
  const nextBlock = next ? (() => { const { name } = sessionLine(next, describe); return `<div class="today-next"><span class="eyebrow">Próximo treino</span><p><span aria-hidden="true">${SPORTS[next.sport].icon}</span> <strong>${esc(dayLabel(next.date, { long: true }))}</strong> · ${esc(name)} · ${esc(next.size)}</p><button class="btn small" type="button" data-today-details="${esc(next.planId)}" data-today-week="${esc(next.week)}" data-today-session="${esc(next.sessionId)}">Ver treino</button></div>`; })() : '';
  const pending = week.pending.length ? `<div class="notice today-pending"><span>${week.pending.length === 1 ? 'Um treino desta semana ainda está sem registro.' : `${week.pending.length} treinos desta semana ainda estão sem registro.`}</span><button class="btn small" type="button" data-today-record="${esc(week.pending.at(-1).planId)}" data-today-session="${esc(week.pending.at(-1).sessionId)}">Registrar ${esc(dayLabel(week.pending.at(-1).date))}</button></div>` : '';
  const summary = week.total ? `${week.done} de ${week.total} treino${week.total === 1 ? '' : 's'} registrado${week.total === 1 ? '' : 's'}${week.minutes ? ` · ${week.minutesComplete ? '' : 'pelo menos '}${week.minutes} min previstos` : ''}` : 'Sem treinos nesta semana.';
  return `<section class="panel athlete-today" id="athlete-today">${head(title, subtitle)}
    ${todayItems.length ? `<div class="today-sessions">${todayItems.map(item => todayCard(item, describe)).join('')}</div>` : ''}
    ${nextBlock}${pending}
    <div class="today-week-wrap"><div class="section-top"><h3>Sua semana</h3><span class="subtle">${esc(summary)}</span></div>${weekStrip(week, describe)}</div>
    <div class="today-foot"><button class="btn small" type="button" data-today-open-plan="${esc((todayItems[0] || next || model.last).planId)}">Abrir calendário do plano</button></div>
  </section>`;
}

/** Loads the published plans' execution data and wires the panel's buttons. */
export function createAthleteToday({ api, onRender = () => {}, onRecord = async () => {}, onDetails = async () => {}, onOpenPlan = async () => {}, describe = () => ({}) }) {
  let model = null, loading = false, error = '', generation = 0, hasCoach = false, lastPlans = [];
  function reset() { generation++; model = null; loading = false; error = ''; hasCoach = false; lastPlans = []; }
  async function refresh({ plans = lastPlans, coach = hasCoach, render = true } = {}) {
    lastPlans = (Array.isArray(plans) ? plans : []).filter(plan => plan?.hasPublished && !plan.historicalPublication && plan.status !== 'history');
    hasCoach = coach === true;
    const ticket = ++generation; loading = true; error = '';
    if (render) onRender();
    try {
      const results = await Promise.all(lastPlans.map(async plan => ({ planId: plan.id, planName: plan.name, data: await api(`/api/plans/${encodeURIComponent(plan.id)}/execution`) })));
      if (ticket !== generation) return false;
      model = buildAthleteToday(results); return true;
    } catch (cause) {
      if (ticket !== generation) return false;
      error = cause?.message || 'Tente novamente em instantes.'; return false;
    } finally { if (ticket === generation) { loading = false; if (render) onRender(); } }
  }
  function render() { return renderAthleteToday(model, { loading, error, hasCoach, describe }); }
  function bind(root) {
    const panel = root.querySelector('#athlete-today'); if (!panel) return;
    panel.addEventListener('click', async event => {
      const button = event.target.closest('[data-today-record],[data-today-details],[data-today-open-plan],[data-today-retry]');
      if (!button || button.disabled || loading) return;
      if (button.dataset.todayRecord) await onRecord(button.dataset.todayRecord, { sessionId: button.dataset.todaySession });
      else if (button.dataset.todayDetails) await onDetails(button.dataset.todayDetails, { week: Number(button.dataset.todayWeek), sessionId: button.dataset.todaySession });
      else if (button.dataset.todayOpenPlan) await onOpenPlan(button.dataset.todayOpenPlan);
      else await refresh();
    });
  }
  return { reset, refresh, render, bind, get model() { return model; } };
}
