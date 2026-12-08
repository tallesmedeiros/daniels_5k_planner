import test from 'node:test';
import assert from 'node:assert/strict';
import {createActivityUploadUI,renderUploadPreview,renderActivityAnalysis} from '../public/activity-upload-ui.mjs';
import {createLoadUI} from '../public/load-ui.mjs';

const activity = {name:'Corrida <script>',performedOn:'2026-01-05',input:{sport:'run',durationSeconds:600,distanceMeters:2000,samples:[{elapsedSeconds:0,distanceMeters:0},{elapsedSeconds:600,distanceMeters:2000}]},warnings:['FC <ausente>']};

test('prévia e resultado escapam texto e distinguem zero de dados ausentes', () => {
  const html = renderUploadPreview(activity);
  assert.match(html,/Corrida &lt;script&gt;/);
  assert.match(html,/FC &lt;ausente&gt;/);
  assert.match(html,/2 amostras temporais/);
  assert.match(renderActivityAnalysis({analysis:{sessions:[{analysis:{score:0,coveragePercent:100,band:{label:'Muito baixa'}}}]}}),/0\/100/);
  const empty = renderActivityAnalysis({analysis:{sessions:[{analysis:{score:null,coveragePercent:0}}]}});
  assert.match(empty,/Dados insuficientes/);
  assert.doesNotMatch(empty,/0\/100/);
  const historical = renderActivityAnalysis({analysis:{state:'unmatched',reason:'Vínculo histórico <preservado>',message:'Mensagem genérica',sessions:[]}});
  assert.match(historical,/Vínculo histórico &lt;preservado&gt;/);
  assert.doesNotMatch(historical,/Mensagem genérica/);
});

function surface() {
  class Element {
    constructor() {this.handlers={};this.children=new Map();this.files=[];this.value='';}
    addEventListener(name,fn) {this.handlers[name]=fn;}
    querySelector(key) {if(!this.children.has(key))this.children.set(key,new Element());return this.children.get(key);}
    setAttribute() {}
    focus() {}
    async fire(name,extra={}) {return this.handlers[name]?.({preventDefault(){},target:this,...extra});}
  }
  const modal = new Element();
  return {modal,document:{querySelector:()=>modal},openDialog:html=>{modal.innerHTML=html;modal.children.clear();}};
}

test('upload preserva amostras e proprietário, salva uma vez e apresenta candidatos', async () => {
  const dom=surface(),old=globalThis.document;
  globalThis.document=dom.document;
  const calls=[],dirty=[];let owner='athlete-a';
  try {
    const ui=createActivityUploadUI({getAthleteId:()=>owner,openDialog:dom.openDialog,onDirtyChange:value=>dirty.push(value),parseFile:async()=>structuredClone(activity),onSaved:async()=>{owner='athlete-b';},api:async(url,request)=>{
      calls.push({url,request});return {activity:{id:'activity-1',version:1,name:activity.name},analysis:{state:'pending',candidates:[{planId:'plan-1',publicationVersion:2,sessionId:'session-1',date:activity.performedOn,name:'Intervalado <1>'}]}};
    }});
    ui.open();const form=dom.modal.querySelector('#activity-upload-form'),file=form.querySelector('#activity-upload-file');
    file.files=[{name:'activity.tcx'}];await file.fire('change');
    assert.equal(form.querySelector('#upload-save').disabled,false);
    await form.fire('submit');await form.fire('submit');
    assert.equal(calls.length,1);
    assert.equal(calls[0].url,'/api/athletes/athlete-a/activities');
    assert.deepEqual(calls[0].request.body.input.samples,activity.input.samples);
    assert.equal(dirty.at(-1),false);
    assert.match(dom.modal.innerHTML,/Intervalado &lt;1&gt;/);
    const match=dom.modal.querySelector('#activity-match-form');
    dom.modal.querySelector('#activity-match-target').value='0';
    await match.fire('submit');
    assert.equal(calls[1].url,'/api/athletes/athlete-a/activities/activity-1/analyze');
    assert.deepEqual(calls[1].request.body,{version:1,sessionTarget:{planId:'plan-1',publicationVersion:2,sessionId:'session-1'}});
  } finally {globalThis.document=old;}
});

test('arquivo inválido não habilita envio nem grava atividade', async () => {
  const dom=surface(),old=globalThis.document;globalThis.document=dom.document;let saves=0;
  try {
    const ui=createActivityUploadUI({getAthleteId:()=> 'a',openDialog:dom.openDialog,parseFile:async()=>{throw Error('Arquivo inválido');},api:async()=>{saves++;}});
    ui.open();const form=dom.modal.querySelector('#activity-upload-form'),file=form.querySelector('#activity-upload-file');
    file.files=[{name:'bad.tcx'}];await file.fire('change');await form.fire('submit');
    assert.equal(form.querySelector('#upload-save').disabled,true);
    assert.equal(dom.modal.querySelector('#upload-error').textContent,'Arquivo inválido');
    assert.equal(saves,0);
  } finally {globalThis.document=old;}
});

test('modalidade corrigida na prévia do GPX é enviada e mantém os dados medidos', async () => {
  const dom=surface(),old=globalThis.document;globalThis.document=dom.document;
  const calls=[];
  try {
    const ui=createActivityUploadUI({getAthleteId:()=> 'a',openDialog:dom.openDialog,parseFile:async()=>({...structuredClone(activity),input:{...structuredClone(activity.input),sport:'other'}}),api:async(url,request)=>{calls.push(request);return {activity:{id:'id',version:1},analysis:{state:'unmatched'}};}});
    ui.open();const form=dom.modal.querySelector('#activity-upload-form'),file=form.querySelector('#activity-upload-file');
    file.files=[{name:'corrida.gpx'}];await file.fire('change');
    await form.fire('change',{target:{id:'upload-sport',value:'run'}});
    await form.fire('submit');
    assert.equal(calls.length,1);
    assert.equal(calls[0].body.input.sport,'run');
    assert.deepEqual(calls[0].body.input.samples,activity.input.samples);
    assert.equal(calls[0].body.input.durationSeconds,600);
  } finally {globalThis.document=old;}
});

test('sessão com registro manual não aparece como candidata automática selecionável', async () => {
  const dom=surface(),old=globalThis.document;globalThis.document=dom.document;
  try {
    const ui=createActivityUploadUI({getAthleteId:()=> 'a',openDialog:dom.openDialog,api:async()=>{}});
    ui.showResult({activity:{id:'id',version:1},analysis:{state:'pending',candidates:[{name:'Registro manual',requiresReview:true,planId:'p',sessionId:'s',publicationVersion:1},{name:'Sessão livre',planId:'p',sessionId:'s2',publicationVersion:1}]}});
    assert.match(dom.modal.innerHTML,/Uma sessão já possui registro manual/);
    assert.doesNotMatch(dom.modal.innerHTML,/<option[^>]*>[^<]*Registro manual/);
    assert.match(dom.modal.innerHTML,/<option value="0">[^<]*Sessão livre/);
  } finally {globalThis.document=old;}
});

function loadSurface() {
  class Node {
    constructor(){this.events={};this.value='';this.checked=false;this.children=new Map();}
    addEventListener(name,fn){this.events[name]=fn;}
    querySelector(selector){if(!this.children.has(selector))this.children.set(selector,new Node());return this.children.get(selector);}
    querySelectorAll(){return [];}
    setAttribute(){} removeAttribute(){} focus(){}
    async fire(name,extra={}){return this.events[name]?.({preventDefault(){},target:this,...extra});}
  }
  const modal=new Node(),container=new Node();
  container.matches=selector=>selector==='#load-screen';
  const openDialog=html=>{
    modal.innerHTML=html;modal.children.clear();
    if(!html.includes('id="load-activity-form"'))return;
    const form=modal.querySelector('#load-activity-form'),fields={};
    for(const match of html.matchAll(/<input\b([^>]*)>/g)){
      const attrs=match[1],name=/\bname="([^"]+)"/.exec(attrs)?.[1];if(!name)continue;
      const field=new Node();field.value=/\bvalue="([^"]*)"/.exec(attrs)?.[1]||'';field.checked=/\bchecked\b/.test(attrs);fields[name]=field;
    }
    for(const match of html.matchAll(/<select\b[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)){
      const options=[...match[2].matchAll(/<option\b([^>]*)>/g)],selected=options.find(x=>/\bselected\b/.test(x[1]))||options[0],field=new Node();
      field.value=/\bvalue="([^"]*)"/.exec(selected?.[1])?.[1]||'';fields[match[1]]=field;
    }
    form.elements={...fields,namedItem:name=>fields[name]};
  };
  return {modal,container,openDialog,document:{querySelector:()=>modal}};
}

test('editar atividade importada preserva FC de bicicleta, amostras, voltas e proprietário após atualizar painel', async () => {
  const dom=loadSurface(),old=globalThis.document;globalThis.document=dom.document;
  const imported={id:'activity-1',version:3,name:'Bike intervalada',performedOn:'2026-01-05',sport:'bike',input:{sport:'bike',durationSeconds:600.1234,distanceMeters:5000,paceReliable:false,averageHeartRate:150,averagePowerWatts:200,source:{format:'tcx',fileName:'bike.tcx'},startedAt:'2026-01-05T12:00:00Z',importWarnings:['Aviso preservado'],samples:[{elapsedSeconds:0,distanceMeters:0,heartRate:145},{elapsedSeconds:600.1234,distanceMeters:5000,heartRate:155}],blocks:[{durationSeconds:300.1234,distanceMeters:2500,kind:'work',heartRate:155,powerWatts:220},{durationSeconds:300,distanceMeters:2500,kind:'recovery',heartRate:145,powerWatts:180}]}};
  const requests=[];let ui;
  const response=id=>({athlete:{id,name:id},activities:[imported],days:[],canRecord:true,canManageBaseline:false,planOptions:[]});
  try {
    ui=createLoadUI({api:async(url,request)=>{
      requests.push({url,request});
      if(url.includes('/training-load?'))return response(url.includes('athlete-a')?'athlete-a':'athlete-b');
      if(url.endsWith('/estimate'))return {available:false,method:'unavailable'};
      if(!request&&url.endsWith('/activity-1'))return {activity:imported};
      return {activity:{...imported,version:4},analysis:{state:'pending',candidates:[{planId:'p',publicationVersion:2,sessionId:'s',name:'Prescrição',date:imported.performedOn}]}};
    },openDialog:dom.openDialog,closeDialog(){},toast(){},onChanged:async()=>{await ui.open('athlete-b');}});
    await ui.open('athlete-a');ui.bind(dom.container);
    await dom.container.fire('click',{target:{closest:()=>({dataset:{loadAction:'edit-activity',id:imported.id}})}});
    assert.match(dom.modal.innerHTML,/name="averageHeartRate" value="150"/);
    assert.match(dom.modal.innerHTML,/name="blocks.0.heartRate" value="155"/);
    const form=dom.modal.querySelector('#load-activity-form');
    await form.fire('click',{target:{closest:()=>({dataset:{loadModalAction:'estimate'}})}});
    await form.fire('submit');
    const saved=requests.find(row=>row.request?.method==='PUT');
    assert.ok(saved);
    assert.equal(saved.url,'/api/athletes/athlete-a/activities/activity-1');
    assert.deepEqual(saved.request.body.input,imported.input);
    assert.equal(saved.request.body.version,3);
    const match=dom.modal.querySelector('#activity-match-form');
    dom.modal.querySelector('#activity-match-target').value='0';
    await match.fire('submit');
    const analyzed=requests.find(row=>row.url.endsWith('/activity-1/analyze'));
    assert.equal(analyzed.url,'/api/athletes/athlete-a/activities/activity-1/analyze');
    assert.equal(analyzed.request.body.version,4);
  } finally {globalThis.document=old;}
});

test('edição sem mudar medidas preserva precisão de ritmo e duração importados', async () => {
  const dom=loadSurface(),old=globalThis.document;globalThis.document=dom.document;
  const input={sport:'run',durationSeconds:600.1234,distanceMeters:2000,paceSecondsPerKm:300.0617,paceReliable:true,samples:[{elapsedSeconds:0,distanceMeters:0},{elapsedSeconds:600.1234,distanceMeters:2000}],blocks:[{durationSeconds:600.1234,distanceMeters:2000,paceSecondsPerKm:300.0617,kind:'work'}]};
  const activity={id:'run-1',version:2,name:'Corrida',performedOn:'2026-01-05',input,sport:'run'},requests=[];
  try {
    const ui=createLoadUI({api:async(url,request)=>{
      requests.push({url,request});
      if(url.includes('/training-load?'))return {athlete:{id:'a',name:'Atleta'},activities:[activity],days:[],canRecord:true};
      if(!request&&url.endsWith('/run-1'))return {activity};
      return {available:false,method:'unavailable'};
    },openDialog:dom.openDialog,closeDialog(){},toast(){}});
    await ui.open('a');ui.bind(dom.container);
    await dom.container.fire('click',{target:{closest:()=>({dataset:{loadAction:'edit-activity',id:activity.id}})}});
    const form=dom.modal.querySelector('#load-activity-form');
    await form.fire('click',{target:{closest:()=>({dataset:{loadModalAction:'estimate'}})}});
    await form.fire('submit');
    const saved=requests.find(row=>row.request?.method==='PUT');
    assert.deepEqual(saved.request.body.input,input);
    assert.equal(saved.request.body.input.durationSeconds,saved.request.body.input.samples.at(-1).elapsedSeconds);
  } finally {globalThis.document=old;}
});
