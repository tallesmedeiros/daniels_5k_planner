import { sessionTotals } from './validation.mjs';

/**
 * Tela "Hoje" do atleta.
 *
 * Responde, ao abrir o painel, às perguntas do atleta: o que eu treino hoje,
 * qual é o próximo treino e o que ficou sem registro. Lê somente a publicação
 * mais recente de cada plano (rota de execução), nunca o rascunho do treinador.
 *
 * O módulo tem duas camadas:
 *  - buildAthleteToday: função pura que transforma as respostas da API em um
 *    modelo de tela (testável sem DOM nem rede);
 *  - renderAthleteToday / createAthleteToday: apresentação e ciclo de carga.
 */

const SPORTS = { run: 'Corrida', bike: 'Bicicleta', swim: 'Natação', strength: 'Musculação', other: 'Outra atividade' };
const STATUS_LABELS = { completed: 'Concluído', partial: 'Parcialmente realizado', substituted: 'Substituído', not_done: 'Não realizado', unreported: 'Ainda não registrado' };
const WEEKDAYS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];
const DONE = new Set(['completed', 'partial', 'substituted']);
/** Treinos passados sem registro aparecem como lembrete por esta janela, em dias. */
export const OVERDUE_WINDOW_DAYS = 7;
/** Limite de planos publicados consultados ao abrir o painel. */
export const MAX_PLANS = 5;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const finite = value => typeof value === 'number' && Number.isFinite(value);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const formatNumber = (value, digits = 1) => value.toLocaleString('pt-BR', { maximumFractionDigits: digits });

export const todayBr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** Datas ISO são tratadas ao meio-dia UTC para que o fuso nunca troque o dia. */
const parseDate = value => new Date(`${value}T12:00:00Z`);
export function addDays(value, days) {
  const date = parseDate(value);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
/** Segunda-feira da semana (ISO 8601) que contém a data. */
export function weekStart(value) {
  const weekday = (parseDate(value).getUTCDay() + 6) % 7;
  return addDays(value, -weekday);
}
const longDate = value => parseDate(value).toLocaleDateString('pt-BR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = value => parseDate(value).toLocaleDateString('pt-BR', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' });

/**
 * Volume estimado da prescrição. Modelos da biblioteca usam etapas
 * warmup/main/cooldown; sessões próprias usam blocos ou etapas simples.
 * Retorna zeros quando a prescrição não permite estimar.
 */
export function prescriptionVolume(prescription) {
  if (!prescription || typeof prescription !== 'object' || prescription.unavailable) return { durationMin: 0, distanceM: 0 };
  const stages = ['warmup', 'main', 'cooldown'];
  if (stages.some(stage => Array.isArray(prescription[stage]))) {
    let durationMin = 0, distanceM = 0;
    for (const stage of stages) for (const step of prescription[stage] ?? []) {
      if (!step || typeof step !== 'object') continue;
      if (step.kind === 'interval') {
        const reps = Number.isSafeInteger(step.reps) && step.reps > 0 ? step.reps : 0;
        if (finite(step.work_duration_min)) durationMin += reps * step.work_duration_min;
        if (finite(step.recovery_duration_min)) durationMin += reps * step.recovery_duration_min;
        if (finite(step.work_distance_m)) distanceM += reps * step.work_distance_m;
        if (finite(step.recovery_distance_m)) distanceM += reps * step.recovery_distance_m;
      } else {
        if (finite(step.duration_min)) durationMin += step.duration_min;
        if (finite(step.distance_km)) distanceM += step.distance_km * 1000;
      }
    }
    return { durationMin, distanceM };
  }
  const totals = sessionTotals(prescription);
  return { durationMin: totals.durationMin, distanceM: totals.distanceM };
}

function volumeLabel({ durationMin, distanceM }) {
  const parts = [];
  if (durationMin > 0) parts.push(`~${formatNumber(Math.round(durationMin), 0)} min`);
  if (distanceM > 0) parts.push(`~${formatNumber(distanceM / 1000)} km`);
  return parts.join(' · ');
}

function statusKey(execution) {
  const status = execution?.status;
  if (DONE.has(status)) return 'done';
  if (status === 'not_done') return 'missed';
  return 'pending';
}

/** Converte uma sessão da rota de execução em um item de tela, só com campos conhecidos. */
function toItem(plan, response, entry) {
  if (!entry || typeof entry !== 'object' || !ISO_DATE.test(entry.date || '')) return null;
  const prescription = entry.prescription || {};
  const slot = entry.session || {};
  const sport = SPORTS[slot.sport] ? slot.sport : SPORTS[prescription.sport] ? prescription.sport : 'other';
  return {
    planId: String(plan.id),
    planName: String(plan.name || 'Plano publicado'),
    publicationVersion: Number.isSafeInteger(response.publicationVersion) ? response.publicationVersion : null,
    sessionId: String(entry.id),
    date: entry.date,
    time: typeof slot.time === 'string' && /^\d{2}:\d{2}$/.test(slot.time) ? slot.time : '',
    sport,
    name: String(prescription.name || slot.custom?.name || 'Treino prescrito'),
    volume: volumeLabel(prescriptionVolume(prescription)),
    executionStatus: entry.execution?.status || 'unreported',
    status: statusKey(entry.execution),
    canRecord: entry.canRecord === true,
  };
}

const byDateAndTime = (a, b) => a.date.localeCompare(b.date) || (a.time || '99:99').localeCompare(b.time || '99:99') || a.name.localeCompare(b.name);

/**
 * Monta o modelo da tela a partir de [{ plan, execution }], em que execution é
 * a resposta de GET /api/plans/:id/execution. `today` é uma data ISO.
 */
export function buildAthleteToday(sources = [], today = todayBr()) {
  const items = [];
  let awaitingRelease = false;
  for (const { plan, execution } of Array.isArray(sources) ? sources : []) {
    if (!plan?.id || !Array.isArray(execution?.sessions)) continue;
    // Plano liberado por semanas: ainda há semanas futuras que o treinador não liberou.
    const release = execution.release;
    if (release && ISO_DATE.test(release.start || '') && Number.isSafeInteger(release.totalWeeks) && Number.isSafeInteger(release.releasedWeeks)
      && release.releasedWeeks < release.totalWeeks && today < addDays(release.start, release.totalWeeks * 7)) awaitingRelease = true;
    for (const entry of execution.sessions) {
      const item = toItem(plan, execution, entry);
      if (item) items.push(item);
    }
  }
  items.sort(byDateAndTime);

  const todayItems = items.filter(item => item.date === today);
  const next = items.find(item => item.date > today) || null;
  const oldest = addDays(today, -OVERDUE_WINDOW_DAYS);
  const overdue = items
    .filter(item => item.date < today && item.date >= oldest && item.status === 'pending' && item.canRecord)
    .sort((a, b) => byDateAndTime(b, a));

  const monday = weekStart(today);
  const week = WEEKDAYS.map((label, index) => {
    const date = addDays(monday, index);
    const sessions = items.filter(item => item.date === date);
    return { date, label, isToday: date === today, isPast: date < today, sessions: sessions.length, done: sessions.filter(item => item.status === 'done').length, missed: sessions.filter(item => item.status === 'missed').length };
  });

  let state;
  if (!items.length) state = 'no-plan';
  else if (items[0].date > today) state = 'not-started';
  else if (items[items.length - 1].date < today) state = awaitingRelease ? 'awaiting-release' : 'finished';
  else if (todayItems.length) state = 'training';
  else state = 'rest';

  return { today, state, firstDate: items[0]?.date ?? null, todayItems, next, overdue, week, awaitingRelease: awaitingRelease && !next };
}

/**
 * Posição de uma data no plano: semana e dia (1 = primeiro dia do plano).
 * Datas anteriores ao início levam à semana 1; posteriores, à última semana.
 * `within` indica se a data está dentro do período do plano.
 */
export function planPositionForDate(start, totalWeeks, date) {
  const weeks = Number.isSafeInteger(totalWeeks) && totalWeeks > 0 ? totalWeeks : 1;
  if (!ISO_DATE.test(start || '') || !ISO_DATE.test(date || '')) return { week: 1, day: 1, within: false };
  const offset = Math.round((parseDate(date) - parseDate(start)) / 86_400_000);
  if (offset < 0) return { week: 1, day: 1, within: false };
  if (offset >= weeks * 7) return { week: weeks, day: 7, within: false };
  return { week: Math.floor(offset / 7) + 1, day: (offset % 7) + 1, within: true };
}

/**
 * Plano com publicação vigente. Para o atleta com treinador, o status é
 * "published"; para quem prescreve o próprio plano, "changes" também tem uma
 * publicação vigente. Publicações retiradas ("history") ficam de fora.
 */
export const hasCurrentPublication = plan => !!plan?.id && plan.status !== 'history' && (plan.status === 'published' || plan.hasPublished === true);

/**
 * Plano que o menu Calendário do atleta deve abrir: o do treino de hoje, o do
 * próximo treino, o de um treino pendente e, por fim, o publicado mais recente
 * da lista (que já vem ordenada por atualização). Publicações retiradas não
 * contam. Devolve null quando não há plano publicado.
 */
export function pickCalendarPlanId(plans = [], model = null) {
  const published = (Array.isArray(plans) ? plans : []).filter(hasCurrentPublication);
  const ids = new Set(published.map(plan => String(plan.id)));
  const candidates = [model?.todayItems?.[0], model?.next, model?.overdue?.[0]].map(item => item?.planId).filter(id => ids.has(id));
  return candidates[0] ?? (published[0] ? String(published[0].id) : null);
}

function sessionCard(item, { showDate = false, actionLabel = 'Ver treino e registrar' } = {}) {
  const meta = [showDate ? shortDate(item.date) : '', item.time, SPORTS[item.sport], item.volume].filter(Boolean).map(esc).join(' · ');
  const status = item.status === 'pending' ? '' : `<span class="today-status today-status-${item.status}">${esc(STATUS_LABELS[item.executionStatus] || STATUS_LABELS.unreported)}</span>`;
  return `<article class="today-session today-sport-${esc(item.sport)}"><div class="today-session-text"><h3>${esc(item.name)}</h3><p>${meta}</p><p class="today-plan-name">${esc(item.planName)}</p></div>${status}<button type="button" class="btn ${item.status === 'pending' && item.canRecord ? 'primary' : ''} small" data-today-open="${esc(item.planId)}" data-today-session="${esc(item.sessionId)}"${item.publicationVersion ? ` data-today-publication="${item.publicationVersion}"` : ''}>${esc(actionLabel)}</button></article>`;
}

/** Estado de cada dia na faixa da semana, na ordem em que aparece na legenda. */
const DAY_MARKS = [
  ['planned', 'Treino planejado'],
  ['done', 'Registrado'],
  ['pending-past', 'Sem registro'],
  ['missed', 'Não realizado'],
];
export function dayMark(day) {
  if (!day.sessions) return 'rest';
  if (day.done === day.sessions) return 'done';
  if (day.missed) return 'missed';
  return day.isPast ? 'pending-past' : 'planned';
}
function daySummary(day, mark) {
  if (!day.sessions) return 'sem treino';
  const parts = [`${day.sessions} treino(s)`];
  if (day.done) parts.push(`${day.done} registrado(s)`);
  if (day.missed) parts.push(`${day.missed} não realizado(s)`);
  if (mark === 'pending-past') parts.push('sem registro');
  return parts.join(', ');
}
function weekStrip(week) {
  const marks = week.map(dayMark);
  const days = week.map((day, index) => `<li class="today-day today-day-${marks[index]}${day.isToday ? ' is-today' : ''}"${day.isToday ? ' aria-current="date"' : ''}><span class="today-day-label">${esc(day.label)}</span><span class="today-day-number">${esc(day.date.slice(8))}</span><span class="today-day-dot" aria-hidden="true"></span><span class="visually-hidden">${esc(daySummary(day, marks[index]))}</span></li>`).join('');
  // A legenda mostra só os estados presentes na semana. Leitores de tela já recebem o resumo de cada dia.
  const legend = DAY_MARKS.filter(([key]) => marks.includes(key)).map(([key, label]) => `<li class="today-day-${key}"><span class="today-day-dot"></span>${esc(label)}</li>`).join('');
  return `<ol class="today-week" aria-label="Treinos desta semana">${days}</ol>${legend ? `<ul class="today-legend" aria-hidden="true">${legend}</ul>` : ''}`;
}

function emptyMessage(model, { coached }) {
  if (model.state === 'no-plan') return coached
    ? '<p>Seu treinador ainda não publicou um plano. Quando ele publicar, seus treinos do dia aparecem aqui.</p>'
    : '<p>Você ainda não tem um plano publicado. Crie e publique um plano para ver aqui o treino de cada dia.</p>';
  if (model.state === 'not-started') return `<p>Seu plano começa em <strong>${esc(longDate(model.firstDate))}</strong>. Até lá, não há treino prescrito.</p>`;
  if (model.state === 'finished') return `<p>Todos os treinos do plano publicado já passaram.${coached ? ' Converse com seu treinador sobre o próximo ciclo.' : ''}</p>`;
  if (model.state === 'awaiting-release') return `<p>Você já passou por todas as semanas liberadas. ${coached ? 'As próximas aparecem aqui assim que seu treinador liberá-las.' : 'Publique as próximas semanas do seu plano para vê-las aqui.'}</p>`;
  if (model.state === 'rest') return `<p><strong>Dia sem treino prescrito.</strong> Aproveite para recuperar.</p>${model.awaitingRelease ? `<p class="subtle">${coached ? 'As próximas semanas do plano ainda não foram liberadas pelo seu treinador.' : 'As próximas semanas do plano ainda não foram publicadas.'}</p>` : ''}`;
  return '';
}

export function renderAthleteToday(model, { loading = false, error = '', coached = false } = {}) {
  const heading = `<div class="section-top"><div><p class="eyebrow">Hoje</p><h2>${model?.today ? esc(longDate(model.today).replace(/^./, c => c.toUpperCase())) : 'Seu treino de hoje'}</h2></div></div>`;
  if (loading && !model) return `<section class="panel athlete-today" id="athlete-today" aria-busy="true">${heading}<p role="status">Carregando seus treinos…</p></section>`;
  if (error && !model) return `<section class="panel athlete-today" id="athlete-today">${heading}<div class="notice error" role="alert">${esc(error)} <button type="button" class="inline-link" data-today-retry>Tentar novamente</button></div></section>`;
  if (!model) return '';
  const today = model.todayItems.length
    ? `<div class="today-list">${model.todayItems.map(item => sessionCard(item)).join('')}</div>`
    : emptyMessage(model, { coached });
  const next = model.next
    ? `<div class="today-next"><h3 class="today-subheading">${model.state === 'not-started' ? 'Primeiro treino' : 'Próximo treino'}</h3>${sessionCard(model.next, { showDate: true, actionLabel: 'Ver treino' })}</div>`
    : model.awaitingRelease && model.state === 'training' ? `<p class="subtle">${coached ? 'Este é o último treino liberado. As próximas semanas aparecem quando seu treinador liberá-las.' : 'Este é o último treino publicado. Publique as próximas semanas para continuar.'}</p>` : '';
  const overdue = model.overdue.length
    ? `<div class="today-overdue" role="note"><h3 class="today-subheading">Sem registro nos últimos ${OVERDUE_WINDOW_DAYS} dias</h3><p class="subtle">Registre como foi, ou informe que não realizou. Isso mantém sua aderência correta.</p><div class="today-list">${model.overdue.map(item => sessionCard(item, { showDate: true, actionLabel: 'Registrar' })).join('')}</div></div>`
    : '';
  const week = model.state === 'no-plan' ? '' : weekStrip(model.week);
  return `<section class="panel athlete-today" id="athlete-today" aria-busy="${loading}">${heading}${error ? `<div class="notice error" role="alert">${esc(error)} <button type="button" class="inline-link" data-today-retry>Tentar novamente</button></div>` : ''}${week}${today}${overdue}${next}</section>`;
}

/**
 * Controlador da tela. `getPlans` devolve a lista de planos do painel; somente
 * os publicados (inclusive planos próprios publicados) são consultados.
 */
export function createAthleteToday({ api, getPlans = () => [], isCoached = () => false, onRender = () => {}, onOpenSession = async () => {}, today = todayBr }) {
  let model = null, loading = false, error = '', generation = 0;
  function reset() { generation++; model = null; loading = false; error = ''; }
  async function refresh({ render = true } = {}) {
    const ticket = ++generation; loading = true; error = '';
    if (render) onRender();
    try {
      const plans = (getPlans() || []).filter(hasCurrentPublication).slice(0, MAX_PLANS);
      const responses = await Promise.allSettled(plans.map(plan => api(`/api/plans/${encodeURIComponent(plan.id)}/execution`)));
      if (ticket !== generation) return false;
      const sources = plans.flatMap((plan, index) => responses[index].status === 'fulfilled' ? [{ plan, execution: responses[index].value }] : []);
      const failed = responses.filter(result => result.status === 'rejected').length;
      const serverToday = sources.find(source => ISO_DATE.test(source.execution?.today || ''))?.execution.today;
      model = buildAthleteToday(sources, serverToday || today());
      if (failed) error = failed === plans.length ? 'Não foi possível carregar seus treinos.' : 'Alguns planos não puderam ser carregados.';
      if (failed === plans.length && plans.length) model = null;
      return !failed;
    } catch (cause) {
      if (ticket !== generation) return false;
      model = null; error = cause?.message || 'Não foi possível carregar seus treinos.'; return false;
    } finally { if (ticket === generation) { loading = false; if (render) onRender(); } }
  }
  function render() { return renderAthleteToday(model, { loading, error, coached: !!isCoached() }); }
  function bind(root) {
    const panel = root.querySelector('#athlete-today'); if (!panel) return;
    panel.addEventListener('click', async event => {
      const button = event.target.closest('[data-today-open],[data-today-retry]');
      if (!button || button.disabled || loading) return;
      if (button.hasAttribute('data-today-retry')) { await refresh(); return; }
      const version = Number(button.dataset.todayPublication);
      await onOpenSession(button.dataset.todayOpen, { sessionId: button.dataset.todaySession, ...(Number.isSafeInteger(version) && version > 0 ? { publicationVersion: version } : {}) });
    });
  }
  return { reset, refresh, render, bind, get model() { return model; } };
}
