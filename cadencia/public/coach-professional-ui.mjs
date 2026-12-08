import { COACH_REGIONS, COACH_SPECIALTIES, COACH_DOCUMENT_LIMIT, COACH_CERTIFICATE_LIMIT, CREF_LOOKUP } from './coach-credentials.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const states = {draft:'Ficha em preparação',pending:'Em revisão',changes_requested:'Ajustes solicitados',verified:'Verificado'};
const requests = {pending:'Pendente',accepted:'Aceita',declined:'Recusada',cancelled:'Cancelada'};
const labels = {regular:'Regularidade confirmada',not_found:'Registro não localizado',mismatch:'Dados divergentes',irregular:'Registro irregular',unavailable:'Consulta indisponível'};
const option = (value,label,current)=>`<option value="${esc(value)}" ${value===current?'selected':''}>${esc(label)}</option>`;
const regions = (current,blank)=>option('',blank,current)+COACH_REGIONS.map(region=>option(region,region,current)).join('');
const heading = (title,action='')=>`<header class="page-heading"><h1>${title}</h1>${action}</header>`;
const action = (key,label,extra='')=>`<button class="btn" type="button" data-professional-action="${key}" ${extra}>${label}</button>`;
const checkbox = (name,label,checked=false,value='1')=>`<label class="check-label"><input type="checkbox" name="${name}" value="${esc(value)}" ${checked?'checked':''}> ${esc(label)}</label>`;
const shortDate = value=>value?new Date(value).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'}):'—';

function documents(profile,{review=false}={}) {
  const base = review ? `/api/coach-professional-review/${encodeURIComponent(profile.id)}` : '/api/coach-professional';
  return (profile.documents||[]).map(doc=>`<li><a href="${base}/documents/${encodeURIComponent(doc.id)}" download>${esc(doc.title)}</a><span>${doc.reviewStatus==='reviewed'?'Conferido':doc.reviewStatus==='not_verified'?'Sem confirmação':'Recebido'}</span>${!review&&doc.kind==='certificate'?action('remove-doc','Excluir',`data-id="${esc(doc.id)}"`):''}</li>`).join('');
}

function profileMarkup(profile,automated,draft) {
  const data = {...profile,...draft};
  const statuses = profile ? `<p class="professional-status"><strong>${states[data.status]}</strong>${data.verifiedAt?` · ${shortDate(data.verifiedAt)}`:''}</p>` : '<p>Preencha a ficha e envie o diploma para solicitar a verificação.</p>';
  const notes = data.reviewNote ? `<p class="notice info">${esc(data.reviewNote)}</p>` : '';
  const cref = data.cref ? `<p>Consulta do CREF · ${labels[data.cref.result]||'Aguardando revisão'} em ${shortDate(data.cref.checkedAt)}.</p>` : '';
  const diploma = data.documents?.some(doc=>doc.kind==='diploma');
  return `${heading('Cadastro profissional',action('refresh','Atualizar situação'))}<section class="panel professional-panel" aria-label="Ficha profissional">${statuses}${notes}${cref}
    <form data-professional-form="profile" class="professional-form">
      <div class="form-grid"><label class="field">Número do CREF<input name="registration" required maxlength="35" placeholder="000000-G" value="${esc(data.registration)}"></label>
      <label class="field">UF do CREF<select name="region" required>${regions(data.region,'Selecione')}</select></label>
      <label class="field">Cidade de atendimento<input name="city" required maxlength="100" value="${esc(data.city)}"></label></div>
      <fieldset><legend>Modalidades de atuação</legend><div class="professional-checks">${Object.entries(COACH_SPECIALTIES).map(([value,label])=>checkbox('specialties',label,data.specialties?.includes(value),value)).join('')}</div></fieldset>
      <label class="field">Currículo e qualificações<textarea name="curriculum" rows="5" required maxlength="3000" placeholder="Formação, experiência e certificações">${esc(data.curriculum)}</textarea></label>
      ${checkbox('remote','Atendo online',data.remote)}${checkbox('listed','Quero aparecer na busca de atletas assim que estiver verificado',profile?data.listed:true)}
      <button class="btn primary" type="submit">Salvar ficha</button>
    </form></section>
    ${profile?`<section class="panel professional-panel" aria-label="Comprovação profissional"><h2>Diploma e certificações</h2><p class="subtle">Diploma obrigatório. Os arquivos são privados e ficam disponíveis para você e para a equipe de revisão. PDF, PNG ou JPEG, até 4 MB cada.</p>
    <ul class="professional-list">${documents(data)}</ul><form data-professional-form="diploma" class="professional-upload"><label class="field">Cópia do diploma<input name="file" type="file" accept="application/pdf,image/png,image/jpeg" required></label><button class="btn" type="submit">${diploma?'Substituir diploma':'Enviar diploma'}</button></form>
    ${data.documents.filter(doc=>doc.kind==='certificate').length<COACH_CERTIFICATE_LIMIT?`<form data-professional-form="certificate" class="professional-upload"><label class="field">Nome da certificação<input name="title" maxlength="120" required></label><label class="field">Comprovação opcional<input name="file" type="file" accept="application/pdf,image/png,image/jpeg" required></label><button class="btn" type="submit">Enviar certificação</button></form>`:''}
    ${data.status==='draft'||data.status==='changes_requested'?`<p class="subtle">${automated?'O sistema consulta a regularidade do CREF ao enviar. O diploma segue para conferência.':'O registro será conferido na consulta oficial do conselho pela equipe de revisão.'}</p>${action('submit','Enviar para verificação',diploma?'':'disabled')}`:automated&&data.status==='pending'&&data.cref?.result!=='regular'?action('submit','Consultar CREF novamente'):''}</section>`:''}`;
}

function renderRequests(data,coach) {
  const items = data?.requests??[];
  return `${heading('Solicitações de vínculo',action('refresh','Atualizar'))}<section class="panel professional-panel">${items.length?`<ul class="professional-list">${items.map(item=>`<li><div><strong>${esc(item.name)}</strong><div class="subtle">${requests[item.status]||''} · ${shortDate(item.requestedAt)}</div></div>${item.status==='pending'?`<div class="button-group">${coach?action('accepted','Aceitar',`data-id="${esc(item.id)}"`)+action('declined','Recusar',`data-id="${esc(item.id)}"`):action('cancelled','Cancelar',`data-id="${esc(item.id)}"`)}</div>`:''}</li>`).join('')}</ul>`:'<p>Nenhuma solicitação de vínculo.</p>'}</section>`;
}

function renderDirectory(data,filters,account) {
  const coaches = data?.coaches??[];
  const linked = !!account?.coachId, proofRequired = !linked && account?.emailVerified === false;
  return `${heading('Buscar treinador',action('requests','Minhas solicitações'))}<section class="panel professional-panel"><form class="professional-search" data-professional-form="search"><label class="field">Nome, cidade ou formação<input name="q" type="search" maxlength="80" value="${esc(filters.q)}"></label><label class="field">Modalidade<select name="sport">${option('','Todas',filters.sport)}${Object.entries(COACH_SPECIALTIES).map(([value,label])=>option(value,label,filters.sport)).join('')}</select></label><label class="field">UF<select name="region">${regions(filters.region,'Todas')}</select></label>${checkbox('remote','Atendimento online',filters.remote==='true')}<button class="btn primary" type="submit">Buscar</button></form></section>
  ${proofRequired?'<div class="notice info">Confirme seu e-mail para solicitar vínculo. <button class="btn small" type="button" data-action="email-verification-request">Enviar link de confirmação</button></div>':''}<div class="professional-results">${coaches.map(coach=>`<article class="panel professional-panel"><h2>${esc(coach.name)}</h2><p class="subtle">${esc(coach.city)} · ${esc(coach.region)}${coach.remote?' · Atendimento online':''}</p>
    <p class="professional-status">CREF ${esc(coach.registration)}/${esc(coach.region)} · verificado em ${shortDate(coach.verifiedAt)}</p><p>${coach.specialties.map(value=>esc(COACH_SPECIALTIES[value])).join(' · ')}</p>
    <details><summary>Ver currículo</summary><p class="professional-curriculum">${esc(coach.curriculum)}</p>${coach.certificates?.length?`<h3>Certificações conferidas</h3><ul>${coach.certificates.map(value=>`<li>${esc(value)}</li>`).join('')}</ul>`:''}</details>
    ${linked||proofRequired?'':data.requested?.includes(coach.id)?'<p class="subtle">Solicitação enviada</p>':action('contact','Solicitar vínculo',`data-id="${esc(coach.id)}"`)}</article>`).join('')||'<p class="panel empty-state">Nenhum treinador verificado corresponde aos filtros.</p>'}</div>
    ${data?.hasMore||filters.page>1?`<div class="button-group">${action('prev','Anterior',filters.page<=1?'disabled':'')}${action('next','Próxima',data?.hasMore?'':'disabled')}</div>`:''}`;
}

function renderReview(data,selected) {
  if (!selected) return `${heading('Revisão profissional',action('refresh','Atualizar'))}<section class="panel professional-panel">${data?.reviews?.length?`<ul class="professional-list">${data.reviews.map(item=>`<li><span>${esc(item.name)} · ${states[item.status]}</span>${action('inspect','Conferir',`data-id="${esc(item.id)}"`)}</li>`).join('')}</ul>`:'<p>Nenhuma ficha na fila de revisão.</p>'}</section>`;
  return `${heading('Conferir ficha',action('back-review','Voltar à fila'))}<section class="panel professional-panel"><h2>${esc(selected.name)}</h2><p>CREF ${esc(selected.registration)}/${esc(selected.region)} · ${esc(selected.city)}</p><p class="professional-curriculum">${esc(selected.curriculum)}</p><p><a href="${CREF_LOOKUP}" target="_blank" rel="noopener noreferrer">Consultar no CONFEF</a></p>
    ${selected.cref?`<p>${labels[selected.cref.result]||''} · ${shortDate(selected.cref.checkedAt)}</p>`:''}<ul class="professional-list">${documents(selected,{review:true})}</ul>
    <form data-professional-form="review" class="professional-form">${checkbox('crefReviewed','Conferi nome, número, UF e situação regular na fonte oficial')}${checkbox('diplomaReviewed','Conferi a cópia do diploma',selected.documents.some(doc=>doc.kind==='diploma'&&doc.reviewStatus==='reviewed'))}
    ${selected.documents.some(doc=>doc.kind==='certificate')?`<fieldset><legend>Certificações conferidas</legend>${selected.documents.filter(doc=>doc.kind==='certificate').map(doc=>checkbox('certificates',doc.title,doc.reviewStatus==='reviewed',doc.id)).join('')}</fieldset>`:''}
    <label class="field">Observação de revisão<textarea name="note" rows="3" maxlength="1000"></textarea></label><div class="button-group"><button class="btn primary" type="submit" name="decision" value="verify">Confirmar verificação</button><button class="btn" type="submit" name="decision" value="request_changes">Solicitar ajustes</button></div></form></section>`;
}

export function createCoachProfessionalUI({ api,upload,getIdentity,onIdentityChanged=async()=>{},onRender=()=>{} }) {
  const defaultFilters = () => ({q:'',sport:'',region:'',remote:'',page:1});
  let mode = 'profile', filters = defaultFilters(), data = null, selected = null;
  let pending = false, error = '', notice = '', sequence = 0, profileDraft = null;
  const profilePath = '/api/coach-professional', reviewPath = '/api/coach-professional-review', directoryPath = '/api/coach-directory';

  function reset({keepFilters=false}={}) {
    if(!keepFilters)filters=defaultFilters();
    data=null; selected=null; pending=false; error=''; notice=''; profileDraft=null; sequence++;
  }

  async function run(action,success='') {
    if (pending) return;
    const ticket = ++sequence;
    pending = true; error = ''; notice = ''; onRender();
    try { await action(ticket); if (ticket===sequence) notice = success; }
    catch(cause) { if (ticket===sequence) error = cause?.message || 'Não foi possível concluir.'; }
    finally { if (ticket===sequence) { pending=false; onRender(); } }
  }

  async function load(ticket) {
    const target = mode;
    let result;
    if (target==='profile') result = await api(profilePath);
    if (target==='review') result = await api(reviewPath);
    if (target==='requests') result = await api(`${directoryPath}/requests`);
    if (target==='directory') {
      const params = new URLSearchParams(Object.entries(filters).filter(([,value])=>value));
      const [page,list] = await Promise.all([api(`${directoryPath}?${params}`),api(`${directoryPath}/requests`)]);
      result = {...page,requested:list.requests.filter(item=>item.status==='pending').map(item=>item.coachId)};
    }
    if (ticket===sequence) data = result;
  }

  async function open(target) { reset({keepFilters:true}); mode=target; await run(load); }

  function render() {
    const content = mode==='profile'?profileMarkup(data?.profile,data?.automated,profileDraft):mode==='directory'?renderDirectory(data,filters,getIdentity()):mode==='requests'?renderRequests(data,getIdentity()?.role==='coach'):renderReview(data,selected);
    return `<div data-coach-professional aria-busy="${pending}">${error?`<p class="notice error" role="alert">${esc(error)}</p>`:''}${notice?`<p class="notice info" role="status">${esc(notice)}</p>`:''}${pending?'<p role="status">Carregando…</p>':''}<div ${pending?'inert':''}>${content}</div></div>`;
  }

  function bind(root) {
    const panel = root.querySelector('[data-coach-professional]');
    if (!panel) return;
    panel.addEventListener('submit',event=>{
      const form = event.target;
      const kind = form.dataset.professionalForm;
      if (!kind) return;
      event.preventDefault();
      if (pending) return;
      const fields = new FormData(form);
      if (kind==='search') {
        filters={q:fields.get('q'),sport:fields.get('sport'),region:fields.get('region'),remote:fields.has('remote')?'true':'',page:1};
        void run(load);
      } else if (kind==='profile') {
        const body = {registration:fields.get('registration'),region:fields.get('region'),city:fields.get('city'),curriculum:fields.get('curriculum'),specialties:fields.getAll('specialties'),remote:fields.has('remote'),listed:fields.has('listed'),version:data?.profile?.version??0};
        profileDraft=body;
        void run(async ticket=>{const result=await api(profilePath,{method:'PUT',body});if(ticket===sequence){data=result;profileDraft=null;await onIdentityChanged();}},'Ficha salva.');
      } else if (kind==='review') {
        const body={decision:event.submitter?.value,version:selected.version,diplomaReviewed:fields.has('diplomaReviewed'),crefReviewed:fields.has('crefReviewed'),note:fields.get('note'),certificates:fields.getAll('certificates')};
        void run(async ticket=>{const result=await api(`${reviewPath}/${encodeURIComponent(selected.id)}`,{method:'PUT',body});if(ticket===sequence)selected=result.profile;await onIdentityChanged();},'Revisão registrada.');
      } else {
        const file=fields.get('file');
        if (!file?.size || file.size>COACH_DOCUMENT_LIMIT) { error='Envie um PDF, PNG ou JPEG de até 4 MB.'; onRender(); return; }
        const params=new URLSearchParams({id:crypto.randomUUID()});
        if(kind==='certificate')params.set('title',fields.get('title'));
        void run(async ticket=>{const result=await upload(`${profilePath}/documents/${kind}?${params}`,file,data.profile.version);if(ticket===sequence){data=result;await onIdentityChanged();}},'Documento recebido.');
      }
    });
    panel.addEventListener('click',event=>{
      const button=event.target.closest('[data-professional-action]');
      if(!button||button.disabled||pending)return;
      const {professionalAction:key,id}=button.dataset;
      if(key==='requests') { void open('requests'); return; }
      if(key==='refresh') { void run(async ticket=>{await load(ticket);await onIdentityChanged();}); return; }
      if(key==='back-review') { selected=null;void run(load);return; }
      if(key==='inspect') { void run(async ticket=>{const result=await api(`${reviewPath}/${encodeURIComponent(id)}`);if(ticket===sequence)selected=result.profile;});return; }
      if(key==='prev'||key==='next') { filters.page+=key==='next'?1:-1;void run(load);return; }
      if(key==='submit') { void run(async ticket=>{const result=await api(`${profilePath}/submit`,{method:'POST',body:{version:data.profile.version}});if(ticket===sequence)data=result;},'Ficha encaminhada para revisão.');return; }
      if(key==='remove-doc') {
        if(!globalThis.confirm('Excluir esta comprovação de certificação?'))return;
        void run(async ticket=>{const result=await api(`${profilePath}/documents/${encodeURIComponent(id)}`,{method:'DELETE',body:{version:data.profile.version}});if(ticket===sequence)data=result;},'Comprovação excluída.');return;
      }
      if(key==='contact') { void run(async ticket=>{await api(`${directoryPath}/requests`,{method:'POST',body:{coachId:id}});await load(ticket);},'Solicitação enviada.');return; }
      if(Object.hasOwn(requests,key)) void run(async ticket=>{await api(`${directoryPath}/requests/${encodeURIComponent(id)}`,{method:'PUT',body:{decision:key}});await load(ticket);await onIdentityChanged({connections:true});},'Solicitação atualizada.');
    });
  }
  return { open,render,bind,reset };
}
