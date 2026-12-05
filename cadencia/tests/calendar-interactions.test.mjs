import test from 'node:test';
import assert from 'node:assert/strict';
import { createCalendarInteractions } from '../public/calendar-interactions.mjs';

class Events {
  listeners = new Map();
  addEventListener(name, handler) { if (!this.listeners.has(name)) this.listeners.set(name, new Set()); this.listeners.get(name).add(handler); }
  removeEventListener(name, handler) { this.listeners.get(name)?.delete(handler); }
  emit(name, options = {}) {
    const event = { target: this, preventDefault() { this.prevented = true; }, stopPropagation() { this.stopped = true; }, ...options };
    for (const handler of [...(this.listeners.get(name) || [])]) handler(event);
    return event;
  }
}
class Node extends Events {
  constructor(tag, document, dataset = {}) {
    super(); this.tagName = tag; this.ownerDocument = document; this.dataset = dataset; this.children = []; this.parentNode = null;
    this.style = {}; this.attributes = {}; this.disabled = false; this.className = ''; this.textContent = '';
    const classes = new Set(); this.classList = { add: value => classes.add(value), remove: value => classes.delete(value), contains: value => classes.has(value) };
  }
  get parentElement() { return this.parentNode; }
  get isConnected() { return this === this.ownerDocument.body || Boolean(this.parentNode?.isConnected); }
  appendChild(node) { node.parentNode = this; this.children.push(node); return node; }
  remove() { if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(node => node !== this); this.parentNode = null; }
  contains(node) { return node === this || this.children.some(child => child.contains(node)); }
  matches(selector) {
    if (selector === 'button:not(:disabled)') return this.tagName === 'button' && !this.disabled;
    if (selector === '[data-calendar-session]:not([data-calendar-menu])') return 'calendarSession' in this.dataset && !('calendarMenu' in this.dataset);
    const match = selector.match(/^\[data-([a-z-]+)\]$/);
    return Boolean(match && match[1].replace(/-([a-z])/g, (_, character) => character.toUpperCase()) in this.dataset);
  }
  closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest(selector); }
  querySelectorAll(selector) { return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.querySelectorAll(selector)]); }
  setAttribute(name, value) { this.attributes[name] = value; }
  focus() { this.ownerDocument.activeElement = this; }
  getBoundingClientRect() { return { left: 40, bottom: 80 }; }
}
function fixture(overrides = {}) {
  const document = new Events(); document.defaultView = Object.assign(new Events(), { innerWidth: 900, innerHeight: 600 });
  document.createElement = tag => new Node(tag, document); document.body = document.createElement('body'); document.activeElement = document.body;
  const root = document.body.appendChild(document.createElement('main'));
  const day1 = root.appendChild(new Node('div', document, { calendarWeek: '1', calendarDay: '2' }));
  const card = day1.appendChild(new Node('button', document, { calendarWeek: '1', calendarSession: 'session-1' }));
  const label = card.appendChild(new Node('span', document));
  const sessionMenu = day1.appendChild(new Node('button', document, { calendarMenu: 'session', calendarWeek: '1', calendarSession: 'session-1' }));
  const day2 = root.appendChild(new Node('div', document, { calendarWeek: '2', calendarDay: '5' }));
  const dayMenu = day2.appendChild(new Node('button', document, { calendarMenu: 'day', calendarWeek: '2', calendarDay: '5' }));
  const calls = { move: [], copy: [], paste: [], error: [] };
  const context = { planId: 'plan-a', revision: 1, editable: true, busy: false };
  const snapshot = { sport: 'run', custom: { name: 'Corrida', blocks: [{ duration: 20 }] } };
  const controller = createCalendarInteractions({ getContext: () => context,
    onMove: value => calls.move.push(value),
    onCopy: value => { calls.copy.push(value); return snapshot; },
    onPaste: value => calls.paste.push(value), onError: error => calls.error.push(error), ...overrides });
  controller.bind(root);
  const menu = () => document.body.children.find(node => node.className === 'calendar-context-menu');
  const item = text => menu()?.children.find(node => node.tagName === 'button' && node.textContent.startsWith(text));
  return { document, root, day1, day2, card, label, sessionMenu, dayMenu, calls, context, snapshot, controller, menu, item };
}
function transfer(initial = {}) {
  const values = new Map(Object.entries(initial));
  return { get types() { return [...values.keys()]; }, clearData() { values.clear(); }, setData(key, value) { values.set(key, value); }, getData(key) { return values.get(key) || ''; } };
}
function copy(f) { f.root.emit('contextmenu', { target: f.label, clientX: 110, clientY: 120 }); f.item('Copiar').emit('click'); }

test('right-click copies the selected session and pastes an independent snapshot into another week', () => {
  const f = fixture();
  const event = f.root.emit('contextmenu', { target: f.label, clientX: 110, clientY: 120 });
  assert.equal(event.prevented, true); assert.equal(f.item('Colar').disabled, true);
  f.item('Copiar').emit('click'); f.snapshot.custom.blocks[0].duration = 90;
  f.root.emit('contextmenu', { target: f.day2, clientX: 200, clientY: 250 }); f.item('Colar').emit('click');
  assert.deepEqual(f.calls.copy, [{ week: 1, sessionId: 'session-1' }]);
  assert.deepEqual(f.calls.paste[0], { snapshot: { sport: 'run', custom: { name: 'Corrida', blocks: [{ duration: 20 }] } }, week: 2, day: 5 });
  f.calls.paste[0].snapshot.custom.blocks[0].duration = 500;
  f.context.revision++; f.controller.bind(f.root);
  f.root.emit('click', { target: f.dayMenu }); f.item('Colar').emit('click');
  assert.equal(f.calls.paste[1].snapshot.custom.blocks[0].duration, 20);
});

test('clipboard survives a calendar rebind but is cleared for a different plan and reset', () => {
  const f = fixture(); copy(f); f.controller.bind(f.root);
  f.root.emit('contextmenu', { target: f.day2 }); assert.equal(f.item('Colar').disabled, false);
  f.context.planId = 'plan-b'; f.controller.bind(f.root);
  f.root.emit('contextmenu', { target: f.day2 }); assert.equal(f.item('Colar').disabled, true);
  copy(f); f.controller.reset(); f.root.emit('contextmenu', { target: f.day2 }); assert.equal(f.item('Colar').disabled, true);
});

test('visible menu buttons and keyboard menu retain focus and support arrow/Escape navigation', () => {
  const f = fixture(); f.sessionMenu.focus();
  const event = f.root.emit('click', { target: f.sessionMenu });
  assert.equal(event.prevented, true); assert.equal(event.stopped, true);
  assert.equal(f.sessionMenu.attributes['aria-expanded'], 'true');
  assert.equal(f.document.activeElement, f.item('Copiar'));
  f.document.emit('keydown', { key: 'Escape' }); assert.equal(f.menu(), undefined); assert.equal(f.document.activeElement, f.sessionMenu);
  assert.equal(f.sessionMenu.attributes['aria-expanded'], 'false');
  copy(f); f.card.focus();
  f.document.emit('keydown', { target: f.card, key: 'F10', shiftKey: true });
  f.document.emit('keydown', { target: f.item('Copiar'), key: 'ArrowDown' }); assert.equal(f.document.activeElement, f.item('Colar'));
  f.document.emit('keydown', { key: 'Home' }); assert.equal(f.document.activeElement, f.item('Copiar'));
  f.document.emit('keydown', { key: 'End' }); assert.equal(f.document.activeElement, f.item('Colar'));
  f.document.emit('keydown', { key: 'Escape' }); assert.equal(f.document.activeElement, f.card);
  f.document.emit('keydown', { target: f.dayMenu, key: 'ContextMenu' }); assert.ok(f.menu());
  f.document.emit('pointerdown', { target: f.root }); assert.equal(f.menu(), undefined);
});

test('popup clamps its position inside the viewport and does not inject prescription markup', () => {
  const f = fixture(); f.snapshot.custom.name = '<img src=x onerror=evil()>';
  f.root.emit('contextmenu', { target: f.card, clientX: 999, clientY: 999 });
  assert.equal(f.menu().style.left, '622px'); assert.equal(f.menu().style.top, '412px');
  assert.equal(f.menu().children.some(node => node.textContent.includes('<img')), false);
});

test('read-only and busy plans cannot open menus, copy, paste or start a drag', () => {
  for (const change of [{ editable: false }, { busy: true }, { planId: null }]) {
    const f = fixture(); Object.assign(f.context, change); f.controller.bind(f.root);
    assert.equal(f.card.attributes.draggable, change.busy ? 'true' : 'false');
    assert.equal(f.root.emit('contextmenu', { target: f.card }).prevented, undefined); assert.equal(f.menu(), undefined);
    assert.equal(f.root.emit('dragstart', { target: f.label, dataTransfer: transfer() }).prevented, true);
    assert.deepEqual(f.calls.copy, []); assert.deepEqual(f.calls.move, []);
  }
});

test('a render during loading allows dragging after the busy lock ends without another render', () => {
  const f = fixture(); f.context.busy = true; f.controller.bind(f.root);
  assert.equal(f.card.attributes.draggable, 'true');
  assert.equal(f.root.emit('dragstart', { target: f.card, dataTransfer: transfer() }).prevented, true);
  f.context.busy = false;
  const dataTransfer = transfer(); f.root.emit('dragstart', { target: f.card, dataTransfer });
  f.root.emit('drop', { target: f.day2, dataTransfer });
  assert.equal(f.calls.move.length, 1);
});

test('native drag accepts only an internal current-plan token and includes both source and target week', () => {
  const f = fixture(), dataTransfer = transfer({ 'text/html': '<img src=x>' });
  f.root.emit('dragstart', { target: f.label, dataTransfer });
  assert.equal(f.card.classList.contains('calendar-dragging'), true); assert.equal(dataTransfer.effectAllowed, 'move');
  assert.equal(dataTransfer.types.length, 1); assert.equal(dataTransfer.getData('text/html'), '');
  const over = f.root.emit('dragover', { target: f.dayMenu, dataTransfer });
  assert.equal(over.prevented, true); assert.equal(f.day2.classList.contains('calendar-drop-target'), true);
  const drop = f.root.emit('drop', { target: f.dayMenu, dataTransfer });
  assert.equal(drop.prevented, true);
  assert.deepEqual(f.calls.move, [{ sourceWeek: 1, sessionId: 'session-1', targetWeek: 2, targetDay: 5 }]);
  assert.equal(f.card.classList.contains('calendar-dragging'), false); assert.equal(f.day2.classList.contains('calendar-drop-target'), false);
  const click = f.root.emit('click', { target: f.card }); assert.equal(click.stopped, true);
});

test('external, mismatched, stale, busy and changed-plan drags never mutate the calendar', () => {
  const external = fixture(), dataTransfer = transfer({ 'application/x-cadencia-calendar-session': 'external' });
  assert.equal(external.root.emit('dragover', { target: external.day2, dataTransfer }).prevented, undefined);
  external.root.emit('drop', { target: external.day2, dataTransfer }); assert.deepEqual(external.calls.move, []);
  for (const change of ['token', 'revision', 'plan', 'busy', 'editable']) {
    const f = fixture(), dataTransfer = transfer(); f.root.emit('dragstart', { target: f.card, dataTransfer });
    if (change === 'token') dataTransfer.setData('application/x-cadencia-calendar-session', 'wrong');
    if (change === 'revision') f.context.revision++;
    if (change === 'plan') f.context.planId = 'different';
    if (change === 'busy') f.context.busy = true;
    if (change === 'editable') f.context.editable = false;
    f.root.emit('drop', { target: f.day2, dataTransfer }); assert.deepEqual(f.calls.move, [], change);
    assert.equal(f.card.classList.contains('calendar-dragging'), false);
  }
});

test('stale menu, operation errors and malformed targets do not perform mutations', () => {
  const f = fixture(); f.root.emit('contextmenu', { target: f.card }); f.context.revision++;
  f.item('Copiar').emit('click'); assert.deepEqual(f.calls.copy, []); assert.match(f.calls.error[0].message, /planejamento mudou/);
  f.day2.dataset.calendarDay = '8'; assert.equal(f.root.emit('contextmenu', { target: f.day2 }).prevented, undefined);
  f.card.dataset.calendarWeek = 'NaN'; f.day1.dataset.calendarDay = '0';
  assert.equal(f.root.emit('contextmenu', { target: f.card }).prevented, undefined);
  const failure = fixture({ onCopy() { throw new Error('Sessão removida.'); } }); copy(failure);
  assert.equal(failure.calls.error[0].message, 'Sessão removida.');
});

test('repeated binding leaves one set of listeners and reset cancels an in-progress drag', () => {
  const f = fixture(); for (let index = 0; index < 5; index++) f.controller.bind(f.root);
  assert.equal(f.root.listeners.get('contextmenu').size, 1); assert.equal(f.document.listeners.get('keydown').size, 1);
  assert.equal(f.sessionMenu.attributes.draggable, undefined);
  const dataTransfer = transfer(); f.root.emit('dragstart', { target: f.card, dataTransfer }); f.controller.reset();
  f.root.emit('drop', { target: f.day2, dataTransfer }); assert.deepEqual(f.calls.move, []);
  const other = new Node('main', f.document); f.document.body.appendChild(other); f.controller.bind(other);
  assert.equal(f.root.listeners.get('contextmenu').size, 0);
  assert.equal(f.root.emit('contextmenu', { target: f.card }).prevented, undefined);
});
