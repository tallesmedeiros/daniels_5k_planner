import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../server/app.mjs';
import { loadConfig } from '../server/config.mjs';
import { bootstrapAdmin, migrate } from '../server/database.mjs';
import { createMemoryPool } from './memory-database.mjs';

const ORIGIN = 'http://localhost:3000';
const PASSWORD = 'fixture-caixa-de-mensagens-29!';
const MAILBOX = '/api/mailbox';
const postgres = process.env.CADENCIA_TEST_POSTGRES === '1';

async function makeTestDatabase() {
  if (!postgres) {
    const pool = createMemoryPool();
    return { pool, close: () => pool.end() };
  }
  const connectionString = process.env.TEST_DATABASE_URL;
  assert.ok(connectionString);
  assert.notEqual(connectionString, process.env.DATABASE_URL);
  const schema = `mailbox_${randomUUID().replaceAll('-', '')}`;
  const ssl = process.env.TEST_DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false;
  const control = new pg.Pool({ connectionString, ssl, max: 1 });
  await control.query(`CREATE SCHEMA "${schema}"`);
  const pool = new pg.Pool({ connectionString, ssl, max: 4, options: `-c search_path=${schema}` });
  return {
    pool,
    close: async () => {
      await pool.end();
      try { await control.query(`DROP SCHEMA "${schema}" CASCADE`); }
      finally { await control.end(); }
    },
  };
}

function send(actor, method, path, body, csrf = actor.csrf) {
  const call = actor.client[method](path).set('Origin', ORIGIN);
  if (csrf) call.set('X-CSRF-Token', csrf);
  return body === undefined ? call : call.send(body);
}

function expectStatus(response, status = 200) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
}

function checkMessage(message, { sender, recipient, subject, body, unread, inReplyTo, canReply }) {
  assert.equal(typeof message.id, 'string');
  assert.ok(Number.isFinite(Date.parse(message.createdAt)));
  assert.deepEqual({
    senderId: message.senderId, recipientId: message.recipientId,
    senderName: message.senderName, recipientName: message.recipientName,
    subject: message.subject, body: message.body, unread: message.unread,
    inReplyTo: message.inReplyTo, canReply: message.canReply,
  }, {
    senderId: sender.user.id, recipientId: recipient.user.id,
    senderName: sender.user.name, recipientName: recipient.user.name,
    subject, body, unread, inReplyTo, canReply,
  });
}

test(`caixa interna protege vínculo, leitura, exclusão e paginação (${postgres ? 'PostgreSQL' : 'pg-mem'})`, async t => {
  const { pool, close } = await makeTestDatabase();
  t.after(close);
  await migrate(pool);
  const config = loadConfig({
    NODE_ENV: 'test', APP_ORIGIN: ORIGIN, ADMIN_EMAIL: 'mailbox-coach@example.test',
    ADMIN_NAME: 'Treinadora vinculada', ADMIN_PASSWORD: PASSWORD,
  });
  await bootstrapAdmin(pool, config);
  const app = await createApp({ pool, config });
  const anonymous = { client: request(app) };
  const coach = { client: request.agent(app) };
  const login = expectStatus(await send(coach, 'post', '/api/auth/login', { email: config.adminEmail, password: PASSWORD }));
  Object.assign(coach, { csrf: login.csrfToken, user: login.user });
  const register = async (name, email, role = 'athlete') => {
    const actor = { client: request.agent(app) };
    const result = expectStatus(await send(actor, 'post', '/api/auth/register', { name, email, role, password: PASSWORD }), 201);
    return { ...actor, csrf: result.csrfToken, user: result.user };
  };
  const athlete = await register('Atleta vinculada', 'mailbox-athlete@example.test');
  const outsider = await register('Atleta independente', 'mailbox-outsider@example.test');
  const alternate = await register('Treinador alternativo', 'mailbox-alternate@example.test', 'coach');
  await pool.query('UPDATE users SET professional_required=FALSE WHERE id=$1', [alternate.user.id]);
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1', [athlete.user.id]);
  const { code } = expectStatus(await send(coach, 'post', '/api/connections/codes', { name: athlete.user.name, email: athlete.user.email }), 201);
  const accepted = expectStatus(await send(athlete, 'post', '/api/connections/redeem', { code }));
  athlete.csrf = accepted.csrfToken;

  const list = async (actor, folder) => expectStatus(await send(actor, 'get', folder ? `${MAILBOX}?folder=${folder}` : MAILBOX));
  const count = async actor => expectStatus(await send(actor, 'get', MAILBOX + '/status')).unreadCount;
  const get = async (actor, id) => expectStatus(await send(actor, 'get', `${MAILBOX}/${id}`)).message;
  const remove = async (actor, id) => expectStatus(await send(actor, 'delete', `${MAILBOX}/${id}`)).unreadCount;
  const subject = 'Dúvida sobre o próximo treino';
  const body = 'Posso pedalar na quarta?\nO treino de terça já está no calendário.';
  const draft = { recipientId: coach.user.id, subject, body };
  const compose = async (draftToSend = draft) => expectStatus(await send(athlete, 'post', MAILBOX, draftToSend), 201).message;
  const reply = async (actor, id, replyBody) =>
    expectStatus(await send(actor, 'post', `${MAILBOX}/${id}/reply`, { body: replyBody }), 201).message;

  await t.test('só atleta vinculado inicia mensagens e os limites preservam os textos', async () => {
    expectStatus(await send(anonymous, 'get', MAILBOX + '/status'), 401);
    expectStatus(await send(anonymous, 'get', MAILBOX), 401);
    expectStatus(await send(anonymous, 'post', MAILBOX, draft), 401);
    assert.deepEqual(await list(athlete), {
      folder: 'inbox', messages: [], nextCursor: null, unreadCount: 0,
      recipient: { id: coach.user.id, name: coach.user.name },
    });
    assert.equal((await list(coach)).recipient, null);
    assert.equal((await list(outsider)).recipient, null);
    expectStatus(await send(coach, 'post', MAILBOX, { ...draft, recipientId: athlete.user.id }), 403);
    expectStatus(await send(outsider, 'post', MAILBOX, draft), 403);
    expectStatus(await send(athlete, 'post', MAILBOX, { ...draft, recipientId: alternate.user.id }), 403);
    expectStatus(await send(athlete, 'post', MAILBOX, draft, null), 403);
    expectStatus(await send(athlete, 'get', MAILBOX + '?folder=archive'), 422);
    expectStatus(await send(athlete, 'get', MAILBOX + '?cursor=%3Finv%C3%A1lido'), 422);
    for (const invalid of [{ subject: '   ' }, { body: '   ' }, { subject: 'x'.repeat(121) }, { body: 'x'.repeat(4001) }]) {
      expectStatus(await send(athlete, 'post', MAILBOX, { ...draft, ...invalid }), 422);
    }
    assert.equal(await count(coach), 0);
    const boundary = await compose({ ...draft, subject: 'x'.repeat(120), body: 'x'.repeat(4000) });
    assert.equal(boundary.subject.length, 120);
    assert.equal((await get(coach, boundary.id)).body.length, 4000);
    assert.equal(await remove(coach, boundary.id), 0);
    assert.equal(await remove(athlete, boundary.id), 0);
  });

  await t.test('leitura exige marcação explícita e as respostas preservam participantes e assunto', async () => {
    const sent = await compose();
    checkMessage(sent, { sender: athlete, recipient: coach, subject, body, unread: false, inReplyTo: null, canReply: true });
    const coachInbox = await list(coach);
    assert.equal(coachInbox.folder, 'inbox');
    assert.equal(coachInbox.unreadCount, 1);
    assert.deepEqual(coachInbox.messages.map(message => message.id), [sent.id]);
    checkMessage(coachInbox.messages[0], { sender: athlete, recipient: coach, subject, unread: true, inReplyTo: null });
    const athleteSent = await list(athlete, 'sent');
    assert.equal(athleteSent.folder, 'sent');
    assert.deepEqual(athleteSent.messages.map(message => message.id), [sent.id]);
    assert.equal(athleteSent.messages[0].unread, false);
    assert.equal(await count(athlete), 0);
    checkMessage(await get(coach, sent.id), { sender: athlete, recipient: coach, subject, body, unread: true, inReplyTo: null, canReply: true });
    assert.equal(await count(coach), 1);
    const path = `${MAILBOX}/${sent.id}`;
    expectStatus(await send(athlete, 'patch', path + '/read'), 404);
    for (const [method, route, payload] of [
      ['get', path],
      ['patch', path + '/read'],
      ['post', path + '/reply', { body: 'Tentativa de terceiro' }],
      ['delete', path],
    ]) {
      expectStatus(await send(outsider, method, route, payload), 404);
      expectStatus(await send(alternate, method, route, payload), 404);
    }
    for (const [method, route, payload] of [
      ['patch', path + '/read'],
      ['post', path + '/reply', { body: 'Tentativa sem token' }],
      ['delete', path],
    ]) {
      expectStatus(await send(coach, method, route, payload, null), 403);
    }
    assert.equal(await count(coach), 1);
    const marked = expectStatus(await send(coach, 'patch', path + '/read'));
    assert.equal(marked.message.unread, false);
    assert.equal(marked.unreadCount, 0);
    const markedAgain = expectStatus(await send(coach, 'patch', path + '/read'));
    assert.equal(markedAgain.message.unread, false);
    assert.equal(markedAgain.unreadCount, 0);
    assert.equal(await count(coach), 0);
    expectStatus(await send(coach, 'post', path + '/reply', { body: ' '.repeat(5) }), 422);
    const replyBody = 'Sim, mantenha o pedal leve.';
    const answered = await reply(coach, sent.id, replyBody);
    checkMessage(answered, { sender: coach, recipient: athlete, subject, body: replyBody, unread: false, inReplyTo: sent.id, canReply: true });
    assert.equal(await count(athlete), 1);
    checkMessage(await get(athlete, answered.id), {
      sender: coach, recipient: athlete, subject, body: replyBody, unread: true, inReplyTo: sent.id, canReply: true,
    });

    assert.equal(await remove(athlete, sent.id), 1);
    expectStatus(await send(athlete, 'get', path), 404);
    assert.deepEqual((await list(athlete, 'sent')).messages, []);
    assert.equal((await get(coach, sent.id)).body, body);
    assert.deepEqual((await list(coach)).messages.map(message => [message.id, message.unread]), [[sent.id, false]]);
    assert.equal(await remove(athlete, answered.id), 0);
    expectStatus(await send(athlete, 'get', `${MAILBOX}/${answered.id}`), 404);
    assert.deepEqual((await list(athlete)).messages, []);
    assert.equal((await get(coach, answered.id)).body, replyBody);
    assert.equal(await remove(coach, sent.id), 0);
    assert.equal(await remove(coach, answered.id), 0);
  });

  await t.test('repetir o mesmo requestId confirma envio e resposta sem duplicar mensagens', async () => {
    expectStatus(await send(athlete, 'post', MAILBOX, { ...draft, requestId: 'inválido' }), 422);
    const firstDraft = { ...draft, requestId: randomUUID() };
    const sent = await compose(firstDraft);
    assert.equal((await compose(firstDraft)).id, sent.id);
    expectStatus(await send(athlete, 'post', MAILBOX, { ...firstDraft, subject: 'Outro assunto' }), 409);
    expectStatus(await send(athlete, 'post', MAILBOX, { ...firstDraft, body: 'Outra mensagem' }), 409);
    expectStatus(await send(athlete, 'post', MAILBOX, { ...firstDraft, recipientId: alternate.user.id }), 409);
    assert.deepEqual((await list(coach)).messages.map(message => message.id), [sent.id]);
    assert.equal(await count(coach), 1);

    const path = `${MAILBOX}/${sent.id}/reply`;
    const replyDraft = { body: 'Sim, mantenha o pedal leve.', requestId: randomUUID() };
    expectStatus(await send(athlete, 'post', path, { body, requestId: firstDraft.requestId }), 409);
    expectStatus(await send(coach, 'post', path, { ...replyDraft, requestId: 'inválido' }), 422);
    const answered = expectStatus(await send(coach, 'post', path, replyDraft), 201).message;
    assert.equal(expectStatus(await send(coach, 'post', path, replyDraft), 201).message.id, answered.id);
    expectStatus(await send(coach, 'post', path, { ...replyDraft, body: 'Outra resposta' }), 409);
    expectStatus(await send(coach, 'post', `${MAILBOX}/${answered.id}/reply`, replyDraft), 409);
    assert.deepEqual((await list(athlete)).messages.map(message => message.id), [answered.id]);
    assert.equal(await count(athlete), 1);

    await remove(athlete, sent.id);
    expectStatus(await send(athlete, 'post', MAILBOX, firstDraft), 409);
    assert.deepEqual((await list(athlete, 'sent')).messages, []);
    assert.deepEqual((await list(coach)).messages.map(message => message.id), [sent.id]);
    expectStatus(await send(athlete, 'get', `${MAILBOX}/${sent.id}`), 404);
    await remove(coach, sent.id);
    expectStatus(await send(coach, 'get', `${MAILBOX}/${sent.id}`), 404);
    const replayAfterParentRemoval = expectStatus(await send(coach, 'post', path, replyDraft), 201).message;
    assert.equal(replayAfterParentRemoval.id, answered.id);
    assert.equal(replayAfterParentRemoval.body, replyDraft.body);

    await remove(coach, answered.id);
    expectStatus(await send(coach, 'post', path, replyDraft), 409);
    assert.deepEqual((await list(coach, 'sent')).messages, []);
    assert.deepEqual((await list(athlete)).messages.map(message => message.id), [answered.id]);
    expectStatus(await send(coach, 'get', `${MAILBOX}/${answered.id}`), 404);
    await remove(athlete, answered.id);
    expectStatus(await send(coach, 'post', path, replyDraft), 409);
    assert.deepEqual((await list(athlete)).messages, []);
    expectStatus(await send(athlete, 'post', MAILBOX, firstDraft), 409);
    assert.deepEqual((await list(coach)).messages, []);
  });

  await t.test('envios e respostas simultâneos com o mesmo requestId são entregues uma vez', { skip: !postgres }, async () => {
    const sharedDraft = { ...draft, requestId: randomUUID() };
    const [first, second] = await Promise.all([compose(sharedDraft), compose(sharedDraft)]);
    assert.equal(first.id, second.id);
    assert.deepEqual((await list(coach)).messages.map(message => message.id), [first.id]);
    assert.equal(await count(coach), 1);

    const path = `${MAILBOX}/${first.id}/reply`;
    const sharedReply = { body: 'Recebido.', requestId: randomUUID() };
    const replies = await Promise.all([send(coach, 'post', path, sharedReply), send(coach, 'post', path, sharedReply)]);
    const [answer, duplicate] = replies.map(response => expectStatus(response, 201).message);
    assert.equal(answer.id, duplicate.id);
    assert.deepEqual((await list(athlete)).messages.map(message => message.id), [answer.id]);
    assert.equal(await count(athlete), 1);
    for (const id of [answer.id, first.id]) {
      await remove(athlete, id);
      await remove(coach, id);
    }
  });

  await t.test('as duas cópias podem ser excluídas simultaneamente', { skip: !postgres }, async () => {
    const sent = await compose();
    const path = `${MAILBOX}/${sent.id}`;
    const removals = await Promise.all([send(athlete, 'delete', path), send(coach, 'delete', path)]);
    for (const removal of removals) assert.equal(expectStatus(removal).unreadCount, 0);
    expectStatus(await send(athlete, 'get', path), 404);
    expectStatus(await send(coach, 'get', path), 404);
    const result = await pool.query('SELECT id FROM mailbox_messages WHERE id=$1', [sent.id]);
    assert.equal(result.rowCount, 0);
  });

  await t.test('revisão profissional mantém a caixa anterior e suspende novos envios', async () => {
    const sent = await compose();
    await pool.query('UPDATE users SET professional_required=TRUE WHERE id=$1', [coach.user.id]);
    try {
      expectStatus(await send(coach, 'get', '/api/athletes'), 403);
      assert.equal((await list(athlete)).recipient, null);
      assert.equal((await get(athlete, sent.id)).canReply, false);
      assert.equal((await get(coach, sent.id)).canReply, false);
      assert.equal((await list(coach)).messages[0].id, sent.id);
      expectStatus(await send(athlete, 'post', MAILBOX, draft), 403);
      expectStatus(await send(athlete, 'post', `${MAILBOX}/${sent.id}/reply`, { body }), 403);
      expectStatus(await send(coach, 'post', `${MAILBOX}/${sent.id}/reply`, { body }), 403);
      assert.equal(expectStatus(await send(coach, 'patch', `${MAILBOX}/${sent.id}/read`)).message.unread, false);
      await remove(coach, sent.id);
      assert.equal((await get(athlete, sent.id)).body, body);
      await remove(athlete, sent.id);

      await pool.query(`INSERT INTO coach_professionals(coach_id,status,region,registration,city,specialties,remote,curriculum)
        VALUES ($1,'verified','SP','123456-G/SP','São Paulo',$2,TRUE,'Treinador de teste')`, [coach.user.id, JSON.stringify(['cycling'])]);
      assert.equal((await list(athlete)).recipient.id, coach.user.id);
      const restored = await compose();
      const answer = await reply(coach, restored.id, 'Recebido.');
      assert.equal(answer.inReplyTo, restored.id);
      for (const id of [restored.id, answer.id]) {
        await remove(coach, id);
        await remove(athlete, id);
      }
    } finally {
      await pool.query('UPDATE users SET professional_required=FALSE WHERE id=$1', [coach.user.id]);
      await pool.query('DELETE FROM coach_professionals WHERE coach_id=$1', [coach.user.id]);
    }
  });

  await t.test('fim do vínculo mantém o histórico e revoga envio e respostas nos dois sentidos', async () => {
    const sent = await compose();
    const answered = await reply(coach, sent.id, 'Pode, sim.');
    const ended = expectStatus(await send(athlete, 'delete', '/api/connections/current', { coachId: coach.user.id }));
    assert.equal(ended.user.coachId, null);
    athlete.csrf = ended.csrfToken ?? athlete.csrf;
    const coachInbox = await list(coach);
    assert.deepEqual(coachInbox.messages.map(message => message.id), [sent.id]);
    const athleteInbox = await list(athlete);
    assert.equal(athleteInbox.recipient, null);
    assert.deepEqual(athleteInbox.messages.map(message => message.id), [answered.id]);
    assert.equal((await get(coach, sent.id)).canReply, false);
    assert.equal((await get(athlete, answered.id)).canReply, false);
    expectStatus(await send(athlete, 'post', MAILBOX, draft), 403);
    expectStatus(await send(coach, 'post', `${MAILBOX}/${sent.id}/reply`, { body: 'Novo retorno' }), 403);
    expectStatus(await send(athlete, 'post', `${MAILBOX}/${answered.id}/reply`, { body: 'Nova dúvida' }), 403);
    assert.equal(await remove(athlete, answered.id), 0);
    assert.equal(await remove(coach, answered.id), 1);
    assert.equal(await remove(athlete, sent.id), 0);
    assert.equal(await remove(coach, sent.id), 0);
  });

  await t.test('o cursor percorre mensagens com a mesma data sem repetir nem omitir IDs', async () => {
    const ids = Array.from({ length: 28 }, () => randomUUID());
    const older = ids.at(-1);
    // A mesma data força o desempate da paginação pelo ID.
    for (const id of ids) {
      const createdAt = id === older ? '2026-01-01T11:00:00.000Z' : '2026-01-01T12:00:00.000Z';
      await pool.query(`INSERT INTO mailbox_messages (id,sender_id,recipient_id,subject,body,created_at)
        VALUES ($1,$2,$3,$4,$5,$6)`, [id, athlete.user.id, coach.user.id, subject, body, createdAt]);
    }
    const first = await list(coach, 'inbox');
    assert.equal(first.messages.length, 25);
    assert.equal(typeof first.nextCursor, 'string');
    const cursor = encodeURIComponent(first.nextCursor);
    expectStatus(await send(coach, 'get', `${MAILBOX}?folder=sent&cursor=${cursor}`), 422);
    const next = expectStatus(await send(coach, 'get', `${MAILBOX}?folder=inbox&cursor=${cursor}`));
    assert.equal(next.messages.length, 3);
    assert.equal(next.messages.at(-1).id, older);
    assert.equal(next.nextCursor, null);
    assert.equal(first.unreadCount, ids.length);
    assert.equal(next.unreadCount, ids.length);
    assert.deepEqual([...first.messages, ...next.messages].map(message => message.id).sort(), ids.sort());
    assert.equal(await count(alternate), 0);
    assert.deepEqual((await list(alternate)).messages, []);
  });
});
