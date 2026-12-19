import { classifyTemplate, LEVELS, SESSION_TYPES } from './catalog.mjs';
import { isStrengthAllocation } from './validation.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const sports = { run: 'Corrida', bike: 'Ciclismo', swim: 'Natação', strength: 'Musculação', other: 'Outra atividade' };
const shortDate = new Intl.DateTimeFormat('pt-BR', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' });

const sessionDate = (start, week, day) => {
  const date = new Date(`${start}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + (week - 1) * 7 + day - 1);
  return Number.isNaN(+date) ? '' : shortDate.format(date);
};

export function planLibraryCandidates(document, { scope = 'week', selectedWeek = 1, level = 'beginner' } = {}) {
  const entries = scope === 'plan' ? Object.entries(document?.schedule ?? {}) : [[selectedWeek, document?.schedule?.[selectedWeek]]];
  return entries.flatMap(([week, slots]) => (slots ?? [])
    .filter(slot => slot?.custom && !isStrengthAllocation(slot))
    .map(slot => ({
      sessionId: slot.id, week: Number(week), day: slot.day, time: slot.time,
      date: sessionDate(document.start, Number(week), slot.day), sport: slot.sport,
      name: slot.custom.name, combination: slot.combination?.name, combinationId: slot.combination?.id, order: slot.combination?.order,
      type: slot.classification === 'L' ? 'long' : classifyTemplate(slot.custom).type,
      levels: [Object.hasOwn(LEVELS, level) ? level : 'beginner'],
    })))
    .sort((a, b) => a.week - b.week || a.day - b.day || (a.time || '').localeCompare(b.time || '') ||
      a.combinationId && a.combinationId === b.combinationId && a.order - b.order || a.sessionId.localeCompare(b.sessionId));
}

/** Existing callers still receive one page; the library screen loads all pages. */
export async function fetchAthleteLibrary(api, athleteId) {
  const path = `/api/library?athleteId=${encodeURIComponent(athleteId)}`;
  const first = await api(`${path}&personalCursor=start`);
  const sessions = [...first.personalSessions];
  let cursor = first.personalNextCursor;
  while (cursor) {
    const page = await api(`${path}&personalCursor=${encodeURIComponent(cursor)}`);
    sessions.push(...page.personalSessions);
    if (page.personalNextCursor === cursor) throw Error('Não foi possível abrir todas as sessões da biblioteca.');
    cursor = page.personalNextCursor;
  }
  sessions.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || b.id.localeCompare(a.id));
  return { ...first, personalSessions: sessions };
}

function renderCandidate(session, index) {
  const when = [`Semana ${session.week}`, session.date, session.time, sports[session.sport]].filter(Boolean).join(' · ');
  const description = session.combination ? `${when} · ${session.combination}, etapa ${session.order}` : when;
  return `<div class="plan-library-session" data-library-batch-item="${esc(session.sessionId)}">
    <label class="check-label plan-library-session-name">
      <input type="checkbox" data-library-batch-select checked>
      <span><strong>${esc(session.name)}</strong><small>${esc(description)}</small></span>
    </label>
    <label class="field">
      <span>Tipo de treinamento</span>
      <select aria-label="Tipo de treinamento de ${esc(session.name)}" data-library-batch-type>${Object.entries(SESSION_TYPES).map(([type, label]) =>
        `<option value="${type}"${type === session.type ? ' selected' : ''}>${esc(label)}</option>`).join('')}</select>
    </label>
    <fieldset class="plan-library-levels">
      <legend>Níveis de ${esc(session.name)}</legend>
      ${Object.entries(LEVELS).map(([level, label]) => `<label class="check-label">
        <input type="checkbox" name="plan-library-level-${index}" value="${level}" data-library-batch-level${session.levels.includes(level) ? ' checked' : ''}>
        ${esc(label)}</label>`).join('')}
    </fieldset>
  </div>`;
}

function renderPreview(context, sessions, scope) {
  return `<header class="dialog-head"><div><h2 id="dialog-title">Salvar sessões na biblioteca</h2>
    <p class="muted">Biblioteca particular de ${esc(context.athleteName || context.document.athlete)}</p></div>
    <button type="button" class="icon-btn" data-action="close" aria-label="Fechar janela">×</button></header>
    <form class="plan-library-batch" id="plan-library-batch">
      <div class="dialog-body">
        <p>Selecione as prescrições personalizadas que deseja reutilizar. As etapas de um combinado são salvas separadamente, sem dia, horário ou transição.</p>
        <div class="plan-library-batch-controls">
          <label class="field"><span>Período</span><select data-library-batch-scope>
            <option value="week"${scope === 'week' ? ' selected' : ''}>Semana ${context.selectedWeek}</option>
            <option value="plan"${scope === 'plan' ? ' selected' : ''}>Planejamento inteiro</option>
          </select></label>
          ${sessions.length ? '<button type="button" class="btn" data-library-batch-toggle>Desmarcar todas</button>' : ''}
        </div>
        <p data-library-batch-count role="status"></p>
        <div data-library-batch-error class="error-summary" role="alert" tabindex="-1"></div>
        ${sessions.length ? `<div class="plan-library-session-list">${sessions.map(renderCandidate).join('')}</div>` : '<p class="empty-state">Nenhuma sessão personalizada com prescrição neste período.</p>'}
      </div>
      <footer class="dialog-foot">
        <button type="button" class="btn" data-action="close">Cancelar</button>
        <button class="btn primary" type="submit"${sessions.length ? '' : ' disabled'}>Salvar selecionadas</button>
      </footer>
    </form>`;
}

export function createPlanLibraryUI({ api, openDialog, closeDialog, toast, onChanged = async () => {}, getContext }) {
  function open({ scope = 'week' } = {}) {
    const context = getContext();
    if (!context?.canEdit || !context.planId || !context.athleteId || !context.document) return false;
    const captured = structuredClone(context);
    let lastRequest = null;

    function show(activeScope) {
      const sessions = planLibraryCandidates(captured.document, { scope: activeScope, selectedWeek: captured.selectedWeek, level: captured.level });
      openDialog(renderPreview(captured, sessions, activeScope));
      const form = document.querySelector('#plan-library-batch');
      const toggle = form.querySelector('[data-library-batch-toggle]');
      const submit = form.querySelector('[type="submit"]');
      const count = form.querySelector('[data-library-batch-count]');
      const error = form.querySelector('[data-library-batch-error]');
      const records = [...form.querySelectorAll('[data-library-batch-item]')];
      const boxes = records.map(record => record.querySelector('[data-library-batch-select]'));
      let inProgress = false;

      const refresh = () => {
        const selected = boxes.filter(box => box.checked).length;
        count.textContent = `${selected} de ${boxes.length} sessões selecionadas.`;
        submit.disabled = inProgress || selected === 0;
        if (toggle) toggle.textContent = selected === boxes.length ? 'Desmarcar todas' : 'Selecionar todas';
      };
      const showError = message => {
        error.textContent = message;
        error.focus();
      };
      function busy(value) {
        inProgress = value;
        form.closest('dialog')?.setAttribute('aria-busy', String(value));
        for (const control of form.querySelectorAll('button, input, select')) control.disabled = value;
        refresh();
      }
      function readItems() {
        return records.flatMap((record, index) => boxes[index].checked ? [{
          sessionId: record.dataset.libraryBatchItem,
          type: record.querySelector('[data-library-batch-type]').value,
          levels: [...record.querySelectorAll('[data-library-batch-level]:checked')].map(input => input.value),
        }] : []);
      }
      form.querySelector('[data-library-batch-scope]').addEventListener('change', event => show(event.target.value));
      form.addEventListener('change', refresh);
      toggle?.addEventListener('click', () => {
        const checked = boxes.some(box => !box.checked);
        boxes.forEach(box => { box.checked = checked; });
        refresh();
      });
      form.addEventListener('submit', async event => {
        event.preventDefault();
        if (inProgress) return;
        const items = readItems();
        if (!items.length) return;
        if (items.some(item => !item.levels.length)) {
          showError('Escolha pelo menos um nível para cada sessão selecionada.');
          return;
        }
        const current = getContext();
        if (!current?.canEdit || current.planId !== captured.planId || current.athleteId !== captured.athleteId || current.version !== captured.version) {
          showError('O planejamento mudou. Reabra a seleção para conferir as sessões.');
          return;
        }
        const requestKey = JSON.stringify(items);
        if (lastRequest?.key !== requestKey) lastRequest = { key: requestKey, batchId: crypto.randomUUID() };
        error.textContent = '';
        busy(true);
        let result;
        try {
          result = await api(`/api/athletes/${encodeURIComponent(captured.athleteId)}/library/batch`, {
            method: 'POST',
            body: { planId: captured.planId, version: captured.version, batchId: lastRequest.batchId, document: captured.document, items },
          });
        } catch (cause) {
          showError(cause.message || 'Não foi possível salvar as sessões. Confira a seleção e tente novamente.');
          return;
        } finally {
          busy(false);
        }
        closeDialog();
        const savedCount = result.saved.length;
        toast(savedCount === 1 ? 'Sessão salva na biblioteca do atleta.' : `${savedCount} sessões salvas na biblioteca do atleta.`);
        try { await onChanged(result); }
        catch { toast('Sessões salvas. Reabra a biblioteca do atleta para atualizar a lista.'); }
      });
      refresh();
    }
    show(scope === 'plan' ? 'plan' : 'week');
    return true;
  }

  return { open };
}
