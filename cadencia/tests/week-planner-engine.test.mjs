import test from 'node:test';
import assert from 'node:assert/strict';
import {generateWeekProposal,WEEK_PLANNER_POLICY} from '../server/week-planner-engine.mjs';
import {calculateActivityTss} from '../public/training-load.mjs';
import {validateSession,isRestorablePlan,sessionTotals} from '../public/validation.mjs';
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

test('draft mode makes a conservative starter on actual weekdays and reserves strength without a workout',()=>{
  const f=fixture(),today='2026-12-06'; // Sunday: day 2 of the plan is Monday.
  Object.assign(f.document,{start:today,frequency:5});
  const input={document:f.document,targetWeek:1,today,allowPlanned:true,profile:{level:'intermediate',availability:{run:[7,2,4,6],bike:[1,3,5],strength:[1,3],swim:[1,2,7]}}};
  const result=run(input);
  assert.equal(result.algorithmVersion,'assisted-week-v2');assert.equal(result.canApply,true);
  assert.equal(result.sessions.filter(session=>['run','bike'].includes(session.sport)).length,5);
  assert.ok(result.sessions.some(session=>session.classification==='L'));
  for(const session of result.sessions){
    const date=new Date(shift(result.start,session.day-1)+'T12:00:00Z'),weekday=(date.getUTCDay()+6)%7+1;
    assert.ok(input.profile.availability[session.sport]?.includes(weekday));
    assert.deepEqual(validateSession(session.custom),[]);
    if(session.sport==='strength'){
      assert.equal(session.custom.allocationOnly,true);assert.deepEqual(session.custom.blocks,[]);
      const details=result.sessionDetails.find(item=>item.sessionId===session.id);
      assert.equal(details.allocationOnly,true);assert.equal(details.durationMinutes,null);assert.equal(details.estimatedTss,null);
    }else assert.ok(session.custom.blocks.every(block=>block.prescription==='rpe'&&block.intensity.rpe===3));
  }
  assert.equal(result.sessions.filter(session=>session.sport==='strength').length,2);
  assert.equal(result.analysis.sports.find(row=>row.sport==='run').referenceSource,'starter');
  assert.equal(result.analysis.sports.find(row=>row.sport==='strength').referenceSource,'allocation');
  assert.ok(result.analysis.weeks.every(week=>week.activityCount===0&&week.tss===null));
  assert.equal(result.analysis.load.proposedTss,null);
  assert.ok(result.analysis.freeDay&&!result.sessions.some(session=>session.day===result.analysis.freeDay));
});

test('planned references use accurate time from template and pace without treating the draft as executed',()=>{
  const f=fixture(),template={id:'run-minutes',warmup:[],main:[{kind:'continuous',duration_min:30,zone:'E'}],cooldown:[]};
  const custom=(name,classification,work,prescription,intensity)=>({name,sport:'run',classification,blocks:[{stage:'main',kind:'continuous',work,prescription,intensity}]});
  f.document.schedule[2]=[
    {id:'template',day:1,sport:'run',classification:'E',templateId:template.id},
    {id:'pace',day:3,sport:'run',classification:'L',custom:custom('Ritmo conhecido','L',{value:8,unit:'km'},'pace',{paceFast:'5:00',paceSlow:'5:00'})},
    {id:'unknown',day:5,sport:'run',classification:'E',custom:custom('Distância sem ritmo','E',{value:10,unit:'km'},'rpe',{rpe:3})},
  ];
  const options={document:f.document,targetWeek:3,today:'2026-11-04',allowPlanned:true,templates:[template],profile:{availability:{run:[1,3,5]}}};
  const result=run(options),row=result.analysis.sports[0];
  assert.equal(result.canApply,true);assert.equal(row.referenceSource,'planned');assert.deepEqual(row.referenceWeeks,[2]);
  assert.deepEqual(result.sessions.map(session=>[session.day,session.classification,sessionTotals(session.custom).durationMin]),[[1,'E',30],[3,'L',40],[5,'E',20]]);
  assert.equal(row.referenceMinutes,null);assert.equal(row.proposedMinutes,90);
  assert.equal(result.analysis.load.referenceWeeklyMinutes,null);assert.match(result.warnings.join(' '),/duração verificável/);
});

test('draft weeks can progress from an easy starter into moderate work and a taper without compounding dose',()=>{
  const f=fixture(),today='2026-12-07';
  Object.assign(f.document,{start:today,totalWeeks:5,mesocycles:[{id:'base',phase:'Base',weeks:2},{id:'build',phase:'EarlyQ',weeks:1},{id:'taper',phase:'Taper',weeks:2}],schedule:{1:[],2:[],3:[],4:[],5:[]}});
  const propose=(targetWeek,extra={})=>run({document:f.document,targetWeek,today,profile:{availability:{run:[1,3,5]}},allowPlanned:true,...extra});
  const first=propose(1);f.document.schedule[1]=first.sessions;
  const second=propose(2);f.document.schedule[2]=second.sessions;
  const third=propose(3);f.document.schedule[3]=third.sessions;
  assert.equal(third.analysis.sports[0].referenceSource,'planned');assert.deepEqual(third.analysis.sports[0].referenceWeeks,[1,2]);
  const quality=third.sessions.filter(session=>session.classification==='Q1');
  assert.equal(quality.length,1);assert.equal(quality[0].custom.blocks.find(block=>block.stage==='main').intensity.rpe,4);
  assert.equal(third.analysis.sports[0].proposedMinutes,second.analysis.sports[0].proposedMinutes);
  const blocked=propose(3,{feedback:[{date:today,feedback:{discomfort:5}}]});assert.equal(blocked.canApply,false);
  const fourth=propose(4);f.document.schedule[4]=fourth.sessions;
  const fifth=propose(5);
  assert.equal(fourth.phase,'Taper');assert.equal(fourth.analysis.sports[0].policyVolumeFactor,0.7);
  assert.equal(fifth.analysis.sports[0].proposedMinutes,fourth.analysis.sports[0].proposedMinutes);
});

test('observed draft cycling remains the primary reference and uses Friel power within the observed TSS ceiling',()=>{
  const f=fixture({sport:'bike',phase:'Interval',power:280});
  f.document.schedule[5]=[{id:'other-bicycle-day',day:2,sport:'bike',classification:'E',custom:{name:'Pedal planejado',sport:'bike',classification:'E',blocks:[{stage:'main',kind:'continuous',work:{value:20,unit:'min'},prescription:'rpe',intensity:{rpe:3}}]}}];
  f.input.profile.availability={bike:[1,3,5],swim:[2]};
  const result=run({...f.input,allowPlanned:true}),row=result.analysis.sports[0];
  assert.equal(result.canApply,true);assert.equal(row.referenceSource,'observed');
  assert.deepEqual(result.sessions.map(session=>session.day),[1,3,5]);
  const bikeIntervals=result.sessions.flatMap(session=>session.custom.blocks).find(block=>block.kind==='interval');
  assert.ok(bikeIntervals);assert.equal(bikeIntervals.prescription,'powerPct');
  assert.deepEqual(bikeIntervals.intensity,{basis:'FTP',percentMin:106,percentMax:120});
  assert.ok(row.estimatedTss<=row.targetTss+.01);
});
