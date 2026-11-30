import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { calculateAssessment, assessmentStatus, estimateSessionLoad, runningTargets, validateMetricValue, METRIC_INFO } from '../public/fitness.mjs';
import { classifyTemplate, decorateCatalog, SESSION_TYPES, LEVELS } from '../public/catalog.mjs';

const near=(actual,expected,epsilon=1e-5)=>assert.ok(Math.abs(actual-expected)<epsilon,`${actual} ≉ ${expected}`);
const throws422=fn=>assert.throws(fn,error=>error.status===422);
const continuous=(prescription,intensity,value=60,unit='min',stage='main')=>({stage,kind:'continuous',work:{value,unit},prescription,intensity});
const workout=(sport,blocks)=>({sport,custom:{name:'Sessão de teste',sport,classification:'Q1',notes:'',blocks}});
const power=(watts,value=60)=>workout('bike',[continuous('power',{powerMin:watts,powerMax:watts},value)]);
const criticalCS=[{durationSeconds:180,distanceMeters:900},{durationSeconds:600,distanceMeters:2700}];
const criticalCP=[{durationSeconds:180,powerWatts:400},{durationSeconds:600,powerWatts:300}];

test('manual assessments retain metric, units and value without conflating references',()=>{
  for(const [metric,value] of [['VDOT',50],['CS',4],['FTP',300],['CP',280]]){
    const result=calculateAssessment({metric,method:'manual',value});
    assert.equal(result.value,value);assert.equal(result.unit,METRIC_INFO[metric].unit);
    assert.equal(result.method,'manual');assert.equal(result.metric,metric);
  }
});
test('manual assessments reject nonfinite values, numeric strings and inherited object keys',()=>{
  for(const value of [null,undefined,NaN,Infinity,-1,0,'50',151])throws422(()=>calculateAssessment({metric:'VDOT',value}));
  for(const metric of ['VO2max','vdot','__proto__','constructor'])throws422(()=>validateMetricValue(metric,50));
});
test('VDOT estimates a 20-minute 5 km and increases with faster results',()=>{
  const result=calculateAssessment({metric:'VDOT',method:'race',raceDistanceMeters:5000,raceTimeSeconds:1200});
  near(result.value,49.806233);
  assert.ok(result.details.warnings.some(w=>w.includes('VO₂máx')));
  assert.ok(calculateAssessment({metric:'VDOT',method:'race',raceDistanceMeters:5000,raceTimeSeconds:1100}).value>result.value);
});
test('race method rejects wrong units, unsupported distances and incompatible metrics',()=>{
  for(const [distance,time] of [[5,1200],[1000,180],[50000,18000],[5000,20],[5000,Infinity]]){
    throws422(()=>calculateAssessment({metric:'VDOT',method:'race',raceDistanceMeters:distance,raceTimeSeconds:time}));
  }
  throws422(()=>calculateAssessment({metric:'CP',method:'race',raceDistanceMeters:5000,raceTimeSeconds:1200}));
});
test('FTP from 20 minutes uses an explicit adjustable factor',()=>{
  const ftp=calculateAssessment({metric:'FTP',method:'ftp20',meanPower20min:300});
  assert.equal(ftp.value,285);assert.equal(ftp.details.factor,0.95);
  assert.equal(calculateAssessment({metric:'FTP',method:'ftp20',meanPower20min:300,factor:0.9}).value,270);
  for(const factor of [0,0.79,1.01,NaN,'0.95'])throws422(()=>calculateAssessment({metric:'FTP',method:'ftp20',meanPower20min:300,factor}));
});
test('critical speed fits distance against time with a positive distance intercept',()=>{
  const result=calculateAssessment({metric:'CS',method:'critical',efforts:criticalCS});
  near(result.value,30/7);near(result.details.intercept,900/7);
  assert.equal(result.unit,'m/s');assert.equal(result.details.interceptUnit,'m');
  assert.equal(result.details.rSquared,1);assert.ok(result.details.warnings.some(w=>w.includes('dois esforços')));
});
test('critical power fits work against time rather than averaging powers',()=>{
  const result=calculateAssessment({metric:'CP',method:'critical',efforts:criticalCP});
  near(result.value,1800/7);near(result.details.intercept,180000/7);
  assert.equal(result.details.interceptUnit,'J');assert.equal(result.unit,'W');
  assert.notEqual(result.value,(400+300)/2);
});
test('three coherent efforts recover the known critical model regardless of input order',()=>{
  const efforts=[600,180,360].map(durationSeconds=>({durationSeconds,distanceMeters:4*durationSeconds+200}));
  const before=structuredClone(efforts),result=calculateAssessment({metric:'CS',method:'linear',efforts});
  assert.equal(result.value,4);assert.equal(result.details.intercept,200);assert.equal(result.details.rSquared,1);
  assert.deepEqual(efforts,before);assert.equal(result.details.warnings.length,0);
});
test('critical models reject insufficient, duplicate, nonmaximal or inconsistent efforts',()=>{
  const invalid=[[],[criticalCS[0]],[criticalCS[0],criticalCS[0]],
    [{durationSeconds:180,distanceMeters:900},{durationSeconds:600,distanceMeters:3100}],
    [{durationSeconds:180,distanceMeters:900},{durationSeconds:600,distanceMeters:800}],
    [{durationSeconds:0,distanceMeters:900},criticalCS[1]],
    [{durationSeconds:180,distanceMeters:Infinity},criticalCS[1]],
    [{durationSeconds:180,distanceMeters:900},{durationSeconds:600,distanceMeters:3000}]];
  for(const efforts of invalid)throws422(()=>calculateAssessment({metric:'CS',method:'critical',efforts}));
});
test('assessment age uses calendar days and the exact configurable review boundary',()=>{
  const now='2026-11-30T23:45:00Z';
  assert.deepEqual(assessmentStatus({assessedAt:'2026-09-07'},{now}),{status:'due',ageDays:84,reviewDays:84,dueAt:'2026-11-30'});
  assert.equal(assessmentStatus({assessedAt:'2026-09-08'},{now}).status,'current');
  assert.equal(assessmentStatus({assessedAt:'2026-09-08'},{now,reviewDays:28}).status,'due');
  assert.equal(assessmentStatus(null,{now}).status,'missing');
});
test('assessment alerts change at midnight in São Paulo, not three hours early at midnight UTC',()=>{
  const assessment={assessedAt:'2026-09-08'};
  const evening=assessmentStatus(assessment,{now:'2026-12-01T01:30:00Z'});
  assert.equal(evening.ageDays,83);assert.equal(evening.status,'current');assert.equal(evening.dueAt,'2026-12-01');
  const midnight=assessmentStatus(assessment,{now:new Date('2026-12-01T03:00:00Z')});
  assert.equal(midnight.ageDays,84);assert.equal(midnight.status,'due');
  assert.equal(assessmentStatus({assessedAt:'2026-12-01'},{now:'2026-12-01T01:30:00Z'}).status,'invalid');
  assert.equal(assessmentStatus({assessedAt:'2026-12-01'},{now:'2026-12-01T03:00:00Z'}).status,'current');
});
test('assessment age rejects impossible or future dates and invalid review intervals',()=>{
  for(const assessedAt of ['2026-02-29','2026-11-31','2026-12-01','2026-11-01T00:00:00Z','abc',undefined])assert.equal(assessmentStatus({assessedAt},{now:'2026-11-30'}).status,'invalid');
  assert.equal(assessmentStatus({assessedAt:'2024-02-29'},{now:'2024-03-01'}).ageDays,1);
  for(const reviewDays of [0,731,2.5,'84'])throws422(()=>assessmentStatus(null,{reviewDays}));
});
test('VDOT and critical speed produce separately identified, ordered target zones',()=>{
  for(const basis of ['VDOT','CS']){
    const result=runningTargets({VDOT:50,CS:4},{basis});
    assert.equal(result.basis,basis);
    const speeds=Object.values(result.zones).map(z=>z.speedMetersPerSecond);
    assert.ok(speeds.every((v,i)=>i===0||v>speeds[i-1]));
    for(const zone of Object.values(result.zones))near(zone.speedMetersPerSecond*zone.paceSecondsPerKm,1000,0.001);
  }
  assert.equal(runningTargets({CS:4},{basis:'CS'}).referenceSpeed,4);
  assert.ok(runningTargets({VDOT:60}).referenceSpeed>runningTargets({VDOT:50}).referenceSpeed);
  throws422(()=>runningTargets({VDOT:50},{basis:'FTP'}));
});
test('a constant hour at the cycling reference is 100 points; absolute intensity reacts to assessment changes',()=>{
  assert.equal(estimateSessionLoad(power(300),{FTP:300}).points,100);
  assert.equal(estimateSessionLoad(power(240),{FTP:300}).points,64);
  assert.equal(estimateSessionLoad(power(240),{FTP:320}).points,56.25);
  assert.equal(estimateSessionLoad(power(240,30),{FTP:300}).points,32);
});
test('power percentages explicitly select FTP or CP and preserve physical targets',()=>{
  const session=workout('bike',[continuous('powerPct',{percentMin:80,percentMax:80,basis:'CP'})]);
  const result=estimateSessionLoad(session,{FTP:350,CP:250});
  assert.equal(result.basis,'CP');assert.equal(result.referenceValue,250);assert.equal(result.points,64);
  assert.equal(result.blocks[0].intensity,200);
  assert.equal(estimateSessionLoad(power(240),{FTP:300,CP:250},{bikeBasis:'CP'}).points,92.16);
});
test('mixed FTP and CP percentages are unavailable instead of silently merged',()=>{
  const blocks=['FTP','CP'].map(basis=>continuous('powerPct',{percentMin:80,percentMax:80,basis},30));
  const result=estimateSessionLoad(workout('bike',blocks),{FTP:300,CP:250});
  assert.equal(result.available,false);assert.equal(result.points,null);assert.match(result.reason,/combinar/);
});
test('pace and distance prescriptions use the athlete critical speed without fabricated duration',()=>{
  const timed=workout('run',[continuous('pace',{paceFast:'05:00',paceSlow:'05:00'})]);
  assert.equal(estimateSessionLoad(timed,{CS:4},{runBasis:'CS'}).points,69.44);
  assert.equal(estimateSessionLoad(timed,{CS:5},{runBasis:'CS'}).points,44.44);
  const dist=workout('run',[continuous('pace',{paceFast:'04:10',paceSlow:'04:10'},10,'km')]);
  const result=estimateSessionLoad(dist,{CS:4},{runBasis:'CS'});
  assert.equal(result.durationMinutes,41.67);assert.equal(result.points,69.44);
});
test('independently prescribed block zones and interval recovery counts are preserved',()=>{
  const interval={stage:'main',kind:'interval',reps:3,work:{value:2,unit:'min'},recovery:{value:1,unit:'min'},lastRecovery:false,prescription:'zone',intensity:{zone:'T'}};
  const session=workout('run',[continuous('zone',{zone:'M'},10,'min','warmup'),interval,continuous('zone',{zone:'E'},5,'min','cooldown')]);
  const result=estimateSessionLoad(session,{CS:4},{runBasis:'CS'});
  assert.equal(result.durationMinutes,23);assert.equal(result.blocks[0].intensity,3.6);assert.equal(result.blocks.at(-1).intensity,3);
  assert.equal(result.blocks.find(b=>b.label==='Recuperação').count,2);
  const bare=workout('run',[interval]);assert.equal(estimateSessionLoad(bare,{CS:4},{runBasis:'CS'}).points,11.88);
  interval.lastRecovery=true;
  assert.equal(estimateSessionLoad(bare,{CS:4},{runBasis:'CS'}).durationMinutes,9);
});
test('an explicit zero recovery contributes no duration or invented load',()=>{
  const session=workout('bike',[{stage:'main',kind:'interval',reps:3,work:{value:10,unit:'min'},recovery:{value:0,unit:'min'},lastRecovery:true,prescription:'power',intensity:{powerMin:300,powerMax:300}}]);
  const result=estimateSessionLoad(session,{FTP:300});
  assert.equal(result.available,true);assert.equal(result.durationMinutes,30);assert.equal(result.points,50);assert.equal(result.blocks.length,1);
});
test('legacy custom sessions retain their historical structure and assumed easy support blocks',()=>{
  const legacy={sport:'run',reps:2,lastRecovery:false,prescription:'zone',intensity:{zone:'T'},warmup:{value:10,unit:'min'},work:{value:5,unit:'min'},recovery:{value:1,unit:'min'},cooldown:{value:5,unit:'min'}};
  const before=structuredClone(legacy),result=estimateSessionLoad({sport:'run',custom:legacy},{CS:4},{runBasis:'CS'});
  assert.equal(result.durationMinutes,26);assert.equal(result.points,31.67);assert.deepEqual(legacy,before);
  assert.ok(result.warnings.some(w=>w.includes('zona E')));
});
test('heart rate and perceived exertion prescriptions never produce partial fabricated totals',()=>{
  for(const [prescription,intensity] of [['hr',{hrMin:140,hrMax:160}],['rpe',{rpe:6}]]){
    const session=workout('run',[continuous('zone',{zone:'E'},10,'min','warmup'),continuous(prescription,intensity,30)]);
    const result=estimateSessionLoad(session,{VDOT:50});
    assert.equal(result.available,false);assert.equal(result.points,null);assert.deepEqual(result.blocks,[]);assert.match(result.reason,/FC\/PSE/);
  }
});
test('cycling distance without duration is unavailable because power does not determine speed',()=>{
  const result=estimateSessionLoad(workout('bike',[continuous('power',{powerMin:200,powerMax:200},40,'km')]),{FTP:300});
  assert.equal(result.available,false);assert.match(result.reason,/distância exige duração/);
});
test('missing threshold, invalid prescriptions or malformed blocks are unavailable with reasons',()=>{
  const missing=estimateSessionLoad(power(200),{});assert.equal(missing.available,false);assert.match(missing.reason,/FTP/);
  const invalid=[workout('run',[]),workout('run',[continuous('zone',{zone:'X'})]),workout('run',[continuous('pace',{paceFast:'6:00',paceSlow:'5:00'})]),workout('run',[continuous('zone',{zone:'E'},NaN)]),workout('run',[null])];
  for(const session of invalid){const result=estimateSessionLoad(session,{VDOT:50});assert.equal(result.available,false);assert.equal(result.points,null);assert.ok(result.reason);}
});
test('load marks stale assessment and rejects malformed or future assessment dates',()=>{
  const stale=estimateSessionLoad(power(200),{FTP:{value:300,assessedAt:'2000-01-01'}});
  assert.equal(stale.available,true);assert.ok(stale.warnings.some(w=>w.includes('reavaliação pendente')));
  for(const assessedAt of ['9999-12-31','2026-02-30']){
    const result=estimateSessionLoad(power(200),{FTP:{value:300,assessedAt}});
    assert.equal(result.available,false);assert.match(result.reason,/data inválida ou futura/);
  }
});
test('load warnings honor the configured review interval carried by each metric',()=>{
  const assessedAt=new Date(Date.now()-40*86400000).toISOString().slice(0,10);
  const recent=estimateSessionLoad(power(200),{FTP:{value:300,assessedAt,reviewDays:90}});
  const due=estimateSessionLoad(power(200),{FTP:{value:300,assessedAt,reviewDays:30}});
  assert.equal(recent.available,true);assert.equal(due.available,true);
  assert.equal(recent.warnings.some(w=>w.includes('reavaliação pendente')),false);
  assert.equal(due.warnings.some(w=>w.includes('reavaliação pendente')),true);
  const tenWeeksAgo=new Date(Date.now()-70*86400000).toISOString().slice(0,10);
  const defaultInterval=estimateSessionLoad(power(200),{FTP:{value:300,assessedAt:tenWeeksAgo}});
  assert.equal(defaultInterval.available,true);
  assert.equal(defaultInterval.warnings.some(w=>w.includes('reavaliação pendente')),false);
});
test('catalog groups quality and volume with transparent, overridable level labels',()=>{
  assert.equal(classifyTemplate({name:'Longão',main:[{distance_km:20,zone:'E'}]}).type,'long');
  assert.deepEqual(classifyTemplate({main:[{kind:'interval',reps:20,work_distance_m:400,work_zone:'I'}]}).levels,['advanced']);
  assert.equal(classifyTemplate({name:'Fartlek alternado',main:[]}).type,'fartlek');
  const author=classifyTemplate({type:'tempo',levels:['beginner'],rationale:'Adaptação individual.'});
  assert.deepEqual(author,{type:'tempo',levels:['beginner'],rationale:'Adaptação individual.',classificationSource:'author'});
});
test('all bundled sessions gain valid metadata and finite load without mutating the source catalog',async()=>{
  const {sessions}=JSON.parse(await readFile(new URL('../public/data/sessions.json',import.meta.url),'utf8'));
  const before=structuredClone(sessions),decorated=decorateCatalog(sessions);
  assert.ok(decorated.length>=166);
  for(const template of decorated){
    assert.ok(Object.hasOwn(SESSION_TYPES,template.type));assert.ok(template.levels.length>0);
    assert.ok(template.levels.every(key=>Object.hasOwn(LEVELS,key)));assert.ok(template.rationale.length>10);
    const load=estimateSessionLoad({sport:'run'},{VDOT:50},{template});
    assert.equal(load.available,true,`${template.id}: ${load.reason}`);assert.ok(Number.isFinite(load.points)&&load.points>0);assert.ok(load.durationMinutes>0);
  }
  assert.deepEqual(sessions,before);
});
