import express from 'express';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import nodemailer from 'nodemailer';
import { randomToken, digest, safeEqual, hashPassword, verifyPassword, validPassword, emailAddress, personName, cookieValue } from './security.mjs';
import { issuePasswordReset } from './password-recovery.mjs';
import { installEmailVerification } from './email-verification.mjs';
import { normalizeDocument } from './validation.mjs';
import { releasedPlanCopy } from '../public/validation.mjs';
import { installV2, canPrescribe } from './v2.mjs';
import { installV3 } from './v3.mjs';
import { installV4 } from './v4.mjs';
import { installV5 } from './v5.mjs';
import { installPlanManagement } from './plan-management.mjs';
import { installFitnessWorkflow } from './fitness-workflow.mjs';
import { installReadiness } from './readiness.mjs';
import { installWeekPlanner } from './week-planner.mjs';
import { gateCoachProfessional, installCoachProfessionals, isCoachReviewer } from './coach-professionals.mjs';
import { installTrainingZones } from './training-zones.mjs';
import { installSessionGenerator } from './session-generator.mjs';
import { installAthleteConnections } from './athlete-connections.mjs';
import { installMailbox } from './mailbox.mjs';
import { publicAppearance, normalizeAppearance } from './profile-appearance.mjs';
import { createStravaClient } from './strava-client.mjs';
import { createStravaSync } from './strava-sync.mjs';
import { installStrava } from './strava.mjs';
import { createPolarClient } from './polar-client.mjs';
import { createGarminClient } from './garmin-client.mjs';
import { createDeviceSync } from './device-sync.mjs';
import { installDeviceIntegrations } from './device-integrations.mjs';
import { createIntervalsClient } from './intervals-client.mjs';
import { installRunnerProfile } from './runner-profile.mjs';
import { createRunnerProfileClassifier } from './runner-profile-classifier.mjs';
import { installPrivacyPage } from './privacy-page.mjs';
import { installIntervals } from './intervals.mjs';

const COOKIE = 'cadencia_session';
const dayMs = 86400000;
const publicUser = user => ({ id:user.id, name:user.name, email:user.email, emailVerified:!!user.email_verified_at, role:user.role, coachId:user.coach_id||null, coachingPreference:user.coach_id?'coach':user.coaching_preference||'solo', appearance:publicAppearance(user.profile?.appearance) });
const failure = (status, message, details) => Object.assign(Error(message), {status, details});
const asyncRoute = fn => (req,res,next) => Promise.resolve(fn(req,res,next)).catch(next);
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const validToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

export async function createApp({ pool, config, stravaFetch, polarFetch, garminFetch, intervalsFetch, anthropicFetch, crefFetch, smtpTransport }) {
  if (!pool || !config?.origin) throw Error('createApp exige pool e config.origin.');
  const app = express();
  const directory = fileURLToPath(new URL('../public/', import.meta.url));
  const library = JSON.parse(await readFile(new URL('../public/data/sessions.json', import.meta.url), 'utf8'));
  const templateIds = new Set(library.sessions.map(item => item.id));
  const dummyHash = await hashPassword(randomToken());
  const mailer = config.smtp ? (smtpTransport ?? nodemailer.createTransport({host:config.smtp.host,port:config.smtp.port,secure:config.smtp.secure,auth:config.smtp.auth,
    connectionTimeout:10000,greetingTimeout:10000,socketTimeout:15000})) : null;
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy ?? false);
  app.use((req,res,next) => {
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Referrer-Policy','no-referrer');
    res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
    res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
    if (config.production) res.setHeader('Strict-Transport-Security','max-age=31536000');
    next();
  });
  app.use('/api', (_req,res,next) => {res.setHeader('Cache-Control','no-store'); next();});
  app.use('/api', (req,_res,next) => {
    if (!['GET','HEAD','OPTIONS'].includes(req.method) && req.headers.origin !== config.origin) return next(failure(403,'Origem da requisição não autorizada.'));
    next();
  });
  app.use(express.json({limit:'2mb',strict:true,verify:(req,_res,buffer)=>{
    if(req.originalUrl.startsWith('/integrations/polar/webhook/'))req.rawBody=Buffer.from(buffer);
  }}));

  // Every limiter uses an atomic, persistent counter. Windows are intentionally
  // keyed by UTC epoch, so process restarts do not reset abuse protection.
  async function rateLimit(key, max, seconds=900) {
    const now=Date.now();
    const window = Math.floor(now / (seconds * 1000));
    const expires = new Date((window+1)*seconds*1000);
    const result = await pool.query('INSERT INTO rate_limits(key,attempts,expires_at) VALUES($1,1,$2) ON CONFLICT(key) DO UPDATE SET attempts=rate_limits.attempts+1 RETURNING attempts', [digest(`${key}:${window}`),expires]);
    if (result.rows[0].attempts > max) throw failure(429,'Muitas tentativas. Aguarde alguns minutos e tente novamente.');
  }
  const limit = (scope,max,seconds=900) => asyncRoute(async(req,_res,next) => {await rateLimit(`${scope}:${req.ip}`,max,seconds);next();});
  app.use('/api', limit('api',600,60));
  app.use('/api', asyncRoute(async(req,_res,next) => {
    const token = cookieValue(req,COOKIE);
    if (token && validToken(token)) {
      const {rows} = await pool.query('SELECT s.token_hash,s.csrf_token,s.expires_at,u.id,u.name,u.email,u.email_verified_at,u.role,u.coach_id,u.coaching_preference,u.active,u.profile,u.professional_required,p.status AS professional_status FROM sessions s JOIN users u ON u.id=s.user_id LEFT JOIN coach_professionals p ON p.coach_id=u.id WHERE s.token_hash=$1 AND s.expires_at > $2 AND u.active=TRUE', [digest(token),new Date()]);
      if (rows[0]) {req.user=rows[0];req.session=rows[0];}
    }
    next();
  }));
  app.use('/api',gateCoachProfessional);
  const authenticated=(req,_res,next) => req.user ? next() : next(failure(401,'Entre na sua conta para continuar.'));
  const coach=(req,_res,next) => req.user?.role==='coach' ? next() : next(failure(403,'Esta ação é permitida somente ao treinador.'));
  const csrf=(req,_res,next) => safeEqual(req.headers['x-csrf-token'],req.session?.csrf_token) && req.session ? next() : next(failure(403,'Sessão de formulário inválida. Atualize a página.'));
  const identity = (user,csrfToken) => ({user:{...publicUser(user),...(user.role==='coach'?{
    professionalRequired:user.professional_required===true,professionalStatus:user.professional_status||'draft',canReviewCoaches:isCoachReviewer(config,user),
  }:{})},csrfToken,smtpConfigured:!!mailer});
  const cookieOptions={httpOnly:true,secure:!!config.production,sameSite:'lax',path:'/'};
  async function startSession(res,user) {
    const token=randomToken(),csrfToken=randomToken();
    const expires=new Date(Date.now()+(config.sessionDays||7)*dayMs);
    await pool.query('INSERT INTO sessions(token_hash,user_id,csrf_token,expires_at) VALUES($1,$2,$3,$4)',[digest(token),user.id,csrfToken,expires]);
    res.cookie(COOKIE,token,{...cookieOptions,expires});
    return identity(user,csrfToken);
  }
  async function ownedAthlete(req,id) {
    return v2.authorizeAthlete(req,id,{write:true});
  }
  async function ownedPlan(req,id) {
    if (!uuid(id)) throw failure(404,'Plano não encontrado.');
    const {rows}=await pool.query('SELECT p.*,u.name AS athlete_name FROM plans p JOIN users u ON u.id=p.athlete_id WHERE p.id=$1 AND p.coach_id=$2 AND (u.coach_id=$2 OR (u.id=$2 AND u.coach_id IS NULL))',[id,req.user.id]);
    if (!rows[0]) throw failure(404,'Plano não encontrado.');
    return rows[0];
  }
  function version(req,plan) {
    if (!Number.isInteger(req.body?.version) || req.body.version < 1) throw failure(422,'Informe a versão do plano.');
    if (req.body.version!==plan.version) throw failure(409,'O plano foi alterado em outro acesso. Recarregue antes de salvar.');
  }
  /** Semanas liberadas de um documento publicado: todas, quando a publicação não as limita. */
  const releasedWeeksOf=document=>document?(document.releasedWeeks??document.totalWeeks):null;
  async function planPayload(row,athlete=false,canEdit=true) {
    const latest=await v4.latestPublication(row.id);
    const historical=athlete&&row.published_document===null;
    if(historical&&!latest)throw failure(404,'Plano não encontrado.');
    const loads=athlete?(historical?latest.loads:row.published_loads):await v2.snapshotLoads(row.athlete_id,row.document);
    return {id:row.id,athleteId:row.athlete_id,athleteName:row.athlete_name,status:athlete?(historical?'history':'published'):row.status,
      version:athlete?(historical?latest.version:row.published_version||row.version):row.version,
      document:athlete?(historical?latest.document:row.published_document):row.document,updatedAt:row.updated_at,
      hasPublished:row.published_document!==null,hasExecutionHistory:!!latest,historicalPublication:historical,
      publishedVersion:row.published_version||latest?.version||null,canEdit:!athlete&&canEdit,
      releasedWeeks:releasedWeeksOf(athlete&&historical?latest.document:row.published_document),
      loadsFrozen:athlete,loads:loads?.sessions||null,loadContext:loads?{calculatedAt:loads.calculatedAt,metrics:loads.metrics,runBasis:loads.runBasis,bikeBasis:loads.bikeBasis}:null};
  }
  const recoveryUnavailable = 'A recuperação por e-mail está indisponível. Procure o suporte da instalação.';
  async function sendPasswordRecovery(user) {
    try {
      const link = await issuePasswordReset(pool, { origin:config.origin, userId:user.id, deliveryMethod:'owner_email' });
      await mailer.sendMail({from:config.smtp.from,to:user.email,subject:'Redefinir senha — Cadencia',text:`Foi solicitada a redefinição da sua senha no Cadencia.\n\nAbra o link abaixo em até 1 hora:\n${link}\n\nSe você não fez esta solicitação, ignore a mensagem.`});
      return true;
    } catch {
      console.error('Falha no envio do e-mail de recuperação. Verifique a configuração SMTP.');
      return false;
    }
  }

  const v2=installV2(app,{pool,config,library,authenticated,coach,csrf,limit,rateLimit,asyncRoute,startSession,identity});
  installEmailVerification(app,{pool,config,mailer,authenticated,csrf,limit,rateLimit,asyncRoute,validToken});
  installCoachProfessionals(app,{pool,config,authenticated,csrf,limit,asyncRoute,crefFetch});
  installAthleteConnections(app,{pool,authenticated,csrf,limit,asyncRoute,identity});
  installMailbox(app,{pool,authenticated,csrf,limit,rateLimit,asyncRoute});
  installTrainingZones(app,{pool,authenticated,csrf,limit,asyncRoute,v2});
  installSessionGenerator(app,{authenticated,csrf,limit,asyncRoute,v2});
  installPlanManagement(app,{pool,authenticated,planner:v2.planner,csrf,asyncRoute});
  installFitnessWorkflow(app,{pool,authenticated,csrf,limit,asyncRoute,v2});
  installReadiness(app,{pool,authenticated,csrf,limit,asyncRoute,v2});
  const v5=installV5(app,{pool,authenticated,csrf,limit,asyncRoute,v2});
  installV3(app,{pool,config,library,authenticated,csrf,limit,asyncRoute,v2,v5});
  const v4=await installV4(app,{pool,library,authenticated,csrf,limit,asyncRoute,v5});
  installWeekPlanner(app,{pool,authenticated,coach,csrf,limit,asyncRoute,library,planPayload});
  const stravaClient=createStravaClient({config, ...(stravaFetch ? {fetchImpl:stravaFetch} : {})});
  const stravaSync=createStravaSync({pool,config,v2,v5,client:stravaClient});
  installStrava(app,{pool,config,authenticated,csrf,limit,asyncRoute,sync:stravaSync,client:stravaClient});
  app.locals.stravaSync=stravaSync;
  const deviceClients={polar:createPolarClient({config,...(polarFetch?{fetchImpl:polarFetch}:{})}),garmin:createGarminClient({config,...(garminFetch?{fetchImpl:garminFetch}:{})})};
  const deviceSync=createDeviceSync({pool,config,v2,v5,clients:deviceClients});
  installDeviceIntegrations(app,{pool,config,authenticated,csrf,limit,asyncRoute,sync:deviceSync,clients:deviceClients});
  app.locals.deviceSync=deviceSync;
  const intervals=installIntervals(app,{pool,config,authenticated,csrf,limit,asyncRoute,v2,client:createIntervalsClient({config,...(intervalsFetch?{fetchImpl:intervalsFetch,sleep:async()=>{}}:{})})});
  app.locals.intervalsJobs=intervals.jobs;
  installRunnerProfile(app,{pool,authenticated,csrf,limit,rateLimit,asyncRoute,v2,classifier:createRunnerProfileClassifier({config,...(anthropicFetch?{fetchImpl:anthropicFetch}:{})})});
  app.get('/api/health',asyncRoute(async(_req,res)=>{await pool.query('SELECT 1');res.json({status:'ok'});}));
  app.get('/api/session',(req,res)=>res.json(req.user?identity(req.user,req.session.csrf_token):{user:null,smtpConfigured:!!mailer}));
  app.post('/api/auth/login',limit('login',50),asyncRoute(async(req,res)=>{
    const email=emailAddress(req.body?.email);
    await rateLimit(`login-email:${email}`,15);
    const {rows}=await pool.query('SELECT u.*,p.status AS professional_status FROM users u LEFT JOIN coach_professionals p ON p.coach_id=u.id WHERE u.email=$1 AND u.active=TRUE',[email]);
    const user=rows[0];
    const verified=await verifyPassword(req.body?.password,user?.password_hash||dummyHash);
    if (!user || !verified) throw failure(401,'E-mail ou senha incorretos.');
    if(req.session) await pool.query('DELETE FROM sessions WHERE token_hash=$1',[req.session.token_hash]);
    res.json(await startSession(res,user));
  }));
  app.post('/api/auth/logout',authenticated,csrf,asyncRoute(async(req,res)=>{
    await pool.query('DELETE FROM sessions WHERE token_hash=$1',[req.session.token_hash]);
    res.clearCookie(COOKIE,cookieOptions);res.json({ok:true});
  }));
  app.post('/api/auth/change-password',authenticated,csrf,limit('change-password',15),asyncRoute(async(req,res)=>{
    const {rows}=await pool.query('SELECT password_hash FROM users WHERE id=$1',[req.user.id]);
    if(!await verifyPassword(req.body?.currentPassword,rows[0]?.password_hash)) throw failure(401,'A senha atual está incorreta.');
    const encoded=await hashPassword(req.body?.password);
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      await client.query('UPDATE users SET password_hash=$1 WHERE id=$2',[encoded,req.user.id]);
      await client.query('DELETE FROM sessions WHERE user_id=$1',[req.user.id]);
      await client.query('DELETE FROM password_resets WHERE user_id=$1',[req.user.id]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.clearCookie(COOKIE,cookieOptions);res.json({ok:true});
  }));
  app.post('/api/auth/forgot-password',limit('forgot-password',10),asyncRoute(async(req,res)=>{
    const email=emailAddress(req.body?.email);
    await rateLimit(`forgot-email:${email}`,5);
    res.json({ok:true,message:mailer?'Se o e-mail estiver cadastrado, você receberá instruções de recuperação.':recoveryUnavailable});
    if (!mailer) return;
    try {
      const {rows}=await pool.query('SELECT id,email FROM users WHERE email=$1 AND active=TRUE',[email]);
      if (rows[0]) await sendPasswordRecovery(rows[0]);
    } catch {
      console.error('Falha ao consultar a conta para recuperação de senha.');
    }
  }));
  app.post('/api/auth/reset-password',limit('reset-password',30),asyncRoute(async(req,res)=>{
    if(!validToken(req.body?.token)) throw failure(400,'Link inválido ou expirado.');
    if(!validPassword(req.body?.password)) throw failure(422,'Use uma senha de 12 a 200 caracteres.');
    const encoded=await hashPassword(req.body.password);
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      const tokenHash=digest(req.body.token);
      const {rows:[candidate]}=await client.query('SELECT user_id FROM password_resets WHERE token_hash=$1 AND delivery_method IS NOT NULL AND used_at IS NULL AND expires_at>$2',[tokenHash,new Date()]);
      if(!candidate) throw failure(400,'Link inválido ou expirado.');
      const {rows:[owner]}=await client.query('SELECT id FROM users WHERE id=$1 AND active=TRUE FOR UPDATE',[candidate.user_id]);
      if(!owner) throw failure(400,'Link inválido ou expirado.');
      const consumed=await client.query('UPDATE password_resets SET used_at=$1 WHERE token_hash=$2 AND user_id=$3 AND delivery_method IS NOT NULL AND used_at IS NULL AND expires_at>$1 RETURNING user_id',[new Date(),tokenHash,owner.id]);
      if(!consumed.rowCount) throw failure(400,'Link inválido ou expirado.');
      await client.query('UPDATE users SET password_hash=$1 WHERE id=$2',[encoded,owner.id]);
      await client.query('DELETE FROM sessions WHERE user_id=$1',[owner.id]);
      await client.query('DELETE FROM password_resets WHERE user_id=$1',[owner.id]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.clearCookie(COOKIE,cookieOptions);res.json({ok:true});
  }));

  app.get('/api/athletes',authenticated,coach,asyncRoute(async(req,res)=>{
    const {rows}=await pool.query("SELECT id,name,email,active,profile FROM users WHERE coach_id=$1 AND role='athlete' ORDER BY name LIMIT 1000",[req.user.id]);
    res.json({athletes:rows.map(({profile,...athlete})=>({...athlete,appearance:publicAppearance(profile?.appearance)}))});
  }));
  app.post('/api/invitations',authenticated,coach,csrf,limit('invite',30),asyncRoute(async(req,res)=>{
    const email=emailAddress(req.body?.email),name=personName(req.body?.name);
    const unavailable = 'O envio de convite por e-mail está indisponível. Procure o suporte da instalação.';
    if (!mailer) throw failure(503,unavailable);
    const existing=await pool.query('SELECT id FROM users WHERE email=$1',[email]);
    if(existing.rowCount) throw failure(409,'Este e-mail já possui uma conta. Gere um código de conexão para o atleta.');
    await rateLimit(`invite-email:${email}`,5,3600);
    const token=randomToken(),expiresAt=new Date(Date.now()+7*dayMs);
    await pool.query('INSERT INTO invitations(token_hash,coach_id,email,name,expires_at,sent_to_recipient) VALUES($1,$2,$3,$4,$5,TRUE)',[digest(token),req.user.id,email,name,expiresAt]);
    try {
      await mailer.sendMail({from:config.smtp.from,to:email,subject:'Convite para o Cadência',text:`${req.user.name} enviou um convite para treinar no Cadência.\n\nPara aceitar e criar sua conta, abra este link em até sete dias:\n${config.origin}/?invite=${token}\n\nSe não esperava este convite, ignore esta mensagem.`});
    } catch {
      console.error('Falha no envio de convite por e-mail.');
      throw failure(503,unavailable);
    }
    res.status(201).json({ok:true,message:'O convite foi enviado ao e-mail informado.'});
  }));
  app.post('/api/auth/accept-invite',limit('accept-invite',30),asyncRoute(async(req,res)=>{
    if(!validToken(req.body?.token)) throw failure(400,'Convite inválido ou expirado.');
    const appearance=normalizeAppearance(req.body.appearance);
    const name=personName(req.body?.name),encoded=await hashPassword(req.body?.password),id=randomUUID();
    const client=await pool.connect();let user;
    try{
      await client.query('BEGIN');
      const {rows}=await client.query('UPDATE invitations SET used_at=$1 WHERE token_hash=$2 AND sent_to_recipient=TRUE AND used_at IS NULL AND expires_at>$1 RETURNING coach_id,email',[new Date(),digest(req.body.token)]);
      if(!rows[0]) throw failure(400,'Convite inválido ou expirado.');
      const invitation=rows[0];
      const coachUser=await client.query("SELECT u.id FROM users u LEFT JOIN coach_professionals p ON p.coach_id=u.id WHERE u.id=$1 AND u.role='coach' AND u.active=TRUE AND (u.professional_required=FALSE OR p.status='verified')",[invitation.coach_id]);
      if(!coachUser.rowCount) throw failure(400,'Convite indisponível. Solicite outro ao treinador.');
      const result=await client.query("INSERT INTO users(id,email,name,password_hash,role,coach_id,profile,email_verified_at) VALUES($1,$2,$3,$4,'athlete',$5,$6,CURRENT_TIMESTAMP) RETURNING id,name,email,role,coach_id,coaching_preference,profile,email_verified_at",[id,invitation.email,name,encoded,invitation.coach_id,JSON.stringify({appearance})]);
      user=result.rows[0];
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');if(error.code==='23505')throw failure(409,'Este e-mail já possui uma conta. Entre ou recupere sua senha.');throw error;}finally{client.release();}
    res.status(201).json(await startSession(res,user));
  }));
  app.post('/api/athletes/:id/request-password-reset',authenticated,coach,csrf,limit('request-password-reset',30),asyncRoute(async(req,res)=>{
    const athlete=await ownedAthlete(req,req.params.id);
    if (!mailer) throw failure(503,recoveryUnavailable);
    await rateLimit(`forgot-email:${athlete.email}`,5);
    if (!await sendPasswordRecovery(athlete)) throw failure(503,recoveryUnavailable);
    res.json({ok:true,message:'As instruções de recuperação foram enviadas ao e-mail cadastrado do atleta.'});
  }));

  app.get('/api/plans',authenticated,asyncRoute(async(req,res)=>{
    const isAthlete=req.user.role==='athlete';
    const condition=isAthlete?'p.athlete_id=$1':'p.coach_id=$1 AND u.coach_id=$1';
    const {rows}=await pool.query(`SELECT p.id,p.athlete_id,p.coach_id,p.status,p.version,p.published_version,p.updated_at,
      p.document->>'name' AS draft_name,p.published_document->>'name' AS published_name,
      p.published_document->>'releasedWeeks' AS released_weeks,p.published_document->>'totalWeeks' AS published_total_weeks,
      p.published_document IS NOT NULL AS has_published,u.name AS athlete_name,u.coach_id AS current_coach_id
      FROM plans p JOIN users u ON u.id=p.athlete_id WHERE ${condition} ORDER BY p.updated_at DESC,p.id LIMIT 1000`,[req.user.id]);
    if(!rows.length)return res.json({plans:[]});
    const ids=rows.map(row=>row.id);
    const publications=await pool.query(`SELECT DISTINCT ON (plan_id) plan_id,version,document->>'name' AS name
      FROM plan_publications WHERE plan_id=ANY($1::text[]) ORDER BY plan_id,version DESC`,[ids]);
    const latestByPlan=new Map(publications.rows.map(row=>[row.plan_id,row]));
    const plans=rows.flatMap(row=>{
      const publishedView=isAthlete&&row.coach_id!==req.user.id;
      const latest=latestByPlan.get(row.id);
      const historical=publishedView&&(!row.has_published||row.coach_id!==row.current_coach_id);
      if(historical&&!latest)return [];
      return {id:row.id,name:publishedView?(historical?latest.name:row.published_name):row.draft_name,
        athleteId:row.athlete_id,athleteName:row.athlete_name,status:publishedView?(historical?'history':'published'):row.status,
        version:publishedView?(historical?latest.version:row.published_version||row.version):row.version,
        updatedAt:row.updated_at,hasPublished:row.has_published&&!historical,hasExecutionHistory:!!latest,historicalPublication:historical,
        ...(row.has_published&&!historical?{releasedWeeks:Number(row.released_weeks??row.published_total_weeks),publishedTotalWeeks:Number(row.published_total_weeks)}:{}),
        canEdit:!publishedView&&canPrescribe(req.user)};
    });
    res.json({plans});
  }));
  app.post('/api/plans',authenticated,v2.planner,csrf,asyncRoute(async(req,res)=>{
    const athlete=await ownedAthlete(req,req.body?.athleteId);
    const document=normalizeDocument(req.body?.document,athlete.name,{templateIds});
    const {rows}=await pool.query('INSERT INTO plans(id,coach_id,athlete_id,document) VALUES($1,$2,$3,$4) RETURNING *',[randomUUID(),req.user.id,athlete.id,JSON.stringify(document)]);
    rows[0].athlete_name=athlete.name;
    res.status(201).json({plan:await planPayload(rows[0])});
  }));
  app.get('/api/plans/:id',authenticated,asyncRoute(async(req,res)=>{
    if(req.user.role==='coach')return res.json({plan:await planPayload(await ownedPlan(req,req.params.id))});
    if(!uuid(req.params.id))throw failure(404,'Plano não encontrado.');
    const {rows}=await pool.query('SELECT p.*,u.name AS athlete_name,u.coach_id AS current_coach_id FROM plans p JOIN users u ON u.id=p.athlete_id WHERE p.id=$1 AND p.athlete_id=$2',[req.params.id,req.user.id]);
    if(!rows[0])throw failure(404,'Plano não encontrado.');
    const isOwn=rows[0].coach_id===req.user.id;
    const row=!isOwn&&rows[0].coach_id!==rows[0].current_coach_id?{...rows[0],published_document:null,published_version:null,published_loads:null}:rows[0];
    res.json({plan:await planPayload(row,!isOwn,isOwn&&canPrescribe(req.user))});
  }));
  app.put('/api/plans/:id',authenticated,v2.planner,csrf,asyncRoute(async(req,res)=>{
    const plan=await ownedPlan(req,req.params.id);version(req,plan);
    const document=normalizeDocument(req.body?.document,plan.athlete_name,{templateIds});
    const status=plan.published_document ? 'changes' : 'draft';
    const {rows}=await pool.query('UPDATE plans SET document=$1,status=$2,version=version+1,updated_at=$3 WHERE id=$4 AND coach_id=$5 AND version=$6 RETURNING *',[JSON.stringify(document),status,new Date(),plan.id,req.user.id,req.body.version]);
    if(!rows[0])throw failure(409,'O plano foi alterado em outro acesso. Recarregue antes de salvar.');
    rows[0].athlete_name=plan.athlete_name;res.json({plan:await planPayload(rows[0])});
  }));
  app.post('/api/plans/:id/publish',authenticated,v2.planner,csrf,asyncRoute(async(req,res)=>{
    const plan=await ownedPlan(req,req.params.id);version(req,plan);
    // Liberação semanal: o rascunho guarda todas as semanas; a publicação leva só as liberadas.
    const releasedDocument=normalizeDocument(plan.document,plan.athlete_name,{publish:true,releasedWeeks:req.body?.releasedWeeks,templateIds});
    const {releasedWeeks,...document}=releasedDocument;
    const publishedDocument=releasedPlanCopy(releasedDocument);
    const loads=await v2.snapshotLoads(plan.athlete_id,publishedDocument);
    const client=await pool.connect();let published;
    try {
      await client.query('BEGIN');
      const {rows}=await client.query("UPDATE plans SET document=$1,published_document=$7,published_loads=$6,status='published',version=version+1,published_version=version+1,updated_at=$2 WHERE id=$3 AND coach_id=$4 AND version=$5 RETURNING *",[JSON.stringify(document),new Date(),plan.id,req.user.id,req.body.version,JSON.stringify(loads),JSON.stringify(publishedDocument)]);
      if(!rows[0])throw failure(409,'O plano foi alterado em outro acesso. Recarregue antes de publicar.');
      published=rows[0];
      await v4.recordPublication(client,published);
      await client.query('COMMIT');
    } catch(error) {await client.query('ROLLBACK');throw error;} finally {client.release();}
    published.athlete_name=plan.athlete_name;res.json({plan:await planPayload(published)});
  }));
  app.post('/api/plans/:id/unpublish',authenticated,v2.planner,csrf,asyncRoute(async(req,res)=>{
    const plan=await ownedPlan(req,req.params.id);version(req,plan);
    const document={...plan.document,completed:false};
    const {rows}=await pool.query("UPDATE plans SET document=$1,published_document=NULL,published_loads=NULL,status='draft',version=version+1,published_version=NULL,updated_at=$2 WHERE id=$3 AND coach_id=$4 AND version=$5 RETURNING *",[JSON.stringify(document),new Date(),plan.id,req.user.id,req.body.version]);
    if(!rows[0])throw failure(409,'O plano foi alterado em outro acesso. Recarregue antes de retirar.');
    rows[0].athlete_name=plan.athlete_name;res.json({plan:await planPayload(rows[0])});
  }));
  app.use('/api',(_req,_res,next)=>next(failure(404,'Recurso não encontrado.')));
  installPrivacyPage(app);
  app.use(express.static(directory,{dotfiles:'deny',index:'index.html',maxAge:0}));
  app.use((error,req,res,_next)=>{
    let status=Number.isInteger(error.status)&&error.status>=400&&error.status<600?error.status:500;
    if(error.type==='entity.too.large')status=413;
    if(error instanceof SyntaxError && 'body' in error)status=400;
    if(status===500)console.error('Erro interno da aplicação.',error.code || error.name || 'Error');
    const limitMessage=req.path.startsWith('/api/coach-professional/documents/')?'O documento excede o limite de 4 MB.':'O plano excede o tamanho permitido.';
    const message=status===500?'Não foi possível concluir a operação. Tente novamente.':status===413?limitMessage:status===400&&error instanceof SyntaxError?'JSON inválido.':error.message;
    res.status(status).json({error:message,...(error.details?{details:error.details}:{})});
  });
  return app;
}
