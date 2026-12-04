import test from 'node:test';
import assert from 'node:assert/strict';
import {generateWeekProposal} from '../server/week-planner-engine.mjs';
import {calculateActivityTss,estimatePlannedTss} from '../public/training-load.mjs';
import {sessionTotals,validateSession} from '../public/validation.mjs';
import {normalizeDocument} from '../server/validation.mjs';

const shift=(date,days)=>new Date(Date.parse(`${date}T12:00:00Z`)+days*86400000).toISOString().slice(0,10);
const weekday=date=>(new Date(`${date}T12:00:00Z`).getUTCDay()+6)%7+1;
const sum=values=>values.reduce((total,value)=>total+value,0);

// Fixed-seed varied histories check cross-cutting constraints independently of
// the engine's diagnostic totals. No assertion relies only on reported TSS.
test('250 varied histories preserve calendar constraints and actual prescribed dose ceilings',()=>{
  let seed=71,applied=0,blocked=0,quantified=0,unquantified=0;
  const random=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32;};
  const today='2026-12-04',phases=['Base','Threshold','Interval','Repetition','Taper'];
  for(let scenario=0;scenario<250;scenario++){
    const start=shift(today,1+Math.floor(random()*7)),planStart=shift(start,-35);
    const historicalMetrics={
      LTP:{value:300,assessedAt:'2026-10-01',reviewDays:84},
      FTP:{value:250,assessedAt:'2026-10-01',reviewDays:84},
      LTHR:{value:160,assessedAt:'2026-10-01',reviewDays:84},
    };
    const metrics=structuredClone(historicalMetrics);
    if(scenario%11===0)metrics.FTP=null;
    const availability=Object.fromEntries(['run','bike','strength'].map(sport=>[sport,[1,2,3,4,5,6,7].filter(()=>random()>.3)]));
    const activities=[];
    for(let week=0;week<5;week++)for(let day=0;day<7;day++)for(const sport of ['run','bike','strength']){
      if(random()<(sport==='strength'?.8:.45))continue;
      const performed_on=shift(planStart,week*7+day);if(performed_on>today)continue;
      const durationSeconds=(15+Math.floor(random()*75))*60,relative=.3+random()*.9;
      const input={sport,durationSeconds,...(sport==='run'?{paceSecondsPerKm:300/relative}:sport==='bike'?{averagePowerWatts:250*relative}:{averageHeartRate:120})};
      const load=calculateActivityTss(input,historicalMetrics,{asOf:performed_on});
      if(scenario%13===0&&activities.length===0){load.available=false;load.points=null;}
      activities.push({id:`activity-${activities.length}`,performed_on,sport,input,load});
    }
    const fitnessTests=random()>.5?[{scheduledOn:shift(start,Math.floor(random()*7)),status:'scheduled'}]:[];
    const feedback=scenario%19===0?[{date:today,feedback:{discomfort:7}}]:[];
    const document={schema:1,name:'Proposta para revisão',athlete:'Atleta',start:planStart,totalWeeks:8,frequency:3,
      mesocycles:[{id:'mesocycle',phase:phases[scenario%phases.length],weeks:8}],
      schedule:Object.fromEntries(Array.from({length:8},(_,index)=>[index+1,[]])),completed:false};
    const inputs={document,targetWeek:6,today,profile:{availability},metrics,activities,feedback,fitnessTests};
    const before=JSON.stringify(inputs),proposal=generateWeekProposal(inputs),label=`scenario ${scenario}`;
    assert.equal(JSON.stringify(inputs),before,`${label}: generation mutated its inputs`);
    assert.deepEqual(generateWeekProposal(inputs),proposal,`${label}: generation is not deterministic`);
    assert.equal(proposal.reviewRequired,true,label);
    if(!proposal.canApply){
      blocked++;assert.equal(proposal.sessions.length,0,label);assert.equal(proposal.sessionDetails.length,0,label);
      assert.ok(proposal.blockedReasons.length>0,label);continue;
    }
    applied++;
    const normalized=normalizeDocument({...document,schedule:{...document.schedule,6:proposal.sessions}},'Atleta');
    assert.equal(normalized.completed,false,label);
    assert.equal(new Set(proposal.sessions.map(session=>session.id)).size,proposal.sessions.length,label);
    assert.ok(proposal.sessions.filter(session=>session.classification==='Q1').length<=1,label);
    const actual=proposal.sessions.map(session=>{
      assert.deepEqual(validateSession(session.custom),[],label);
      const date=shift(start,session.day-1);
      assert.ok(availability[session.sport].includes(weekday(date)),`${label}: scheduled outside availability`);
      assert.ok(!fitnessTests.some(item=>item.scheduledOn===date),`${label}: scheduled on a reserved test day`);
      if(session.classification==='Q1')assert.ok(!fitnessTests.some(item=>Math.abs(Date.parse(item.scheduledOn)-Date.parse(date))<=86400000),`${label}: quality adjacent to test`);
      const minutes=sessionTotals(session.custom).durationMin;
      const load=estimatePlannedTss(session,metrics,{asOf:start});
      const detail=proposal.sessionDetails.find(item=>item.sessionId===session.id);
      assert.ok(detail,`${label}: missing session diagnostic`);
      assert.ok(Math.abs(detail.durationMinutes-minutes)<=.01,`${label}: duration diagnostic differs from blocks`);
      assert.equal(detail.estimatedTss,load.available?load.points:null,`${label}: TSS diagnostic differs from prescribed blocks`);
      return {session,minutes,load};
    });
    for(let day=1;day<=7;day++)assert.ok(actual.filter(item=>item.session.day===day).length<=2,`${label}: too many sessions in a day`);
    assert.ok(Array.from({length:7},(_,index)=>index+1).some(day=>!actual.some(item=>item.session.day===day)&&!fitnessTests.some(item=>item.scheduledOn===shift(start,day-1))),`${label}: no free day`);
    for(const sport of proposal.analysis.sports){
      const selected=actual.filter(item=>item.session.sport===sport.sport),minutes=sum(selected.map(item=>item.minutes));
      assert.ok(minutes<=sport.targetMinutes+.02,`${label}: prescribed duration exceeds the modality ceiling`);
      assert.ok(Math.abs(minutes-sport.proposedMinutes)<=.02,`${label}: modality duration diagnostic mismatch`);
      if(sport.targetTss!==null&&selected.length){
        quantified++;
        assert.ok(selected.every(item=>item.load.available),`${label}: quantified budget has unknown prescribed load`);
        const points=sum(selected.map(item=>item.load.points));
        assert.ok(points<=sport.targetTss+.03,`${label}: actual prescribed TSS exceeds the modality budget`);
        assert.ok(Math.abs(points-sport.estimatedTss)<=.01,`${label}: modality TSS diagnostic mismatch`);
      }
    }
    if(actual.every(item=>item.load.available))assert.ok(Math.abs(sum(actual.map(item=>item.load.points))-proposal.analysis.load.proposedTss)<=.01,`${label}: total TSS diagnostic mismatch`);
    else {unquantified++;assert.equal(proposal.analysis.load.proposedTss,null,`${label}: unknown prescribed load must not become zero`);}
  }
  assert.ok(applied>100&&blocked>0&&quantified>100&&unquantified>0,'The fixed seed must cover applied, blocked, quantified and incomplete-load proposals.');
});
