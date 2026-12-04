const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MONTHS = [1,2,3,6];
const STATUS = {pending:'Na fila',running:'Buscando atividades',completed:'Busca concluída',failed:'Não concluído',cancelled:'Cancelado'};
const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
const dateTime = value => {
  if (!value) return 'Ainda não registrada';
  const date = new Date(value);
  return Number.isFinite(date.valueOf()) ? date.toLocaleString('pt-BR') : 'Ainda não registrada';
};
const monthsOptions = (withFuture = false) => `${withFuture ? '<option value="0">Somente novos treinos</option>' : ''}${MONTHS.map(month => `<option value="${month}">${month} ${month === 1 ? 'mês' : 'meses'}</option>`).join('')}`;
export function stravaCallbackNotice(value) {
  const notices={connected:'Conta Strava conectada. Confira abaixo a sincronização e a importação de histórico.',error:'A conexão não foi concluída. Confira as permissões no Strava e tente novamente.',denied:'Você não autorizou a conexão. Sua conta Cadencia continua disponível.',permissions:'As permissões necessárias não foram concedidas. Conecte novamente e permita a leitura das atividades.',history_pending:'Conta conectada. A importação inicial não pôde ser iniciada; solicite o período desejado em Importar histórico.'};
  return Object.hasOwn(notices,value) ? notices[value] : '';
}

export function stravaActivityLink(activity) {
  if (activity?.sourceProvider !== 'strava') return '';
  const id = typeof activity.externalId === 'string' ? activity.externalId : Number.isSafeInteger(activity.externalId) ? String(activity.externalId) : '';
  if (!/^[1-9]\d{0,24}$/.test(id)) return '';
  return `<a class="strava-source-link" href="https://www.strava.com/activities/${id}" target="_blank" rel="noopener noreferrer">View on Strava</a>`;
}
export function safeStravaAuthorizationUrl(value) {
  try {
    const url = new URL(value);
    if (url.origin !== 'https://www.strava.com' || url.pathname !== '/oauth/authorize' || url.username || url.password || url.hash) return null;
    return url.href;
  } catch {return null;}
}
export function renderStravaPanel(data, {role = null, loading = false, busy = false, error = '', notice = '', confirmingDisconnect = false} = {}) {
  if (role !== 'athlete') return '';
  const enabled = data?.enabled === true && data?.configured === true && data?.usageApproved === true && data?.ready !== false;
  const connected = data?.connected === true;
  const revocationPending = data?.remoteRevocationPending === true;
  const progress = data?.syncProgress;
  const jobs = Array.isArray(data?.jobs) ? data.jobs.filter(job => job.kind === 'history').slice(0,6) : [];
  const inactive = busy || loading;
  return `<section class="panel strava-panel" id="strava-panel" aria-label="Conexão com Strava" aria-busy="${inactive}"><div class="section-top"><div><p class="eyebrow">Minhas conexões</p><h2>Strava</h2></div><button class="btn small" type="button" data-strava-action="refresh" ${inactive ? 'disabled' : ''}>Atualizar status</button></div>${notice ? `<p class="notice info" role="status">${esc(notice)}</p>` : ''}${error ? `<p class="notice error" role="alert">${esc(error)}</p>` : ''}${loading && !data ? '<p role="status">Consultando a conexão…</p>' : !data ? '<p>Não foi possível consultar a conexão. Use Atualizar status para tentar novamente.</p>' : `
    ${connected ? `<div class="strava-status"><strong>Conta conectada</strong><span>${data.automaticSync ? 'Novos treinos serão sincronizados automaticamente.' : 'A sincronização automática está aguardando configuração ou reativação.'}</span></div><p class="subtle">Última sincronização: ${esc(dateTime(data.lastSyncAt))}.</p>` : `<p>Conecte sua própria conta para receber no Cadencia os treinos salvos no Strava.</p>${data.status === 'reauthorize' ? '<p class="notice info">Sua autorização precisa ser renovada. Conecte novamente para retomar a sincronização.</p>' : ''}`}
    ${data.lastError ? `<p class="notice error" role="status">${esc(data.lastError)}</p>` : ''}
    ${revocationPending ? '<p class="notice info">Os dados locais foram removidos. Aguarde a confirmação da desconexão no Strava antes de conectar novamente.</p>' : ''}
    ${!enabled ? `<p class="strava-unavailable">Integração ainda não habilitada nesta instalação. Solicite a configuração ao responsável pelo Cadencia.</p>` : !connected && revocationPending ? '' : !connected ? `<form id="strava-connect-form"><div class="field"><label for="strava-initial-months">Quais treinos trazer ao conectar?</label><select id="strava-initial-months" name="historyMonths" ${inactive ? 'disabled' : ''}>${monthsOptions(true)}</select></div><p>A autorização permite ler as atividades e os dados disponíveis de tempo, distância, ritmo, frequência cardíaca, potência e intervalos. O Cadencia não modifica nem publica atividades na sua conta Strava.</p><p class="footer-minor">Os dados recebidos pela API e os indicadores derivados ficam disponíveis somente para você. Para interromper a conexão e excluir esses dados, use Desconectar nesta tela.</p><label class="check-label strava-consent"><input type="checkbox" name="consent" required ${inactive ? 'disabled' : ''}>Autorizo a leitura e a transferência dos meus treinos para o Cadencia conforme estas informações.</label><button class="btn strava-connect" type="submit" ${inactive ? 'disabled' : ''}>Conectar ao Strava</button></form>` : `<form id="strava-history-form" class="strava-history-form"><div class="field"><label for="strava-history-months">Importar treinos anteriores</label><select id="strava-history-months" name="months" ${inactive ? 'disabled' : ''}>${monthsOptions()}</select></div><button class="btn" type="submit" ${inactive ? 'disabled' : ''}>Importar histórico</button></form><p class="footer-minor">A importação ocorre em segundo plano e pode aguardar a disponibilidade do Strava. Atividades já importadas são reconhecidas para evitar duplicação.</p>`}
    ${connected && progress ? `<p class="strava-progress" role="status">Sincronizações de atividades: ${count(progress.pending)} na fila · ${count(progress.running)} em andamento · ${count(progress.failed)} com falha.</p>` : ''}
    ${jobs.length ? `<div class="strava-jobs"><h3>Buscas de histórico recentes</h3><p class="footer-minor">Após a busca, cada atividade entra na fila de importação. Uma busca concluída ainda pode ter treinos aguardando transferência; atualize o status para acompanhar.</p><ul>${jobs.map(job => `<li><div><strong>${MONTHS.includes(job.months) ? `${job.months} ${job.months === 1 ? 'mês' : 'meses'}` : 'Histórico'}</strong><span>${esc(STATUS[job.status] || 'Em processamento')} · ${count(job.processed)} atividades encontradas</span>${job.lastError ? `<small>${esc(job.lastError)}</small>` : ''}</div>${job.status === 'failed' && enabled && MONTHS.includes(job.months) ? `<button class="btn small" type="button" data-strava-action="retry" data-months="${job.months}" ${inactive ? 'disabled' : ''}>Tentar novamente</button>` : ''}</li>`).join('')}</ul></div>` : ''}
    ${connected || data.status === 'reauthorize' ? confirmingDisconnect ? `<div class="strava-disconnect-confirm" role="group" aria-label="Confirmar desconexão"><p><strong>Desconectar e excluir os dados importados do Strava?</strong></p><p>Isso interrompe novos recebimentos e exclui do Cadencia as atividades importadas pela conexão e os indicadores derivados delas. As atividades no Strava, seus planos e os registros manuais permanecem.</p><div class="button-group"><button class="btn danger" type="button" data-strava-action="confirm-disconnect" ${inactive ? 'disabled' : ''}>Desconectar e excluir</button><button class="btn" type="button" data-strava-action="cancel-disconnect" ${inactive ? 'disabled' : ''}>Cancelar</button></div></div>` : `<button class="btn small" type="button" data-strava-action="disconnect" ${inactive ? 'disabled' : ''}>Desconectar</button>` : ''}
  `}</section>`;
}
export function createStravaUI({api, canImport = () => true, onRender = () => {}, onChanged = async () => {}, navigate = url => globalThis.location.assign(url)}) {
  let data = null, role = null, loading = false, busy = false, error = '', notice = '', confirmingDisconnect = false, generation = 0;
  function reset() {generation++;data=null;role=null;loading=false;busy=false;error='';notice='';confirmingDisconnect=false;}
  function setCallback(value) {notice=stravaCallbackNotice(value);}
  async function refresh({render=true,role:nextRole=role}={}) {
    if (nextRole !== 'athlete') {reset();return false;}
    role=nextRole;const ticket=++generation;loading=true;error='';
    if(render)onRender();
    try {const result=await api('/api/integrations/strava');if(ticket!==generation||role!=='athlete')return false;data=result;return true;}
    catch(cause){if(ticket===generation)error=cause?.message||'Não foi possível consultar o Strava.';return false;}
    finally {if(ticket===generation){loading=false;if(render)onRender();}}
  }
  function render(){return renderStravaPanel(data,{role,loading,busy,error,notice,confirmingDisconnect});}
  function ready(){return role==='athlete'&&!busy&&!loading&&data?.configured===true&&data?.enabled===true&&data?.usageApproved===true&&data?.ready!==false;}
  async function changed(ticket) {if(ticket!==generation||role!=='athlete')return;try{await onChanged();}catch{if(ticket===generation)notice+=' Atualize o painel para conferir as atividades.';}}
  async function importHistory(months) {
    if(!ready()||!data.connected)return;
    if(!canImport()){error='Salve ou descarte suas escolhas de importação antes de importar do Strava.';onRender();return;}
    if(!MONTHS.includes(months)){error='Escolha 1, 2, 3 ou 6 meses.';onRender();return;}
    const ticket=++generation;busy=true;error='';onRender();
    try {await api('/api/integrations/strava/history',{method:'POST',body:{months}});if(ticket!==generation)return;notice='Importação solicitada. Use Atualizar status para acompanhar.';await changed(ticket);if(ticket===generation)await refresh({render:false});}
    catch(cause){if(ticket===generation)error=cause?.message||'Não foi possível solicitar o histórico.';}
    finally {if(role==='athlete'&&(ticket===generation||ticket+1===generation)){busy=false;onRender();}}
  }
  function bind(root) {
    const panel=root.querySelector('#strava-panel');if(!panel||role!=='athlete')return;
    panel.querySelector('#strava-connect-form')?.addEventListener('submit',async event=>{
      event.preventDefault();if(!ready()||data.connected||data.remoteRevocationPending)return;
      if(!canImport()){error='Salve ou descarte suas escolhas de importação antes de conectar o Strava.';onRender();return;}
      const form=event.currentTarget,months=Number(form.elements.historyMonths.value);
      if(![0,...MONTHS].includes(months)||form.elements.historyMonths.value===''){error='Escolha somente novos treinos ou um período de 1, 2, 3 ou 6 meses.';onRender();return;}
      if(!form.elements.consent.checked){error='Confirme sua autorização antes de conectar.';onRender();return;}
      const ticket=++generation;busy=true;error='';onRender();
      try {const result=await api('/api/integrations/strava/connect',{method:'POST',body:{consent:true,historyMonths:months}});if(ticket!==generation||role!=='athlete')return;const url=safeStravaAuthorizationUrl(result.authorizationUrl);if(!url)throw Error('O servidor não retornou um endereço válido de autorização do Strava.');navigate(url);}
      catch(cause){if(ticket===generation)error=cause?.message||'Não foi possível iniciar a conexão.';}
      finally{if(ticket===generation){busy=false;onRender();}}
    });
    panel.querySelector('#strava-history-form')?.addEventListener('submit',event=>{event.preventDefault();return importHistory(Number(event.currentTarget.elements.months.value));});
    panel.addEventListener('click',async event=>{
      const button=event.target.closest('[data-strava-action]');if(!button||button.disabled||busy||loading||role!=='athlete')return;
      const action=button.dataset.stravaAction;
      if(action==='refresh'){const ticket=generation;await onChanged().catch(()=>{});if(ticket===generation)await refresh();return;}
      if(action==='retry'){await importHistory(Number(button.dataset.months));return;}
      if(action==='disconnect'){confirmingDisconnect=true;onRender();return;}
      if(action==='cancel-disconnect'){confirmingDisconnect=false;onRender();return;}
      if(action==='confirm-disconnect'&&confirmingDisconnect){
        const ticket=++generation;busy=true;error='';onRender();
        try {const result=await api('/api/integrations/strava',{method:'DELETE'});if(ticket!==generation)return;confirmingDisconnect=false;notice=result.message||'Conexão removida e dados importados do Strava excluídos do Cadencia.';data={...data,connected:false,status:'disconnected',automaticSync:false,jobs:[],syncProgress:null,remoteRevocationPending:result.remoteRevocationPending===true};await changed(ticket);if(ticket===generation)await refresh({render:false});}
        catch(cause){if(ticket===generation)error=cause?.message||'Não foi possível concluir a desconexão.';}
        finally {if(role==='athlete'&&(ticket===generation||ticket+1===generation)){busy=false;onRender();}}
      }
    });
  }
  return {refresh,render,bind,reset,setCallback};
}
