import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import * as validation from '../public/validation.mjs';
import * as catalog from '../public/catalog.mjs';
import * as schedule from '../public/schedule.mjs';
import * as availability from '../public/availability.mjs';
import * as calendarOperations from '../public/calendar-operations.mjs';
import { createAthleteContextLoader } from '../public/athlete-context.mjs';

// Run the real app handlers with a small DOM adapter. Only network bootstrap and
// unrelated page rendering are omitted; editor collection, validation and saving run unchanged.
const source = readFileSync(new URL('../public/app.mjs', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '').split("try{const response=await fetch('./data/sessions.json')")[0];
function node(value = '', extra = {}) {
  return { value, focus() {}, setAttribute() {}, removeAttribute() {}, querySelectorAll() { return []; }, classList: { add() {}, remove() {}, toggle() {} }, ...extra };
}
function fixture(preferences = { run: [1], bike: [1], strength: [1] }, options = {}) {
  const events = {}, messages = [], requests = [], calendarCalls = [];
  let calendarOptions;
  const dialog = {
    open: false, html: '', fields: [], pickButtons: [],
    addEventListener() {}, getAttribute: () => null, contains: () => false, showModal() { this.open = true; }, close() { this.open = false; },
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
  const document = { activeElement: null, body: node(), querySelector: selector => selector === '#dialog' ? dialog : node(), addEventListener: (type, callback) => { events[type] = callback; } };
  const context = vm.createContext({
    ...validation, ...catalog, ...schedule, ...availability, ...calendarOperations,
    document, location: { search: '' }, URLSearchParams, Set, crypto: { randomUUID }, confirm: () => true, createAthleteContextLoader,
    requestAnimationFrame: callback => callback(), setTimeout: () => 0, clearTimeout() {},
    window: { addEventListener() {}, scrollTo() {} },
    createCalendarInteractions: options => { calendarOptions = options; return { bind() {}, close() { calendarCalls.push('close'); }, reset() { calendarCalls.push('reset'); } }; },
    createWeekPlannerUI: () => ({}), createPlanManagementUI: () => ({}), createFitnessWorkflowUI: () => ({}), renderFitnessCalendarTests: () => '', createProfileUI: () => ({}), createRunnerProfileUI: () => ({ mount() {} }), createLoadUI: () => ({}), createExecutionUI: () => ({}), createAdherenceUI: () => ({}), createAthleteToday: () => ({ reset() {}, render: () => "" }), createIntervalsUI: () => ({ reset() {}, render: () => "", setCallback() {} }), createStravaUI: () => ({}), createDeviceIntegrationsUI: () => ({}),
    createCoachProfessionalUI:()=>({reset(){}}),createPlanLibraryUI:()=>({}),createTrainingZonesUI:()=>({reset(){}}),
    createMailboxUI:()=>({reset(){},connectionChanged(){},hasUnsavedMessage:()=>false}),
    createSessionGeneratorUI:()=>({reset(){}}),renderZonePicker:()=>'',keepBlockZoneSnapshot:()=>null,
    createRealizedCalendarUI:()=>({renderDay:()=>'',renderStatus:()=>'',loadWindow(){},reset(){},invalidate(){},bind(){}}),createReadinessUI:()=>({reset(){}}),
    messages, requests,
  });
  vm.runInContext(source + `
    render=()=>{}; toast=message=>messages.push(message); refreshLists=async()=>{};
    globalThis.fixtureApp={
      initialize(preferences,options){identity={id:options.role==='athlete'?'athlete':'coach',role:options.role||'coach',coachId:options.role==='athlete'?'coach':null};currentPlan={id:'plan',athleteId:'athlete',canEdit:options.canEdit!==false,version:3,publishedVersion:2,hasPublished:true};athleteContext={actorId:identity.id,athleteId:currentPlan.athleteId};currentProfile={profile:{availability:preferences,level:'beginner'}};state={schema:1,name:'Plano',athlete:'Atleta',start:'2026-11-30',totalWeeks:2,frequency:3,mesocycles:[{id:'m',phase:'Base',weeks:2}],weekPhases:{},schedule:{1:[],2:[]},completed:false};selectedWeek=1;monthDate=dateAt(1);calendarMode=options.mode||'week';currentPlan.document=clone(state);dirty=false;localRevision=0;},
      get state(){return state},get target(){return addTargetDay},get sport(){return pendingSession?.sport},get week(){return selectedWeek},get mode(){return calendarMode},get selectedId(){return selectedId},get dirty(){return dirty},get revision(){return localRevision},get plan(){return currentPlan},get month(){return monthDate?.toISOString()},
      setMode(mode){calendarMode=mode;},setMonthAt(week){monthDate=dateAt(week);},setBusy(value){networkBusy=value;},
      seed({week=1,day=1,id='session-qa',sport='run',name='Treino de teste',combination=null}={}){const slot={id,day,time:'07:15',sport,classification:'E',custom:{name,sport,classification:'E',notes:'Orientação de teste',blocks:[baseBlock('warmup',sport),baseBlock('main',sport),baseBlock('cooldown',sport)]},...(combination?{combination}:{})};state.schedule[week].push(slot);return slot;},
      prepareSaveReply(plan){api=async(path,options)=>{requests.push({path,options:clone(options)});return {plan:clone(plan)};};},
      useNetwork(reply){api=async path=>{requests.push(path);return reply(path);};},
      attachContext(snapshot){setAthleteContext(snapshot);},
      openStandaloneLibrary(id,snapshot){currentPlan=null;state=null;view='library';libraryAthleteId=id;setAthleteContext(snapshot);},
      keepLocalEdit(name){state.name=name;persist();view='home';},
      get scope(){return {view,athleteId:currentAthleteId(),profile:currentProfile?.profile.name,library:personalSessions.map(item=>item.id),tests:fitnessTests.map(item=>item.id),zones:(zoneProfilesByAthlete.get(currentAthleteId())||[]).map(item=>item.id)};},
      changeLibraryAthlete,openRemotePlan,
      saveRemotePlan,useRemotePlan,renderDay,renderMonth,pickDay,renderLibrary,availabilityAt,
    };`, context);
  const app = context.fixtureApp;
  app.initialize(preferences, options);
  const click = async (action, data = {}) => {
    const button = { dataset: { action, ...data } };
    await events.click({ target: { closest: () => button } });
  };
  return { app, dialog, click, messages, requests, calendarCalls, get calendarOptions() { return calendarOptions; } };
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

const contextSnapshot = (athleteId, name) => ({
  athleteId, actorId: 'coach', profile: { profile: { name } },
  catalog: { sessions: [], personalSessions: [{ id: athleteId+'-library' }] },
  tests: [{ id: athleteId+'-test' }], zones: [{ id: athleteId+'-zone' }],
});
function contextService(athleteId, name, { fail = false, plan } = {}) {
  const snapshot = contextSnapshot(athleteId, name);
  return path => {
    if (path === '/api/plans/'+plan?.id) return { plan };
    if (path === `/api/athletes/${athleteId}/profile`) {
      if (fail) throw Error('Perfil indisponível');
      return snapshot.profile;
    }
    if (path === `/api/athletes/${athleteId}/fitness-tests`) return { tests: snapshot.tests };
    if (path === `/api/athletes/${athleteId}/training-zones`) return { profiles: snapshot.zones };
    if (path.startsWith(`/api/library?athleteId=${athleteId}&`)) return snapshot.catalog;
    throw Error(`Rota inesperada: ${path}`);
  };
}

test('falha ao trocar o atleta da biblioteca reverte o seletor e conserva o contexto completo', async () => {
  const f = fixture(), selector = { value: 'beta' };
  f.app.openStandaloneLibrary('alfa', contextSnapshot('alfa', 'Alfa'));
  const previous = JSON.stringify(f.app.scope);
  f.app.useNetwork(contextService('beta', 'Beta', { fail: true }));
  await f.app.changeLibraryAthlete(selector);
  assert.equal(selector.value, 'alfa');
  assert.equal(JSON.stringify(f.app.scope), previous);
  assert.ok(f.messages.includes('Perfil indisponível'));
  f.app.useNetwork(contextService('beta', 'Beta'));
  selector.value = 'beta';
  await f.app.changeLibraryAthlete(selector);
  assert.deepEqual(JSON.parse(JSON.stringify(f.app.scope)), {
    view: 'library', athleteId: 'beta', profile: 'Beta',
    library: ['beta-library'], tests: ['beta-test'], zones: ['beta-zone'],
  });
});

test('falha no contexto de outro plano mantém a rota atual e o rascunho anterior', async () => {
  const f = fixture();
  const plan = JSON.parse(JSON.stringify(f.app.plan));
  plan.id = 'plano-beta'; plan.athleteId = 'beta'; plan.document.athlete = 'Beta';
  f.app.attachContext(contextSnapshot('athlete', 'Alfa'));
  f.app.keepLocalEdit('Rascunho modificado');
  const previous = JSON.stringify(f.app.scope);
  f.app.useNetwork(contextService('beta', 'Beta', { fail: true, plan }));
  await assert.rejects(f.app.openRemotePlan(plan.id), /Perfil indisponível/);
  assert.equal(f.app.plan.id, 'plan');
  assert.equal(f.app.state.name, 'Rascunho modificado');
  assert.equal(f.app.dirty, true);
  assert.equal(JSON.stringify(f.app.scope), previous);
  f.app.useNetwork(contextService('beta', 'Beta', { plan }));
  await f.app.openRemotePlan(plan.id);
  assert.equal(f.app.plan.id, plan.id);
  assert.equal(f.app.dirty, false);
  assert.deepEqual(JSON.parse(JSON.stringify(f.app.scope)), {
    view: 'plan', athleteId: 'beta', profile: 'Beta',
    library: ['beta-library'], tests: ['beta-test'], zones: ['beta-zone'],
  });
});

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

test('mês mostra os quatro emojis de disponibilidade nos dias anteriores ao plano', () => {
  const f = fixture({ run: [1], bike: [1], swim: [1], strength: [1] });
  const cell = f.app.renderMonth().match(/class="month-cell  outside-plan"><span class="month-date">2<\/span>(.*?)<\/div>/)?.[1];
  assert.ok(cell);
  for (const sport of ['run', 'bike', 'swim', 'strength']) assert.match(cell, new RegExp(`data-availability-sport="${sport}"`));
  assert.equal(cell.replace(/<[^>]*>/g, ''), 'Seg · nov🏃🚴🏊🏋️');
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

const plain = value => JSON.parse(JSON.stringify(value));

test('cartão mensal abre a sessão exata para edição e mantém o modo mensal após aplicar', async () => {
  const f = fixture(undefined, { mode: 'month' });
  f.app.seed({ week: 1, id: 'same-day-first', name: 'Primeira semana' });
  f.app.seed({ week: 2, day: 4, id: 'month-edit', name: 'Sessão escolhida no mês' });
  f.app.setMonthAt(2);
  const publication = plain(f.app.plan), beforeFirstWeek = plain(f.app.state.schedule[1]);
  const card = f.app.renderMonth().match(/<button\b[^>]*data-id="month-edit"[^>]*>/)?.[0];
  assert.ok(card, 'a sessão deve ser um botão no calendário mensal');
  assert.match(card, /data-action="select-session"/);
  assert.match(card, /data-week="2"/);
  await f.click('select-session', { week: '2', id: 'month-edit' });
  assert.equal(f.dialog.open, true);
  assert.match(f.dialog.html, /Personalizar sessão/);
  assert.equal(f.dialog.form.elements.namedItem('name').value, 'Sessão escolhida no mês');
  assert.equal(f.app.week, 2);
  assert.equal(f.app.mode, 'month');
  assert.equal(f.app.dirty, false, 'abrir a sessão não altera o rascunho');
  f.dialog.form.elements.namedItem('name').value = 'Sessão revisada';
  f.dialog.form.submit({ preventDefault() {} });
  assert.equal(f.dialog.open, false);
  assert.equal(f.app.mode, 'month');
  assert.equal(f.app.state.schedule[2][0].custom.name, 'Sessão revisada');
  assert.equal(f.app.state.schedule[2][0].id, 'month-edit');
  assert.equal(f.app.state.schedule[2][0].day, 4);
  assert.equal(f.app.dirty, true);
  assert.deepEqual(plain(f.app.state.schedule[1]), beforeFirstWeek);
  assert.deepEqual(plain(f.app.plan), publication, 'editar altera somente o documento local, sem publicação automática');
});

test('cartão semanal abre o editor; fechar sem aplicar preserva a sessão e o rascunho', async () => {
  const f = fixture();
  f.app.seed({ id: 'weekly-edit', name: 'Sessão da semana' });
  const before = plain(f.app.state);
  await f.click('select-session', { week: '1', id: 'weekly-edit' });
  assert.equal(f.dialog.open, true);
  assert.equal(f.dialog.form.elements.namedItem('name').value, 'Sessão da semana');
  assert.equal(f.app.selectedId, 'weekly-edit');
  assert.equal(f.app.mode, 'week');
  await f.click('close');
  assert.equal(f.dialog.open, false);
  assert.deepEqual(plain(f.app.state), before);
  assert.equal(f.app.dirty, false);
});

test('atleta com plano somente para leitura abre detalhes sem receber formulário de edição', async () => {
  for (const mode of ['week', 'month']) {
    const f = fixture(undefined, { role: 'athlete', canEdit: false, mode });
    f.app.seed({ week: 2, id: 'readonly-session', name: 'Treino publicado' });
    const before = plain(f.app.state);
    await f.click('select-session', { week: '2', id: 'readonly-session' });
    assert.equal(f.dialog.open, true);
    assert.match(f.dialog.html, /Treino publicado/);
    assert.match(f.dialog.html, /Orientação de teste/);
    assert.doesNotMatch(f.dialog.html, /id="session-form"/);
    assert.doesNotMatch(f.dialog.html, /Aplicar ao calendário/);
    assert.equal(f.app.mode, mode);
    assert.deepEqual(plain(f.app.state), before);
    assert.equal(f.app.dirty, false);
  }
});

test('cabeçalho de dia no mês continua permitindo navegar para a semana, separado do cartão', async () => {
  const f = fixture(undefined, { mode: 'month' });
  await f.click('month-day', { week: '2', day: '3' });
  assert.equal(f.app.week, 2);
  assert.equal(f.app.mode, 'week');
  assert.equal(f.dialog.open, false);
});

test('arrastar combinado entre semanas move todas as etapas, preserva IDs e altera apenas o rascunho', () => {
  const f = fixture(undefined, { mode: 'month' });
  f.app.seed({ id: 'combined-bike', sport: 'bike', combination: { id: 'group-a', name: 'Bike + corrida', order: 1, transitionMinutes: 0 } });
  f.app.seed({ id: 'combined-run', combination: { id: 'group-a', name: 'Bike + corrida', order: 2, transitionMinutes: 3 } });
  f.app.seed({ week: 2, day: 3, id: 'existing-destination', sport: 'strength' });
  const publication = plain(f.app.plan), destination = plain(f.app.state.schedule[2][0]);
  f.calendarOptions.onMove({ sourceWeek: 1, sessionId: 'combined-run', targetWeek: 2, targetDay: 3 });
  assert.equal(f.app.state.schedule[1].length, 0);
  assert.equal(f.app.state.schedule[2].length, 3);
  assert.deepEqual(plain(f.app.state.schedule[2].find(s => s.id === 'existing-destination')), destination);
  const moved = f.app.state.schedule[2].filter(s => s.combination);
  assert.deepEqual(moved.map(s => s.id).sort(), ['combined-bike', 'combined-run']);
  assert.ok(moved.every(s => s.day === 3 && s.time === '07:15'));
  assert.equal(moved.find(s => s.id === 'combined-run').combination.transitionMinutes, 3);
  assert.equal(f.app.mode, 'month');
  assert.equal(f.app.dirty, true);
  assert.equal(f.app.revision, 1);
  assert.deepEqual(plain(f.app.plan), publication);
});

test('copiar e colar reutiliza a prescrição independente, cria IDs novos e permite editar a cópia', async () => {
  const f = fixture(undefined, { mode: 'month' });
  const source = f.app.seed({ id: 'copy-source', combination: { id: 'group-a', name: 'Combinado', order: 1, transitionMinutes: 0 } });
  source.execution = { comment: 'Comentário privado da execução', duration: 99 };
  const snapshot = f.calendarOptions.onCopy({ week: 1, sessionId: 'copy-source' });
  assert.equal(f.app.dirty, false);
  source.custom.name = 'Origem alterada após copiar';
  f.calendarOptions.onPaste({ snapshot, week: 2, day: 2 });
  f.calendarOptions.onPaste({ snapshot, week: 2, day: 5 });
  const copies = f.app.state.schedule[2];
  assert.equal(copies.length, 2);
  assert.equal(new Set([source.id, ...copies.map(s => s.id)]).size, 3);
  assert.deepEqual(copies.map(s => s.day), [2, 5]);
  assert.ok(copies.every(s => s.custom.name === 'Treino de teste' && !s.combination && !s.execution));
  assert.equal(f.app.mode, 'month');
  assert.equal(f.app.dirty, true);
  const copyId = copies[0].id;
  await f.click('select-session', { week: '2', id: copyId });
  f.dialog.form.elements.namedItem('name').value = 'Cópia adaptada';
  f.dialog.form.submit({ preventDefault() {} });
  assert.equal(f.app.state.schedule[2].find(s => s.id === copyId).custom.name, 'Cópia adaptada');
  assert.equal(f.app.state.schedule[1][0].custom.name, 'Origem alterada após copiar');
  assert.equal(f.app.state.schedule[2][1].custom.name, 'Treino de teste');
});

test('operações diretas do calendário respeitam plano somente para leitura e operação em andamento', async () => {
  for (const restricted of ['readonly', 'network', 'dialog']) {
    const f = fixture(undefined, restricted === 'readonly' ? { role: 'athlete', canEdit: false } : {});
    const source = f.app.seed({ id: 'guarded-session' });
    const snapshot = calendarOperations.copyCalendarSession(source);
    if (restricted === 'network') f.app.setBusy(true);
    if (restricted === 'dialog') await f.click('select-session', { id: source.id, week: '1' });
    const before = plain(f.app.state), revision = f.app.revision;
    const expected = restricted === 'readonly' ? /consulta/ : /operação em andamento/;
    assert.throws(() => f.calendarOptions.onMove({ sourceWeek: 1, sessionId: source.id, targetWeek: 2, targetDay: 4 }), expected);
    assert.throws(() => f.calendarOptions.onCopy({ week: 1, sessionId: source.id }), expected);
    assert.throws(() => f.calendarOptions.onPaste({ snapshot, week: 2, day: 4 }), expected);
    assert.deepEqual(plain(f.app.state), before);
    assert.equal(f.app.revision, revision);
    assert.equal(f.app.dirty, false);
  }
});

test('referência obsoleta ou semana inválida não abre sessão diferente nem altera o calendário', async () => {
  const f = fixture(undefined, { mode: 'month' });
  f.app.seed({ id: 'valid-session' });
  const before = plain(f.app.state);
  for (const data of [{ week: '2', id: 'valid-session' }, { week: '3', id: 'valid-session' }, { week: '1', id: 'deleted-session' }]) {
    await f.click('select-session', data);
    assert.equal(f.dialog.open, false);
  }
  assert.equal(f.messages.length, 3);
  assert.deepEqual(plain(f.app.state), before);
  assert.equal(f.app.dirty, false);
  assert.equal(f.app.mode, 'month');
});

test('dias vazios têm destinos válidos e apenas sessões editáveis expõem arrastar e menu de ações', () => {
  const editable = fixture(), readonly = fixture(undefined, { role: 'athlete', canEdit: false });
  for (const f of [editable, readonly]) f.app.seed({ id: 'calendar-card' });
  for (const html of [editable.app.renderDay(2), editable.app.renderMonth()]) {
    assert.match(html, /data-calendar-day="2"/);
    assert.match(html, /data-calendar-week="1"/);
  }
  for (const html of [editable.app.renderDay(1), editable.app.renderMonth()]) {
    assert.match(html, /data-calendar-session="calendar-card"/);
    assert.match(html, /draggable="true"/);
    assert.match(html, /data-calendar-menu/);
  }
  for (const html of [readonly.app.renderDay(1), readonly.app.renderMonth()]) {
    assert.doesNotMatch(html, /draggable="true"/);
    assert.doesNotMatch(html, /data-calendar-menu/);
  }
});

test('salvar rascunho remoto conserva mês exibido, seleção e área de transferência do mesmo plano', async () => {
  const f = fixture(undefined, { mode: 'month' });
  f.app.seed({ week: 1, id: 'saved-selection', name: 'Sessão de novembro' });
  // November 30 appears in the December grid. Saving must not jump back to November.
  f.app.setMonthAt(2);
  await f.click('select-session', { week: '1', id: 'saved-selection' });
  f.dialog.form.elements.namedItem('name').value = 'Sessão revisada no mês seguinte';
  f.dialog.form.submit({ preventDefault() {} });
  const expectedMonth = f.app.month, expectedDocument = plain(f.app.state);
  assert.equal(f.app.dirty, true);
  f.app.prepareSaveReply({ ...plain(f.app.plan), version: 4, status: 'changes', document: expectedDocument });
  await f.app.saveRemotePlan();
  assert.equal(f.app.mode, 'month');
  assert.equal(f.app.month, expectedMonth);
  assert.equal(f.app.week, 1);
  assert.equal(f.app.selectedId, 'saved-selection');
  assert.equal(f.app.dirty, false);
  assert.equal(f.app.plan.version, 4);
  assert.equal(f.app.plan.publishedVersion, 2);
  assert.equal(f.app.plan.hasPublished, true);
  assert.equal(f.app.plan.status, 'changes');
  assert.deepEqual(plain(f.app.state), expectedDocument);
  assert.equal(f.requests.length, 1);
  assert.equal(f.requests[0].path, '/api/plans/plan');
  assert.equal(f.requests[0].options.method, 'PUT');
  assert.equal(f.requests[0].options.body.version, 3);
  assert.deepEqual(plain(f.requests[0].options.body.document), expectedDocument);
  assert.deepEqual(f.calendarCalls, ['close'], 'salvar o mesmo plano fecha apenas o menu, sem limpar a cópia');
  await f.app.saveRemotePlan();
  assert.equal(f.requests.length, 1, 'não há nova gravação quando o rascunho já está salvo');
  f.app.useRemotePlan({ ...plain(f.app.plan), id: 'another-plan' });
  assert.deepEqual(f.calendarCalls, ['close', 'reset'], 'abrir outro plano descarta a área de transferência anterior');
});
