import test from 'node:test';
import assert from 'node:assert/strict';
import {generateWeekProposal,WEEK_PLANNER_POLICY} from '../server/week-planner-engine.mjs';
import {calculateActivityTss} from '../public/training-load.mjs';
import {validateSession,isRestorablePlan} from '../public/validation.mjs';
const shift=(date,days)=>new Date(Date.parse(date+'T12:00:00Z')+days*86400000).toISOString().slice(0,10);
const TODAY='2026-12-04',TARGET='2026-12-07';
const metric=(value,date='2026-11-01')=>({value,assessedAt:date,reviewDays:84});
function fixture({sport='run',phase='Base',durationMinutes=40,pace=400,power=162.5,referenceValue,weekdays=[0,2,4]}={}){
  const metrics={LTP:metric(300),FTP:metric(250),LTHR:metric(160)};
  if(referenceValue)metrics[sport==='run'?'LTP':'FTP']=metric(referenceValue);
  const document={schema:1,name:'Preparação',athlete:'Atleta',start:'2026-11-02',totalWeeks:8,frequency:3,mesocycles:[{id:'meso',phase,weeks:8}],weekPhases:{},schedule:Object.fromEntries(Array.from({length:8},(_,i)=>[i+1,[]]))};
  const activities=[];
  function add(date,{sport:kind=sport,minutes=durationMinutes,paceSecondsPerKm=pace,averagePowerWatts=power,blocks,normalizedPowerWatts}={}){
    const input={sport:kind,durationSeconds:minutes*60,...kind==='run'?{paceSecondsPerKm}:kind==='bike'?{averagePowerWatts}:{averageHeartRate:120},...(blocks?{blocks}:{}),...(normalizedPowerWatts?{normalizedPowerWatts}:{})};
    const row={id:'activity-'+activities.length,performed_on:date,sport:kind,input,load:calculateActivityTss(input,metrics,{asOf:date})};activities.push(row);return row;
  }
  for(const offset of [-35,-28,-21,-14])for(const day of weekdays)add(shift(TARGET,offset+day));
  // Last available week is still in progress; these sessions inform the rolling window.
  for(const day of weekdays.filter(day=>day<=4))add(shift(TARGET,-7+day));
  const input={document,targetWeek:6,today:TODAY,profile:{availability:{run:[1,2,3,4,5,6,7],bike:[1,2,3,4,5,6,7],strength:[1,2,3,4,5,6,7]}},metrics,activities,feedback:[],fitnessTests:[]};
  return {input,add,metrics,activities,document};
}
const run=input=>generateWeekProposal(input);

test('produces deterministic valid draft using actual days, without mutating history or document',()=>{
  const f=fixture(),before=structuredClone(f.input),a=run(f.input),b=run(f.input);
  assert.equal(a.canApply,true);assert.deepEqual(a,b);assert.deepEqual(f.input,before);
  assert.equal(a.sessions.length,3);assert.deepEqual(a.sessions.map(s=>s.day),[1,3,5]);
  assert.equal(a.analysis.sports[0].proposedMinutes,120);assert.equal(a.reviewRequired,true);
  for(const s of a.sessions)assert.deepEqual(validateSession(s.custom),[]);
  const draft=structuredClone(f.document);draft.schedule[6]=a.sessions;
  assert.equal(isRestorablePlan(draft,new Set()),true);
});

test('too little history returns explicit block and no fabricated plan',()=>{
  const f=fixture();f.input.activities=f.activities.slice(-3);
  const result=run(f.input);assert.equal(result.canApply,false);assert.deepEqual(result.sessions,[]);
  assert.match(result.blockedReasons.join(' '),/duas semanas completas/);
});

test('unknown TSS is never zero; comparable current references required for numerical targets',()=>{
  const f=fixture();f.activities[0].load={available:false,points:null,method:null};
  const result=run(f.input);assert.equal(result.canApply,true);
  assert.equal(result.analysis.load.comparableTss,false);assert.equal(result.analysis.load.ctl,null);
  assert.equal(result.analysis.load.proposedTss,null);assert.equal(result.analysis.weeks.find(w=>w.start==='2026-11-02').tss,null);
  assert.ok(result.sessions.every(s=>s.custom.blocks.every(b=>b.prescription==='rpe')));
  assert.match(result.warnings.join(' '),/Carga desconhecida não recebeu zero/);
});

test('equal duration cannot silently raise planned TSS above comparable observed budget',()=>{
  const f=fixture({durationMinutes:30,pace:500}),result=run(f.input),sport=result.analysis.sports[0];
  assert.equal(sport.referenceMinutes,90);assert.equal(sport.targetTss,54);
  assert.ok(sport.estimatedTss<=54);assert.ok(sport.proposedMinutes<90);
  assert.ok(sport.adjustmentPercent<0);assert.equal(sport.unscheduledMinutes,Math.round((sport.targetMinutes-sport.proposedMinutes)*100)/100);
  assert.match(sport.reason,/manter minutos teria aumentado/);
});

test('changing current FTP/LTP does not recalibrate old loads or grant quality',()=>{
  for(const sport of ['run','bike']){
    const f=fixture({sport,phase:'Threshold'}),before=structuredClone(f.activities.map(row=>row.load));
    f.metrics[sport==='run'?'LTP':'FTP'].value=sport==='run'?270:300;
    const result=run(f.input);assert.equal(result.canApply,true);assert.deepEqual(f.activities.map(row=>row.load),before);
    assert.ok(result.sessions.every(s=>s.classification==='E'&&s.custom.blocks.every(b=>b.prescription==='rpe')));
    assert.equal(result.analysis.sports[0].estimatedTss,null);
    assert.match(result.warnings.join(' '),/não são comparáveis à referência atual/);
  }
});

test('target mesocycle and weekly override control taper, independent of current phase',()=>{
  const f=fixture();f.document.weekPhases[6]='Taper';
  const result=run(f.input);assert.equal(result.currentPhase,'Base');assert.equal(result.phase,'Taper');
  assert.equal(result.analysis.sports[0].targetMinutes,84);assert.equal(result.analysis.sports[0].policyVolumeFactor,0.7);
  assert.equal(result.analysis.sports[0].proposedMinutes,84);
});

test('non-Monday plan start maps availability using actual calendar weekday',()=>{
  const f=fixture();f.document.start='2026-11-04';f.input.targetWeek=6;
  f.input.profile.availability.run=[1,3,5];const result=run(f.input);
  assert.equal(result.start,'2026-12-09');assert.equal(result.canApply,true);
  for(const detail of result.sessionDetails)assert.ok([1,3,5].includes((new Date(detail.date+'T12:00:00Z').getUTCDay()+6)%7+1));
  assert.ok(result.sessions.every(s=>[1,3,6].includes(s.day)));
});

test('unknown or empty availability is not inferred from habitual training days',()=>{
  const f=fixture();f.input.profile.availability.run=null;
  let result=run(f.input);assert.equal(result.canApply,false);assert.match(result.warnings.join(' '),/Disponibilidade de corrida não informada/);
  f.input.profile.availability.run=[];result=run(f.input);assert.equal(result.canApply,false);assert.match(result.warnings.join(' '),/Nenhum dia disponível/);
});

test('constrained schedule does not compress missing sessions or force publication minimum',()=>{
  const f=fixture();f.input.profile.availability.run=[2];const result=run(f.input),sport=result.analysis.sports[0];
  assert.equal(result.canApply,true);assert.equal(result.sessions.length,1);assert.equal(sport.proposedMinutes,40);
  assert.equal(sport.unscheduledMinutes,80);assert.match(result.warnings.join(' '),/menos de três sessões/);
});

test('substantial or repeated discomfort blocks automated proposal without diagnosing athlete',()=>{
  for(const values of [[5],[3,3]]){
    const f=fixture();f.input.feedback=values.map((discomfort,index)=>({date:shift(TODAY,-index),feedback:{discomfort}}));
    const result=run(f.input);assert.equal(result.canApply,false);assert.deepEqual(result.sessions,[]);assert.equal(result.analysis.load.proposedTss,null);
    assert.match(result.blockedReasons.join(' '),/não interpreta esse relato como diagnóstico/);
  }
});

test('recent subjective effort reduces volume without substituting TSS or reading free text',()=>{
  const f=fixture();f.input.feedback=[{date:TODAY,feedback:{rpe:9,discomfort:0,note:'Algum texto livre'}},{date:TODAY,feedback:null,status:'unreported'}];
  const result=run(f.input);assert.equal(result.canApply,true);assert.equal(result.analysis.feedbackCount,1);
  assert.equal(result.analysis.sports[0].targetMinutes,102);assert.ok(result.sessions.every(s=>s.classification==='E'));
});

test('rolling seven days include the incomplete current week and cannot be masked across sports',()=>{
  const f=fixture({phase:'Threshold',pace:300});
  for(const offset of [-35,-28,-21,-14])for(const day of [0,2,4])f.add(shift(TARGET,offset+day),{sport:'bike',minutes:120});
  // Running rises sharply this incomplete week while the large cycling volume disappears.
  for(const row of f.activities.filter(row=>row.sport==='run'&&row.performed_on>='2026-11-30')){
    row.input.durationSeconds=3600;row.load=calculateActivityTss(row.input,f.metrics,{asOf:row.performed_on});
  }
  const result=run(f.input),running=result.analysis.sports.find(s=>s.sport==='run');
  assert.equal(result.analysis.load.recent7Minutes,180);assert.ok(result.analysis.load.referenceWeeklyMinutes>180);
  assert.equal(running.policyVolumeFactor,0.9);assert.ok(result.sessions.filter(s=>s.sport==='run').every(s=>s.classification==='E'));
  assert.match(result.warnings.join(' '),/mesmo que outra modalidade tenha diminuído/);
});

test('calendar tests reserve their day and generated quality avoids adjacent test dates',()=>{
  const f=fixture({phase:'Threshold',pace:300});f.input.fitnessTests=[{scheduledOn:'2026-12-09',status:'scheduled'}];
  const result=run(f.input);assert.equal(result.canApply,true);assert.ok(result.sessions.every(s=>s.day!==3));
  assert.ok(result.sessions.filter(s=>s.classification==='Q1').every(s=>Math.abs(s.day-3)>1));
  assert.equal(result.analysis.reservedTestDates[0],'2026-12-09');
});

test('cycling zone coefficients and repeated exposure prevent unsupported R intervals',()=>{
  const f=fixture({sport:'bike',phase:'Repetition',power:295}),result=run(f.input);
  assert.equal(result.canApply,true);
  assert.ok(result.sessions.every(s=>s.custom.blocks.every(b=>b.intensity?.zone!=='R')));
  assert.ok(result.sessions.some(s=>s.custom.blocks.some(b=>b.intensity?.zone==='I')));
  const once=fixture({sport:'bike',phase:'Repetition',power:250});
  once.activities[0].load.blocks.push({durationSeconds:60,relativeIntensity:1.3,intensityUnit:'W'});
  const singleExposure=run(once.input);
  assert.ok(singleExposure.sessions.every(s=>s.custom.blocks.every(b=>b.intensity?.zone!=='R')));
});

test('normalized power is load evidence but not proof of a sustained interval intensity',()=>{
  const f=fixture({sport:'bike',phase:'Interval'});
  for(const row of f.activities){row.input.normalizedPowerWatts=300;row.load=calculateActivityTss(row.input,f.metrics,{asOf:row.performed_on});}
  const result=run(f.input);assert.equal(result.canApply,true);assert.ok(result.sessions.every(s=>s.classification==='E'));
});

test('metrics expiring inside target week require PSE fallback for the whole draft',()=>{
  const f=fixture();f.metrics.LTP.reviewDays=38; // Nov1+38=Dec9, target endsDec13.
  const result=run(f.input);assert.equal(result.canApply,true);
  assert.ok(result.sessions.every(s=>s.custom.blocks.every(b=>b.prescription==='rpe')));
  assert.match(result.warnings.join(' '),/fim da semana proposta/);
});

test('several sports may share a day while a full free day and per-day limits remain',()=>{
  const f=fixture();for(const offset of [-35,-28,-21,-14,-7])for(const day of [0,2,4])f.add(shift(TARGET,offset+day),{sport:'bike',minutes:60});
  f.input.profile.availability.run=[1,3,5];f.input.profile.availability.bike=[1,3,5];
  const result=run(f.input);assert.equal(result.sessions.length,6);
  const counts=new Map();for(const s of result.sessions)counts.set(s.day,(counts.get(s.day)||0)+1);
  assert.deepEqual([...counts.values()],[2,2,2]);assert.ok(counts.size<=6);
});

test('rejects past/distant targets and ignores future actual entries',()=>{
  const f=fixture();assert.throws(()=>run({...f.input,targetWeek:5}),/ainda não começou/);
  assert.throws(()=>run({...f.input,targetWeek:8}),/próximos 14 dias/);
  const before=run(f.input);f.add('2026-12-10',{minutes:600});assert.deepEqual(run(f.input),before);
  assert.equal(WEEK_PLANNER_POLICY.version,'assisted-week-v1');
});


test('preserves short and long habitual days without redistributing removed availability',()=>{
  const f=fixture();
  for(const row of f.activities){const day=new Date(row.performed_on+'T12:00:00Z').getUTCDay();row.input.durationSeconds=(day===5?90:15)*60;row.load=calculateActivityTss(row.input,f.metrics,{asOf:row.performed_on});}
  let result=run(f.input);assert.deepEqual(result.sessionDetails.map(item=>item.durationMinutes),[15,15,90]);
  f.input.profile.availability.run=[1,3];result=run(f.input);
  assert.deepEqual(result.sessionDetails.map(item=>item.durationMinutes),[15,15]);
  assert.equal(result.analysis.sports[0].unscheduledMinutes,90);
});
