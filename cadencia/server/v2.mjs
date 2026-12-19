import { randomUUID, randomBytes } from 'node:crypto';
import { hashPassword, emailAddress, personName, digest } from './security.mjs';
import { clearCoachSharing } from './athlete-connections.mjs';
import { emailProofRequired } from './email-verification.mjs';
import { isStrengthAllocation, validateSession } from '../public/validation.mjs';
import { calculateAssessment, assessmentStatus } from '../public/fitness.mjs';
import { decorateCatalog } from '../public/catalog.mjs';
import { CYCLING_TEMPLATES } from '../public/cycling-catalog.mjs';
import { estimatePlannedTss } from '../public/training-load.mjs';
import { normalizeBlockZoneSnapshot } from '../public/training-zones.mjs';
import { normalizeAppearance, publicAppearance, installProfileAppearance } from './profile-appearance.mjs';
import { installPlanLibraryBatch } from './plan-library.mjs';

const METRICS=['VDOT','FTP','CP','CS','LTP','LTHR','CSS'];
const TYPES=['easy','long','tempo','interval','fartlek','repetition'];
const LEVELS=['beginner','intermediate','advanced'];
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=(status,message,details)=>Object.assign(Error(message),{status,details});
// pg parses DATE at local midnight. Preserve its calendar day in every host timezone.
const dateString=value=>value instanceof Date ? `${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}` : String(value).slice(0,10);
const todayBR=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const validDate=value=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;const d=new Date(`${value}T12:00:00Z`);return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===value;};
const serializeAssessment=row=>({id:row.id,recordOrder:String(row.record_order),metric:row.metric,value:row.value,unit:row.unit,method:row.method,assessedAt:dateString(row.assessed_at),createdAt:row.created_at,recordedBy:row.recorded_by,recordedByName:row.recorder_name,notes:row.notes,details:row.details,input:row.input});
const serializePersonal=row=>({id:row.id,name:row.name,type:row.type,levels:row.levels,session:row.session,athleteId:row.athlete_id,updatedAt:row.updated_at});
export const canPrescribe=user=>user?.role==='coach'||(user?.role==='athlete'&&!user.coach_id);

export function installV2(app,{pool,config,library,authenticated,coach,csrf,limit,rateLimit,asyncRoute,startSession,identity}) {
  installProfileAppearance(app,{pool,authenticated,csrf,asyncRoute});
  const originalSessions=decorateCatalog(library.sessions);
  const globalSessions=[...originalSessions,...decorateCatalog(CYCLING_TEMPLATES)];
  const templates=new Map(originalSessions.map(session=>[session.id,session]));

  async function userById(id){
    if(!UUID.test(id||''))throw fail(404,'Atleta não encontrado.');
    const {rows}=await pool.query('SELECT id,name,email,email_verified_at,role,coach_id,coaching_preference,profile,active FROM users WHERE id=$1 AND active=TRUE',[id]);
    if(!rows[0])throw fail(404,'Atleta não encontrado.');
    return rows[0];
  }
  async function authorizeAthlete(req,id,{write=false}={}){
    const user=await userById(id);
    if(user.role!=='athlete')throw fail(404,'Atleta não encontrado.');
    if(req.user.id===user.id){
      if(write&&user.coach_id)throw fail(403,'A prescrição e as avaliações são geridas pelo seu treinador.');
      return user;
    }
    if(req.user.role==='coach'&&user.coach_id===req.user.id)return user;
    throw fail(404,'Atleta não encontrado.');
  }
  function profileFields(user){
    const p=object(user.profile)?user.profile:{};
    return {athleteId:user.id,name:user.name,email:user.email,coachId:user.coach_id||null,appearance:publicAppearance(p.appearance),
      coachingPreference:user.coach_id?'coach':user.coaching_preference||'solo',
      level:LEVELS.includes(p.level)?p.level:'beginner',availability:p.availability??null,notes:p.notes||'',
      runBasis:p.runBasis==='CS'?'CS':'VDOT',bikeBasis:p.bikeBasis==='CP'?'CP':'FTP',
      trainingBaseline:p.trainingBaseline||null,
      reviewDays:Object.fromEntries(METRICS.map(metric=>[metric,Number.isInteger(p.reviewDays?.[metric])?p.reviewDays[metric]:84]))};
  }
  async function profileResponse(user){
    const profile=profileFields(user);
    const {rows}=await pool.query('SELECT a.*,u.name AS recorder_name FROM assessments a JOIN users u ON u.id=a.recorded_by WHERE a.athlete_id=$1 ORDER BY a.assessed_at DESC,a.record_order DESC LIMIT 1000',[user.id]);
    const assessments=rows.map(serializeAssessment);
    // A bounded history must not hide a metric whose most recent test is older
    // than 1,000 assessments of other metrics. Usually the history has all four.
    const currentRows=await Promise.all(METRICS.map(async metric=>{
      const current=assessments.find(item=>item.metric===metric);
      if(current||rows.length<1000)return [metric,current];
      const latest=await pool.query('SELECT a.*,u.name AS recorder_name FROM assessments a JOIN users u ON u.id=a.recorded_by WHERE a.athlete_id=$1 AND a.metric=$2 ORDER BY a.assessed_at DESC,a.record_order DESC LIMIT 1',[user.id,metric]);
      return [metric,latest.rows[0]?serializeAssessment(latest.rows[0]):null];
    }));
    const metrics=Object.fromEntries(currentRows.map(([metric,current])=>[metric,current?{...current,reviewDays:profile.reviewDays[metric]}:null]));
    const alerts=METRICS.filter(metric=>metric!=='CSS'||metrics.CSS||profile.availability?.swim?.length).map(metric=>({metric,...assessmentStatus(metrics[metric],{reviewDays:profile.reviewDays[metric]})}));
    return {profile,assessments,metrics,alerts};
  }
  async function profileForId(id){return profileResponse(await userById(id));}
  async function metricsAt(user,date){
    const profile=profileFields(user);
    const entries=await Promise.all(METRICS.map(async metric=>{
      const {rows}=await pool.query('SELECT a.*,u.name AS recorder_name FROM assessments a JOIN users u ON u.id=a.recorded_by WHERE a.athlete_id=$1 AND a.metric=$2 AND a.assessed_at <= $3 ORDER BY a.assessed_at DESC,a.record_order DESC LIMIT 1',[user.id,metric,date]);
      return [metric,rows[0]?{...serializeAssessment(rows[0]),reviewDays:profile.reviewDays[metric]}:null];
    }));
    return Object.fromEntries(entries);
  }
  async function mergeProfile(userId,patch,preference) {
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      const {rows}=await client.query('SELECT profile,coach_id FROM users WHERE id=$1 FOR UPDATE',[userId]);
      if(!rows[0])throw fail(404,'Atleta não encontrado.');
      if(preference!==undefined&&rows[0].coach_id)throw fail(422,'Uma conta vinculada não pode alterar seu vínculo por essa preferência.');
      const current=object(rows[0].profile)?rows[0].profile:{};
      const profile={...current,...patch};
      if(patch.reviewDays)profile.reviewDays={...(current.reviewDays||{}),...patch.reviewDays};
      // Older clients only send run/bike. Preserve optional sports under the row lock,
      // without inventing availability for profiles that have never informed it.
      if(object(patch.availability)&&object(current.availability)){
        for(const sport of ['strength','swim']){
          if(!Object.hasOwn(patch.availability,sport)&&Object.hasOwn(current.availability,sport))profile.availability={...profile.availability,[sport]:current.availability[sport]};
        }
      }
      if(preference===undefined)await client.query('UPDATE users SET profile=$1 WHERE id=$2',[JSON.stringify(profile),userId]);
      else await client.query('UPDATE users SET profile=$1,coaching_preference=$2 WHERE id=$3',[JSON.stringify(profile),preference,userId]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  }
  function loadFor(session,profile){
    if(isStrengthAllocation(session))return {available:false,points:null,reason:'Dia reservado à musculação, sem prescrição de treino.',warnings:[]};
    const template=session?.templateId?templates.get(session.templateId):null;
    if(session?.templateId&&!template)return {available:false,points:null,reason:'Modelo de treino não encontrado.',warnings:[]};
    const canonical=template&&!session.custom?{...session,sport:template.sport||'run'}:session;
    return estimatePlannedTss(canonical,profile.metrics,{template,asOf:todayBR()});
  }
  async function snapshotLoads(athleteId,document){
    const profile=await profileForId(athleteId);
    const sessions=Object.create(null);
    for(const list of Object.values(document.schedule||{}))for(const session of list){
      if(isStrengthAllocation(session))continue;
      sessions[session.id]=loadFor(session,profile);
    }
    return {calculatedAt:new Date().toISOString(),metrics:profile.metrics,runBasis:profile.profile.runBasis,bikeBasis:profile.profile.bikeBasis,sessions};
  }
  const planner=(req,_res,next)=>canPrescribe(req.user)?next():next(fail(403,'Esta ação é permitida ao treinador ou ao atleta sem treinador.'));

  app.post('/api/auth/register',limit('register',10,3600),asyncRoute(async(req,res)=>{
    const body=req.body;
    if(!object(body))throw fail(422,'Informe os dados do cadastro.');
    if(!['athlete','coach'].includes(body.role))throw fail(422,'Escolha conta de atleta ou treinador.');
    if(body.coachingPreference!==undefined&&!['solo','coach'].includes(body.coachingPreference))throw fail(422,'Escolha treinar por conta própria ou com treinador.');
    const appearance=normalizeAppearance(body.appearance);
    const name=personName(body.name),email=emailAddress(body.email),encoded=await hashPassword(body.password);
    try{
      const {rows}=await pool.query('INSERT INTO users(id,name,email,password_hash,role,coaching_preference,profile,professional_required) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,name,email,role,coach_id,coaching_preference,profile,professional_required',[randomUUID(),name,email,encoded,body.role,body.role==='athlete'?(body.coachingPreference||'solo'):'solo',JSON.stringify({appearance}),body.role==='coach']);
      res.status(201).json(await startSession(res,rows[0]));
    }catch(error){if(error.code==='23505')throw fail(409,'Este e-mail já possui uma conta. Entre ou recupere sua senha.');throw error;}
  }));

  app.get('/api/connections',authenticated,asyncRoute(async(req,res)=>{
    if(req.user.role==='coach'){
      const {rows}=await pool.query('SELECT id,email,name,expires_at,used_at FROM connection_codes WHERE coach_id=$1 ORDER BY created_at DESC LIMIT 500',[req.user.id]);
      res.json({coach:null,pending:[],issued:rows.map(row=>({id:row.id,email:row.email,name:row.name,expiresAt:row.expires_at,usedAt:row.used_at}))});return;
    }
    const own=await userById(req.user.id);
    let assigned=null;
    if(own.coach_id){const user=await userById(own.coach_id);assigned={id:user.id,name:user.name,appearance:publicAppearance(user.profile?.appearance)};}
    if (!own.email_verified_at) return res.json({coach:assigned,pending:[],issued:[]});
    const {rows}=await pool.query('SELECT c.id,c.expires_at,u.name AS coach_name FROM connection_codes c JOIN users u ON u.id=c.coach_id WHERE c.email=$1 AND c.used_at IS NULL AND c.expires_at>$2 AND u.active=TRUE ORDER BY c.created_at DESC LIMIT 100',[own.email,new Date()]);
    res.json({coach:assigned,pending:rows.map(row=>({id:row.id,coachName:row.coach_name,expiresAt:row.expires_at})),issued:[]});
  }));
  app.post('/api/connections/codes',authenticated,coach,csrf,limit('connection-issue',30),asyncRoute(async(req,res)=>{
    const email=emailAddress(req.body?.email),name=personName(req.body?.name);
    const existing=await pool.query('SELECT role,coach_id FROM users WHERE email=$1',[email]);
    if(existing.rows[0]&&(existing.rows[0].role!=='athlete'||existing.rows[0].coach_id))throw fail(409,'Essa conta já está vinculada ou não é uma conta de atleta.');
    const normalized=randomBytes(8).toString('hex').toUpperCase();
    const code=normalized.match(/.{4}/g).join('-'),expiresAt=new Date(Date.now()+7*86400000);
    await pool.query('INSERT INTO connection_codes(id,code_hash,coach_id,email,name,expires_at) VALUES($1,$2,$3,$4,$5,$6)',[randomUUID(),digest(normalized),req.user.id,email,name,expiresAt]);
    res.status(201).json({code,expiresAt:expiresAt.toISOString()});
  }));
  app.post('/api/connections/redeem',authenticated,csrf,limit('connection-redeem',15),asyncRoute(async(req,res)=>{
    if(req.user.role!=='athlete')throw fail(403,'Somente atletas podem conectar uma conta de treinador.');
    if(!req.user.email_verified_at)throw fail(403,emailProofRequired);
    await rateLimit(`redeem-user:${req.user.id}`,10);
    if(typeof req.body?.code!=='string'||req.body.code.length>80)throw fail(422,'Informe um código válido.');
    const normalized=req.body.code.replace(/[-\s]/g,'').toUpperCase();
    if(!/^[A-F0-9]{16}$/.test(normalized))throw fail(422,'Informe o código completo fornecido pelo treinador.');
    const client=await pool.connect();let updated;
    try{
      await client.query('BEGIN');
      const {rows:[athlete]}=await client.query("SELECT id,email,email_verified_at,coach_id FROM users WHERE id=$1 AND role='athlete' AND active=TRUE FOR UPDATE",[req.user.id]);
      if(!athlete?.email_verified_at)throw fail(403,emailProofRequired);
      if(athlete.coach_id)throw fail(409,'A conta já está vinculada a um treinador.');
      const now=new Date();
      const {rows}=await client.query('UPDATE connection_codes SET used_at=$1,used_by=$2 WHERE code_hash=$3 AND email=$4 AND used_at IS NULL AND expires_at>$1 RETURNING coach_id',[now,athlete.id,digest(normalized),athlete.email]);
      if(!rows[0])throw fail(400,'Código inválido, expirado ou destinado a outra conta.');
      const trainer=await client.query("SELECT u.id FROM users u LEFT JOIN coach_professionals p ON p.coach_id=u.id WHERE u.id=$1 AND u.role='coach' AND u.active=TRUE AND (u.professional_required=FALSE OR p.status='verified')",[rows[0].coach_id]);
      if(!trainer.rowCount)throw fail(400,'Código indisponível. Solicite outro ao treinador.');
      const result=await client.query("UPDATE users SET coach_id=$1,coaching_preference='coach' WHERE id=$2 AND coach_id IS NULL RETURNING id,name,email,email_verified_at,role,coach_id,coaching_preference,profile",[rows[0].coach_id,athlete.id]);
      if(!result.rowCount)throw fail(409,'A conta já está vinculada a um treinador.');
      await clearCoachSharing(client,req.user.id);
      await client.query("UPDATE coach_directory_requests SET status='cancelled',responded_at=CURRENT_TIMESTAMP WHERE athlete_id=$1 AND status='pending'",[req.user.id]);
      updated=result.rows[0];
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.json(identity(updated,req.session.csrf_token));
  }));

  app.get('/api/profile',authenticated,asyncRoute(async(req,res)=>res.json(await profileForId(req.user.id))));
  app.get('/api/athletes/:id/profile',authenticated,asyncRoute(async(req,res)=>res.json(await profileResponse(await authorizeAthlete(req,req.params.id)))));
  app.put('/api/profile',authenticated,csrf,asyncRoute(async(req,res)=>{
    if(req.user.role!=='athlete')throw fail(403,'As preferências de treino pertencem à conta do atleta.');
    const user=await userById(req.user.id),body=req.body;
    if(!object(body))throw fail(422,'Informe as preferências do atleta.');
    const patch={};
    if(body.level!==undefined){if(!LEVELS.includes(body.level))throw fail(422,'Escolha iniciante, intermediário ou avançado.');patch.level=body.level;}
    if(body.notes!==undefined){if(typeof body.notes!=='string'||body.notes.length>2000)throw fail(422,'Use até 2.000 caracteres nas preferências.');patch.notes=body.notes.trim();}
    if(body.availability!==undefined){
      if(body.availability===null)patch.availability=null;
      else{
        if(!object(body.availability))throw fail(422,'Informe os dias disponíveis por modalidade.');
        const availability={};
        for(const sport of ['run','bike','swim','strength']){
          if(['strength','swim'].includes(sport)&&!Object.hasOwn(body.availability,sport))continue;
          const days=body.availability[sport];
          if(!Array.isArray(days)||days.length>7||days.some(day=>!Number.isInteger(day)||day<1||day>7)||new Set(days).size!==days.length)throw fail(422,'Os dias disponíveis devem ser inteiros únicos entre 1 (segunda) e 7 (domingo).');
          availability[sport]=[...days].sort((a,b)=>a-b);
        }
        patch.availability=availability;
      }
    }
    if(body.coachingPreference!==undefined){
      if(!['solo','coach'].includes(body.coachingPreference)||user.coach_id)throw fail(422,'Uma conta vinculada não pode alterar seu vínculo por essa preferência.');
    }
    await mergeProfile(user.id,patch,body.coachingPreference);
    res.json(await profileForId(user.id));
  }));
  app.put('/api/athletes/:id/profile',authenticated,csrf,asyncRoute(async(req,res)=>{
    const user=await authorizeAthlete(req,req.params.id,{write:true}),body=req.body;
    if(!object(body))throw fail(422,'Informe as configurações das avaliações.');
    const patch={};
    if(body.runBasis!==undefined){if(!['VDOT','CS'].includes(body.runBasis))throw fail(422,'Escolha VDOT ou velocidade crítica.');patch.runBasis=body.runBasis;}
    if(body.bikeBasis!==undefined){if(!['FTP','CP'].includes(body.bikeBasis))throw fail(422,'Escolha FTP ou potência crítica.');patch.bikeBasis=body.bikeBasis;}
    if(body.reviewDays!==undefined){
      if(!object(body.reviewDays)||Object.keys(body.reviewDays).some(metric=>!METRICS.includes(metric)))throw fail(422,'Informe prazos válidos para cada métrica.');
      patch.reviewDays={};
      for(const [metric,days]of Object.entries(body.reviewDays)){
        if(!Number.isInteger(days)||days<1||days>730)throw fail(422,'O prazo de reavaliação deve ser de 1 a 730 dias.');
        patch.reviewDays[metric]=days;
      }
    }
    await mergeProfile(user.id,patch);
    res.json(await profileForId(user.id));
  }));
  app.post('/api/assessments/estimate',authenticated,limit('assessment-estimate',100),asyncRoute(async(req,res)=>{
    try{res.json(calculateAssessment(req.body));}catch(error){if(!error.status)error.status=422;throw error;}
  }));
  app.post('/api/athletes/:id/assessments',authenticated,csrf,limit('assessment-save',100),asyncRoute(async(req,res)=>{
    const user=await authorizeAthlete(req,req.params.id,{write:true}),body=req.body;
    if(!object(body))throw fail(422,'Informe os dados da avaliação.');
    if(!validDate(body.assessedAt)||body.assessedAt>todayBR())throw fail(422,'Informe uma data de avaliação válida, até hoje.');
    if(body.notes!==undefined&&(typeof body.notes!=='string'||body.notes.length>2000))throw fail(422,'Use até 2.000 caracteres nas observações.');
    if((body.method||'manual')==='manual'&&!(body.notes||'').trim())throw fail(422,'Justifique a atualização manual com o resultado ou observação do atleta.');
    let result;try{result=calculateAssessment(body);}catch(error){if(!error.status)error.status=422;throw error;}
    const input={metric:body.metric,method:body.method};
    for(const key of ['value','raceDistanceMeters','raceTimeSeconds','meanPower20min','efforts','factor'])if(body[key]!==undefined)input[key]=body[key];
    const {rows}=await pool.query('INSERT INTO assessments(id,athlete_id,recorded_by,metric,value,unit,method,assessed_at,notes,input,details) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',[randomUUID(),user.id,req.user.id,result.metric,result.value,result.unit,result.method,body.assessedAt,(body.notes||'').trim(),JSON.stringify(input),JSON.stringify(result.details||{})]);
    rows[0].recorder_name=req.user.name;
    res.status(201).json({assessment:serializeAssessment(rows[0])});
  }));
  app.get('/api/dashboard',authenticated,asyncRoute(async(req,res)=>{
    const athletes=req.user.role==='coach'?(await pool.query("SELECT id,name,profile->'reviewDays' AS review_days FROM users WHERE coach_id=$1 AND role='athlete' AND active=TRUE ORDER BY name LIMIT 1000",[req.user.id])).rows:
      [{id:req.user.id,name:req.user.name,review_days:req.user.profile?.reviewDays}];
    const ids=athletes.map(row=>row.id);
    const latest=ids.length?(await pool.query(`SELECT DISTINCT ON (athlete_id,metric) athlete_id,metric,assessed_at
      FROM assessments WHERE athlete_id=ANY($1::text[]) ORDER BY athlete_id,metric,assessed_at DESC,record_order DESC`,[ids])).rows:[];
    const assessmentDates=new Map(latest.map(row=>[`${row.athlete_id}:${row.metric}`,dateString(row.assessed_at)]));
    const alerts=[];
    for(const athlete of athletes)for(const metric of METRICS){
      const assessedAt=assessmentDates.get(`${athlete.id}:${metric}`);
      if(metric==='CSS'&&!assessedAt)continue;
      const reviewDays=Number.isInteger(athlete.review_days?.[metric])?athlete.review_days[metric]:84;
      const status=assessmentStatus(assessedAt?{assessedAt}:null,{reviewDays});
      if(status.status!=='current')alerts.push({athleteId:athlete.id,athleteName:athlete.name,metric,...status});
    }
    res.json({alerts,counts:{athletes:athletes.length,due:alerts.filter(a=>a.status==='due').length,missing:alerts.filter(a=>a.status==='missing').length}});
  }));
  app.get('/api/library',authenticated,asyncRoute(async(req,res)=>{
    const athleteId=req.query.athleteId?(await authorizeAthlete(req,req.query.athleteId)).id:req.user.role==='athlete'?req.user.id:null;
    if(!athleteId){res.json({sessions:globalSessions,personalSessions:[]});return;}
    const {personalCursor,personalPageSize}=req.query;
    const pageSize=personalPageSize===undefined?1000:Number(personalPageSize);
    if(!Number.isInteger(pageSize)||pageSize<1||pageSize>1000)throw fail(422,'Informe um tamanho de página de 1 a 1000 sessões.');
    const paged=personalCursor!==undefined,after=personalCursor==='start'?null:personalCursor;
    if(paged&&after!==null&&(typeof after!=='string'||!UUID.test(after)))throw fail(422,'Referência inválida para a página da biblioteca.');
    const values=[athleteId,pageSize+1];
    if(after)values.push(after);
    const {rows}=await pool.query(`SELECT * FROM personal_sessions WHERE athlete_id=$1${after?' AND id > $3':''} ORDER BY ${paged?'id':'updated_at DESC,id DESC'} LIMIT $2`,values);
    const personalNextCursor=paged&&rows.length>pageSize?rows[pageSize-1].id:null;
    res.json({sessions:globalSessions,personalSessions:rows.slice(0,pageSize).map(serializePersonal),personalNextCursor});
  }));
  function personalInput(body){
    if(!object(body))throw fail(422,'Informe a sessão personalizada.');
    if(body.session?.allocationOnly===true)throw fail(422,'A biblioteca de treinos exige uma sessão com prescrição.');
    const name=personName(body.name);
    if(!TYPES.includes(body.type)||!Array.isArray(body.levels)||body.levels.length<1||body.levels.length>3||new Set(body.levels).size!==body.levels.length||body.levels.some(level=>!LEVELS.includes(level)))throw fail(422,'Escolha o tipo e ao menos um nível da sessão.');
    const errors=validateSession(body.session);
    if(errors.length)throw fail(422,'A sessão contém campos inválidos.',errors);
    if(JSON.stringify(body.session).length>50000)throw fail(422,'A sessão excede o tamanho permitido.');
    if(typeof body.session.name!=='string'||body.session.name.length>100||(body.session.notes?.length??0)>1200)throw fail(422,'Nome ou observações da sessão excedem o limite.');
    const session={...body.session,name};
    if(Array.isArray(session.blocks)){
      try{session.blocks=session.blocks.map(block=>{
        const zoneSnapshot=normalizeBlockZoneSnapshot(block,session.sport);
        return zoneSnapshot?{...block,zoneSnapshot}:block;
      });}catch(error){throw fail(422,error.message);}
    }
    return {name,type:body.type,levels:body.levels,session};
  }
  app.post('/api/athletes/:id/library',authenticated,csrf,asyncRoute(async(req,res)=>{
    const athlete=await authorizeAthlete(req,req.params.id,{write:true}),body=personalInput(req.body);
    const {rows}=await pool.query('INSERT INTO personal_sessions(id,athlete_id,owner_id,name,type,levels,session) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *',[randomUUID(),athlete.id,req.user.id,body.name,body.type,JSON.stringify(body.levels),JSON.stringify(body.session)]);
    res.status(201).json({personalSession:serializePersonal(rows[0])});
  }));
  app.put('/api/athletes/:id/library/:sessionId',authenticated,csrf,asyncRoute(async(req,res)=>{
    const athlete=await authorizeAthlete(req,req.params.id,{write:true}),body=personalInput(req.body);
    if(!UUID.test(req.params.sessionId||''))throw fail(404,'Sessão personalizada não encontrada.');
    const {rows}=await pool.query('UPDATE personal_sessions SET name=$1,type=$2,levels=$3,session=$4,updated_at=$5 WHERE id=$6 AND athlete_id=$7 AND owner_id=$8 RETURNING *',[body.name,body.type,JSON.stringify(body.levels),JSON.stringify(body.session),new Date(),req.params.sessionId,athlete.id,req.user.id]);
    if(!rows[0])throw fail(404,'Sessão personalizada não encontrada ou criada por outra conta.');
    res.json({personalSession:serializePersonal(rows[0])});
  }));
  installPlanLibraryBatch(app,{pool,authenticated,csrf,limit,asyncRoute,authorizeAthlete,personalInput,templateIds:new Set(templates.keys())});
  app.post('/api/athletes/:id/load',authenticated,asyncRoute(async(req,res)=>{
    const athlete=await authorizeAthlete(req,req.params.id),profile=await profileResponse(athlete);
    let session=req.body?.session;
    if(!object(session))throw fail(422,'Informe uma sessão de treino.');
    if(!session.custom&&!session.templateId){if(session.blocks||session.reps)session={custom:session,sport:session.sport};else if(req.body.templateId)session={...session,templateId:req.body.templateId};}
    if(session.custom){const errors=validateSession(session.custom);if(errors.length)throw fail(422,'A sessão contém campos inválidos.',errors);}
    res.json(loadFor(session,profile));
  }));
  return {authorizeAthlete,profileForId,profileResponse,metricsAt,mergeProfile,snapshotLoads,planner};
}
