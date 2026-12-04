import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import * as validation from '../public/validation.mjs';
import * as catalog from '../public/catalog.mjs';
import * as schedule from '../public/schedule.mjs';
import * as availability from '../public/availability.mjs';

// Run the real app handlers with a small DOM adapter. Only network bootstrap and
// unrelated page rendering are omitted; editor collection, validation and saving run unchanged.
const source = readFileSync(new URL('../public/app.mjs', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '').split("try{const response=await fetch('./data/sessions.json')")[0];
function node(value = '', extra = {}) {
  return { value, focus() {}, setAttribute() {}, removeAttribute() {}, ...extra };
}
function fixture(preferences = { run: [1], bike: [1], strength: [1] }) {
  const events = {}, messages = [];
  const dialog = {
    open: false, html: '', fields: [], pickButtons: [],
    addEventListener() {}, contains: () => false, showModal() { this.open = true; }, close() { this.open = false; },
    get innerHTML() { return this.html; },
    set innerHTML(html) {
      this.html = html;
      this.fields = [];
      for (const match of html.matchAll(/<input\b([^>]*)>/g)) {
        const [, attrs] = match, name = /\bname="([^"]+)"/.exec(attrs)?.[1];
        if (name) this.fields.push(node(/\bvalue="([^"]*)"/.exec(attrs)?.[1] || '', { name, checked: /\bchecked\b/.test(attrs) }));
      }
      for (const match of html.matchAll(/<select\b[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
        const options = [...match[2].matchAll(/<option\b([^>]*)>/g)];
        const selected = options.find(x => /\bselected\b/.test(x[1])) || options[0];
        this.fields.push(node(/\bvalue="([^"]*)"/.exec(selected?.[1])?.[1] || '', { name: match[1] }));
      }
      for (const match of html.matchAll(/<textarea\b[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/textarea>/g)) this.fields.push(node(match[2], { name: match[1] }));
      this.pickButtons = [...html.matchAll(/data-pick-day="(\d)"/g)].map(match => ({ dataset: { pickDay: match[1] }, addEventListener(type, callback) { this[type] = callback; } }));
      this.form = { elements: { namedItem: name => this.fields.find(x => x.name === name) }, addEventListener(type, callback) { this[type] = callback; }, querySelectorAll: () => this.fields.filter(x => x.name === 'libraryLevels' && x.checked) };
    },
    querySelector(selector) {
      if (selector === '#session-form') return this.form;
      if (selector === '#error-summary') return node('', { innerHTML: '', scrollIntoView() {} });
      const name = /^\[name="([^"]+)"\]$/.exec(selector)?.[1];
      return name ? this.fields.find(x => x.name === name) : null;
    },
    querySelectorAll(selector) {
      if (selector === '[name]') return this.fields;
      if (selector === '[data-pick-day]') return this.pickButtons;
      return [];
    },
  };
  const document = { activeElement: null, querySelector: selector => selector === '#dialog' ? dialog : node(), addEventListener: (type, callback) => { events[type] = callback; } };
  const context = vm.createContext({
    ...validation, ...catalog, ...schedule, ...availability,
    document, location: { search: '' }, URLSearchParams, crypto: { randomUUID },
    requestAnimationFrame: callback => callback(), setTimeout: () => 0, clearTimeout() {},
    window: { addEventListener() {}, scrollTo() {} },
    createWeekPlannerUI: () => ({}), createPlanManagementUI: () => ({}), createFitnessWorkflowUI: () => ({}), renderFitnessCalendarTests: () => '', createProfileUI: () => ({}), createLoadUI: () => ({}), createExecutionUI: () => ({}), createAdherenceUI: () => ({}), createStravaUI: () => ({}), createDeviceIntegrationsUI: () => ({}),
    messages,
  });
  vm.runInContext(source + `
    render=()=>{}; toast=message=>messages.push(message);
    globalThis.fixtureApp={
      initialize(preferences){identity={id:'coach',role:'coach'};currentPlan={id:'plan',canEdit:true};currentProfile={profile:{availability:preferences,level:'beginner'}};state={schema:1,name:'Plano',athlete:'Atleta',start:'2026-11-30',totalWeeks:2,frequency:3,mesocycles:[{id:'m',phase:'Base',weeks:2}],weekPhases:{},schedule:{1:[],2:[]},completed:false};selectedWeek=1;monthDate=dateAt(1);},
      get state(){return state},get target(){return addTargetDay},get sport(){return pendingSession?.sport},get week(){return selectedWeek},
      renderDay,renderMonth,pickDay,renderLibrary,availabilityAt,
    };`, context);
  const app = context.fixtureApp;
  app.initialize(preferences);
  const click = async (action, data = {}) => {
    const button = { dataset: { action, ...data } };
    await events.click({ target: { closest: () => button } });
  };
  return { app, dialog, click, messages };
}

async function addManual(f, sport, action = 'add-day', day = '1', week = '1') {
  await f.click(action, { day, week });
  assert.match(f.dialog.html, /Escolha a modalidade da nova sessão/);
  for (const option of ['run', 'bike', 'strength']) assert.match(f.dialog.html, new RegExp(`data-sport="${option}"`));
  await f.click('create-sport-session', { sport });
  assert.equal(f.app.target, Number(day));
  assert.equal(f.app.sport, sport);
  assert.match(f.dialog.html, /Dia escolhido:/);
  f.dialog.form.elements.namedItem('scheduledTime').value = sport === 'run' ? '07:00' : sport === 'bike' ? '12:00' : '18:00';
  f.dialog.form.submit({ preventDefault() {} });
  assert.equal(f.dialog.pickButtons.length, 7);
  assert.match(f.dialog.html, /Dia escolhido ·/);
  f.dialog.pickButtons.find(b => b.dataset.pickDay === day).click();
}

test('Adicionar sessão permite corrida, bike e musculação no mesmo dia sem substituições', async () => {
  const f = fixture();
  await addManual(f, 'run');
  const first = JSON.parse(JSON.stringify(f.app.state.schedule[1][0]));
  await addManual(f, 'bike');
  await addManual(f, 'strength');
  const sessions = JSON.parse(JSON.stringify(f.app.state.schedule[1]));
  assert.deepEqual(sessions.map(x => x.sport), ['run', 'bike', 'strength']);
  assert.deepEqual(sessions.map(x => x.day), [1, 1, 1]);
  assert.deepEqual(sessions.map(x => x.time), ['07:00', '12:00', '18:00']);
  assert.equal(new Set(sessions.map(x => x.id)).size, 3);
  assert.deepEqual(sessions[0], first);
  assert.ok(sessions[2].custom.blocks.every(x => x.prescription === 'rpe' && x.work.unit === 'min'));
  const weekly = f.app.renderDay(1), monthly = f.app.renderMonth();
  for (const session of sessions) {
    assert.ok(weekly.includes(session.id));
    assert.ok(monthly.includes(session.id));
  }
  for (const html of [weekly, monthly]) {
    assert.match(html, /aria-label="Disponível · corrida, ciclismo e musculação/);
    for (const sport of ['run', 'bike', 'strength']) assert.match(html, new RegExp(`data-availability-sport="${sport}"`));
    assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /Disponível · corrida/);
  }
});

test('Adicionar no mês conserva semana e dia escolhidos ao montar bicicleta', async () => {
  const f = fixture();
  await addManual(f, 'bike', 'month-add', '5', '2');
  assert.equal(f.app.state.schedule[1].length, 0);
  assert.equal(f.app.state.schedule[2].length, 1);
  assert.equal(f.app.state.schedule[2][0].day, 5);
  assert.equal(f.app.week, 2);
});

test('caminho Biblioteca → Criar sessão também conserva o dia e permite escolher modalidade', async () => {
  const f = fixture();
  await f.click('add-day', { day: '4' });
  await f.click('browse-session-library');
  assert.equal(f.dialog.open, false);
  assert.match(f.app.renderLibrary(), /Dia escolhido: Qui/);
  await f.click('new-session');
  assert.equal(f.app.target, 4);
  f.dialog.form.elements.namedItem('sport').value = 'bike';
  f.dialog.form.change({ target: { name: 'sport' } });
  assert.equal(f.app.sport, 'bike');
  f.dialog.form.submit({ preventDefault() {} });
  f.dialog.pickButtons.find(b => b.dataset.pickDay === '4').click();
  assert.equal(f.app.state.schedule[1][0].sport, 'bike');
  assert.equal(f.app.state.schedule[1][0].day, 4);
});

test('preferências vazias não bloqueiam sessão e força legada não produz aviso de indisponibilidade', async () => {
  const f = fixture({ run: [], bike: [] });
  await addManual(f, 'strength');
  assert.equal(f.app.availabilityAt(1, 1, 'strength'), null);
  assert.match(f.app.renderDay(1), /Não informada: natação e musculação/);
  assert.doesNotMatch(f.app.renderDay(1), /Sessão fora da preferência/);
  await addManual(f, 'bike');
  assert.equal(f.app.state.schedule[1].length, 2);
  assert.match(f.app.renderDay(1), /Sessão fora da preferência informada/);
});

test('disponibilidade de natação usa o emoji nos calendários semanal e mensal', () => {
  const f = fixture({ run: [1], bike: [1], swim: [1], strength: [1] });
  for (const html of [f.app.renderDay(1), f.app.renderMonth()]) {
    assert.match(html, /data-availability-sport="swim"[^>]*>🏊<\/span>/);
    assert.match(html, /aria-label="Disponível · corrida, ciclismo, natação e musculação"/);
  }
});
