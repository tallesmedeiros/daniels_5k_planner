import test from 'node:test';
import assert from 'node:assert/strict';
import {createDeviceIntegrationsUI,renderDeviceIntegrationsPanel,IMPORT_CATEGORY_LABELS,safeDeviceAuthorizationUrl,deviceCallbackNotice,importedActivitySource,importedActivityNotice,isImportedActivity} from '../public/device-integrations-ui.mjs';
import {createLoadUI} from '../public/load-ui.mjs';
const document={sources:Object.fromEntries(Object.keys(IMPORT_CATEGORY_LABELS).map(key=>[key,'any'])),devices:{strava:[],polar:[],garmin:[]}};
const polar={provider:'polar',configured:true,enabled:true,available:true,ready:true,connected:false,status:'disconnected',jobs:[]};
const garmin={provider:'garmin',configured:false,enabled:false,available:false,connected:false,status:'disconnected',notice:'Aguardando documentação do programa.'};
const initial=()=>({providers:[{...polar},{...garmin}],preferences:{version:1,document:structuredClone(document)},devices:[{provider:'polar',deviceId:'ABC123',name:'Polar Pacer'},{provider:'polar',deviceId:'XYZ789',name:'Polar Vantage'}]});

test('integrações são exclusivas do atleta e limites Garmin/Polar ficam explícitos',()=>{
  assert.equal(renderDeviceIntegrationsPanel(initial(),{role:'coach'}),'');assert.equal(renderDeviceIntegrationsPanel(initial()),'');
  const html=renderDeviceIntegrationsPanel(initial(),{role:'athlete'});
  assert.match(html,/Polar Flow/);assert.match(html,/Garmin Connect/);assert.match(html,/Strava/);
  assert.match(html,/data-device-connect="polar"/);assert.doesNotMatch(html,/data-device-connect="garmin"/);
  assert.match(html,/recebimento de atividades ainda não está disponível/);
  assert.match(html,/disponíveis nos últimos 30 dias/);assert.match(html,/Não recupera automaticamente meses anteriores/);
  assert.match(html,/name="consent" required/);assert.match(html,/name="shareWithCoach"/);assert.doesNotMatch(html,/name="shareWithCoach"[^>]*checked/);
  for(const key of Object.keys(IMPORT_CATEGORY_LABELS))assert.match(html,new RegExp(`name="source_${key}"`));
  assert.match(html,/treinos parecidos não são descartados automaticamente/);assert.match(html,/não será substituída por outra/);
});

test('filtros mostram IDs conhecidos, mantêm seleção antiga e dados desconhecidos não passam',()=>{
  const data=initial();data.preferences.document.devices.polar=['OLD123'];data.devices[0].name='<script>alert(1)</script>';
  const html=renderDeviceIntegrationsPanel(data,{role:'athlete'});
  assert.match(html,/OLD123/);assert.match(html,/selecionado anteriormente/);assert.match(html,/Atividades sem identificador de dispositivo também serão filtradas/);
  assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);
  assert.match(html,/value="OLD123" checked/);
});

test('URLs OAuth e resultados de retorno possuem listas explícitas',()=>{
  for(const [provider,url] of [['polar','https://flow.polar.com/oauth2/authorization?state=abc'],['garmin','https://connect.garmin.com/oauth2Confirm?state=xyz']])assert.equal(safeDeviceAuthorizationUrl(provider,url),url);
  for(const [provider,url] of [['polar','https://evil.test/oauth2/authorization'],['polar','https://flow.polar.com.evil.test/oauth2/authorization'],['polar','https://user:pass@flow.polar.com/oauth2/authorization'],['polar','https://flow.polar.com/oauth2/authorization#token'],['polar','https://flow.polar.com/elsewhere'],['strava','https://flow.polar.com/oauth2/authorization'],['__proto__','https://flow.polar.com/oauth2/authorization']])assert.equal(safeDeviceAuthorizationUrl(provider,url),null);
  assert.match(deviceCallbackNotice('polar','connected'),/Polar Flow conectado/);
  assert.match(deviceCallbackNotice('polar','reconcile_pending'),/Buscar atividades disponíveis/);
  assert.equal(deviceCallbackNotice('evil','connected'),'');assert.equal(deviceCallbackNotice('polar','__proto__'),'');
});

function fixture(api){
  const events={},navigation=[],connects={};let changes=0,renders=0;
  for(const provider of ['polar','garmin'])connects[provider]={dataset:{deviceConnect:provider},elements:{consent:{checked:false},shareWithCoach:{checked:false}},addEventListener:(type,fn)=>{events['connect_'+provider]=fn;}};
  const fields=Object.fromEntries(Object.keys(IMPORT_CATEGORY_LABELS).map(key=>['source_'+key,{value:'any'}]));
  for(const provider of ['strava','polar','garmin'])fields['restrict_'+provider]={checked:false};
  const selected={strava:[],polar:[],garmin:[]};
  const preferences={elements:{namedItem:name=>fields[name]},querySelectorAll:selector=>selected[/device_(\w+)/.exec(selector)[1]].map(value=>({value})),addEventListener:(type,fn)=>{events['preferences_'+type]=fn;}};
  const details={open:false,addEventListener:(type,fn)=>{events.details=fn;}};
  const panel={querySelector:selector=>selector==='#device-preferences-form'?preferences:selector==='.device-filter-details'?details:null,querySelectorAll:()=>Object.values(connects),addEventListener:(type,fn)=>{events[type]=fn;}};
  const ui=createDeviceIntegrationsUI({api,onRender:()=>{renders++;},onChanged:async()=>{changes++;},navigate:url=>navigation.push(url)});
  const bind=()=>ui.bind({querySelector:()=>panel});
  const submit=provider=>events['connect_'+provider]({preventDefault(){},currentTarget:connects[provider]});
  const save=()=>events.preferences_submit({preventDefault(){},currentTarget:preferences});
  const change=()=>events.preferences_change();
  const click=(action,provider)=>events.click({target:{closest:()=>({dataset:{deviceAction:action,provider}})}});
  return {ui,bind,submit,save,change,click,fields,selected,connects,details,events,navigation,get changes(){return changes;},get renders(){return renders;}};
}

test('consentimento é exigido e compartilhamento com treinador é opção explícita',async()=>{
  const calls=[],f=fixture(async(path,options)=>{calls.push({path,options});return options?{authorizationUrl:'https://flow.polar.com/oauth2/authorization?state=abc'}:initial();});
  await f.ui.refresh({role:'athlete'});f.bind();await f.submit('polar');assert.equal(calls.length,1);assert.match(f.ui.render(),/Confirme sua autorização/);
  f.connects.polar.elements.consent.checked=true;await f.submit('polar');
  assert.deepEqual(calls[1],{path:'/api/integrations/polar/connect',options:{method:'POST',body:{consent:true,shareWithCoach:false}}});
  f.connects.polar.elements.shareWithCoach.checked=true;await f.submit('polar');assert.equal(calls[2].options.body.shareWithCoach,true);
  f.connects.garmin.elements.consent.checked=true;await f.submit('garmin');assert.equal(calls.length,3);
  assert.equal(f.navigation.length,2);
});

test('salva fontes indoor separadas e restrição de dispositivo com versão',async()=>{
  const calls=[],data=initial(),f=fixture(async(path,options)=>{calls.push({path,options});return options?{preferences:{version:2,document:options.body.document}}:data;});
  await f.ui.refresh({role:'athlete'});f.bind();f.fields.source_run.value='polar';f.fields.source_run_indoor.value='none';f.fields.source_bike.value='garmin';f.fields.source_bike_indoor.value='strava';f.fields.restrict_polar.checked=true;f.selected.polar=['ABC123'];
  f.change();assert.match(f.ui.render(),/Escolhas ainda não salvas/);await f.save();
  const saved=calls[1];assert.equal(saved.path,'/api/integrations/preferences');assert.equal(saved.options.method,'PUT');assert.equal(saved.options.body.version,1);
  assert.deepEqual(saved.options.body.document.devices,{polar:['ABC123'],strava:[],garmin:[]});assert.equal(saved.options.body.document.sources.run_indoor,'none');assert.equal(saved.options.body.document.sources.bike_indoor,'strava');
  assert.match(f.ui.render(),/Escolhas salvas/);assert.doesNotMatch(f.ui.render(),/Escolhas ainda não salvas/);
});

test('restrição sem dispositivo não vira importação irrestrita e atualização mantém rascunho',async()=>{
  const calls=[],f=fixture(async(path,options)=>{calls.push({path,options});return initial();});
  await f.ui.refresh({role:'athlete'});f.bind();f.fields.restrict_polar.checked=true;await f.save();assert.equal(calls.length,1);assert.match(f.ui.render(),/Selecione ao menos um dispositivo/);
  f.fields.source_strength.value='polar';f.change();await f.ui.refresh();assert.match(f.ui.render(),/name="source_strength"[^>]*>[\s\S]*?value="polar" selected/);assert.match(f.ui.render(),/Escolhas ainda não salvas/);
  await f.click('discard-preferences');assert.doesNotMatch(f.ui.render(),/Escolhas ainda não salvas/);
});

test('conflito preserva escolhas e orienta recarregar',async()=>{
  const f=fixture(async(path,options)=>{if(options)throw Object.assign(Error('Conflito'),{status:409});return initial();});
  await f.ui.refresh({role:'athlete'});f.bind();f.fields.source_run.value='polar';await f.save();assert.match(f.ui.render(),/alteradas em outro acesso/);assert.match(f.ui.render(),/Escolhas ainda não salvas/);
});

test('busca disponível e desconexão confirmada funcionam com status e origem corretos',async()=>{
  const data=initial();data.providers[0]={...polar,connected:true,status:'connected',shareWithCoach:false,importCounts:{imported:2,filtered:3},syncProgress:{pending:4,running:1,failed:0},jobs:[{kind:'activity',status:'failed',lastError:'Falha <b>'}]};
  const calls=[],f=fixture(async(path,options)=>{calls.push({path,options});if(options?.method==='DELETE'){data.providers[0]={...polar,connected:false,status:'disconnected',remoteRevocationPending:true};return {message:'Dados removidos.'};}return options?{ok:true}:data;});
  await f.ui.refresh({role:'athlete'});f.bind();assert.match(f.ui.render(),/2 importadas · 3 filtradas/);assert.match(f.ui.render(),/4 na fila · 1 em andamento/);assert.match(f.ui.render(),/Falha &lt;b&gt;/);
  await f.click('sync','polar');assert.ok(calls.some(c=>c.path==='/api/integrations/polar/sync'&&c.options.method==='POST'));
  data.providers[0].enabled=false;await f.ui.refresh();await f.click('disconnect','polar');assert.match(f.ui.render(),/Confirmar desconexão de Polar Flow/);
  await f.click('cancel-disconnect');assert.doesNotMatch(f.ui.render(),/Confirmar desconexão de Polar Flow/);await f.click('disconnect','polar');await f.click('confirm-disconnect','polar');
  assert.equal(calls.filter(c=>c.options?.method==='DELETE').length,1);assert.match(f.ui.render(),/Dados removidos/);assert.doesNotMatch(f.ui.render(),/data-device-connect="polar"/);
});

test('respostas após logout não alteram painel nem redirecionam e treinador não consulta endpoint',async()=>{
  let resolve,calls=0;const f=fixture(async(path,options)=>{calls++;return options?new Promise(r=>{resolve=r;}):initial();});
  await f.ui.refresh({role:'coach'});assert.equal(calls,0);assert.equal(f.ui.render(),'');
  await f.ui.refresh({role:'athlete'});f.bind();f.connects.polar.elements.consent.checked=true;const pending=f.submit('polar');f.ui.reset();resolve({authorizationUrl:'https://flow.polar.com/oauth2/authorization?state=old'});await pending;assert.deepEqual(f.navigation,[]);assert.equal(f.ui.render(),'');
  let resolveRead;const stale=fixture(()=>new Promise(r=>{resolveRead=r;}));const reading=stale.ui.refresh({role:'athlete'});stale.ui.reset();resolveRead(initial());assert.equal(await reading,false);assert.equal(stale.ui.render(),'');
});

test('erro de rede é escapado e autorização fora do domínio é recusada',async()=>{
  const f=fixture(async(path,options)=>options?{authorizationUrl:'https://evil.test/steal'}:initial());await f.ui.refresh({role:'athlete'});f.bind();f.connects.polar.elements.consent.checked=true;await f.submit('polar');assert.deepEqual(f.navigation,[]);assert.match(f.ui.render(),/endereço válido/);
  const bad=fixture(async()=>{throw Error('Falha <img>');});await bad.ui.refresh({role:'athlete'});assert.match(bad.ui.render(),/Falha &lt;img&gt;/);assert.doesNotMatch(bad.ui.render(),/<img>/);
});

test('atribuição Polar/Garmin usa origem confiável sem inventar URL de atividade',()=>{
  assert.equal(importedActivitySource({input:{source:{format:'polar',deviceName:'fake'}}}),'');
  assert.match(importedActivitySource({sourceProvider:'polar',input:{source:{deviceName:'Pacer <b>'}}}),/Polar Flow · Pacer &lt;b&gt;/);
  assert.doesNotMatch(importedActivitySource({sourceProvider:'polar',externalUrl:'https://evil.test',externalId:'abc'}),/href=/);
  assert.match(importedActivityNotice({sourceProvider:'polar',sourcePrivate:true}),/indicadores são privados/);
  assert.match(importedActivityNotice({sourceProvider:'polar',sourcePrivate:false}),/treinador vinculado/);
  assert.equal(isImportedActivity({sourceProvider:'garmin'}),true);assert.equal(isImportedActivity({sourceProvider:'unknown'}),false);
});

test('histórico mantém Polar e Garmin sem edição local e permite editar registro manual',async()=>{
  const data={athlete:{id:'athlete',name:'Atleta'},canRecord:true,activities:['polar','garmin',null].map((sourceProvider,i)=>({id:'a'+i,name:'Treino',sourceProvider,sport:'run',performedOn:'2026-12-01',input:{durationSeconds:1200,source:{deviceName:'Aparelho'}},load:{available:false}})),days:[],warnings:[]};
  const ui=createLoadUI({api:async()=>data,openDialog(){},closeDialog(){},toast(){}});await ui.open('athlete');const html=ui.render();assert.match(html,/Origem: Polar Flow/);assert.match(html,/Origem: Garmin Connect/);assert.doesNotMatch(html,/data-load-action="edit-activity" data-id="a[01]"/);assert.match(html,/data-load-action="edit-activity" data-id="a2"/);
});

test('treinador consulta detalhes compartilhados sem poder excluir o espelho',async()=>{
  const old=globalThis.document;let html='',click;
  const container={matches:()=>true,querySelector:()=>null,querySelectorAll:()=>[],addEventListener:(type,fn)=>{if(type==='click')click=fn;},setAttribute(){},removeAttribute(){}};
  const modal={querySelector:()=>null};globalThis.document={querySelector:()=>modal};
  const activity={id:'polar-activity',name:'Treino Polar',sourceProvider:'polar',sourcePrivate:false,sport:'run',performedOn:'2026-12-01',input:{durationSeconds:1200},load:{available:false}};
  const data={athlete:{id:'athlete',name:'Atleta'},canRecord:true,activities:[activity],days:[],warnings:[]};
  try{
    let role='coach';const ui=createLoadUI({api:async path=>path.endsWith('/activities/'+activity.id)?{activity}:data,getIdentity:()=>({role}),openDialog:value=>{html=value;},closeDialog(){},toast(){}});
    await ui.open('athlete');ui.bind(container);await click({target:{closest:()=>({dataset:{loadAction:'activity-detail',id:activity.id}})}});
    assert.match(html,/treinador vinculado/);assert.doesNotMatch(html,/data-load-modal-action="delete"/);assert.doesNotMatch(html,/data-load-modal-action="edit"/);
    role='athlete';await click({target:{closest:()=>({dataset:{loadAction:'activity-detail',id:activity.id}})}});assert.match(html,/data-load-modal-action="delete"/);
  }finally{globalThis.document=old;}
});

test('credenciais sem webhook pronto não habilitam conexão ou sincronização',async()=>{
  const data=initial();data.providers[0].ready=false;
  assert.doesNotMatch(renderDeviceIntegrationsPanel(data,{role:'athlete'}),/data-device-connect="polar"/);
  let calls=0;const f=fixture(async()=>{calls++;return data;});await f.ui.refresh({role:'athlete'});f.bind();f.connects.polar.elements.consent.checked=true;await f.submit('polar');assert.equal(calls,1);
});

test('escolhas ainda não salvas bloqueiam autorização e busca que importariam com filtros antigos',async()=>{
  const data=initial();let calls=0;const f=fixture(async()=>{calls++;return data;});await f.ui.refresh({role:'athlete'});f.bind();f.fields.source_bike.value='polar';f.change();f.connects.polar.elements.consent.checked=true;await f.submit('polar');assert.equal(calls,1);assert.match(f.ui.render(),/Salve ou descarte/);
  data.providers[0].connected=true;await f.ui.refresh();await f.click('sync','polar');assert.equal(calls,2);assert.match(f.ui.render(),/antes de buscar atividades/);
});

test('Strava respeita escolhas comuns ainda não salvas antes de conectar ou importar histórico',async()=>{
  const {createStravaUI}=await import('../public/strava-ui.mjs');let connects,history,calls=0,connected=false;
  const form={elements:{historyMonths:{value:'0'},consent:{checked:true}},addEventListener:(type,fn)=>{connects=fn;}};
  const historyForm={elements:{months:{value:'1'}},addEventListener:(type,fn)=>{history=fn;}};
  const panel={querySelector:selector=>selector==='#strava-connect-form'?form:historyForm,addEventListener(){}};
  const ui=createStravaUI({canImport:()=>false,api:async()=>{calls++;return {configured:true,enabled:true,usageApproved:true,ready:true,connected,status:connected?'connected':'disconnected'};}});
  await ui.refresh({role:'athlete'});ui.bind({querySelector:()=>panel});await connects({preventDefault(){},currentTarget:form});assert.equal(calls,1);assert.match(ui.render(),/Salve ou descarte/);
  connected=true;await ui.refresh();ui.bind({querySelector:()=>panel});await history({preventDefault(){},currentTarget:historyForm});assert.equal(calls,2);assert.match(ui.render(),/antes de importar do Strava/);
});
