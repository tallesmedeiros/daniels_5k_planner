// Calendar mutations stay in the application. This controller only accepts
// gestures from the currently rendered, editable plan and keeps a private copy.
const DRAG_TYPE = 'application/x-cadencia-calendar-session';
const SESSION = '[data-calendar-session]';
const DAY = '[data-calendar-day]';
const MENU = '[data-calendar-menu]';
const positiveInteger = value => Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;

export function createCalendarInteractions({ getContext, onMove, onChooseDate, onCopy, onPaste, onError = () => {} }) {
  let root = null, ownerDocument = null, clipboard = null, dragging = null, popup = null;
  let menuAnchor = null, ignoredSession = null;
  let menuOrigin = null, dropTarget = null, ignoredClickUntil = 0, serial = 0;
  const removers = [];

  function context() {
    const value = getContext() || {};
    if (clipboard && clipboard.planId !== value.planId) clipboard = null;
    return value;
  }
  function editable(value = context()) { return Boolean(value.planId && value.editable && !value.busy); }
  function sameRevision(saved) {
    const current = context();
    return editable(current) && saved.planId === current.planId && saved.revision === current.revision;
  }
  function within(target, selector) {
    const node = target?.closest?.(selector);
    return node && root?.contains(node) ? node : null;
  }
  function sessionAt(target) {
    const node = within(target, SESSION);
    const week = positiveInteger(node?.dataset.calendarWeek);
    return node && week && node.dataset.calendarSession ? { node, week, sessionId: node.dataset.calendarSession } : null;
  }
  function dayAt(target) {
    let node = within(target, DAY);
    // The visible day menu repeats destination attributes for keyboard access.
    // Highlight its enclosing calendar cell when a drag passes over the button.
    if (node?.dataset.calendarMenu) node = within(node.parentElement, DAY) || node;
    const week = positiveInteger(node?.dataset.calendarWeek), day = positiveInteger(node?.dataset.calendarDay);
    return node && week && day && day <= 7 ? { node, week, day } : null;
  }
  function listen(node, name, callback, options) {
    node.addEventListener(name, callback, options);
    removers.push(() => node.removeEventListener(name, callback, options));
  }
  function close(restoreFocus = false) {
    const origin = menuOrigin;
    if (origin?.dataset?.calendarMenu) origin.setAttribute('aria-expanded', 'false');
    popup?.remove(); popup = null; menuOrigin = null; menuAnchor = null;
    if (restoreFocus && origin?.isConnected) origin.focus?.({preventScroll:true});
  }
  function clearDropTarget() { dropTarget?.classList.remove('calendar-drop-target'); dropTarget = null; }
  function clearDrag() {
    dragging?.node?.classList.remove('calendar-dragging');
    dragging = null; clearDropTarget();
  }
  function guarded(saved, operation) {
    if (!sameRevision(saved)) { close(); onError(new Error('O planejamento mudou. Abra novamente o menu do calendário.')); return; }
    try { operation(); } catch (error) { onError(error); }
  }
  function focusableItems() { return popup ? [...popup.querySelectorAll('button:not(:disabled)')] : []; }
  function showMenu(target, event, anchor = null) {
    const current = context();
    if (!editable(current)) return false;
    const session = sessionAt(target), day = dayAt(target);
    if (!session && !day) return false;
    close();
    const saved = { planId: current.planId, revision: current.revision };
    const menu = ownerDocument.createElement('div');
    menu.className = 'calendar-context-menu'; menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', session ? 'Ações da sessão de treino' : 'Ações do dia');
    menu.tabIndex = -1;
    const title = ownerDocument.createElement('p');
    title.className = 'calendar-context-title'; title.textContent = session ? 'Sessão de treino' : (anchor?.getAttribute?.('aria-label') || 'Dia do calendário');
    menu.appendChild(title);
    const addItem = (label, callback, disabled = false) => {
      const button = ownerDocument.createElement('button');
      button.type = 'button'; button.setAttribute('role', 'menuitem');
      button.textContent = label; button.disabled = disabled; button.tabIndex = -1;
      button.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
        guarded(saved, () => { close(true); callback(); });
      });
      menu.appendChild(button);
    };
    if (session) addItem('Copiar sessão', () => {
      const snapshot = onCopy({ week: session.week, sessionId: session.sessionId });
      if (snapshot) clipboard = { planId: saved.planId, snapshot: structuredClone(snapshot) };
    });
    if (day) addItem('Colar sessão neste dia', () => {
      if (clipboard?.planId !== context().planId) return;
      onPaste({ snapshot: structuredClone(clipboard.snapshot), week: day.week, day: day.day });
    }, !clipboard || clipboard.planId !== saved.planId);
    if (session && onChooseDate) addItem('Mover para outra data', () => {
      onChooseDate({week:session.week, sessionId:session.sessionId});
    });
    const note = ownerDocument.createElement('p'); note.className = 'calendar-context-note';
    note.textContent = clipboard ? 'A cópia será uma nova sessão, sem registros de execução.' : 'Copie uma sessão e abra o menu do dia de destino para colar.';
    menu.appendChild(note);
    popup = menu; menuOrigin = anchor || (ownerDocument.activeElement !== ownerDocument.body ? ownerDocument.activeElement : session?.node);
    if (menuOrigin?.dataset?.calendarMenu) menuOrigin.setAttribute('aria-expanded', 'true');
    ownerDocument.body.appendChild(menu);
    const rect = (anchor || target)?.getBoundingClientRect?.() || { left: 12, bottom: 12 };
    menuAnchor = {node:anchor || target, left:rect.left, bottom:rect.bottom};
    const keyboard = anchor || !event || (!event.clientX && !event.clientY);
    const x = keyboard ? rect.left : event.clientX, y = keyboard ? rect.bottom : event.clientY;
    const viewport = ownerDocument.defaultView;
    const width = menu.offsetWidth || 270, height = menu.offsetHeight || 180;
    menu.style.left = `${Math.max(8, Math.min(x, (viewport?.innerWidth || 1024) - width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, (viewport?.innerHeight || 768) - height - 8))}px`;
    (focusableItems()[0] || menu).focus({preventScroll:true});
    return true;
  }
  function onContextMenu(event) {
    if (showMenu(event.target, event)) { event.preventDefault(); event.stopPropagation(); }
  }
  function onClick(event) {
    if (Date.now() < ignoredClickUntil && ignoredSession === sessionAt(event.target)?.sessionId) {
      event.preventDefault(); event.stopPropagation(); return;
    }
    const trigger = within(event.target, MENU);
    if (trigger && showMenu(trigger, event, trigger)) { event.preventDefault(); event.stopPropagation(); }
  }
  function onKeyDown(event) {
    if (popup) {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(true); return; }
      if (event.key === 'Tab') { close(true); return; }
      if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); event.stopPropagation();
        const buttons = focusableItems(); if (!buttons.length) return;
        const index = buttons.indexOf(ownerDocument.activeElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
        buttons[next].focus(); return;
      }
    }
    if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
      if (showMenu(event.target, event, event.target)) { event.preventDefault(); event.stopPropagation(); }
    }
  }
  function onDragStart(event) {
    const session = sessionAt(event.target), current = context();
    if (!session) return;
    if (within(event.target, MENU) || !editable(current) || !event.dataTransfer) { event.preventDefault(); return; }
    close(); clearDrag();
    const token = `cadencia-${++serial}-${Date.now()}`;
    dragging = { ...session, planId: current.planId, revision: current.revision, token };
    try {
      event.dataTransfer.clearData();
      event.dataTransfer.setData(DRAG_TYPE, token); event.dataTransfer.effectAllowed = 'move';
    } catch (error) { clearDrag(); event.preventDefault(); onError(error); return; }
    ignoredSession=session.sessionId;
    session.node.classList.add('calendar-dragging'); ignoredClickUntil = Date.now() + 350;
  }
  function validDrag(event) {
    return dragging && sameRevision(dragging) && Array.from(event.dataTransfer?.types || []).includes(DRAG_TYPE);
  }
  function onDragOver(event) {
    const day = dayAt(event.target);
    if (!day || !validDrag(event)) { clearDropTarget(); return; }
    event.preventDefault(); event.dataTransfer.dropEffect = 'move';
    if (dropTarget !== day.node) { clearDropTarget(); dropTarget = day.node; dropTarget.classList.add('calendar-drop-target'); }
  }
  function onDrop(event) {
    const source = dragging, day = dayAt(event.target);
    if (!day || !validDrag(event) || event.dataTransfer.getData(DRAG_TYPE) !== source.token) { clearDrag(); return; }
    event.preventDefault(); event.stopPropagation(); clearDrag(); ignoredClickUntil = Date.now() + 350;
    try { onMove({ sourceWeek: source.week, sessionId: source.sessionId, targetWeek: day.week, targetDay: day.day }); }
    catch (error) { onError(error); }
  }
  function bind(element) {
    removers.splice(0).forEach(remove => remove()); close(); clearDrag();
    root = element; ownerDocument = root?.ownerDocument || null;
    const current = context();
    if (!root || !ownerDocument) return;
    // A render can happen while an API call still holds the busy lock. Preserve
    // the capability; handlers check the live lock again when a gesture starts.
    root.querySelectorAll(`${SESSION}:not(${MENU})`).forEach(node => node.setAttribute('draggable', String(Boolean(current.planId && current.editable))));
    listen(root, 'contextmenu', onContextMenu);
    listen(root, 'click', onClick, true);
    listen(root, 'dragstart', onDragStart);
    listen(root, 'dragover', onDragOver);
    listen(root, 'drop', onDrop);
    listen(root, 'dragend', () => { if (dragging) ignoredClickUntil = Date.now() + 350; clearDrag(); });
    listen(root, 'dragleave', event => { if (dropTarget && !dropTarget.contains(event.relatedTarget)) clearDropTarget(); });
    listen(ownerDocument, 'keydown', onKeyDown, true);
    listen(ownerDocument, 'pointerdown', event => { if (popup && !popup.contains(event.target)) close(); }, true);
    // On small screens the menu is a fixed action sheet. A delayed scroll
    // event or the mobile address bar resizing must not dismiss it.
    const closeFloating = event => {
      if (!popup || (event.type==='scroll' && popup.contains(event.target))) return;
      if (ownerDocument.defaultView?.matchMedia?.('(max-width: 760px)').matches) return;
      if (event.type==='scroll' && menuAnchor) {
        const pos = menuAnchor.node.getBoundingClientRect?.();
        if (pos && pos.left===menuAnchor.left && pos.bottom===menuAnchor.bottom) return;
      }
      close();
    };
    listen(ownerDocument, 'scroll', closeFloating, true);
    if (ownerDocument.defaultView) listen(ownerDocument.defaultView, 'resize', closeFloating);
  }
  function reset() { close(); clearDrag(); clipboard = null; ignoredClickUntil = 0; }
  return { bind, reset, close };
}
