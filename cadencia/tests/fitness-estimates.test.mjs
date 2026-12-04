import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFitnessEstimates} from '../server/fitness-estimates.mjs';
import {FITNESS_PROTOCOLS,fitnessProtocol} from '../public/fitness-protocols.mjs';
const today='2026-12-04';
const run=(id,day,input={})=>({id,athlete_id:'athlete',name:`Corrida ${id}`,sport:'run',version:1,performed_on:`2026-12-${String(day).padStart(2,'0')}`,input:{durationSeconds:1500,distanceMeters:5000,...input}});
const bike=(id,day,input={})=>({...run(id,day),sport:'bike',input:{durationSeconds:1200,averagePowerWatts:300,...input}});
const result=rows=>buildFitnessEstimates(rows,{today});
test('fitness estimates require three independent days, duration and recent local records',()=>{
  assert.equal(result([run('a',1),run('b',1),run('c',2)]).candidates.length,0);
  assert.equal(result([run('a',1),run('b',2),run('c',3,{durationSeconds:599})]).candidates.length,0);
  assert.equal(result([run('a',1),run('b',2),{...run('c',3),performed_on:'2026-08-01'}]).candidates.length,0);
  assert.equal(result([run('a',1),run('b',2),{...run('c',3),performed_on:'2026-12-05'}]).candidates.length,0);
  for(const provider of ['strava','polar','garmin','unknown'])assert.equal(result([run('a',1),run('b',2),{...run('c',3),source_provider:provider}]).candidates.length,0);
});
test('VDOT candidate is a dated observation with explicit evidence; paused or unreliable records do not qualify',()=>{
  const rows=[run('a',1),run('b',2),run('c',3,{durationSeconds:1200})];
  const candidate=result(rows).candidates[0];
  assert.equal(candidate.metric,'VDOT');assert.equal(candidate.assessedAt,'2026-12-03');assert.equal(candidate.method,'training-estimate');assert.equal(candidate.input.method,'race');
  assert.equal(candidate.evidence[0].activityId,'c');assert.equal(candidate.eligibleDays,3);assert.ok(candidate.warnings.length>=3);assert.match(candidate.id,/^[a-f0-9]{64}$/);
  for(const extra of [{distanceEstimated:true},{paceReliable:false},{samples:[{elapsedSeconds:0},{elapsedSeconds:1200}]},{samples:[{elapsedSeconds:0},{elapsedSeconds:20,gapBefore:true}]}]){
    const candidate=result(rows.map(row=>({...row,input:{...row.input,...extra}}))).candidates[0];assert.equal(candidate,undefined);
  }
  const changed=result(rows.map(row=>row.id==='c'?{...row,version:2}:row)).candidates[0];assert.notEqual(changed.id,candidate.id);
});
test('warmup and recovery blocks cannot become a VDOT race effort',()=>{
  const rows=[run('a',1),run('b',2),run('c',3)].map(row=>({...row,input:{...row.input,blocks:[{durationSeconds:1500,distanceMeters:5000,kind:'warmup'}]}}));
  assert.equal(result(rows).candidates.length,0);
  rows[0].input.blocks[0].kind='work';assert.equal(result(rows).candidates[0].evidence[0].segment,'bloco 1');
});
test('FTP uses actual average power from exactly 20 minutes; never normalized power or longer activity average',()=>{
  const candidate=result([bike('a',1),bike('b',2),bike('c',3)]).candidates[0];assert.equal(candidate.metric,'FTP');assert.equal(candidate.value,285);
  assert.equal(result([bike('a',1,{distanceEstimated:true,paceReliable:false}),bike('b',2),bike('c',3)]).candidates[0].value,285);
  assert.equal(result([bike('a',1,{averagePowerWatts:undefined,normalizedPowerWatts:300}),bike('b',2,{durationSeconds:3600}),bike('c',3,{durationSeconds:1201})]).candidates.length,0);
  const blockBike={...bike('a',1),input:{durationSeconds:2400,normalizedPowerWatts:999,blocks:[{durationSeconds:1200,powerWatts:310,kind:'work'},{durationSeconds:1200,powerWatts:200,kind:'cooldown'}]}};
  assert.equal(result([blockBike,bike('b',2),bike('c',3)]).candidates[0].value,294.5);
});
test('catalog preserves sport-specific meanings and exposes sources/limitations',()=>{
  assert.equal(new Set(FITNESS_PROTOCOLS.map(protocol=>protocol.id)).size,FITNESS_PROTOCOLS.length);
  for(const protocol of FITNESS_PROTOCOLS){assert.ok(protocol.steps.length>=3);assert.ok(protocol.limitations.length>=2);assert.ok(protocol.sourceUrls.every(url=>url.startsWith('https://')));assert.equal(fitnessProtocol(protocol.id),protocol);}
  assert.equal(fitnessProtocol('run-cs-12-7-3').durationMinutes,175);assert.equal(fitnessProtocol('run-lthr-30').sport,'run');assert.equal(fitnessProtocol('swim-css'),null);
});
