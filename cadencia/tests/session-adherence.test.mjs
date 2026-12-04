import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSessionAdherence,adherenceBand } from '../public/session-adherence.mjs';

const continuous=(prescription='pace',intensity={paceFast:'5:00',paceSlow:'5:00'})=>({sport:'run',blocks:[{stage:'main',kind:'continuous',work:{value:10,unit:'min'},prescription,intensity}]});
const interval=()=>({sport:'run',blocks:[{stage:'main',kind:'interval',reps:3,lastRecovery:false,work:{value:1,unit:'min'},recovery:{value:1,unit:'min'},prescription:'pace',intensity:{paceFast:'4:00',paceSlow:'4:00'}}]});
const frozen={available:true,blocks:[{intensity:240,intensityUnit:'s/km'},{intensity:480,intensityUnit:'s/km'}]};
const intervalActivity=()=>({id:'a',input:{sport:'run',durationSeconds:300,distanceMeters:1000,blocks:[
  {kind:'work',durationSeconds:60,distanceMeters:250,paceSecondsPerKm:240,heartRate:170},
  {kind:'recovery',durationSeconds:60,distanceMeters:125,paceSecondsPerKm:480,heartRate:130},
  {kind:'work',durationSeconds:60,distanceMeters:250,paceSecondsPerKm:240,heartRate:170},
  {kind:'recovery',durationSeconds:60,distanceMeters:125,paceSecondsPerKm:480,heartRate:130},
  {kind:'work',durationSeconds:60,distanceMeters:250,paceSecondsPerKm:240,heartRate:170},
]}});
const summarize=activity=>({...activity,input:{sport:activity.input.sport,durationSeconds:activity.input.durationSeconds,distanceMeters:activity.input.distanceMeters,paceSecondsPerKm:activity.input.durationSeconds*1000/activity.input.distanceMeters,averageHeartRate:154}});
const component=(result,key)=>result.components.find(c=>c.key===key);

test('exact observable continuous prescription scores 100; range endpoints also agree',()=>{
  const input={sport:'run',durationSeconds:600,distanceMeters:2000,paceSecondsPerKm:300,blocks:[{durationSeconds:300,distanceMeters:1000,paceSecondsPerKm:300},{durationSeconds:300,distanceMeters:1000,paceSecondsPerKm:300}]};
  const score=analyzeSessionAdherence(continuous(),null,[{input}]);
  assert.equal(score.score,100);assert.equal(score.confidence,'complete');assert.equal(score.coveragePercent,100);
  const ranged=continuous('pace',{paceFast:'4:50',paceSlow:'5:10'});
  assert.equal(analyzeSessionAdherence(ranged,null,[{input}]).score,100);
});

test('ordered repetitions and recoveries match exactly, interleaving instead of grouping repeats',()=>{
  const result=analyzeSessionAdherence(interval(),frozen,[intervalActivity()]);
  assert.equal(result.score,100);assert.equal(result.expectedSegments,5);assert.equal(result.observedSegments,5);
  assert.equal(component(result,'intervals').score,100);assert.equal(component(result,'recoveries').score,100);
});

test('same totals do not hide inverted intensities or changed interval order',()=>{
  const original=intervalActivity();const changed=structuredClone(original);
  // Exchange measured intensities of one effort and one recovery, preserving all totals.
  for(const index of [0,1]){changed.input.blocks[index].paceSecondsPerKm=original.input.blocks[1-index].paceSecondsPerKm;changed.input.blocks[index].distanceMeters=original.input.blocks[1-index].distanceMeters;}
  const result=analyzeSessionAdherence(interval(),frozen,[changed]);
  assert.ok(result.score<90);assert.ok(component(result,'pace').score<100);
  const reordered=structuredClone(original);reordered.input.blocks=[...original.input.blocks.filter(b=>b.kind==='work'),...original.input.blocks.filter(b=>b.kind==='recovery')];
  assert.ok(analyzeSessionAdherence(interval(),frozen,[reordered]).score<100);
});

test('longer recoveries, omitted recoveries and additional repetitions reduce adherence',()=>{
  const longer=intervalActivity();for(const block of longer.input.blocks)if(block.kind==='recovery'){block.durationSeconds=120;block.distanceMeters=250;}
  longer.input.durationSeconds=420;longer.input.distanceMeters=1250;
  const longerScore=analyzeSessionAdherence(interval(),frozen,[longer]);
  assert.ok(longerScore.score<100);assert.equal(component(longerScore,'recoveries').score,0);
  const skipped=intervalActivity();skipped.input.blocks=skipped.input.blocks.filter(b=>b.kind==='work');skipped.input.durationSeconds=180;skipped.input.distanceMeters=750;
  assert.equal(component(analyzeSessionAdherence(interval(),frozen,[skipped]),'recoveries').score,0);
  const extra=intervalActivity();extra.input.blocks.push({...extra.input.blocks[0]});extra.input.durationSeconds+=60;extra.input.distanceMeters+=250;
  assert.ok(component(analyzeSessionAdherence(interval(),frozen,[extra]),'intervals').score<100);
});

test('aggregate-only interval activity cannot receive a complete perfect score',()=>{
  const result=analyzeSessionAdherence(interval(),frozen,[summarize(intervalActivity())]);
  assert.equal(result.score,99);assert.equal(result.confidence,'partial');assert.ok(result.coveragePercent<100);
  assert.equal(component(result,'pace').score,null);assert.equal(component(result,'recoveries').score,null);
});

test('no prescribed HR target does not invent one; prescribed HR missing is unavailable',()=>{
  const activity={input:{sport:'run',durationSeconds:600,distanceMeters:2000,paceSecondsPerKm:300}};
  assert.equal(component(analyzeSessionAdherence(continuous(),null,[activity]),'heartRate'),undefined);
  const p=continuous('hr',{hrMin:150,hrMax:160});
  const missing=analyzeSessionAdherence(p,null,[activity]);assert.equal(component(missing,'heartRate').score,null);assert.equal(missing.confidence,'partial');assert.ok(missing.score<100);
  activity.input.averageHeartRate=155;assert.equal(analyzeSessionAdherence(p,null,[activity]).score,99);
  activity.input.blocks=[{durationSeconds:600,heartRate:155}];assert.equal(analyzeSessionAdherence(p,null,[activity]).score,100);
  delete activity.input.blocks;
  activity.input.averageHeartRate=200;assert.ok(analyzeSessionAdherence(p,null,[activity]).score<100);
});

test('no activity and missing/deleted links are unknown; explicit not_done and other sport are zero',()=>{
  assert.equal(analyzeSessionAdherence(continuous(),null,[]).score,null);
  assert.equal(analyzeSessionAdherence(continuous(),null,[],{status:'not_done'}).score,0);
  assert.equal(analyzeSessionAdherence(continuous(),null,[{input:{sport:'bike',durationSeconds:600}}]).score,0);
  assert.equal(analyzeSessionAdherence(interval(),frozen,[intervalActivity()],{missingActivityCount:1}).score,null);
  assert.equal(analyzeSessionAdherence(interval(),frozen,[{...intervalActivity(),deletedAt:'2026-01-01'}]).score,null);
});

test('fully discrepant observable same-sport activity reaches zero',()=>{
  const result=analyzeSessionAdherence(continuous(),null,[{input:{sport:'run',durationSeconds:60,distanceMeters:50,paceSecondsPerKm:1200}}]);
  assert.equal(result.score,0);
});

test('nonfinite and unavailable prescription data never produce NaN or false perfect score',()=>{
  for(const durationSeconds of [NaN,Infinity,-1,0])assert.equal(analyzeSessionAdherence(continuous(),null,[{input:{sport:'run',durationSeconds}}]).score,null);
  assert.equal(analyzeSessionAdherence({unavailable:true},null,[intervalActivity()]).score,null);
  const result=analyzeSessionAdherence(continuous('rpe',{rpe:6}),null,[{input:{sport:'run',durationSeconds:600}}]);
  assert.equal(result.confidence,'partial');assert.equal(component(result,'intensity').score,null);
});

test('frozen targets are used; current activity threshold changes do not rewrite prescription',()=>{
  const a=intervalActivity(),before=JSON.stringify(a),first=analyzeSessionAdherence(interval(),frozen,[a]);
  a.thresholds={LTP:{value:170}};a.load={referenceValue:170};
  assert.equal(analyzeSessionAdherence(interval(),frozen,[a]).score,first.score);
  delete a.thresholds;delete a.load;assert.equal(JSON.stringify(a),before);
  assert.equal(analyzeSessionAdherence(interval(),frozen,[a,a]).score,100);
});

function samplesFrom(activity){
  let elapsed=0,distance=0;const samples=[{elapsedSeconds:0,distanceMeters:0}];
  for(const block of activity.input.blocks){for(let i=0;i<block.durationSeconds;i++){elapsed++;distance+=1000/block.paceSecondsPerKm;samples.push({elapsedSeconds:elapsed,distanceMeters:distance});}}
  return {...activity,input:{...activity.input,blocks:undefined,samples}};
}
test('dense temporal samples distinguish intervals from a constant run with the same totals',()=>{
  const sampled=samplesFrom(intervalActivity());
  const correct=analyzeSessionAdherence(interval(),frozen,[sampled]);assert.equal(correct.score,100);
  const flat=structuredClone(sampled);for(const s of flat.input.samples)s.distanceMeters=s.elapsedSeconds*1000/300;
  const wrong=analyzeSessionAdherence(interval(),frozen,[flat]);assert.ok(wrong.score<correct.score);assert.ok(component(wrong,'recoveries').score<100);
});

test('temporal gaps do not invent pace/HR or erase elapsed pause time',()=>{
  const activity={input:{sport:'run',durationSeconds:600,distanceMeters:2000,samples:[{elapsedSeconds:0,distanceMeters:0,heartRate:150},{elapsedSeconds:600,distanceMeters:2000,heartRate:150}]}};
  const result=analyzeSessionAdherence(continuous(),null,[activity]);
  assert.equal(result.confidence,'partial');assert.equal(component(result,'duration').actual,600);assert.equal(component(result,'pace').score,null);assert.ok(result.warnings.some(w=>w.includes('Lacunas')));
});

test('distance-prescribed repetitions find temporal boundaries by actual accumulated distance',()=>{
  const p=interval();p.blocks[0].work={value:250,unit:'m'};
  assert.equal(analyzeSessionAdherence(p,frozen,[samplesFrom(intervalActivity())]).score,100);
});

test('zero final recovery and explicit final recovery retain their distinct prescribed counts',()=>{
  const p=interval();p.blocks[0].lastRecovery=true;
  const a=intervalActivity();a.input.blocks.push({...a.input.blocks[1]});a.input.durationSeconds+=60;a.input.distanceMeters+=125;
  assert.equal(analyzeSessionAdherence(p,frozen,[a]).score,100);
  p.blocks[0].recovery.value=0;
  const noPause=intervalActivity();noPause.input.blocks=noPause.input.blocks.filter(b=>b.kind==='work');noPause.input.durationSeconds=180;noPause.input.distanceMeters=750;
  const result=analyzeSessionAdherence(p,{blocks:[frozen.blocks[0]]},[noPause]);assert.equal(result.score,100);assert.equal(result.expectedSegments,3);assert.equal(component(result,'recoveries'),undefined);
});

test('legacy custom prescriptions and catalog defaults expand chronologically',()=>{
  const custom={sport:'run',warmup:{unit:'min',value:1},work:{unit:'min',value:1},recovery:{unit:'min',value:1},cooldown:{unit:'min',value:1},reps:2,lastRecovery:false,prescription:'pace',intensity:{paceFast:'4:00',paceSlow:'4:00'}};
  const legacyLoad={blocks:[{intensity:480,intensityUnit:'s/km'},{intensity:240,intensityUnit:'s/km'},{intensity:480,intensityUnit:'s/km'},{intensity:480,intensityUnit:'s/km'}]};
  const blocks=[['warmup',480],['work',240],['recovery',480],['work',240],['cooldown',480]].map(([kind,paceSecondsPerKm])=>({kind,durationSeconds:60,paceSecondsPerKm,distanceMeters:60000/paceSecondsPerKm}));
  const activity={input:{sport:'run',durationSeconds:300,distanceMeters:875,blocks}};
  assert.equal(analyzeSessionAdherence(custom,legacyLoad,[activity]).score,100);
  const catalog={sport:'run',warmup:[],main:[{kind:'interval',reps:2,work_duration_min:1,work_zone:'I',recovery_duration_min:1,recovery_zone:'E'}],cooldown:[]};
  const catalogActivity=intervalActivity();catalogActivity.input.blocks=catalogActivity.input.blocks.slice(0,4);catalogActivity.input.durationSeconds=240;catalogActivity.input.distanceMeters=750;
  assert.equal(analyzeSessionAdherence(catalog,frozen,[catalogActivity]).score,100);
});

test('band boundaries include accessible fixed text labels and colors',()=>{
  assert.equal(adherenceBand(null).key,'unknown');assert.equal(adherenceBand(0).key,'very-low');assert.equal(adherenceBand(39.9).key,'very-low');assert.equal(adherenceBand(40).key,'low');assert.equal(adherenceBand(60).key,'moderate');assert.equal(adherenceBand(80).key,'high');assert.equal(adherenceBand(90).key,'very-high');assert.equal(adherenceBand(100).key,'very-high');
});

test('rounding cannot turn imperfect raw evidence into 100 or partial coverage into complete',()=>{
  const exact=intervalActivity();exact.input.durationSeconds=300.01;
  // Preserve block-total tolerance but prove a tiny elapsed-time deviation remains below100.
  assert.ok(analyzeSessionAdherence(interval(),frozen,[exact]).score<100);
  const p=continuous();const a={input:{sport:'run',durationSeconds:600,distanceMeters:2000,paceSecondsPerKm:300}};
  const aggregate=analyzeSessionAdherence(p,null,[a]);assert.equal(aggregate.confidence,'partial');assert.equal(aggregate.score,99);assert.equal(aggregate.summaryOnly,true);
});

test('conflicting redundant block distance, pace or activity totals cannot yield a false100',()=>{
  for(const distanceMeters of [0,1000]){
    const activity={input:{sport:'run',durationSeconds:600,distanceMeters:2000,blocks:[{durationSeconds:600,distanceMeters,paceSecondsPerKm:300}]}};
    assert.equal(analyzeSessionAdherence(continuous(),null,[activity]).score,null);
  }
});

test('implicit recovery does not prescribe an invented easy pace; stationary rest is valid',()=>{
  const activity=intervalActivity();for(const block of activity.input.blocks)if(block.kind==='recovery'){block.distanceMeters=0;delete block.paceSecondsPerKm;}
  activity.input.distanceMeters=750;
  assert.equal(analyzeSessionAdherence(interval(),frozen,[activity]).score,100);
  const samples=samplesFrom(intervalActivity());let distance=0;
  for(const sample of samples.input.samples){if(sample.elapsedSeconds>0&&[0,2,4].includes(Math.floor((sample.elapsedSeconds-1)/60)))distance+=1000/240;sample.distanceMeters=distance;}
  samples.input.distanceMeters=750;
  assert.equal(analyzeSessionAdherence(interval(),frozen,[samples]).score,100);
});

test('zone target changes only with the frozen publication, not current athlete metrics',()=>{
  const p=continuous('zone',{zone:'T'}),a={input:{sport:'run',durationSeconds:600,distanceMeters:2000,blocks:[{durationSeconds:600,distanceMeters:2000,paceSecondsPerKm:300}]},thresholds:{LTP:{value:180}}};
  assert.equal(analyzeSessionAdherence(p,{blocks:[{intensity:300,intensityUnit:'s/km'}]},[a]).score,100);
  assert.ok(analyzeSessionAdherence(p,{blocks:[{intensity:240,intensityUnit:'s/km'}]},[a]).score<100);
});

test('explicit short track gaps are unknown recording, not evidence of stationary recovery',()=>{
  const p=interval();p.blocks[0].reps=2;p.blocks[0].recovery.value=.5;
  for(const gapSeconds of [5,30]){
    const samples=[];let distance=0;
    for(let second=0;second<=150;second++){
      if(second>60&&second<60+gapSeconds)continue;
      if(second>0&&(second<=60||second>90))distance+=1000/240;
      samples.push({elapsedSeconds:second,distanceMeters:distance,...(second===60+gapSeconds?{gapBefore:true}:{})});
    }
    const a={input:{sport:'run',durationSeconds:150,distanceMeters:distance,samples}};
    const result=analyzeSessionAdherence(p,null,[a]);
    assert.equal(component(result,'recoveries').score,null);
    assert.equal(result.confidence,'partial');assert.ok(result.score<100);
    assert.ok(result.warnings.some(w=>w.includes('marcadas no arquivo')));
  }
});

test('provider recording timeline without pause positions cannot prove interval execution',()=>{
  const activity=intervalActivity();activity.input.timelineReliable=false;
  const result=analyzeSessionAdherence(interval(),frozen,[activity]);
  assert.equal(result.confidence,'partial');assert.ok(result.score<100);
  assert.equal(component(result,'intervals').score,null);
  assert.equal(component(result,'recoveries').score,null);
});
