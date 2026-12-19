import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { calculateActivityTss, estimatePlannedTss, buildTrainingSeries } from '../public/training-load.mjs';

const near=(actual,expected,tolerance=1e-5)=>assert.ok(Math.abs(actual-expected)<tolerance,`${actual} ≉ ${expected}`);
const throws422=fn=>assert.throws(fn,error=>error.status===422);
const activity=(sport,fields={})=>({sport,durationSeconds:3600,...fields});
const metrics={FTP:250,LTP:300,LTHR:170,CP:200,VDOT:50,CS:4};
const block=(prescription,intensity,value=60,unit='min',stage='main')=>({stage,kind:'continuous',work:{value,unit},prescription,intensity});
const planned=(sport,blocks)=>({sport,custom:{name:'Teste',sport,classification:'Q1',notes:'',blocks}});
const actual=(date,tss,more={})=>({date,tss,activityCount:1,missingCount:0,...more});
const future=(date,tss,more={})=>({date,tss,sessionCount:1,missingCount:0,...more});
const series=more=>buildTrainingSeries({from:'2026-11-01',to:'2026-11-03',today:'2026-11-03',...more});

test('cycling NP uses the public formula and identifies its provided reference',()=>{
  const load=calculateActivityTss(activity('bike',{normalizedPowerWatts:200}),metrics);
  assert.equal(load.points,64);assert.equal(load.basis,'FTP');assert.equal(load.referenceValue,250);
  assert.equal(load.method,'tss-power-np-v1');assert.equal(load.estimated,false);
  assert.equal(calculateActivityTss(activity('bike',{normalizedPowerWatts:250}),metrics).points,100);
});
test('cycling NP has priority over mean power and other channels',()=>{
  const load=calculateActivityTss(activity('bike',{normalizedPowerWatts:250,averagePowerWatts:200,averageHeartRate:170}),metrics);
  assert.equal(load.points,100);assert.equal(load.method,'tss-power-np-v1');
});
test('zero measured power produces a legitimate zero rather than a missing-data zero',()=>{
  for(const field of ['normalizedPowerWatts','averagePowerWatts']){
    const load=calculateActivityTss(activity('bike',{[field]:0}),metrics);
    assert.equal(load.available,true);assert.equal(load.points,0);
  }
  assert.equal(calculateActivityTss(activity('bike'),metrics).points,null);
});
test('cycling average power and power blocks are explicitly estimated',()=>{
  const load=calculateActivityTss(activity('bike',{averagePowerWatts:200}),metrics);
  assert.equal(load.points,64);assert.equal(load.estimated,true);assert.equal(load.method,'tss-power-average-estimate-v1');
  const blocks=[{durationSeconds:1800,powerWatts:250},{durationSeconds:1800,powerWatts:125}];
  assert.equal(calculateActivityTss(activity('bike',{blocks}),metrics).points,62.5);
});
test('bike never substitutes CP or heart rate for missing FTP/power',()=>{
  const missingFtp=calculateActivityTss(activity('bike',{normalizedPowerWatts:200}),{CP:250});
  assert.equal(missingFtp.available,false);assert.equal(missingFtp.points,null);
  const hr=calculateActivityTss(activity('bike',{averageHeartRate:170}),metrics);
  assert.equal(hr.available,false);assert.match(hr.reason,/FC e CP/);
});
test('running reliable pace and LTP take priority over heart rate',()=>{
  const load=calculateActivityTss(activity('run',{paceSecondsPerKm:600,averageHeartRate:170}),metrics);
  assert.equal(load.points,25);assert.equal(load.basis,'LTP');assert.equal(load.method,'tss-pace-estimate-v1');
  assert.equal(load.estimated,true);assert.ok(load.warnings.some(w=>w.includes('rTSS')));
});
test('running pace blocks retain their duration-weighted squared intensities',()=>{
  const load=calculateActivityTss(activity('run',{blocks:[{durationSeconds:1800,paceSecondsPerKm:300},{durationSeconds:1800,paceSecondsPerKm:600}]}),metrics);
  assert.equal(load.points,62.5);assert.equal(load.blocks.length,2);
});
test('unreliable pace or absent LTP fall back to HR for the whole running activity',()=>{
  for(const [input,thresholds] of [
    [activity('run',{paceSecondsPerKm:300,paceReliable:false,averageHeartRate:170}),metrics],
    [activity('run',{paceSecondsPerKm:300,averageHeartRate:170}),{LTHR:170}],
  ]){
    const load=calculateActivityTss(input,thresholds);
    assert.equal(load.points,100);assert.equal(load.method,'tss-hr-estimate-v1');
    assert.ok(load.warnings.some(w=>w.includes('atividade inteira')));
  }
});
test('incomplete pace blocks fall back to a complete HR channel without mixing scores',()=>{
  const input=activity('run',{blocks:[{durationSeconds:1800,paceSecondsPerKm:300,heartRate:170},{durationSeconds:1800,heartRate:170}]});
  const load=calculateActivityTss(input,metrics);
  assert.equal(load.points,100);assert.equal(load.basis,'LTHR');assert.equal(load.blocks.length,2);
  delete input.blocks[0].heartRate;
  assert.equal(calculateActivityTss(input,metrics).available,false);
});
test('a complete whole-activity mean can replace an incomplete block channel transparently',()=>{
  const input=activity('run',{paceSecondsPerKm:600,blocks:[{durationSeconds:1800,paceSecondsPerKm:300},{durationSeconds:1800,heartRate:170}]});
  const load=calculateActivityTss(input,metrics);
  assert.equal(load.points,25);assert.equal(load.blocks.length,1);assert.ok(load.warnings.some(w=>w.includes('atividade inteira')));
});
test('Friel rates have explicit threshold boundaries and representative low-zone rates',()=>{
  for(const [hr,points,zone] of [[84,30,'1'],[85,55,'2'],[90,70,'3'],[95,80,'4'],[100,100,'5a'],[103,120,'5b'],[106,120,'5b'],[107,140,'5c']]){
    const load=calculateActivityTss(activity('other',{averageHeartRate:hr}),{LTHR:100});
    assert.equal(load.points,points);assert.equal(load.blocks[0].zone,zone);assert.equal(load.method,'tss-hr-estimate-v1');
  }
});
test('strength uses HR with its interpretation limit, and does not infer HR from pace or RPE',()=>{
  const load=calculateActivityTss(activity('strength',{averageHeartRate:170}),metrics);
  assert.equal(load.points,100);assert.ok(load.warnings.some(w=>w.includes('carga muscular')));
  const missing=calculateActivityTss(activity('strength',{paceSecondsPerKm:300,rpe:7}),metrics);
  assert.equal(missing.available,false);assert.equal(missing.points,null);
});
test('legacy VDOT/CS values do not silently become an LTP measurement',()=>{
  const load=calculateActivityTss(activity('run',{paceSecondsPerKm:300}),{VDOT:50,CS:4});
  assert.equal(load.available,false);assert.equal(load.points,null);
});
test('invalid channels return unavailable instead of throwing or fabricating a total',()=>{
  for(const input of [activity('bike',{averagePowerWatts:NaN}),activity('bike',{normalizedPowerWatts:Infinity}),activity('run',{paceSecondsPerKm:'300'}),activity('run',{averageHeartRate:0}),activity('run',{paceSecondsPerKm:-1})]){
    const load=calculateActivityTss(input,metrics);assert.equal(load.available,false);assert.equal(load.points,null);assert.ok(load.reason);
  }
});
test('invalid shared structure is rejected with status 422',()=>{
  for(const input of [null,activity('unknown-sport'),activity('run',{durationSeconds:0}),activity('run',{durationSeconds:86401}),activity('run',{paceReliable:'false'}),activity('run',{blocks:[]}),activity('run',{blocks:[null]}),activity('run',{blocks:[{durationSeconds:3598}]})])throws422(()=>calculateActivityTss(input,metrics));
  throws422(()=>calculateActivityTss(activity('run'),metrics,{asOf:'2026-02-30'}));
});
test('one-second duration tolerance does not drift the activity total',()=>{
  const load=calculateActivityTss(activity('bike',{blocks:[{durationSeconds:1799.5,powerWatts:250},{durationSeconds:1799.5,powerWatts:250}]}),metrics);
  assert.equal(load.durationMinutes,60);assert.equal(load.points,100);
});
test('threshold age and validity are evaluated at activity date, not the viewing date',()=>{
  const thresholds={FTP:{value:250,assessedAt:'2026-01-01',reviewDays:84}};
  assert.equal(calculateActivityTss(activity('bike',{normalizedPowerWatts:250}),thresholds,{asOf:'2026-02-01'}).warnings.some(w=>w.includes('reavaliação')),false);
  assert.equal(calculateActivityTss(activity('bike',{normalizedPowerWatts:250}),thresholds,{asOf:'2026-05-01'}).warnings.some(w=>w.includes('reavaliação')),true);
  assert.equal(calculateActivityTss(activity('bike',{normalizedPowerWatts:250}),thresholds,{asOf:'2025-12-31'}).available,false);
});
test('short NP efforts retain a specific limitation warning',()=>{
  const load=calculateActivityTss(activity('bike',{durationSeconds:300,normalizedPowerWatts:250}),metrics);
  assert.ok(load.warnings.some(w=>w.includes('10 minutos')));
});
test('planned continuous pace and cycling power match transparent examples',()=>{
  const run=estimatePlannedTss(planned('run',[block('pace',{paceFast:'10:00',paceSlow:'10:00'})]),metrics);
  assert.equal(run.points,25);assert.equal(run.source,'planned');assert.equal(run.estimated,true);
  const bike=estimatePlannedTss(planned('bike',[block('power',{powerMin:200,powerMax:200})]),metrics);
  assert.equal(bike.points,64);assert.equal(bike.method,'tss-power-average-estimate-v1');
});
test('CP percentages describe a target in watts but only FTP normalizes cycling TSS',()=>{
  const session=planned('bike',[block('powerPct',{percentMin:90,percentMax:90,basis:'CP'})]);
  const load=estimatePlannedTss(session,{CP:200,FTP:300});
  assert.equal(load.points,36);assert.equal(load.basis,'FTP');assert.equal(load.referenceValue,300);
  assert.equal(load.blocks[0].intensity,180);assert.ok(load.warnings.some(w=>w.includes('sem equiparar')));
  assert.equal(estimatePlannedTss(session,{FTP:300}).available,false);
  assert.equal(estimatePlannedTss(session,{CP:200}).available,false);
});
test('planned running distance derives time only from a known pace channel',()=>{
  const run=estimatePlannedTss(planned('run',[block('pace',{paceFast:'05:00',paceSlow:'05:00'},10,'km')]),metrics);
  assert.equal(run.durationMinutes,50);assert.equal(run.points,83.33);
  const bike=estimatePlannedTss(planned('bike',[block('power',{powerMin:200,powerMax:200},20,'km')]),metrics);
  assert.equal(bike.available,false);assert.match(bike.reason,/distância exige duração/);
});
test('planned HR sessions estimate easy auxiliary blocks and count recoveries exactly',()=>{
  const interval={stage:'main',kind:'interval',reps:2,work:{value:10,unit:'min'},recovery:{value:2,unit:'min'},lastRecovery:false,prescription:'hr',intensity:{hrMin:170,hrMax:170}};
  const session=planned('run',[block('zone',{zone:'E'},10,'min','warmup'),interval,block('zone',{zone:'E'},5,'min','cooldown')]);
  const load=estimatePlannedTss(session,metrics);
  assert.equal(load.durationMinutes,37);assert.equal(load.points,41.83);assert.equal(load.basis,'LTHR');
  interval.lastRecovery=true;
  assert.equal(estimatePlannedTss(session,metrics).durationMinutes,39);
});
test('planned mixed methods are not added as a misleading complete session score',()=>{
  const session=planned('run',[block('pace',{paceFast:'05:00',paceSlow:'05:00'},30),block('hr',{hrMin:170,hrMax:170},30)]);
  const load=estimatePlannedTss(session,metrics);
  assert.equal(load.available,false);assert.equal(load.points,null);assert.match(load.reason,/mistura/);
});
test('legacy custom blocks remain supported without rebranding their old saved score',()=>{
  const custom={sport:'run',reps:2,lastRecovery:false,warmup:{value:10,unit:'min'},work:{value:5,unit:'min'},recovery:{value:1,unit:'min'},cooldown:{value:10,unit:'min'},prescription:'pace',intensity:{paceFast:'05:00',paceSlow:'05:00'}};
  const load=estimatePlannedTss({sport:'run',custom},metrics);
  assert.equal(load.available,true);assert.equal(load.durationMinutes,31);assert.equal(load.method,'tss-pace-estimate-v1');
});
test('all 166 original models produce planned estimates from explicit LTP',async()=>{
  const {sessions}=JSON.parse(await readFile(new URL('../public/data/sessions.json',import.meta.url),'utf8'));
  const before=structuredClone(sessions);
  for(const template of sessions){const load=estimatePlannedTss({sport:'run'},metrics,{template});assert.equal(load.available,true,`${template.id}: ${load.reason}`);assert.ok(load.points>0);}
  assert.deepEqual(sessions,before);
});
test('daily recurrence uses 1/42 and 1/7 while TSB precedes the day current load',()=>{
  const {days}=series({dailyActual:[actual('2026-11-01',100)]});
  near(days[0].ctl,100/42);near(days[0].atl,100/7);assert.equal(days[0].tsb,0);
  near(days[1].ctl,100/42*41/42);near(days[1].atl,100/7*6/7);near(days[1].tsb,100/42-100/7);
  assert.equal(days[1].tss,0);assert.equal(days[1].activityCount,0);
});
test('the view window never resets the earlier observed history',()=>{
  const result=series({from:'2026-11-10',to:'2026-11-10',today:'2026-11-10',dailyActual:[actual('2026-11-01',100)]});
  near(result.days[0].ctl,100/42*(41/42)**9);near(result.days[0].atl,100/7*(6/7)**9);
  near(result.days[0].tsb,100/42*(41/42)**8-100/7*(6/7)**8);
});
test('an end-of-day baseline starts recurrence on the next day',()=>{
  const result=series({baseline:{date:'2026-10-31',ctl:10,atl:20},dailyActual:[actual('2026-11-01',100)]});
  assert.equal(result.days[0].tsb,-10);near(result.days[0].ctl,10+90/42);near(result.days[0].atl,20+80/7);
});
test('baseline replaces prior state without retroactively filling days before it',()=>{
  const result=series({baseline:{date:'2026-11-02',ctl:50,atl:20},dailyActual:[actual('2026-11-01',400),actual('2026-11-02',400)]});
  assert.equal(result.days[0].ctl,null);assert.equal(result.days[1].ctl,50);assert.equal(result.days[1].tsb,null);
  near(result.days[2].ctl,50*41/42);assert.equal(result.days[2].tsb,30);
  const earlier=series({to:'2026-11-01',baseline:{date:'2026-11-02',ctl:50,atl:20}});
  assert.equal(earlier.days[0].ctl,null);
});
test('partial unknown actual load preserves the known subtotal but invalidates subsequent state',()=>{
  const result=series({dailyActual:[actual('2026-11-01',100),actual('2026-11-02',25,{activityCount:2,missingCount:1})]});
  const day=result.days[1];assert.equal(day.tss,null);assert.equal(day.actualTss,null);assert.equal(day.knownActualTss,25);assert.equal(day.ctl,null);assert.equal(day.atl,null);
  near(day.tsb,100/42-100/7);assert.equal(result.days[2].tsb,null);assert.equal(result.days[2].ctl,null);
});
test('explicit null actual load poisons state even without a populated missing count',()=>{
  const result=series({dailyActual:[actual('2026-11-01',null)]});
  assert.equal(result.days[0].tsb,0);assert.equal(result.days[0].ctl,null);assert.equal(result.days[1].tsb,null);
});
test('past planned sessions never count as actual and projections start strictly after today',()=>{
  const result=series({today:'2026-11-02',dailyActual:[actual('2026-11-01',100)],dailyPlanned:[future('2026-11-01',999),future('2026-11-02',999),future('2026-11-03',50)]});
  assert.equal(result.days[0].tss,100);assert.equal(result.days[1].tss,0);assert.equal(result.days[1].projected,false);
  assert.equal(result.days[2].tss,50);assert.equal(result.days[2].projected,true);
});
test('unknown planned future load affects projections and not previously observed state',()=>{
  const result=series({to:'2026-11-04',today:'2026-11-02',dailyActual:[actual('2026-11-01',100)],dailyPlanned:[future('2026-11-01',null,{missingCount:1}),future('2026-11-03',20,{missingCount:1}),future('2026-11-04',100)]});
  assert.notEqual(result.days[1].ctl,null);assert.notEqual(result.days[2].tsb,null);assert.equal(result.days[2].ctl,null);assert.equal(result.days[3].tsb,null);
});
test('no actual history has no observed indices and only a clearly identified future bootstrap',()=>{
  const result=series({today:'2026-11-02',dailyPlanned:[future('2026-11-03',100)]});
  assert.equal(result.hasObservedHistory,false);assert.equal(result.initialization.kind,'projection-bootstrap');
  assert.equal(result.days[0].ctl,null);assert.equal(result.days[1].ctl,null);assert.equal(result.days[1].tsb,null);
  near(result.days[2].ctl,100/42);assert.equal(result.days[2].tsb,0);assert.ok(result.warnings.some(w=>w.includes('hipótese inicial')));
});
test('an explicit baseline permits indices without observed activity records',()=>{
  const result=series({baseline:{date:'2026-10-31',ctl:42,atl:7}});
  assert.equal(result.hasObservedHistory,false);assert.equal(result.days[0].ctl,41);assert.equal(result.days[0].atl,6);assert.equal(result.days[0].tsb,35);
});
test('daily aggregation is chronological, deterministic, and does not mutate caller data',()=>{
  const input={dailyActual:[actual('2026-11-03',30),actual('2026-11-01',40),actual('2026-11-01',60)]};
  const before=structuredClone(input),result=series(input);
  assert.deepEqual(result.days.map(day=>day.date),['2026-11-01','2026-11-02','2026-11-03']);
  assert.equal(result.days[0].tss,100);assert.equal(result.days[0].activityCount,2);assert.deepEqual(input,before);
});
test('series rejects invalid dates, future actuals, malformed baselines, negative loads and overlong windows',()=>{
  for(const changes of [{from:'2026-02-30'},{to:'2026-10-01'},{to:'2029-11-01'},{dailyActual:[actual('2026-11-04',100)]},{dailyActual:[actual('2026-11-01',-1)]},{baseline:{date:'2026-11-04',ctl:0,atl:0}},{baseline:{date:'2026-10-31',ctl:501,atl:0}},{baseline:{date:'2026-10-31',ctl:NaN,atl:0}}])throws422(()=>series(changes));
});
