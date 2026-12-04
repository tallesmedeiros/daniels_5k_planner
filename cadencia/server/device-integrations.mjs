import {createHmac,randomUUID} from 'node:crypto';
import {randomToken,digest,safeEqual} from './security.mjs';
import {encryptToken} from './strava-client.mjs';
import {isPolarConfigured,isPolarEnabled,polarId} from './polar-client.mjs';
import {isGarminConfigured,GARMIN_DELIVERY_AVAILABLE} from './garmin-client.mjs';
import {getImportPreferences,saveImportPreferences,listIntegrationDevices} from './import-policy.mjs';

const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=(status,message)=>Object.assign(Error(message),{status});
const athlete=(req,_res,next)=>req.user?.role==='athlete'?next():next(fail(403,'Somente o atleta pode gerenciar suas conexões e escolhas de importação.'));
const validHash=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value);
const publicJob=row=>({id:row.id,kind:row.kind,status:row.status,lastError:row.last_error||null});
const PROVIDERS=['polar','garmin'];
const names={polar:'Polar Flow',garmin:'Garmin Connect'};
const historyNotices={polar:'Esta conexão usa Polar AccessLink v3: somente atividades enviadas ao Flow após autorizar o Cadencia e ainda disponíveis nos últimos 30 dias. Não recupera 1–6 meses anteriores à conexão.',garmin:'O acesso Starter da Garmin não inclui histórico anterior. O histórico Enterprise depende do acesso concedido pela Garmin.'};

export function installDeviceIntegrations(app,{pool,config,authenticated,csrf,limit,asyncRoute,sync,clients}) {
  const configured=provider=>provider==='polar'?isPolarConfigured(config):isGarminConfigured(config);
  const available=provider=>provider==='polar'||GARMIN_DELIVERY_AVAILABLE;
  const ready=provider=>provider==='polar'?isPolarEnabled(config):false;
  const destination=(provider,result)=>'/?integration='+provider+'&result='+result;
  async function remotePending(id,provider,db=pool){return (await db.query("SELECT id FROM device_jobs WHERE athlete_id=$1 AND provider=$2 AND kind='revoke' AND status IN ('pending','running','failed') LIMIT 1",[id,provider])).rows.length>0;}
  function requireReady(provider){
    if(!available(provider))throw fail(503,'A transferência Garmin aguarda a documentação técnica e a configuração do aplicativo no Garmin Connect Developer Program. O cliente OAuth está preparado, mas a importação ainda não está disponível.');
    if(!configured(provider))throw fail(503,'O responsável pela instalação precisa configurar o aplicativo '+names[provider]+'.');
    if(!ready(provider))throw fail(503,'A integração '+names[provider]+' está desabilitada ou aguarda a configuração das notificações.');
  }
  async function transaction(work){const db=await pool.connect();try{await db.query('BEGIN');const result=await work(db);await db.query('COMMIT');return result;}catch(error){await db.query('ROLLBACK');throw error;}finally{db.release();}}
  async function status(id,provider){
    const row=(await pool.query('SELECT * FROM device_connections WHERE athlete_id=$1 AND provider=$2',[id,provider])).rows[0];
    const jobs=(await pool.query("SELECT id,kind,status,last_error FROM device_jobs WHERE athlete_id=$1 AND provider=$2 AND kind<>'revoke' ORDER BY created_at DESC LIMIT 7",[id,provider])).rows;
    const counts=(await pool.query("SELECT status,COUNT(*) AS count FROM device_jobs WHERE athlete_id=$1 AND provider=$2 AND kind='activity' GROUP BY status",[id,provider])).rows;
    const imports=(await pool.query('SELECT status,COUNT(*) AS count FROM device_imports WHERE athlete_id=$1 AND provider=$2 GROUP BY status',[id,provider])).rows;
    const syncProgress={pending:0,running:0,failed:0,completed:0};for(const count of counts)if(Object.hasOwn(syncProgress,count.status))syncProgress[count.status]=Number(count.count);
    const importCounts={imported:0,filtered:0,deleted:0};for(const count of imports)if(Object.hasOwn(importCounts,count.status))importCounts[count.status]=Number(count.count);
    const pending=await remotePending(id,provider);
    let notice='Autorize sua conta para receber as atividades selecionadas nas preferências de importação.';
    if(!available(provider))notice='OAuth Garmin preparado. A transferência de atividades aguarda o contrato técnico do aplicativo no portal Garmin; ainda não está operacional.';
    else if(!configured(provider))notice='Cadastre e configure o aplicativo Polar AccessLink para habilitar esta conexão.';
    else if(!ready(provider))notice='A integração está desabilitada ou as notificações ainda não foram configuradas.';
    else if(pending)notice='Os dados locais foram removidos. Aguarde a revogação remota antes de conectar novamente.';
    else if(row?.status==='reauthorize')notice='A autorização expirou ou foi revogada. Autorize novamente para retomar a importação.';
    return {provider,name:names[provider],configured:configured(provider),enabled:config[provider]?.enabled===true,available:available(provider),ready:ready(provider),connected:row?.status==='connected',status:row?.status||'disconnected',automaticSync:ready(provider)&&row?.status==='connected',shareWithCoach:row?.share_with_coach===true,notice,historyNotice:historyNotices[provider],lastSyncAt:row?.last_sync_at||null,lastError:row?.last_error||null,jobs:jobs.map(publicJob),syncProgress,importCounts,remoteRevocationPending:pending};
  }
  app.get('/api/integrations/devices',authenticated,athlete,asyncRoute(async(req,res)=>{
    const [providers,preferences,devices]=await Promise.all([Promise.all(PROVIDERS.map(provider=>status(req.user.id,provider))),getImportPreferences(pool,req.user.id),listIntegrationDevices(pool,req.user.id)]);
    res.json({providers,preferences,devices});
  }));
  app.put('/api/integrations/preferences',authenticated,athlete,csrf,limit('integration-preferences',60),asyncRoute(async(req,res)=>{
    if(!object(req.body))throw fail(422,'Informe as preferências de importação.');
    res.json({preferences:await saveImportPreferences(pool,req.user.id,req.body.document,req.body.version)});
  }));

  for(const provider of PROVIDERS){
    const base='/api/integrations/'+provider;
    app.post(base+'/connect',authenticated,athlete,csrf,limit('device-connect',15),asyncRoute(async(req,res)=>{
      requireReady(provider);
      if(!object(req.body)||req.body.consent!==true||typeof req.body.shareWithCoach!=='boolean')throw fail(422,'Confirme a conexão e informe se autoriza compartilhar os dados com seu treinador.');
      const state=randomToken(),expires=new Date(Date.now()+10*60*1000);
      await transaction(async db=>{
        await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE',[req.user.id]);
        if(await remotePending(req.user.id,provider,db))throw fail(409,'Aguarde a conclusão da revogação anterior antes de reconectar.');
        const existing=(await db.query('SELECT status FROM device_connections WHERE athlete_id=$1 AND provider=$2',[req.user.id,provider])).rows[0];
        if(existing?.status==='connected')throw fail(409,'Esta conta já está conectada. Desconecte antes de trocar a conta ou alterar o consentimento de compartilhamento.');
        await db.query('DELETE FROM device_oauth_states WHERE (athlete_id=$1 AND provider=$2) OR expires_at<$3',[req.user.id,provider,new Date()]);
        await db.query('INSERT INTO device_oauth_states(state_hash,athlete_id,provider,session_hash,expires_at,share_with_coach) VALUES($1,$2,$3,$4,$5,$6)',[digest(state),req.user.id,provider,req.session.token_hash,expires,req.body.shareWithCoach]);
      });
      res.json({authorizationUrl:clients[provider].authorizationUrl(state)});
    }));
    app.get(base+'/callback',authenticated,athlete,limit('device-callback',30),asyncRoute(async(req,res)=>{
      const raw=req.query.state;
      if(typeof raw!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(raw))return res.redirect(303,destination(provider,'error'));
      const state=(await pool.query('UPDATE device_oauth_states SET processing=TRUE WHERE state_hash=$1 AND athlete_id=$2 AND provider=$3 AND session_hash=$4 AND expires_at>$5 AND processing=FALSE RETURNING *',[digest(raw),req.user.id,provider,req.session.token_hash,new Date()])).rows[0];
      if(!state)return res.redirect(303,destination(provider,'error'));
      if(req.query.error!==undefined){await pool.query('DELETE FROM device_oauth_states WHERE state_hash=$1',[state.state_hash]);return res.redirect(303,destination(provider,'denied'));}
      if(!ready(provider)||typeof req.query.code!=='string'||!req.query.code||req.query.code.length>2048||await remotePending(req.user.id,provider))return res.redirect(303,destination(provider,'error'));
      let token,externalId;
      try{
        token=await clients[provider].exchange(req.query.code);
        if(!object(token)||typeof token.access_token!=='string'||!token.access_token||token.access_token.length>4096)throw Error();
        if(token.scope!==undefined&&!(typeof token.scope==='string'&&token.scope.split(/[ ,]+/).includes('accesslink.read_all')))throw Error();
        externalId=polarId(token.x_user_id);
      }catch{return res.redirect(303,destination(provider,'error'));}
      let connected=false,registered=false;
      try{
        await transaction(async db=>{
          // Hold this lock through registration: disconnect and a second callback
          // cannot run between consent verification and saving the connection.
          const active=(await db.query('SELECT id,active FROM users WHERE id=$1 FOR NO KEY UPDATE',[req.user.id])).rows[0];
          const liveSession=(await db.query('SELECT token_hash FROM sessions WHERE token_hash=$1 AND user_id=$2 AND expires_at>$3',[req.session.token_hash,req.user.id,new Date()])).rows[0];
          const claim=(await db.query('DELETE FROM device_oauth_states WHERE state_hash=$1 AND athlete_id=$2 AND provider=$3 AND session_hash=$4 AND processing=TRUE AND expires_at>$5 RETURNING state_hash',[state.state_hash,req.user.id,provider,req.session.token_hash,new Date()])).rows[0];
          if(!active?.active||!liveSession||!claim||await remotePending(req.user.id,provider,db))throw fail(409,'A autorização foi cancelada ou a sessão expirou.');
          const existing=(await db.query('SELECT * FROM device_connections WHERE athlete_id=$1 AND provider=$2 FOR UPDATE',[req.user.id,provider])).rows[0];
          if(existing?.status==='connected')throw fail(409,'A conta já está conectada.');
          const owner=(await db.query('SELECT athlete_id FROM device_connections WHERE provider=$1 AND external_user_id=$2',[provider,externalId])).rows[0];
          if(owner&&owner.athlete_id!==req.user.id)throw fail(409,'Esta conta já possui outra conexão.');
          await clients[provider].register(token.access_token,req.user.id,externalId);registered=true;
          const now=new Date(),encrypted=encryptToken(token.access_token,config[provider].tokenKey);
          if(existing)await db.query("UPDATE device_connections SET external_user_id=$1,access_token=$2,refresh_token=NULL,expires_at=NULL,connected_at=$3,generation=generation+1,status='connected',share_with_coach=$4,last_sync_at=NULL,last_error=NULL WHERE athlete_id=$5 AND provider=$6",[externalId,encrypted,now,state.share_with_coach,req.user.id,provider]);
          else await db.query("INSERT INTO device_connections(athlete_id,provider,external_user_id,access_token,connected_at,status,share_with_coach) VALUES($1,$2,$3,$4,$5,'connected',$6)",[req.user.id,provider,externalId,encrypted,now,state.share_with_coach]);
          await db.query('UPDATE activities SET source_private=$1 WHERE athlete_id=$2 AND source_provider=$3',[!state.share_with_coach,req.user.id,provider]);
          await db.query("UPDATE device_jobs SET status='cancelled',payload='{}',locked_until=NULL,updated_at=$1 WHERE athlete_id=$2 AND provider=$3 AND kind<>'revoke' AND status IN ('pending','running')",[now,req.user.id,provider]);
        });
        connected=true;
      }catch{
        // Registration succeeded upstream but the local commit did not. Retain
        // only the encrypted credential needed for bounded remote cleanup. Never
        // revoke a connection which another valid callback already committed.
        if(registered)try{await transaction(async db=>{
          await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE',[req.user.id]);
          const owner=(await db.query('SELECT athlete_id,status FROM device_connections WHERE provider=$1 AND external_user_id=$2',[provider,externalId])).rows[0];
          if(owner)return;
          const current=(await db.query('SELECT generation FROM device_connections WHERE athlete_id=$1 AND provider=$2',[req.user.id,provider])).rows[0];
          await db.query("INSERT INTO device_jobs(id,athlete_id,provider,kind,dedupe_key,payload,status,generation) VALUES($1,$2,$3,'revoke',$4,$5,'pending',$6) ON CONFLICT(dedupe_key) DO NOTHING",[randomUUID(),req.user.id,provider,'orphan:'+state.state_hash,JSON.stringify({accessToken:encryptToken(token.access_token,config[provider].tokenKey),externalUserId:externalId}),current?.generation||0]);
        });}catch{}
      }
      if(!connected)return res.redirect(303,destination(provider,'error'));
      try{await sync.enqueueReconcile(req.user.id,provider);}catch{return res.redirect(303,destination(provider,'reconcile_pending'));}
      res.redirect(303,destination(provider,'connected'));
    }));
    app.post(base+'/sync',authenticated,athlete,csrf,limit('device-sync',20),asyncRoute(async(req,res)=>{
      requireReady(provider);
      if(req.body?.months!==undefined||req.body?.historyMonths!==undefined)throw fail(422,'Esta integração sincroniza somente as atividades disponíveis após a conexão; não aceita uma janela anterior em meses.');
      res.status(202).json({job:publicJob(await sync.enqueueReconcile(req.user.id,provider))});
    }));
    app.delete(base,authenticated,athlete,csrf,limit('device-disconnect',15),asyncRoute(async(req,res)=>{
      // Cancel uncommitted authorization even when no connection exists yet.
      await transaction(async db=>{await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE',[req.user.id]);await db.query('DELETE FROM device_oauth_states WHERE athlete_id=$1 AND provider=$2',[req.user.id,provider]);});
      const result=await sync.disconnect(req.user.id,provider);
      res.json({ok:true,remoteRevocationPending:!!result?.remoteRevocationPending,message:'Conexão desativada. As atividades importadas por esta conexão e seus indicadores derivados foram removidos do Cadencia.'+(result?.remoteRevocationPending?' A confirmação da revogação no provedor será concluída em segundo plano.':'')});
    }));
  }

  app.post('/integrations/polar/webhook/:token',limit('polar-webhook',1000,60),asyncRoute(async(req,res)=>{
    const c=config.polar||{};
    if(typeof c.webhookToken!=='string'||c.webhookToken.length<43||!safeEqual(req.params.token,c.webhookToken))return res.sendStatus(403);
    const body=req.body,event=req.get('Polar-Webhook-Event');
    if(!object(body)||typeof body.event!=='string'||event!==body.event)return res.sendStatus(400);
    const signature=req.get('Polar-Webhook-Signature'),secret=c.webhookSecret;
    const signed=typeof secret==='string'&&secret.length>0&&Buffer.isBuffer(req.rawBody)&&typeof signature==='string'&&/^[a-f0-9]{64}$/i.test(signature)&&safeEqual(signature.toLowerCase(),createHmac('sha256',secret).update(req.rawBody).digest('hex'));
    // The provider creates its signature secret only after the initial PING.
    // A bootstrap PING proves no activity; the opaque URL is still required.
    if(body.event==='PING')return res.sendStatus(secret?signed?200:403:200);
    if(!signed)return res.sendStatus(403);
    if(body.event!=='EXERCISE')return res.sendStatus(200);
    let owner;try{owner=polarId(body.user_id);}catch{return res.sendStatus(400);}
    if(!validHash(body.entity_id)||typeof body.timestamp!=='string'||!Number.isFinite(Date.parse(body.timestamp))||Date.parse(body.timestamp)>Date.now()+86400000)return res.sendStatus(400);
    if(!ready('polar'))return res.sendStatus(200);
    const connection=(await pool.query("SELECT athlete_id,status FROM device_connections WHERE provider='polar' AND external_user_id=$1",[owner])).rows[0];
    if(connection?.status==='connected')await sync.enqueueExercise(connection.athlete_id,'polar',body.entity_id);
    res.sendStatus(200);
  }));
}
