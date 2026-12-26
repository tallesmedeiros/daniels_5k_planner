import {PHASES, SWIM_STROKES, validatePlan, validateSession, sessionTotals, isRestorablePlan, isStrengthAllocation} from './validation.mjs';
import {SESSION_TYPES, LEVELS, decorateCatalog} from './catalog.mjs';
import {CYCLING_LTHR_RANGE, CYCLING_TEMPLATES, materializeCyclingSession} from './cycling-catalog.mjs';
import {createProfileUI} from './profile-ui.mjs';
import {createRunnerProfileUI} from './runner-profile-ui.mjs';
import {createLoadUI,loadMethodLabel} from './load-ui.mjs';
import {createExecutionUI} from './execution-ui.mjs';
import {createAdherenceUI} from './adherence-ui.mjs';
import {createAthleteToday,pickCalendarPlanId,planPositionForDate} from './athlete-today.mjs';
import {createStravaUI} from './strava-ui.mjs';
import {createDeviceIntegrationsUI} from './device-integrations-ui.mjs';
import { createIntervalsUI } from './intervals-ui.mjs';
import {availabilityForDate,availabilityMarkup,availabilityLegendMarkup} from './availability.mjs';
import {renderPlanActions,createPlanManagementUI} from './plan-management-ui.mjs';
import {renderProfileAvatar,createAppearancePicker} from './profile-appearance.mjs';
import {createFitnessWorkflowUI,renderFitnessCalendarTests} from './fitness-workflow-ui.mjs';
import {METRIC_INFO} from './fitness.mjs';
import {createWeekPlannerUI} from './week-planner-ui.mjs';
import {moveCalendarSession,copyCalendarSession,pasteCalendarSession} from './calendar-operations.mjs';
import {createCalendarInteractions} from './calendar-interactions.mjs';
import {createRealizedCalendarUI} from './realized-calendar.mjs';
import {createReadinessUI,renderReadinessNotice} from './readiness-ui.mjs';
import {shiftTrainingDay,summarizeActivityWeeks} from './training-review.mjs';
import {createCoachProfessionalUI} from './coach-professional-ui.mjs';
import {createPlanLibraryUI} from './plan-library-ui.mjs';
import {createMailboxUI} from './mailbox-ui.mjs';
import {createAthleteContextLoader} from './athlete-context.mjs';
import {createTrainingZonesUI,renderZonePicker,resolveZoneSelection,keepBlockZoneSnapshot} from './training-zones-ui.mjs';
import {createSessionGeneratorUI} from './session-generator-ui.mjs';
import {sortSessions,enduranceCount,applyCombination,removeScheduledSession,moveScheduledSession,dissolveCombination} from './schedule.mjs';

const ICONS={mail:'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1Zm-1 2 9 6 9-6',calendar:'M8 2v4m8-4v4M3 9h18M5 4h14a2 2 0 0 1 2 2v14H3V6a2 2 0 0 1 2-2ZM7 13h2m4 0h2m-8 4h2m4 0h2',library:'M4 4h4v16H4zM10 4h4v16h-4zM17 4l4 1-3 15-4-1z',user:'M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21v-2a8 8 0 0 1 16 0v2',help:'M9 9a3 3 0 1 1 5 2c-2 1-2 2-2 3m0 3h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',check:'m5 12 4 4L19 6',edit:'m15 4 5 5M3 21l5-1L21 7l-5-5L3 15v6Z',plus:'M12 5v14M5 12h14',chevron:'m9 5 7 7-7 7',left:'m15 5-7 7 7 7',down:'m5 9 7 7 7-7',close:'m6 6 12 12M6 18 18 6',run:'m14 4 1 .01M14 8l-4 3-3-1m7-2 2 5 4 1m-8-4-2 6-5 4m7-7 4 3 1 5',bike:'M6 16a4 4 0 1 1-8 0 4 4 0 0 1 8 0Zm18 0a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM2 16l6-8 4 8H2m10 0 5-11h3M6 6h5m6-1 3 11',leaf:'M20 3c0 13-3 17-9 17a7 7 0 0 1-7-7C4 7 8 3 20 3ZM4 20 15 9',eye:'M2 12c5-9 15-9 20 0-5 9-15 9-20 0ZM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0',clock:'M12 7v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',search:'M15 15l6 6M17 9A8 8 0 1 1 1 9a8 8 0 0 1 16 0',trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',shield:'M12 2 3 6v6c0 5 9 10 9 10s9-5 9-10V6l-9-4Zm-4 10 3 3 5-6',layers:'m12 3 10 5-10 5L2 8l10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',info:'M12 11v6m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',warning:'M12 3 1 21h22L12 3Zm0 6v5m0 3h.01',save:'M4 3h13l4 4v14H3V3h1ZM7 3v6h9V3M7 21v-8h10v8',undo:'M4 8h9a7 7 0 0 1 0 14M4 8l5-5M4 8l5 5'};
const icon=(name)=>`<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${ICONS[name]||ICONS.calendar}"/></svg>`;
const esc=(s)=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clone=(o)=>JSON.parse(JSON.stringify(o));
const uid=()=>crypto.randomUUID();
const names={Base:'Base aeróbica',EarlyQ:'Introdução à qualidade',Threshold:'Limiar',Interval:'Intervalados',Repetition:'Repetições',RS:'Específico',Taper:'Polimento'};
const shortNames={Base:'Base',EarlyQ:'Qualidade',Threshold:'Limiar',Interval:'Intervalados',Repetition:'Repetições',RS:'Específico',Taper:'Polimento'};
const colors={Base:['#548875','#edf4ee'],EarlyQ:['#51829c','#edf3f6'],Threshold:['#9b6a32','#f8f1e6'],Interval:['#7064a2','#f0edf7'],Repetition:['#a35b85','#f6edf3'],RS:['#426ea7','#ebf0f8'],Taper:['#668247','#edf2e5']};
const stylePhase=p=>`--phase:${colors[p]?.[0]||'#548875'};--tint:${colors[p]?.[1]||'#edf4ee'}`;
const DAYS=['Seg','Ter','Qua','Qui','Sex','Sáb','Dom'];
const SPORT_NAMES={run:'Corrida',bike:'Bicicleta',swim: 'Natação', strength:'Musculação',other:'Outra atividade'};
const LIBRARY_SPORTS={...SPORT_NAMES,bike:'Ciclismo'};
const CYCLING_TYPES={easy:'Leves e recuperação',long:'Longos',tempo:'Tempo e limiar',interval:'VO₂máx e anaeróbio',fartlek:'Ritmo variável',repetition:'Sprints e neuromuscular'};
const CYCLING_TARGET_LABELS={PSE:'Percepção subjetiva de esforço (PSE)',FTP:'Percentual do FTP',CP:'Percentual da potência crítica (CP)',FC:'Frequência cardíaca (FC)'};
const sportIcon=s=>s==='swim'?'<span aria-hidden="true">🏊</span>':icon(s==='bike'?'bike':s==='run'?'run':'layers');
const hasExecutions=()=>!!currentPlan&&(currentPlan.hasPublished||currentPlan.hasExecutionHistory);
let pendingTime='',combinationDraft=null;

let identity=null,csrfToken='',smtpConfigured=false,athletes=[],planList=[],connections={pending:[],issued:[]},dashboard={alerts:[]};
let currentPlan=null,state=null,currentProfile=null,personalSessions=[],dirty=false,localRevision=0,networkBusy=false;
let fitnessTests=[],libraryAthleteId=null,athleteContext=null;
const zoneProfilesByAthlete=new Map();
let library=[],libraryById={},view='home',selectedWeek=1,selectedId=null,calendarMode='week',monthDate=null;
let calendarLayer='both',readinessAthlete=null,readinessReview=[],readinessRevision=0,readinessLoading=false;
let libraryType='',librarySport='',libraryLevel='',librarySearch='',libraryScope='all',libraryLimit=24;
let pendingPlan=null,pendingSession=null,editingId=null,addTargetDay=null,editingPersonalId=null;
let dialogOrigin=null,editDirty=false,toastTimer,undoAction=null,savedLabel='Sem alterações',authMode='login',authNotice='';
let mailboxUnread=0,mailboxStatusRevision=0,mailboxTimer;
let loadCache=new Map(),loadingLoads=new Set();
const query=new URLSearchParams(location.search);let invitationToken=query.get('invite'),resetToken=query.get('reset'),emailConfirmationToken=query.get('verify-email'),stravaReturn=query.get('strava'),deviceReturn=query.get('integration'),deviceResult=query.get('result');
const app=document.querySelector('#app'),dialog=document.querySelector('#dialog');
const coachLocked=()=>identity?.role==='coach'&&identity.professionalRequired&&identity.professionalStatus!=='verified';
const canPlan=()=>!!identity&&!coachLocked()&&(identity.role==='coach'||!identity.coachId);
const currentAthleteId=()=>currentPlan?.athleteId||(identity?.role==='athlete'?identity.id:view==='library'?libraryAthleteId:null);
const hasAthleteContext=()=>!!athleteContext&&athleteContext.athleteId===currentAthleteId()&&athleteContext.actorId===identity?.id;
const canEditPlan=()=>canPlan()&&!!currentPlan&&currentPlan.canEdit!==false&&(identity.role==='coach'||currentPlan.athleteId===identity.id);
const canEditSessionLibrary=()=>hasAthleteContext()&&(canEditPlan()||(!currentPlan&&view==='library'&&canPlan()));
const phaseBadge=p=>`<span class="phase-label" style="${stylePhase(p)}">${esc(names[p]||p)}</span>`;
const modalHead=(title,sub)=>`<header class="dialog-head"><div><h2 id="dialog-title">${title}</h2><p class="subtle">${sub}</p></div><button class="icon-btn" data-action="close" aria-label="Fechar janela">${icon('close')}</button></header>`;
const fmt=n=>Number(n).toLocaleString('pt-BR',{maximumFractionDigits:2});
const amount=(v,u)=>`${fmt(v)} ${u}`;
const formatDate=(d,opts={day:'2-digit',month:'short'})=>d.toLocaleDateString('pt-BR',{...opts,timeZone:'UTC'}).replaceAll('.','');
function dateAt(week,day=1,plan=state){const d=new Date(plan.start+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+(week-1)*7+day-1);return d;}
const dayName=(w,d)=>DAYS[(dateAt(w,d).getUTCDay()+6)%7];
const weekRange=w=>`${formatDate(dateAt(w))} – ${formatDate(dateAt(w,7))}`;
function phaseAt(week,plan=state){if(plan.weekPhases?.[week])return plan.weekPhases[week];let end=0;for(const b of plan.mesocycles){end+=Number(b.weeks);if(week<=end)return b.phase;}return 'Base';}
function initial(athlete){const now=new Date();const start=new Date(now.getTime()-now.getTimezoneOffset()*60000).toISOString().slice(0,10);return {schema:1,name:'Novo planejamento',athlete:athlete.name,start,totalWeeks:8,frequency:3,mesocycles:[{id:uid(),phase:'Base',weeks:8}],weekPhases:{},schedule:Object.fromEntries(Array.from({length:8},(_,i)=>[i+1,[]])),completed:false};}
function persist(){state.completed=false;dirty=true;localRevision++;loadCache.clear();savedLabel='Alterações não salvas';}
function toast(message,undo=null){clearTimeout(toastTimer);const scope=currentPlan?.id,revision=localRevision,version=currentPlan?.version;undoAction=undo;const el=document.querySelector('#toast');el.innerHTML=`<span>${esc(message)}</span>${undo?'<button id="toast-undo">Desfazer</button>':''}`;el.classList.add('show');if(undo)el.querySelector('button').onclick=()=>{if(networkBusy)return;if(scope===currentPlan?.id&&version===currentPlan?.version&&revision===localRevision)undoAction?.();undoAction=null;el.classList.remove('show');};toastTimer=setTimeout(()=>el.classList.remove('show'),undo?12000:6000);}
function openDialog(html){
  const wasOpen=dialog.open,active=document.activeElement,scroll=dialog.scrollTop;
  const focusName=wasOpen&&dialog.contains(active)?active.name:null;
  if(!wasOpen)dialogOrigin=active;
  dialog.innerHTML=html;
  const release=dialog.querySelector('[data-review-release]');if(release)release.onchange=()=>review(Number(release.value));
  if(!wasOpen)dialog.showModal();
  const restored=focusName?[...dialog.querySelectorAll('[name]')].find(el=>el.name===focusName):null;
  const target=restored||dialog.querySelector('input:not([type=hidden]),select,textarea')||dialog.querySelector('button');
  const applyFocus=()=>{
    target?.focus({preventScroll:!!restored});
    dialog.scrollTop=restored?scroll:0;
  };
  if(!dialog.inert){applyFocus();return;}
  // Network handlers may render the dialog just before unlocking it.
  const content=dialog.firstElementChild,openingFocus=document.activeElement;
  requestAnimationFrame(()=>{
    if(dialog.open&&!dialog.inert&&dialog.firstElementChild===content&&document.activeElement===openingFocus)applyFocus();
  });
}
function closeDialog(){editDirty=false;dialog.close();dialog.innerHTML='';pendingPlan=null;pendingSession=null;editingPersonalId=null;dialogOrigin?.focus?.();dialogOrigin=null;}
function requestClose(){if(networkBusy||dialog.getAttribute('aria-busy')==='true')return;if(editDirty&&!confirm('Descartar os ajustes ainda não aplicados nesta janela?'))return;closeDialog();}
dialog.addEventListener('cancel',e=>{e.preventDefault();requestClose();});
dialog.addEventListener('input',e=>{if(e.target.closest('form'))editDirty=true;});
dialog.addEventListener('change',e=>{if(e.target.closest('form'))editDirty=true;});
function setBusy(v){networkBusy=v;app.inert=v;dialog.inert=v;document.querySelector('#toast').inert=v;document.body.classList.toggle('network-busy',v);document.body.setAttribute('aria-busy',String(v));}
function errorMessage(error){return error?.message||'Não foi possível concluir a operação.';}
function canLeaveDraft(){return !dirty||confirm('Há alterações não salvas. Deseja descartá-las? Cancele para salvar ou exportar antes.');}
async function api(path,{method='GET',body}={}){const headers={Accept:'application/json'};if(body!==undefined)headers['Content-Type']='application/json';if(csrfToken&&method!=='GET')headers['X-CSRF-Token']=csrfToken;const response=await fetch(path,{method,headers,credentials:'same-origin',cache:'no-store',body:body===undefined?undefined:JSON.stringify(body)});let result;try{result=await response.json();}catch{throw Error('Resposta inválida do servidor. Tente novamente.');}if(!response.ok){let message=result.error||'Não foi possível concluir.';if(response.status===401&&identity)message='Sua sessão expirou. Exporte alterações não salvas, saia e entre novamente.';const error=Object.assign(Error(message),{status:response.status,details:result.details});throw error;}return result;}
async function refreshLists(){const [plans,pupils,links,dash]=await Promise.all([api('/api/plans'),identity.role==='coach'?api('/api/athletes'):Promise.resolve({athletes:[]}),api('/api/connections'),api('/api/dashboard')]);planList=plans.plans;athletes=pupils.athletes;connections=links;dashboard=dash;await Promise.all([identity.role==='athlete'?athleteTodayUI.refresh({render:false}):null,adherenceUI.refresh({render:false,role:identity.role}),stravaUI.refresh({render:false,role:identity.role}),deviceIntegrationsUI.refresh({render:false,role:identity.role}),intervalsUI.refresh({render:false,role:identity.role})]);}
const athleteContextLoader=createAthleteContextLoader({api:(...args)=>api(...args),getActorId:()=>identity?.id});
function setAthleteContext(snapshot){
  athleteContext=snapshot;
  currentProfile=snapshot?.profile??null;
  fitnessTests=snapshot?.tests??[];
  personalSessions=snapshot?.catalog.personalSessions??[];
  if(!snapshot)return;
  const {athleteId,catalog,zones}=snapshot;
  zoneProfilesByAthlete.set(athleteId,zones??[]);
  localRevision++;if(catalog.sessions){library=decorateCatalog(catalog.sessions);libraryById=Object.fromEntries(library.map(t=>[t.id,t]));}loadCache.clear();
}
function clearAthleteContext(){
  athleteContextLoader.invalidate();
  setAthleteContext(null);
}
async function loadAthleteContext(){
  const id=currentAthleteId();
  if(!id){clearAthleteContext();return;}
  const snapshot=await athleteContextLoader.load(id);
  if(snapshot&&id===currentAthleteId())setAthleteContext(snapshot);
}
async function uploadProfessionalDocument(path,file,version){
  const response=await fetch(path,{method:'POST',credentials:'same-origin',cache:'no-store',headers:{
    Accept:'application/json','Content-Type':'application/octet-stream','X-CSRF-Token':csrfToken,'X-Profile-Version':String(version),
  },body:file});
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'Não foi possível enviar o documento.');
  return result;
}
async function updateProfessionalIdentity({connections:refreshConnections=false}={}){
  const actor=identity?.id,previousCoachId=identity?.coachId,wasLocked=coachLocked();
  const session=await api('/api/session');
  if(!actor||identity?.id!==actor||session.user?.id!==actor)return;
  identity=session.user;csrfToken=session.csrfToken||csrfToken;
  const relationshipChanged=identity.coachId!==previousCoachId;
  if(relationshipChanged||wasLocked!==coachLocked()){
    athleteContextLoader.invalidate();
    mailboxUI.connectionChanged();
  }
  if(relationshipChanged&&dirty&&currentPlan&&!canEditPlan()){
    savedLabel='Alterações disponíveis para exportação';
    toast('Vínculo atualizado. Exporte as alterações locais ao abrir este planejamento.');
  }
  if(!coachLocked()&&(wasLocked||refreshConnections||relationshipChanged)){
    await refreshLists();
    if(identity.role==='athlete')await loadAthleteContext();
  }
}
async function endCoachingConnection(){
  const coachId=identity?.role==='athlete'?identity.coachId:null;
  if(!coachId||!confirm('Encerrar o vínculo? O treinador perderá o acesso aos seus treinos. Atividades e versões publicadas continuarão no seu histórico. As mensagens já enviadas continuarão nas duas caixas.'))return;
  setBusy(true);
  try{
    const result=await api('/api/connections/current',{method:'DELETE',body:{coachId}});
    identity=result.user;csrfToken=result.csrfToken||csrfToken;
    mailboxUI.connectionChanged();
    connections={...connections,coach:null};athleteContextLoader.invalidate();resetActivityViews();
    if(!dirty){currentPlan=null;state=null;selectedId=null;clearAthleteContext();}
    loadCache.clear();view='home';render();
    try{await refreshLists();await loadAthleteContext();render();toast('Vínculo encerrado.');}
    catch(error){toast(`Vínculo encerrado. Falha ao atualizar o painel. ${errorMessage(error)}`);}
  }catch(error){toast(errorMessage(error));}
  finally{setBusy(false);}
}
const professionalUI=createCoachProfessionalUI({api,upload:uploadProfessionalDocument,getIdentity:()=>identity,onIdentityChanged:updateProfessionalIdentity,onRender:()=>{if(view==='professional')render();}});
async function openProfessional(mode){
  view='professional';await professionalUI.open(mode);window.scrollTo({top:0});
}
function mailboxNavigationLabel(){
  return mailboxUnread?`Mensagens (${mailboxUnread} ${mailboxUnread===1?'não lida':'não lidas'})`:'Mensagens';
}
function mailboxBadge(){return mailboxUnread>99?'99+':String(mailboxUnread);}
function showMailboxUnread(count){
  mailboxStatusRevision++;
  const unread=Number.isSafeInteger(count)&&count>0?count:0;
  if(unread===mailboxUnread)return;
  mailboxUnread=unread;
  const button=app.querySelector('[data-action="open-mailbox"]');
  if(!button)return;
  button.setAttribute('aria-label',mailboxNavigationLabel());
  const badge=button.querySelector('[data-mailbox-unread]');
  badge.textContent=mailboxBadge();
  badge.hidden=!mailboxUnread;
}
async function refreshMailboxUnread(){
  const actor=identity?.id;
  if(!actor||document.hidden)return;
  const revision=++mailboxStatusRevision;
  try{
    const {unreadCount}=await api('/api/mailbox/status');
    if(identity?.id===actor&&revision===mailboxStatusRevision)showMailboxUnread(unreadCount);
  }catch{ /* Keep the last count if the connection is unavailable. */ }
}
function pollMailboxUnread(){
  void refreshMailboxUnread();
  mailboxTimer=setTimeout(pollMailboxUnread,30_000);
}
const mailboxUI=createMailboxUI({api,onUnread:showMailboxUnread,onRender:()=>{if(view==='mailbox')render();},toast});
function resetMailbox(){
  clearTimeout(mailboxTimer);
  mailboxUI.reset();
  showMailboxUnread(0);
}
function renderMailboxNavigation(){
  return `<button class="nav-btn mailbox-navigation${view==='mailbox'?' active':''}" type="button" data-action="open-mailbox" aria-label="${esc(mailboxNavigationLabel())}" ${view==='mailbox'?'aria-current="page"':''}><span class="mailbox-nav-icon">${icon('mail')}<span class="mailbox-unread-badge" data-mailbox-unread aria-hidden="true" ${mailboxUnread?'':'hidden'}>${mailboxBadge()}</span></span>Mensagens</button>`;
}
async function openMailbox(){
  view='mailbox';
  render();
  window.scrollTo({top:0});
  await mailboxUI.open();
}
const trainingZonesUI=createTrainingZonesUI({api,openDialog,closeDialog,toast,onDirtyChange:value=>{editDirty=value},onChanged:(id,profiles)=>zoneProfilesByAthlete.set(id,profiles)});
const sessionGeneratorUI=createSessionGeneratorUI({api,openDialog,getDialog:()=>dialog,onGenerated:({session,type,levels})=>{
  if(!canEditSessionLibrary())throw Error('A prescrição não está disponível para esta conta.');
  pendingSession=clone(session);pendingLibraryType=type;pendingLibraryLevels=clone(levels);
  editingId=null;editingPersonalId=null;pendingTime='';editDirty=true;renderSessionEditor();
}});
const planLibraryUI=createPlanLibraryUI({api,openDialog,closeDialog,toast,getContext:()=>({
  planId:currentPlan?.id,version:currentPlan?.version,athleteId:currentPlan?.athleteId,athleteName:state?.athlete,
  document:state,selectedWeek,level:currentProfile?.profile?.level,canEdit:canEditPlan()&&hasAthleteContext(),
}),onChanged:async()=>{await loadAthleteContext();render();}});
function openSessionGenerator(defaultSport){
  const athleteId=currentAthleteId();
  if(!canEditSessionLibrary()||!athleteId)return;
  if(editDirty&&!confirm('Descartar a edição atual e gerar uma nova sessão?'))return;
  editDirty=false;
  const date=state?dateAt(selectedWeek,addTargetDay||1).toISOString().slice(0,10):undefined;
  sessionGeneratorUI.open({athleteId,athleteName:state?.athlete||currentProfile?.profile?.name,phase:state?phaseAt(selectedWeek):'Base',defaultSport,date});
}
async function openLibrary(){
  if(!canPlan()||networkBusy)return;
  const id=currentPlan?.athleteId||(identity.role==='athlete'?identity.id:
    athletes.some(item=>item.id===libraryAthleteId)?libraryAthleteId:athletes[0]?.id);
  setBusy(true);
  try{
    const snapshot=id?await athleteContextLoader.load(id):null;
    if((id&&!snapshot)||!canPlan())return;
    if(!currentPlan&&identity.role==='coach')libraryAthleteId=id;
    view='library';
    if(snapshot)setAthleteContext(snapshot);else clearAthleteContext();
    render();window.scrollTo({top:0});
  }finally{setBusy(false);}
}
const loadUI=createLoadUI({api,getIdentity:()=>identity,openDialog,closeDialog,toast,onDirtyChange:value=>{editDirty=value},onRender:()=>{if(view==='loads')render()},onChanged:async()=>{refreshRealizedActivities();await refreshLists();if(view==='home')render();},onProfile:id=>showProfile(id),onOpenDiary:(id,date)=>openLoads(id,{date})});
const executionUI=createExecutionUI({api,openDialog,closeDialog,toast,onDirtyChange:value=>{editDirty=value},onChanged:async()=>{refreshRealizedActivities();await refreshLists();if(view==='home')render();}});
const adherenceUI=createAdherenceUI({api,onRender:()=>{if(view==='home')render()},onOpenSession:(id,options)=>executionUI.open(id,options)});
const athleteTodayUI=createAthleteToday({api,getPlans:()=>planList,isCoached:()=>!!identity?.coachId,onRender:()=>{if(view==='home')render()},onOpenSession:(id,options)=>executionUI.open(id,options)});
const stravaUI=createStravaUI({api,canImport:()=>!deviceIntegrationsUI.hasUnsavedPreferences(),onRender:renderStravaStatus,onChanged:integrationActivitiesChanged});
const deviceIntegrationsUI=createDeviceIntegrationsUI({api,onRender:()=>{if(view==='home'||view==='integrations')render()},onChanged:integrationActivitiesChanged});
const intervalsUI=createIntervalsUI({api,onRender:()=>{if(view==='home'||view==='loads'||view==='integrations')render()},onOpenHistory:()=>{void openLoads();},onBaselineApplied:async()=>{if(view==='loads')await loadUI.refresh({render:false});}});
const realizedCalendar=createRealizedCalendarUI({api,onRender:()=>{if(view==='plan'||view==='actual')render()},onActivity:async(athleteId,id)=>{
  if(networkBusy||dialog.open)return;
  setBusy(true);try{await loadUI.openCalendarActivity(athleteId,id);}catch(error){toast(errorMessage(error));}finally{setBusy(false);}
}});
const readinessUI=createReadinessUI({api,getIdentity:()=>identity,onRender:()=>{if(view==='readiness')render()}});
function renderStravaStatus(){
  if(view!=='home'&&view!=='integrations')return;
  const panel=app.querySelector('#strava-panel');
  if(!panel)return;
  const controls=[...panel.querySelectorAll('select,input[type=checkbox]')];
  const focus=document.activeElement;
  const focusedButton=panel.contains(focus)?focus.dataset.stravaAction:null;
  panel.outerHTML=stravaUI.render();
  const next=app.querySelector('#strava-panel');
  for(const control of next.querySelectorAll('select,input[type=checkbox]')){
    const previous=controls.find(field=>field.name===control.name&&field.form.id===control.form.id);
    if(!previous)continue;
    if(control.type==='checkbox')control.checked=previous.checked;
    else control.value=previous.value;
    if(previous===focus&&!control.disabled)control.focus({preventScroll:true});
  }
  if(focusedButton)[...next.querySelectorAll('[data-strava-action]')].find(button=>button.dataset.stravaAction===focusedButton&&!button.disabled)?.focus({preventScroll:true});
  stravaUI.bind(app);
}
function resetActivityViews(){
  realizedCalendar.reset();readinessUI.reset();calendarLayer='both';readinessAthlete=null;readinessReview=[];readinessLoading=false;readinessRevision++;
}
function refreshRealizedActivities(){
  localRevision++;loadCache.clear();realizedCalendar.invalidate();
  if(view==='actual')void realizedCalendar.refresh();
  else if(view==='plan')render();
}
async function integrationActivitiesChanged(){
  if(!identity)return;
  const actor=identity.id;
  refreshRealizedActivities();
  await Promise.allSettled([adherenceUI.refresh({render:false,role:identity.role}),view==='loads'?loadUI.refresh({render:false}):null]);
  if(identity?.id!==actor)return;
  if(view==='loads')render();
  if(view==='home'){
    const panel=app.querySelector('#adherence-dashboard');
    if(panel){panel.outerHTML=adherenceUI.render();adherenceUI.bind(app);}
  }
}
const monitoredAthlete=id=>identity.role==='athlete'?identity.id:id||currentPlan?.athleteId||athletes[0]?.id;
/** Atleta: o menu Calendário abre o plano publicado vigente; sem plano, o histórico realizado. */
async function openAthleteCalendar(){
  if(identity?.role!=='athlete')return false;
  const id=pickCalendarPlanId(planList,athleteTodayUI.model);
  if(!id)return false;
  await openRemotePlan(id,false,{focusToday:true});
  return view==='plan'&&currentPlan?.id===id;
}
/** Atleta: se hoje está dentro do plano aberto, mostra a semana de hoje e seleciona o treino do dia. Fora do período, mantém a semana 1. */
function focusAthleteToday(){
  if(identity?.role!=='athlete'||!state)return;
  const {week,day,within}=planPositionForDate(state.start,state.totalWeeks,todayCsv());
  if(!within)return;
  selectedWeek=week;monthDate=dateAt(week);
  selectedId=sortSessions((state.schedule[week]||[]).filter(s=>s.day===day&&!isStrengthAllocation(s)))[0]?.id??null;
}
async function openActualCalendar(id){
  const athleteId=monitoredAthlete(id);
  view='actual';
  const load=athleteId?realizedCalendar.openStandalone({viewerId:identity.id,athleteId,period:calendarMode}):null;
  render();await load;
}
async function openReadiness(id){
  const athleteId=monitoredAthlete(id),ticket=++readinessRevision,today=todayCsv();
  view='readiness';readinessAthlete=athleteId;readinessReview=[];readinessLoading=!!athleteId;render();
  if(!athleteId)return;
  const result=await Promise.allSettled([
    readinessUI.open(athleteId,{render:false}),
    api(`/api/athletes/${encodeURIComponent(athleteId)}/realized-calendar?${new URLSearchParams({from:shiftTrainingDay(today,-34),to:today})}`)
  ]);
  if(ticket!==readinessRevision)return;
  readinessLoading=false;if(view!=='readiness')return;
  if(result[1].status==='fulfilled'&&result[1].value?.activities)readinessReview=summarizeActivityWeeks(result[1].value.activities,today);
  render();
}
function todayCsv(){return new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());}
function renderReadinessScreen(){
  const coach=identity.role==='coach';
  if(!readinessAthlete)return '<div class="panel empty-state">Conecte um atleta para acompanhar os relatos de prontidão.</div>';
  const data=readinessUI.getData();
  const notice=data?.athlete?.id===readinessAthlete?renderReadinessNotice(data,{upcomingQuality:data.upcomingQuality,highVolume:readinessReview.some(item=>item.elevated)}):'';
  const choices=coach&&athletes.length>1?`<div class="panel readiness-athlete-filter">${selectField('Atleta','readinessAthlete',readinessAthlete,athletes.map(athlete=>[athlete.id,athlete.name]))}</div>`:'';
  const recorded=readinessReview.filter(item=>item.sessions);
  const trend=recorded.length?`<section class="panel readiness-training-context"><h2>Tempo de treino registrado</h2><ul>${recorded.map(item=>`<li>${SPORT_NAMES[item.sport]} · ${fmt(item.minutes)} min nos últimos 7 dias · ${item.reference===null?'sem referência suficiente':`${fmt(item.reference)} min/semana nas 4 semanas anteriores`}</li>`).join('')}</ul><p class="subtle">A comparação usa os registros disponíveis para você. Confira se o diário está completo antes de ajustar o plano.</p><button class="btn small" type="button" data-action="load-athlete" data-id="${esc(readinessAthlete)}">Ver carga e evolução</button></section>`:'';
  return `${choices}${readinessLoading?'<p role="status">Carregando prontidão…</p>':notice+readinessUI.render()+trend}`;
}
async function openLoads(id=null,{date}={}){const target=id||(identity.role==='athlete'?identity.id:currentPlan?.athleteId||athletes[0]?.id);setBusy(true);try{if(target)await loadUI.open(target,{date,athletes:identity.role==='coach'?athletes:[identity],planId:currentPlan?.athleteId===target?currentPlan.id:undefined});else loadUI.reset();view='loads';render();}finally{setBusy(false);}}
const profileUI=createProfileUI({api,openDialog,closeDialog,toast,runnerProfileUI:createRunnerProfileUI({api,toast}),onZones:(id,options)=>trainingZonesUI.open(id,options),onDirtyChange:value=>{editDirty=value},onChanged:async()=>{await refreshLists();await loadAthleteContext();if(view==='loads')await loadUI.refresh({render:false});render();}});
const planManagementUI=createPlanManagementUI({api,openDialog,closeDialog,toast,onDeleted:async id=>{if(currentPlan?.id===id){state=null;currentPlan=null;clearAthleteContext();dirty=false;selectedId=null;loadCache.clear();view='home';savedLabel='Conectado';}await refreshLists();render();}});
const fitnessUI=createFitnessWorkflowUI({api,openDialog,closeDialog,toast,onCalculate:async(id,metric)=>{await showProfile(id);await profileUI.openAssessment(id,metric);},onSaved:async()=>{await refreshLists();await loadAthleteContext();render();}});
const weekPlannerUI=createWeekPlannerUI({api,openDialog,closeDialog,toast,onApplied:(document,week)=>{
  if(!isRestorablePlan(document,new Set(library.map(t=>t.id))))throw Error('A proposta não retornou um rascunho válido.');
  applyCalendarChange(document,{week,sessionId:null,openWeek:true,message:'Semana aplicada ao rascunho. Use Salvar rascunho quando terminar.'});
}});
const calendarInteractions=createCalendarInteractions({getContext:()=>({planId:currentPlan?.id,revision:localRevision,editable:canEditPlan(),busy:networkBusy||dialog.open}),onMove:moveCalendarSlot,onChooseDate:chooseCalendarDate,onCopy:copyCalendarSlot,onPaste:pasteCalendarSlot,onError:error=>toast(errorMessage(error))});
async function showProfile(id){if(!id)return;await profileUI.openProfile(id,{canEditPreferences:identity.role==='athlete'&&identity.id===id,canManageFitness:identity.role==='coach'||(identity.id===id&&!identity.coachId)});}
function useRemotePlan(plan){if(currentPlan?.id!==plan.id||currentPlan.publishedVersion!==plan.publishedVersion)realizedCalendar.invalidate();if(currentPlan?.id!==plan.id)calendarInteractions.reset();else calendarInteractions.close();clearTimeout(toastTimer);undoAction=null;document.querySelector('#toast').classList.remove('show');if(!isRestorablePlan(plan.document,new Set(library.map(t=>t.id))))throw Error('O plano recebido tem formato incompatível.');currentPlan=plan;state=clone(plan.document);dirty=false;localRevision++;selectedWeek=1;selectedId=null;monthDate=dateAt(1);view='plan';savedLabel='Salvo no servidor';loadCache.clear();}
async function openRemotePlan(id,force=false,{focusToday=false}={}){
  const reuse=!force&&currentPlan?.id===id&&state;
  if(!reuse&&!canLeaveDraft())return;
  const actor=identity?.id,plan=reuse?currentPlan:(await api(`/api/plans/${encodeURIComponent(id)}`)).plan;
  if(!actor||identity?.id!==actor)return;
  const snapshot=await athleteContextLoader.load(plan.athleteId);
  if(!snapshot)return;
  if(reuse)view='plan';else{useRemotePlan(plan);if(focusToday)focusAthleteToday();}
  setAthleteContext(snapshot);render();
}
async function saveRemotePlan(){if(!dirty)return;const {plan}=await api(`/api/plans/${encodeURIComponent(currentPlan.id)}`,{method:'PUT',body:{version:currentPlan.version,document:clone(state)}});const w=selectedWeek,oldView=view,oldMonth=monthDate,oldId=selectedId;useRemotePlan(plan);selectedWeek=w;view=oldView;monthDate=oldMonth;selectedId=oldId;await refreshLists();}
async function publishRemotePlan(released=state.totalWeeks){if(networkBusy)return;if(planErrors(released).length){review(released);return;}setBusy(true);try{await saveRemotePlan();const {plan}=await api(`/api/plans/${encodeURIComponent(currentPlan.id)}/publish`,{method:'POST',body:{version:currentPlan.version,...(released<state.totalWeeks?{releasedWeeks:released}:{})}});const w=selectedWeek,oldMonth=monthDate,oldId=selectedId;useRemotePlan(plan);selectedWeek=w;monthDate=oldMonth;selectedId=oldId;await refreshLists();closeDialog();render();toast('Versão publicada com as avaliações e cargas disponíveis nesta data.');}catch(e){toast(errorMessage(e));}finally{setBusy(false);}}
async function startSession(result){resetMailbox();clearAthleteContext();professionalUI.reset();trainingZonesUI.reset();sessionGeneratorUI.reset();zoneProfilesByAthlete.clear();libraryAthleteId=null;calendarInteractions.reset();resetActivityViews();loadUI.reset();executionUI.reset();adherenceUI.reset();athleteTodayUI.reset();stravaUI.reset();deviceIntegrationsUI.reset();intervalsUI.reset();fitnessUI.reset();weekPlannerUI.reset();stravaUI.setCallback(stravaReturn);deviceIntegrationsUI.setCallback(deviceReturn,deviceResult);intervalsUI.setCallback(deviceReturn,deviceResult);const returningFromProvider=!!(stravaReturn||deviceReturn);stravaReturn=null;deviceReturn=null;deviceResult=null;identity=result.user;csrfToken=result.csrfToken||'';smtpConfigured=result.smtpConfigured===true;state=null;currentPlan=null;dirty=false;view=returningFromProvider&&result.user.role==='athlete'?'integrations':'home';savedLabel='Conectado';invitationToken=null;resetToken=null;history.replaceState({},'',location.pathname);if(coachLocked()){await openProfessional('profile');}else{await refreshLists();if(identity.role==='athlete')await loadAthleteContext();render();}pollMailboxUnread();if(emailConfirmationToken)showEmailConfirmation();}
function clearLocalSession(){resetMailbox();clearAthleteContext();professionalUI.reset();trainingZonesUI.reset();sessionGeneratorUI.reset();zoneProfilesByAthlete.clear();libraryAthleteId=null;calendarInteractions.reset();resetActivityViews();loadUI.reset();executionUI.reset();adherenceUI.reset();athleteTodayUI.reset();stravaUI.reset();deviceIntegrationsUI.reset();intervalsUI.reset();fitnessUI.reset();weekPlannerUI.reset();identity=null;csrfToken='';smtpConfigured=false;emailConfirmationToken=null;state=null;currentPlan=null;planList=[];athletes=[];connections={pending:[],issued:[]};dashboard={alerts:[]};dirty=false;localRevision++;authMode='login';clearTimeout(toastTimer);undoAction=null;loadCache.clear();dialogOrigin=null;closeDialog();document.querySelector('#toast').classList.remove('show');}

function renderAuth(){let appearancePicker;const mode=invitationToken?'invite':resetToken?'reset':authMode;const titles={login:'Seu espaço de treinamento.',register:'Crie sua conta.',invite:'Bem-vindo ao seu time.',reset:'Defina uma nova senha.',forgot:'Recupere seu acesso.'};app.innerHTML=`<main class="auth-shell" id="workspace"><section class="auth-intro"><div class="brand"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>cadencia</div><p class="eyebrow">Studio de treinamento</p><h1>Seu plano.<br>Seu próximo passo.</h1><p>Treine de forma independente ou conecte-se ao seu treinador.</p></section><section class="auth-card panel"><h2>${titles[mode]}</h2>${emailConfirmationToken&&mode==='login'?'<p class="notice info">Entre na conta que solicitou o link para confirmar o e-mail.</p>':''}<form id="auth-form"><div id="auth-error" class="error-summary" role="alert">${esc(authNotice)}</div>${['register','invite'].includes(mode)?field('Seu nome','name','','text','','maxlength="100" autocomplete="name" required'):''}${['login','register','forgot'].includes(mode)?field('E-mail','email','','email','','maxlength="254" autocomplete="username" required'):''}${mode==='register'?selectField('Tipo de conta','role','athlete',[['athlete','Atleta'],['coach','Treinador']])+`<div id="coaching-choice">${selectField('Como deseja começar?','coachingPreference','solo',[['solo','Sem treinador, por enquanto'],['coach','Tenho ou pretendo ter um treinador']])}<p class="footer-minor">Você pode entrar com um código de convite, pesquisar treinadores ou começar por conta própria.</p></div><p id="coach-signup-note" class="footer-minor" hidden>Após criar a conta, complete o currículo e envie o CREF e o diploma para verificação.</p>`:''}${['register','invite'].includes(mode)?(appearancePicker=createAppearancePicker({name:()=>app.querySelector('#auth-form')?.elements.name?.value||''})).render():''}${mode!=='forgot'?field('Senha','password','','password',mode==='login'?'':'Use de 12 a 200 caracteres.',`minlength="${mode==='login'?1:12}" maxlength="200" autocomplete="${mode==='login'?'current-password':'new-password'}" required`):''}${['register','invite','reset'].includes(mode)?field('Confirme a senha','confirmation','','password','','minlength="12" maxlength="200" autocomplete="new-password" required'):''}<button class="btn primary auth-submit" type="submit">${{login:'Entrar',register:'Criar conta',invite:'Aceitar convite',reset:'Salvar nova senha',forgot:'Solicitar recuperação'}[mode]}</button></form><div class="auth-links">${mode==='login'?'<button class="inline-link" data-action="register">Criar minha conta</button><button class="inline-link" data-action="forgot">Esqueci minha senha</button>':'<button class="inline-link" data-action="login">Já tenho conta · Entrar</button>'}</div></section></main>`;const f=app.querySelector('#auth-form');appearancePicker?.bind(f);f.elements.role?.addEventListener('change',()=>{const coach=f.elements.role.value==='coach';app.querySelector('#coaching-choice').hidden=coach;app.querySelector('#coach-signup-note').hidden=!coach;});f.addEventListener('submit',async e=>{e.preventDefault();if(networkBusy)return;const data=Object.fromEntries(new FormData(f)),box=f.querySelector('#auth-error');box.textContent='';if(data.confirmation!==undefined&&data.password!==data.confirmation){box.textContent='As senhas devem ser iguais.';return;}setBusy(true);try{if(mode==='login')await startSession(await api('/api/auth/login',{method:'POST',body:{email:data.email,password:data.password}}));else if(mode==='register')await startSession(await api('/api/auth/register',{method:'POST',body:{name:data.name,email:data.email,password:data.password,role:data.role,coachingPreference:data.coachingPreference,appearance:appearancePicker.value()}}));else if(mode==='invite')await startSession(await api('/api/auth/accept-invite',{method:'POST',body:{token:invitationToken,name:data.name,password:data.password,appearance:appearancePicker.value()}}));else if(mode==='reset'){await api('/api/auth/reset-password',{method:'POST',body:{token:resetToken,password:data.password}});resetToken=null;history.replaceState({},'',location.pathname);authMode='login';authNotice='Senha alterada. Entre novamente.';renderAuth();}else{const result=await api('/api/auth/forgot-password',{method:'POST',body:{email:data.email}});authNotice=result.message;renderAuth();}}catch(err){box.textContent=errorMessage(err);}finally{setBusy(false);}});}

function render(){calendarInteractions.close();if(!identity){renderAuth();return;}if(!state&&view==='plan')view='home';if(state){selectedWeek=Math.max(1,Math.min(state.totalWeeks,selectedWeek));const sessions=state.schedule[selectedWeek]||[];if(!sessions.some(s=>s.id===selectedId))selectedId=sortSessions(sessions)[0]?.id||null;}if(view==='plan')queueRealizedPlanWindow();const editor=canPlan(),coach=identity.role==='coach';const nav=coachLocked()?[['mailbox','mail','Mensagens']]:[['home','layers','Painel'],['mailbox','mail','Mensagens'],['plan','calendar','Calendário'],['loads','layers','Carga e evolução'],['readiness','check','Prontidão'],...(!coach?[['integrations','download','Integrações']]:[]),...(editor?[['library','library','Biblioteca']]:[])];app.innerHTML=`<div class="shell"><aside class="sidebar"><div class="brand"><span class="brand-mark" aria-hidden="true"><i></i><i></i><i></i></span>cadencia</div><div class="brand-caption">Studio de treinamento</div><nav class="nav" aria-label="Navegação principal">${nav.map(([id,i,label])=>id==='mailbox'?renderMailboxNavigation():`<button class="nav-btn ${view===id||(id==='plan'&&view==='actual')?'active':''}" data-action="nav" data-view="${id}" ${view===id||(id==='plan'&&view==='actual')?'aria-current="page"':''}>${icon(i)}${label}</button>`).join('')}${coach?`<button class="nav-btn" data-action="professional" data-mode="profile">${icon('shield')}Cadastro profissional</button>${coachLocked()?'':`<button class="nav-btn" data-action="professional" data-mode="requests">${icon('user')}Solicitações</button>`}${identity.canReviewCoaches?`<button class="nav-btn" data-action="professional" data-mode="review">${icon('check')}Revisão profissional</button>`:''}`:`<button class="nav-btn" data-action="professional" data-mode="directory">${icon('search')}Buscar treinador</button>`}${!coach?`<button class="nav-btn" data-action="profile" data-id="${esc(identity.id)}">${icon('user')}Meu perfil</button>`:''}<button class="nav-btn" data-action="help">${icon('help')}Como usar</button></nav><div class="sidebar-bottom"><div class="coach">${renderProfileAvatar(identity,{size:'medium',decorative:true})}<div><strong>${esc(identity.name)}</strong><small>${coach?'Treinador':identity.coachId?'Atleta com treinador':'Atleta independente'}</small></div></div><button class="nav-btn" data-action="account">Minha conta</button><button class="nav-btn" data-action="logout">Sair</button></div></aside><main class="main" id="workspace"><header class="topbar"><div class="breadcrumb">Studio / <strong>${view==='home'?'Painel':view==='integrations'?'Integrações':view==='loads'?'Carga e evolução':view==='library'?'Biblioteca':view==='readiness'?'Prontidão':view==='professional'?'Área profissional':view==='mailbox'?'Mensagens':'Calendário'}</strong></div><div class="top-actions"><span class="local-status">${icon('save')}${esc(savedLabel)}</span><button class="icon-btn" data-action="account" aria-label="Minha conta">${icon('user')}</button><button class="btn small" data-action="logout">Sair</button></div></header><div class="content">${state&&['plan','library'].includes(view)?renderPlanToolbar():''}${view==='home'?renderHome():view==='integrations'?renderIntegrations():view==='mailbox'?mailboxUI.render():view==='loads'?loadUI.render()+intervalsUI.renderHistory(loadUI.athleteId):view==='readiness'?renderReadinessScreen():view==='professional'?professionalUI.render():view==='actual'?realizedCalendar.renderStandalone({athletes:coach?athletes:[]}):view==='library'?renderLibrary():renderFitnessAgenda()+renderPlan()}</div></main></div>`;bindFilters();bindCalendar();if(view==='professional')professionalUI.bind(app);if(view==='mailbox')mailboxUI.bind(app);if(view==='loads'){loadUI.bind(app);intervalsUI.bindHistory(app);}if(view==='readiness'){readinessUI.bind(app);app.querySelector('[name=readinessAthlete]')?.addEventListener('change',event=>{void openReadiness(event.target.value);});}if(view==='plan'||view==='actual')realizedCalendar.bind(app);if(view==='integrations'){stravaUI.bind(app);deviceIntegrationsUI.bind(app);intervalsUI.bind(app);}if(view==='home'){athleteTodayUI.bind(app);adherenceUI.bind(app);stravaUI.bind(app);deviceIntegrationsUI.bind(app);intervalsUI.bind(app);}if(view==='plan'&&calendarLayer!=='actual')queueVisibleLoads();}
function renderFitnessAgenda(){const tests=fitnessTests.filter(test=>test.status==='scheduled');if(!tests.length)return '';return `<section class="panel fitness-agenda"><h2>Testes de aptidão agendados</h2><p class="subtle">Os testes são independentes do período do planejamento. Selecione um para consultar o protocolo.</p>${[...new Set(tests.map(test=>test.scheduledOn))].sort().map(day=>`<div class="fitness-agenda-day"><strong>${formatDate(new Date(day+'T12:00:00Z'),{day:'numeric',month:'short',year:'numeric'})}</strong>${renderFitnessCalendarTests(tests,day)}</div>`).join('')}</section>`;}
function renderPlanToolbar(){return `<section class="remote-toolbar panel"><div><strong>${esc(state.athlete)}</strong><span class="subtle">${esc(publicationLabel())}</span></div><div class="button-group"><button class="btn" data-action="profile" data-id="${esc(currentPlan.athleteId)}">Perfil e aptidão</button><button class="btn" data-action="load-athlete" data-id="${esc(currentPlan.athleteId)}">Carga e evolução</button>${canEditPlan()?`<button class="btn" data-action="reload-plan">Reabrir</button><button class="btn" data-action="remote-save" ${dirty?'':'disabled'}>Salvar rascunho</button><button class="btn" type="button" data-action="save-plan-library" data-scope="plan">Salvar sessões na biblioteca</button>${identity.role==='coach'?`<button class="btn" type="button" data-action="week-proposal">✨ Gerar próxima semana</button>`:''}<button class="btn primary" data-action="review">Revisar e publicar</button>${currentPlan.status!=='draft'?'<button class="btn" data-action="remote-unpublish">Retirar publicação</button>':''}`:''}${hasExecutions()?'<button class="btn" data-action="execution">Execução e comentários</button>':''}<button class="btn" data-action="export">Exportar</button></div></section>`;}
function publicationLabel(){if(dirty)return 'Alterações não salvas. A publicação permanece igual.';if(currentPlan.historicalPublication||currentPlan.status==='history')return 'Histórico de publicação retirada. Não é uma prescrição atual.';const release=currentPlan.releasedWeeks&&currentPlan.releasedWeeks<state.totalWeeks?` Liberadas ao atleta: ${currentPlan.releasedWeeks===1?'semana 1':`semanas 1 a ${currentPlan.releasedWeeks}`} de ${state.totalWeeks}.`:'';if(currentPlan.status==='published')return 'Versão publicada.'+release;if(currentPlan.status==='changes')return 'Alterações no rascunho ainda não publicadas.'+release;return 'Rascunho salvo.';}
/** Athlete integrations: intervals.icu, watches and Strava, in a screen of their own. */
function renderIntegrations(){return `<section class="panel integrations-intro"><p class="eyebrow">Conexões</p><h1>Integrações</h1><p class="subtle">Conecte suas contas para trazer histórico de carga, bem-estar e atividades ao Cadencia. Cada conexão pede sua autorização e pode ser desfeita a qualquer momento.</p></section>${intervalsUI.render()}${deviceIntegrationsUI.render()}${stravaUI.render()}`;}
function renderIntegrationsShortcut(){return `<section class="panel integrations-shortcut"><div><p class="eyebrow">Integrações</p><h2>intervals.icu, relógios e Strava</h2><p class="subtle">Conecte suas contas para importar histórico de carga (CTL, ATL, TSB), bem-estar e atividades.</p></div><button class="btn" data-action="nav" data-view="integrations">Abrir integrações</button></section>`;}
function renderHome(){const coach=identity.role==='coach',editor=canPlan();const alerts=(dashboard.alerts||[]).filter(a=>a.status==='due'||a.status==='missing');const alertsHtml=`${alerts.length?`<section class="panel assessment-alerts"><div class="section-top"><h2>Avaliações a revisar</h2><span class="badge">${alerts.length}</span></div><ul>${alerts.slice(0,20).map(a=>`<li><span><strong>${esc(a.athleteName||identity.name)}</strong> · ${esc(a.metric)}<small>${a.status==='missing'?'Sem avaliação registrada':`${a.ageDays} dias desde a avaliação · prazo ${a.reviewDays} dias`}</small></span><button class="btn small" data-action="profile" data-id="${esc(a.athleteId||identity.id)}">Ver avaliação</button></li>`).join('')}</ul></section>`:''}`,integrationsHtml=`${!coach?renderIntegrationsShortcut():''}`,adherenceHtml=`${adherenceUI.render()}`,agendaHtml=`${!coach?renderFitnessAgenda():''}`,unsavedHtml=`${dirty?'<div class="notice error">Há alterações não salvas no plano aberto. Reabra-o para salvar ou exportar.</div>':''}`,plansHtml=`<section class="panel plan-list"><div class="section-top"><h2>Planejamentos</h2><button class="btn small" data-action="refresh-plans">Atualizar</button></div>${planList.length?`<div class="plan-grid">${planList.map(p=>`<article class="plan-tile"><span class="phase-label">${p.status==='history'?'Histórico · publicação retirada':p.status==='published'?(p.releasedWeeks<p.publishedTotalWeeks?`Publicado · ${p.releasedWeeks===1?'semana 1':`semanas 1 a ${p.releasedWeeks}`} de ${p.publishedTotalWeeks}`:'Publicado'):p.status==='draft'?'Rascunho':'Alterações pendentes'}</span><h3>${esc(p.name)}</h3><p class="person-label">${renderProfileAvatar(athletes.find(a=>a.id===p.athleteId)||identity,{size:'small',decorative:true})}${esc(p.athleteName||identity.name)}</p><div class="plan-card-actions"><button class="btn primary" type="button" data-action="open-plan" data-id="${esc(p.id)}">${icon('calendar')}Abrir calendário</button>${renderPlanActions(p)}${p.hasExecutionHistory?`<button class="btn small" type="button" data-action="execution-history" data-id="${esc(p.id)}">Execução e comentários</button>`:''}</div></article>`).join('')}</div>`:`<div class="empty-state">${editor?'Crie seu primeiro plano quando estiver pronto.':'Seu treinador ainda não publicou um plano.'}</div>`}</section>`;return `<div class="page-heading"><div><p class="eyebrow">${coach?'Seu grupo de atletas':'Seu treinamento'}</p><h1>${coach?'Planeje a próxima evolução.':'Seu plano começa com você.'}</h1><p class="subtle">Disponibilidade, avaliações e treinos em um só espaço.</p></div><div class="button-group">${coach?'<button class="btn" data-action="invite">Adicionar atleta</button>':`<button class="btn" data-action="profile" data-id="${esc(identity.id)}">Meu perfil e avaliações</button><button class="btn" type="button" data-action="readiness">Registrar check-in</button>`}${editor?'<button class="btn primary" data-action="new-plan">Criar plano</button>':''}</div></div>${identity.role==='athlete'&&!identity.coachId?`<section class="panel onboarding"><h2>Deseja conectar um treinador?</h2>${identity.emailVerified?'<p>Insira o código enviado pelo treinador ou continue sem vínculo.</p>':`<p>Confirme seu e-mail para consultar convites e vincular um treinador. Você já pode treinar por conta própria.</p>${smtpConfigured?'':'<p class="subtle">Procure o suporte da instalação para concluir a confirmação.</p>'}`}<div class="button-group">${identity.emailVerified?'<button class="btn primary" data-action="connect">Inserir código do treinador</button>':smtpConfigured?'<button class="btn primary" type="button" data-action="email-verification-request">Enviar link de confirmação</button>':''}<button class="btn" data-action="professional" data-mode="directory">Buscar treinador</button><button class="btn" data-action="continue-solo">Continuar sem treinador</button></div>${connections.pending?.length?`<p class="subtle">Há ${connections.pending.length} convite(s) aguardando conexão: ${connections.pending.map(p=>esc(p.coachName)).join(', ')}. Solicite o código ao treinador.</p>`:''}</section>`:''}${connections.coach?`<div class="notice info">${renderProfileAvatar(connections.coach,{size:'small',decorative:true})}Treinador responsável: <strong>${esc(connections.coach.name)}</strong><button type="button" class="btn small" data-action="end-coaching">Encerrar vínculo</button></div>`:''}${coach?alertsHtml+integrationsHtml+adherenceHtml+agendaHtml+unsavedHtml+plansHtml:athleteTodayUI.render()+unsavedHtml+plansHtml+adherenceHtml+agendaHtml+alertsHtml+integrationsHtml}${coach?`<section class="panel plan-list"><div class="section-top"><h2>Alunos conectados</h2><button class="btn small" data-action="invite">Gerar código</button></div>${athletes.length?`<ul class="athlete-directory">${athletes.map(a=>`<li><div class="person-label">${renderProfileAvatar(a,{size:'medium',decorative:true})}<div><strong>${esc(a.name)}</strong><small>${esc(a.email)}</small></div></div><div class="button-group"><button class="btn small" data-action="profile" data-id="${esc(a.id)}">Perfil e aptidão</button><button class="btn small" data-action="fitness-workflow" data-id="${esc(a.id)}">Avaliar / agendar teste</button><button class="btn small" data-action="load-athlete" data-id="${esc(a.id)}">Ver cargas</button><button class="btn small" data-action="readiness" data-id="${esc(a.id)}">Ver prontidão</button><button class="btn small" data-action="new-plan" data-athlete="${esc(a.id)}">Planejar</button><button class="btn small" data-action="athlete-reset" data-id="${esc(a.id)}">Enviar recuperação por e-mail</button></div></li>`).join('')}</ul>`:'<p class="subtle">Adicione o e-mail do aluno e envie o código. A conexão ocorre quando ele insere o código na própria conta.</p>'}</section>${connections.issued?.length?`<section class="panel plan-list"><h2>Códigos emitidos</h2><ul class="issued-codes">${connections.issued.map(x=>`<li><span>${esc(x.name)} · ${esc(x.email)}</span><small>${x.usedAt?'Conectado':new Date(x.expiresAt)<new Date()?'Expirado':'Aguardando código'} · ${formatDate(new Date(x.expiresAt))}</small></li>`).join('')}</ul></section>`:''}`:''}`;}

function availabilityAt(week,day,sport){return availabilityForDate(currentProfile?.profile?.availability,dateAt(week,day),sport);}
function availabilityLabel(week,day){return availabilityMarkup(currentProfile?.profile?.availability,dateAt(week,day));}

function calendarMonthSpan(){
  const month=new Date(Date.UTC(monthDate.getUTCFullYear(),monthDate.getUTCMonth(),1,12));
  const offset=(month.getUTCDay()+6)%7,start=new Date(month);
  start.setUTCDate(1-offset);
  const end=new Date(Date.UTC(month.getUTCFullYear(),month.getUTCMonth()+1,0,12));
  return {month,start,end,cells:Math.ceil((offset+end.getUTCDate())/7)*7};
}
function queueRealizedPlanWindow(){
  if(calendarLayer==='planned'||!identity||!currentPlan||!state)return;
  let start=dateAt(selectedWeek),end=dateAt(selectedWeek,7);
  if(calendarMode==='month'){
    const month=calendarMonthSpan();start=month.start;end=new Date(start);end.setUTCDate(end.getUTCDate()+month.cells-1);
  }
  void realizedCalendar.loadWindow({viewerId:identity.id,athleteId:currentPlan.athleteId,start,end});
}
function renderRealizedDay(date){
  return calendarLayer==='planned'?'':realizedCalendar.renderDay(date,{planId:currentPlan.id,publicationVersion:currentPlan.publishedVersion});
}
function renderCalendarLayers(){
  const choices=[['both','Planejado e realizado'],['planned','Planejado'],['actual','Realizado']];
  return `<div class="calendar-layer-controls"><div class="button-group" role="group" aria-label="Conteúdo do calendário">${choices.map(([layer,label])=>`<button type="button" class="btn small ${calendarLayer===layer?'primary':''}" data-action="calendar-layer" data-layer="${layer}" aria-pressed="${calendarLayer===layer}">${label}</button>`).join('')}</div><button class="btn small" type="button" data-action="actual-calendar">Histórico de treinos</button></div>${calendarLayer==='planned'?'':realizedCalendar.renderStatus()}`;
}
function renderPlan(){const showPlan=calendarLayer!=='actual',total=Object.values(state.schedule).flat().filter(s=>!isStrengthAllocation(s)).length,count=enduranceCount(state.schedule[selectedWeek]||[]);return `<div class="page-heading"><div><p class="eyebrow">Planejamento</p><h1>${esc(state.name)}</h1><p class="subtle">${formatDate(dateAt(1),{day:'numeric',month:'long',year:'numeric'})} a ${formatDate(dateAt(state.totalWeeks,7),{day:'numeric',month:'long',year:'numeric'})} · ${total} sessões</p></div>${showPlan&&canEditPlan()?'<button class="btn" data-action="plan-edit">'+icon('edit')+'Ajustar planejamento</button>':''}</div><section class="calendar-controls panel"><div class="button-group" aria-label="Visualização do calendário"><button class="btn ${calendarMode==='week'?'primary':''}" data-action="calendar-mode" data-mode="week" aria-pressed="${calendarMode==='week'}">Semanal</button><button class="btn ${calendarMode==='month'?'primary':''}" data-action="calendar-mode" data-mode="month" aria-pressed="${calendarMode==='month'}">Mensal</button></div><p class="subtle">${!showPlan?'Selecione uma atividade para conferir as medidas registradas.':canEditPlan()?'Clique na sessão para editar. Arraste para mudar o dia; use o botão direito ou ⋯ para copiar e colar. As preferências do atleta são informativas.':'Clique na sessão para abrir os detalhes, a execução e os comentários.'}</p></section>${renderCalendarLayers()}${calendarMode==='month'?(showPlan?fitnessActionMarkup():'')+renderMonth():`<div class="week-title"><div><h2>Semana ${selectedWeek}</h2><div class="week-sub">${weekRange(selectedWeek)}</div></div><div class="week-nav"><button class="icon-btn" data-action="week-prev" aria-label="Semana anterior" ${selectedWeek===1?'disabled':''}>${icon('left')}</button><strong>${selectedWeek} de ${state.totalWeeks}</strong><button class="icon-btn" data-action="week-next" aria-label="Próxima semana" ${selectedWeek===state.totalWeeks?'disabled':''}>${icon('chevron')}</button></div></div><div class="week-tabs" aria-label="Selecionar semana">${Array.from({length:state.totalWeeks},(_,i)=>`<button class="week-tab ${selectedWeek===i+1?'active':''}${unreleasedWeek(i+1)?' unreleased':''}" data-action="select-week" data-week="${i+1}" ${selectedWeek===i+1?'aria-current="true"':''}>S${i+1} · ${esc(shortNames[phaseAt(i+1)])}${unreleasedWeek(i+1)?'<span class="visually-hidden"> (não liberada)</span>':''}</button>`).join('')}</div>${unreleasedWeek(selectedWeek)?`<div class="notice info">${icon('warning')}<span>A semana ${selectedWeek} ainda não foi liberada. ${identity.role==='athlete'&&identity.coachId?'Seu treinador libera as próximas semanas conforme o plano avança.':'Publique as próximas semanas para preenchê-la.'}</span></div>`:''}${showPlan?availabilityLegendMarkup()+renderWeekPhase(selectedWeek)+(canEditPlan()?'<button class="btn small week-library-button" type="button" data-action="save-plan-library" data-scope="week">Salvar sessões desta semana</button>':''):''}${showPlan&&canEditPlan()&&count<3?`<div class="notice error">${icon('warning')}<span>${count} sessões de corrida/bicicleta nesta semana. Para liberar esta semana ao atleta, são necessárias pelo menos 3 dessas modalidades.</span></div>`:''}<div class="${showPlan?'board-layout':'calendar-actual-only'}"><div class="week-board panel">${Array.from({length:7},(_,i)=>renderDay(i+1)).join('')}${showPlan?`<div class="week-footer"><span>${count} corrida/bike · alvo ${state.frequency} · ${(state.schedule[selectedWeek]||[]).filter(s=>!isStrengthAllocation(s)).length} sessões no total</span><span>Q1/Q2 qualidade · E leve · L longo</span></div>`:''}</div>${showPlan?renderInspector():''}</div>`}`;}
function renderWeekPhase(week){return `<div class="week-phase">${canEditPlan()?`<label for="phase-week-${week}">Período da preparação · semana ${week}</label><select id="phase-week-${week}" data-week-phase="${week}">${PHASES.map(p=>`<option value="${p}" ${phaseAt(week)===p?'selected':''}>${esc(names[p])}</option>`).join('')}</select>${state.weekPhases?.[week]?`<button class="inline-link" data-action="reset-week-phase" data-week="${week}">Usar fase do mesociclo</button>`:''}`:phaseBadge(phaseAt(week))}</div>`;}
/** Semana que a publicação ainda não liberou ao atleta. */
function unreleasedWeek(week){return !!state&&Number.isInteger(state.releasedWeeks)&&week>state.releasedWeeks;}
function renderDay(day){
  const showPlan=calendarLayer!=='actual',sessions=sortSessions((state.schedule[selectedWeek]||[]).filter(s=>s.day===day)),date=dateAt(selectedWeek,day),editable=canEditPlan(),ungrouped=sessions.filter(s=>!s.combination&&!isStrengthAllocation(s));
  return `<div ${showPlan?calendarDayAttributes(selectedWeek,day):''} class="day-row ${sessions.some(s=>s.id===selectedId)?'focus-day':''}"><div class="day-label"><span>${dayName(selectedWeek,day)}</span><strong>${String(date.getUTCDate()).padStart(2,'0')}</strong></div><div class="day-content">${showPlan?`${availabilityLabel(selectedWeek,day)}${renderFitnessCalendarTests(fitnessTests,date)}<div class="day-sessions">${sessions.length?sessions.map(s=>`<div class="calendar-session-row">${renderSessionCard(s)}${calendarSessionMenu(s,selectedWeek)}</div>${availabilityAt(selectedWeek,day,s.sport)===false?'<small class="availability-warning">Sessão fora da preferência informada.</small>':''}`).join(''):(unreleasedWeek(selectedWeek)?'<div class="rest-row unreleased"><span>Ainda não liberada</span></div>':'<div class="rest-row"><span>'+icon('leaf')+'Descanso / livre</span></div>')}</div>${editable?`<div class="day-actions">${calendarDayMenu(selectedWeek,day)}<button class="add-day" data-action="add-day" data-day="${day}" ${(state.schedule[selectedWeek]||[]).length>=28?'disabled':''}>${icon('plus')}Adicionar sessão</button>${ungrouped.length>=2?`<button class="inline-link" data-action="combine-day" data-day="${day}">Combinar sessões</button>`:''}</div>`:''}`:''}${renderRealizedDay(date)}</div></div>`;
}
function renderMonth(){
  const {month,start,end,cells}=calendarMonthSpan(),planStart=dateAt(1),planEnd=dateAt(state.totalWeeks,7),showPlan=calendarLayer!=='actual';
  const prevDisabled=month<=new Date(Date.UTC(planStart.getUTCFullYear(),planStart.getUTCMonth(),1,12)),nextDisabled=end>=planEnd;
  return `<section class="month-panel panel"><div class="week-title"><h2>${formatDate(month,{month:'long',year:'numeric'})}</h2><div class="week-nav"><button class="icon-btn" data-action="month-prev" aria-label="Mês anterior" ${prevDisabled?'disabled':''}>${icon('left')}</button><button class="icon-btn" data-action="month-next" aria-label="Próximo mês" ${nextDisabled?'disabled':''}>${icon('chevron')}</button></div></div>${showPlan?availabilityLegendMarkup():''}<div class="month-grid">${DAYS.map(d=>`<div class="month-weekday">${d}</div>`).join('')}${Array.from({length:cells},(_,i)=>{
    const d=new Date(start);d.setUTCDate(start.getUTCDate()+i);
    const delta=Math.round((d-planStart)/86400000),inside=delta>=0&&delta<state.totalWeeks*7,w=Math.floor(delta/7)+1,day=delta%7+1,sessions=inside?sortSessions((state.schedule[w]||[]).filter(s=>s.day===day)):[];
    const inMonth=d.getUTCMonth()===month.getUTCMonth();
    const weekLink=inside?`<button class="month-week" data-action="month-day" data-week="${w}" data-day="${day}">S${w} · ${esc(shortNames[phaseAt(w)])}</button>`:'';
    const availability=inside||inMonth?availabilityMarkup(currentProfile?.profile?.availability,d):'';
    const sessionRows=sessions.map(s=>`<div class="calendar-session-row"><button class="month-session" data-action="select-session" data-week="${w}" data-day="${day}" data-id="${esc(s.id)}" ${calendarSessionAttributes(s,w)}>${sportIcon(s.sport)}<span><strong>${esc(sessionName(s))}</strong><small>${esc(s.time||SPORT_NAMES[s.sport]||'')}${isStrengthAllocation(s)?' · Dia reservado':''}${s.combination?` · ${esc(s.combination.name)} · etapa ${s.combination.order}${s.combination.transitionMinutes?` · transição ${fmt(s.combination.transitionMinutes)} min`:''}`:''}</small></span></button>${calendarSessionMenu(s,w)}</div>`).join('');
    let dayAction='';
    if(inside){
      if(canEditPlan())dayAction=`<button class="month-add" data-action="month-add" data-week="${w}" data-day="${day}" aria-label="Adicionar treino em ${formatDate(d)}" ${(state.schedule[w]||[]).length>=28?'disabled':''}>${icon('plus')}Adicionar</button>`;
      else if(!sessions.length)dayAction=unreleasedWeek(w)?'<small>Não liberada</small>':'<small>Descanso</small>';
    }
    return `<div ${inside&&showPlan?calendarDayAttributes(w,day):''} class="month-cell ${inMonth?'':'other-month'} ${inside?'':'outside-plan'}"><span class="month-date">${d.getUTCDate()}</span><span class="agenda-day">${esc(DAYS[(d.getUTCDay()+6)%7])} · ${formatDate(d,{month:'short'})}</span>${showPlan?`${inside?calendarDayMenu(w,day):''}${renderFitnessCalendarTests(fitnessTests,d)}${weekLink}${availability}${sessionRows}${dayAction}`:''}${renderRealizedDay(d)}</div>`;
  }).join('')}</div>${showPlan?`<p class="footer-minor">Clique em uma sessão para ${canEditPlan()?'editar. Arraste para outro dia ou use o botão direito (ou ⋯) para copiar e colar':'consultar os detalhes'}.</p>`:''}</section>`;
}
function bindCalendar(){calendarInteractions.bind(app);app.querySelectorAll('[data-week-phase]').forEach(el=>el.addEventListener('change',()=>{if(!canEditPlan()||networkBusy)return;state.weekPhases||={};state.weekPhases[el.dataset.weekPhase]=el.value;persist();render();}));}
function templateFor(s){const t=libraryById[s?.templateId];if(!t)throw Error('Modelo de sessão não encontrado.');return t;}
function sessionName(s){return s.custom?.name||templateFor(s).name;}
function baseBlock(stage='main',sport='run'){
  if(sport==='swim')return {stage,kind:'continuous',work:{value:stage==='main'?400:200,unit:'m'},prescription:'pace',intensity:swimPaceDefaults()};
  const auxiliary=['strength','other'].includes(sport);return {stage,kind:'continuous',work:{value:stage==='main'?30:10,unit:'min'},prescription:auxiliary?'rpe':'zone',intensity:auxiliary?{rpe:5}:{zone:'E'}};}
function customFromSlot(s){if(s.custom?.blocks)return clone(s.custom);if(s.custom){const c=clone(s.custom),blocks=[];if(c.warmup?.value>0)blocks.push({...baseBlock('warmup',c.sport),work:c.warmup});blocks.push({stage:'main',kind:'interval',reps:c.reps,work:c.work,recovery:c.recovery,lastRecovery:c.lastRecovery,prescription:c.prescription,intensity:c.intensity});if(c.cooldown?.value>0)blocks.push({...baseBlock('cooldown',c.sport),work:c.cooldown});return {name:c.name,sport:c.sport,classification:c.classification,notes:c.notes||'',blocks};}const t=templateFor(s);const blocks=['warmup','main','cooldown'].flatMap(stage=>(t[stage]||[]).map(b=>b.kind==='interval'?{stage,kind:'interval',reps:b.reps,work:b.work_distance_m!=null?{value:b.work_distance_m,unit:'m'}:{value:b.work_duration_min,unit:'min'},recovery:b.recovery_distance_m!=null?{value:b.recovery_distance_m,unit:'m'}:{value:b.recovery_duration_min||0,unit:'min'},lastRecovery:b.lastRecovery!==false,prescription:'zone',intensity:{zone:b.work_zone||'E'}}:{stage,kind:'continuous',work:b.distance_km!=null?{value:b.distance_km,unit:'km'}:{value:b.duration_min,unit:'min'},prescription:'zone',intensity:{zone:b.zone||'E'}}));return {name:t.name,sport:s.sport||'run',classification:s.classification||'E',notes:t.description||'',blocks};}
function prescriptionText(b,sport){const i=b.intensity||{};return b.prescription==='pace'?`${i.paceFast}–${i.paceSlow} min/${sport==='swim'?'100 m':'km'}`:b.prescription==='rpe'?`PSE ${i.rpe}/10`:b.prescription==='hr'?`${i.hrMin}–${i.hrMax} bpm`:b.prescription==='power'?`${i.powerMin}–${i.powerMax} W`:b.prescription==='powerPct'?`${i.percentMin}–${i.percentMax}% ${i.basis}`:`Zona ${i.zone||'E'}`;}
function displayedMeasure(measure,sport){
  if(['bike','swim'].includes(sport)&&measure?.unit==='min'&&measure.value>0&&measure.value<5&&!Number.isInteger(measure.value)){
    const seconds=measure.value*60,rounded=Math.round(seconds);
    if(rounded>0&&Math.abs(seconds-rounded)<1e-7)return {value:rounded,unit:'s'};
  }
  return measure;
}
function blockText(b,sport){
  const work=displayedMeasure(b.work,sport),recovery=displayedMeasure(b.recovery??{value:0,unit:'min'},sport);
  const repeats=b.kind==='interval'?`${b.reps} × `:'';
  const pause=b.kind==='interval'?` · recuperação ${amount(recovery.value,recovery.unit)}${b.lastRecovery?' (inclui a última)':' (entre estímulos)'}`:'';
  const stroke=sport==='swim' && b.stroke?SWIM_STROKES[b.stroke]+' · ':'';
  return `${stroke}${repeats}${amount(work.value,work.unit)} · ${prescriptionText(b,sport)}${pause}`;
}
function summary(s){const session=customFromSlot(s);return session.blocks.filter(b=>b.stage==='main').map(b=>blockText(b,session.sport)).join(' + ');}
function calendarSessionAttributes(s,week){return `data-calendar-session="${esc(s.id)}" data-session-class="${esc(s.classification||'E')}" data-calendar-week="${week}" draggable="${canEditPlan()?'true':'false'}" title="${canEditPlan()?'Abrir para editar a sessão. Arraste para mudar o dia.':'Abrir detalhes da sessão.'}${s.combination&&canEditPlan()?' Ao arrastar, todas as etapas do combinado serão movidas juntas.':''}"`;}
function calendarSessionMenu(s,week){return canEditPlan()?`<button type="button" class="calendar-menu-button" data-calendar-menu="session" data-calendar-session="${esc(s.id)}" data-calendar-week="${week}" aria-haspopup="menu" aria-label="Opções da sessão: ${esc(sessionName(s))}">⋯</button>`:'';}
function calendarDayAttributes(week,day){return `data-calendar-week="${week}" data-calendar-day="${day}"${canEditPlan()?` tabindex="0" aria-label="${esc(formatDate(dateAt(week,day),{weekday:'long',day:'numeric',month:'long'}))}. Opções do dia pelo botão direito ou Shift F10."`:''}`;}
function calendarDayMenu(week,day){return canEditPlan()?`<button type="button" class="calendar-menu-button calendar-day-menu" data-calendar-menu="day" data-calendar-week="${week}" data-calendar-day="${day}" aria-haspopup="menu" aria-label="Opções do dia ${esc(formatDate(dateAt(week,day)))}">⋯</button>`:'';}

function renderSessionCard(s){const c=s.classification||'E';return `<button class="session-card${selectedId===s.id?' selected':''}" data-action="select-session" data-week="${selectedWeek}" data-id="${esc(s.id)}" ${calendarSessionAttributes(s,selectedWeek)}><span class="sport-icon">${sportIcon(s.sport)}</span><span class="session-copy">${s.combination?`<span class="combination-label">${esc(s.combination.name)} · etapa ${s.combination.order}${s.combination.transitionMinutes?` · transição antes: ${fmt(s.combination.transitionMinutes)} min`:''}</span>`:''}<strong>${s.time?`${esc(s.time)} · `:''}${esc(sessionName(s))}</strong><span class="session-meta">${isStrengthAllocation(s)?'Dia reservado · sem prescrição':`<span class="class-tag">${esc(c)}</span>${esc(SPORT_NAMES[s.sport]||s.sport)} · ${esc(summary(s))}`}</span></span></button>`;}
function chart(s){const blocks=customFromSlot(s).blocks;let bars='';for(const b of blocks){const n=b.kind==='interval'?Math.min(b.reps,12):1;for(let i=0;i<n;i++){bars+=`<span class="${b.stage==='main'?'work':'outer'}" style="--height:${b.stage==='main'?b.intensity?.zone==='R'?95:75:25}%"></span>`;if(b.kind==='interval'&&(i<n-1||b.lastRecovery))bars+='<span class="recovery" style="--height:25%"></span>';}}return `<div class="chart" role="img" aria-label="Sequência ilustrativa dos blocos"><div class="chart-bars">${bars}</div></div><p class="chart-caption">Sequência ilustrativa · sem escala de duração${blocks.some(b=>b.reps>12)?' · até 12 repetições exibidas':''}</p>`;}
function stages(s){const session=customFromSlot(s);
  const pool=session.sport==='swim'&&session.poolLengthMeters!==undefined?
    `<p class="swim-context">${session.poolLengthMeters?`Piscina de ${esc(session.poolLengthMeters)} m`:'Águas abertas'}</p>`:'';
  return pool+session.blocks.map((b,i)=>`<div class="stage ${b.stage==='main'?'work-stage':''}"><span class="stage-number">${i+1}</span><div><strong>${{warmup:'Aquecimento',main:'Parte principal',cooldown:'Desaquecimento'}[b.stage]}</strong><p>${esc(blockText(b,session.sport))}</p>${b.zoneSnapshot?`<small class="subtle">Zona aplicada · ${esc(b.zoneSnapshot.profileName)} / ${esc(b.zoneSnapshot.zone.name)}</small>`:''}</div></div>`).join('');}
function fitnessActionMarkup(session){
  if(!canEditPlan())return '';
  const sport=session?.sport;
  const suggested=sport==='swim'?'CSS':sport==='bike'?'FTP':sport==='strength'||sport==='other'?'LTHR':'LTP';
  const pending=(currentProfile?.alerts||[]).filter(item=>['missing','due','invalid'].includes(item.status));
  const relevant=session?pending.filter(item=>item.metric===suggested):pending;
  const metric=relevant.find(item=>item.metric===suggested)?.metric||relevant[0]?.metric||suggested;
  const labels=relevant.map(item=>METRIC_INFO[item.metric]?.label||item.metric);
  const actions=metric==='CSS'?[['manual','Registrar CSS']]:[['manual','Inserir valor manual'],['estimate','Estimar pelos treinos'],['schedule','Agendar teste']];
  return `<section class="fitness-action-box" aria-label="Aptidão e testes"><strong>${relevant.length?'Avaliação de aptidão pendente':'Aptidão e testes'}</strong>${labels.length?`<p>${esc(new Intl.ListFormat('pt-BR').format(labels))}</p>`:''}<div class="fitness-action-buttons">${actions.map(([mode,label])=>`<button type="button" class="btn small" data-action="fitness-workflow" data-id="${esc(currentPlan.athleteId)}" data-metric="${esc(metric)}" data-sport="${esc(sport)}" data-fitness-mode="${mode}">${label}</button>`).join('')}</div></section>`;
}
function findCalendarSession(week,sessionId){
  if(!state||!Number.isInteger(week)||week<1||week>state.totalWeeks)throw Error('Semana fora do planejamento.');
  const session=(state.schedule[week]||[]).find(s=>s.id===sessionId);
  if(!session)throw Error('A sessão não está mais disponível neste dia. Atualize o calendário e tente novamente.');
  return session;
}
function openCalendarSession({week,sessionId}){
  if(!identity||networkBusy||dialog.open)return;
  const session=findCalendarSession(week,sessionId);
  selectedWeek=week;selectedId=sessionId;addTargetDay=null;render();
  // Restore a real focus origin after render replaces the calendar DOM.
  [...app.querySelectorAll('[data-action="select-session"]')].find(el=>el.dataset.id===sessionId)?.focus();
  if(canEditPlan())sessionEditor(sessionId);else renderSessionDetails(session);
}
function renderSessionDetails(session){
  const custom=customFromSlot(session);editDirty=false;
  if(isStrengthAllocation(session)){
    openDialog(`${modalHead(esc(custom.name),esc(formatDate(dateAt(selectedWeek,session.day))))}<div class="dialog-body"><p>Dia reservado para musculação. Aguarde as orientações do treinador.</p></div><footer class="dialog-foot"><button class="btn" data-action="close">Fechar detalhes</button></footer>`);
    return;
  }
  openDialog(`${modalHead(esc(sessionName(session)),`${esc(dayName(selectedWeek,session.day))} · ${esc(formatDate(dateAt(selectedWeek,session.day)))}${session.time?` · ${esc(session.time)}`:''} · ${esc(SPORT_NAMES[session.sport]||session.sport)}`)}<div class="dialog-body">${session.combination?`<div class="combination-info"><strong>${esc(session.combination.name)}</strong><span>Etapa ${session.combination.order}${session.combination.transitionMinutes?` · transição antes: ${fmt(session.combination.transitionMinutes)} min`:''}</span></div>`:''}${chart(session)}<div class="inspector-stages">${stages(session)}</div><div class="load-box">${loadMarkup(session)}</div><div class="note">${esc(custom.notes||'Sem orientações adicionais.')}</div>${hasExecutions()?`<button class="btn execution-entry" data-action="execution" data-id="${esc(session.id)}">Execução e comentários</button>`:''}</div><footer class="dialog-foot"><button class="btn" data-action="close">Fechar detalhes</button></footer>`);
}
function requireCalendarEditing(){if(!canEditPlan())throw Error('Este planejamento está disponível apenas para consulta.');if(networkBusy||dialog.open)throw Error('Conclua a operação em andamento antes de alterar o calendário.');}
function applyCalendarChange(document,{week,sessionId,message,openWeek=false,followDate=null}){
  const old=state,oldWeek=selectedWeek,oldId=selectedId,oldMode=calendarMode,oldMonth=monthDate;
  state=document;selectedWeek=week;selectedId=sessionId;
  if(followDate && calendarMode==='month')monthDate=followDate;
  if(openWeek){calendarMode='week';monthDate=dateAt(week);}
  persist();render();
  toast(message,()=>{state=old;selectedWeek=oldWeek;selectedId=oldId;calendarMode=oldMode;monthDate=oldMonth;persist();render();});
}
function chooseCalendarDate({week,sessionId}){
  requireCalendarEditing();
  const session=findCalendarSession(week,sessionId),revision=localRevision,planId=currentPlan.id;
  const date=(w,d)=>dateAt(w,d).toISOString().slice(0,10);
  const start=date(1,1),end=date(state.totalWeeks,7);
  const hint=session.combination?'Todas as etapas do combinado serão movidas juntas.':'O horário e os blocos serão preservados.';
  openDialog(`${modalHead('Mover para outra data',esc(sessionName(session)))}
    <form id="calendar-move"><div class="dialog-body">
      ${field('Data de destino','destination',date(week,session.day),'date',hint,`min="${start}" max="${end}" required`)}
      <p role="alert"></p>
    </div><footer class="dialog-foot">
      <button type="button" class="btn" data-action="close">Cancelar</button>
      <button type="submit" class="btn primary">Mover no rascunho</button>
    </footer></form>`);
  dialog.querySelector('#calendar-move').addEventListener('submit',event=>{
    event.preventDefault();
    const form=event.currentTarget;
    try{
      if(!canEditPlan() || networkBusy || planId!==currentPlan?.id || revision!==localRevision)throw Error('Reabra a sessão no planejamento atualizado.');
      const offset=(Date.parse(form.elements.destination.value)-Date.parse(start))/86400000;
      const targetWeek=Math.floor(offset/7)+1,targetDay=offset%7+1;
      const result=moveCalendarSession(state,{sourceWeek:week,sessionId,targetWeek,targetDay});
      closeDialog();
      if(result.changed)applyCalendarChange(result.document,{week:targetWeek,sessionId,followDate:dateAt(targetWeek,targetDay),message:'Treino movido no rascunho.'});
    }catch(error){form.querySelector('[role=alert]').textContent=errorMessage(error);}
  });
}
function moveCalendarSlot({sourceWeek,sessionId,targetWeek,targetDay}){
  requireCalendarEditing();
  const result=moveCalendarSession(state,{sourceWeek,sessionId,targetWeek,targetDay});
  if(!result.changed)return;
  applyCalendarChange(result.document,{week:targetWeek,sessionId,message:result.movedIds.length>1?'Todas as etapas do combinado foram movidas no rascunho.':'Sessão movida no rascunho.'});
}
function copyCalendarSlot({week,sessionId}){
  requireCalendarEditing();const session=findCalendarSession(week,sessionId);
  // Resolve library templates now: later source edits never alter the clipboard.
  const snapshot=copyCalendarSession({id:session.id,day:session.day,sport:session.sport,classification:session.classification,time:session.time,custom:customFromSlot(session)});
  toast('Sessão copiada. No dia de destino, use o botão direito ou ⋯ e escolha Colar sessão.');return snapshot;
}
function pasteCalendarSlot({snapshot,week,day}){
  requireCalendarEditing();const result=pasteCalendarSession(state,{snapshot,targetWeek:week,targetDay:day,idFactory:uid});
  applyCalendarChange(result.document,{week,sessionId:result.sessionId,message:'Cópia independente adicionada ao rascunho. Clique nela para editar.'});
}

function renderInspector(){
  const s=(state.schedule[selectedWeek]||[]).find(s=>s.id===selectedId);
  if(!s)return `<aside class="inspector panel">${fitnessActionMarkup()}<h3>Uma semana com espaço para evoluir.</h3><p class="subtle">${canEditPlan()?'Escolha um dia e adicione sessões da biblioteca ou monte um treino.':'Selecione uma sessão para consultar os detalhes.'}</p></aside>`;
  const c=customFromSlot(s),reservation=isStrengthAllocation(s);
  const prescription=reservation?'<p class="note">Dia reservado para musculação. A prescrição pode ser definida no calendário.</p>':`${fitnessActionMarkup(s)}${chart(s)}<div class="inspector-stages">${stages(s)}</div><div class="load-box" data-load-id="${esc(s.id)}">${loadMarkup(s)}</div><div class="note">${esc(c.notes||'Sem orientações adicionais.')}</div>${hasExecutions()?`<button class="btn execution-entry" data-action="execution" data-id="${esc(s.id)}">Execução e comentários</button><p class="footer-minor">Acompanhamento da versão publicada; alterações do rascunho não modificam a prescrição registrada.</p>`:'<p class="footer-minor">Publique este plano para registrar a execução e conversar sobre as sessões.</p>'}`;
  return `<aside class="inspector panel"><p class="eyebrow">Sessão selecionada</p><h3>${esc(c.name)}</h3><p class="subtle">${dayName(selectedWeek,s.day)} · ${formatDate(dateAt(selectedWeek,s.day))}${s.time?` · ${esc(s.time)}`:''} · ${esc(SPORT_NAMES[c.sport]||c.sport)}</p>${s.combination?`<div class="combination-info"><strong>${esc(s.combination.name)}</strong><span>Etapa ${s.combination.order}${s.combination.transitionMinutes?` · transição antes: ${fmt(s.combination.transitionMinutes)} min`:''}</span><small>A carga e a execução são registradas em cada etapa.</small></div>`:''}${prescription}${canEditPlan()?`<div class="inspector-buttons"><button class="btn" data-action="session-edit" data-id="${esc(s.id)}">${icon('edit')}${reservation?'Definir sessão':'Personalizar'}</button><button class="btn" data-action="move-session" data-id="${esc(s.id)}">${s.combination?'Mover combinado':'Mudar dia'}</button>${s.combination?`<button class="btn" data-action="edit-combination" data-id="${esc(s.id)}">Editar combinado</button>`:''}<button class="icon-btn" data-action="delete-session" data-id="${esc(s.id)}" aria-label="Remover sessão">${icon('trash')}</button></div>`:''}</aside>`;
}
function loadMarkup(s){const editable=canEditPlan(),frozen=currentPlan.loadsFrozen===true,result=editable?loadCache.get(s.id):currentPlan.loads?.[s.id];if(!result)return editable?'<strong>Carga estimada</strong><p>Calculando com as avaliações disponíveis…</p>':frozen?'<strong>Carga da publicação</strong><p>Esta versão não possui carga registrada. O treinador pode revisar e publicar uma nova versão.</p>':'<strong>Carga estimada</strong><p>Estimativa não disponível para esta sessão.</p>';const tss=String(result.method).startsWith('tss-'),legacy=result.method==='normalized-block-load-v1';return `<strong>${tss?'TSS estimado':legacy?'Índice normalizado anterior':'Carga'} · ${frozen?'registrado na publicação':'avaliações atuais'}</strong>${result.available?`<p class="load-points">${fmt(result.points)} <small>${tss?'TSS estimado':'pontos'}</small></p><p>${fmt(result.durationMinutes)} min estimados · referência ${esc(result.basis||'—')}</p>`:`<p>${esc(result.reason||'Avaliação insuficiente para calcular a carga.')}</p>`}${(result.warnings||[]).length?`<ul>${result.warnings.map(w=>`<li>${esc(w)}</li>`).join('')}</ul>`:''}<small>${legacy?'Cálculo anterior preservado; estes pontos não são TSS e não alimentam o histórico de ATL, CTL e TSB.':esc(loadMethodLabel(result.method))+'. A projeção não substitui o registro da atividade realizada.'}</small>`;}

async function queueVisibleLoads(){if(!canEditPlan()||calendarMode!=='week')return;const s=(state.schedule[selectedWeek]||[]).find(s=>s.id===selectedId);if(!s||isStrengthAllocation(s)||loadCache.has(s.id)||loadingLoads.has(s.id))return;const revision=localRevision,planId=currentPlan.id,athleteId=currentAthleteId();loadingLoads.add(s.id);try{const result=await api(`/api/athletes/${encodeURIComponent(athleteId)}/load`,{method:'POST',body:{session:s}});if(revision===localRevision&&planId===currentPlan?.id){loadCache.set(s.id,result);for(const el of app.querySelectorAll('[data-load-id]'))if(el.dataset.loadId===s.id)el.innerHTML=loadMarkup(s);}}catch(e){if(revision===localRevision&&planId===currentPlan?.id){loadCache.set(s.id,{available:false,reason:errorMessage(e)});for(const el of app.querySelectorAll('[data-load-id]'))if(el.dataset.loadId===s.id)el.innerHTML=loadMarkup(s);}}finally{loadingLoads.delete(s.id);if(revision!==localRevision&&planId===currentPlan?.id&&view==='plan')queueVisibleLoads();}}

function libraryItems(){return [...library.map(t=>({...t,sport:t.sport||'run',source:'global'})),...personalSessions.map(t=>({...t,sport:t.session.sport,description:t.session.notes||'',source:'personal'}))];}
function filteredLibraryItems(){
  return libraryItems().filter(item=>(!librarySport||item.sport===librarySport)&&
    (libraryScope==='all'||item.source===libraryScope)&&(!libraryLevel||item.levels?.includes(libraryLevel)));
}
function levelBadges(levels){return `<div class="level-badges">${(levels||[]).map(l=>`<span class="level-badge ${l}">${esc(LEVELS[l]||l)}</span>`).join('')}</div>`;}
function renderLibrary(){
  if(!currentAthleteId())return '<div class="panel empty-state">Conecte um atleta para gerenciar uma biblioteca particular.</div>';
  if(!hasAthleteContext())return '<div class="panel empty-state">Abra novamente a biblioteca para carregar os dados deste atleta.</div>';
  const athleteName=state?.athlete||currentProfile?.profile?.name||'o atleta';
  const options=!currentPlan&&identity.role==='coach'&&athletes.length?selectField('Atleta','libraryAthlete',libraryAthleteId,athletes.map(a=>[a.id,a.name])):'';
  const items=filteredLibraryItems(),types=librarySport==='bike'?CYCLING_TYPES:SESSION_TYPES;
  return `<div class="page-heading"><div><p class="eyebrow">Biblioteca de sessões</p><h1>Escolha a intenção do treino.</h1>
  <p class="subtle">Modelos de corrida e ciclismo e sessões personalizadas para ${esc(athleteName)}.</p>
  ${state&&addTargetDay?`<p class="session-target">Dia escolhido: ${dayName(selectedWeek,addTargetDay)} · ${formatDate(dateAt(selectedWeek,addTargetDay))}, semana ${selectedWeek}. A nova sessão será independente das demais.</p>`:''}</div>
  ${canEditSessionLibrary()?`<div class="button-group"><button class="btn" data-action="new-session">${icon('plus')}Criar sessão</button><button class="btn primary" data-action="session-generator" data-sport="${esc(librarySport)}">Gerar sessão</button></div>`:''}</div>
  <div class="filters">${options}<label for="library-sport" class="visually-hidden">Modalidade</label><select id="library-sport" class="filter-select">
  <option value="">Todas as modalidades</option>${Object.entries(LIBRARY_SPORTS).map(([sport,label])=>`<option value="${sport}" ${librarySport===sport?'selected':''}>${esc(label)}</option>`).join('')}</select>
  <label for="library-scope" class="visually-hidden">Origem das sessões</label><select id="library-scope" class="filter-select"><option value="all" ${libraryScope==='all'?'selected':''}>Todas as sessões</option><option value="global" ${libraryScope==='global'?'selected':''}>Biblioteca do sistema</option><option value="personal" ${libraryScope==='personal'?'selected':''}>Biblioteca deste atleta</option></select>
  <label for="level-filter" class="visually-hidden">Nível do atleta</label><select id="level-filter" class="filter-select"><option value="">Todos os níveis</option>${Object.entries(LEVELS).map(([v,l])=>`<option value="${v}" ${libraryLevel===v?'selected':''}>${l}</option>`).join('')}</select></div>
  <div class="type-grid" aria-label="Tipos de treinamento">${Object.entries(types).map(([type,label])=>`<button class="type-card ${libraryType===type?'active':''}" data-action="library-type" data-type="${type}" aria-pressed="${libraryType===type}"><strong>${esc(label)}</strong><span>${items.filter(t=>t.type===type).length} sessões</span></button>`).join('')}</div>
  ${libraryType?`<div class="section-top"><h2>${esc(types[libraryType])}</h2><button class="inline-link" data-action="clear-type">Ver tipos</button></div><div class="search library-search">${icon('search')}<label for="session-search" class="visually-hidden">Buscar sessões deste tipo</label><input class="search-input" id="session-search" type="search" placeholder="Buscar nome ou descrição…" value="${esc(librarySearch)}"></div><p class="pagination-note" id="library-count"></p><div class="library-grid" id="library-cards"></div><div id="library-more" class="load-more"></div>`:'<div class="panel empty-state">Selecione um tipo de treinamento acima para explorar suas sessões.</div>'}
  <p class="footer-minor">Ajuste a duração e a intensidade ao histórico do atleta.</p>`;
}
async function changeLibraryAthlete(select){
  const previous=libraryAthleteId,id=select.value;
  if(id===previous)return;
  setBusy(true);
  try{
    const snapshot=await athleteContextLoader.load(id);
    if(!snapshot||view!=='library'||currentPlan||!canPlan())return;
    libraryAthleteId=id;
    setAthleteContext(snapshot);render();
  }catch(error){toast(errorMessage(error));}
  finally{
    if(libraryAthleteId!==id)select.value=previous??'';
    setBusy(false);
  }
}
function bindFilters(){
  if(view!=='library')return;
  app.querySelector('[name=libraryAthlete]')?.addEventListener('change',event=>{void changeLibraryAthlete(event.target);});
  app.querySelector('#library-sport')?.addEventListener('change',e=>{librarySport=e.target.value;librarySearch='';libraryLimit=24;render();});
  app.querySelector('#library-scope')?.addEventListener('change',e=>{libraryScope=e.target.value;libraryLimit=24;render();});
  app.querySelector('#level-filter')?.addEventListener('change',e=>{libraryLevel=e.target.value;libraryLimit=24;render();});
  app.querySelector('#session-search')?.addEventListener('input',e=>{librarySearch=e.target.value;libraryLimit=24;renderLibraryCards();});
  renderLibraryCards();
}
function renderLibraryCards(){
  const cards=app.querySelector('#library-cards');if(!cards)return;
  const searchable=value=>value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const q=searchable(librarySearch);
  const items=filteredLibraryItems().filter(t=>t.type===libraryType&&searchable(`${t.name} ${t.description||''} ${t.code||''}`).includes(q));
  app.querySelector('#library-count').textContent=`${items.length} sessões`;
  cards.innerHTML=items.length?items.slice(0,libraryLimit).map(t=>`<article class="library-card"><span class="library-origin">${esc(LIBRARY_SPORTS[t.sport]||t.sport)} · ${t.source==='personal'?'Biblioteca deste atleta':'Biblioteca do sistema'}</span><h3>${esc(t.name)}</h3>${levelBadges(t.levels)}<p>${esc(t.description||'Sessão personalizável.')}</p><footer><span>${esc(t.targetModes?.join(' · ')||t.code||SESSION_TYPES[t.type])}</span><button class="btn small" data-action="template-detail" data-source="${t.source}" data-id="${esc(t.id)}">Ver sessão</button></footer></article>`).join(''):'<div class="empty-state">Nenhuma sessão encontrada com estes filtros.</div>';
  app.querySelector('#library-more').innerHTML=items.length>libraryLimit?'<button class="btn" data-action="load-more">Mostrar mais sessões</button>':'';
}
function slotForLibrary(id,source){
  if(source==='personal'){
    const item=personalSessions.find(row=>row.id===id);
    if(!item)throw Error('Sessão personalizada não encontrada.');
    return {sport:item.session.sport,classification:item.session.classification,custom:clone(item.session)};
  }
  const template=libraryById[id];
  if(!template)throw Error('Modelo não encontrado.');
  if(template.sport==='bike'){
    const settings=dialog.querySelector('#cycling-template-settings');
    const selection=settings?.dataset.templateId===id?settings:null;
    const mode=selection?.querySelector('#cycling-target').value??'PSE';
    const lthr=selection?.querySelector('#cycling-lthr')?.valueAsNumber;
    const custom=materializeCyclingSession(template,mode,lthr);
    return {sport:custom.sport,classification:custom.classification,custom};
  }
  return {templateId:template.id,sport:'run',classification:template.type==='easy'?'E':template.type==='long'?'L':'Q1'};
}
function templateDetail(id,source){
  const template=source==='personal'?personalSessions.find(item=>item.id===id):libraryById[id];
  if(!template)throw Error('Modelo não encontrado.');
  const modes=source==='global'?template.targetModes:null;
  const sport=template.session?.sport??template.sport??'run';
  const type=(sport==='bike'?CYCLING_TYPES:SESSION_TYPES)[template.type];
  editDirty=false;
  openDialog(`${modalHead(esc(template.name),`${esc(LIBRARY_SPORTS[sport])} · ${esc(type)}`)}<div class="dialog-body">
  ${levelBadges(template.levels)}<p class="note">${esc(template.description||template.session?.notes||'')}</p>
  ${modes?`<section class="form-section" id="cycling-template-settings" data-template-id="${esc(id)}"><div class="form-grid">
  <div class="field"><label for="cycling-target">Prescrever por</label><select id="cycling-target">${modes.map(mode=>`<option value="${esc(mode)}">${esc(CYCLING_TARGET_LABELS[mode])}</option>`).join('')}</select></div>
  ${modes.includes('FC')?`<div id="cycling-lthr-field" hidden><div class="field"><label for="cycling-lthr">FC de limiar no ciclismo (bpm)</label><input id="cycling-lthr" type="number" min="${CYCLING_LTHR_RANGE.min}" max="${CYCLING_LTHR_RANGE.max}" step="any" aria-describedby="cycling-lthr-hint"><small id="cycling-lthr-hint">Informe o valor avaliado no ciclismo.</small></div></div>`:''}
  </div><p id="cycling-target-feedback" class="footer-minor" role="status"></p></section>`:''}
  <div id="template-preview"></div>${template.rationale?`<p class="footer-minor">${esc(template.rationale)}</p>`:''}</div>
  <footer class="dialog-foot"><button class="btn" data-action="close">Fechar</button>${canEditSessionLibrary()?`<div class="button-group"><button class="btn" data-action="customize-template" data-source="${source}" data-id="${esc(id)}">Personalizar${source==='personal'?' / atualizar':''}</button>${canEditPlan()?`<button class="btn primary" data-action="use-template" data-source="${source}" data-id="${esc(id)}">Adicionar à semana ${selectedWeek}</button>`:''}</div>`:''}</footer>`);
  const preview=dialog.querySelector('#template-preview'),target=dialog.querySelector('#cycling-target');
  const lthrField=dialog.querySelector('#cycling-lthr-field'),feedback=dialog.querySelector('#cycling-target-feedback');
  const actions=dialog.querySelectorAll('[data-action="customize-template"],[data-action="use-template"]');
  function updatePreview(){
    if(lthrField)lthrField.hidden=target.value!=='FC';
    try{
      const slot=slotForLibrary(id,source);
      const total=modes?`<p class="subtle">${fmt(sessionTotals(slot.custom).durationMin)} min no total</p>`:'';
      preview.innerHTML=total+chart(slot)+stages(slot);
      if(feedback)feedback.textContent='';
      actions.forEach(button=>{button.disabled=false;});
    }catch(error){
      if(!feedback)throw error;
      preview.innerHTML='';
      feedback.textContent=errorMessage(error);
      actions.forEach(button=>{button.disabled=true;});
    }
  }
  target?.addEventListener('change',updatePreview);
  dialog.querySelector('#cycling-lthr')?.addEventListener('input',updatePreview);
  updatePreview();
}
let pendingLibraryType='easy',pendingLibraryLevels=['beginner'];
function editSessionBlocks(action,button){pendingSession=collectSession();const i=Number(button.dataset.index);if(action==='add-block'){const at=pendingSession.blocks.findIndex(b=>b.stage==='cooldown');pendingSession.blocks.splice(at<0?pendingSession.blocks.length:at,0,baseBlock('main',pendingSession.sport));}else if(action==='remove-block'&&pendingSession.blocks.length>1)pendingSession.blocks.splice(i,1);else if(action==='move-block'){const j=i+Number(button.dataset.step);[pendingSession.blocks[i],pendingSession.blocks[j]]=[pendingSession.blocks[j],pendingSession.blocks[i]];}editDirty=true;renderSessionEditor();}
function chooseSessionSport(){
  const count=(state.schedule[selectedWeek]||[]).filter(s=>s.day===addTargetDay).length;
  if((state.schedule[selectedWeek]||[]).length>=28){toast('Esta semana já contém 28 sessões. Remova uma sessão ou escolha outra semana.');return;}
  editDirty=false;
  openDialog(`${modalHead('Adicionar sessão',`${dayName(selectedWeek,addTargetDay)} · ${formatDate(dateAt(selectedWeek,addTargetDay))} · semana ${selectedWeek}`)}<div class="dialog-body">${availabilityLabel(selectedWeek,addTargetDay)}<p class="subtle">Este dia já tem ${count} sessão(ões). Escolha a modalidade da nova sessão. Você pode adicionar corrida, bicicleta, natação e musculação no mesmo dia; cada sessão será independente.</p><div class="session-sport-options">${Object.entries(SPORT_NAMES).map(([sport,label])=>`<button class="session-sport-option" data-action="create-sport-session" data-sport="${sport}">${sportIcon(sport)}<strong>${label}</strong><span>Montar sessão</span></button>`).join('')}</div><p class="footer-minor">A disponibilidade do atleta é uma preferência. Todas as modalidades continuam disponíveis para o planejamento.</p></div><footer class="dialog-foot"><button class="btn" data-action="close">Cancelar</button><button class="btn" data-action="browse-session-library">Usar modelo da biblioteca</button><button class="btn primary" data-action="session-generator">Gerar sessão</button></footer>`);
}
function sessionEditor(id=null,libraryId=null,source='global',sport='run'){editDirty=false;editingId=id;editingPersonalId=source==='personal'?libraryId:null;let s;if(id)s=(state.schedule[selectedWeek]||[]).find(s=>s.id===id);else if(libraryId)s=slotForLibrary(libraryId,source);pendingTime=s?.time||'';pendingSession=s?customFromSlot(s):{name:`Nova sessão · ${SPORT_NAMES[sport]}`,sport,classification:'E',notes:'',blocks:[baseBlock('warmup',sport),baseBlock('main',sport),baseBlock('cooldown',sport)]};if(isStrengthAllocation(s))pendingSession={...pendingSession,name:'Musculação',notes:''};const metadata=libraryId?(source==='personal'?personalSessions.find(x=>x.id===libraryId):libraryById[libraryId]):s?.templateId?libraryById[s.templateId]:null;pendingLibraryType=metadata?.type||libraryType||'easy';pendingLibraryLevels=clone(metadata?.levels||[currentProfile?.profile?.level||'beginner']);renderSessionEditor();}
function measureFields(label,prefix,value){
  const sport=pendingSession?.sport,measure=displayedMeasure(value,sport);
  const units=[['min','min']];
  if(['bike','swim'].includes(sport))units.push(['s','s']);
  if(!['strength','other'].includes(sport))units.push(['m','m'],['km','km']);
  return `<div class="measure-pair">${field(label,prefix+'.value',measure?.value??0,'number','','min="0" max="100000" step="0.1" required')}${selectField('Unidade',prefix+'.unit',measure?.unit||'min',units)}</div>`;
}
function readSessionMeasure(form,prefix){
  const value=getNumber(form,prefix+'.value');
  const unit=form.elements.namedItem(prefix+'.unit')?.value;
  return unit==='s'?{value:value/60,unit:'min'}:{value,unit};
}
function swimPaceDefaults(){
  return {paceFast:'2:00',paceSlow:'2:10'};
}
function swimContext(s){
  const css=currentProfile?.metrics?.CSS;
  return `<section class="swim-context">
    ${selectField('Local da natação','poolLengthMeters',String(s.poolLengthMeters??25),[['25','Piscina de 25 m'],['50','Piscina de 50 m'],['20','Piscina de 20 m'],['0','Águas abertas']])}
    <p>${css?`CSS de ${esc(css.assessedAt.split('-').reverse().join('/'))} · ${swimTime(css.value)} min/100 m${currentProfile.alerts?.some(a=>a.metric==='CSS'&&a.status==='due')?' · reavaliação pendente':''}`:'CSS não informada. Para estimar a carga por ritmo, registre a CSS em Perfil e aptidão.'}</p>
    <small>Confira os ritmos iniciais e as distâncias. Use metros para as séries e segundos para as pausas. A recuperação por tempo conta como repouso.</small>
  </section>`;
}
function swimTime(seconds){
  const n=Math.round(seconds);
  return `${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`;
}
function swimPaceFields(p,x,i){
  const defaults=swimPaceDefaults();
  const paceField=(title,key)=>field(title+' · min:seg/100 m',p+'.'+key,x[key]??defaults[key],'text','','placeholder="1:45" pattern="[0-9]{1,2}:[0-5][0-9]" required');
  const css=currentProfile?.metrics?.CSS;
  return paceField('Ritmo rápido','paceFast')+paceField('Ritmo lento','paceSlow')+
    (css?`<button type="button" class="btn small" data-use-css="${i}">Usar CSS · ${swimTime(css.value)}/100 m</button>`:'');
}
function intensityFields(b,i){const p=`blocks.${i}.intensity`,n=(l,k,v,min,max,step='1')=>field(l,`${p}.${k}`,v,'number','',`min="${min}" max="${max}" step="${step}" required`),x=b.intensity||{};if(b.prescription==='pace'&&pendingSession.sport==='swim')return swimPaceFields(p,x,i);if(b.prescription==='pace')return field('Ritmo rápido · min:seg/km',p+'.paceFast',x.paceFast||'5:00','text','','placeholder="5:00" pattern="[0-9]{1,2}:[0-5][0-9]" required')+field('Ritmo lento · min:seg/km',p+'.paceSlow',x.paceSlow||'5:30','text','','placeholder="5:30" pattern="[0-9]{1,2}:[0-5][0-9]" required');if(b.prescription==='rpe')return n('PSE · 0 a 10','rpe',x.rpe??5,0,10,'0.5');if(b.prescription==='hr')return n('FC mínima · bpm','hrMin',x.hrMin??120,30,240)+n('FC máxima · bpm','hrMax',x.hrMax??150,30,240);if(b.prescription==='power')return n('Potência mínima · W','powerMin',x.powerMin??150,1,3000)+n('Potência máxima · W','powerMax',x.powerMax??200,1,3000);if(b.prescription==='powerPct')return n('Percentual mínimo','percentMin',x.percentMin??70,1,300,'0.1')+n('Percentual máximo','percentMax',x.percentMax??80,1,300,'0.1')+selectField('Referência de potência',p+'.basis',x.basis||currentProfile?.profile?.bikeBasis||'FTP',[['FTP','FTP'],['CP','Potência crítica (CP)']]);return selectField('Zona do estímulo',p+'.zone',x.zone||'E',[['E','E · leve'],['M','M · moderado'],['T','T · limiar'],['I','I · intervalado'],['R','R · repetição']]);}
function blockEditor(b,i){const p=`blocks.${i}`;return `<section class="block-editor"><div class="section-top"><h3>Bloco ${i+1}</h3><div class="button-group"><button type="button" class="btn small" data-action="move-block" data-index="${i}" data-step="-1" ${i===0?'disabled':''} aria-label="Subir bloco ${i+1}">↑</button><button type="button" class="btn small" data-action="move-block" data-index="${i}" data-step="1" ${i===pendingSession.blocks.length-1?'disabled':''} aria-label="Descer bloco ${i+1}">↓</button><button type="button" class="icon-btn" data-action="remove-block" data-index="${i}" ${pendingSession.blocks.length===1?'disabled':''} aria-label="Remover bloco ${i+1}">${icon('trash')}</button></div></div><div class="form-grid">${pendingSession.sport==='swim'?selectField('Estilo ou exercício',p+'.stroke',b.stroke||'free',Object.entries(SWIM_STROKES)):''}${selectField('Etapa',p+'.stage',b.stage,[['warmup','Aquecimento'],['main','Parte principal'],['cooldown','Desaquecimento']])}${selectField('Estrutura',p+'.kind',b.kind,[['continuous','Contínuo'],['interval','Intervalado']])}</div>${measureFields(b.kind==='interval'?'Estímulo de cada repetição':'Duração ou distância',p+'.work',b.work)}${b.kind==='interval'?`<div class="form-grid">${field('Repetições',p+'.reps',b.reps??5,'number','','min="1" max="100" step="1" required')}${measureFields('Recuperação',p+'.recovery',b.recovery||{value:1,unit:'min'})}</div><label class="check-label"><input type="checkbox" name="${p}.lastRecovery" ${b.lastRecovery?'checked':''}> Incluir recuperação após a última repetição</label>`:''}<div class="form-grid">${selectField('Intensidade',p+'.prescription',b.prescription,[...(['run','bike'].includes(pendingSession.sport)?[['zone','Zona']]:[]),...(pendingSession.sport==='swim'?[['pace','Ritmo · min/100 m']]:[]),...(pendingSession.sport==='run'?[['pace','Ritmo · min/km']]:[]),['rpe','PSE · 0 a 10'],['hr','Frequência cardíaca'],...(pendingSession.sport==='bike'?[['power','Potência · watts'],['powerPct','Percentual de FTP / CP']]:[])])}${intensityFields(b,i)}</div>${renderZonePicker(b,i,zoneProfilesByAthlete.get(currentAthleteId())||[],pendingSession.sport)}</section>`;}
function renderSessionEditor(){const s=pendingSession;openDialog(`${modalHead(s.allocationOnly?'Definir sessão de musculação':editingId?'Personalizar sessão':'Montar sessão de treino',s.allocationOnly?'Adicione os blocos para transformar o dia reservado em uma sessão prescrita.':'Edite todos os blocos, inclusive sessões contínuas e treinos com diferentes estímulos.')}<form id="session-form" novalidate><div class="dialog-body"><div id="error-summary" class="error-summary" role="alert"></div>${!editingId&&addTargetDay?`<p class="session-target">Dia escolhido: ${dayName(selectedWeek,addTargetDay)} · ${formatDate(dateAt(selectedWeek,addTargetDay))}, semana ${selectedWeek}. Confirme o dia e o horário na próxima etapa.</p>`:''}<div class="form-grid">${field('Nome da sessão','name',s.name,'text','','maxlength="100" required')}${selectField('Modalidade','sport',s.sport,Object.entries(SPORT_NAMES))}${selectField('Classificação','classification',s.classification,[['E','E · leve'],['L','L · longo'],['Q1','Q1 · qualidade principal'],['Q2','Q2 · qualidade complementar']])}</div>${field('Horário da sessão (opcional)','scheduledTime',pendingTime,'time','Horário local informativo; deixe vazio se não houver horário definido.')}<p class="footer-minor">${['strength','other'].includes(s.sport)?'Prescreva a duração em minutos e a intensidade por PSE ou frequência cardíaca. Descreva os exercícios nas orientações.':''}</p>${s.sport==='swim'?swimContext(s):''}${s.blocks.map(blockEditor).join('')}<button type="button" class="btn" data-action="add-block">${icon('plus')}Adicionar bloco</button><p class="footer-minor">As recuperações são leves. Use blocos separados para prescrever recuperações com intensidade específica.</p><div class="field session-notes"><label for="session-notes">Orientações para o atleta</label><textarea id="session-notes" name="notes" maxlength="1200">${esc(s.notes)}</textarea></div><section class="form-section"><h3>Biblioteca pessoal de ${esc(state?.athlete||currentProfile?.profile?.name||identity?.name)}</h3><p class="subtle">Salve esta adaptação para reutilizar em outros dias. Cada sessão adicionada ao calendário será uma cópia independente.</p>${selectField('Tipo de treinamento','libraryType',pendingLibraryType,Object.entries(SESSION_TYPES))}<fieldset class="level-options"><legend>Níveis apropriados</legend>${Object.entries(LEVELS).map(([v,l])=>`<label class="check-label"><input type="checkbox" name="libraryLevels" value="${v}" ${pendingLibraryLevels.includes(v)?'checked':''}>${l}</label>`).join('')}</fieldset><button type="button" class="btn" data-action="save-personal">${editingPersonalId?'Atualizar na biblioteca do atleta':'Salvar na biblioteca do atleta'}</button><p id="personal-save-status" role="status"></p></section></div><footer class="dialog-foot"><span class="subtle">${editingId?'Aplicar altera apenas esta sessão do rascunho.':state?'Escolha o dia depois de definir os blocos.':'Salve a sessão para reutilizar em um planejamento.'}</span><div class="button-group"><button type="button" class="btn" data-action="close">Cancelar</button>${state?`<button type="submit" class="btn primary">${editingId?'Aplicar ao calendário':'Escolher dia'}</button>`:''}</div></footer></form>`);const form=dialog.querySelector('#session-form');
form.addEventListener('click',event=>{
  const index=event.target.closest('[data-use-css]')?.dataset.useCss;
  if(index===undefined||!currentProfile?.metrics?.CSS)return;
  const target=swimTime(currentProfile.metrics.CSS.value);
  for(const key of ['paceFast','paceSlow'])form.elements.namedItem(`blocks.${index}.intensity.${key}`).value=target;
  editDirty=true;
});
form.addEventListener('change',e=>{if(e.target.dataset?.trainingZoneBlock!==undefined&&e.target.value){
  try{pendingSession=collectSession();const block=pendingSession.blocks[Number(e.target.dataset.trainingZoneBlock)];
  Object.assign(block,resolveZoneSelection(zoneProfilesByAthlete.get(currentAthleteId())||[],pendingSession.sport,e.target.value));
  editDirty=true;renderSessionEditor();}catch(error){toast(errorMessage(error));}
  return;
}if(e.target.name==='sport'||/blocks\.\d+\.(kind|prescription)$/.test(e.target.name)){pendingSession=collectSession();renderSessionEditor();if(e.target.name==='sport')toast('Modalidade alterada. Revise a duração e a intensidade de cada bloco.');}});form.addEventListener('input',updateZoneLabel);form.addEventListener('submit',saveSession);}
function readBlockIntensity(form,index){
  const intensity={};
  for(const key of ['zone','paceFast','paceSlow','rpe','hrMin','hrMax','powerMin','powerMax','percentMin','percentMax','basis']){
    const name=`blocks.${index}.intensity.${key}`,value=form.elements.namedItem(name)?.value;
    if(value!==undefined)intensity[key]=['zone','paceFast','paceSlow','basis'].includes(key)?value:getNumber(form,name);
  }
  return intensity;
}
function updateZoneLabel(event){
  const index=/^blocks\.(\d+)\.intensity\./.exec(event.target.name)?.[1];
  if(index===undefined)return;
  const form=event.currentTarget,note=form.querySelector(`[data-zone-block-label="${index}"]`),block=pendingSession.blocks[index];
  if(!note||!block?.zoneSnapshot)return;
  const snapshot=keepBlockZoneSnapshot(block,{...block,intensity:readBlockIntensity(form,index)},form.elements.namedItem('sport').value);
  note.textContent=snapshot?note.dataset.zoneApplied:'Alvo manual · a edição do alvo remove a referência à zona ao salvar.';
}
function collectSession(){
  const form=dialog.querySelector('#session-form');
  const value=key=>form.elements.namedItem(key)?.value;
  pendingLibraryType=value('libraryType');
  pendingLibraryLevels=[...form.querySelectorAll('[name="libraryLevels"]:checked')].map(e=>e.value);
  pendingTime=value('scheduledTime')||'';
  const sport=value('sport'),swim=sport==='swim',auxiliary=['strength','other'].includes(sport);
  const blocks=pendingSession.blocks.map((old,i)=>{
    const p=`blocks.${i}`,kind=value(p+'.kind'),prescription=value(p+'.prescription');
    const b={stage:value(p+'.stage'),kind,work:readSessionMeasure(form,p+'.work'),
      prescription,intensity:readBlockIntensity(form,i)};
    // Never reuse min/km as a min/100 m target (or the reverse).
    if(swim){
      b.stroke=value(p+'.stroke')||'free';
      if(pendingSession.sport!=='swim'||!['pace','rpe','hr'].includes(prescription)){
        b.prescription='pace';
        b.intensity=swimPaceDefaults();
        if(pendingSession.sport!=='swim')b.work=baseBlock(b.stage,sport).work;
      }
    }else if((sport==='run' && (['power','powerPct'].includes(prescription) ||
        (pendingSession.sport==='swim' && prescription==='pace'))) ||
        (sport==='bike' && prescription==='pace')){
      b.prescription='zone';
      b.intensity={zone:'E'};
    }else if(auxiliary){
      if(!['rpe','hr'].includes(b.prescription)){b.prescription='rpe';b.intensity={rpe:5};}
      if(b.work.unit!=='min')b.work={value:0,unit:'min'};
    }
    if(kind==='interval'){
      b.reps=value(p+'.reps')===undefined?5:getNumber(form,p+'.reps');
      b.recovery=value(p+'.recovery.value')===undefined?{value:swim?0.5:1,unit:'min'}:readSessionMeasure(form,p+'.recovery');
      b.lastRecovery=form.elements.namedItem(p+'.lastRecovery')?.checked??false;
      if(auxiliary && b.recovery.unit!=='min')b.recovery={value:0,unit:'min'};
    }
    const snapshot=keepBlockZoneSnapshot(old,b,sport);
    if(snapshot)b.zoneSnapshot=snapshot;
    return b;
  });
  return {name:value('name').trim(),sport,classification:value('classification'),notes:value('notes').trim(),
    ...(swim?{poolLengthMeters:Number(value('poolLengthMeters')??25)}:{}),blocks};
}
function saveSession(e){e.preventDefault();if(!canEditPlan()||networkBusy)return;if(editingId&&!(state.schedule[selectedWeek]||[]).some(s=>s.id===editingId)){toast('A sessão não está mais disponível. Feche a janela e abra o calendário novamente.');return;}const c=collectSession(),errors=validateSession(c);if(pendingTime&&!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(pendingTime))errors.push({field:'scheduledTime',message:'Use um horário válido em horas e minutos.'});showErrors(errors);if(errors.length)return;pendingSession=c;const slot={sport:c.sport,classification:c.classification,custom:clone(c),time:pendingTime};if(editingId){const old=clone(state),s=state.schedule[selectedWeek].find(s=>s.id===editingId);state.schedule[selectedWeek]=state.schedule[selectedWeek].map(x=>x.id===editingId?{id:s.id,day:s.day,...slot,...(s.combination?{combination:clone(s.combination)}:{})}:x);persist();closeDialog();render();toast('Sessão personalizada no rascunho.',()=>{state=old;persist();render();});}else pickDay(slot);}
async function savePersonal(){const c=collectSession(),errors=validateSession(c);if(!pendingLibraryLevels.length)errors.push({field:'libraryType',message:'Escolha ao menos um nível apropriado.'});showErrors(errors);if(errors.length)return;pendingSession=c;setBusy(true);try{const base=`/api/athletes/${encodeURIComponent(currentAthleteId())}/library`,result=await api(base+(editingPersonalId?'/'+encodeURIComponent(editingPersonalId):''),{method:editingPersonalId?'PUT':'POST',body:{name:c.name,type:pendingLibraryType,levels:pendingLibraryLevels,session:c}});editingPersonalId=result.personalSession.id;await loadAthleteContext();dialog.querySelector('#personal-save-status').textContent=state?'Sessão salva na biblioteca deste atleta. Aplique ao calendário para alterar o rascunho.':'Sessão salva na biblioteca deste atleta.';dialog.querySelector('[data-action="save-personal"]').textContent='Atualizar na biblioteca do atleta';toast('Sessão salva na biblioteca do atleta.');}catch(e){showErrors([{field:'name',message:errorMessage(e)}]);}finally{setBusy(false);}}
function combinationEditor(day,existingId=null){
  const all=sortSessions((state.schedule[selectedWeek]||[]).filter(s=>s.day===day));
  const current=all.filter(s=>s.combination?.id===existingId);
  const candidates=[...current,...all.filter(s=>!s.combination&&!isStrengthAllocation(s))];
  if(candidates.length<2){toast('Adicione pelo menos duas sessões independentes no mesmo dia para criar um combinado.');return;}
  editDirty=false;
  combinationDraft={id:existingId||uid(),existing:!!existingId,name:current[0]?.combination.name||'Treino combinado',day,week:selectedWeek,rows:candidates.map((s,i)=>({id:s.id,selected:existingId?s.combination?.id===existingId:i<2,transitionMinutes:s.combination?.transitionMinutes??2}))};
  renderCombinationEditor();
}
function collectCombination(){
  const form=dialog.querySelector('#combination-form');if(!form)return;
  combinationDraft.name=form.elements.namedItem('combinationName').value;
  for(const row of combinationDraft.rows){
    row.selected=form.elements.namedItem(`include.${row.id}`).checked;
    const input=form.elements.namedItem(`transition.${row.id}`);
    row.transitionMinutes=input.value===''?NaN:Number(input.value);
  }
  const first=combinationDraft.rows.find(r=>r.selected);if(first)first.transitionMinutes=0;
}
function renderCombinationEditor(){
  const draft=combinationDraft,first=draft.rows.find(r=>r.selected),list=state.schedule[draft.week];
  openDialog(`${modalHead(draft.existing?'Editar treino combinado':'Combinar sessões',`${dayName(draft.week,draft.day)} · ${formatDate(dateAt(draft.week,draft.day))}. Cada etapa conserva sua modalidade, blocos, carga e execução.`)}<form id="combination-form"><div class="dialog-body"><div id="combination-error" class="error-summary" role="alert"></div>${field('Nome do combinado','combinationName',draft.name,'text','','maxlength="100" required')}<p class="subtle">Selecione de 2 a 10 etapas e use as setas para ordenar. A transição é o intervalo antes da etapa seguinte; não gera carga adicional.</p><div class="combination-rows">${draft.rows.map((row,i)=>{const slot=list.find(s=>s.id===row.id);return `<div class="combination-row ${row.selected?'included':''}"><label class="combination-selection"><input type="checkbox" name="include.${esc(row.id)}" ${row.selected?'checked':''}><span><strong>${esc(sessionName(slot))}</strong><small>${esc(SPORT_NAMES[slot.sport])}${slot.time?` · ${esc(slot.time)}`:''}</small></span></label><div class="combination-order"><button type="button" class="btn small" data-combination-move="${esc(row.id)}" data-step="-1" ${i===0?'disabled':''} aria-label="Subir ${esc(sessionName(slot))}">↑</button><button type="button" class="btn small" data-combination-move="${esc(row.id)}" data-step="1" ${i===draft.rows.length-1?'disabled':''} aria-label="Descer ${esc(sessionName(slot))}">↓</button></div>${field('Transição antes · min',`transition.${row.id}`,row.id===first?.id?0:Number.isFinite(row.transitionMinutes)?row.transitionMinutes:'','number',row.id===first?.id?'Primeira etapa: sem transição anterior.':'',`min="0" max="120" step="0.5" ${row.id===first?.id?'readonly':''}`)}</div>`;}).join('')}</div><p class="footer-minor">Etapas desmarcadas permanecem como sessões independentes. Para usar sessões de outro combinado, desfaça primeiro o vínculo naquele grupo.</p></div><footer class="dialog-foot">${draft.existing?'<button type="button" class="btn" id="dissolve-combination">Desfazer combinado</button>':''}<div class="button-group"><button type="button" class="btn" data-action="close">Cancelar</button><button type="submit" class="btn primary">Aplicar combinado</button></div></footer></form>`);
  const form=dialog.querySelector('#combination-form');
  form.querySelectorAll('[type="checkbox"]').forEach(input=>input.addEventListener('change',()=>{collectCombination();editDirty=true;renderCombinationEditor();}));
  form.querySelectorAll('[data-combination-move]').forEach(button=>button.addEventListener('click',()=>{collectCombination();const i=draft.rows.findIndex(r=>r.id===button.dataset.combinationMove),j=i+Number(button.dataset.step);if(j<0||j>=draft.rows.length)return;[draft.rows[i],draft.rows[j]]=[draft.rows[j],draft.rows[i]];editDirty=true;renderCombinationEditor();}));
  form.addEventListener('submit',e=>{e.preventDefault();if(!canEditPlan()||networkBusy)return;try{collectCombination();const old=clone(state);state.schedule[draft.week]=applyCombination(state.schedule[draft.week],{id:draft.id,name:draft.name,stages:draft.rows.filter(r=>r.selected).map(r=>({id:r.id,transitionMinutes:r.transitionMinutes}))});persist();closeDialog();render();toast('Treino combinado aplicado. As etapas permanecem independentes para execução e carga.',()=>{state=old;persist();render();});}catch(error){form.querySelector('#combination-error').textContent=errorMessage(error);}});
  form.querySelector('#dissolve-combination')?.addEventListener('click',()=>{if(!canEditPlan()||networkBusy)return;const old=clone(state);state.schedule[draft.week]=dissolveCombination(state.schedule[draft.week],draft.id);persist();closeDialog();render();toast('Combinado desfeito; todas as sessões foram preservadas.',()=>{state=old;persist();render();});});
}

function pickDay(slot,moveId=null){
  const week=selectedWeek,target=addTargetDay,isCombined=!!(moveId&&slot.combination);
  if(!moveId&&(state.schedule[week]||[]).length>=28){toast('Esta semana já contém 28 sessões. Remova uma sessão ou escolha outra semana.');return;}
  editDirty=!!slot.custom&&!moveId;
  openDialog(`${modalHead(moveId?(isCombined?'Mover treino combinado':'Mudar dia da sessão'):'Escolher dia do treino',`Semana ${week} · ${weekRange(week)}. ${isCombined?'Todas as etapas do combinado serão movidas juntas.':'Você pode adicionar várias sessões no mesmo dia.'}`)}<div class="dialog-body">${!isCombined?field('Horário (opcional)','pickTime',slot.time||'','time','Horário local informativo.'):''}<div class="pick-days">${Array.from({length:7},(_,i)=>{const day=i+1,count=(state.schedule[week]||[]).filter(s=>s.day===day&&s.id!==moveId).length,available=availabilityAt(week,day,slot.sport);return `<button class="pick-day ${available===true?'preferred':''} ${target===day?'target-day':''}" data-pick-day="${day}"><strong>${dayName(week,day)} · ${formatDate(dateAt(week,day))}</strong>${availabilityLabel(week,day)}<small>${target===day?'Dia escolhido · ':''}${count} sessão(ões) neste dia${available===false?' · fora da preferência informada':''}</small></button>`;}).join('')}</div><p class="footer-minor">Preferências e horários não bloqueiam o agendamento. Cada inclusão cria uma sessão independente, mesmo em um dia já ocupado. Confira a sequência e as transições ao combinar sessões.</p></div><footer class="dialog-foot"><button class="btn" data-action="close">Cancelar</button></footer>`);
  dialog.querySelectorAll('[data-pick-day]').forEach(button=>button.addEventListener('click',()=>{
    if(!canEditPlan()||networkBusy)return;
    const day=Number(button.dataset.pickDay),old=clone(state),time=dialog.querySelector('[name="pickTime"]')?.value||'';
    if(moveId){state.schedule[week]=moveScheduledSession(state.schedule[week],moveId,day);if(!isCombined)state.schedule[week].find(s=>s.id===moveId).time=time;selectedId=moveId;}
    else{const s={...clone(slot),id:uid(),day,time};state.schedule[week].push(s);selectedId=s.id;}
    selectedWeek=week;addTargetDay=null;persist();closeDialog();view='plan';render();toast(moveId?(isCombined?'Todas as etapas do combinado foram movidas.':'Dia da sessão alterado.'):'Sessão adicionada ao rascunho.',()=>{state=old;persist();render();});
  }));
}
function field(label,name,value,type='text',helper='',attrs=''){const id='f-'+name.replaceAll('.','-');return `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${name}" type="${type}" value="${esc(value)}" aria-describedby="${id}-hint ${id}-error" ${attrs}><small id="${id}-hint">${helper}</small><span class="field-error" id="${id}-error" data-error="${name}"></span></div>`;}
function selectField(label,name,value,options,helper=''){const id='f-'+name.replaceAll('.','-');return `<div class="field"><label for="${id}">${label}</label><select id="${id}" name="${name}" aria-describedby="${id}-hint ${id}-error">${options.map(([v,l])=>`<option value="${esc(v)}" ${v===value?'selected':''}>${esc(l)}</option>`).join('')}</select><small id="${id}-hint">${helper}</small><span class="field-error" id="${id}-error" data-error="${name}"></span></div>`;}
function showErrors(errors){dialog.querySelectorAll('[aria-invalid]').forEach(e=>e.removeAttribute('aria-invalid'));dialog.querySelectorAll('[data-error]').forEach(e=>e.textContent='');const sum=dialog.querySelector('#error-summary');sum.innerHTML=errors.length?`<strong>Revise ${errors.length===1?'este ponto':'estes pontos'} antes de continuar.</strong><ul>${errors.map(e=>`<li>${esc(e.message)}</li>`).join('')}</ul>`:'';for(const err of errors){const input=[...dialog.querySelectorAll('[name]')].find(e=>e.name===err.field);input?.setAttribute('aria-invalid','true');const msg=[...dialog.querySelectorAll('[data-error]')].find(e=>e.dataset.error===err.field);if(msg)msg.textContent=err.message;}if(errors.length){const first=dialog.querySelector('[aria-invalid=true]');if(first)first.focus();else sum.scrollIntoView({block:'nearest'});}}
function planEditor(){editDirty=false;pendingPlan=clone(state);renderPlanEditor();}
function renderPlanEditor(){const p=pendingPlan;openDialog(`${modalHead('Ajustar planejamento','Defina a janela e distribua as semanas entre os mesociclos.')}<form id="plan-form" novalidate><div class="dialog-body"><div id="error-summary" class="error-summary" role="alert"></div><div class="form-grid">${field('Nome do plano','name',p.name,'text','Um nome fácil de reconhecer.','maxlength="80" required')}${field('Atleta','athlete',p.athlete,'text','Conta vinculada a este planejamento.','maxlength="100" readonly required')}${field('Início do planejamento','start',p.start,'date','As semanas são janelas de 7 dias.','required')}${field('Duração total','totalWeeks',p.totalWeeks,'number','De 2 a 52 semanas nesta interface.','min="2" max="52" step="1" required')}${field('Sessões por semana','frequency',p.frequency,'number','Alvo de 3 a 28 sessões de corrida/bike. Outras modalidades não contam para esse mínimo.','min="3" max="28" step="1" required')}</div><section class="form-section"><h3>Mesociclos</h3><p class="subtle">A soma precisa coincidir com a duração total. Fases podem ser omitidas.</p><div id="meso-form-rows">${p.mesocycles.map((b,i)=>`<div class="meso-form-row">${selectField('Ênfase',`mesocycles.${i}.phase`,b.phase,PHASES.map(p=>[p,names[p]]))}${field('Semanas',`mesocycles.${i}.weeks`,b.weeks,'number','','min="1" max="52" step="1" required')}<button type="button" class="icon-btn" data-action="remove-meso" data-index="${i}" aria-label="Remover mesociclo ${i+1}">${icon('trash')}</button></div>`).join('')}</div><div class="section-top" style="margin-top:14px"><button type="button" class="btn small" data-action="add-meso">${icon('plus')}Adicionar período</button><span id="meso-count" class="count-line"></span></div><p class="footer-minor">Ordem: Base · Qualidade · Limiar · Intervalados · Repetições · Específico · Polimento.</p><div id="added-weeks-controls" hidden>${selectField('Fase das semanas acrescidas','addedWeeksPhase','',[['','Escolha a fase'],...PHASES.map(phase=>[phase,names[phase]])],'Acrescenta as semanas ao final do plano. Para dividi-las entre fases, ajuste os mesociclos acima.')}</div></section></div><footer class="dialog-foot"><span class="subtle">As sessões das semanas mantidas serão preservadas. Use Salvar rascunho no calendário para gravar as alterações.</span><div class="button-group"><button type="button" class="btn" data-action="close">Cancelar</button><button type="submit" class="btn primary">Aplicar ao rascunho</button></div></footer></form>`);dialog.querySelector('#plan-form').addEventListener('input',updateMesoCount);dialog.querySelector('#plan-form').addEventListener('submit',savePlan);updateMesoCount();}
function getNumber(form,name){const v=form.elements.namedItem(name)?.value?.trim();return v===''||v==null?NaN:Number(v.replace(',','.'));}
function collectPlan(){const form=dialog.querySelector('#plan-form');const p=clone(pendingPlan);for(const key of ['name','athlete','start'])p[key]=form.elements.namedItem(key).value.trim();p.totalWeeks=getNumber(form,'totalWeeks');p.frequency=getNumber(form,'frequency');p.mesocycles.forEach((b,i)=>{b.phase=form.elements.namedItem(`mesocycles.${i}.phase`).value;b.weeks=getNumber(form,`mesocycles.${i}.weeks`);});return p;}
function additionalWeeks(plan){
  const distributed=plan.mesocycles.reduce((sum,block)=>sum+(Number.isFinite(block.weeks)?block.weeks:0),0);
  const lastPhase=plan.mesocycles.at(-1)?.phase;
  const canAppend=Number.isInteger(plan.totalWeeks)&&plan.totalWeeks<=52&&distributed>=state.totalWeeks&&lastPhase&&plan.mesocycles.every(block=>Number.isInteger(block.weeks)&&block.weeks>0);
  return {distributed,count:canAppend?Math.max(0,plan.totalWeeks-distributed):0,lastPhase};
}
function updateMesoCount(){
  const plan=collectPlan(),{distributed,count}=additionalWeeks(plan);
  dialog.querySelector('#meso-count').textContent=`${distributed} de ${Number.isFinite(plan.totalWeeks)?plan.totalWeeks:'—'} semanas`;
  dialog.querySelector('#added-weeks-controls').hidden=!count;
}
function savePlan(e){
  e.preventDefault();
  if(!canEditPlan()||networkBusy)return;
  const p=collectPlan(),{distributed,count,lastPhase}=additionalWeeks(p);
  if(count){
    const phase=dialog.querySelector('#plan-form').elements.namedItem('addedWeeksPhase').value;
    if(!PHASES.includes(phase)){
      showErrors([{field:'addedWeeksPhase',message:'Escolha a fase das semanas acrescidas.'}]);return;
    }
    if(PHASES.indexOf(phase)>PHASES.indexOf(lastPhase))p.mesocycles.push({id:uid(),phase,weeks:count});
    else {
      p.mesocycles.at(-1).weeks+=count;
      if(phase!==lastPhase){
        p.weekPhases||={};
        for(let week=distributed+1;week<=p.totalWeeks;week++)p.weekPhases[week]=phase;
      }
    }
  }
  for(const w of Object.keys(p.weekPhases||{}))if(Number(w)>p.totalWeeks)delete p.weekPhases[w];
  const errors=validatePlan(p).filter(e=>!e.field.startsWith('schedule'));
  showErrors(errors);if(errors.length)return;
  const removed=Object.entries(state.schedule).filter(([w])=>Number(w)>p.totalWeeks).reduce((n,[,s])=>n+s.length,0);
  const apply=()=>{
    const old=state,oldWeek=selectedWeek,oldId=selectedId,oldMode=calendarMode,oldMonth=monthDate;
    for(let w=1;w<=p.totalWeeks;w++)if(!p.schedule[w])p.schedule[w]=[];
    for(const w of Object.keys(p.schedule))if(Number(w)>p.totalWeeks)delete p.schedule[w];
    state=p;
    const extended=p.totalWeeks>old.totalWeeks;
    if(extended){selectedWeek=old.totalWeeks+1;selectedId=null;calendarMode='week';monthDate=dateAt(selectedWeek);}
    persist();closeDialog();render();
    toast(extended?'Semanas acrescentadas ao rascunho. Adicione as sessões ou use Gerar próxima semana.':'Ajustes aplicados ao rascunho. Use Salvar rascunho para gravar as alterações.',()=>{
      state=old;selectedWeek=oldWeek;selectedId=oldId;calendarMode=oldMode;monthDate=oldMonth;persist();render();
    });
  };
  if(!removed){apply();return;}
  openDialog(`${modalHead('Reduzir o planejamento?',`${removed} sessões estão nas semanas que serão removidas.`)}<div class="dialog-body"><div class="notice error">${icon('warning')}As sessões das semanas ${p.totalWeeks+1} a ${state.totalWeeks} sairão deste rascunho. Você poderá desfazer a alteração.</div></div><footer class="dialog-foot"><button class="btn" data-action="cancel-reduce">Voltar aos ajustes</button><button class="btn danger" id="confirm-reduce">Reduzir para ${p.totalWeeks} semanas</button></footer>`);
  pendingPlan=p;dialog.querySelector('#confirm-reduce').onclick=apply;
}
/** Semanas completas a partir da 1 (cada uma com pelo menos 3 sessões de corrida ou bike). */
function completeWeeks(){let n=0;while(n<state.totalWeeks&&enduranceCount(state.schedule[n+1]||[])>=3)n++;return n;}
function planErrors(released=state.totalWeeks){const errors=validatePlan(released<state.totalWeeks?{...state,releasedWeeks:released}:state);for(let w=1;w<=state.totalWeeks;w++)for(const s of state.schedule[w]||[])if(s.custom)for(const e of validateSession(s.custom))errors.push({field:`schedule.${w}`,message:`Semana ${w}, ${sessionName(s)}: ${e.message}`});return errors;}
function review(released=Math.max(1,completeWeeks())){released=Math.min(state.totalWeeks,Math.max(1,Number.isInteger(released)?released:state.totalWeeks));const errors=planErrors(released),partial=released<state.totalWeeks;const all=Object.values(state.schedule).flat().filter(s=>!isStrengthAllocation(s));openDialog(`${modalHead('Uma última revisão','Confira a estrutura antes de concluir seu planejamento.')}<div class="dialog-body"><div class="notice ${errors.length?'error':''}">${icon(errors.length?'warning':'check')}<span>${errors.length?`${errors.length} ${errors.length===1?'ajuste necessário':'ajustes necessários'} para concluir o plano.`:'Estrutura consistente. O planejamento está pronto para sua revisão final.'}</span></div><div class="review-meta"><div>Duração<strong>${state.totalWeeks} semanas</strong></div><div>Mesociclos<strong>${state.mesocycles.length}</strong></div><div>Sessões<strong>${all.length}</strong></div></div><ul class="review-list">${errors.length?errors.map(e=>`<li class="error-item">${icon('warning')}<span>${esc(e.message)}</span></li>`).join(''):[`As ${state.totalWeeks} semanas estão distribuídas entre os mesociclos.`,partial?`As semanas liberadas (1 a ${released}) têm pelo menos 3 sessões de corrida ou bike.`:`Todas as semanas têm pelo menos 3 sessões de corrida ou bike.`,`Sessões e etapas dos combinados organizadas no calendário.`,`Campos obrigatórios e medidas das sessões preenchidos.`].map(t=>`<li>${icon('check')}<span>${t}</span></li>`).join('')}</ul>${renderReleaseChoice(released)}<p class="footer-minor">Esta revisão verifica consistência dos dados. A adequação do treino e da carga é uma decisão do treinador. Salvar grava um rascunho no servidor. Publicar disponibiliza uma cópia revisada ao atleta.</p></div><footer class="dialog-foot"><button class="btn" data-action="close">Continuar editando</button><button class="btn primary" data-action="complete" data-released="${released}" ${errors.length?'disabled':''}>${icon('check')}${partial?`Publicar ${releaseLabel(released)}`:'Publicar para o atleta'}</button></footer>`);}
function releaseLabel(n){return n===1?'a semana 1':`as semanas 1 a ${n}`;}
/** Liberação semanal: o treinador escolhe até qual semana o atleta vê. As demais seguem no rascunho. */
function renderReleaseChoice(released){const total=state.totalWeeks,ready=completeWeeks();const options=Array.from({length:total},(_,i)=>i+1).map(n=>`<option value="${n}" ${n===released?'selected':''}>${n===total?`Todas as ${total} semanas`:n===1?'Só a semana 1':`Semanas 1 a ${n}`}${n>ready?' (incompleta)':''}</option>`).join('');const previous=currentPlan?.releasedWeeks;return `<div class="release-choice"><label class="field"><span>Liberar para o atleta</span><select name="releasedWeeks" data-review-release>${options}</select><small>${released<total?`As semanas ${released+1} a ${total} continuam no rascunho e ficam ocultas para o atleta até a próxima publicação.`:'O atleta verá todas as semanas do plano.'}${previous&&previous<total&&released<previous?` Atenção: a publicação atual libera até a semana ${previous}.`:''}</small></label></div>`;}
function exportPlan(){const errors=planErrors();const exportData={app:'Cadencia',schemaVersion:1,validation:{status:errors.length?'draft-with-errors':'consistent',errors},exportedAt:new Date().toISOString(),storage:'server-export',plan:state,templates:[...new Set(Object.values(state.schedule).flat().filter(s=>!s.custom).map(s=>s.templateId))].map(id=>libraryById[id]).filter(Boolean)};const url=URL.createObjectURL(new Blob([JSON.stringify(exportData,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='cadencia-planejamento.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);toast(errors.length?'Rascunho exportado com as pendências de revisão.':'Plano exportado em JSON.');}
function simpleForm(title,subtitle,contents,submitLabel,onSubmit){editDirty=false;openDialog(`${modalHead(title,subtitle)}<form id="account-form"><div class="dialog-body"><div id="account-error" class="error-summary" role="alert"></div>${contents}</div><footer class="dialog-foot"><button type="button" class="btn" data-action="close">Cancelar</button><button type="submit" class="btn primary">${submitLabel}</button></footer></form>`);dialog.querySelector('form').addEventListener('submit',async e=>{e.preventDefault();if(networkBusy)return;const form=e.currentTarget,box=form.querySelector('#account-error');box.textContent='';setBusy(true);try{await onSubmit(Object.fromEntries(new FormData(form)));}catch(error){box.textContent=errorMessage(error);}finally{setBusy(false);}});}
function showInvitationForm(){simpleForm('Adicionar atleta','Informe o e-mail que o aluno usará em sua conta. O código será enviado por você.',field('Nome do atleta','name','','text','','maxlength="100" required')+field('E-mail do atleta','email','','email','','maxlength="254" required'),'Gerar código de conexão',async data=>{const result=await api('/api/connections/codes',{method:'POST',body:data});await refreshLists();render();showAccessLink('Código de conexão criado',{...result,value:result.code,label:'Código de conexão'},`Envie este código ao atleta ${esc(data.name)}. Ele deverá entrar com ${esc(data.email)} e selecionar Inserir código do treinador.`);});}
function showConnectForm(){if(!identity.emailVerified){toast('Confirme seu e-mail antes de inserir um código.');return;}if(!canLeaveDraft())return;simpleForm('Conectar ao treinador','Use o código gerado para o e-mail desta conta e enviado a você pelo treinador. A conexão permite que ele acompanhe suas avaliações e organize seus planos.',field('Código de conexão','code','','text','','maxlength="100" autocomplete="off" required'),'Conectar contas',async data=>{const result=await api('/api/connections/redeem',{method:'POST',body:{code:data.code.trim()}});closeDialog();await startSession(result);toast('Conta conectada ao treinador.');});}
function showAccessLink(title,result,description){editDirty=false;openDialog(`${modalHead(title,description)}<div class="dialog-body"><label class="field" for="access-link">${esc(result.label||'Link de acesso')}<input id="access-link" readonly value="${esc(result.value||result.url)}"></label><p class="footer-minor">Válido até ${esc(new Date(result.expiresAt).toLocaleString('pt-BR'))}. Copie agora e envie diretamente ao atleta.</p><p id="copy-status" role="status"></p></div><footer class="dialog-foot"><button class="btn" data-action="close">Fechar</button><button class="btn primary" id="copy-access-link">Copiar</button></footer>`);dialog.querySelector('#copy-access-link').onclick=async()=>{const input=dialog.querySelector('#access-link');try{await navigator.clipboard.writeText(input.value);dialog.querySelector('#copy-status').textContent='Copiado.';}catch{input.select();dialog.querySelector('#copy-status').textContent='Selecione e copie com Ctrl+C ou o comando Copiar do dispositivo.';}};}
function showNewPlanForm(preselected=''){if(!canLeaveDraft())return;const options=identity.role==='coach'?athletes:[identity];if(!options.length){toast('Conecte um atleta para criar o plano dele.');showInvitationForm();return;}simpleForm('Criar planejamento','Comece com um calendário vazio ou importe um plano anterior.',selectField('Atleta','athleteId',preselected||options[0].id,options.map(a=>[a.id,a.name]))+field('Nome do plano','name','Plano de treinamento','text','','maxlength="80" required')+`<div class="field"><label for="import-json">Importar plano Cadencia (opcional)</label><input id="import-json" type="file" accept="application/json,.json"><small>JSON exportado pelo Cadencia, até 1 MB. Sem arquivo: 8 semanas e meta de 3 sessões por semana.</small></div>`,'Criar rascunho',async data=>{const athlete=options.find(a=>a.id===data.athleteId);if(!athlete)throw Error('Escolha um atleta.');let doc=initial(athlete);const file=dialog.querySelector('#import-json').files[0];if(file){if(file.size>1_000_000)throw Error('O arquivo deve ter até 1 MB.');let raw;try{raw=JSON.parse(await file.text());}catch{throw Error('O arquivo não contém JSON válido.');}doc=raw.plan||raw;if(!isRestorablePlan(doc,new Set(library.map(t=>t.id))))throw Error('O arquivo não contém um plano compatível.');}doc.name=data.name.trim();doc.athlete=athlete.name;doc.completed=false;const snapshot=await athleteContextLoader.load(athlete.id);if(!snapshot)return;const {plan}=await api('/api/plans',{method:'POST',body:{athleteId:athlete.id,document:doc}});useRemotePlan(plan);setAthleteContext(snapshot);await refreshLists();closeDialog();render();toast('Rascunho criado. Preencha as semanas antes de publicar.');});}
function showAppearanceForm(){const picker=createAppearancePicker({appearance:identity.appearance,name:()=>identity.name});simpleForm('Foto e avatar','Escolha como deseja aparecer no Cadencia.',picker.render(),'Salvar aparência',async()=>{const result=await api('/api/account/appearance',{method:'PUT',body:{appearance:picker.value()}});identity.appearance=result.appearance;closeDialog();await refreshLists();render();toast('Foto / avatar atualizado.');});picker.bind(dialog.querySelector('form'));}
function showEmailConfirmation(){
  if(identity.emailVerified){emailConfirmationToken=null;toast('Seu e-mail já está confirmado.');return;}
  const token=emailConfirmationToken;
  simpleForm('Confirmar e-mail',`Confirme o endereço ${esc(identity.email)} para esta conta do Cadência.`,'','Confirmar meu e-mail',async()=>{
    await api('/api/auth/confirm-email',{method:'POST',body:{token}});
    emailConfirmationToken=null;identity={...identity,emailVerified:true};closeDialog();
    if(!coachLocked())await refreshLists();
    render();toast('E-mail confirmado.');
  });
}
async function requestEmailVerification(){
  if(!smtpConfigured){toast('A confirmação por e-mail está indisponível. Procure o suporte da instalação.');return;}
  const result=await api('/api/auth/request-email-verification',{method:'POST'});
  if(result.emailVerified){
    identity={...identity,emailVerified:true};
    if(!coachLocked())await refreshLists();
    render();
  }
  toast(result.message);
}
function showAccountForm(){if(dirty){toast('Salve ou exporte as alterações antes de trocar a senha.');return;}simpleForm('Minha conta',`${esc(identity.name)} · ${esc(identity.email)}. Alterar a senha encerra suas sessões.`,'<button type="button" class="btn" data-action="appearance">Alterar foto / avatar</button>'+(!identity.emailVerified?'<button type="button" class="btn" data-action="email-verification-request">Enviar link de confirmação</button>':'')+field('Senha atual','currentPassword','','password','','autocomplete="current-password" required')+field('Nova senha','password','','password','12 a 200 caracteres.','minlength="12" maxlength="200" autocomplete="new-password" required')+field('Confirme a nova senha','confirmation','','password','','minlength="12" maxlength="200" autocomplete="new-password" required'),'Alterar senha',async data=>{if(data.password!==data.confirmation)throw Error('As senhas devem ser iguais.');await api('/api/auth/change-password',{method:'POST',body:{currentPassword:data.currentPassword,password:data.password}});closeDialog();clearLocalSession();authNotice='Senha alterada. Entre novamente.';renderAuth();});}
function help(){editDirty=false;openDialog(`${modalHead('Seu Studio de treinamento','Da preferência do atleta ao treino publicado.')}<div class="dialog-body"><ol class="help-steps"><li><strong>Conta e conexão</strong><p>Atletas criam a própria conta e podem treinar sem treinador. Para conectar, o treinador gera um código para o e-mail do aluno e o envia diretamente. O atleta insere o código no painel.</p></li><li><strong>Perfil e avaliações</strong><p>O atleta define os dias disponíveis para corrida e bike. O treinador registra VDOT, velocidade crítica, FTP e potência crítica, com data e justificativa nas alterações manuais. Os alertas indicam quando revisar.</p></li><li><strong>Calendário e sessões</strong><p>Abra um plano, escolha semana ou mês e confira os dias em verde. Defina o período de cada semana. Adicione quantas sessões precisar no mesmo dia, até 28 na semana. Informe horários opcionais. Clique na sessão para editar; arraste para outro dia no calendário semanal ou mensal. Use o botão direito ou ⋯ para copiar uma sessão e colar em outro dia. A cópia é independente e não inclui execuções ou comentários. Ao arrastar um combinado, todas as etapas vão juntas. Essas alterações ficam no rascunho até salvar e publicar. Use Combinar sessões para ordenar etapas e definir transições; cada etapa mantém sua carga. Na biblioteca, personalize os blocos e salve adaptações para o aluno.</p></li><li><strong>Revisão e publicação</strong><p>Salvar grava o rascunho. A revisão exige ao menos 3 sessões de corrida/bike por semana. Várias sessões podem ocupar o mesmo dia; combinados preservam etapas e transições. Publicar cria a versão visível ao atleta com as cargas calculáveis nessa data. Novas avaliações serão usadas nos rascunhos seguintes.</p></li><li><strong>Execução e comentários</strong><p>Abra Execução e comentários no plano ou na sessão. Selecione a publicação, registre o resultado e associe as atividades realizadas. O atleta pode informar esforço, desconforto e observações; atleta e treinador podem conversar sobre a sessão. Não informado é diferente de não realizado. Publicações antigas permanecem no histórico.</p></li></ol></div><footer class="dialog-foot"><button class="btn primary" data-action="close">Entendi</button></footer>`);}
async function handleAccountAction(action,button){if(['forgot','login','register'].includes(action)){invitationToken=null;resetToken=null;history.replaceState({},'',location.pathname);authMode=action;authNotice='';renderAuth();return true;}if(!['logout','account','invite','connect','continue-solo','new-plan','open-plan','refresh-plans','reload-plan','remote-save','remote-unpublish','athlete-reset','email-verification-request','profile','appearance','edit-plan','delete-plan','fitness-workflow','fitness-test','week-proposal'].includes(action))return false;if(!identity)return true;if(['invite','athlete-reset'].includes(action)&&identity.role!=='coach')return true;if(['new-plan','fitness-workflow'].includes(action)&&!canPlan())return true;if(['remote-save','remote-unpublish'].includes(action)&&!canEditPlan())return true;if(action==='week-proposal'&&(identity.role!=='coach'||!state||!canEditPlan()))return true;if(action==='appearance'){showAppearanceForm();return true;}if(action==='account'){showAccountForm();return true;}if(action==='delete-plan'){const plan=planList.find(p=>p.id===button.dataset.id);if(plan?.canEdit&&(!(currentPlan?.id===plan.id)||canLeaveDraft()))planManagementUI.openDelete(plan);return true;}if(action==='invite'){showInvitationForm();return true;}if(action==='connect'){if(identity.role==='athlete'&&!identity.coachId)showConnectForm();return true;}if(action==='continue-solo'){toast('Você já pode criar seu plano e registrar sua aptidão no perfil. O código poderá ser inserido depois.');return true;}if(action==='new-plan'){showNewPlanForm(button.dataset.athlete);return true;}setBusy(true);try{if(action==='logout'){if(!canLeaveDraft()||(mailboxUI.hasUnsavedMessage()&&!confirm('Uma mensagem ainda não foi enviada. Deseja sair mesmo assim?')))return true;try{await api('/api/auth/logout',{method:'POST'});}catch(e){if(e.status!==401)throw e;}clearLocalSession();authNotice='';render();}else if(action==='week-proposal')await weekPlannerUI.open({plan:currentPlan,draft:state,week:selectedWeek});else if(action==='fitness-workflow')await fitnessUI.open(button.dataset.id,button.dataset.metric||'LTP',{view:button.dataset.fitnessMode,sport:button.dataset.sport});else if(action==='fitness-test')await fitnessUI.openTest(button.dataset.fitnessAthlete,button.dataset.fitnessTest,{canManage:identity.role==='coach'||!identity.coachId});else if(action==='edit-plan'){const plan=planList.find(p=>p.id===button.dataset.id);if(plan?.canEdit){await openRemotePlan(plan.id);if(currentPlan?.id===plan.id&&canEditPlan())planEditor();}}else if(action==='profile')await showProfile(button.dataset.id);else if(action==='open-plan')await openRemotePlan(button.dataset.id,false,{focusToday:true});else if(action==='reload-plan'){await openRemotePlan(currentPlan.id,true);}else if(action==='refresh-plans'){await refreshLists();await loadAthleteContext();render();toast('Painel atualizado.');}else if(action==='remote-save'){await saveRemotePlan();render();toast('Rascunho salvo no servidor.');}else if(action==='remote-unpublish'){if(!confirm('Retirar a publicação? O rascunho continuará disponível para edição.'))return true;await saveRemotePlan();const {plan}=await api(`/api/plans/${encodeURIComponent(currentPlan.id)}/unpublish`,{method:'POST',body:{version:currentPlan.version}});useRemotePlan(plan);await refreshLists();render();toast('Publicação retirada.');}else if(action==='email-verification-request')await requestEmailVerification();if(action==='athlete-reset'){const result=await api(`/api/athletes/${encodeURIComponent(button.dataset.id)}/request-password-reset`,{method:'POST'});toast(result.message);}}catch(e){toast(errorMessage(e));}finally{setBusy(false);}return true;}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-action],[data-fitness-test]');if(!b||b.disabled||networkBusy)return;const a=b.dataset.fitnessTest?'fitness-test':b.dataset.action;if(a==='close'){requestClose();return;}try{if(await handleAccountAction(a,b))return;if(!identity)return;if(a==='open-mailbox'){await openMailbox();return;}if(a==='end-coaching'){await endCoachingConnection();return;}if(a==='professional'){const mode=b.dataset.mode;if((mode==='profile'&&identity.role==='coach')||(mode==='review'&&identity.canReviewCoaches)||(mode==='requests'&&!coachLocked())||(mode==='directory'&&identity.role==='athlete'))await openProfessional(mode);return;}if(a==='load-athlete'){await openLoads(b.dataset.id);return;}if(a==='readiness'){await openReadiness(b.dataset.id);return;}if(a==='actual-calendar'){await openActualCalendar(b.dataset.id);return;}if(a==='nav'){if(b.dataset.view==='library'){await openLibrary();return;}if(b.dataset.view==='loads'){await openLoads();return;}if(b.dataset.view==='readiness'){await openReadiness();return;}if(b.dataset.view==='plan'&&!state){if(!await openAthleteCalendar())await openActualCalendar();return;}addTargetDay=null;view=b.dataset.view;if(!state&&view==='library'){view='home';toast('Abra um planejamento para acessar a biblioteca.');}if(view==='library'&&!canPlan())view='plan';if(view==='home')await adherenceUI.refresh({render:false,role:identity.role});render();window.scrollTo({top:0});return;}if(a==='help'){help();return;}if(a==='execution-history'){await executionUI.open(b.dataset.id,{});return;}if(a==='session-generator'){openSessionGenerator(b.dataset.sport);return;}if(a==='template-detail'&&view==='library'){templateDetail(b.dataset.id,b.dataset.source);return;}if(a==='customize-template'&&canEditSessionLibrary()&&view==='library'){sessionEditor(null,b.dataset.id,b.dataset.source);return;}if(a==='new-session'&&canEditSessionLibrary()&&view==='library'){sessionEditor(null,null,'global',librarySport||'run');return;}if(a==='save-personal'&&canEditSessionLibrary()){await savePersonal();return;}if(['add-block','remove-block','move-block'].includes(a)&&canEditSessionLibrary()){editSessionBlocks(a,b);return;}if(a==='library-type'){libraryType=b.dataset.type;librarySearch='';libraryLimit=24;render();return;}if(a==='clear-type'){libraryType='';render();return;}if(a==='load-more'){libraryLimit+=24;renderLibraryCards();return;}if(!state)return;if(a==='calendar-layer'){if(['both','planned','actual'].includes(b.dataset.layer)){calendarLayer=b.dataset.layer;render();}return;}if(a==='calendar-mode'){calendarMode=b.dataset.mode;if(calendarMode==='month')monthDate=dateAt(selectedWeek);render();return;}if(a==='select-week'){selectedWeek=Number(b.dataset.week);selectedId=null;render();return;}if(a==='week-prev'||a==='week-next'){selectedWeek+=a==='week-prev'?-1:1;selectedId=null;render();return;}if(a==='month-prev'||a==='month-next'){monthDate=new Date(Date.UTC(monthDate.getUTCFullYear(),monthDate.getUTCMonth()+(a==='month-prev'?-1:1),1,12));render();return;}if(a==='month-day'){selectedWeek=Number(b.dataset.week);selectedId=b.dataset.id||null;calendarMode='week';render();return;}if(a==='select-session'){openCalendarSession({week:Number(b.dataset.week||selectedWeek),sessionId:b.dataset.id});return;}if(a==='export'){exportPlan();return;}if(a==='execution'){if(hasExecutions())await executionUI.open(currentPlan.id,{sessionId:b.dataset.id});else toast('Publique o plano antes de registrar a execução.');return;}if(a==='template-detail'){templateDetail(b.dataset.id,b.dataset.source);return;}if(!canEditPlan())return;if(a==='save-plan-library'){if(['week','plan'].includes(b.dataset.scope))planLibraryUI.open({scope:b.dataset.scope});return;}if(a==='reset-week-phase'){delete state.weekPhases[b.dataset.week];persist();render();return;}if(a==='plan-edit'){planEditor();return;}if(a==='add-meso'){editDirty=true;pendingPlan=collectPlan();pendingPlan.mesocycles.push({id:uid(),phase:pendingPlan.mesocycles.at(-1)?.phase||'Base',weeks:1});renderPlanEditor();return;}if(a==='remove-meso'){editDirty=true;pendingPlan=collectPlan();pendingPlan.mesocycles.splice(Number(b.dataset.index),1);renderPlanEditor();return;}if(a==='cancel-reduce'){renderPlanEditor();return;}if(a==='session-edit'){sessionEditor(b.dataset.id);return;}if(a==='combine-day'){combinationEditor(Number(b.dataset.day));return;}if(a==='edit-combination'){const s=state.schedule[selectedWeek].find(s=>s.id===b.dataset.id);if(s?.combination)combinationEditor(s.day,s.combination.id);return;}if(a==='new-session'){sessionEditor();return;}if(a==='add-day'||a==='month-add'){if(a==='month-add')selectedWeek=Number(b.dataset.week);addTargetDay=Number(b.dataset.day);chooseSessionSport();return;}if(a==='create-sport-session'){if(Object.hasOwn(SPORT_NAMES,b.dataset.sport))sessionEditor(null,null,'global',b.dataset.sport);return;}if(a==='browse-session-library'){closeDialog();view='library';render();return;}if(a==='move-session'){const s=state.schedule[selectedWeek].find(s=>s.id===b.dataset.id);pickDay(s,s.id);return;}if(a==='delete-session'){const removed=state.schedule[selectedWeek].find(s=>s.id===b.dataset.id);if(removed?.combination&&!confirm('Remover esta etapa do combinado? As demais serão reordenadas; uma única etapa restante ficará independente.'))return;const old=clone(state);state.schedule[selectedWeek]=removeScheduledSession(state.schedule[selectedWeek],b.dataset.id);selectedId=null;persist();render();toast('Sessão removida do rascunho.',()=>{state=old;persist();render();});return;}if(a==='use-template'){pickDay(slotForLibrary(b.dataset.id,b.dataset.source));return;}if(a==='customize-template'){sessionEditor(null,b.dataset.id,b.dataset.source);return;}if(a==='review'){review();return;}if(a==='complete'){await publishRemotePlan(Number(b.dataset.released)||state.totalWeeks);return;}}catch(error){toast(errorMessage(error));}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)void refreshMailboxUnread();});
window.addEventListener('beforeunload',event=>{if(dirty||editDirty||mailboxUI.hasUnsavedMessage()){event.preventDefault();event.returnValue='';}});
try{const response=await fetch('./data/sessions.json');if(!response.ok)throw Error('Não foi possível carregar a biblioteca.');const data=await response.json();library=decorateCatalog([...data.sessions,...CYCLING_TEMPLATES]);libraryById=Object.fromEntries(library.map(t=>[t.id,t]));if(query.has('strava')||query.has('integration')||query.has('verify-email')){const cleanQuery=new URLSearchParams(location.search);cleanQuery.delete('strava');cleanQuery.delete('verify-email');if(query.has('integration')){cleanQuery.delete('integration');cleanQuery.delete('result');}history.replaceState({},'',location.pathname+(cleanQuery.size?'?'+cleanQuery.toString():'')+(location.hash||''));}if(invitationToken||resetToken)renderAuth();else{const session=await api('/api/session');if(session.user)await startSession(session);else renderAuth();}}catch(error){app.innerHTML=`<main class="loading" id="workspace"><h1>Não foi possível abrir seu espaço.</h1><p>${esc(errorMessage(error))}</p><button class="btn" id="reload-app">Tentar novamente</button></main>`;document.querySelector('#reload-app').onclick=()=>location.reload();}
