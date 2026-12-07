import test from 'node:test';
import assert from 'node:assert/strict';
import {createStravaUI,renderStravaPanel,stravaActivityLink,stravaCallbackNotice,safeStravaAuthorizationUrl} from '../public/strava-ui.mjs';
import {createLoadUI} from '../public/load-ui.mjs';

const disconnected={configured:true,enabled:true,usageApproved:true,ready:true,connected:false,status:'disconnected',jobs:[]};
const connected={...disconnected,connected:true,status:'connected',automaticSync:true,lastSyncAt:'2026-12-01T12:00:00Z',jobs:[]};

test('painel pertence somente ao atleta, mostra períodos e consentimento',()=>{
  assert.equal(renderStravaPanel(disconnected,{role:'coach'}),'');
  assert.equal(renderStravaPanel(disconnected),'');
  const html=renderStravaPanel(disconnected,{role:'athlete'});
  assert.match(html,/Conectar ao Strava/);
  assert.match(html,/Somente novos treinos/);
  for(const months of [1,2,3,6])assert.match(html,new RegExp(`value="${months}"`));
  assert.match(html,/value="3" selected/);
  assert.match(renderStravaPanel(connected,{role:'athlete'}),/value="3" selected/);
  assert.match(html,/name="consent" required/);
  assert.match(html,/não modifica nem publica atividades/);
  assert.match(html,/somente para você/);
  assert.doesNotMatch(renderStravaPanel({...disconnected,ready:false},{role:'athlete'}),/id="strava-connect-form"/);
  assert.match(renderStravaPanel({...connected,enabled:false},{role:'athlete'}),/data-strava-action="disconnect"/);
  const revoking=renderStravaPanel({...disconnected,remoteRevocationPending:true},{role:'athlete'});
  assert.doesNotMatch(revoking,/id="strava-connect-form"/);
  assert.match(revoking,/confirmação da desconexão/);
});

test('progresso, erros e confirmação escapam textos e distinguem desativação de remoção',()=>{
  const html=renderStravaPanel({...connected,lastError:'<script>secret</script>',jobs:[{kind:'history',months:3,status:'failed',processed:12,lastError:'Falha <img>'}]},{role:'athlete',confirmingDisconnect:true});
  assert.match(html,/12 atividades encontradas/);
  assert.match(html,/data-strava-action="retry" data-months="3"/);
  assert.match(html,/&lt;script&gt;/);
  assert.match(html,/&lt;img&gt;/);
  assert.doesNotMatch(html,/<script>|<img>/);
  assert.match(html,/indicadores derivados delas/);
  assert.match(html,/registros manuais permanecem/);
  const importing=renderStravaPanel({...connected,syncProgress:{pending:10,running:1,failed:2,completed:7},jobs:[{kind:'history',months:1,status:'completed',processed:20}]},{role:'athlete'});
  assert.match(importing,/Busca concluída/);
  assert.match(importing,/20 atividades encontradas/);
  assert.match(importing,/10 na fila · 1 em andamento · 2 com falha/);
  assert.match(importing,/aguardando transferência/);
});

test('origem e redirecionamento só aceitam URL Strava fixa e proveniência confiável',()=>{
  const link=stravaActivityLink({sourceProvider:'strava',externalId:'12345678901234567890'});
  assert.match(link,/https:\/\/www.strava.com\/activities\/12345678901234567890/);
  assert.match(link,/View on Strava/);
  assert.match(link,/noopener noreferrer/);
  for(const activity of [{externalId:'123'},{sourceProvider:'strava',externalId:'123" onclick="bad'},{sourceProvider:'strava',externalId:Number.MAX_SAFE_INTEGER+1},{sourceProvider:'strava',externalUrl:'https://evil.test'}])assert.equal(stravaActivityLink(activity),'');
  const url='https://www.strava.com/oauth/authorize?client_id=123&state=xyz';
  assert.equal(safeStravaAuthorizationUrl(url),url);
  for(const value of ['javascript:alert(1)','https://evil.test/oauth/authorize','https://www.strava.com.evil.test/oauth/authorize','https://user:pass@www.strava.com/oauth/authorize','https://www.strava.com/oauth/authorize#secret','https://www.strava.com/elsewhere'])assert.equal(safeStravaAuthorizationUrl(value),null);
  for(const value of ['__proto__','toString','<script>','',null])assert.equal(stravaCallbackNotice(value),'');
  assert.match(stravaCallbackNotice('denied'),/não autorizou/);
  assert.match(stravaCallbackNotice('permissions'),/permissões/);
  assert.match(stravaCallbackNotice('history_pending'),/Importar histórico/);
});

function fixture(api,options={}) {
  let renders=0,changes=0;
  const events={},navigate=[];
  const connect={elements:{historyMonths:{value:'0'},consent:{checked:false}},addEventListener:(type,fn)=>{events.connect=fn;}};
  const history={elements:{months:{value:'1'}},addEventListener:(type,fn)=>{events.history=fn;}};
  const panel={querySelector:selector=>selector==='#strava-connect-form'?connect:selector==='#strava-history-form'?history:null,addEventListener:(type,fn)=>{events[type]=fn;}};
  const ui=createStravaUI({api,onRender:()=>{renders++;},onChanged:async()=>{changes++;},navigate:url=>navigate.push(url),...options});
  ui.bind({querySelector:()=>panel});
  const bind=()=>ui.bind({querySelector:()=>panel});
  const submitConnect=()=>events.connect({preventDefault(){},currentTarget:connect});
  const submitHistory=()=>events.history({preventDefault(){},currentTarget:history});
  const click=(action,more={})=>events.click({target:{closest:()=>({dataset:{stravaAction:action,...more}})}});
  return {ui,connect,history,bind,submitConnect,submitHistory,click,navigate,get renders(){return renders;},get changes(){return changes;}};
}

test('autorização exige consentimento, valida período e redireciona pelo endpoint próprio',async()=>{
  const calls=[],f=fixture(async(path,options)=>{calls.push({path,options});return options?{authorizationUrl:'https://www.strava.com/oauth/authorize?state=abc'}:disconnected;});
  await f.ui.refresh({role:'athlete'});f.bind();
  await f.submitConnect();assert.equal(calls.length,1);assert.match(f.ui.render(),/Confirme sua autorização/);
  f.connect.elements.consent.checked=true;f.connect.elements.historyMonths.value='4';await f.submitConnect();assert.equal(calls.length,1);
  f.connect.elements.historyMonths.value='6';await f.submitConnect();
  assert.deepEqual(calls[1],{path:'/api/integrations/strava/connect',options:{method:'POST',body:{consent:true,historyMonths:6}}});
  assert.deepEqual(f.navigate,['https://www.strava.com/oauth/authorize?state=abc']);
});

test('histórico valida os quatro períodos e repete solicitação após falha',async()=>{
  const calls=[],f=fixture(async(path,options)=>{calls.push({path,options});return options?{job:{status:'pending'}}:connected;});
  await f.ui.refresh({role:'athlete'});f.bind();
  f.history.elements.months.value='0';await f.submitHistory();assert.equal(calls.length,1);
  for(const months of [1,2,3,6]){f.history.elements.months.value=String(months);await f.submitHistory();}
  assert.deepEqual(calls.filter(c=>c.options).map(c=>c.options.body.months),[1,2,3,6]);
  await f.click('retry',{months:'3'});assert.deepEqual(calls.filter(c=>c.options).at(-1).options.body,{months:3});
  await f.click('retry',{jobId:'40f0164a-8844-40a1-9294-5c42ed14a127'});
  assert.match(calls.filter(c=>c.options).at(-1).path,/history\/40f0164a-8844-40a1-9294-5c42ed14a127\/retry$/);
  assert.match(f.ui.render(),/Importação solicitada/);
});

test('acompanha lote ativo e avisa somente quando as atividades mudam, sem continuar após a fila',async()=>{
  const callbacks=new Map();let nextTimer=0;
  const options={setTimer(callback,delay){assert.equal(delay,5000);const id=++nextTimer;callbacks.set(id,callback);return id;},clearTimer(id){callbacks.delete(id);}};
  const progress=(pending,imported)=>({...connected,syncProgress:{pending,material:imported},jobs:[{id:'id',kind:'history',months:3,status:'completed',progress:{discovered:3,pending,imported,filtered:1,existing:1}}]});
  const values=[progress(1,0),progress(1,0),progress(0,1)];
  const f=fixture(async()=>values.shift(),options);
  const tick=async()=>{const [id,fn]=callbacks.entries().next().value;callbacks.delete(id);await fn();};
  await f.ui.refresh({role:'athlete'});assert.equal(callbacks.size,1);
  await tick();assert.equal(f.changes,0);assert.equal(callbacks.size,1);
  await tick();assert.equal(f.changes,1);assert.equal(callbacks.size,0);
  assert.match(f.ui.render(),/1 importadas · 1 já presentes/);
  assert.match(f.ui.render(),/Importação concluída/);
  values.push(progress(1,0));await f.ui.refresh({role:'athlete'});assert.equal(callbacks.size,1);
  f.ui.reset();assert.equal(callbacks.size,0);
});

test('desconexão exige confirmação e funciona mesmo com integração desabilitada',async()=>{
  const calls=[];let deleted=false;
  const f=fixture(async(path,options)=>{calls.push({path,options});if(options?.method==='DELETE'){deleted=true;return{ok:true,message:'Dados excluídos.'};}return {...connected,enabled:false,connected:!deleted,status:deleted?'disconnected':'connected'};});
  await f.ui.refresh({role:'athlete'});f.bind();await f.click('disconnect');
  assert.match(f.ui.render(),/Desconectar e excluir/);assert.equal(calls.length,1);
  await f.click('cancel-disconnect');assert.doesNotMatch(f.ui.render(),/aria-label="Confirmar desconexão"/);
  await f.click('disconnect');await f.click('confirm-disconnect');
  assert.equal(calls.filter(c=>c.options?.method==='DELETE').length,1);
  assert.match(f.ui.render(),/Dados excluídos/);
});

test('coach não consulta API e logout invalida resposta e redirecionamento pendentes',async()=>{
  let calls=0,resolve;
  const f=fixture(async(path,options)=>{calls++;if(options)return new Promise(r=>{resolve=r;});return disconnected;});
  assert.equal(await f.ui.refresh({role:'coach'}),false);assert.equal(calls,0);assert.equal(f.ui.render(),'');
  await f.ui.refresh({role:'athlete'});f.bind();f.connect.elements.consent.checked=true;
  const pending=f.submitConnect();f.ui.reset();resolve({authorizationUrl:'https://www.strava.com/oauth/authorize?state=old'});await pending;
  assert.deepEqual(f.navigate,[]);assert.equal(f.ui.render(),'');
  let resolveStatus;const stale=fixture(()=>new Promise(r=>{resolveStatus=r;}));const loading=stale.ui.refresh({role:'athlete'});stale.ui.reset();resolveStatus(connected);assert.equal(await loading,false);assert.equal(stale.ui.render(),'');
});

test('erro de conexão não redireciona e endereço de autorização impróprio é recusado',async()=>{
  const f=fixture(async(path,options)=>options?{authorizationUrl:'https://evil.test/steal'}:disconnected);
  await f.ui.refresh({role:'athlete'});f.bind();f.connect.elements.consent.checked=true;await f.submitConnect();
  assert.deepEqual(f.navigate,[]);assert.match(f.ui.render(),/endereço válido/);
  let failed=true;const retry=fixture(async()=>{if(failed)throw Error('Falha <b>temporária</b>');return connected;});
  await retry.ui.refresh({role:'athlete'});retry.bind();assert.match(retry.ui.render(),/Falha &lt;b&gt;/);
  failed=false;await retry.click('refresh');assert.match(retry.ui.render(),/Conta conectada/);
});

test('histórico de carga mostra link de origem e impede edição de atividade espelhada',async()=>{
  const data={athlete:{id:'athlete',name:'Atleta'},canRecord:true,activities:[{id:'private-strava',name:'Corrida',sourceProvider:'strava',externalId:'12345',sport:'run',performedOn:'2026-12-01',input:{durationSeconds:1800},load:{available:false}},{id:'manual',name:'Manual',sport:'run',performedOn:'2026-12-01',input:{durationSeconds:1800},load:{available:false}}],days:[],warnings:[]};
  const ui=createLoadUI({api:async()=>data,openDialog(){},closeDialog(){},toast(){}});
  await ui.open('athlete');const html=ui.render();
  assert.match(html,/View on Strava/);assert.match(html,/data-load-action="edit-activity" data-id="manual"/);
  assert.doesNotMatch(html,/data-load-action="edit-activity" data-id="private-strava"/);
});
