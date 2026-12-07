import { randomUUID } from 'node:crypto';
import { isStrengthAllocation, MAX_SESSIONS_PER_WEEK } from '../public/validation.mjs';
import { digest } from './security.mjs';
import { normalizeDocument } from './validation.mjs';

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value);
const fail = (status, message) => Object.assign(new Error(message), { status });
const maxItems = 52 * MAX_SESSIONS_PER_WEEK;

export function installPlanLibraryBatch(app, { pool, authenticated, csrf, limit, asyncRoute, authorizeAthlete, personalInput, templateIds }) {
  app.post('/api/athletes/:id/library/batch', authenticated, csrf, limit('plan-library-batch', 40), asyncRoute(async (req, res) => {
    const athlete = await authorizeAthlete(req, req.params.id, { write: true });
    const { planId: rawPlanId, version, batchId: rawBatchId, document, items } = req.body ?? {};
    if (!uuid(rawPlanId) || !uuid(rawBatchId) || !Number.isSafeInteger(version) || version < 1) {
      throw fail(422, 'Informe o planejamento, a versão de origem e o identificador do lote.');
    }
    const planId = rawPlanId.toLowerCase(), batchId = rawBatchId.toLowerCase();
    if (!Array.isArray(items) || items.length < 1 || items.length > maxItems) {
      throw fail(422, 'Selecione as sessões que deseja salvar na biblioteca.');
    }
    const sessionIds = items.map(item => item?.sessionId);
    if (sessionIds.some(id => typeof id !== 'string') || new Set(sessionIds).size !== sessionIds.length) {
      throw fail(422, 'Selecione cada sessão do planejamento uma única vez.');
    }

    const draft = normalizeDocument(document, athlete.name, { templateIds });
    const slots = new Map(Object.values(draft.schedule).flat().map(slot => [slot.id, slot]));
    const copies = items.map(item => {
      const slot = slots.get(item.sessionId);
      if (!slot?.custom || isStrengthAllocation(slot)) throw fail(422, 'Selecione sessões personalizadas com prescrição no rascunho.');
      const model = personalInput({ name: slot.custom.name, type: item.type, levels: item.levels, session: slot.custom });
      return { sessionId: slot.id, ...model };
    });
    const requestDigest = digest(JSON.stringify({ planId, version, copies }));
    const result = await saveLibraryBatch(pool, {
      athleteId: athlete.id, actorId: req.user.id, actorRole: req.user.role,
      planId, version, batchId, copies, requestDigest,
    });
    res.status(result.replayed ? 200 : 201).json(result);
  }));
}

async function saveLibraryBatch(pool, { athleteId, actorId, actorRole, planId, version, batchId, copies, requestDigest }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [plan] } = await client.query('SELECT version FROM plans WHERE id=$1 AND athlete_id=$2 AND coach_id=$3 FOR UPDATE', [planId, athleteId, actorId]);
    if (!plan) throw fail(404, 'Planejamento não encontrado.');
    // Authorization and retries use the relationship present when the batch
    // is saved. The athlete lock also serializes batches across their plans.
    const { rows: [athlete] } = await client.query("SELECT id, coach_id FROM users WHERE id=$1 AND role='athlete' AND active=TRUE FOR UPDATE", [athleteId]);
    const permitted = athlete && (actorRole === 'coach' ? athlete.coach_id === actorId : athlete.id === actorId && athlete.coach_id === null);
    if (!permitted) throw fail(403, 'O vínculo do atleta mudou. Reabra o planejamento para continuar.');
    const scope = [athleteId, actorId, batchId];
    const { rows: [previous] } = await client.query('SELECT request_digest, saved FROM plan_library_batches WHERE athlete_id=$1 AND owner_id=$2 AND batch_id=$3', scope);
    if (previous) {
      if (previous.request_digest !== requestDigest) throw fail(409, 'Este lote já foi enviado com outra seleção. Abra uma nova prévia para continuar.');
      await client.query('COMMIT');
      return { saved: previous.saved, replayed: true };
    }
    if (plan.version !== version) throw fail(409, 'O planejamento mudou em outro acesso. Recarregue e abra uma nova prévia.');

    const saved = copies.map(copy => ({ sessionId: copy.sessionId, personalSessionId: randomUUID() }));
    const values = [athleteId, actorId];
    const placeholders = copies.map((copy, index) => {
      const first = values.length + 1;
      values.push(saved[index].personalSessionId, copy.name, copy.type, JSON.stringify(copy.levels), JSON.stringify(copy.session));
      return `($${first},$1,$2,$${first + 1},$${first + 2},$${first + 3},$${first + 4})`;
    });
    await client.query(`INSERT INTO personal_sessions(id,athlete_id,owner_id,name,type,levels,session) VALUES ${placeholders.join(',')}`, values);
    await client.query('INSERT INTO plan_library_batches (athlete_id,owner_id,batch_id,plan_id,request_digest,saved) VALUES ($1,$2,$3,$4,$5,$6)', [...scope, planId, requestDigest, JSON.stringify(saved)]);
    await client.query('COMMIT');
    return { saved, replayed: false };
  } catch (error) {
    await client.query('ROLLBACK');
    if (['40P01', '40001', '23503'].includes(error.code)) throw fail(409, 'O planejamento mudou durante o salvamento. Atualize antes de tentar de novo.');
    throw error;
  } finally {
    client.release();
  }
}
