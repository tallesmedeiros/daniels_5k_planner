import {randomUUID} from 'node:crypto';
import {FITNESS_PROTOCOLS,fitnessProtocol,FITNESS_PROTOCOL_LIMITATION} from '../public/fitness-protocols.mjs';
import {buildFitnessEstimates,fitnessDate,fitnessToday,shiftFitnessDay,ESTIMATE_WINDOW_DAYS} from './fitness-estimates.mjs';
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const fail=(status,message)=>Object.assign(Error(message),{status});
const validDate=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&value>='2000-01-01'&&Number.isFinite(Date.parse(`${value}T12:00:00Z`))&&new Date(`${value}T12:00:00Z`).toISOString().slice(0,10)===value;
const notes=value=>{if(value!==undefined&&(typeof value!=='string'||value.length>2000))throw fail(422,'Use até 2.000 caracteres nas observações.');return (value||'').trim();};
const serialize=row=>({id:row.id,athleteId:row.athlete_id,protocolId:row.protocol_id,scheduledOn:fitnessDate(row.scheduled_on),notes:row.notes,status:row.status,version:row.version,assessmentId:row.assessment_id||null,createdBy:row.created_by,createdAt:row.created_at,updatedAt:row.updated_at,protocol:fitnessProtocol(row.protocol_id)});
export function installFitnessWorkflow(app,{pool,authenticated,csrf,limit,asyncRoute,v2}){
  const base='/api/athletes/:id';
  async function lockedAthlete(client,req,id){
    const row=(await client.query('SELECT id,role,coach_id,active FROM users WHERE id=$1 FOR UPDATE',[id])).rows[0];
    if(!row||!row.active||row.role!=='athlete')throw fail(404,'Atleta não encontrado.');
    if(req.user.id===row.id&&!row.coach_id)return row;
    if(req.user.role==='coach'&&row.coach_id===req.user.id)return row;
    throw fail(403,'As avaliações são geridas pelo treinador atual do atleta.');
  }
  async function estimates(client,athleteId,today=fitnessToday(),lock=false){
    const rows=(await client.query(`SELECT * FROM activities WHERE athlete_id=$1 AND deleted_at IS NULL AND performed_on >= $2 AND performed_on <= $3 ORDER BY id${lock?' FOR UPDATE':''}`,[athleteId,shiftFitnessDay(today,-ESTIMATE_WINDOW_DAYS+1),today])).rows;
    return buildFitnessEstimates(rows,{today});
  }
  app.get('/api/fitness-protocols',authenticated,(_req,res)=>res.json({protocols:FITNESS_PROTOCOLS,limitations:[FITNESS_PROTOCOL_LIMITATION]}));
  app.get(`${base}/fitness-estimates`,authenticated,limit('fitness-estimates',120),asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id);
    const result=await estimates(pool,athlete.id);
    if(req.query.metric!==undefined){if(!['VDOT','FTP','CP','CS','LTP','LTHR','CSS'].includes(req.query.metric))throw fail(422,'Métrica inválida.');result.candidates=result.candidates.filter(candidate=>candidate.metric===req.query.metric);result.unavailable=result.unavailable.filter(item=>item.metric===req.query.metric);}
    res.json(result);
  }));
  app.post(`${base}/fitness-estimates/accept`,authenticated,csrf,limit('fitness-estimate-accept',30),asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id,{write:true});
    if(req.body?.confirmEstimate!==true||req.body?.confirmMaximalEffort!==true)throw fail(422,'Confirme que o valor é uma estimativa e que o esforço foi máximo, contínuo e realizado em condições apropriadas.');
    if(typeof req.body.candidateId!=='string'||! /^[a-f0-9]{64}$/.test(req.body.candidateId))throw fail(422,'Selecione uma sugestão atual.');
    const note=notes(req.body.notes);if(!note)throw fail(422,'Registre a justificativa da revisão do esforço e das condições.');
    const client=await pool.connect();let row;
    try{
      await client.query('BEGIN');await lockedAthlete(client,req,athlete.id);
      const result=await estimates(client,athlete.id,fitnessToday(),true),candidate=result.candidates.find(item=>item.id===req.body.candidateId);
      if(!candidate)throw fail(409,'A sugestão mudou ou deixou de ter dados suficientes. Atualize a análise antes de confirmar.');
      const latest=(await client.query('SELECT id,assessed_at FROM assessments WHERE athlete_id=$1 AND metric=$2 ORDER BY assessed_at DESC,record_order DESC LIMIT 1',[athlete.id,candidate.metric])).rows[0];
      if(latest&&fitnessDate(latest.assessed_at)>candidate.assessedAt)throw fail(409,'Já existe uma avaliação mais recente que o esforço sugerido. Ela não será substituída por uma estimativa antiga.');
      const same=(await client.query("SELECT id,input FROM assessments WHERE athlete_id=$1 AND metric=$2 AND method='training-estimate' AND assessed_at=$3",[athlete.id,candidate.metric,candidate.assessedAt])).rows.find(item=>item.input?.candidateId===candidate.id);
      if(same)throw fail(409,'Esta sugestão já foi registrada.');
      const input={...candidate.input,candidateId:candidate.id,evidence:candidate.evidence,confirmEstimate:true,confirmMaximalEffort:true};
      const details={...candidate.details,provenance:'local-training-observation',algorithmVersion:1,eligibleSessions:candidate.eligibleSessions,eligibleDays:candidate.eligibleDays,warnings:candidate.warnings};
      row=(await client.query('INSERT INTO assessments(id,athlete_id,recorded_by,metric,value,unit,method,assessed_at,notes,input,details) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *',[randomUUID(),athlete.id,req.user.id,candidate.metric,candidate.value,candidate.unit,'training-estimate',candidate.assessedAt,note,JSON.stringify(input),JSON.stringify(details)])).rows[0];
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.status(201).json({assessment:{id:row.id,metric:row.metric,value:row.value,unit:row.unit,method:row.method,assessedAt:fitnessDate(row.assessed_at),notes:row.notes,input:row.input,details:row.details}});
  }));
  app.get(`${base}/fitness-tests`,authenticated,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id),values=[athlete.id];let clause='';
    for(const [key,operator] of [['from','>='],['to','<=']])if(req.query[key]!==undefined){if(!validDate(req.query[key]))throw fail(422,'Informe datas válidas para consultar os testes.');values.push(req.query[key]);clause+=` AND scheduled_on ${operator} $${values.length}`;}
    if(req.query.from&&req.query.to&&req.query.from>req.query.to)throw fail(422,'O início deve anteceder o fim do intervalo.');
    values.push(fitnessToday());
    const rows=(await pool.query(`SELECT * FROM fitness_tests WHERE athlete_id=$1${clause} ORDER BY CASE WHEN status='scheduled' AND scheduled_on >= $${values.length} THEN 0 WHEN status='scheduled' THEN 1 ELSE 2 END,scheduled_on DESC,id LIMIT 1000`,values)).rows;
    res.json({tests:rows.map(serialize)});
  }));
  app.post(`${base}/fitness-tests`,authenticated,csrf,limit('fitness-test-create',60),asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id,{write:true}),body=req.body||{},protocol=fitnessProtocol(body.protocolId),today=fitnessToday();
    if(!protocol)throw fail(422,'Escolha um protocolo disponível.');
    if(!validDate(body.scheduledOn)||body.scheduledOn<today||body.scheduledOn>shiftFitnessDay(today,730))throw fail(422,'Agende uma data de hoje até dois anos à frente.');
    const note=notes(body.notes),client=await pool.connect();let row;
    try{
      await client.query('BEGIN');await lockedAthlete(client,req,athlete.id);
      const existing=(await client.query("SELECT id FROM fitness_tests WHERE athlete_id=$1 AND scheduled_on=$2 AND status='scheduled'",[athlete.id,body.scheduledOn])).rows;
      if(existing.length)throw fail(409,'Já existe um teste agendado neste dia. Cancele-o antes de substituir o protocolo.');
      row=(await client.query('INSERT INTO fitness_tests(id,athlete_id,created_by,protocol_id,scheduled_on,notes) VALUES($1,$2,$3,$4,$5,$6) RETURNING *',[randomUUID(),athlete.id,req.user.id,protocol.id,body.scheduledOn,note])).rows[0];
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.status(201).json({test:serialize(row)});
  }));
  app.patch(`${base}/fitness-tests/:testId`,authenticated,csrf,asyncRoute(async(req,res)=>{
    const athlete=await v2.authorizeAthlete(req,req.params.id,{write:true}),body=req.body||{};
    if(!UUID.test(req.params.testId||''))throw fail(404,'Teste não encontrado.');
    if(!Number.isSafeInteger(body.version)||body.version<1||body.version>=2147483647||!['cancelled','completed'].includes(body.status))throw fail(422,'Informe a versão e uma alteração válida para o teste.');
    const client=await pool.connect();let row;
    try{
      await client.query('BEGIN');await lockedAthlete(client,req,athlete.id);
      const current=(await client.query('SELECT * FROM fitness_tests WHERE id=$1 AND athlete_id=$2 FOR UPDATE',[req.params.testId,athlete.id])).rows[0];
      if(!current)throw fail(404,'Teste não encontrado.');
      if(current.version!==body.version||current.status!=='scheduled')throw fail(409,'O teste foi alterado ou já foi concluído/cancelado. Atualize o calendário.');
      let assessmentId=null;
      if(body.status==='completed'){
        if(!UUID.test(body.assessmentId||''))throw fail(422,'Registre o resultado da avaliação antes de concluir o teste.');
        const assessment=(await client.query('SELECT * FROM assessments WHERE id=$1 AND athlete_id=$2',[body.assessmentId,athlete.id])).rows[0],protocol=fitnessProtocol(current.protocol_id);
        if(!assessment||assessment.metric!==protocol.metric||fitnessDate(assessment.assessed_at)<fitnessDate(current.scheduled_on)||fitnessDate(assessment.assessed_at)>fitnessToday()||assessment.method==='training-estimate')throw fail(422,'A avaliação deve pertencer a este atleta, corresponder ao parâmetro do teste e ter sido realizada na data agendada ou depois.');
        assessmentId=assessment.id;
      }
      row=(await client.query('UPDATE fitness_tests SET status=$1,assessment_id=$2,version=version+1,updated_at=$3 WHERE id=$4 RETURNING *',[body.status,assessmentId,new Date(),current.id])).rows[0];
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.json({test:serialize(row)});
  }));
}
