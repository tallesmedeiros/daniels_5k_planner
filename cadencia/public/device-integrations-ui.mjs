const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const PROVIDERS={polar:'Polar Flow',garmin:'Garmin Connect',strava:'Strava'};
export const IMPORT_CATEGORY_LABELS={run:'Corrida',run_indoor:'Corrida indoor / esteira',bike:'Ciclismo',bike_indoor:'Ciclismo indoor',strength:'Musculação / força',swim:'Natação',other:'Outras modalidades',unknown:'Modalidade não identificada'};
const SOURCES=[['any','Qualquer integração conectada'],['polar','Polar Flow'],['garmin','Garmin Connect'],['strava','Strava'],['none','Não importar automaticamente']];
const JOB_STATUS={pending:'Na fila',running:'Em processamento',completed:'Concluído',failed:'Falhou',cancelled:'Cancelado'};
const count=value=>Number.isSafeInteger(value)&&value>=0?value:0;
const providerName=value=>Object.hasOwn(PROVIDERS,value)?PROVIDERS[value]:'Integração';
const imported=activity=>['strava','polar','garmin'].includes(activity?.sourceProvider);
const clone=value=>JSON.parse(JSON.stringify(value));
const dateTime=value=>value&&Number.isFinite(new Date(value).valueOf())?new Date(value).toLocaleString('pt-BR'):'Ainda não registrada';
const available=provider=>provider?.available===true&&provider?.configured===true&&provider?.enabled===true&&provider?.ready===true;
const defaults=()=>({sources:Object.fromEntries(Object.keys(IMPORT_CATEGORY_LABELS).map(key=>[key,'any'])),devices:{strava:[],polar:[],garmin:[]}});

export function safeDeviceAuthorizationUrl(provider,value){
  const targets={polar:['https://flow.polar.com','/oauth2/authorization'],garmin:['https://connect.garmin.com','/oauth2Confirm']};
  if(!Object.hasOwn(targets,provider))return null;
  try{const url=new URL(value),[origin,path]=targets[provider];return url.origin===origin&&url.pathname===path&&!url.username&&!url.password&&!url.hash?url.href:null;}catch{return null;}
}
export function deviceCallbackNotice(provider,result){
  if(!['polar','garmin'].includes(provider))return '';
  const name=providerName(provider),messages={connected:`${name} conectado. Confira abaixo a recepção das atividades disponíveis.`,error:`Não foi possível concluir a conexão com ${name}. Tente novamente.`,denied:`Você não autorizou a conexão com ${name}.`,reconcile_pending:`${name} conectado. Use Buscar atividades disponíveis para iniciar a sincronização.`,permissions:`As permissões necessárias do ${name} não foram concedidas.`};
  return Object.hasOwn(messages,result)?messages[result]:'';
}
export function importedActivitySource(activity){
  if(!imported(activity)||activity.sourceProvider==='strava')return '';
  const source=activity.input?.source,device=typeof source?.deviceName==='string'?source.deviceName:'';
  return `<span class="device-activity-source">Origem: ${providerName(activity.sourceProvider)}${device?` · ${esc(device)}`:''}</span>`;
}
export function importedActivityNotice(activity){
  if(!imported(activity)||activity.sourceProvider==='strava')return '';
  return `<p class="device-source-note">Atividade sincronizada de ${providerName(activity.sourceProvider)}. ${activity.sourcePrivate!==false?'Seus dados e indicadores são privados.':'Os dados e indicadores podem ser consultados pelo treinador vinculado, conforme sua autorização.'} Para corrigir as medidas, utilize a plataforma de origem. ${importedActivitySource(activity)}</p>`;
}
export const isImportedActivity=imported;

function knownDevices(data,document,provider){
  const result=new Map();
  for(const item of Array.isArray(data?.devices)?data.devices:[]){if(item.provider===provider&&typeof item.deviceId==='string'&&item.deviceId)result.set(item.deviceId,{deviceId:item.deviceId,name:typeof item.name==='string'&&item.name?item.name:item.deviceId});}
  for(const id of document?.devices?.[provider]||[])if(typeof id==='string'&&!result.has(id))result.set(id,{deviceId:id,name:'Dispositivo selecionado anteriormente'});
  return [...result.values()];
}
function preferenceForm(data,document,modes,inactive,dirty,expanded){
  const sources=document?.sources||defaults().sources;
  return `<form id="device-preferences-form" class="device-preferences"><h3>De onde importar cada modalidade?</h3><p>A autorização conecta sua conta. Estes filtros escolhem o que o Cadencia recebe de cada integração; não alteram seus relógios nem suas contas de origem.</p><div class="device-source-grid">${Object.entries(IMPORT_CATEGORY_LABELS).map(([key,label])=>`<div class="field"><label for="source-${key}">${label}</label><select id="source-${key}" name="source_${key}" ${inactive?'disabled':''}>${SOURCES.map(([value,title])=>`<option value="${value}" ${sources[key]===value?'selected':''}>${title}</option>`).join('')}</select></div>`).join('')}</div><p class="notice info">Escolha uma única origem por modalidade para evitar cópias do mesmo treino entre plataformas. “Qualquer integração” pode importar essas cópias; treinos parecidos não são descartados automaticamente.</p><p class="footer-minor">Uma origem desconectada ou indisponível não será substituída por outra. Corrida e ciclismo indoor dependem da classificação enviada pela plataforma. Sem classificação suficiente, vale o filtro de modalidade não identificada.</p><details class="device-filter-details" ${expanded?'open':''}><summary>Filtrar também por dispositivo</summary><p>Os dispositivos aparecem após o recebimento de uma atividade, inclusive quando ela é filtrada. Um identificador pode representar apenas o modelo quando a plataforma não informa um aparelho individual.</p>${Object.keys(PROVIDERS).map(provider=>{const items=knownDevices(data,document,provider),selected=document.devices?.[provider]||[],restricted=modes?.[provider]??selected.length>0;return `<fieldset class="device-allowlist"><legend>${providerName(provider)}</legend><label class="check-label"><input type="checkbox" name="restrict_${provider}" ${restricted?'checked':''} ${inactive||!items.length?'disabled':''}>Importar somente dos dispositivos selecionados</label>${items.length?`<div class="device-options">${items.map((item,index)=>`<label class="check-label"><input type="checkbox" name="device_${provider}" value="${esc(item.deviceId)}" ${selected.includes(item.deviceId)?'checked':''} ${inactive||!restricted?'disabled':''}><span>${esc(item.name)}<small>${esc(item.deviceId)}</small></span></label>`).join('')}</div>`:'<p class="footer-minor">Nenhum dispositivo identificado nesta integração.</p>'}<p class="footer-minor">${restricted?'Atividades sem identificador de dispositivo também serão filtradas.':'Sem restrição de dispositivo; o filtro de modalidade continua valendo.'}</p></fieldset>`;}).join('')}</details><p class="footer-minor">Alterações afetam novas importações. Atividades já salvas permanecem no histórico e podem receber atualizações da origem.</p><div class="button-group"><button class="btn primary" type="submit" ${inactive?'disabled':''}>Salvar escolhas</button>${dirty?`<button class="btn" type="button" data-device-action="discard-preferences" ${inactive?'disabled':''}>Descartar escolhas não salvas</button><span class="device-unsaved" role="status">Escolhas ainda não salvas</span>`:''}</div></form>`;
}
function providerCard(provider,inactive,confirming){
  const name=providerName(provider.provider),ready=available(provider),connected=provider.connected===true,pending=provider.remoteRevocationPending===true;
  const jobs=Array.isArray(provider.jobs)?provider.jobs.filter(job=>job.kind!=='revoke').slice(0,5):[],progress=provider.syncProgress,counts=provider.importCounts;
  return `<article class="device-provider" aria-label="${name}"><div class="section-top"><h3>${name}</h3><span class="badge">${connected?'Conta conectada':provider.provider==='garmin'?'Transferência pendente':ready?'Disponível para conectar':'Aguardando configuração'}</span></div><p>${esc(provider.notice||(!ready?'Esta integração ainda não está habilitada na instalação.':'Autorize sua conta para receber atividades.'))}</p>${provider.provider==='garmin'?'<p class="device-unavailable">A transferência Garmin depende da documentação e da configuração do aplicativo no programa de desenvolvedores. O código de autorização está preparado, mas o recebimento de atividades ainda não está disponível.</p>':''}${provider.historyNotice?`<p class="footer-minor">${esc(provider.historyNotice)}</p>`:provider.provider==='polar'?'<p class="footer-minor">Esta conexão Polar recebe atividades enviadas ao Flow após a primeira autorização no Cadencia e disponíveis nos últimos 30 dias. Não recupera automaticamente meses anteriores à conexão.</p>':''}${provider.lastError?`<p class="notice error" role="status">${esc(provider.lastError)}</p>`:''}${pending?'<p class="notice info">A remoção local foi concluída. Aguarde a confirmação da revogação antes de conectar novamente.</p>':''}${connected?`<p class="footer-minor">Última sincronização: ${esc(dateTime(provider.lastSyncAt))}. ${provider.shareWithCoach?'Compartilhamento com o treinador autorizado.':'Dados e indicadores privados.'}</p>${ready?`<button class="btn" type="button" data-device-action="sync" data-provider="${provider.provider}" ${inactive?'disabled':''}>Buscar atividades disponíveis</button>`:''}${progress?`<p role="status">${count(progress.pending)} na fila · ${count(progress.running)} em andamento · ${count(progress.failed)} com falha.</p>`:''}${counts?`<p class="footer-minor">${count(counts.imported)} importadas · ${count(counts.filtered)} filtradas pelas suas escolhas.</p>`:''}`:ready&&!pending?`<form data-device-connect="${provider.provider}"><p>A plataforma autoriza a leitura dos seus treinos. O Cadencia guarda os dados selecionados para seu histórico e calcula os indicadores disponíveis.</p><label class="check-label"><input type="checkbox" name="consent" required ${inactive?'disabled':''}>Autorizo a transferência e o armazenamento dos meus treinos no Cadencia.</label><label class="check-label"><input type="checkbox" name="shareWithCoach" ${inactive?'disabled':''}>Permito que meu treinador vinculado consulte esses dados e indicadores.</label><p class="footer-minor">O compartilhamento é opcional. Para mudar essa autorização depois, desconecte e conecte novamente.</p><button class="btn" type="submit" ${inactive?'disabled':''}>Conectar ${name}</button></form>`:`<button class="btn" type="button" disabled>Conectar ${name}</button>`}${jobs.length?`<details class="device-recent-jobs"><summary>Processamentos recentes</summary><ul>${jobs.map(job=>`<li>${job.kind==='reconcile'?'Busca de atividades':'Importação de atividade'}: ${esc(JOB_STATUS[job.status]||'Em processamento')}${job.lastError?`<small>${esc(job.lastError)}</small>`:''}</li>`).join('')}</ul></details>`:''}${connected||provider.status==='reauthorize'?confirming===provider.provider?`<div class="device-disconnect-confirm" role="group" aria-label="Confirmar desconexão de ${name}"><p><strong>Desconectar ${name} e excluir os dados importados?</strong></p><p>As atividades dessa integração, seus vínculos e indicadores derivados serão removidos do Cadencia. Seus planos, registros manuais e comentários permanecem. A atividade original continua na plataforma.</p><div class="button-group"><button class="btn danger" type="button" data-device-action="confirm-disconnect" data-provider="${provider.provider}" ${inactive?'disabled':''}>Desconectar e excluir</button><button class="btn" type="button" data-device-action="cancel-disconnect" ${inactive?'disabled':''}>Cancelar</button></div></div>`:`<button class="btn small" type="button" data-device-action="disconnect" data-provider="${provider.provider}" ${inactive?'disabled':''}>Desconectar ${name}</button>`:''}</article>`;
}
export function renderDeviceIntegrationsPanel(data,{role=null,loading=false,busy=false,error='',notice='',confirming=null,draft=null,modes=null,dirty=false,expanded=false}={}){
  if(role!=='athlete')return '';
  const inactive=loading||busy,document=draft||data?.preferences?.document||defaults();
  const providers=(Array.isArray(data?.providers)?data.providers:[]).filter(p=>['polar','garmin'].includes(p.provider));
  return `<section id="device-integrations-panel" class="panel device-integrations-panel" aria-label="Relógios e fontes de atividades" aria-busy="${inactive}"><div class="section-top"><div><p class="eyebrow">Minhas conexões</p><h2>Relógios e fontes de atividades</h2></div><button class="btn small" type="button" data-device-action="refresh" ${inactive?'disabled':''}>Atualizar conexões</button></div><p>Organize o recebimento de treinos do Polar Flow, Garmin Connect e Strava. A conexão Strava é gerenciada no painel próprio.</p>${notice?`<p class="notice info" role="status">${esc(notice)}</p>`:''}${error?`<p class="notice error" role="alert">${esc(error)}</p>`:''}${!data?`<p role="status">${loading?'Consultando integrações…':'Não foi possível consultar as integrações. Use Atualizar conexões para tentar novamente.'}</p>`:`<div class="device-provider-grid">${providers.map(provider=>providerCard(provider,inactive,confirming)).join('')}</div>${preferenceForm(data,document,modes,inactive,dirty,expanded)}`}</section>`;
}

export function createDeviceIntegrationsUI({api,onRender=()=>{},onChanged=async()=>{},navigate=url=>globalThis.location.assign(url)}){
  let data=null,role=null,loading=false,busy=false,error='',notice='',confirming=null,draft=null,modes=null,dirty=false,expanded=false,epoch=0,read=0;
  const state=()=>({role,loading,busy,error,notice,confirming,draft,modes,dirty,expanded});
  function reset(){epoch++;read++;data=null;role=null;loading=false;busy=false;error='';notice='';confirming=null;draft=null;modes=null;dirty=false;expanded=false;}
  function adoptPreferences(){draft=clone(data?.preferences?.document||defaults());modes=Object.fromEntries(Object.keys(PROVIDERS).map(provider=>[provider,!!draft.devices?.[provider]?.length]));dirty=false;}
  function setCallback(provider,result){notice=deviceCallbackNotice(provider,result);}
  async function refresh({render=true,role:nextRole=role}={}){
    if(nextRole!=='athlete'){reset();return false;}role=nextRole;const session=epoch,ticket=++read;loading=true;
    if(render)onRender();
    try{const result=await api('/api/integrations/devices');if(session!==epoch||ticket!==read||role!=='athlete')return false;data=result;if(!dirty)adoptPreferences();error='';return true;}
    catch(cause){if(session===epoch&&ticket===read)error=cause?.message||'Não foi possível consultar as integrações.';return false;}
    finally{if(session===epoch&&ticket===read){loading=false;if(render)onRender();}}
  }
  function render(){return renderDeviceIntegrationsPanel(data,state());}
  const current=provider=>(data?.providers||[]).find(item=>item.provider===provider);
  const usable=()=>role==='athlete'&&!busy&&!loading;
  function collect(form){
    const sources={},devices={},nextModes={};
    for(const key of Object.keys(IMPORT_CATEGORY_LABELS)){const value=form.elements.namedItem('source_'+key)?.value;if(!SOURCES.some(([id])=>id===value))throw Error('Escolha uma origem válida para cada modalidade.');sources[key]=value;}
    for(const provider of Object.keys(PROVIDERS)){nextModes[provider]=form.elements.namedItem('restrict_'+provider)?.checked===true;devices[provider]=[...form.querySelectorAll(`[name="device_${provider}"]:checked`)].map(item=>item.value);if(!nextModes[provider])devices[provider]=[];}
    draft={sources,devices};modes=nextModes;dirty=true;return draft;
  }
  async function mutate(path,options,message){
    if(!usable())return;const session=epoch;busy=true;error='';onRender();
    try{const result=await api(path,options);if(session!==epoch||role!=='athlete')return;notice=result?.message||message;confirming=null;await onChanged().catch(()=>{});if(session===epoch)await refresh({render:false});}
    catch(cause){if(session===epoch)error=cause?.message||'Não foi possível concluir a operação.';}
    finally{if(session===epoch){busy=false;onRender();}}
  }
  function bind(root){
    const panel=root.querySelector('#device-integrations-panel');if(!panel||role!=='athlete')return;
    for(const form of panel.querySelectorAll('[data-device-connect]'))form.addEventListener('submit',async event=>{
      event.preventDefault();const provider=form.dataset.deviceConnect,connection=current(provider);
      if(!usable()||!['polar','garmin'].includes(provider)||!available(connection)||connection.connected||connection.remoteRevocationPending)return;
      if(dirty){error='Salve ou descarte suas escolhas de importação antes de conectar.';onRender();return;}
      if(form.elements.consent?.checked!==true){error='Confirme sua autorização antes de conectar.';onRender();return;}
      const shareWithCoach=form.elements.shareWithCoach?.checked===true,session=epoch;busy=true;error='';onRender();
      try{const result=await api(`/api/integrations/${provider}/connect`,{method:'POST',body:{consent:true,shareWithCoach}});if(session!==epoch||role!=='athlete')return;const url=safeDeviceAuthorizationUrl(provider,result.authorizationUrl);if(!url)throw Error('O servidor não retornou um endereço válido de autorização.');navigate(url);}
      catch(cause){if(session===epoch)error=cause?.message||'Não foi possível iniciar a conexão.';}
      finally{if(session===epoch){busy=false;onRender();}}
    });
    const details=panel.querySelector('.device-filter-details');details?.addEventListener('toggle',()=>{expanded=details.open===true;});
    const preferences=panel.querySelector('#device-preferences-form');
    preferences?.addEventListener('change',event=>{if(!usable())return;const control=event?.target?.name;try{collect(preferences);error='';}catch(cause){error=cause.message;}onRender();if(control)globalThis.document?.querySelector('#device-preferences-form')?.elements.namedItem(control)?.focus?.();});
    preferences?.addEventListener('submit',async event=>{
      event.preventDefault();if(!usable()||!data?.preferences)return;
      let document;try{document=clone(collect(preferences));for(const provider of Object.keys(PROVIDERS))if(modes[provider]&&!document.devices[provider].length)throw Error(`Selecione ao menos um dispositivo de ${providerName(provider)} ou desmarque a restrição.`);}catch(cause){error=cause.message;onRender();return;}
      const session=epoch;busy=true;error='';onRender();
      try{const result=await api('/api/integrations/preferences',{method:'PUT',body:{version:data.preferences.version,document}});if(session!==epoch||role!=='athlete')return;data={...data,preferences:result.preferences||result};adoptPreferences();notice='Escolhas salvas. Elas serão aplicadas às novas importações.';}
      catch(cause){if(session===epoch)error=cause?.status===409?'As escolhas foram alteradas em outro acesso. Atualize as conexões, confira suas escolhas e salve novamente.':cause?.message||'Não foi possível salvar as escolhas.';}
      finally{if(session===epoch){busy=false;onRender();}}
    });
    panel.addEventListener('click',async event=>{
      const button=event.target.closest('[data-device-action]');if(!button||button.disabled||!usable())return;
      const action=button.dataset.deviceAction,provider=button.dataset.provider,connection=current(provider);
      if(action==='refresh'){const session=epoch;await onChanged().catch(()=>{});if(session===epoch)await refresh();return;}
      if(action==='discard-preferences'){adoptPreferences();error='';onRender();return;}
      if(action==='cancel-disconnect'){confirming=null;onRender();return;}
      if(!['polar','garmin'].includes(provider)||!connection)return;
      if(action==='disconnect'&&(connection.connected||connection.status==='reauthorize')){confirming=provider;onRender();return;}
      if(action==='confirm-disconnect'&&confirming===provider){await mutate(`/api/integrations/${provider}`,{method:'DELETE'},'Conexão removida e dados importados excluídos.');return;}
      if(action==='sync'&&available(connection)&&connection.connected){if(dirty){error='Salve ou descarte suas escolhas de importação antes de buscar atividades.';onRender();return;}await mutate(`/api/integrations/${provider}/sync`,{method:'POST',body:{}},'Busca de atividades disponíveis solicitada. Atualize as conexões para acompanhar.');}
    });
  }
  return {refresh,render,bind,reset,setCallback,hasUnsavedPreferences:()=>dirty};
}
