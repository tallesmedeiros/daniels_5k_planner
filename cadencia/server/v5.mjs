import {canReadActivity,activitySource,PRIVATE_ACTIVITY_NOTICE} from './activity-access.mjs';
import { analyzeSessionAdherence } from '../public/session-adherence.mjs';
import { isStrengthAllocation } from '../public/validation.mjs';

const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const own=(dict,key)=>object(dict)&&Object.hasOwn(dict,key)?dict[key]:null;
const fail=(status,message)=>Object.assign(Error(message),{status});
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const todayBR=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dateString=x=>x instanceof Date?`${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`:String(x).slice(0,10);
const shift=(date,days)=>new Date(Date.parse(date+'T12:00:00Z')+days*86400000).toISOString().slice(0,10);
const validDate=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+'T12:00:00Z'))&&new Date(x+'T12:00:00Z').toISOString().slice(0,10)===x;
const serialize=row=>({id:row.id,athleteId:row.athlete_id,name:row.name,performedOn:dateString(row.performed_on),sport:row.sport,input:row.input,load:row.load,thresholds:row.thresholds,version:row.version,recordedBy:row.recorded_by,updatedBy:row.updated_by,createdAt:row.created_at,updatedAt:row.updated_at,...activitySource(row)});
function slots(publication){
  const result=[];
  for(const [week,list] of Object.entries(publication.document.schedule||{}))for(const session of list){
    if(!isStrengthAllocation(session))result.push({session,date:shift(publication.document.start,(Number(week)-1)*7+session.day-1)});
  }
  return result;
}
export function adherencePeriod(period,date=todayBR()){
  if(!['week','month'].includes(period)||!validDate(date)||date<'2000-01-01')throw fail(422,'Escolha semana ou mês e uma data válida.');
  const d=new Date(date+'T12:00:00Z');
  if(period==='week'){const from=shift(date,-((d.getUTCDay()+6)%7));return {from,to:shift(from,6)};}
  const from=date.slice(0,7)+'-01';
  return {from,to:new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0,12)).toISOString().slice(0,10)};
}
export function aggregateAdherence(sessions){
  const assessed=sessions.filter(s=>finite(s.score));
  return {score:assessed.length?Math.round(assessed.reduce((sum,s)=>sum+s.score,0)/assessed.length):null,assessed:assessed.length,expected:sessions.length,unassessed:sessions.length-assessed.length,coveragePercent:assessed.length?Math.round(assessed.reduce((sum,s)=>sum+(s.coveragePercent||0),0)/assessed.length):0};
}

/** Automatic results never assert completion or change athlete feedback. */
export function installV5(app,{pool,authenticated,csrf,limit,asyncRoute,v2}){
  async function automaticIds(client,planId,version,sessionId,viewer){
    const ids=(await client.query('SELECT activity_id FROM automatic_activity_matches WHERE plan_id=$1 AND publication_version=$2 AND session_id=$3 ORDER BY created_at,activity_id',[planId,version,sessionId])).rows.map(row=>row.activity_id);
    if(!viewer)return ids;
    const visible=[];for(const id of ids){const row=(await client.query('SELECT * FROM activities WHERE id=$1',[id])).rows[0];if(canReadActivity(viewer,row))visible.push(id);}return visible;
  }
  async function analyze(client,planId,publication,sessionId,{persist=false,viewer}={}){
    if(persist)await client.query('SELECT id FROM plans WHERE id=$1 FOR UPDATE',[planId]);
    const slot=slots(publication).find(s=>s.session.id===sessionId);
    if(!slot)return null;
    const execution=(await client.query('SELECT * FROM session_executions WHERE plan_id=$1 AND publication_version=$2 AND session_id=$3',[planId,publication.version,sessionId])).rows[0];
    const ids=execution?(await client.query('SELECT activity_id FROM execution_activities WHERE execution_id=$1 ORDER BY activity_id',[execution.id])).rows.map(row=>row.activity_id):await automaticIds(client,planId,publication.version,sessionId);
    const activities=[],visibleIds=[];let missingActivityCount=0,hidden=false;
    for(const id of ids){const row=(await client.query('SELECT * FROM activities WHERE id=$1',[id])).rows[0];if(viewer&&!canReadActivity(viewer,row)){hidden=true;continue;}visibleIds.push(id);if(!row||row.deleted_at)missingActivityCount++;else activities.push(serialize(row));}
    activities.sort((a,b)=>(a.input?.startedAt||a.performedOn+' '+String(a.createdAt)).localeCompare(b.input?.startedAt||b.performedOn+' '+String(b.createdAt))||a.id.localeCompare(b.id));
    const prescription=own(publication.prescriptions,sessionId)||{sport:slot.session.sport,unavailable:true};
    const result={...analyzeSessionAdherence(prescription,own(publication.loads?.sessions,sessionId),hidden?[]:activities,{status:hidden?undefined:execution?.status,missingActivityCount:hidden?0:missingActivityCount}),activityIds:visibleIds,automatic:!hidden&&!execution&&visibleIds.length>0};
    if(viewer?.role==='coach')result.warnings.push(PRIVATE_ACTIVITY_NOTICE);
    // Empty untouched sessions are not stored as if an upload had been evaluated.
    if(persist&&(ids.length||execution)){
      const now=new Date();
      await client.query('INSERT INTO session_analyses(plan_id,publication_version,session_id,result,analyzed_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(plan_id,publication_version,session_id) DO UPDATE SET result=$4,analyzed_at=$5',[planId,publication.version,sessionId,JSON.stringify(result),now]);
      result.analyzedAt=now.toISOString();
    }else if(persist){
      await client.query('DELETE FROM session_analyses WHERE plan_id=$1 AND publication_version=$2 AND session_id=$3',[planId,publication.version,sessionId]);
    }
    return result;
  }
  async function analyzeKey(client,key){
    const publication=(await client.query('SELECT * FROM plan_publications WHERE plan_id=$1 AND version=$2',[key.plan_id,key.publication_version])).rows[0];
    return publication?analyze(client,key.plan_id,publication,key.session_id,{persist:true}):null;
  }
  async function refreshActivity(client,activityId){
    const keys=(await client.query('SELECT se.plan_id,se.publication_version,se.session_id FROM session_executions se JOIN execution_activities ea ON ea.execution_id=se.id WHERE ea.activity_id=$1',[activityId])).rows;
    keys.push(...(await client.query('SELECT plan_id,publication_version,session_id FROM automatic_activity_matches WHERE activity_id=$1',[activityId])).rows);
    const seen=new Set(),results=[];
    for(const key of keys){const id=JSON.stringify(key);if(seen.has(id))continue;seen.add(id);results.push({planId:key.plan_id,publicationVersion:key.publication_version,sessionId:key.session_id,analysis:await analyzeKey(client,key)});}
    return results;
  }
  async function activeCandidates(client,activity){
    const plans=(await client.query('SELECT p.* FROM plans p JOIN users u ON u.id=p.athlete_id WHERE p.athlete_id=$1 AND u.active=TRUE AND p.published_document IS NOT NULL AND (p.coach_id=u.coach_id OR (p.coach_id=u.id AND u.coach_id IS NULL))',[activity.athlete_id])).rows;
    const candidates=[];
    for(const plan of plans){
      const publication=(await client.query('SELECT * FROM plan_publications WHERE plan_id=$1 AND version=$2',[plan.id,plan.published_version])).rows[0];
      if(!publication)continue;
      for(const slot of slots(publication))if(slot.date===dateString(activity.performed_on)&&slot.session.sport===activity.sport){
        const prescription=own(publication.prescriptions,slot.session.id);
        const explicit=(await client.query('SELECT id FROM session_executions WHERE plan_id=$1 AND publication_version=$2 AND session_id=$3',[plan.id,publication.version,slot.session.id])).rows[0];
        candidates.push({planId:plan.id,publicationVersion:publication.version,sessionId:slot.session.id,date:slot.date,name:prescription?.name||'Sessão prescrita',planName:publication.document.name,time:slot.session.time||null,requiresReview:!!explicit});
      }
    }
    return candidates;
  }
  async function activityDeleted(client,activityId){
    const matches=(await client.query('SELECT * FROM automatic_activity_matches WHERE activity_id=$1',[activityId])).rows;
    await client.query('DELETE FROM automatic_activity_matches WHERE activity_id=$1',[activityId]);
    const result=await refreshActivity(client,activityId);
    for(const key of matches)result.push({planId:key.plan_id,publicationVersion:key.publication_version,sessionId:key.session_id,analysis:await analyzeKey(client,key)});
    return result;
  }
  async function summaryEvidence(client,planId,current,slot,publications,viewer){
    for(const publication of publications){
      const historical=slots(publication).find(s=>s.session.id===slot.session.id&&s.date===slot.date&&s.session.sport===slot.session.sport);
      if(!historical)continue;
      const explicit=(await client.query('SELECT id FROM session_executions WHERE plan_id=$1 AND publication_version=$2 AND session_id=$3',[planId,publication.version,slot.session.id])).rows[0];
      const ids=await automaticIds(client,planId,publication.version,slot.session.id,viewer);
      if(explicit||ids.length)return {publication,analysis:await analyze(client,planId,publication,slot.session.id,{persist:false,viewer})};
    }
    return {publication:current,analysis:await analyze(client,planId,current,slot.session.id,{persist:false,viewer})};
  }
  async function canReadKey(client,key,user){
    if(!user)return false;
    const plan=(await client.query('SELECT p.*,u.coach_id AS current_coach_id,u.active AS athlete_active FROM plans p JOIN users u ON u.id=p.athlete_id WHERE p.id=$1',[key.plan_id])).rows[0];
    if(!plan||!plan.athlete_active)return false;
    if(user.id===plan.athlete_id)return plan.coach_id===plan.athlete_id||plan.coach_id===plan.current_coach_id;
    return user.role==='coach'&&plan.coach_id===user.id&&plan.current_coach_id===user.id;
  }
  async function visibleAnalyses(client,items,user){
    const result=[];
    for(const item of items)if(await canReadKey(client,{plan_id:item.planId},user)){
      if(user.role==='coach'){
        const publication=(await client.query('SELECT * FROM plan_publications WHERE plan_id=$1 AND version=$2',[item.planId,item.publicationVersion])).rows[0];
        result.push({...item,analysis:publication?await analyze(client,item.planId,publication,item.sessionId,{persist:false,viewer:user}):null});
      }else result.push(item);
    }
    return result;
  }
  async function activitySaved(client,activity,{sessionTarget,user}={}){
    const claim=(await client.query('SELECT * FROM activity_assignments WHERE activity_id=$1',[activity.id])).rows[0];
    if(claim){
      if(!await canReadKey(client,claim,user))return {state:'unmatched',candidates:[],sessions:[],reason:'A atividade já possui um vínculo histórico. Não foi criado outro vínculo automático.'};
      if(sessionTarget&&(sessionTarget.planId!==claim.plan_id||sessionTarget.sessionId!==claim.session_id))throw fail(409,'A atividade possui um vínculo manual. Corrija o vínculo em Execução e comentários.');
      return {state:'matched',candidates:[],sessions:await visibleAnalyses(client,await refreshActivity(client,activity.id),user)};
    }
    const candidates=await activeCandidates(client,activity);
    const previous=(await client.query('SELECT * FROM automatic_activity_matches WHERE activity_id=$1 ORDER BY publication_version DESC',[activity.id])).rows;
    const validPrevious=[];
    for(const old of previous){
      const publication=(await client.query('SELECT * FROM plan_publications WHERE plan_id=$1 AND version=$2',[old.plan_id,old.publication_version])).rows[0];
      const slot=publication&&slots(publication).find(s=>s.session.id===old.session_id);
      if(slot&&slot.date===dateString(activity.performed_on)&&slot.session.sport===activity.sport)validPrevious.push(old);
      else{await client.query('DELETE FROM automatic_activity_matches WHERE activity_id=$1 AND plan_id=$2 AND publication_version=$3 AND session_id=$4',[activity.id,old.plan_id,old.publication_version,old.session_id]);await analyzeKey(client,old);}
    }
    let chosen;
    if(sessionTarget!==undefined){
      if(!object(sessionTarget)||!UUID.test(sessionTarget.planId||'')||!Number.isInteger(sessionTarget.publicationVersion)||typeof sessionTarget.sessionId!=='string')throw fail(422,'Informe uma sessão publicada válida.');
      chosen=candidates.find(c=>c.planId===sessionTarget.planId&&c.publicationVersion===sessionTarget.publicationVersion&&c.sessionId===sessionTarget.sessionId);
      if(!chosen)throw fail(422,'Selecione uma sessão da publicação ativa, da mesma data e modalidade desta atividade.');
    }else if(validPrevious.length){
      return {state:'matched',candidates:[],sessions:await visibleAnalyses(client,await refreshActivity(client,activity.id),user),reason:'Análise atualizada para a prescrição originalmente vinculada.'};
    }else if(candidates.length===1)chosen=candidates[0];
    if(!chosen||chosen.requiresReview)return {state:candidates.length?'pending':'unmatched',candidates,sessions:[],reason:chosen?.requiresReview?'Esta sessão já tem um registro manual. Associe a atividade em Execução e comentários.':candidates.length?'Há mais de uma sessão possível. Escolha o vínculo.':'Nenhuma sessão publicada da mesma data e modalidade.'};
    // An explicit correction can move the logical owner. Republishing the same
    // logical session keeps previous version matches and their frozen targets.
    for(const old of validPrevious)if(old.plan_id!==chosen.planId||old.session_id!==chosen.sessionId){
      await client.query('DELETE FROM automatic_activity_matches WHERE activity_id=$1 AND plan_id=$2 AND publication_version=$3 AND session_id=$4',[activity.id,old.plan_id,old.publication_version,old.session_id]);await analyzeKey(client,old);
    }
    await client.query('INSERT INTO automatic_activity_matches(activity_id,plan_id,publication_version,session_id) VALUES($1,$2,$3,$4) ON CONFLICT(activity_id,plan_id,publication_version,session_id) DO NOTHING',[activity.id,chosen.planId,chosen.publicationVersion,chosen.sessionId]);
    return {state:'matched',candidates:[chosen],sessions:await visibleAnalyses(client,await refreshActivity(client,activity.id),user)};
  }
  async function manualExecutionSaved(client,planId,version,sessionId,activityIds){
    const affected=[];
    for(const id of activityIds){
      const matches=(await client.query('SELECT * FROM automatic_activity_matches WHERE activity_id=$1',[id])).rows;
      for(const match of matches)if(match.plan_id!==planId||match.session_id!==sessionId||match.publication_version===version){affected.push(match);await client.query('DELETE FROM automatic_activity_matches WHERE activity_id=$1 AND plan_id=$2 AND publication_version=$3 AND session_id=$4',[id,match.plan_id,match.publication_version,match.session_id]);}
    }
    await client.query('DELETE FROM automatic_activity_matches WHERE plan_id=$1 AND publication_version=$2 AND session_id=$3',[planId,version,sessionId]);
    for(const key of affected)await analyzeKey(client,key);
    return analyzeKey(client,{plan_id:planId,publication_version:version,session_id:sessionId});
  }
  app.post('/api/athletes/:id/activities/:activityId/analyze',authenticated,csrf,limit('activity-analyze',200),asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id);
    if(!UUID.test(req.params.activityId||'')||!Number.isInteger(req.body?.version))throw fail(422,'Informe a atividade e sua versão atual.');
    const client=await pool.connect();let activity,analysis;
    try{
      await client.query('BEGIN');
      activity=(await client.query('SELECT * FROM activities WHERE id=$1 AND athlete_id=$2 AND deleted_at IS NULL FOR UPDATE',[req.params.activityId,athlete.id])).rows[0];
      if(!canReadActivity(req.user,activity))throw fail(404,'Atividade não encontrada.');
      if(activity.version!==req.body.version)throw fail(409,'A atividade foi alterada. Atualize antes de analisar.');
      analysis=await activitySaved(client,activity,{sessionTarget:req.body.sessionTarget,user:req.user});
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.json({activity:serialize(activity),analysis});
  }));
  app.get('/api/adherence/summary',authenticated,asyncRoute(async(req,res)=>{
    const period=req.query.period??'week',today=todayBR(),{from,to}=adherencePeriod(period,req.query.date??today);
    const users=req.user.role==='coach'?(await pool.query("SELECT id,name FROM users WHERE coach_id=$1 AND role='athlete' AND active=TRUE ORDER BY name",[req.user.id])).rows:(await pool.query('SELECT id,name FROM users WHERE id=$1 AND active=TRUE',[req.user.id])).rows;
    const athletes=[];
    for(const user of users){
      const plans=(await pool.query('SELECT p.* FROM plans p JOIN users u ON u.id=p.athlete_id WHERE p.athlete_id=$1 AND p.published_document IS NOT NULL AND (p.coach_id=u.coach_id OR (p.coach_id=u.id AND u.coach_id IS NULL))',[user.id])).rows;
      const sessions=[];
      for(const plan of plans){
        if(req.user.role==='coach'&&plan.coach_id!==req.user.id)continue;
        const publication=(await pool.query('SELECT * FROM plan_publications WHERE plan_id=$1 AND version=$2',[plan.id,plan.published_version])).rows[0];
        if(!publication)continue;
        const history=[publication,...(await pool.query('SELECT * FROM plan_publications WHERE plan_id=$1 AND version<$2 ORDER BY version DESC',[plan.id,publication.version])).rows];
        for(const slot of slots(publication)){
          if(slot.date<from||slot.date>to||slot.date>today)continue;
          const evidence=await summaryEvidence(pool,plan.id,publication,slot,history,req.user),analysis=evidence.analysis;
          sessions.push({planId:plan.id,publicationVersion:evidence.publication.version,activePublicationVersion:publication.version,historicalEvidence:evidence.publication.version!==publication.version,sessionId:slot.session.id,date:slot.date,name:own(evidence.publication.prescriptions,slot.session.id)?.name||'Sessão prescrita',score:analysis?.score??null,coveragePercent:analysis?.coveragePercent??0,confidence:analysis?.confidence,band:analysis?.band});
        }
      }
      sessions.sort((a,b)=>a.date.localeCompare(b.date)||a.name.localeCompare(b.name));
      athletes.push({athleteId:user.id,name:user.name,...aggregateAdherence(sessions),sessions});
    }
    res.json({period,from,to,today,summary:aggregateAdherence(athletes.flatMap(a=>a.sessions)),athletes,...(req.user.role==='coach'?{notice:PRIVATE_ACTIVITY_NOTICE}:{})});
  }));
  return {activitySaved,activityDeleted,refreshActivity,visibleAnalyses,manualExecutionSaved,analyze,automaticIds};
}
