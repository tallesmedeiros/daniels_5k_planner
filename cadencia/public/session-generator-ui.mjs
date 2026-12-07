import { LEVELS } from './catalog.mjs';
import {
  SESSION_GENERATOR_PHASES, SESSION_GENERATOR_SPORTS, SESSION_METHOD_LABELS,
  SESSION_MINUTES_BY_METHOD, SESSION_MINUTES_RANGE, sessionMethodsFor,
} from './session-methods.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const formatNumber = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const formatDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? value.split('-').reverse().join('/') : '';
const stageLabels = { warmup: 'Aquecimento', main: 'Parte principal', cooldown: 'Desaquecimento' };

function duration(minutes) {
  const seconds = Math.round(minutes * 60), remainder = seconds % 60, whole = Math.floor(seconds / 60);
  return [whole ? `${whole} min` : '', remainder ? `${remainder} s` : ''].filter(Boolean).join(' ') || '0 s';
}

function intensity(block) {
  const target = block.intensity ?? {};
  if (block.prescription === 'pace') return `${target.paceFast}–${target.paceSlow} min/km`;
  if (block.prescription === 'powerPct') return `${target.percentMin}–${target.percentMax}% de ${target.basis}`;
  return `PSE ${target.rpe}/10`;
}

function preview(proposal) {
  if (!proposal) return '';
  const { session, reference, actualMinutes, level, warnings } = proposal;
  const referenceLabel = reference.basis === 'PSE' ? 'PSE' : `${reference.label} · ${formatNumber.format(reference.value)} ${reference.unit} · ${formatDate(reference.assessedAt)}`;
  return `<section class="session-generator-preview" aria-labelledby="session-generator-name">
    <h3 id="session-generator-name">${escape(session.name)}</h3>
    <p>${escape(duration(actualMinutes))} · ${escape(LEVELS[level])} · ${escape(referenceLabel)}</p>
    ${warnings.length ? `<ul class="session-generator-warnings">${warnings.map(warning => `<li>${escape(warning)}</li>`).join('')}</ul>` : ''}
    <ol>${session.blocks.map(block => {
      const work = block.kind === 'interval' ? `${block.reps} × ${duration(block.work.value)}` : duration(block.work.value);
      const recovery = block.kind === 'interval' ? ` · ${duration(block.recovery.value)} de recuperação${block.lastRecovery ? ', inclusive na última repetição' : ' entre estímulos'}` : '';
      return `<li><strong>${escape(stageLabels[block.stage])}</strong><span>${escape(work)} · ${escape(intensity(block))}${escape(recovery)}</span></li>`;
    }).join('')}</ol>
    <button class="btn primary" type="button" data-use-session-proposal>Abrir no editor</button>
  </section>`;
}

function select(name, label, options, current) {
  return `<label class="field"><span>${label}</span><select name="${name}">${options.map(([id, title]) => `<option value="${escape(id)}"${id === current ? ' selected' : ''}>${escape(title)}</option>`).join('')}</select></label>`;
}

export function renderSessionGenerator(context, { proposal = null, pending = false, error = '' } = {}) {
  const { athleteName, sport, method, phase, minutes, date } = context;
  const day = formatDate(date);
  return `<header class="dialog-head"><div><h2 id="dialog-title">Gerar sessão</h2>${athleteName ? `<p class="subtle">${escape(athleteName)}${day ? ` · ${day}` : ''}</p>` : ''}</div><button type="button" class="icon-btn" data-action="close" aria-label="Fechar gerador de sessão">×</button></header>
  <div class="dialog-body session-generator" data-session-generator>
    <form data-session-generator-form>
      <fieldset${pending ? ' disabled' : ''}>
        <legend class="visually-hidden">Dados da sessão</legend>
        <div class="form-grid">
          ${select('sport', 'Modalidade', Object.entries(SESSION_GENERATOR_SPORTS), sport)}
          ${select('method', 'Tipo de sessão', sessionMethodsFor(sport).map(key => [key, SESSION_METHOD_LABELS[key]]), method)}
          ${select('phase', 'Fase da preparação', Object.entries(SESSION_GENERATOR_PHASES), phase)}
          <label class="field"><span>Minutos disponíveis</span><input name="minutes" type="number" min="${SESSION_MINUTES_BY_METHOD[method]}" max="${SESSION_MINUTES_RANGE.max}" step="1" value="${escape(minutes)}" required></label>
        </div>
        <button type="submit" class="btn${proposal ? '' : ' primary'}">${pending ? 'Gerando…' : 'Gerar prévia'}</button>
      </fieldset>
    </form>
    <p class="error-summary" role="alert" data-session-generator-error>${escape(error)}</p>
    <div aria-live="polite" aria-busy="${pending}" data-session-generator-result>${preview(proposal)}</div>
  </div>`;
}

export function createSessionGeneratorUI({ api, openDialog, getDialog = () => document.querySelector('#dialog'), onGenerated }) {
  let current = null;
  const isMounted = context => current === context && getDialog()?.open !== false && !!getDialog()?.querySelector('[data-session-generator]');

  function render(context) {
    openDialog(renderSessionGenerator(context, context));
    const node = getDialog()?.querySelector('[data-session-generator]');
    const form = node?.querySelector('[data-session-generator-form]');
    const result = node?.querySelector('[data-session-generator-result]');
    const error = node?.querySelector('[data-session-generator-error]');
    if (!node || !form || !result || !error) return;

    function clearPreview() {
      context.proposal = null;
      context.error = '';
      result.replaceChildren();
      error.textContent = '';
    }
    form.addEventListener('input', event => {
      if (event.target.name !== 'minutes') return;
      context.minutes = event.target.value;
      clearPreview();
    });
    form.addEventListener('change', event => {
      const { name, value } = event.target;
      if (name === 'sport') {
        context.sport = value;
        if (!sessionMethodsFor(value).includes(context.method)) context.method = 'easy';
      } else if (name === 'method') context.method = value;
      else if (name === 'phase') context.phase = value;
      else return;
      clearPreview();
      if (name !== 'phase') render(context);
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (context.pending || !form.reportValidity()) return;
      const { sport, method, phase, date } = context;
      const minutes = Number(form.elements.namedItem('minutes').value);
      context.minutes = minutes;
      context.pending = true;
      clearPreview();
      render(context);
      try {
        const reply = await api(`/api/athletes/${encodeURIComponent(context.athleteId)}/session-proposal`, {
          method: 'POST', body: { sport, method, phase, minutes, ...(date ? { date } : {}) },
        });
        if (!Array.isArray(reply?.proposal?.session?.blocks) || !Array.isArray(reply.proposal.levels)) throw new Error('O servidor não retornou uma proposta válida.');
        context.proposal = reply.proposal;
      } catch (cause) {
        context.error = cause?.message || 'Não foi possível gerar a sessão.';
      } finally {
        context.pending = false;
        if (isMounted(context)) render(context);
      }
    });
    node.querySelector('[data-use-session-proposal]')?.addEventListener('click', () => {
      if (!isMounted(context) || context.pending || !context.proposal) return;
      const { session, type, levels } = context.proposal;
      try {
        onGenerated({ session, type, levels });
        current = null;
      } catch (cause) {
        error.textContent = cause?.message || 'Não foi possível abrir a proposta no editor.';
      }
    });
  }

  function open({ athleteId, athleteName, phase, defaultSport, date } = {}) {
    if (!athleteId) throw new Error('Abra o planejamento de um atleta para gerar uma sessão.');
    current = {
      athleteId, athleteName, date, phase: Object.hasOwn(SESSION_GENERATOR_PHASES, phase) ? phase : 'Base',
      sport: Object.hasOwn(SESSION_GENERATOR_SPORTS, defaultSport) ? defaultSport : 'run', method: 'easy', minutes: 40,
      pending: false, proposal: null, error: '',
    };
    render(current);
  }

  return { open, reset: () => { current = null; } };
}
