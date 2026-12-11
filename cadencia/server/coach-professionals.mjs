import express from 'express';
import { randomUUID } from 'node:crypto';
import { COACH_REGIONS, COACH_SPECIALTIES, COACH_DOCUMENT_LIMIT, COACH_CERTIFICATE_LIMIT, CREF_LOOKUP } from '../public/coach-credentials.mjs';
import { normalizeCref, verifyCref } from './cref-verification.mjs';
import { clearCoachSharing } from './athlete-connections.mjs';
import { emailProofRequired } from './email-verification.mjs';

const fail = (status,message) => Object.assign(Error(message), { status });
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const conflict = () => fail(409,'A ficha mudou em outro acesso. Atualize antes de continuar.');
const text = (value,max) => typeof value === 'string' && value.trim().length <= max ? value.trim() : null;
const ver = value => Number.isSafeInteger(value) && value >= 0 && value < 2147483647;
const json = value => value == null ? null : JSON.stringify(value);
const privateMeta = row => ({ id:row.id, kind:row.kind, title:row.title, mediaType:row.media_type, reviewStatus:row.review_status });

export const needsProfessionalReview = user => user?.role === 'coach' && user.professional_required === true && user.professional_status !== 'verified';
export const isCoachReviewer = (config,user) => user?.role === 'coach' && !user.professional_required && !!config.adminEmail && user.email === config.adminEmail.trim().toLowerCase();

export function gateCoachProfessional(req,_res,next) {
  const path = req.path;
  const mailboxHistory = ['GET','PATCH','DELETE'].includes(req.method) && (path === '/mailbox' || path.startsWith('/mailbox/'));
  if (!needsProfessionalReview(req.user) || mailboxHistory || path === '/session' || path === '/health' || path === '/account/appearance' || path.startsWith('/auth/') || path === '/coach-professional' || path.startsWith('/coach-professional/')) return next();
  next(fail(403,'Conclua a verificação profissional para acessar os recursos de treinador.'));
}

function profileInput(body) {
  const region = body?.region;
  const registration = normalizeCref(body?.registration,region);
  const city = text(body?.city,100), curriculum = text(body?.curriculum,3000);
  const specialties = body?.specialties;
  if (!COACH_REGIONS.includes(region) || !registration) throw fail(422,'Informe um número de CREF e uma UF válidos.');
  if (!city || !curriculum || !Array.isArray(specialties) || specialties.length < 1 || specialties.length > Object.keys(COACH_SPECIALTIES).length || new Set(specialties).size !== specialties.length || specialties.some(value => !Object.hasOwn(COACH_SPECIALTIES,value))) throw fail(422,'Informe cidade, modalidades e currículo.');
  if (typeof body.remote !== 'boolean' || typeof body.listed !== 'boolean' || !ver(body.version)) throw fail(422,'Confira as opções da ficha profissional.');
  return { region,registration,city,curriculum,specialties,remote:body.remote,listed:body.listed };
}

function credentialType(data) {
  if (!Buffer.isBuffer(data) || data.length < 14 || data.length > COACH_DOCUMENT_LIMIT) throw fail(422,'Envie um PDF, PNG ou JPEG de até 4 MB.');
  if (data.subarray(0,5).equals(Buffer.from('%PDF-')) && data.subarray(-1024).includes(Buffer.from('%%EOF'))) return 'application/pdf';
  if (data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) && data.subarray(-8,-4).equals(Buffer.from('IEND'))) return 'image/png';
  if (data.subarray(0,3).equals(Buffer.from('ffd8ff','hex')) && data.subarray(-2).equals(Buffer.from('ffd9','hex'))) return 'image/jpeg';
  throw fail(422,'O conteúdo precisa ser um arquivo PDF, PNG ou JPEG válido.');
}

function profileView(row,documents = []) {
  if (!row) return null;
  return { id:row.coach_id, name:row.name, status:row.status, registration:row.registration, region:row.region,
    city:row.city, specialties:row.specialties, remote:row.remote, curriculum:row.curriculum, listed:row.listed,
    version:row.version, cref:row.cref_evidence, verifiedAt:row.verified_at, reviewNote:row.review_note,
    documents:documents.map(privateMeta) };
}

export function installCoachProfessionals(app,{pool,config,authenticated,csrf,limit,asyncRoute,crefFetch}) {
  const name = '/api/coach-professional';
  const reviewPath = '/api/coach-professional-review';
  const directory = '/api/coach-directory';
  const coachOnly = (req,_res,next) => req.user.role === 'coach' ? next() : next(fail(403,'Esta ação é exclusiva de treinadores.'));
  const athleteOnly = (req,_res,next) => req.user.role === 'athlete' ? next() : next(fail(403,'Esta ação é exclusiva de atletas.'));
  const reviewer = (req,_res,next) => isCoachReviewer(config,req.user) ? next() : next(fail(403,'Esta ação é exclusiva da revisão profissional.'));
  const write = limit('coach-professional',50), searchLimit = limit('coach-search',120);

  async function transaction(action) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await action(client);
      await client.query('COMMIT');
      return result;
    } catch(error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') throw fail(409,'Já existe uma ficha ou um registro com esses dados.');
      throw error;
    } finally { client.release(); }
  }

  async function readProfile(id,client=pool) {
    const { rows } = await client.query('SELECT p.*,u.name FROM coach_professionals p JOIN users u ON u.id=p.coach_id WHERE p.coach_id=$1 AND u.active=TRUE',[id]);
    if (!rows[0]) return null;
    const docs = await client.query('SELECT id,kind,title,media_type,review_status FROM coach_credentials WHERE coach_id=$1 ORDER BY uploaded_at,id',[id]);
    return profileView(rows[0],docs.rows);
  }

  async function lockProfile(client,id,version) {
    if (!ver(version)) throw fail(422,'Informe a versão atual da ficha.');
    const { rows } = await client.query('SELECT * FROM coach_professionals WHERE coach_id=$1 FOR UPDATE',[id]);
    const row = rows[0];
    if ((row?.version ?? 0) !== version) throw conflict();
    return row;
  }

  app.get(name,authenticated,coachOnly,asyncRoute(async(req,res)=>{
    res.json({ profile:await readProfile(req.user.id), automated:!!config.crefVerification?.url });
  }));

  app.put(name,authenticated,coachOnly,csrf,write,asyncRoute(async(req,res)=>{
    const data = profileInput(req.body), id = req.user.id;
    await transaction(async client=>{
      const current = await lockProfile(client,id,req.body.version);
      const values = [id,data.region,data.registration,data.city,json(data.specialties),data.remote,data.curriculum,data.listed];
      if (!current) {
        await client.query(`INSERT INTO coach_professionals(coach_id,region,registration,city,specialties,remote,curriculum,listed)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,values);
        return;
      }
      const changedCref = current.region !== data.region || current.registration !== data.registration;
      const status = changedCref ? 'draft' : current.status;
      await client.query(`UPDATE coach_professionals SET region=$2,registration=$3,city=$4,specialties=$5,remote=$6,curriculum=$7,listed=$8,
        status=$9,cref_evidence=$10,verified_registration=$11,verified_at=$12,reviewed_by=$13,review_note=$14,version=version+1,updated_at=CURRENT_TIMESTAMP
        WHERE coach_id=$1`,[...values,status,json(changedCref ? null : current.cref_evidence),changedCref ? null : current.verified_registration,
        changedCref ? null : current.verified_at,changedCref ? null : current.reviewed_by,changedCref ? '' : current.review_note]);
    });
    res.json({ profile:await readProfile(id), automated:!!config.crefVerification?.url });
  }));

  app.post(`${name}/documents/:kind`,authenticated,coachOnly,csrf,limit('coach-pdf',20,3600),express.raw({type:'application/octet-stream',limit:COACH_DOCUMENT_LIMIT}),asyncRoute(async(req,res)=>{
    const kind = req.params.kind, id = req.user.id, documentId = req.query.id;
    if (!['diploma','certificate'].includes(kind) || !uuid(documentId)) throw fail(422,'Informe o tipo e o identificador do documento.');
    const title = kind === 'diploma' ? 'Diploma' : text(req.query.title,120);
    const version = Number(req.get('X-Profile-Version'));
    if (!title) throw fail(422,'Informe o nome da certificação.');
    const type = credentialType(req.body);
    await transaction(async client=>{
      const current = await lockProfile(client,id,version);
      if (!current) throw fail(409,'Salve a ficha antes de enviar documentos.');
      const docs = await client.query('SELECT id,slot FROM coach_credentials WHERE coach_id=$1',[id]);
      if (docs.rows.some(doc=>doc.id === documentId)) return;
      const slot = kind === 'diploma' ? 0 : Array.from({length:COACH_CERTIFICATE_LIMIT},(_,index)=>index+1).find(candidate=>!docs.rows.some(doc=>doc.slot===candidate));
      if (slot === undefined) throw fail(422,`Envie até ${COACH_CERTIFICATE_LIMIT} comprovações de certificação.`);
      if (kind === 'diploma') await client.query("DELETE FROM coach_credentials WHERE coach_id=$1 AND kind='diploma'",[id]);
      await client.query('INSERT INTO coach_credentials(id,coach_id,kind,slot,title,media_type,contents) VALUES($1,$2,$3,$4,$5,$6,$7)',[documentId,id,kind,slot,title,type,req.body]);
      if (kind === 'diploma') await client.query(`UPDATE coach_professionals SET status='draft',verified_registration=NULL,verified_at=NULL,reviewed_by=NULL,review_note='',version=version+1,updated_at=CURRENT_TIMESTAMP WHERE coach_id=$1`,[id]);
      else await client.query('UPDATE coach_professionals SET version=version+1,updated_at=CURRENT_TIMESTAMP WHERE coach_id=$1',[id]);
    });
    res.status(201).json({ profile:await readProfile(id), automated:!!config.crefVerification?.url });
  }));

  async function download(coachId,documentId,res) {
    if (!uuid(coachId) || !uuid(documentId)) throw fail(404,'Documento não encontrado.');
    const { rows } = await pool.query('SELECT kind,media_type,contents FROM coach_credentials WHERE id=$1 AND coach_id=$2',[documentId,coachId]);
    const file = rows[0];
    if (!file) throw fail(404,'Documento não encontrado.');
    const extension = {'application/pdf':'pdf','image/png':'png','image/jpeg':'jpg'}[file.media_type];
    res.set('Content-Disposition',`attachment; filename="${file.kind === 'diploma' ? 'diploma' : 'certificacao'}.${extension}"`);
    res.type('application/octet-stream').send(file.contents);
  }

  app.get(`${name}/documents/:documentId`,authenticated,coachOnly,asyncRoute(async(req,res)=>download(req.user.id,req.params.documentId,res)));
  app.get(`${reviewPath}/:id/documents/:documentId`,authenticated,reviewer,asyncRoute(async(req,res)=>download(req.params.id,req.params.documentId,res)));

  app.delete(`${name}/documents/:documentId`,authenticated,coachOnly,csrf,write,asyncRoute(async(req,res)=>{
    if (!uuid(req.params.documentId)) throw fail(404,'Documento não encontrado.');
    const id = req.user.id;
    await transaction(async client=>{
      await lockProfile(client,id,req.body?.version);
      const { rows } = await client.query("DELETE FROM coach_credentials WHERE id=$1 AND coach_id=$2 AND kind='certificate' RETURNING id",[req.params.documentId,id]);
      if (!rows.length) throw fail(404,'Certificação não encontrada.');
      await client.query('UPDATE coach_professionals SET version=version+1,updated_at=CURRENT_TIMESTAMP WHERE coach_id=$1',[id]);
    });
    res.json({ profile:await readProfile(id), automated:!!config.crefVerification?.url });
  }));

  app.post(`${name}/submit`,authenticated,coachOnly,csrf,limit('coach-submit',10,3600),asyncRoute(async(req,res)=>{
    const id = req.user.id, version = req.body?.version, current = await readProfile(id);
    if (!current || !current.documents.some(doc=>doc.kind === 'diploma')) throw fail(422,'Salve a ficha e envie o diploma para revisão.');
    if (version !== current.version) throw conflict();
    if (current.status === 'verified') throw fail(409,'O registro já está verificado.');
    const evidence = await verifyCref(config.crefVerification,{ name:req.user.name,region:current.region,registration:current.registration },crefFetch);
    await transaction(async client=>{
      await lockProfile(client,id,version);
      await client.query("UPDATE coach_professionals SET status='pending',cref_evidence=$2,review_note='',version=version+1,updated_at=CURRENT_TIMESTAMP WHERE coach_id=$1",[id,json(evidence)]);
    });
    res.json({ profile:await readProfile(id), automated:!!config.crefVerification?.url });
  }));

  app.get(reviewPath,authenticated,reviewer,asyncRoute(async(_req,res)=>{
    const { rows } = await pool.query(`SELECT DISTINCT p.coach_id,p.status,u.name,p.updated_at
      FROM coach_professionals p JOIN users u ON u.id=p.coach_id
      LEFT JOIN coach_credentials c ON c.coach_id=p.coach_id AND c.kind='certificate' AND c.review_status='pending'
      WHERE u.active=TRUE AND (p.status='pending' OR (p.status='verified' AND c.id IS NOT NULL))
      ORDER BY p.updated_at LIMIT 100`);
    res.json({ reviews:rows.map(row=>({ id:row.coach_id,name:row.name,status:row.status,updatedAt:row.updated_at })) });
  }));

  app.get(`${reviewPath}/:id`,authenticated,reviewer,asyncRoute(async(req,res)=>{
    if (!uuid(req.params.id)) throw fail(404,'Ficha não encontrada.');
    const profile = await readProfile(req.params.id);
    if (!profile) throw fail(404,'Ficha não encontrada.');
    res.json({ profile });
  }));

  app.put(`${reviewPath}/:id`,authenticated,reviewer,csrf,write,asyncRoute(async(req,res)=>{
    const id = req.params.id, input = req.body;
    if (!uuid(id)) throw fail(404,'Ficha não encontrada.');
    if (!['verify','request_changes'].includes(input?.decision)) throw fail(422,'Selecione a decisão da revisão.');
    const note = text(input.note ?? '',1000);
    if (note === null || (input.decision === 'request_changes' && !note)) throw fail(422,'Informe o motivo para solicitar ajustes.');
    await transaction(async client=>{
      const current = await lockProfile(client,id,input.version);
      if (!current || !['pending','verified'].includes(current.status)) throw fail(409,'A ficha precisa estar disponível para revisão.');
      if (input.decision === 'request_changes') {
        await client.query(`UPDATE coach_professionals SET status='changes_requested',verified_registration=NULL,verified_at=NULL,
          reviewed_by=$2,review_note=$3,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE coach_id=$1`,[id,req.user.id,note]);
        return;
      }
      const docs = (await client.query('SELECT id,kind,review_status FROM coach_credentials WHERE coach_id=$1',[id])).rows;
      const diploma = docs.find(doc=>doc.kind === 'diploma');
      const certificates = input.certificates ?? [];
      if (!diploma || !(input.diplomaReviewed === true || diploma.review_status === 'reviewed')) throw fail(422,'Confirme a conferência do diploma.');
      if (!Array.isArray(certificates) || certificates.length > COACH_CERTIFICATE_LIMIT || certificates.some(docId=>!docs.some(doc=>doc.id === docId && doc.kind === 'certificate'))) throw fail(422,'Selecione apenas certificações desta ficha.');
      let evidence = current.cref_evidence;
      if (input.crefReviewed === true) evidence = { method:'official_manual',result:'regular',checkedAt:new Date().toISOString(),source:CREF_LOOKUP };
      if (evidence?.result !== 'regular') throw fail(422,'Confirme que nome, registro, UF e situação regular correspondem à consulta oficial.');
      const verifiedRegistration = `${current.region}:${current.registration.split('-')[0]}`;
      await client.query("UPDATE coach_credentials SET review_status='reviewed' WHERE id=$1",[diploma.id]);
      for (const doc of docs.filter(doc=>doc.kind === 'certificate')) {
        const status = certificates.includes(doc.id) ? 'reviewed' : 'not_verified';
        await client.query('UPDATE coach_credentials SET review_status=$1 WHERE id=$2',[status,doc.id]);
      }
      await client.query(`UPDATE coach_professionals SET status='verified',verified_registration=$2,verified_at=$3,cref_evidence=$4,
        reviewed_by=$5,review_note=$6,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE coach_id=$1`,
      [id,verifiedRegistration,current.verified_at ?? new Date(),json(evidence),req.user.id,note]);
    });
    res.json({ profile:await readProfile(id) });
  }));

  app.get(directory,authenticated,athleteOnly,searchLimit,asyncRoute(async(req,res)=>{
    const filter = text(req.query.q ?? '',80);
    const specialty = req.query.sport;
    const region = req.query.region;
    const page = Number(req.query.page ?? '1');
    if (filter === null || (specialty && !Object.hasOwn(COACH_SPECIALTIES,specialty)) || (region && !COACH_REGIONS.includes(region)) || !Number.isInteger(page) || page < 1 || page > 100 || (req.query.remote && req.query.remote !== 'true')) throw fail(422,'Confira os filtros da pesquisa.');
    const where = ["p.status='verified'",'p.listed=TRUE','u.active=TRUE'];
    const values = [];
    if (filter) {
      values.push(`%${filter.toLowerCase().replace(/[\\_%]/g,'\\$&')}%`);
      where.push(`(LOWER(u.name) LIKE $${values.length} OR LOWER(p.city) LIKE $${values.length} OR LOWER(p.curriculum) LIKE $${values.length})`);
    }
    if (specialty) { values.push(json([specialty])); where.push(`p.specialties @> $${values.length}::jsonb`); }
    if (region) { values.push(region); where.push(`p.region=$${values.length}`); }
    if (req.query.remote) where.push('p.remote=TRUE');
    values.push((page-1)*20);
    const { rows } = await pool.query(`SELECT p.coach_id,u.name,p.city,p.region,p.specialties,p.remote,p.curriculum,p.registration,p.verified_at
      FROM coach_professionals p JOIN users u ON u.id=p.coach_id WHERE ${where.join(' AND ')} ORDER BY u.name,p.coach_id LIMIT 21 OFFSET $${values.length}`,values);
    const coaches = await Promise.all(rows.slice(0,20).map(async row=>{
      const docs = await pool.query("SELECT title FROM coach_credentials WHERE coach_id=$1 AND kind='certificate' AND review_status='reviewed' ORDER BY uploaded_at",[row.coach_id]);
      return { id:row.coach_id,name:row.name,city:row.city,region:row.region,specialties:row.specialties,remote:row.remote,curriculum:row.curriculum,
        registration:row.registration,verifiedAt:row.verified_at,certificates:docs.rows.map(doc=>doc.title) };
    }));
    res.json({ coaches, page, hasMore:rows.length > 20 });
  }));

  app.get(`${directory}/requests`,authenticated,asyncRoute(async(req,res)=>{
    const coach = req.user.role === 'coach';
    const { rows } = await pool.query(`SELECT r.id,r.coach_id,r.athlete_id,r.status,r.requested_at, a.name AS athlete_name,c.name AS coach_name
      FROM coach_directory_requests r JOIN users a ON a.id=r.athlete_id JOIN users c ON c.id=r.coach_id
      WHERE ${coach ? 'r.coach_id' : 'r.athlete_id'}=$1 AND a.active=TRUE AND c.active=TRUE
      ORDER BY r.requested_at DESC LIMIT 100`,[req.user.id]);
    res.json({ requests:rows.map(row=>({ id:row.id,coachId:row.coach_id,athleteId:row.athlete_id,status:row.status,requestedAt:row.requested_at,name:coach ? row.athlete_name : row.coach_name })) });
  }));

  app.post(`${directory}/requests`,authenticated,athleteOnly,csrf,limit('coach-request',20,3600),asyncRoute(async(req,res)=>{
    if (!req.user.email_verified_at) throw fail(403,emailProofRequired);
    const coachId = req.body?.coachId, athleteId = req.user.id;
    if (!uuid(coachId)) throw fail(404,'Treinador não encontrado.');
    const id = await transaction(async client=>{
      const { rows:[athlete] } = await client.query("SELECT coach_id,email_verified_at FROM users WHERE id=$1 AND active=TRUE AND role='athlete' FOR UPDATE",[athleteId]);
      if (!athlete?.email_verified_at) throw fail(403,emailProofRequired);
      if (athlete?.coach_id) throw fail(409,'A conta já possui um treinador vinculado.');
      const { rows:[coach] } = await client.query("SELECT u.id FROM users u JOIN coach_professionals p ON p.coach_id=u.id WHERE u.id=$1 AND u.active=TRUE AND p.status='verified' AND p.listed=TRUE",[coachId]);
      if (!coach) throw fail(404,'Treinador não encontrado.');
      const { rows:[current] } = await client.query('SELECT id,status FROM coach_directory_requests WHERE coach_id=$1 AND athlete_id=$2',[coachId,athleteId]);
      if (current?.status === 'pending') return current.id;
      if (current) {
        await client.query("UPDATE coach_directory_requests SET status='pending',requested_at=CURRENT_TIMESTAMP,responded_at=NULL WHERE id=$1",[current.id]);
        return current.id;
      }
      const requestId = randomUUID();
      await client.query("INSERT INTO coach_directory_requests(id,coach_id,athlete_id,status) VALUES($1,$2,$3,'pending')",[requestId,coachId,athleteId]);
      return requestId;
    });
    res.status(201).json({ id });
  }));

  app.put(`${directory}/requests/:id`,authenticated,csrf,write,asyncRoute(async(req,res)=>{
    const id = req.params.id, decision = req.body?.decision, coach = req.user.role === 'coach';
    if (!uuid(id)) throw fail(404,'Solicitação não encontrada.');
    if (!(coach ? ['accepted','declined'] : ['cancelled']).includes(decision)) throw fail(422,'Selecione uma decisão válida.');
    await transaction(async client=>{
      const { rows:[request] } = await client.query(`SELECT * FROM coach_directory_requests WHERE id=$1 AND ${coach ? 'coach_id' : 'athlete_id'}=$2`,[id,req.user.id]);
      if (!request) throw fail(404,'Solicitação não encontrada.');
      if (request.status === decision) return;
      const { rows:[athlete] } = await client.query("SELECT id,coach_id,email_verified_at FROM users WHERE id=$1 AND active=TRUE AND role='athlete' FOR UPDATE",[request.athlete_id]);
      if (!athlete) throw fail(404,'Atleta não encontrado.');
      if (decision === 'accepted') {
        if (athlete.coach_id) throw fail(409,'O atleta já possui um treinador vinculado.');
        if (!athlete.email_verified_at) throw fail(409,'O atleta precisa confirmar o e-mail para concluir este vínculo.');
        const { rows:[profile] } = await client.query("SELECT status FROM coach_professionals WHERE coach_id=$1 AND status='verified' FOR UPDATE",[req.user.id]);
        if (!profile) throw fail(403,'A verificação profissional está pendente.');
      }
      const result = await client.query("UPDATE coach_directory_requests SET status=$1,responded_at=CURRENT_TIMESTAMP WHERE id=$2 AND status='pending' RETURNING id",[decision,id]);
      if (!result.rows.length) throw fail(409,'A solicitação já foi respondida.');
      if (decision === 'accepted') {
        await client.query("UPDATE users SET coach_id=$1,coaching_preference='coach' WHERE id=$2",[req.user.id,athlete.id]);
        await clearCoachSharing(client,athlete.id);
        await client.query("UPDATE coach_directory_requests SET status='cancelled',responded_at=CURRENT_TIMESTAMP WHERE athlete_id=$1 AND status='pending'",[athlete.id]);
      }
    });
    res.json({ ok:true });
  }));
}
