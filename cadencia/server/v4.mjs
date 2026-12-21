import {canReadActivity,activitySource,PRIVATE_ACTIVITY_NOTICE} from './activity-access.mjs';
import { randomUUID } from 'node:crypto';
import { buildSessionComparison, buildAdherence } from '../public/execution.mjs';
import { isStrengthAllocation } from '../public/validation.mjs';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const SAFE_ID = /^[A-Za-z0-9_-]{1,200}$/;
const STATES = ['unreported','completed','partial','substituted','not_done'];
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const ownValue = (dictionary,key) => object(dictionary)&&Object.hasOwn(dictionary,key)?dictionary[key]:null;
const fail = (status,message) => Object.assign(Error(message),{status});
const todayBR = () => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dateString = value => value instanceof Date ? `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}` : String(value).slice(0,10);
const shiftDate = (date,offset) => new Date(Date.parse(`${date}T12:00:00Z`)+offset*86400000).toISOString().slice(0,10);
const text = (value,limit,{required=false,label='Texto'}={}) => {
  if(typeof value!=='string'||value.length>limit||(required&&!value.trim()))throw fail(422,`${label}: use ${required?'de 1 a':'até'} ${limit} caracteres.`);
  return value.trim();
};
const publicationVersion = value => {
  if(!Number.isSafeInteger(value)||value<1||value>2147483647)throw fail(422,'Informe a versão publicada do planejamento.');
  return value;
};
const serializeActivity = row => ({id:row.id,athleteId:row.athlete_id,name:row.name,performedOn:dateString(row.performed_on),sport:row.sport,input:row.input,load:row.load,thresholds:row.thresholds,version:row.version,recordedBy:row.recorded_by,updatedBy:row.updated_by,createdAt:row.created_at,updatedAt:row.updated_at,...activitySource(row)});
const serializeComment = row => ({id:row.id,sequence:String(row.record_order),authorId:row.author_id,authorName:row.author_name,authorRole:row.author_role,body:row.body,createdAt:row.created_at});
const serializeExecution = (row,links=[]) => row ? ({id:row.id,version:row.version,status:row.status,reason:row.reason,activityIds:links,feedback:row.feedback,feedbackBy:row.feedback_by,feedbackAt:row.feedback_at,recordedBy:row.recorded_by,updatedBy:row.updated_by,createdAt:row.created_at,updatedAt:row.updated_at}) : null;

function normalizeFeedback(raw) {
  if(!object(raw))throw fail(422,'Informe o retorno do atleta como um objeto.');
  const feedback={};
  for(const key of ['rpe','discomfort']) {
    const value=raw[key]??null;
    if(value!==null&&(typeof value!=='number'||!Number.isFinite(value)||value<0||value>10))throw fail(422,'PSE e desconforto devem ficar entre 0 e 10, ou sem informação.');
    feedback[key]=value;
  }
  for(const [key,allowed] of [['difficulty',['easier','as_expected','harder']],['objectiveMet',['yes','partly','no']]]) {
    const value=raw[key]??null;
    if(value!==null&&!allowed.includes(value))throw fail(422,'Selecione uma opção válida para o retorno do atleta.');
    feedback[key]=value;
  }
  feedback.note=text(raw.note??'',2000,{label:'Observação'});
  return feedback;
}

/** Published prescriptions and their execution are intentionally separate from drafts. */
export async function installV4(app,{pool,library,authenticated,csrf,limit,asyncRoute,v5}) {
  const templates=new Map(library.sessions.map(session=>[session.id,session]));
  function freezePrescriptions(document) {
    const prescriptions=Object.create(null);
    for(const list of Object.values(document.schedule||{}))for(const slot of list) {
      if(isStrengthAllocation(slot))continue;
      prescriptions[slot.id]=slot.custom||templates.get(slot.templateId)||{name:'Modelo antigo indisponível',sport:slot.sport,unavailable:true};
    }
    return prescriptions;
  }
  // Additive migration recovers the last v3 publication. Freeze its catalog now,
  // rather than resolving a possibly changed template on every future request.
  const legacy=await pool.query('SELECT plan_id,version,document FROM plan_publications WHERE prescriptions IS NULL');
  for(const row of legacy.rows)await pool.query('UPDATE plan_publications SET prescriptions=$1 WHERE plan_id=$2 AND version=$3 AND prescriptions IS NULL',[JSON.stringify(freezePrescriptions(row.document)),row.plan_id,row.version]);

  async function recordPublication(client,row) {
    await client.query('INSERT INTO plan_publications(plan_id,version,document,loads,prescriptions,published_at) VALUES($1,$2,$3,$4,$5,$6)',[row.id,row.published_version,JSON.stringify(row.published_document),JSON.stringify(row.published_loads),JSON.stringify(freezePrescriptions(row.published_document)),row.updated_at]);
  }
  async function latestPublication(id) {
    return (await pool.query('SELECT * FROM plan_publications WHERE plan_id=$1 ORDER BY version DESC LIMIT 1',[id])).rows[0]||null;
  }
  async function authorizedPlan(req,id,client=pool) {
    if(!UUID.test(id||''))throw fail(404,'Plano não encontrado.');
    const {rows}=await client.query('SELECT p.*,u.coach_id AS current_coach_id,u.active AS athlete_active FROM plans p JOIN users u ON u.id=p.athlete_id WHERE p.id=$1',[id]);
    const plan=rows[0];
    if(!plan||!plan.athlete_active)throw fail(404,'Plano não encontrado.');
    const self=req.user.id===plan.athlete_id;
    const soloPlan=plan.coach_id===plan.athlete_id;
    const formerPlan=!soloPlan&&plan.coach_id!==plan.current_coach_id;
    if(self) {
      if(formerPlan&&!(await client.query('SELECT version FROM plan_publications WHERE plan_id=$1 LIMIT 1',[id])).rows.length)throw fail(404,'Plano não encontrado.');
    } else if(req.user.role!=='coach'||plan.coach_id!==req.user.id||plan.current_coach_id!==req.user.id)throw fail(404,'Plano não encontrado.');
    const writable=!formerPlan&&!(soloPlan&&plan.current_coach_id);
    return {plan,permissions:{canRecord:writable,canFeedback:writable&&self&&req.user.role==='athlete',canComment:writable}};
  }
  async function selectedPublication(planId,version,client=pool) {
    const {rows}=await client.query('SELECT * FROM plan_publications WHERE plan_id=$1 AND version=$2',[planId,publicationVersion(version)]);
    if(!rows[0])throw fail(404,'Publicação não encontrada.');
    return rows[0];
  }
  function publishedSession(publication,id) {
    if(typeof id!=='string'||!SAFE_ID.test(id))throw fail(404,'Sessão publicada não encontrada.');
    for(const [week,list] of Object.entries(publication.document.schedule||{})) {
      const session=list.find(slot=>slot.id===id&&!isStrengthAllocation(slot));
      if(session)return {session,week:Number(week),date:shiftDate(publication.document.start,(Number(week)-1)*7+session.day-1)};
    }
    throw fail(404,'Sessão publicada não encontrada.');
  }
  async function executionResponse(planId,publication,permissions,viewer) {
    const publications=(await pool.query('SELECT version,published_at FROM plan_publications WHERE plan_id=$1 ORDER BY version DESC',[planId])).rows;
    const plan=(await pool.query('SELECT athlete_id FROM plans WHERE id=$1',[planId])).rows[0];
    const executionRows=(await pool.query('SELECT * FROM session_executions WHERE plan_id=$1 AND publication_version=$2',[planId,publication.version])).rows;
    const linkRows=(await pool.query('SELECT ea.execution_id,ea.activity_id FROM execution_activities ea JOIN session_executions se ON se.id=ea.execution_id WHERE se.plan_id=$1 AND se.publication_version=$2',[planId,publication.version])).rows;
    const commentRows=(await pool.query('SELECT * FROM session_comments WHERE plan_id=$1 AND publication_version=$2 ORDER BY created_at,record_order',[planId,publication.version])).rows;
    const activityRows=(await pool.query('SELECT * FROM activities WHERE athlete_id=$1 ORDER BY performed_on DESC,created_at DESC',[plan.athlete_id])).rows;
    const assignments=(await pool.query('SELECT aa.* FROM activity_assignments aa JOIN activities a ON a.id=aa.activity_id WHERE a.athlete_id=$1',[plan.athlete_id])).rows;
    const assignmentMap=new Map(assignments.map(row=>[row.activity_id,row]));
    const sourceRows=new Map(activityRows.map(row=>[row.id,row]));
    const activities=activityRows.filter(row=>!row.deleted_at&&canReadActivity(viewer,row)).map(row=>{
      const claim=assignmentMap.get(row.id);
      return {...serializeActivity(row),linkedPlanId:claim?.plan_id===planId?planId:null,linkedSessionId:claim?.plan_id===planId?claim.session_id:null,linkedElsewhere:!!claim&&claim.plan_id!==planId};
    });
    const activityMap=new Map(activities.map(activity=>[activity.id,activity]));
    const executionMap=new Map(executionRows.map(row=>[row.session_id,row]));
    const today=todayBR();
    const sessions=[];
    for(const [week,list] of Object.entries(publication.document.schedule||{}))for(const session of list) {
      if(isStrengthAllocation(session))continue;
      const execution=executionMap.get(session.id);
      const automaticIds=execution?[]:await v5.automaticIds(pool,planId,publication.version,session.id);
      const allIds=execution?linkRows.filter(row=>row.execution_id===execution.id).map(row=>row.activity_id):automaticIds;
      const hidden=allIds.some(id=>!canReadActivity(viewer,sourceRows.get(id)));
      const activityIds=allIds.filter(id=>canReadActivity(viewer,sourceRows.get(id)));
      const automaticActivityIds=automaticIds.filter(id=>activityIds.includes(id));
      const linked=activityIds.map(id=>activityMap.get(id)).filter(Boolean);
      const missingActivityCount=activityIds.length-linked.length;
      const prescription=ownValue(publication.prescriptions,session.id)||{name:'Prescrição indisponível',unavailable:true};
      const plannedLoad=ownValue(publication.loads?.sessions,session.id);
      const date=shiftDate(publication.document.start,(Number(week)-1)*7+session.day-1);
      const comparison=buildSessionComparison(prescription,plannedLoad,hidden?[]:linked,{missingActivityCount:hidden?0:missingActivityCount});
      if(viewer?.id!==plan.athlete_id)comparison.warnings.push(PRIVATE_ACTIVITY_NOTICE);
      sessions.push({id:session.id,week:Number(week),date,session,prescription,plannedLoad,
        canRecord:permissions.canRecord&&date<=today&&!hidden,
        execution:serializeExecution(execution,activityIds),automaticActivityIds,
        analysis:await v5.analyze(pool,planId,publication,session.id,{persist:false,viewer}),
        comparison,
        comments:commentRows.filter(row=>row.session_id===session.id).map(serializeComment)});
    }
    sessions.sort((a,b)=>a.date.localeCompare(b.date)||(a.session.time||'').localeCompare(b.session.time||'')||(a.session.combination?.order||0)-(b.session.combination?.order||0));
    const releasedWeeks=publication.document.releasedWeeks??publication.document.totalWeeks;
    return {planId,athleteId:plan.athlete_id,publicationVersion:publication.version,today,permissions,
      release:{start:publication.document.start,totalWeeks:publication.document.totalWeeks,releasedWeeks},
      publications:publications.map(row=>({version:row.version,publishedAt:row.published_at})),sessions,activities,adherence:buildAdherence(sessions,today)};
  }

  app.get('/api/plans/:id/execution',authenticated,asyncRoute(async(req,res)=>{
    const {plan,permissions}=await authorizedPlan(req,req.params.id);
    const publication=req.query.publicationVersion===undefined?await latestPublication(plan.id):await selectedPublication(plan.id,Number(req.query.publicationVersion));
    if(!publication)throw fail(409,'Publique o planejamento antes de registrar sua execução.');
    res.json(await executionResponse(plan.id,publication,permissions,req.user));
  }));

  app.put('/api/plans/:id/executions/:sessionId',authenticated,csrf,limit('execution-save',120),asyncRoute(async(req,res)=>{
    const body=req.body;
    if(!object(body)||!STATES.includes(body.status))throw fail(422,'Selecione um estado válido para a execução.');
    if(!Number.isSafeInteger(body.version)||body.version<0||body.version>2147483646)throw fail(422,'Informe a versão atual da execução, ou zero para um registro novo.');
    if(!Array.isArray(body.activityIds)||body.activityIds.length>50||body.activityIds.some(id=>typeof id!=='string'||!UUID.test(id))||new Set(body.activityIds).size!==body.activityIds.length)throw fail(422,'Selecione até 50 atividades distintas.');
    if(['unreported','not_done'].includes(body.status)&&body.activityIds.length)throw fail(422,'Uma sessão não realizada ou não informada não pode conter atividades vinculadas.');
    const reason=text(body.reason??'',2000,{label:'Motivo'});
    const client=await pool.connect();
    let result;
    try {
      await client.query('BEGIN');
      const {plan,permissions}=await authorizedPlan(req,req.params.id,client);
      if(!permissions.canRecord)throw fail(403,'Este plano anterior ao vínculo está disponível somente para consulta.');
      if(body.feedback!==undefined&&!permissions.canFeedback)throw fail(403,'Somente o atleta pode registrar ou alterar seu retorno.');
      const feedback=body.feedback===undefined?undefined:normalizeFeedback(body.feedback);
      const publication=await selectedPublication(plan.id,body.publicationVersion,client);
      const {session,date}=publishedSession(publication,req.params.sessionId);
      if(date>todayBR())throw fail(422,'A execução só pode ser registrada na data do treino ou depois dela.');
      const previous=(await client.query('SELECT * FROM session_executions WHERE plan_id=$1 AND publication_version=$2 AND session_id=$3',[plan.id,publication.version,session.id])).rows[0];
      if((previous?.version||0)!==body.version)throw fail(409,'A execução foi alterada em outro acesso. Recarregue antes de salvar.');
      const oldLinks=previous?(await client.query('SELECT activity_id FROM execution_activities WHERE execution_id=$1',[previous.id])).rows.map(row=>row.activity_id):[];
      if(req.user.id!==plan.athlete_id){
        const currentIds=previous?oldLinks:await v5.automaticIds(client,plan.id,publication.version,session.id);
        for(const id of currentIds){const row=(await client.query('SELECT * FROM activities WHERE id=$1',[id])).rows[0];if(row&&!canReadActivity(req.user,row))throw fail(403,'Este registro de execução só pode ser atualizado pelo atleta.');}
      }
      // Activity -> execution is also the purge order. Reading links provisionally
      // is safe because the execution version is rechecked after acquiring locks.
      for(const id of [...new Set([...oldLinks,...body.activityIds])].sort()) {
        const activity=(await client.query('SELECT * FROM activities WHERE id=$1 FOR UPDATE',[id])).rows[0];
        if(body.activityIds.includes(id)) {
          if(activity&&!canReadActivity(req.user,activity))throw fail(422,'Selecione somente atividades realizadas e disponíveis deste atleta.');
          // Existing unavailable references remain part of the historical record.
          // Keeping them must not block an athlete from correcting their feedback;
          // only a new association requires an active activity.
          if(oldLinks.includes(id)&&activity?.athlete_id===plan.athlete_id&&activity.deleted_at)continue;
          if(!activity||activity.athlete_id!==plan.athlete_id||activity.deleted_at||dateString(activity.performed_on)>todayBR())throw fail(422,'Selecione somente atividades realizadas e disponíveis deste atleta.');
          if(body.status!=='substituted'&&activity.sport!==session.sport)throw fail(422,'Para uma atividade de outra modalidade, marque o treino como substituído.');
        }
      }
      const existing=(await client.query('SELECT * FROM session_executions WHERE plan_id=$1 AND publication_version=$2 AND session_id=$3 FOR UPDATE',[plan.id,publication.version,session.id])).rows[0];
      if((existing?.version||0)!==body.version)throw fail(409,'A execução foi alterada em outro acesso. Recarregue antes de salvar.');
      for(const id of body.activityIds) {
        const claim=(await client.query('SELECT * FROM activity_assignments WHERE activity_id=$1',[id])).rows[0];
        if(claim&&(claim.plan_id!==plan.id||claim.session_id!==session.id))throw fail(409,'Uma das atividades já está associada a outra sessão. Revise os vínculos.');
      }
      const now=new Date();
      if(existing) {
        const saved=await client.query('UPDATE session_executions SET status=$1,reason=$2,feedback=$3,feedback_by=$4,feedback_at=$5,updated_by=$6,updated_at=$7,version=version+1 WHERE id=$8 AND version=$9 RETURNING *',[body.status,reason,JSON.stringify(feedback===undefined?existing.feedback:feedback),feedback===undefined?existing.feedback_by:req.user.id,feedback===undefined?existing.feedback_at:now,req.user.id,now,existing.id,body.version]);
        if(!saved.rows[0])throw fail(409,'A execução foi alterada em outro acesso. Recarregue antes de salvar.');
        result=saved.rows[0];
      } else {
        result=(await client.query('INSERT INTO session_executions(id,plan_id,publication_version,session_id,status,reason,feedback,feedback_by,feedback_at,recorded_by,updated_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING *',[randomUUID(),plan.id,publication.version,session.id,body.status,reason,feedback===undefined?null:JSON.stringify(feedback),feedback===undefined?null:req.user.id,feedback===undefined?null:now,req.user.id])).rows[0];
      }
      await client.query('DELETE FROM execution_activities WHERE execution_id=$1',[result.id]);
      for(const id of body.activityIds) {
        await client.query('INSERT INTO activity_assignments(activity_id,plan_id,session_id) VALUES($1,$2,$3) ON CONFLICT(activity_id) DO NOTHING',[id,plan.id,session.id]);
        // Recheck ownership after a possible concurrent unique-key winner.
        const claim=(await client.query('SELECT plan_id,session_id FROM activity_assignments WHERE activity_id=$1',[id])).rows[0];
        if(claim.plan_id!==plan.id||claim.session_id!==session.id)throw fail(409,'Uma das atividades já está associada a outra sessão.');
        await client.query('INSERT INTO execution_activities(execution_id,activity_id) VALUES($1,$2)',[result.id,id]);
      }
      for(const id of oldLinks.filter(id=>!body.activityIds.includes(id))) {
        const remaining=await client.query('SELECT execution_id FROM execution_activities WHERE activity_id=$1 LIMIT 1',[id]);
        if(!remaining.rows.length)await client.query('DELETE FROM activity_assignments WHERE activity_id=$1',[id]);
      }
      await v5.manualExecutionSaved(client,plan.id,publication.version,session.id,body.activityIds);
      await client.query('COMMIT');
    } catch(error) {
      await client.query('ROLLBACK');
      if(error.code==='23505')throw fail(409,'O registro foi alterado em outro acesso. Recarregue e confira os vínculos.');
      throw error;
    } finally {client.release();}
    res.json({execution:serializeExecution(result,body.activityIds)});
  }));

  app.post('/api/plans/:id/executions/:sessionId/comments',authenticated,csrf,limit('session-comment',60),asyncRoute(async(req,res)=>{
    if(!object(req.body))throw fail(422,'Informe o comentário.');
    const body=text(req.body.body,2000,{required:true,label:'Comentário'});
    const {plan,permissions}=await authorizedPlan(req,req.params.id);
    if(!permissions.canComment)throw fail(403,'Este plano anterior ao vínculo está disponível somente para consulta.');
    const publication=await selectedPublication(plan.id,req.body.publicationVersion);
    const {session}=publishedSession(publication,req.params.sessionId);
    const row=(await pool.query('INSERT INTO session_comments(id,plan_id,publication_version,session_id,author_id,author_name,author_role,body) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *',[randomUUID(),plan.id,publication.version,session.id,req.user.id,req.user.name,req.user.role,body])).rows[0];
    res.status(201).json({comment:serializeComment(row)});
  }));
  return {recordPublication,latestPublication};
}
