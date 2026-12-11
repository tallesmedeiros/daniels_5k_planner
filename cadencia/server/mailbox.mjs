import { randomUUID } from 'node:crypto';
import { digest } from './security.mjs';

const base = '/api/mailbox';
const pageSize = 25;
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const fail = (status, message) => Object.assign(Error(message), {status});
const missing = () => fail(404, 'Mensagem não encontrada.');
const noLink = () => fail(403, 'O envio exige um vínculo ativo com um treinador habilitado.');
const reusedRequest = () => fail(409, 'Esta tentativa de envio já foi usada em outra mensagem ou em uma cópia excluída.');
const invalidRequest = () => fail(422, 'Identificador da tentativa de envio inválido.');
const visible = `((m.sender_id=$2 AND m.sender_deleted_at IS NULL)
  OR (m.recipient_id=$2 AND m.recipient_deleted_at IS NULL))`;
const columns = 'm.id,m.sender_id,m.recipient_id,m.subject,m.created_at,m.read_at,m.in_reply_to';
const names = `JOIN users sender ON sender.id=m.sender_id
  JOIN users recipient ON recipient.id=m.recipient_id`;
const link = `FROM users athlete JOIN users coach ON coach.id=athlete.coach_id
  LEFT JOIN coach_professionals professional ON professional.coach_id=coach.id
  WHERE athlete.id=$1 AND athlete.role='athlete' AND athlete.active=TRUE
    AND coach.role='coach' AND coach.active=TRUE
    AND (coach.professional_required=FALSE OR professional.status='verified')`;

function requiredText(value, max, label) {
  const text = typeof value==='string' ? value.trim() : '';
  if (!text || text.includes('\0') || text.length>max) {
    throw fail(422, `${label} deve ter de 1 a ${max} caracteres de texto.`);
  }
  return text;
}

function listed(row, userId) {
  return {
    id:row.id, subject:row.subject, senderId:row.sender_id, recipientId:row.recipient_id,
    senderName:row.sender_name, recipientName:row.recipient_name,
    createdAt:new Date(row.created_at).toISOString(), unread:row.recipient_id===userId && row.read_at===null,
    inReplyTo:row.in_reply_to,
  };
}

function detail(row, userId, canReply) {
  return {...listed(row,userId),body:row.body,canReply};
}

function encodeCursor(row, folder) {
  return Buffer.from(JSON.stringify([folder,new Date(row.created_at).toISOString(),row.id])).toString('base64url');
}

function decodeCursor(value, folder) {
  if (value === undefined) return null;
  if (typeof value === 'string' && /^[A-Za-z0-9_-]{1,160}$/.test(value)) {
    try {
      const [cursorFolder,createdAt,id,extra] = JSON.parse(Buffer.from(value,'base64url').toString('utf8'));
      const timestamp = new Date(createdAt);
      if (cursorFolder===folder && uuid(id) && extra===undefined && timestamp.toISOString()===createdAt) {
        return [createdAt,id];
      }
    } catch { /* malformed cursor */ }
  }
  throw fail(422, 'Cursor de mensagens inválido.');
}

async function transaction(pool, work) {
  const db = await pool.connect();
  try {
    await db.query('BEGIN');
    const result = await work(db);
    await db.query('COMMIT');
    return result;
  } catch (error) {
    await db.query('ROLLBACK');
    throw error;
  } finally { db.release(); }
}

async function unreadCount(db, userId) {
  const {rows:[{count}]} = await db.query(`SELECT COUNT(*) AS count FROM mailbox_messages
    WHERE recipient_id=$1 AND recipient_deleted_at IS NULL AND read_at IS NULL`, [userId]);
  return Number(count);
}

async function visibleMessage(db, id, userId) {
  if (!uuid(id)) throw missing();
  const {rows:[row]} = await db.query(`SELECT ${columns},m.body,sender.name AS sender_name,recipient.name AS recipient_name
    FROM mailbox_messages m ${names} WHERE m.id=$1 AND ${visible}`, [id.toLowerCase(),userId]);
  if (!row) throw missing();
  return row;
}

function participants(row, user) {
  const other = row.sender_id===user.id ? row.recipient_id : row.sender_id;
  return user.role==='athlete' ? [user.id,other] : [other,user.id];
}

async function canReply(db, row, user) {
  const result = await db.query(`SELECT coach.id ${link} AND coach.id=$2`, participants(row,user));
  return result.rowCount>0;
}

async function lockLink(db, athleteId, coachId) {
  // Redemption and unlink both lock the athlete row before changing the link.
  const {rows:[athlete]} = await db.query(`SELECT id,name,coach_id FROM users
    WHERE id=$1 AND role='athlete' AND active=TRUE FOR NO KEY UPDATE`, [athleteId]);
  if (!athlete || athlete.coach_id!==coachId) return null;
  const {rows:[coach]} = await db.query(`SELECT id,name,professional_required FROM users
    WHERE id=$1 AND role='coach' AND active=TRUE FOR SHARE`, [coachId]);
  if (!coach) return null;
  if (coach.professional_required) {
    const {rowCount} = await db.query("SELECT coach_id FROM coach_professionals WHERE coach_id=$1 AND status='verified' FOR SHARE", [coachId]);
    if (!rowCount) return null;
  }
  return {athlete,coach};
}

const fingerprint = ({recipientId,subject,body,inReplyTo=null}) => digest(JSON.stringify([recipientId,subject,body,inReplyTo]));

async function purgedRequest(db, senderId, requestId) {
  const {rowCount} = await db.query('SELECT sender_id FROM mailbox_purged_requests WHERE sender_id=$1 AND client_request_id=$2', [senderId,requestId]);
  return rowCount>0;
}

async function replayMessage(db, user, {requestId,recipientId,subject,body,inReplyTo=null}) {
  if (!requestId) return null;
  const {rows:[row]} = await db.query(`SELECT ${columns},m.body,m.sender_deleted_at,m.client_request_fingerprint,
    sender.name AS sender_name,recipient.name AS recipient_name
    FROM mailbox_messages m ${names} WHERE m.sender_id=$1 AND m.client_request_id=$2`, [user.id,requestId]);
  if (!row) {
    if (await purgedRequest(db,user.id,requestId)) throw reusedRequest();
    return null;
  }
  const expected = fingerprint({recipientId:recipientId??row.recipient_id,subject:subject??row.subject,body,inReplyTo});
  if (row.sender_deleted_at!==null || row.client_request_fingerprint!==expected) throw reusedRequest();
  return detail(row,user.id,await canReply(db,row,user));
}

async function insertMessage(db, user, {sender,recipient,subject,body,inReplyTo=null,requestId=null}) {
  const intent = {requestId,recipientId:recipient.id,subject,body,inReplyTo};
  const {rows:[row]} = await db.query(`INSERT INTO mailbox_messages
    (id,sender_id,recipient_id,subject,body,in_reply_to,created_at,client_request_id,client_request_fingerprint)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(sender_id,client_request_id) DO NOTHING RETURNING *`,
    [randomUUID(),sender.id,recipient.id,subject,body,inReplyTo,new Date(),requestId,requestId?fingerprint(intent):null]);
  if (!row) {
    const existing = await replayMessage(db,user,intent);
    if (!existing) throw reusedRequest();
    return existing;
  }
  // Recheck after uniqueness arbitration in case the earlier copy was purged concurrently.
  if (requestId && await purgedRequest(db,sender.id,requestId)) throw reusedRequest();
  return detail({...row,sender_name:sender.name,recipient_name:recipient.name}, sender.id, true);
}

export function installMailbox(app, {pool, authenticated, csrf, limit, rateLimit, asyncRoute}) {
  const limitIp = limit('mailbox-send',120);
  const limitSender = userId => rateLimit(`mailbox-sender:${userId}`,25);

  app.get(`${base}/status`, authenticated, asyncRoute(async (req, res) => {
    res.json({unreadCount:await unreadCount(pool,req.user.id)});
  }));

  app.get(base, authenticated, asyncRoute(async (req, res) => {
    const {id,role} = req.user;
    const folder = req.query.folder ?? 'inbox';
    if (folder!=='inbox' && folder!=='sent') throw fail(422, 'Escolha a caixa de entrada ou as mensagens enviadas.');
    const cursor = decodeCursor(req.query.cursor,folder);
    const filter = folder==='inbox' ? 'm.recipient_id=$1 AND m.recipient_deleted_at IS NULL' : 'm.sender_id=$1 AND m.sender_deleted_at IS NULL';
    const pageFilter = cursor ? 'AND (m.created_at<$2 OR (m.created_at=$2 AND m.id<$3))' : '';
    const [page,count,recipient] = await Promise.all([
      pool.query(`SELECT ${columns},sender.name AS sender_name,recipient.name AS recipient_name
        FROM mailbox_messages m ${names} WHERE ${filter} ${pageFilter}
        ORDER BY m.created_at DESC,m.id DESC LIMIT ${pageSize+1}`, cursor ? [id,...cursor] : [id]),
      unreadCount(pool,id),
      role==='athlete' ? pool.query(`SELECT coach.id,coach.name ${link}`, [id]).then(result=>result.rows[0]||null) : null,
    ]);
    const rows = page.rows.slice(0,pageSize);
    res.json({folder,messages:rows.map(row=>listed(row,id)),nextCursor:page.rows.length>pageSize ? encodeCursor(rows.at(-1),folder) : null,
      unreadCount:count,recipient});
  }));

  app.post(base, authenticated, csrf, limitIp, asyncRoute(async (req, res) => {
    const {user} = req;
    const {id,role} = user;
    if (role!=='athlete') throw fail(403, 'O treinador pode responder a mensagens existentes.');
    if (!uuid(req.body?.recipientId)) throw fail(422, 'Informe o treinador destinatário.');
    const {requestId} = req.body;
    if (requestId!==undefined && !uuid(requestId)) throw invalidRequest();
    const subject = requiredText(req.body.subject,120,'O assunto');
    const body = requiredText(req.body.body,4000,'A mensagem');
    const intent = {requestId:requestId?.toLowerCase(),recipientId:req.body.recipientId.toLowerCase(),subject,body};
    const existing = await replayMessage(pool,user,intent);
    if (existing) return res.status(201).json({message:existing});
    await limitSender(id);
    const message = await transaction(pool, async db => {
      const current = await lockLink(db,id,intent.recipientId);
      if (!current) {
        const replay = await replayMessage(db,user,intent);
        if (replay) return replay;
        throw noLink();
      }
      return insertMessage(db,user,{sender:current.athlete,recipient:current.coach,...intent});
    });
    res.status(201).json({message});
  }));

  app.get(`${base}/:id`, authenticated, asyncRoute(async (req, res) => {
    const row = await visibleMessage(pool,req.params.id,req.user.id);
    res.json({message:detail(row,req.user.id,await canReply(pool,row,req.user))});
  }));

  app.patch(`${base}/:id/read`, authenticated, csrf, asyncRoute(async (req, res) => {
    const {id} = req.params;
    if (!uuid(id)) throw missing();
    const result = await transaction(pool, async db => {
      const {rows:[receipt]} = await db.query(`SELECT id,read_at,recipient_deleted_at FROM mailbox_messages
        WHERE id=$1 AND recipient_id=$2 FOR UPDATE`, [id.toLowerCase(),req.user.id]);
      if (!receipt || receipt.recipient_deleted_at!==null) throw missing();
      if (receipt.read_at===null) await db.query('UPDATE mailbox_messages SET read_at=CURRENT_TIMESTAMP WHERE id=$1', [receipt.id]);
      const row = await visibleMessage(db,id,req.user.id);
      return {message:detail(row,req.user.id,await canReply(db,row,req.user)),unreadCount:await unreadCount(db,req.user.id)};
    });
    res.json(result);
  }));

  app.post(`${base}/:id/reply`, authenticated, csrf, limitIp, asyncRoute(async (req, res) => {
    const {user} = req;
    if (!uuid(req.params.id)) throw missing();
    const inReplyTo = req.params.id.toLowerCase();
    const {requestId,body:submittedBody} = req.body ?? {};
    const key = uuid(requestId) ? requestId.toLowerCase() : null;
    const intent = {requestId:key,inReplyTo,body:typeof submittedBody==='string' ? submittedBody.trim() : null};
    const existing = await replayMessage(pool,user,intent);
    if (existing) return res.status(201).json({message:existing});
    const original = await visibleMessage(pool,inReplyTo,user.id);
    if (requestId!==undefined && !key) throw invalidRequest();
    const body = requiredText(submittedBody,4000,'A resposta');
    await limitSender(user.id);
    const message = await transaction(pool, async db => {
      const current = await lockLink(db,...participants(original,user));
      const {rows:[row]} = await db.query(`SELECT m.id,m.subject FROM mailbox_messages m
        WHERE m.id=$1 AND ${visible} FOR UPDATE`, [original.id,user.id]);
      if (!row || !current) {
        const replay = await replayMessage(db,user,intent);
        if (replay) return replay;
        throw row ? noLink() : missing();
      }
      const [sender,recipient] = user.role==='athlete' ? [current.athlete,current.coach] : [current.coach,current.athlete];
      return insertMessage(db,user,{sender,recipient,subject:row.subject,body,inReplyTo:row.id,requestId:key});
    });
    res.status(201).json({message});
  }));

  app.delete(`${base}/:id`, authenticated, csrf, asyncRoute(async (req, res) => {
    const {id} = req.params;
    if (!uuid(id)) throw missing();
    const result = await transaction(pool, async db => {
      const {rows:[row]} = await db.query(`SELECT id,sender_id,sender_deleted_at,recipient_deleted_at,client_request_id FROM mailbox_messages
        WHERE id=$1 AND (sender_id=$2 OR recipient_id=$2) FOR UPDATE`, [id.toLowerCase(),req.user.id]);
      if (!row) throw missing();
      const [own,other] = row.sender_id===req.user.id ? ['sender_deleted_at','recipient_deleted_at'] : ['recipient_deleted_at','sender_deleted_at'];
      if (row[other]) {
        if (row.client_request_id) await db.query(`INSERT INTO mailbox_purged_requests (sender_id,client_request_id)
          VALUES($1,$2) ON CONFLICT DO NOTHING`, [row.sender_id,row.client_request_id]);
        await db.query('DELETE FROM mailbox_messages WHERE id=$1', [row.id]);
      } else if (!row[own]) await db.query(`UPDATE mailbox_messages SET ${own}=CURRENT_TIMESTAMP WHERE id=$1`, [row.id]);
      return {unreadCount:await unreadCount(db,req.user.id)};
    });
    res.json(result);
  }));
}
