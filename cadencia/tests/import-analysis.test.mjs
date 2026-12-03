import test from 'node:test';
import assert from 'node:assert/strict';
import {parseActivityText} from '../public/activity-import.mjs';
import {analyzeSessionAdherence} from '../public/session-adherence.mjs';

function tcx({flat=false,heartRate=true}={}) {
  const points=[];let meters=0;
  for(let second=0;second<=300;second+=10) {
    if(second>0)meters+=flat?800/30:second<=120||second>180?100/3:0;
    points.push(`<Trackpoint><Time>${new Date(Date.UTC(2026,10,30,12,0,second)).toISOString()}</Time><DistanceMeters>${meters}</DistanceMeters>${heartRate?`<HeartRateBpm><Value>${second>120&&second<=180?125:155}</Value></HeartRateBpm>`:''}</Trackpoint>`);
  }
  return `<TrainingCenterDatabase><Activities><Activity Sport="Running"><Id>2026-11-30T12:00:00Z</Id><Lap StartTime="2026-11-30T12:00:00Z"><TotalTimeSeconds>300</TotalTimeSeconds><DistanceMeters>800</DistanceMeters><Track>${points.join('')}</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
}
const prescribed={sport:'run',blocks:[{stage:'main',kind:'interval',reps:2,lastRecovery:false,work:{value:2,unit:'min'},recovery:{value:1,unit:'min'},prescription:'pace',intensity:{paceFast:'5:00',paceSlow:'5:00'}}]};

test('TCX real percorre importação e análise de estímulos com pausa parada',()=>{
  const imported=parseActivityText(tcx(),{format:'tcx',fileName:'intervalado.tcx'});
  const result=analyzeSessionAdherence(prescribed,null,[{id:'real-upload',...imported}]);
  assert.ok(result.score>=95,JSON.stringify(result));
  assert.equal(result.expectedSegments,3);
  assert.ok(result.components.some(c=>c.key==='recoveries'&&c.score>=95),JSON.stringify(result));
});

test('TCX com mesmos totais mas sem pausa não recebe a mesma nota',()=>{
  const exact=analyzeSessionAdherence(prescribed,null,[parseActivityText(tcx(),{format:'tcx'})]);
  const flat=analyzeSessionAdherence(prescribed,null,[parseActivityText(tcx({flat:true}),{format:'tcx'})]);
  assert.ok(flat.score<exact.score,JSON.stringify({exact,flat}));
  assert.ok(flat.components.find(c=>c.key==='recoveries').score<50,JSON.stringify(flat));
});

test('FC ausente no arquivo não é inventada quando a prescrição exige FC',()=>{
  const hr={sport:'run',blocks:[{stage:'main',kind:'continuous',work:{value:5,unit:'min'},prescription:'hr',intensity:{hrMin:140,hrMax:160}}]};
  const result=analyzeSessionAdherence(hr,null,[parseActivityText(tcx({flat:true,heartRate:false}),{format:'tcx'})]);
  assert.equal(result.confidence,'partial');
  assert.ok(result.score<100);
  assert.equal(result.components.find(c=>c.key==='heartRate').score,null);
});
