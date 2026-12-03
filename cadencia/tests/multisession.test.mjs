import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePlan, validateSession, isRestorablePlan, countEnduranceSessions} from '../public/validation.mjs';
import {normalizeDocument} from '../server/validation.mjs';

const custom = (sport='run') => ({
  name: `Sessão ${sport}`, sport, classification:'E', notes:'Orientações individuais.',
  blocks:[{stage:'main',kind:'continuous',work:{value:30,unit:'min'},prescription:'rpe',intensity:{rpe:4}}],
});
const slot = (id, day=1, sport='run') => ({id,day,sport,classification:'E',custom:custom(sport)});
const plan = () => ({
  schema:1,name:'Preparação de duathlon',athlete:'Atleta',start:'2026-12-01',
  totalWeeks:2,frequency:3,mesocycles:[{id:'base',phase:'Base',weeks:2}],completed:false,
  schedule:{1:[slot('run-am'),slot('bike-pm',1,'bike'),slot('long-run',6)],2:[slot('run-2'),slot('bike-2',1,'bike'),slot('long-2',6)]},
});
const combined = () => {
  const p=plan();
  p.schedule[1][0].time='07:00';p.schedule[1][1].time='08:00';
  p.schedule[1][0].combination={id:'brick',name:'Corrida + bike',order:1,transitionMinutes:0};
  p.schedule[1][1].combination={id:'brick',name:'Corrida + bike',order:2,transitionMinutes:3.5};
  return p;
};
const rejects = p => {
  assert.ok(validatePlan(p).length);
  assert.equal(isRestorablePlan(p,new Set()),false);
  assert.throws(()=>normalizeDocument(p,'Atleta'),e=>e.status===422);
};

test('publishes multiple independent sessions on the same day and retains all slots',()=>{
  const p=plan();p.schedule[1][0].time='00:00';p.schedule[1][1].time='23:59';
  assert.deepEqual(validatePlan(p),[]);
  const saved=normalizeDocument(p,'Nome cadastrado',{publish:true});
  assert.equal(saved.schedule[1].length,3);
  assert.deepEqual(saved.schedule[1].map(s=>s.id),['run-am','bike-pm','long-run']);
  assert.equal(saved.schedule[1][1].time,'23:59');
  assert.equal(saved.completed,true);
  assert.equal(isRestorablePlan(saved,new Set()),true);
});

test('supports 28 weekly sessions while rejecting oversized weeks and frequencies',()=>{
  const p=plan();p.frequency=28;
  p.schedule[1]=Array.from({length:28},(_,i)=>slot(`s-${i}`,i%7+1));
  assert.doesNotThrow(()=>normalizeDocument(p,'Atleta',{publish:true}));
  p.schedule[1].push(slot('too-many'));
  rejects(p);
  p.schedule[1]=[slot('one','1','strength')];p.frequency=29;
  rejects(p);
});

test('strength and other sessions do not fulfill the minimum endurance count',()=>{
  const p=plan();
  p.schedule[1]=[slot('one-run'),slot('strength',1,'strength'),slot('other',2,'other')];
  assert.equal(countEnduranceSessions(p.schedule[1]),1);
  assert.equal(isRestorablePlan(p,new Set()),true);
  assert.doesNotThrow(()=>normalizeDocument(p,'Atleta'));
  assert.throws(()=>normalizeDocument(p,'Atleta',{publish:true}),e=>e.status===422&&e.details.some(d=>d.field==='schedule.1'));
  p.schedule[1].push(slot('second-run'),slot('bike',1,'bike'));
  assert.doesNotThrow(()=>normalizeDocument(p,'Atleta',{publish:true}));
});

test('draft minimum exemption cannot hide an oversized complementary week',()=>{
  const p=plan();p.schedule[1]=Array.from({length:29},(_,i)=>slot(`strength-${i}`,1,'strength'));
  rejects(p);
});

test('time is optional and accepts only civil HH:MM without coercion',()=>{
  const p=plan();p.schedule[1][0].time='';
  assert.equal(isRestorablePlan(p,new Set()),true);
  for(const value of [null,0,[],{},'7:00','24:00','23:60','12:00Z',' 12:00','12:00:00','<script>']) {
    const q=plan();q.schedule[1][0].time=value;rejects(q);
  }
});

test('round-trips ordered combined steps, timing and transition without changing prescription',()=>{
  const p=combined(),before=JSON.stringify(p);
  const saved=normalizeDocument(p,'Atleta',{publish:true});
  assert.deepEqual(saved.schedule[1].map(s=>s.combination),p.schedule[1].map(s=>s.combination));
  assert.deepEqual(saved.schedule[1][0].custom,p.schedule[1][0].custom);
  assert.equal(isRestorablePlan(JSON.parse(JSON.stringify(saved)),new Set()),true);
  assert.equal(JSON.stringify(p),before);
});

test('rejects combined steps split across days or weeks, even with valid standalone sessions',()=>{
  const p=combined();p.schedule[1][1].day=2;rejects(p);
  const q=combined();q.schedule[2][0].combination={...q.schedule[1][1].combination,order:3};rejects(q);
});

test('requires at least two combined steps, sequential unique order and coherent names',()=>{
  for(const mutate of [
    p=>{delete p.schedule[1][1].combination;},
    p=>{p.schedule[1][1].combination.order=1;},
    p=>{p.schedule[1][1].combination.order=3;},
    p=>{p.schedule[1][1].combination.name='Outro combinado';},
    p=>{p.schedule[1][0].combination.transitionMinutes=1;},
  ]) {const p=combined();mutate(p);rejects(p);}
});

test('rejects unsafe combined identifiers, malformed metadata and out-of-range transitions',()=>{
  for(const [field,values] of Object.entries({
    id:['','<img>',12,'x'.repeat(201)],name:['',null,'x'.repeat(101),{trim:1},['Nome']],
    order:[0,11,1.5,'1',true],transitionMinutes:[-1,121,Infinity,'3',null],
  })) for(const value of values){const p=combined();p.schedule[1][1].combination[field]=value;rejects(p);}
  for(const value of [null,[],true,'brick']){const p=combined();p.schedule[1][1].combination=value;rejects(p);}
  const malformedFirst=combined();malformedFirst.schedule[1][0].combination.name={trim:1};rejects(malformedFirst);
});

test('ten-stage combined group is supported, eleven-stage group is rejected',()=>{
  const p=plan();
  p.schedule[1]=Array.from({length:10},(_,i)=>({...slot(`step-${i}`,2,i%2?'bike':'run'),combination:{id:'repeat-brick',name:'Combinado',order:i+1,transitionMinutes:i?1:0}}));
  assert.doesNotThrow(()=>normalizeDocument(p,'Atleta',{publish:true}));
  p.schedule[1].push({...slot('step-11',2),combination:{id:'repeat-brick',name:'Combinado',order:11,transitionMinutes:1}});
  rejects(p);
});

test('strength and other prescriptions support time with PSE or HR, never running zones or power',()=>{
  for(const sport of ['strength','other']) {
    const s=custom(sport);assert.deepEqual(validateSession(s),[]);
    s.blocks[0].prescription='hr';s.blocks[0].intensity={hrMin:100,hrMax:130};
    assert.deepEqual(validateSession(s),[]);
    for(const prescription of ['zone','pace','power','powerPct']) {
      const c=custom(sport);c.blocks[0].prescription=prescription;
      assert.ok(validateSession(c).some(e=>e.field.endsWith('.prescription')));
    }
    for(const part of ['work','recovery']) {
      const c=custom(sport);c.blocks[0]={...c.blocks[0],kind:'interval',reps:3,lastRecovery:false,recovery:{value:1,unit:'min'}};
      c.blocks[0][part].unit='m';assert.ok(validateSession(c).length);
    }
  }
});

test('legacy single-session daily plans retain their original schema without inferred metadata',()=>{
  const p=plan();for(const list of Object.values(p.schedule))list.forEach((s,i)=>s.day=i*2+1);
  const saved=normalizeDocument(p,'Atleta',{publish:true});
  assert.equal(saved.schema,1);
  for(const s of Object.values(saved.schedule).flat()) {
    assert.equal(Object.hasOwn(s,'time'),false);
    assert.equal(Object.hasOwn(s,'combination'),false);
  }
});
