import assert from 'node:assert/strict';
import test from 'node:test';
import { validateSession, sessionTotals } from '../public/validation.mjs';
import { parseThresholdPace } from '../public/profile-ui.mjs';
import { calculateActivityTss, estimatePlannedTss } from '../public/training-load.mjs';
import { buildSessionComparison } from '../public/execution.mjs';
import { analyzeSessionAdherence } from '../public/session-adherence.mjs';
import { copyCalendarSession } from '../public/calendar-operations.mjs';

const session = {
  name:'Série na piscina',sport:'swim',classification:'Q1',poolLengthMeters:25,
  blocks:[{stage:'main',kind:'interval',reps:4,lastRecovery:false,
    work:{value:100,unit:'m'},recovery:{value:20/60,unit:'min'},
    prescription:'pace',intensity:{paceFast:'1:40',paceSlow:'1:40'}}],
};
const metrics={CSS:100,LTP:300,CS:3.5};
const activity={
  sport:'swim',durationSeconds:460,distanceMeters:400,
  blocks:Array.from({length:7},(_,i)=>i%2?
    {kind:'recovery',durationSeconds:20,distanceMeters:0}:
    {kind:'work',durationSeconds:100,distanceMeters:100}),
};

test('a CSS usa segundos por 100 m sem modificar o limiar da corrida',()=>{
  assert.equal(parseThresholdPace('1:40','CSS'),100);
  assert.throws(()=>parseThresholdPace('1:40','LTP'));
  assert.throws(()=>parseThresholdPace('0:29','CSS'));
  assert.equal(estimatePlannedTss(session,{CS:3.5,LTP:300}).available,false);
  assert.equal(calculateActivityTss(activity,{CS:3.5,LTP:300}).available,false);
  assert.equal(calculateActivityTss({...activity,paceReliable:false},metrics).available,false);
  assert.equal(calculateActivityTss({...activity,paceReliable:false,averageHeartRate:130},{...metrics,LTHR:165}).basis,'LTHR');
  assert.equal(calculateActivityTss({sport:'swim',durationSeconds:3600,paceSecondsPerKm:1000},metrics).points,100);
});

test('4 × 100 m com três pausas mantém dose, tempo, carga, ritmo e aderência',()=>{
  assert.deepEqual(validateSession(session),[]);
  assert.deepEqual(sessionTotals(session),{distanceM:400,durationMin:1,recoveries:3});
  const planned=estimatePlannedTss(session,metrics);
  const load=calculateActivityTss(activity,metrics);
  assert.equal(planned.points,11.11);
  assert.equal(load.points,planned.points);
  assert.equal(load.blocks[1].points,0);
  const records=[{id:'swim',input:activity,load}];
  const comparison=buildSessionComparison(session,planned,records);
  assert.equal(comparison.planned.durationSeconds,460);
  assert.equal(comparison.planned.distanceMeters,400);
  assert.deepEqual(comparison.delta,{durationSeconds:0,distanceMeters:0,loadPoints:0});
  assert.match(comparison.planned.intensity[0],/min\/100 m/);
  assert.equal(analyzeSessionAdherence(session,planned,records).score,100);
  const slow=structuredClone(activity);
  slow.blocks.forEach(b=>{if(b.kind==='work')b.durationSeconds=130;});
  slow.durationSeconds=580;
  assert.ok(analyzeSessionAdherence(session,planned,[{input:slow}]).score<100);
});

test('piscina, águas abertas, blocos auxiliares e restrições por modalidade',()=>{
  const slot={id:'swim',sport:'swim',day:1,classification:'Q1',custom:session};
  assert.equal(copyCalendarSession(slot).custom.poolLengthMeters,25);
  assert.ok(validateSession({...session,poolLengthMeters:13}).length);
  assert.ok(validateSession({...session,blocks:[{...session.blocks[0],stroke:'invalid'}]}).length);
  for(const prescription of ['power','zone','powerPct']){
    assert.ok(validateSession({...session,blocks:[{...session.blocks[0],prescription}]}).length);
  }
  const change=structuredClone(session);
  change.blocks[0].work.value=125;
  change.poolLengthMeters=50;
  assert.ok(validateSession(change).some(e=>e.field==='blocks.0.work.value'));
  change.poolLengthMeters=0;
  assert.deepEqual(validateSession(change),[]);
  change.blocks[0].recovery={value:25,unit:'m'};
  assert.equal(estimatePlannedTss(change,metrics).available,false);
  change.blocks[0].lastRecovery=true;
  assert.equal(sessionTotals(change).distanceM,600);
});
