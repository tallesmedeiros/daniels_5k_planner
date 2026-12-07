const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const dateLabel = date => /^\d{4}-\d{2}-\d{2}$/.test(date ?? '') ? date.split('-').reverse().join('/') : 'Data indisponível';
const sleepOptions = [[1,'Muito ruim'],[2,'Ruim'],[3,'Regular'],[4,'Boa'],[5,'Muito boa']];
const fatigueOptions = [[1,'Muito baixa'],[2,'Baixa'],[3,'Moderada'],[4,'Alta'],[5,'Muito alta']];
const discomfortOptions = Array.from({ length: 11 }, (_, score) => [score, score === 0 ? 'Nenhum' : score === 10 ? 'Máximo percebido' : '']);

function scale(name, label, options, selected) {
  return `<label class="field"><span>${label}</span><select name="${name}" required><option value="">Selecione</option>${options.map(([value, text]) => `<option value="${value}" ${selected === value ? 'selected' : ''}>${value}${text ? ` · ${text}` : ''}</option>`).join('')}</select></label>`;
}

export function renderReadinessNotice(context, { upcomingQuality = false, highVolume = false } = {}) {
  if (context?.status !== 'reported' || !context.latest || context.latest.date !== context.today || (!upcomingQuality && !highVolume)) return '';
  const { sleepQuality, fatigue, discomfort } = context.latest;
  const signals = [];
  if (Number.isInteger(sleepQuality) && sleepQuality >= 1 && sleepQuality <= 2) signals.push('sono ruim');
  if (Number.isInteger(fatigue) && fatigue >= 4 && fatigue <= 5) signals.push('fadiga alta');
  if (Number.isInteger(discomfort) && discomfort >= 4 && discomfort <= 10) signals.push(`desconforto ${discomfort}/10`);
  if (!signals.length) return '';
  const reason = upcomingQuality && highVolume ? 'o treino de qualidade previsto e o volume recente acima da referência' : upcomingQuality ? 'o treino de qualidade previsto' : 'o volume recente acima da referência';
  return `<aside class="readiness-attention"><strong>Vale revisar o próximo treino</strong><p>O check-in de hoje registrou ${esc(new Intl.ListFormat('pt-BR').format(signals))}. Considere esse relato ao avaliar ${reason}.</p></aside>`;
}

export function renderReadinessPanel(data, { loading = false, busy = false, error = '', notice = '', draft = null } = {}) {
  const disabled = loading || busy ? 'disabled' : '';
  let body = '';
  if (data?.status === 'private') {
    body = '<p class="readiness-state">O atleta pode optar por compartilhar o check-in. Quando autorizado, os relatos recentes aparecem aqui.</p>';
  } else if (data) {
    const { latest, today, entries = [], sharing, lastSessionRpe, historyDays } = data;
    const current = latest?.date === today ? latest : null;
    const values = draft ?? current ?? {};
    const status = current ? 'Check-in registrado hoje.' : latest ? `Ainda sem check-in de hoje. Último registro em ${dateLabel(latest.date)}.` : 'Ainda não há registros no período.';
    body = `<p class="readiness-state">${status}</p>`;
    if (data.canEdit) {
      body += `<form id="readiness-daily-form" class="readiness-form"><h3>Como você está hoje?</h3><div class="readiness-scales">${scale('sleepQuality','Qualidade do sono',sleepOptions,values.sleepQuality)}${scale('fatigue','Fadiga percebida',fatigueOptions,values.fatigue)}${scale('discomfort','Desconforto percebido',discomfortOptions,values.discomfort)}</div><button type="submit" class="btn primary" ${disabled}>${current ? 'Atualizar check-in' : 'Salvar check-in'}</button></form>`;
    }
    if (lastSessionRpe && Number.isFinite(lastSessionRpe.value)) {
      body += `<p class="readiness-rpe"><strong>Última PSE após um treino</strong><span>${esc(lastSessionRpe.value)}/10 · ${dateLabel(lastSessionRpe.date)}</span></p>`;
    }
    if (entries.length) {
      body += `<div class="readiness-history"><h3>Últimos ${esc(historyDays)} dias</h3><p>${entries.length} ${entries.length === 1 ? 'dia com check-in' : 'dias com check-in'}</p><div class="readiness-table-wrap"><table><thead><tr><th scope="col">Data</th><th scope="col">Sono / 5</th><th scope="col">Fadiga / 5</th><th scope="col">Desconforto / 10</th></tr></thead><tbody>${entries.map(row => `<tr><th scope="row">${dateLabel(row.date)}</th><td>${esc(row.sleepQuality)}</td><td>${esc(row.fatigue)}</td><td>${esc(row.discomfort)}</td></tr>`).join('')}</tbody></table></div></div>`;
    }
    if (data.canEdit && sharing) {
      body += `<div class="readiness-sharing"><h3>Compartilhamento</h3>${sharing.coachId ? `<p>${sharing.enabled ? `Seu check-in está disponível para ${esc(sharing.coachName || 'seu treinador')}.` : `Se autorizar, ${esc(sharing.coachName || 'seu treinador')} poderá ver os últimos ${esc(historyDays)} dias de check-ins e a PSE recente registrada por você após um treino.`} Você pode interromper o acesso a qualquer momento.</p><button type="button" class="btn" data-readiness-sharing ${disabled}>${sharing.enabled ? 'Parar de compartilhar' : 'Compartilhar com meu treinador'}</button>` : '<p>Seu check-in está visível só para você. O compartilhamento fica disponível quando houver um treinador vinculado.</p>'}</div>`;
    }
  } else if (loading) {
    body = '<p role="status">Carregando check-in…</p>';
  }
  return `<section class="panel readiness-panel" data-readiness-panel ${loading || busy ? 'aria-busy="true"' : ''}><header class="section-top"><div><h2>Check-in de prontidão</h2>${data?.athlete?.name ? `<p>${esc(data.athlete.name)}</p>` : ''}</div>${data || error ? `<button type="button" class="btn small" data-readiness-refresh ${disabled}>Atualizar</button>` : ''}</header>${error ? `<p class="notice error" role="alert">${esc(error)}</p>` : ''}${notice ? `<p class="notice info" role="status">${esc(notice)}</p>` : ''}${body}</section>`;
}

export function createReadinessUI({ api, onRender = () => {} }) {
  let athleteId = null, data = null, generation = 0;
  let loading = false, busy = false, error = '', notice = '', draft = null;
  const endpoint = () => `/api/athletes/${encodeURIComponent(athleteId)}/readiness`;

  function reset() {
    generation++;
    athleteId = null;
    data = null;
    loading = busy = false;
    error = notice = '';
    draft = null;
  }

  async function open(id, { render = true } = {}) {
    reset();
    if (!id) return null;
    athleteId = id;
    const ticket = generation;
    loading = true;
    if (render) onRender();
    try {
      const result = await api(endpoint());
      if (ticket === generation) data = result;
    } catch (cause) {
      if (ticket === generation) error = cause?.message || 'Não foi possível consultar o check-in.';
    } finally {
      if (ticket === generation) {
        loading = false;
        if (render) onRender();
      }
    }
    return ticket === generation ? data : null;
  }

  async function save(route, body, success) {
    if (!data?.canEdit || loading || busy) return;
    const ticket = generation;
    busy = true;
    error = notice = '';
    onRender();
    try {
      const result = await api(`${endpoint()}/${route}`, { method: 'PUT', body });
      if (ticket === generation) {
        data = result;
        if (route === 'today') draft = null;
        notice = success;
      }
    } catch (cause) {
      if (ticket === generation) error = cause?.message || 'Não foi possível salvar o check-in.';
    } finally {
      if (ticket === generation) {
        busy = false;
        onRender();
      }
    }
  }

  function bind(root) {
    const panel = root?.matches?.('[data-readiness-panel]') ? root : root?.querySelector('[data-readiness-panel]');
    if (!panel) return;
    panel.querySelector('[data-readiness-refresh]')?.addEventListener('click', () => { if (!busy && !loading) void open(athleteId); });
    panel.querySelector('#readiness-daily-form')?.addEventListener('submit', event => {
      event.preventDefault();
      if (!data?.canEdit || busy || loading) return;
      const form = new FormData(event.currentTarget);
      const value = name => form.get(name) === '' || form.get(name) === null ? null : Number(form.get(name));
      draft = { sleepQuality: value('sleepQuality'), fatigue: value('fatigue'), discomfort: value('discomfort') };
      const current = data.latest?.date === data.today ? data.latest : null;
      void save('today', { date: data.today, version: current?.version ?? 0, ...draft }, 'Check-in salvo.');
    });
    panel.querySelector('[data-readiness-sharing]')?.addEventListener('click', () => {
      const sharing = data?.sharing;
      if (!sharing?.coachId) return;
      const enabled = !sharing.enabled;
      void save('sharing', { enabled, coachId: sharing.coachId, version: sharing.version }, enabled ? 'Compartilhamento autorizado.' : 'Compartilhamento interrompido.');
    });
  }

  return {
    open, refresh: options => open(athleteId, options), reset, bind, getData: () => data,
    render: () => renderReadinessPanel(data, { loading, busy, error, notice, draft }),
  };
}
