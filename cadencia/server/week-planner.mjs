import {createHash} from 'node:crypto';
import {normalizeDocument} from './validation.mjs';
import {activitySource,canReadActivity,PRIVATE_ACTIVITY_NOTICE} from './activity-access.mjs';
import {generateWeekProposal} from './week-planner-engine.mjs';
import {runnerProfileForPlanner} from './runner-profile.mjs';
import {possibleActivityDuplicates} from '../public/training-review.mjs';

const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const METRICS=['VDOT','FTP','CP','CS','LTP','LTHR','CSS'];
const fail=(status,message)=>Object.assign(Error(message),{status});
const todayBR=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dateString=value=>value instanceof Date?`${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`:String(value).slice(0,10);
const shift=(date,days)=>new Date(Date.parse(`${date}T12:00:00Z`)+days*86400000).toISOString().slice(0,10);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
// Canonical keys keep PostgreSQL JSONB order and in-memory test order equivalent.
function canonical(value){
  if(value instanceof Date)return value.toISOString();
  if(Array.isArray(value))return value.map(canonical);
  if(object(value))return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
  return value;
}
const fingerprint=value=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const expectedVersion=value=>{if(!Number.isSafeInteger(value)||value<1||value>=2147483647)throw fail(422,'Informe uma versão válida do planejamento.');return value;};

export function proposalTarget(document,requested,today=todayBR(),{draft=false}={}){
  const startTime=Date.parse(`${document.start}T12:00:00Z`),todayTime=Date.parse(`${today}T12:00:00Z`);
  let week=requested;
  if(week===undefined){
    const elapsedWeeks=(todayTime-startTime)/(7*86400000);
    week=Math.max(1,draft?Math.ceil(elapsedWeeks)+1:Math.floor(elapsedWeeks)+2);
    if(draft){
      // Start with a blank eligible week before suggesting a replacement.
      for(let candidate=week;candidate<=document.totalWeeks;candidate++){
        if(!document.schedule[candidate]?.length){week=candidate;break;}
      }
    }
  }
  if(!Number.isInteger(week)||week<1||week>document.totalWeeks)throw fail(422,'A próxima semana está fora do planejamento. Amplie o período e o mesociclo antes de gerar uma proposta.');
  const start=shift(document.start,(week-1)*7);
  if(draft?start<today:start<=today)throw fail(422,'Gere uma semana que ainda não começou. Sessões passadas ou da semana em andamento não são substituídas pelo assistente.');
  if(!draft&&start>shift(today,14))throw fail(422,'Selecione uma semana com início nos próximos 14 dias para usar o histórico recente.');
  return {week,start,end:shift(start,6)};
}

export function installWeekPlanner(app,{pool,authenticated,coach,csrf,limit,asyncRoute,library,planPayload}){
  const templateIds=new Set(library.sessions.map(session=>session.id));
  const templateNames=new Map(library.sessions.map(session=>[session.id,session.name]));
  async function ownPlan(client,req,id,{lock=false}={}){
    if(!UUID.test(id||''))throw fail(404,'Planejamento não encontrado.');
    const initial=(await client.query('SELECT p.*,u.name AS athlete_name,u.profile,u.active AS athlete_active,u.coach_id AS current_coach_id FROM plans p JOIN users u ON u.id=p.athlete_id WHERE p.id=$1 AND p.coach_id=$2',[id,req.user.id])).rows[0];
    if(!initial||!initial.athlete_active||initial.current_coach_id!==req.user.id)throw fail(404,'Planejamento não encontrado.');
    if(!lock)return initial;
    // User first: the athlete/coach relationship and preference updates remain
    // stable. No activity locks are taken, avoiding the importer lock order.
    const athlete=(await client.query('SELECT id,name,profile,active,coach_id FROM users WHERE id=$1 FOR UPDATE',[initial.athlete_id])).rows[0];
    const plan=(await client.query('SELECT * FROM plans WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!athlete?.active||athlete.coach_id!==req.user.id||!plan||plan.coach_id!==req.user.id||plan.athlete_id!==athlete.id)throw fail(404,'Planejamento não encontrado.');
    return {...plan,athlete_name:athlete.name,profile:athlete.profile,current_coach_id:athlete.coach_id};
  }
  async function snapshot(client,req,plan,target,today){
    const rawProfile=object(plan.profile)?plan.profile:{};
    const profile={availability:rawProfile.availability??null,level:rawProfile.level||'beginner',runBasis:rawProfile.runBasis||'VDOT',bikeBasis:rawProfile.bikeBasis||'FTP',reviewDays:Object.fromEntries(METRICS.map(metric=>[metric,Number.isInteger(rawProfile.reviewDays?.[metric])?rawProfile.reviewDays[metric]:84]))};
    const metrics={};
    for(const metric of METRICS){
      const row=(await client.query('SELECT * FROM assessments WHERE athlete_id=$1 AND metric=$2 AND assessed_at <= $3 ORDER BY assessed_at DESC,record_order DESC LIMIT 1',[plan.athlete_id,metric,today])).rows[0];
      metrics[metric]=row?{id:row.id,metric:row.metric,value:row.value,unit:row.unit,method:row.method,assessedAt:dateString(row.assessed_at),reviewDays:profile.reviewDays[metric]}:null;
    }
    const from=shift(today,-55);
    const allActivities=(await client.query('SELECT * FROM activities WHERE athlete_id=$1 AND deleted_at IS NULL AND performed_on >= $2 AND performed_on <= $3 ORDER BY performed_on,id',[plan.athlete_id,from,today])).rows;
    const visible=allActivities.filter(row=>canReadActivity(req.user,row));
    const duplicatePairs=possibleActivityDuplicates(visible.map(row=>({
      id:row.id,performedOn:dateString(row.performed_on),sport:row.sport,sourceProvider:activitySource(row).sourceProvider,input:row.input,
    })));
    const duplicateIds=new Set(duplicatePairs.flatMap(pair=>pair.activityIds));
    const activities=visible.map(row=>({
      id:row.id,version:row.version,performed_on:dateString(row.performed_on),sport:row.sport,
      input:{durationSeconds:row.input?.durationSeconds,distanceMeters:row.input?.distanceMeters},load:row.load,
      ...(duplicateIds.has(row.id)?{duplicateReview:true}:{}),
    }));
    // Athlete-authored feedback belongs to the prescription's actual date.
    // A late edit does not move an old session into the recent window.
    const records=(await client.query('SELECT e.*,pp.document AS publication_document FROM session_executions e JOIN plans p ON p.id=e.plan_id JOIN plan_publications pp ON pp.plan_id=e.plan_id AND pp.version=e.publication_version WHERE p.athlete_id=$1 AND p.coach_id=$2 ORDER BY e.feedback_at DESC NULLS LAST,e.publication_version DESC,e.updated_at DESC,e.id',[plan.athlete_id,req.user.id])).rows;
    const feedback=[],seen=new Set();
    for(const record of records){
      // A coach's newer execution entry without athlete feedback cannot erase a
      // prior discomfort report. An explicit athlete-authored empty update can.
      const authored=record.feedback_by===plan.athlete_id&&object(record.feedback)?record.feedback:null;
      if(!authored)continue;
      let date=null;
      for(const [week,sessions] of Object.entries(record.publication_document?.schedule||{})){
        const session=sessions.find(item=>item.id===record.session_id);if(session){date=shift(record.publication_document.start,(Number(week)-1)*7+session.day-1);break;}
      }
      if(!date||date<from||date>today)continue;
      const key=`${record.plan_id}:${record.session_id}`;if(seen.has(key))continue;seen.add(key);
      if(!['rpe','discomfort','difficulty','objectiveMet'].some(field=>authored[field]!==null&&authored[field]!==undefined))continue;
      // Status is recorded manually; it is not inferred from private imports.
      feedback.push({id:record.id,date,status:record.status,feedback:authored?{rpe:authored.rpe??null,discomfort:authored.discomfort??null,difficulty:authored.difficulty??null,objectiveMet:authored.objectiveMet??null}:null});
    }
    const fitnessTests=(await client.query("SELECT id,version,protocol_id,scheduled_on,status FROM fitness_tests WHERE athlete_id=$1 AND scheduled_on >= $2 AND scheduled_on <= $3 AND status='scheduled' ORDER BY scheduled_on,id",[plan.athlete_id,shift(target.start,-1),shift(target.end,1)])).rows.map(row=>({...row,scheduled_on:dateString(row.scheduled_on)}));
    // An unprovenanced ATL/CTL starting value can include private activities.
    // Derive only from the visible series; never use profile.trainingBaseline.
    // The coach's confirmed category and calibration; a pending suggestion is only announced.
    const runnerProfile=await runnerProfileForPlanner(client,plan.athlete_id);
    return {document:plan.document,targetWeek:target.week,today,profile,metrics,activities,feedback,fitnessTests,baseline:null,runnerProfile};
  }
  async function generate(client,req,plan,target,today,{draft=false}={}){
    const inputs=await snapshot(client,req,plan,target,today);
    const result=generateWeekProposal(draft?{...inputs,allowPlanned:true,templates:library.sessions}:inputs);
    const proposalId=fingerprint({version:draft?2:1,planId:plan.id,planVersion:plan.version,athleteId:plan.athlete_id,inputs,result});
    const existingSessions=(plan.document.schedule[target.week]||[]).map(session=>({id:session.id,name:session.custom?.name||templateNames.get(session.templateId)||'Sessão',sport:session.sport,day:session.day}));
    const occupied=new Set(Object.entries(plan.document.schedule).filter(([week])=>Number(week)!==target.week).flatMap(([,sessions])=>sessions.map(session=>session.id)));
    const idMapping=new Map();
    const sessions=(result.sessions||[]).map((session,index)=>{
      let id=`assisted-${proposalId.slice(0,24)}-${index+1}`;
      while(occupied.has(id))id+='x';occupied.add(id);idMapping.set(session.id,id);
      return {...session,id};
    });
    const sessionDetails=(result.sessionDetails||[]).map(detail=>({...detail,sessionId:idMapping.get(detail.sessionId)||detail.sessionId}));
    const proposal={...result,sessions,sessionDetails,proposalId,planId:plan.id,planVersion:plan.version,week:target.week,target,existingSessions,privacyNotice:PRIVATE_ACTIVITY_NOTICE};
    if(proposal.canApply){
      // The same boundary as manual edits validates proposals before review.
      const document=normalizeDocument({...plan.document,schedule:{...plan.document.schedule,[target.week]:sessions},completed:false},plan.athlete_name,{templateIds});
      proposal.sessions=document.schedule[target.week];
    }
    return proposal;
  }
  function withDraft(plan,draft){
    return draft===undefined?plan:{...plan,document:normalizeDocument(draft,plan.athlete_name,{templateIds})};
  }
  async function transaction(work,{write=false}={}){
    const client=await pool.connect();
    try{
      await client.query(write?'BEGIN ISOLATION LEVEL SERIALIZABLE':'BEGIN ISOLATION LEVEL REPEATABLE READ');
      const result=await work(client);await client.query('COMMIT');return result;
    }catch(error){
      await client.query('ROLLBACK');
      if(['40001','40P01','23503'].includes(error.code))throw fail(409,'Os dados mudaram durante a análise. Atualize o planejamento e gere outra proposta.');
      throw error;
    }finally{client.release();}
  }
  const base='/api/plans/:id/week-proposal';
  const limitSavedApply=limit('week-proposal-apply',30);
  // A full plan can be prepared one week at a time without saving in between.
  const limitDraftApply=limit('week-proposal-local-apply',60);
  const limitApply=(req,res,next)=>(req.body?.draft===undefined?limitSavedApply:limitDraftApply)(req,res,next);
  app.post(base,authenticated,coach,csrf,limit('week-proposal',60),asyncRoute(async(req,res)=>{
    const version=expectedVersion(req.body?.version),today=todayBR();
    const {draft}=req.body,options={draft:draft!==undefined};
    const proposal=await transaction(async client=>{
      const saved=await ownPlan(client,req,req.params.id);
      if(saved.version!==version)throw fail(409,'A versão salva do planejamento mudou. Atualize a versão de referência antes de gerar outra proposta.');
      const plan=withDraft(saved,draft);
      return generate(client,req,plan,proposalTarget(plan.document,req.body.week,today,options),today,options);
    });
    res.json({proposal});
  }));
  app.post(`${base}/apply`,authenticated,coach,csrf,limitApply,asyncRoute(async(req,res)=>{
    const version=expectedVersion(req.body?.version),today=todayBR();
    const {draft}=req.body,options={draft:draft!==undefined};
    if(req.body?.confirmReviewed!==true)throw fail(422,'Revise a proposta e confirme sua aplicação somente ao rascunho.');
    if(typeof req.body?.proposalId!=='string'||! /^[a-f0-9]{64}$/.test(req.body.proposalId))throw fail(422,'Gere e revise uma proposta antes de aplicar.');
    const result=await transaction(async client=>{
      const saved=await ownPlan(client,req,req.params.id,{lock:!options.draft});
      if(saved.version!==version)throw fail(409,'O planejamento mudou desde a análise. Gere uma nova proposta.');
      const plan=withDraft(saved,draft);
      const target=proposalTarget(plan.document,req.body.week,today,options),proposal=await generate(client,req,plan,target,today,options);
      if(proposal.proposalId!==req.body.proposalId)throw fail(409,'O histórico, a disponibilidade, as avaliações ou o planejamento mudaram. Gere e revise uma nova proposta.');
      if(!proposal.canApply)throw fail(422,'A proposta não está pronta para aplicação. Revise os avisos e os dados do atleta.');
      if(proposal.existingSessions.length&&req.body.replaceExisting!==true)throw fail(422,'Esta semana já possui sessões. Confirme explicitamente a substituição do rascunho.');
      const document=normalizeDocument({...plan.document,schedule:{...plan.document.schedule,[target.week]:proposal.sessions},completed:false},plan.athlete_name,{templateIds});
      if(options.draft)return {document,appliedWeek:target.week};
      const status=plan.published_document?'changes':'draft';
      const row=(await client.query('UPDATE plans SET document=$1,status=$2,version=version+1,updated_at=$3 WHERE id=$4 AND coach_id=$5 AND version=$6 RETURNING *',[JSON.stringify(document),status,new Date(),plan.id,req.user.id,version])).rows[0];
      if(!row)throw fail(409,'O planejamento mudou. Gere uma nova proposta.');
      row.athlete_name=plan.athlete_name;return {row,week:target.week};
    },{write:!options.draft});
    if(options.draft){res.json(result);return;}
    // The normal plan serializer queries the pool; call it only after COMMIT.
    res.json({plan:await planPayload(result.row),appliedWeek:result.week});
  }));
}
