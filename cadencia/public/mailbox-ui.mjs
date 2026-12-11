const endpoint = '/api/mailbox';
const folders = { inbox: 'Recebidas', sent: 'Enviadas' };
const subjectLimit = 120;
const bodyLimit = 4000;
const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);
const messagePath = id => `${endpoint}/${encodeURIComponent(id)}`;

function renderDate(value) {
  const date = new Date(value || NaN);
  return Number.isFinite(+date) ? `<time datetime="${esc(value)}">${esc(dateFormat.format(date))}</time>` : '';
}

function renderMessageRow(message, folder, disabled) {
  const name = folder === 'inbox' ? message.senderName : message.recipientName;
  const prefix = folder === 'inbox' ? 'De' : 'Para';
  const id = esc(message.id);
  return `<li>
    <button type="button" class="mailbox-row${message.unread ? ' mailbox-row-unread' : ''}" data-mailbox-message="${id}"
      aria-labelledby="mailbox-subject-${id}" aria-describedby="mailbox-meta-${id}"${disabled}>
      <span id="mailbox-subject-${id}" class="mailbox-subject">${esc(message.subject)}</span>
      <span id="mailbox-meta-${id}" class="mailbox-row-meta">
        <span>${prefix} ${esc(name)}</span>
        ${message.unread ? '<span class="mailbox-unread-label">Não lida</span>' : ''}
        ${renderDate(message.createdAt)}
      </span>
    </button>
  </li>`;
}

function renderForm(draft, disabled) {
  const compose = draft.kind === 'compose';
  return `<form data-mailbox-form class="mailbox-form"${draft.blocked ? ' aria-describedby="mailbox-blocked"' : ''}>
    ${draft.blocked ? '<p id="mailbox-blocked" class="notice info" role="status">O vínculo mudou. O envio deste rascunho foi desativado. Você pode copiar o texto antes de cancelar.</p>' : ''}
    ${compose ? `
      ${draft.recipient ? `<p class="mailbox-byline">Para <strong>${esc(draft.recipient.name)}</strong></p>` : ''}
      <div class="field">
        <label for="mailbox-subject">Assunto</label>
        <input id="mailbox-subject" name="subject" type="text" value="${esc(draft.subject)}" maxlength="${subjectLimit}" required${disabled}>
      </div>` : ''}
    <div class="field">
      <label for="mailbox-body">${compose ? 'Mensagem' : 'Resposta'}</label>
      <textarea id="mailbox-body" name="body" rows="7" maxlength="${bodyLimit}" required${disabled}>
${esc(draft.body)}</textarea>
    </div>
    <div class="button-group mailbox-actions">
      <button class="btn primary" type="submit"${draft.blocked ? ' disabled' : disabled}>Enviar</button>
      <button class="btn" type="button" data-mailbox-action="cancel"${disabled}>Cancelar</button>
    </div>
  </form>`;
}

export function createMailboxUI({ api, onRender = () => {}, onUnread = () => {}, toast = () => {} }) {
  let folder = 'inbox', screen = 'list', messages = [], nextCursor = null;
  let recipient = null, listLoaded = false, activeId = null, detail = null, draft = null;
  let error = '', request = null, panel = null, focusTarget = null;

  const hasUnsavedMessage = () => !!draft && Boolean(draft.subject || draft.body);
  const focus = selector => { focusTarget = { selector }; };

  function reset() {
    folder = 'inbox';
    screen = 'list';
    messages = [];
    nextCursor = recipient = activeId = detail = draft = request = panel = focusTarget = null;
    listLoaded = false;
    error = '';
  }

  function connectionChanged() {
    request = recipient = focusTarget = null;
    error = '';
    if (detail) detail = { ...detail, canReply: false };
    if (draft) draft = { ...draft, blocked: true, recipient: null };
    onRender();
  }

  function reportUnread(data) {
    if (Number.isInteger(data?.unreadCount) && data.unreadCount >= 0) onUnread(data.unreadCount);
  }

  async function run(action, fallbackError) {
    if (request) return;
    const ticket = {};
    request = ticket;
    error = '';
    onRender();
    try {
      await action(ticket);
    } catch (cause) {
      if (request === ticket) error = cause?.message || fallbackError;
    } finally {
      if (request === ticket) {
        request = null;
        if (error) focus('[data-mailbox-error]');
        onRender();
      }
    }
  }

  function useList(target) {
    if (target !== folder) {
      messages = [];
      nextCursor = null;
      listLoaded = false;
    }
    folder = target;
    screen = 'list';
    activeId = detail = null;
  }

  async function fetchList(ticket, cursor = null) {
    const params = new URLSearchParams({ folder });
    if (cursor) params.set('cursor', cursor);
    const data = await api(`${endpoint}?${params}`);
    if (request !== ticket) return;
    if (cursor) {
      const byId = new Map(messages.map(message => [message.id, message]));
      for (const message of data.messages) byId.set(message.id, message);
      messages = [...byId.values()];
    } else {
      messages = data.messages;
    }
    nextCursor = data.nextCursor === cursor ? null : data.nextCursor;
    recipient = data.recipient;
    listLoaded = true;
    reportUnread(data);
  }

  function loadList(target = folder, more = false) {
    if (request || more && !nextCursor) return;
    useList(target);
    const cursor = more ? nextCursor : null;
    return run(ticket => fetchList(ticket, cursor), 'Não foi possível atualizar a caixa de mensagens.');
  }

  function open() {
    if (request || hasUnsavedMessage() || draft?.blocked) {
      if (!request) focus(draft.kind === 'compose' && !draft.subject ? '#mailbox-subject' : '#mailbox-body');
      onRender();
      return;
    }
    draft = null;
    return loadList('inbox');
  }

  async function markRead(ticket, id) {
    const data = await api(`${messagePath(id)}/read`, { method: 'PATCH' });
    if (request !== ticket) return;
    detail = data.message;
    messages = messages.map(message => message.id === id ? { ...message, unread: false } : message);
    reportUnread(data);
  }

  function openMessage(id) {
    if (request || !id) return;
    screen = 'detail';
    activeId = id;
    detail = draft = null;
    return run(async ticket => {
      const data = await api(messagePath(id));
      if (request !== ticket) return;
      detail = data.message;
      if (detail.unread) await markRead(ticket, id);
      if (request === ticket) focus('[data-mailbox-detail-title]');
    }, 'Não foi possível abrir ou marcar a mensagem como lida.');
  }

  function backToList() {
    const previous = activeId;
    useList(folder);
    error = '';
    if (previous && messages.some(message => message.id === previous)) {
      focus(`[data-mailbox-message="${CSS.escape(previous)}"]`);
    } else {
      focus(`[data-mailbox-folder="${folder}"]`);
    }
    onRender();
  }

  function toggleForm(kind) {
    if (kind === 'compose') {
      if (!recipient) return;
      screen = 'compose';
      draft = { kind, recipient, subject: '', body: '' };
      focus('#mailbox-subject');
    } else {
      if (!detail?.canReply) return;
      draft = { kind, body: '' };
      focus('#mailbox-body');
    }
    error = '';
    onRender();
  }

  function cancelForm(win) {
    if (hasUnsavedMessage() && !win.confirm('Descartar a mensagem que você está escrevendo?')) return;
    const { kind, blocked } = draft;
    draft = null;
    if (kind === 'compose') {
      backToList();
      if (blocked) void loadList();
    } else {
      error = '';
      focus(blocked ? '[data-mailbox-detail-title]' : '[data-mailbox-action="reply"]');
      onRender();
    }
  }

  function send(form) {
    if (request || !draft || draft.blocked) return;
    const editing = draft;
    if (editing.kind === 'compose') editing.subject = form.elements.subject.value;
    editing.body = form.elements.body.value;
    const compose = editing.kind === 'compose';
    const text = editing.body.trim();
    const subject = editing.subject?.trim();
    if (!text || compose && !subject) {
      error = compose ? 'Preencha o assunto e a mensagem.' : 'Escreva sua resposta.';
      focus('[data-mailbox-error]');
      onRender();
      return;
    }
    const path = compose ? endpoint : `${messagePath(activeId)}/reply`;
    const payload = compose ? { recipientId: editing.recipient.id, subject, body: text } : { body: text };
    const key = JSON.stringify(payload);
    if (editing.submission?.key !== key) {
      editing.submission = { key, requestId: form.ownerDocument.defaultView.crypto.randomUUID() };
    }
    const body = { ...payload, requestId: editing.submission.requestId };
    return run(async ticket => {
      await api(path, { method: 'POST', body });
      if (request !== ticket) return;
      draft = null;
      useList('sent');
      toast('Mensagem enviada.');
      try {
        await fetchList(ticket);
      } catch {
        if (request === ticket) error = 'Mensagem enviada. Atualize a lista para ver o novo item.';
      }
      if (request === ticket) focus('[data-mailbox-folder="sent"]');
    }, 'Não foi possível enviar a mensagem.');
  }

  function removeMessage(win) {
    if (!detail || !win.confirm('Excluir esta mensagem da sua caixa?')) return;
    const id = detail.id;
    return run(async ticket => {
      const data = await api(messagePath(id), { method: 'DELETE' });
      if (request !== ticket) return;
      messages = messages.filter(message => message.id !== id);
      useList(folder);
      focus(`[data-mailbox-folder="${folder}"]`);
      reportUnread(data);
      toast('Mensagem excluída.');
    }, 'Não foi possível excluir a mensagem.');
  }

  function renderList(disabled) {
    let content = '';
    if (messages.length) {
      content = `<ul class="mailbox-list">${messages.map(message => renderMessageRow(message, folder, disabled)).join('')}</ul>`;
    } else if (listLoaded && !request) {
      content = `<p class="empty-state">${folder === 'inbox' ? 'Nenhuma mensagem recebida.' : 'Nenhuma mensagem enviada.'}</p>`;
    }
    return `<div class="mailbox-toolbar">
      <div class="button-group mailbox-actions" role="group" aria-label="Pastas">
        ${Object.entries(folders).map(([value, label]) => `<button class="btn${folder === value ? ' primary' : ''}" type="button" data-mailbox-folder="${value}" aria-pressed="${folder === value}"${disabled}>${label}</button>`).join('')}
      </div>
      <div class="button-group mailbox-actions">
        <button class="btn" type="button" data-mailbox-action="refresh"${disabled}>Atualizar</button>
        ${recipient ? `<button class="btn" type="button" data-mailbox-action="compose"${disabled}>Nova mensagem</button>` : ''}
      </div>
    </div>
    ${content}
    ${nextCursor ? `<div class="mailbox-more"><button class="btn" type="button" data-mailbox-action="more"${disabled}>Carregar mais</button></div>` : ''}`;
  }

  function renderDetail(disabled) {
    return `<div class="button-group mailbox-actions">
      <button type="button" class="btn small" data-mailbox-action="back"${disabled}>Voltar</button>
      ${detail && !draft ? `<button type="button" class="btn small danger" data-mailbox-action="delete"${disabled}>Excluir</button>` : ''}
    </div>
    ${detail ? `<article class="mailbox-detail">
      <h2 data-mailbox-detail-title tabindex="-1">${esc(detail.subject)}</h2>
      <p class="mailbox-byline">De <strong>${esc(detail.senderName)}</strong> · Para <strong>${esc(detail.recipientName)}</strong> ${renderDate(detail.createdAt)}</p>
      <p class="mailbox-body">${esc(detail.body)}</p>
      ${draft ? renderForm(draft, disabled) : `<div class="button-group mailbox-actions">
        ${detail.canReply ? `<button class="btn primary" type="button" data-mailbox-action="reply"${disabled}>Responder</button>` : ''}
        ${detail.unread ? `<button class="btn" type="button" data-mailbox-action="read"${disabled}>Marcar como lida</button>` : ''}
      </div>`}
    </article>` : !request ? `<button type="button" class="btn" data-mailbox-action="retry">Tentar novamente</button>` : ''}`;
  }

  function render() {
    const active = panel?.ownerDocument.activeElement;
    if (!focusTarget && !request && panel?.contains(active) && active.matches('[name="subject"], [name="body"]')) {
      focusTarget = { selector: `#${active.id}`, start: active.selectionStart, end: active.selectionEnd };
    }
    const disabled = request ? ' disabled' : '';
    const content = screen === 'compose' ? `<h2>Nova mensagem</h2>${renderForm(draft, disabled)}`
      : screen === 'detail' ? renderDetail(disabled) : renderList(disabled);
    return `<div class="page-heading"><h1>Caixa de mensagens</h1></div>
      <section class="panel mailbox-panel" data-mailbox${request ? ' aria-busy="true"' : ''} aria-label="Mensagens">
        ${error ? `<p class="notice error" role="alert" tabindex="-1" data-mailbox-error>${esc(error)}</p>` : ''}
        ${request ? '<p class="subtle mailbox-loading" role="status">Aguarde…</p>' : ''}
        ${content}
      </section>`;
  }

  function bind(root) {
    const nextPanel = root?.matches?.('[data-mailbox]') ? root : root?.querySelector('[data-mailbox]');
    if (!nextPanel || panel === nextPanel) return;
    panel = nextPanel;
    const form = panel.querySelector('[data-mailbox-form]');
    form?.addEventListener('input', event => {
      if (draft && ['subject', 'body'].includes(event.target.name)) draft[event.target.name] = event.target.value;
    });
    form?.addEventListener('submit', event => {
      event.preventDefault();
      void send(event.currentTarget);
    });
    panel.addEventListener('click', event => {
      const target = event.target.closest('button');
      if (!target || target.disabled || request) return;
      const win = target.ownerDocument.defaultView;
      if (target.dataset.mailboxFolder) {
        if (target.dataset.mailboxFolder !== folder) void loadList(target.dataset.mailboxFolder);
        return;
      }
      if (target.dataset.mailboxMessage) {
        void openMessage(target.dataset.mailboxMessage);
        return;
      }
      switch (target.dataset.mailboxAction) {
        case 'refresh': void loadList(); break;
        case 'more': void loadList(folder, true); break;
        case 'back': if (draft) cancelForm(win); else backToList(); break;
        case 'compose': toggleForm('compose'); break;
        case 'reply': toggleForm('reply'); break;
        case 'cancel': cancelForm(win); break;
        case 'delete': void removeMessage(win); break;
        case 'retry': void openMessage(activeId); break;
        case 'read': void run(ticket => markRead(ticket, activeId), 'Não foi possível marcar a mensagem como lida.'); break;
      }
    });
    const target = !request && focusTarget ? panel.querySelector(focusTarget.selector) : null;
    if (target) {
      target.focus();
      if (focusTarget.start != null) target.setSelectionRange(focusTarget.start, focusTarget.end);
    }
    if (!request) focusTarget = null;
  }

  return { open, render, bind, reset, connectionChanged, hasUnsavedMessage };
}
