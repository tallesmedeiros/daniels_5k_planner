import test from 'node:test';
import assert from 'node:assert/strict';
import {copyCalendarSession, moveCalendarSession, pasteCalendarSession} from '../public/calendar-operations.mjs';
import {applyCombination} from '../public/schedule.mjs';
import {isRestorablePlan, validateSession} from '../public/validation.mjs';
import {normalizeDocument} from '../server/validation.mjs';

const slot = (id, day = 2) => ({id, day, sport:'run', classification:'E', templateId:'run-easy', time:'07:30'});
const plan = (first = [slot('run')], second = []) => ({
  schema:1, name:'Preparação', athlete:'Atleta', start:'2026-12-07', totalWeeks:2, frequency:3,
  mesocycles:[{id:'base', phase:'Base', weeks:2}], weekPhases:{2:'EarlyQ'}, completed:false,
  schedule:{1:first, 2:second},
});
const combined = () => [
  {id:'bike',day:2,sport:'bike',classification:'E',time:'07:30',custom:{name:'Bicicleta',sport:'bike',classification:'E',notes:'',blocks:[{stage:'main',kind:'continuous',work:{value:45,unit:'min'},prescription:'powerPct',intensity:{percentMin:65,percentMax:75,basis:'FTP'}}]},combination:{id:'brick',name:'Bike e corrida',order:1,transitionMinutes:0}},
  {...slot('run'), time:'08:30', combination:{id:'brick',name:'Bike e corrida',order:2,transitionMinutes:3}},
];
const customSlot = () => ({
  id:'intervals', day:3, sport:'run', classification:'Q1', time:'18:00',
  custom:{name:'Intervalado', sport:'run', classification:'Q1', notes:'Manter a técnica.', blocks:[
    {stage:'warmup',kind:'continuous',work:{value:10,unit:'min'},prescription:'rpe',intensity:{rpe:3}},
    {stage:'main',kind:'interval',work:{value:400,unit:'m'},reps:6,recovery:{value:2,unit:'min'},lastRecovery:false,prescription:'pace',intensity:{paceFast:'04:00',paceSlow:'04:10'}},
    {stage:'cooldown',kind:'continuous',work:{value:10,unit:'min'},prescription:'hr',intensity:{hrMin:110,hrMax:140}},
  ]},
});
function freezeDeep(value) {
  if (value && typeof value === 'object') {Object.values(value).forEach(freezeDeep);Object.freeze(value);}
  return value;
}

test('preserva uma reserva de musculação sem criar prescrição nem combinar treinos', () => {
  const custom = {name:'Musculação · dia reservado',sport:'strength',classification:'E',notes:'',allocationOnly:true,blocks:[]};
  const allocation = {id:'strength-day',day:2,sport:'strength',classification:'E',custom};
  const original = plan([allocation,slot('run')]);
  const templates = new Set(['run-easy']);
  assert.equal(isRestorablePlan(original,templates),true);
  assert.deepEqual(validateSession(custom),[]);
  for (const invalid of [{...custom,allocationOnly:false},{...custom,sport:'run'},{...custom,classification:'Q1'},{...custom,blocks:null},{...custom,prescription:'rpe'}]) {
    assert.ok(validateSession(invalid).length);
  }
  const snapshot = copyCalendarSession(allocation);
  const {document:pasted} = pasteCalendarSession(original,{snapshot,targetWeek:2,targetDay:7,idFactory:()=> 'copied-strength-day'});
  assert.deepEqual(pasted.schedule[2][0],{...allocation,id:'copied-strength-day',day:7});
  assert.deepEqual(normalizeDocument(pasted,'Atleta',{templateIds:templates}),pasted);
  assert.throws(()=>applyCombination(original.schedule[1],{id:'combo',name:'Combinado',stages:[{id:allocation.id,transitionMinutes:0},{id:'run',transitionMinutes:0}]}),/reserva de musculação/);
  const mixed = {...allocation,templateId:'run-easy'};
  assert.equal(isRestorablePlan(plan([mixed]),templates),false);
  assert.throws(()=>normalizeDocument(plan([mixed]),'Atleta',{templateIds:templates}),/inválidos/);
  assert.throws(()=>copyCalendarSession(mixed),/nem fazer parte/);
});

test('move entre semanas preserva identidade, prescrição, horários e sessões de destino', () => {
  const original = freezeDeep(plan([slot('run'),slot('stay',5)],[slot('destination',6)]));
  const result = moveCalendarSession(original,{sourceWeek:1,sessionId:'run',targetWeek:2,targetDay:6});
  assert.equal(result.changed,true);
  assert.deepEqual(result.movedIds,['run']);
  assert.deepEqual(result.document.schedule[1],[slot('stay',5)]);
  assert.deepEqual(result.document.schedule[2],[slot('destination',6),slot('run',6)]);
  assert.deepEqual(result.document.weekPhases,original.weekPhases);
  assert.deepEqual(result.document.mesocycles,original.mesocycles);
  assert.equal(original.schedule[1][0].day,2);
  assert.equal(original.schedule[2].length,1);
});

test('move dentro de semana lotada sem contar novamente a sessão', () => {
  const original = freezeDeep(plan(Array.from({length:28},(_,i) => slot(`session-${i}`))));
  const result = moveCalendarSession(original,{sourceWeek:1,sessionId:'session-7',targetWeek:1,targetDay:7});
  assert.equal(result.document.schedule[1].length,28);
  assert.equal(result.document.schedule[1][7].day,7);
  assert.equal(original.schedule[1][7].day,2);
});

test('soltar no mesmo dia é uma operação sem alteração', () => {
  const original = freezeDeep(plan());
  const result = moveCalendarSession(original,{sourceWeek:1,sessionId:'run',targetWeek:1,targetDay:2});
  assert.equal(result.changed,false);
  assert.equal(result.document,original);
  assert.deepEqual(result.movedIds,['run']);
});

test('mover qualquer etapa transporta o combinado inteiro sem mudar ordem e transições', () => {
  const stages = combined(), original = freezeDeep(plan([stages[1],slot('stay',4),stages[0]],[slot('destination',6)]));
  const result = moveCalendarSession(original,{sourceWeek:1,sessionId:'run',targetWeek:2,targetDay:7});
  assert.deepEqual(result.movedIds,['bike','run']);
  assert.deepEqual(result.document.schedule[1],[slot('stay',4)]);
  assert.deepEqual(result.document.schedule[2].map(session => session.id),['destination','bike','run']);
  for (const [index,session] of result.document.schedule[2].slice(1).entries()) {
    assert.equal(session.day,7);
    assert.deepEqual(session.combination,stages[index].combination);
    assert.equal(session.time,stages[index].time);
  }
  assert.equal(original.schedule[1].length,3);
});

test('move combinado dentro da semana preservando as sessões independentes', () => {
  const original = freezeDeep(plan([...combined(),slot('strength',2)]));
  const result = moveCalendarSession(original,{sourceWeek:1,sessionId:'bike',targetWeek:1,targetDay:5});
  assert.deepEqual(result.document.schedule[1].map(session => session.day),[5,5,2]);
  assert.deepEqual(result.document.schedule[1].map(session => session.id),['bike','run','strength']);
});

test('destino pode chegar a 28 sessões, mas ultrapassar o limite não move nenhuma etapa', () => {
  for (const stages of [[slot('run')],combined()]) {
    const exact = freezeDeep(plan(stages,Array.from({length:28-stages.length},(_,i) => slot(`destination-${i}`))));
    const result = moveCalendarSession(exact,{sourceWeek:1,sessionId:'run',targetWeek:2,targetDay:4});
    assert.equal(result.document.schedule[2].length,28);
    assert.equal(result.document.schedule[1].length,0);
    const full = freezeDeep(plan(stages,Array.from({length:29-stages.length},(_,i) => slot(`destination-${i}`))));
    const before = JSON.stringify(full);
    assert.throws(() => moveCalendarSession(full,{sourceWeek:1,sessionId:'run',targetWeek:2,targetDay:4}),/28 sessões/);
    assert.equal(JSON.stringify(full),before);
  }
});

test('não move parcialmente um combinado com vínculo, dia, semana ou ordem inválidos', () => {
  const invalidPlans = [
    plan([combined()[0]],[combined()[1]]),
    plan([combined()[0],{...combined()[1],day:3}]),
    plan([combined()[0]]),
    plan(combined().map(session => ({...session,combination:{...session.combination,order:1}}))),
    plan([slot('keep'),{...slot('run'),combination:null}]),
  ];
  for (const original of invalidPlans) {
    freezeDeep(original);
    const before = JSON.stringify(original), id = original.schedule[1][0].id === 'keep' ? 'run' : original.schedule[1][0].id;
    assert.throws(() => moveCalendarSession(original,{sourceWeek:1,sessionId:id,targetWeek:2,targetDay:6}),/combinado|etapas/);
    assert.equal(JSON.stringify(original),before);
  }
});

test('recusa semanas, dias, IDs inexistentes e IDs repetidos sem alterar o rascunho', () => {
  const original = freezeDeep(plan()), defaults = {sourceWeek:1,sessionId:'run',targetWeek:2,targetDay:4};
  const before = JSON.stringify(original);
  for (const change of [{sourceWeek:0},{sourceWeek:'1'},{sourceWeek:3},{targetWeek:3},{targetWeek:1.5},{targetDay:0},{targetDay:8},{targetDay:'4'},{sessionId:'missing'},{sessionId:'../run'},{sourceWeek:2}]) {
    assert.throws(() => moveCalendarSession(original,{...defaults,...change}));
    assert.equal(JSON.stringify(original),before);
  }
  assert.throws(() => moveCalendarSession(plan([slot('run')],[slot('run')]),defaults),/único/);
  assert.throws(() => moveCalendarSession(plan([slot('base')]),{...defaults,sessionId:'base'}),/único/);
  for (const invalid of [{...plan(),schedule:{1:[],2:[],3:[]}},{...plan(),schedule:{1:[],2:[],'01':[]}},plan([slot('bad',9)])]) {
    assert.throws(() => moveCalendarSession(invalid,defaults));
  }
});

test('cópia de modelo guarda somente a prescrição selecionada, sem histórico ou combinação', () => {
  const original = freezeDeep({...combined()[1],execution:{distance:5},comments:['Retorno'],load:{rpe:9},completed:true,adherence:97});
  const snapshot = copyCalendarSession(original);
  assert.deepEqual(snapshot,{sport:'run',classification:'E',time:'08:30',templateId:'run-easy'});
  assert.equal(original.combination.id,'brick');
});

test('cópia manual é profunda e exclui dados de execução mesmo dentro dos blocos', () => {
  const original = customSlot();
  original.execution = {id:'activity'};
  original.custom.comments = ['Retorno do atleta'];
  original.custom.blocks[1].execution = {pace:'06:00'};
  original.custom.blocks[1].work.load = 90;
  original.custom.blocks[1].intensity.actualPace = '06:00';
  const expected = customSlot().custom;
  const snapshot = copyCalendarSession(freezeDeep(original));
  assert.deepEqual(snapshot.custom,expected);
  snapshot.custom.blocks[1].work.value = 800;
  assert.equal(original.custom.blocks[1].work.value,400);
});

test('cópia preserva sessões manuais no formato legado', () => {
  const original = {id:'legacy',day:1,sport:'bike',classification:'E',custom:{
    name:'Bicicleta',sport:'bike',classification:'E',prescription:'powerPct',reps:3,lastRecovery:false,notes:'Cadência confortável.',
    warmup:{value:10,unit:'min'},work:{value:8,unit:'min'},recovery:{value:2,unit:'min'},cooldown:{value:10,unit:'min'},
    intensity:{percentMin:75,percentMax:90,basis:'FTP'},
  }};
  assert.deepEqual(copyCalendarSession(freezeDeep(original)).custom,original.custom);
});

test('colar repetidamente cria sessões independentes com novos IDs e a cópia não acompanha edições da origem', () => {
  const source = customSlot(), original = plan([source]);
  const snapshot = freezeDeep(copyCalendarSession(source));
  source.custom.name = 'Origem alterada';
  source.custom.blocks[1].work.value = 800;
  freezeDeep(original);
  const first = pasteCalendarSession(original,{snapshot,targetWeek:1,targetDay:5,idFactory:()=>'copy-1'});
  const second = pasteCalendarSession(freezeDeep(first.document),{snapshot,targetWeek:2,targetDay:7,idFactory:()=>'copy-2'});
  assert.equal(first.sessionId,'copy-1');
  assert.equal(second.sessionId,'copy-2');
  assert.equal(second.document.schedule[1][1].day,5);
  assert.equal(second.document.schedule[2][0].day,7);
  assert.equal(second.document.schedule[2][0].custom.name,'Intervalado');
  assert.equal(second.document.schedule[2][0].custom.blocks[1].work.value,400);
  second.document.schedule[2][0].custom.blocks[1].work.value = 1200;
  assert.equal(second.document.schedule[1][1].custom.blocks[1].work.value,400);
  assert.equal(snapshot.custom.blocks[1].work.value,400);
  assert.equal(original.schedule[1].length,1);
});

test('colar uma etapa combinada a torna independente e preserva o combinado de origem', () => {
  const original = freezeDeep(plan(combined()));
  const snapshot = copyCalendarSession(original.schedule[1][1]);
  const result = pasteCalendarSession(original,{snapshot,targetWeek:2,targetDay:3,idFactory:()=>'independent'});
  assert.equal(result.document.schedule[2][0].combination,undefined);
  assert.deepEqual(result.document.schedule[1],original.schedule[1]);
});

test('colar rejeita semanas e dias inválidos, IDs colidentes e destino lotado sem efeitos parciais', () => {
  const original = freezeDeep(plan()), snapshot = freezeDeep(copyCalendarSession(slot('source')));
  const defaults = {snapshot,targetWeek:2,targetDay:4,idFactory:()=>'new-session'};
  for (const change of [{targetWeek:0},{targetWeek:3},{targetWeek:'2'},{targetDay:0},{targetDay:8},{targetDay:'4'},{idFactory:()=>'run'},{idFactory:()=>'base'},{idFactory:()=>'invalid/id'},{idFactory:()=>''},{idFactory:()=>null},{snapshot:{sport:'run',classification:'E'}},{snapshot:null}]) {
    assert.throws(() => pasteCalendarSession(original,{...defaults,...change}));
    assert.equal(original.schedule[1].length,1);
    assert.equal(original.schedule[2].length,0);
  }
  const full = freezeDeep(plan([],Array.from({length:28},(_,i) => slot(`full-${i}`))));
  let generated = false;
  assert.throws(() => pasteCalendarSession(full,{...defaults,idFactory:()=>{generated=true;return 'new';}}),/28 sessões/);
  assert.equal(generated,false);
  assert.equal(full.schedule[2].length,28);
});

test('colar também elimina metadados injetados no snapshot e pode alcançar exatamente 28 sessões', () => {
  const snapshot = {...copyCalendarSession(customSlot()),id:'old',day:2,combination:{id:'brick'},comments:['Atleta'],load:100};
  snapshot.custom.blocks[1].execution = {activityId:'old-activity'};
  const original = freezeDeep(plan([],Array.from({length:27},(_,i) => slot(`existing-${i}`))));
  const result = pasteCalendarSession(original,{snapshot,targetWeek:2,targetDay:6,idFactory:()=>'new'});
  assert.equal(result.document.schedule[2].length,28);
  assert.deepEqual(result.document.schedule[2].at(-1),{id:'new',day:6,...copyCalendarSession(customSlot())});
});

test('cópia rejeita prescrições inválidas em vez de criar sessões que não podem ser salvas', () => {
  for (const original of [null,slot('../bad'),slot('bad',8),{...slot('bad'),time:'25:00'},{...slot('bad'),sport:'unknown-sport'},{...slot('bad'),templateId:'../model'}, {...customSlot(),classification:'E'}]) {
    assert.throws(() => copyCalendarSession(original));
  }
});

test('movimento e cópias de prescrição são aceitos pela normalização do servidor', () => {
  const original = plan([...combined(),customSlot()]);
  const moved = moveCalendarSession(original,{sourceWeek:1,sessionId:'run',targetWeek:2,targetDay:4}).document;
  const cyclingCopy = pasteCalendarSession(moved,{snapshot:copyCalendarSession(original.schedule[1][0]),targetWeek:1,targetDay:6,idFactory:()=>'cycling-copy'}).document;
  const intervalCopy = pasteCalendarSession(cyclingCopy,{snapshot:copyCalendarSession(original.schedule[1][2]),targetWeek:2,targetDay:7,idFactory:()=>'interval-copy'}).document;
  const normalized = normalizeDocument(intervalCopy,'Atleta',{templateIds:new Set(['run-easy'])});
  assert.deepEqual(normalized,intervalCopy);
});
