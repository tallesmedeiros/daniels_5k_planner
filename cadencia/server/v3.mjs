import {randomUUID} from 'node:crypto';
import {personName} from './security.mjs';
import {calculateActivityTss,estimatePlannedTss,buildTrainingSeries} from '../public/training-load.mjs';

const DAY=86400000;
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const fail=(status,message)=>Object.assign(Error(message),{status});
const todayBR=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const dateString=value=>value instanceof Date?`${value.getFullYear()}-${String(value.getMonth()+1).padStart(2,'0')}-${String(value.getDate()).padStart(2,'0')}`:String(value).slice(0,10);
const validDate=value=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||Number(value.slice(0,4))<2000)return false;const d=new Date(`${value}T12:00:00Z`);return Number.isFinite(d.valueOf())&&d.toISOString().slice(0,10)===value;};
const dateTime=value=>Date.parse(`${value}T12:00:00Z`);
const shiftDay=(value,days)=>new Date(dateTime(value)+days*DAY).toISOString().slice(0,10);
const serialize=row=>({id:row.id,athleteId:row.athlete_id,name:row.name,performedOn:dateString(row.performed_on),sport:row.sport,input:row.input,load:row.load,thresholds:row.thresholds,version:row.version,recordedBy:row.recorded_by,updatedBy:row.updated_by,createdAt:row.created_at,updatedAt:row.updated_at});

function normalizedInput(raw){
  if(!object(raw)||!['run','bike','strength','other'].includes(raw.sport))throw fail(422,'Escolha uma modalidade válida para a atividade.');
  if(!finite(raw.durationSeconds)||raw.durationSeconds<=0||raw.durationSeconds>86400)throw fail(422,'Informe a duração da atividade, em segundos, entre zero e 24 horas.');
  const input={sport:raw.sport,durationSeconds:raw.durationSeconds};
  if(raw.distanceMeters!==undefined&&raw.distanceMeters!==null){
    if(!finite(raw.distanceMeters)||raw.distanceMeters<=0||raw.distanceMeters>2000000)throw fail(422,'Informe uma distância positiva, em metros, de até 2.000 km.');
    input.distanceMeters=raw.distanceMeters;
  }
  for(const key of ['paceSecondsPerKm','normalizedPowerWatts','averagePowerWatts','averageHeartRate']){
    if(raw[key]!==undefined&&raw[key]!==null){if(!finite(raw[key]))throw fail(422,'As medidas da atividade devem ser números finitos.');input[key]=raw[key];}
  }
  if(raw.paceReliable!==undefined){if(typeof raw.paceReliable!=='boolean')throw fail(422,'Informe se o ritmo é confiável.');input.paceReliable=raw.paceReliable;}
  if(raw.blocks!==undefined){
    if(!Array.isArray(raw.blocks)||raw.blocks.length<1||raw.blocks.length>200)throw fail(422,'Uma atividade aceita de 1 a 200 blocos.');
    input.blocks=raw.blocks.map(block=>{
      if(!object(block)||!finite(block.durationSeconds)||block.durationSeconds<=0||block.durationSeconds>86400)throw fail(422,'Cada bloco precisa de uma duração positiva válida.');
      const result={durationSeconds:block.durationSeconds};
      for(const key of ['paceSecondsPerKm','powerWatts','heartRate'])if(block[key]!==undefined&&block[key]!==null){if(!finite(block[key]))throw fail(422,'As medidas dos blocos devem ser números finitos.');result[key]=block[key];}
      return result;
    });
    if(Math.abs(input.blocks.reduce((sum,block)=>sum+block.durationSeconds,0)-input.durationSeconds)>1)throw fail(422,'A soma dos blocos deve corresponder à duração da atividade (tolerância de 1 segundo).');
  }
  return input;
}
function activityDate(value){if(!validDate(value)||value>todayBR())throw fail(422,'Informe uma data de realização válida, de 2000 até hoje.');return value;}
function requestedVersion(value){if(!Number.isSafeInteger(value)||value<1||value>2147483647)throw fail(422,'Informe a versão atual da atividade.');return value;}
function dateRange(query,{defaults=false,maxDays=null}={}){
  const today=todayBR(),from=query.from??(defaults?shiftDay(today,-89):null),to=query.to??(defaults?shiftDay(today,28):today);
  if((from!==null&&!validDate(from))||!validDate(to)||(from!==null&&from>to))throw fail(422,'Informe um intervalo de datas válido.');
  if(maxDays&&to>shiftDay(today,366))throw fail(422,'A projeção pode alcançar até 366 dias a partir de hoje.');
  if(maxDays&&from!==null&&(dateTime(to)-dateTime(from))/DAY+1>maxDays)throw fail(422,`O período exibido pode ter até ${maxDays} dias.`);
  return {from,to,today};
}
function aggregate(items,dateOf,loadOf,countName){
  const dates=new Map();
  for(const item of items){
    const date=dateOf(item),load=loadOf(item);
    if(!dates.has(date))dates.set(date,{date,tss:0,missingCount:0,[countName]:0});
    const day=dates.get(date);day[countName]++;
    if(load?.available===true&&finite(load.points)&&load.points>=0)day.tss+=load.points;
    else day.missingCount++;
  }
  // Keep the known subtotal for diagnostics; the series marks incomplete days unknown.
  return [...dates.values()].sort((a,b)=>a.date.localeCompare(b.date));
}

export function installV3(app,{pool,library,authenticated,csrf,limit,asyncRoute,v2}){
  const templates=new Map(library.sessions.map(t=>[t.id,t]));
  async function calculated(athlete,body){
    if(!object(body))throw fail(422,'Informe os dados da atividade.');
    const performedOn=activityDate(body.performedOn),input=normalizedInput(body.input);
    const thresholds=await v2.metricsAt(athlete,performedOn);
    const load=calculateActivityTss(input,thresholds,{asOf:performedOn});
    return {performedOn,input,thresholds,load};
  }
  async function activityRows(id,{from=null,to=todayBR()}={}){
    const values=[id,to];let clause='';
    if(from!==null){values.push(from);clause=' AND performed_on >= $3';}
    return (await pool.query(`SELECT * FROM activities WHERE athlete_id=$1 AND deleted_at IS NULL AND performed_on <= $2${clause} ORDER BY performed_on DESC,created_at DESC,id DESC`,values)).rows;
  }
  async function missingOrConflict(athleteId,id){
    const {rows}=await pool.query('SELECT id FROM activities WHERE id=$1 AND athlete_id=$2 AND deleted_at IS NULL',[id,athleteId]);
    throw fail(rows[0]?409:404,rows[0]?'A atividade foi alterada em outro acesso. Recarregue antes de salvar.':'Atividade não encontrada.');
  }
  async function accessiblePlans(req,athlete){
    // Self-authored historical plans stay private to their athlete after linking.
    if(req.user.role==='coach')return (await pool.query('SELECT * FROM plans WHERE athlete_id=$1 AND coach_id=$2 ORDER BY updated_at DESC',[athlete.id,req.user.id])).rows;
    return (await pool.query('SELECT * FROM plans WHERE athlete_id=$1 AND (coach_id=$1 OR published_document IS NOT NULL) ORDER BY updated_at DESC',[athlete.id])).rows;
  }
  function viewedDocument(req,row){return req.user.role==='athlete'&&row.coach_id!==req.user.id?row.published_document:row.document;}

  app.get('/api/athletes/:id/activities',authenticated,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),range=dateRange(req.query);
    res.json({activities:(await activityRows(athlete.id,range)).map(serialize)});
  }));
  app.post('/api/athletes/:id/activities/estimate',authenticated,limit('activity-estimate',200),asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id);
    res.json((await calculated(athlete,req.body)).load);
  }));
  app.post('/api/athletes/:id/activities',authenticated,csrf,limit('activity-save',200),asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),name=personName(req.body?.name),data=await calculated(athlete,req.body);
    const {rows}=await pool.query('INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds) VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,$9) RETURNING *',[randomUUID(),athlete.id,req.user.id,name,data.performedOn,data.input.sport,JSON.stringify(data.input),JSON.stringify(data.load),JSON.stringify(data.thresholds)]);
    res.status(201).json({activity:serialize(rows[0])});
  }));
  app.put('/api/athletes/:id/activities/:activityId',authenticated,csrf,limit('activity-save',200),asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),id=req.params.activityId;
    if(!UUID.test(id))throw fail(404,'Atividade não encontrada.');
    const version=requestedVersion(req.body?.version),name=personName(req.body?.name),data=await calculated(athlete,req.body);
    const {rows}=await pool.query('UPDATE activities SET name=$1,performed_on=$2,sport=$3,input=$4,load=$5,thresholds=$6,updated_by=$7,updated_at=$8,version=version+1 WHERE id=$9 AND athlete_id=$10 AND version=$11 AND deleted_at IS NULL RETURNING *',[name,data.performedOn,data.input.sport,JSON.stringify(data.input),JSON.stringify(data.load),JSON.stringify(data.thresholds),req.user.id,new Date(),id,athlete.id,version]);
    if(!rows[0])await missingOrConflict(athlete.id,id);
    res.json({activity:serialize(rows[0])});
  }));
  app.delete('/api/athletes/:id/activities/:activityId',authenticated,csrf,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),id=req.params.activityId;
    if(!UUID.test(id))throw fail(404,'Atividade não encontrada.');
    const version=requestedVersion(req.body?.version);
    const {rows}=await pool.query('UPDATE activities SET deleted_at=$1,updated_at=$1,updated_by=$2,version=version+1 WHERE id=$3 AND athlete_id=$4 AND version=$5 AND deleted_at IS NULL RETURNING id',[new Date(),req.user.id,id,athlete.id,version]);
    if(!rows[0])await missingOrConflict(athlete.id,id);
    res.json({ok:true});
  }));
  app.put('/api/athletes/:id/training-baseline',authenticated,csrf,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id,{write:true}),body=req.body;
    if(!object(body)||!validDate(body.date)||body.date>todayBR()||!finite(body.ctl)||!finite(body.atl)||body.ctl<0||body.atl<0||body.ctl>500||body.atl>500)throw fail(422,'Informe data de 2000 até hoje e valores iniciais de CTL e ATL entre 0 e 500.');
    const baseline={date:body.date,ctl:body.ctl,atl:body.atl};
    await v2.mergeProfile(athlete.id,{trainingBaseline:baseline});res.json({baseline});
  }));
  app.get('/api/athletes/:id/training-load',authenticated,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),{from,to,today}=dateRange(req.query,{defaults:true,maxDays:730});
    const [rows,plans]=await Promise.all([activityRows(athlete.id,{to:to<today?to:today}),accessiblePlans(req,athlete)]);
    const activities=rows.map(serialize),dailyActual=aggregate(activities,a=>a.performedOn,a=>a.load,'activityCount');
    const planOptions=plans.map(p=>({id:p.id,name:viewedDocument(req,p).name}));
    const planned=[];let selectedPlan=null;
    if(req.query.planId!==undefined&&req.query.planId!==''){
      if(typeof req.query.planId!=='string'||!UUID.test(req.query.planId))throw fail(404,'Plano não encontrado.');
      selectedPlan=plans.find(p=>p.id===req.query.planId);if(!selectedPlan)throw fail(404,'Plano não encontrado.');
      const doc=viewedDocument(req,selectedPlan),metrics=await v2.metricsAt(athlete,today);
      for(const [week,list] of Object.entries(doc.schedule||{}))for(const session of list){
        const date=shiftDay(doc.start,(Number(week)-1)*7+session.day-1);
        if(date<=today||date>to)continue;
        const template=templates.get(session.templateId),canonical=template&&!session.custom?{...session,sport:template.sport||'run'}:session;
        const load=estimatePlannedTss(canonical,metrics,{template,asOf:today});
        planned.push({date,sessionId:session.id,load});
      }
    }
    const dailyPlanned=aggregate(planned,item=>item.date,item=>item.load,'sessionCount');
    const baseline=object(athlete.profile?.trainingBaseline)?athlete.profile.trainingBaseline:null;
    const series=buildTrainingSeries({from,to,today,dailyActual,dailyPlanned,baseline});
    const warnings=[...(series.warnings||[])];
    if(!selectedPlan&&to>today)warnings.push('Nenhum plano selecionado para a projeção; os dias futuros sem sessão informada usam carga zero.');
    res.json({...series,athlete:{id:athlete.id,name:athlete.name},activities:activities.filter(a=>a.performedOn>=from&&a.performedOn<=to),baseline:series.baseline??baseline,configuredBaseline:baseline,canRecord:true,canManageBaseline:req.user.role==='coach'||!athlete.coach_id,planOptions,selectedPlanId:selectedPlan?.id||null,methods:[...new Set([...activities.map(a=>a.load?.method),...planned.map(p=>p.load?.method)].filter(Boolean))],warnings});
  }));
}
