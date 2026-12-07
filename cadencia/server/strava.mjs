import {randomToken,digest,safeEqual} from './security.mjs';
import {encryptToken,isStravaConfigured,isStravaEnabled,stravaId} from './strava-client.mjs';

const BASE='/api/integrations/strava';
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=(status,message)=>Object.assign(Error(message),{status});
const months=value=>Number.isInteger(value)&&[1,2,3,6].includes(value);
const scopeSet=value=>new Set(typeof value==='string'?value.split(/[ ,]+/).filter(Boolean):[]);
// read_all includes read, including webhook access; Strava may normalize grants.
const scopesGranted=value=>scopeSet(value).has('activity:read_all');
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const batchCounts=()=>({pending:0,running:0,failed:0,cancelled:0,imported:0,updated:0,existing:0,filtered:0,removed:0,unavailable:0,unclassified:0});
const dateFromEpoch=value=>Number.isSafeInteger(value)?new Date(value*1000).toISOString():null;
function safeJob(row,batch=null){
  const base={id:row.id,kind:row.kind,status:row.status,processed:row.processed,months:row.kind==='history'?row.payload?.months:null,lastError:row.last_error||null};
  if(row.kind!=='history'||!(batch||row.payload?.progressVersion===1))return base;
  const progress=batch||batchCounts();
  return {...base,startAt:dateFromEpoch(row.payload.after),endAt:dateFromEpoch(row.payload.before),progress:{...progress,discovered:Object.values(progress).reduce((sum,value)=>sum+value,0)}};
}
function subscriptionConfigured(config){try{return !!stravaId(config?.strava?.subscriptionId);}catch{return false;}}
const ready=config=>isStravaEnabled(config)&&subscriptionConfigured(config);
const athlete=(req,_res,next)=>req.user?.role==='athlete'?next():next(fail(403,'Somente o atleta pode conectar sua própria conta Strava.'));

export function installStrava(app,{pool,config,authenticated,csrf,limit,asyncRoute,sync,client}) {
  const c=config.strava||{};
  function requireReady() {
    if(!isStravaConfigured(config))throw fail(503,'A conexão com o Strava ainda não foi configurada nesta instalação.');
    if(!c.enabled||!c.usageApproved)throw fail(503,'A integração está desabilitada. Sua ativação depende da configuração e da autorização específica de uso do Strava.');
    if(!subscriptionConfigured(config))throw fail(503,'A sincronização automática aguarda a configuração das notificações do Strava pelo responsável da instalação.');
  }
  async function revokePending(athleteId){return (await pool.query("SELECT id FROM strava_jobs WHERE athlete_id=$1 AND kind='revoke' AND status IN ('pending','running','failed') LIMIT 1",[athleteId])).rows.length>0;}
  app.get(BASE,authenticated,athlete,asyncRoute(async(req,res)=>{
    const connection=(await pool.query('SELECT * FROM strava_connections WHERE athlete_id=$1',[req.user.id])).rows[0];
    const recent=(await pool.query('SELECT id,kind,status,processed,payload,last_error FROM strava_jobs WHERE athlete_id=$1 AND kind <> $2 ORDER BY created_at DESC LIMIT 7',[req.user.id,'revoke'])).rows;
    const history=(await pool.query("SELECT id,kind,status,processed,payload,last_error FROM strava_jobs WHERE athlete_id=$1 AND kind='history' ORDER BY created_at DESC LIMIT 3",[req.user.id])).rows;
    const jobs=[...new Map([...history,...recent].map(job=>[job.id,job])).values()];
    const counts=(await pool.query("SELECT status,outcome,COUNT(*) AS count FROM strava_jobs WHERE athlete_id=$1 AND kind='activity' GROUP BY status,outcome",[req.user.id])).rows;
    const syncProgress={pending:0,running:0,failed:0,completed:0,material:0};
    for(const row of counts){
      if(Object.hasOwn(syncProgress,row.status))syncProgress[row.status]+=Number(row.count);
      if(row.status==='completed'&&['imported','updated','removed','unavailable'].includes(row.outcome))syncProgress.material+=Number(row.count);
    }
    const batches=new Map();
    if(history.length){
      const rows=(await pool.query('SELECT history_job_id,status,outcome,COUNT(*) AS count FROM strava_jobs WHERE athlete_id=$1 AND history_job_id=ANY($2::text[]) GROUP BY history_job_id,status,outcome',[req.user.id,history.map(job=>job.id)])).rows;
      for(const row of rows){
        const counters=batches.get(row.history_job_id)||batchCounts(),key=row.status==='completed'?(row.outcome||'unclassified'):row.status;
        if(Object.hasOwn(counters,key))counters[key]+=Number(row.count);
        batches.set(row.history_job_id,counters);
      }
    }
    const remoteRevocationPending=await revokePending(req.user.id);
    let notice='Você pode conectar sua conta para importar as atividades autorizadas. Os dados do Strava ficam disponíveis somente para você.';
    if(!isStravaConfigured(config))notice='O responsável pela instalação precisa configurar a integração com o Strava.';
    else if(!c.enabled||!c.usageApproved)notice='A integração aguarda habilitação e autorização específica do Strava para este uso.';
    else if(!subscriptionConfigured(config))notice='As notificações automáticas ainda precisam ser configuradas pelo responsável da instalação.';
    else if(remoteRevocationPending)notice='Os dados locais foram removidos. Aguarde a confirmação da revogação anterior antes de reconectar.';
    else if(connection?.status==='reauthorize')notice='Autorize novamente a conexão para retomar a sincronização.';
    res.json({configured:isStravaConfigured(config),enabled:!!c.enabled,usageApproved:!!c.usageApproved,ready:ready(config),connected:connection?.status==='connected',status:connection?.status||'disconnected',automaticSync:ready(config)&&connection?.status==='connected',historyOptions:[1,2,3,6],lastSyncAt:connection?.last_sync_at||null,lastError:connection?.last_error||null,jobs:jobs.map(job=>safeJob(job,batches.get(job.id))),syncProgress,remoteRevocationPending,notice});
  }));
  app.post(BASE+'/connect',authenticated,athlete,csrf,limit('strava-connect',15),asyncRoute(async(req,res)=>{
    requireReady();
    if(await revokePending(req.user.id))throw fail(409,'Aguarde a conclusão da revogação anterior antes de reconectar o Strava.');
    const requested=req.body?.historyMonths??0;
    if(!object(req.body)||req.body.consent!==true||!(requested===0||months(requested)))throw fail(422,'Confirme a autorização e escolha apenas próximos treinos ou 1, 2, 3 ou 6 meses de histórico.');
    const state=randomToken(),expires=new Date(Date.now()+10*60*1000);
    await pool.query('DELETE FROM strava_oauth_states WHERE athlete_id=$1 OR expires_at < $2',[req.user.id,new Date()]);
    await pool.query('INSERT INTO strava_oauth_states(state_hash,athlete_id,session_hash,expires_at,history_months) VALUES($1,$2,$3,$4,$5)',[digest(state),req.user.id,req.session.token_hash,expires,requested]);
    res.json({authorizationUrl:client.authorizationUrl(state)});
  }));
  app.get(BASE+'/callback',authenticated,athlete,limit('strava-callback',30),asyncRoute(async(req,res)=>{
    // Consume only states belonging to this authenticated athlete and login.
    // A forged callback cannot invalidate another athlete's pending consent.
    const raw=req.query.state;
    if(typeof raw!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(raw))return res.redirect(303,'/?strava=error');
    const state=(await pool.query('UPDATE strava_oauth_states SET processing=TRUE WHERE state_hash=$1 AND athlete_id=$2 AND session_hash=$3 AND expires_at > $4 AND processing=FALSE RETURNING *',[digest(raw),req.user.id,req.session.token_hash,new Date()])).rows[0];
    if(!state)return res.redirect(303,'/?strava=error');
    if(req.query.error!==undefined){await pool.query('DELETE FROM strava_oauth_states WHERE state_hash=$1',[state.state_hash]);return res.redirect(303,'/?strava=denied');}
    if(!ready(config)||typeof req.query.code!=='string'||req.query.code.length<1||req.query.code.length>2048||!scopesGranted(req.query.scope))return res.redirect(303,'/?strava=permissions');
    if(await revokePending(req.user.id))return res.redirect(303,'/?strava=error');
    let token;
    try {
      token=await client.exchange(req.query.code);
      if(!object(token)||typeof token.access_token!=='string'||!token.access_token||typeof token.refresh_token!=='string'||!token.refresh_token||!Number.isSafeInteger(token.expires_at)||token.expires_at<=Date.now()/1000)throw Error();
      if(token.scope!==undefined&&!scopesGranted(token.scope))throw Error();
      stravaId(token.athlete);
    } catch {return res.redirect(303,'/?strava=error');}
    const athleteId=stravaId(token.athlete),db=await pool.connect();let connected=false;
    try {
      await db.query('BEGIN');
      // Serializes concurrent OAuth callbacks, including first connection.
      const active=(await db.query('SELECT id,active FROM users WHERE id=$1 FOR NO KEY UPDATE',[req.user.id])).rows[0];
      const liveSession=(await db.query('SELECT token_hash FROM sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at>$3',[req.session.token_hash,req.user.id,new Date()])).rows[0];
      const claim=(await db.query('DELETE FROM strava_oauth_states WHERE state_hash=$1 AND athlete_id=$2 AND session_hash=$3 AND processing=TRUE AND expires_at>$4 RETURNING state_hash',[state.state_hash,req.user.id,req.session.token_hash,new Date()])).rows[0];
      if(!active?.active||!liveSession||!claim)throw fail(409,'A autorização foi cancelada ou a sessão expirou.');
      const existing=(await db.query('SELECT * FROM strava_connections WHERE athlete_id=$1 FOR UPDATE',[req.user.id])).rows[0];
      if(existing?.status==='connected'&&existing.strava_athlete_id!==athleteId)throw fail(409,'Desconecte a conta anterior antes de conectar outra conta Strava.');
      const other=(await db.query('SELECT athlete_id FROM strava_connections WHERE strava_athlete_id=$1',[athleteId])).rows[0];
      if(other&&other.athlete_id!==req.user.id)throw fail(409,'Esta conta Strava já possui uma conexão.');
      const access=encryptToken(token.access_token,c.tokenKey),refresh=encryptToken(token.refresh_token,c.tokenKey),now=new Date(),expires=new Date(token.expires_at*1000),scope=[...scopeSet(token.scope??req.query.scope)].join(' ');
      if(existing)await db.query("UPDATE strava_connections SET strava_athlete_id=$1,access_token=$2,refresh_token=$3,expires_at=$4,scope=$5,connected_at=$6,updated_at=$6,generation=generation+1,status='connected',last_error=NULL WHERE athlete_id=$7",[athleteId,access,refresh,expires,scope,now,req.user.id]);
      else await db.query("INSERT INTO strava_connections(athlete_id,strava_athlete_id,access_token,refresh_token,expires_at,scope,connected_at,status) VALUES($1,$2,$3,$4,$5,$6,$7,'connected')",[req.user.id,athleteId,access,refresh,expires,scope,now]);
      await db.query("UPDATE strava_jobs SET status='cancelled',updated_at=$1 WHERE athlete_id=$2 AND kind <> 'revoke' AND status IN ('pending','running')",[now,req.user.id]);
      await db.query('COMMIT');connected=true;
    } catch {
      await db.query('ROLLBACK');
    } finally {db.release();}
    if(!connected)return res.redirect(303,'/?strava=error');
    if(state.history_months){
      try {await sync.enqueueHistory(req.user.id,state.history_months);}catch{return res.redirect(303,'/?strava=history_pending');}
    }
    res.redirect(303,'/?strava=connected');
  }));
  app.post(BASE+'/history',authenticated,athlete,csrf,limit('strava-history',20),asyncRoute(async(req,res)=>{
    requireReady();if(!months(req.body?.months))throw fail(422,'Escolha 1, 2, 3 ou 6 meses de histórico.');
    res.status(202).json({job:safeJob(await sync.enqueueHistory(req.user.id,req.body.months))});
  }));
  app.post(BASE+'/history/:id/retry',authenticated,athlete,csrf,limit('strava-history',20),asyncRoute(async(req,res)=>{
    requireReady();if(!uuid(req.params.id))throw fail(404,'Importação não encontrada.');
    res.status(202).json({job:safeJob(await sync.retryHistory(req.user.id,req.params.id))});
  }));
  app.delete(BASE,authenticated,athlete,csrf,limit('strava-disconnect',15),asyncRoute(async(req,res)=>{
    const db=await pool.connect();
    try{await db.query('BEGIN');await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE',[req.user.id]);await db.query('DELETE FROM strava_oauth_states WHERE athlete_id=$1',[req.user.id]);await db.query('COMMIT');}catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}
    const result=await sync.disconnect(req.user.id);
    res.json({ok:true,remoteRevocationPending:!!result?.remoteRevocationPending,message:'Conexão desativada. Os dados importados do Strava e seus indicadores derivados foram removidos do Cadencia.'+(result?.remoteRevocationPending?' A confirmação da revogação no Strava será concluída em segundo plano.':'')});
  }));

  // This isolated public callback is outside /api's browser-origin/CSRF checks.
  const webhook='/integrations/strava/webhook/:token';
  const validPath=req=>typeof c.webhookToken==='string'&&c.webhookToken.length>=43&&safeEqual(req.params.token,c.webhookToken);
  app.get(webhook,asyncRoute(async(req,res)=>{
    if(!validPath(req)||typeof c.verifyToken!=='string'||c.verifyToken.length<43||req.query['hub.mode']!=='subscribe'||!safeEqual(req.query['hub.verify_token'],c.verifyToken)||typeof req.query['hub.challenge']!=='string'||req.query['hub.challenge'].length<1||req.query['hub.challenge'].length>200)return res.sendStatus(403);
    res.json({'hub.challenge':req.query['hub.challenge']});
  }));
  app.post(webhook,limit('strava-webhook',1000,60),asyncRoute(async(req,res)=>{
    if(!validPath(req))return res.sendStatus(403);
    const event=req.body;
    if(!object(event)||!['activity','athlete'].includes(event.object_type)||!['create','update','delete'].includes(event.aspect_type)||!Number.isSafeInteger(event.event_time)||event.event_time<0||event.event_time>Date.now()/1000+86400||!object(event.updates??{}))return res.sendStatus(400);
    let owner,objectId,subscription;
    try {owner=stravaId(event.owner_id_str??event.owner_id);objectId=stravaId(event.object_id_str??event.object_id);subscription=stravaId(event.subscription_id);}catch{return res.sendStatus(400);}
    if(!subscriptionConfigured(config)||!safeEqual(subscription,String(c.subscriptionId)))return res.sendStatus(403);
    const updates={};
    if(event.object_type==='athlete'){
      if(objectId!==owner)return res.sendStatus(400);
      if(event.aspect_type!=='update'||!['false',false].includes(event.updates?.authorized))return res.sendStatus(200);
      updates.authorized='false';
    }
    // Revocation remains accepted after live imports have been disabled.
    if(event.object_type==='activity'&&event.aspect_type!=='delete'&&!ready(config))return res.sendStatus(200);
    const connection=(await pool.query('SELECT athlete_id,status FROM strava_connections WHERE strava_athlete_id=$1',[owner])).rows[0];
    if(!connection||connection.status==='disconnected')return res.sendStatus(200);
    await sync.enqueueEvent({object_type:event.object_type,aspect_type:event.aspect_type,object_id:objectId,owner_id:owner,subscription_id:subscription,event_time:event.event_time,updates});
    res.sendStatus(200);
  }));
}
