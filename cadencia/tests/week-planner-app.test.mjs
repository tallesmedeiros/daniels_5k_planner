import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import * as validation from '../public/validation.mjs';
import * as catalog from '../public/catalog.mjs';
import * as schedule from '../public/schedule.mjs';
import * as availability from '../public/availability.mjs';

// Exercise the real application's role/dirty-state guards and apply callback.
// Network bootstrap and unrelated renderers are replaced, not the event handlers.
const source=readFileSync(new URL('../public/app.mjs',import.meta.url),'utf8')
  .replace(/^import .*;\n/gm,'').split("try{const response=await fetch('./data/sessions.json')")[0];
const plain=value=>JSON.parse(JSON.stringify(value));
function fixture({role='coach',canEdit=true,dirty=false}={}){
  const events={},messages=[],opens=[],requests=[],calls=[];
  let plannerOptions;
  const element=()=>({inert:false,open:false,innerHTML:'',classList:{add(){},remove(){},toggle(){}},setAttribute(){},removeAttribute(){},addEventListener(){},contains(){return false},querySelector(){return null},querySelectorAll(){return []},focus(){}});
  const dialog=element(),appElement=element(),toastElement=element();
  dialog.showModal=()=>{dialog.open=true};dialog.close=()=>{dialog.open=false};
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
    createAdherenceUI:()=>({}),createStravaUI:()=>({}),createDeviceIntegrationsUI:()=>({}),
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
      renderPlanToolbar
    };`,context);
  const plan={id:'plan-qa',athleteId:'athlete',athleteName:'Atleta',version:7,status:'published',canEdit,hasPublished:true,publishedVersion:7,
    document:{schema:1,name:'Plano supervisionado',athlete:'Atleta',start:'2026-11-30',totalWeeks:4,frequency:3,mesocycles:[{id:'meso',phase:'Base',weeks:4}],weekPhases:{},schedule:{1:[],2:[],3:[],4:[]},completed:false}};
  context.testApplication.initialize(plan,role,dirty);
  const click=async(action,data={})=>events.click({target:{closest:()=>({dataset:{action,...data},disabled:false})}});
  return{app:context.testApplication,plan,messages,opens,requests,calls,click,get plannerOptions(){return plannerOptions}};
}

test('coach opens assisted-week preview with the saved plan and never auto-saves or publishes',async()=>{
  const f=fixture();
  assert.match(f.app.renderPlanToolbar(),/data-action="week-proposal"/);
  await f.click('week-proposal');
  assert.equal(f.opens.length,1);
  assert.equal(f.opens[0].plan.id,f.plan.id);
  assert.equal(f.opens[0].plan.version,7);
  assert.deepEqual(f.opens[0].plan.document,f.plan.document);
  assert.equal(f.requests.length,0);
  assert.deepEqual(plain(f.app.state),f.plan.document);
});

test('unsaved coach edits stop generation without discarding or automatically saving the draft',async()=>{
  const f=fixture({dirty:true}),before=plain(f.app.state);
  await f.click('week-proposal');
  assert.equal(f.opens.length,0);
  assert.equal(f.requests.length,0);
  assert.equal(f.app.dirty,true);
  assert.deepEqual(plain(f.app.state),before);
  assert.ok(f.messages.some(message=>/salv|rascunho/i.test(message)));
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
  const updated={...plain(f.plan),version:8,status:'changes',document:{...plain(f.plan.document),name:'Rascunho com semana sugerida'}};
  await f.plannerOptions.onApplied(updated,3);
  assert.equal(f.app.currentPlan.version,8);
  assert.equal(f.app.currentPlan.status,'changes');
  assert.equal(f.app.currentPlan.hasPublished,true);
  assert.equal(f.app.currentPlan.publishedVersion,7);
  assert.equal(f.app.selectedWeek,3);
  assert.equal(f.app.selectedId,null);
  assert.equal(f.app.calendarMode,'week');
  assert.equal(f.app.view,'plan');
  assert.equal(f.app.dirty,false);
  assert.deepEqual(plain(f.app.state),updated.document);
  assert.equal(f.requests.length,0,'apply callback must never call publish');
  assert.ok(f.calls.includes('loadAthleteContext'));
  assert.ok(f.calls.includes('refreshLists'));
  assert.ok(f.messages.some(message=>/rascunho/i.test(message)&&/public/i.test(message)));
});
