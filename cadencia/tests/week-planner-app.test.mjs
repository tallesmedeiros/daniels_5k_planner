import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import * as validation from '../public/validation.mjs';
import * as catalog from '../public/catalog.mjs';
import * as schedule from '../public/schedule.mjs';
import * as availability from '../public/availability.mjs';
import {createAthleteContextLoader} from '../public/athlete-context.mjs';

// Exercise the real application's role/dirty-state guards and apply callback.
// Network bootstrap and unrelated renderers are replaced, not the event handlers.
const source=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8')
  .replace(/^import .*;\n/gm,'').split("try{const response=await fetch('./data/sessions.json')")[0];
const plain=value=>JSON.parse(JSON.stringify(value));
function fixture({role='coach',canEdit=true,dirty=false,totalWeeks=4,initialPhase='Base'}={}){
  const events={},messages=[],opens=[],requests=[],calls=[];
  let plannerOptions,fields={};
  const element=()=>({inert:false,open:false,innerHTML:'',classList:{add(){},remove(){},toggle(){}},setAttribute(){},removeAttribute(){},addEventListener(){},contains(){return false},querySelector(){return null},querySelectorAll(){return []},focus(){}});
  const dialog=element(),appElement=element(),toastElement=element();
  dialog.showModal=()=>{dialog.open=true};dialog.close=()=>{dialog.open=false};
  const form={elements:{namedItem:name=>({value:fields[name]??''})}};
  const formErrors={innerHTML:'',scrollIntoView(){}};
  dialog.querySelector=selector=>selector==='#plan-form'?form:selector==='#error-summary'?formErrors:null;
  const document={activeElement:null,body:element(),querySelector:selector=>selector==='#dialog'?dialog:selector==='#toast'?toastElement:appElement,addEventListener:(name,callback)=>{events[name]=callback}};
  const context=vm.createContext({
    ...validation,...catalog,...schedule,...availability,
    document,location:{search:''},URLSearchParams,Set,crypto:{randomUUID},
    requestAnimationFrame:callback=>callback(),setTimeout:()=>0,clearTimeout(){},
    window:{addEventListener(){},scrollTo(){}},
    createCalendarInteractions:()=>({bind(){},close(){},reset(){}}),
    createWeekPlannerUI:options=>{plannerOptions=options;return{open:async input=>{opens.push(plain(input))},reset(){}}},
    createPlanManagementUI:()=>({}),createFitnessWorkflowUI:()=>({}),renderFitnessCalendarTests:()=>'',
    createProfileUI:()=>({}),createLoadUI:()=>({}),createExecutionUI:()=>({}),
    createAdherenceUI:()=>({}),createAthleteToday:()=>({reset(){},render:()=>""}),createRunnerProfileUI:()=>({mount(){}}),createIntervalsUI:()=>({reset(){},render:()=>"",setCallback(){}}),createStravaUI:()=>({}),createDeviceIntegrationsUI:()=>({}),
    createCoachProfessionalUI:()=>({reset(){}}),createPlanLibraryUI:()=>({}),createTrainingZonesUI:()=>({reset(){}}),
    createMailboxUI:()=>({reset(){},connectionChanged(){},hasUnsavedMessage:()=>false}),
    createAthleteContextLoader,
    createSessionGeneratorUI:()=>({reset(){}}),renderZonePicker:()=>'',keepBlockZoneSnapshot:()=>null,
    createRealizedCalendarUI:()=>({renderDay:()=>'',renderStatus:()=>'',loadWindow(){},reset(){},invalidate(){},bind(){}}),createReadinessUI:()=>({reset(){}}),
    messages,requests,calls,
  });
  vm.runInContext(source+`
    render=()=>calls.push('render');
    toast=message=>messages.push(message);
    refreshLists=async()=>calls.push('refreshLists');
    loadAthleteContext=async()=>calls.push('loadAthleteContext');
    api=async(path,options)=>{requests.push({path,options});throw Error('Unexpected network mutation');};
    globalThis.testApplication={
      initialize(plan,role,changed){identity={id:role==='coach'?'coach':'athlete',role,coachId:role==='athlete'?'coach':null};currentPlan=clone(plan);state=clone(plan.document);dirty=changed;selectedWeek=1;selectedId='old-selection';calendarMode='month';view='plan';monthDate=dateAt(1);},
      get state(){return state},get currentPlan(){return currentPlan},get dirty(){return dirty},get selectedWeek(){return selectedWeek},get selectedId(){return selectedId},get calendarMode(){return calendarMode},get view(){return view},
      renderPlanToolbar,phaseAt,
      applyPlanEdits(){pendingPlan=clone(state);savePlan({preventDefault(){}});}
    };`,context);
  const plan={id:'plan-qa',athleteId:'athlete',athleteName:'Atleta',version:7,status:'published',canEdit,hasPublished:true,publishedVersion:7,
    document:{schema:1,name:'Plano supervisionado',athlete:'Atleta',start:'2026-11-30',totalWeeks,frequency:3,mesocycles:[{id:'meso',phase:initialPhase,weeks:totalWeeks}],weekPhases:{},schedule:Object.fromEntries(Array.from({length:totalWeeks},(_,i)=>[i+1,[]])),completed:false}};
  context.testApplication.initialize(plan,role,dirty);
  const click=async(action,data={})=>events.click({target:{closest:()=>({dataset:{action,...data},disabled:false})}});
  const extend=(total,phase)=>{
    fields={name:plan.document.name,athlete:plan.document.athlete,start:plan.document.start,totalWeeks:String(total),frequency:'3','mesocycles.0.phase':initialPhase,'mesocycles.0.weeks':String(totalWeeks),addedWeeksPhase:phase};
    context.testApplication.applyPlanEdits();
  };
  return{app:context.testApplication,plan,messages,opens,requests,calls,click,extend,formErrors,get plannerOptions(){return plannerOptions}};
}

test('coach opens assisted-week preview with the saved plan and never auto-saves or publishes',async()=>{
  const f=fixture();
  assert.match(f.app.renderPlanToolbar(),/data-action="week-proposal"/);
  await f.click('week-proposal');
  assert.equal(f.opens.length,1);
  assert.equal(f.opens[0].plan.id,f.plan.id);
  assert.equal(f.opens[0].plan.version,7);
  assert.deepEqual(f.opens[0].plan.document,f.plan.document);
  assert.deepEqual(f.opens[0].draft,f.plan.document);
  assert.equal(f.requests.length,0);
  assert.deepEqual(plain(f.app.state),f.plan.document);
});

test('coach extends from two to three weeks, assigns the new phase and immediately generates from the local draft',async()=>{
  const f=fixture({totalWeeks:2});
  f.extend(3,'');
  assert.match(f.formErrors.innerHTML,/fase das semanas acrescidas/);
  assert.equal(f.app.state.totalWeeks,2);
  f.extend(3,'Threshold');
  assert.equal(f.app.dirty,true);
  assert.equal(f.app.state.totalWeeks,3);
  assert.equal(f.app.phaseAt(2),'Base');
  assert.equal(f.app.phaseAt(3),'Threshold');
  assert.deepEqual(plain(f.app.state.schedule[3]),[]);
  assert.doesNotMatch(f.app.renderPlanToolbar(),/data-action="week-proposal"[^>]*disabled/);
  await f.click('week-proposal');
  assert.equal(f.opens.length,1);
  assert.equal(f.opens[0].week,3);
  assert.equal(f.opens[0].plan.document.totalWeeks,2);
  assert.equal(f.opens[0].draft.totalWeeks,3);
  assert.equal(f.requests.length,0);
});

test('a new week can start another phase without changing the phases of existing weeks',()=>{
  const f=fixture({totalWeeks:2,initialPhase:'Taper'});
  f.extend(4,'Base');
  assert.equal(f.app.phaseAt(2),'Taper');
  assert.equal(f.app.phaseAt(3),'Base');
  assert.equal(f.app.phaseAt(4),'Base');
  assert.deepEqual(plain(f.app.state.weekPhases),{3:'Base',4:'Base'});
  assert.equal(validation.isRestorablePlan(plain(f.app.state),[]),true);
});

test('athletes and non-editable plans cannot invoke the coach assistant through a forged action',async()=>{
  for(const options of [{role:'athlete',canEdit:true},{role:'coach',canEdit:false}]){
    const f=fixture(options);
    assert.doesNotMatch(f.app.renderPlanToolbar(),/data-action="week-proposal"/);
    await f.click('week-proposal');
    assert.equal(f.opens.length,0);
    assert.equal(f.requests.length,0);
  }
});

test('applying reviewed proposal displays returned draft in its week and preserves publication state',async()=>{
  const f=fixture();
  const updated={...plain(f.plan.document),name:'Rascunho com semana sugerida'};
  await f.plannerOptions.onApplied(updated,3);
  assert.equal(f.app.currentPlan.version,7);
  assert.equal(f.app.currentPlan.status,'published');
  assert.equal(f.app.currentPlan.hasPublished,true);
  assert.equal(f.app.currentPlan.publishedVersion,7);
  assert.equal(f.app.selectedWeek,3);
  assert.equal(f.app.selectedId,null);
  assert.equal(f.app.calendarMode,'week');
  assert.equal(f.app.view,'plan');
  assert.equal(f.app.dirty,true);
  assert.deepEqual(plain(f.app.state),updated);
  assert.equal(f.requests.length,0,'apply callback must neither save nor publish');
  assert.deepEqual(f.calls,['render']);
  assert.ok(f.messages.some(message=>/Salvar rascunho/.test(message)));
});
