import { randomUUID } from 'node:crypto';
import { normalizeTrainingZoneProfile, validateProfileVersion, ZONE_BASES, TRAINING_ZONE_EXAMPLES } from '../public/training-zones.mjs';
import { fitnessDate, fitnessToday } from './fitness-estimates.mjs';
import { standardZoneSystems } from '../public/standard-zones.mjs';

const fail = (status, message) => Object.assign(Error(message), { status });
const conflict = () => fail(409, 'O perfil foi alterado em outro acesso. Atualize antes de salvar.');
const notFound = () => fail(404, 'Perfil de zonas não encontrado.');
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const canManage = (athlete, viewer) => viewer.role === 'coach' && athlete.coach_id === viewer.id || viewer.id === athlete.id && !athlete.coach_id;
const serialize = row => ({
  id: row.id, name: row.name, sport: row.sport, basis: row.basis, reference: row.reference,
  zones: row.zones, version: row.version, createdAt: row.created_at, updatedAt: row.updated_at,
});

export async function listTrainingZoneProfiles(pool, athleteId) {
  const { rows } = await pool.query('SELECT * FROM athlete_training_zone_profiles WHERE athlete_id=$1 ORDER BY sport, name, id', [athleteId]);
  return rows.map(serialize);
}

async function zoneInput(db, athleteId, body) {
  if (!object(body)) throw fail(422, 'Informe o perfil de zonas de treino.');
  const metric = Object.hasOwn(ZONE_BASES, body.basis) ? ZONE_BASES[body.basis].metric : null;
  let reference = body.reference;
  if (metric && reference?.type === 'assessment') {
    const { rows } = await db.query('SELECT id, value, assessed_at FROM assessments WHERE athlete_id=$1 AND metric=$2 AND id=$3', [athleteId, metric, reference.assessmentId]);
    if (!rows[0]) throw fail(422, 'Selecione uma avaliação dessa referência no perfil do atleta.');
    const assessment = rows[0];
    reference = { type: 'assessment', value: assessment.value, assessedAt: fitnessDate(assessment.assessed_at), assessmentId: assessment.id };
  }
  const profile = normalizeTrainingZoneProfile({ ...body, reference });
  if (profile.reference?.assessedAt > fitnessToday()) throw fail(422, 'A data da referência precisa ser de hoje ou anterior.');
  return profile;
}

export function installTrainingZones(app, { pool, authenticated, csrf, limit, asyncRoute, v2 }) {
  const base = '/api/athletes/:id/training-zones';

  async function write(req, work) {
    const athlete = await v2.authorizeAthlete(req, req.params.id, { write: true });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query("SELECT id, coach_id FROM users WHERE id=$1 AND active=TRUE AND role='athlete' FOR UPDATE", [athlete.id]);
      if (!rows[0] || !canManage(rows[0], req.user)) throw fail(403, 'O vínculo atual não permite editar estes perfis.');
      const result = await work(client, athlete.id);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') throw fail(409, 'Já existe um perfil com esse nome nesta modalidade.');
      throw error;
    } finally { client.release(); }
  }

  async function readForWrite(client, athleteId, req) {
    const version = validateProfileVersion(req.body?.version);
    const { rows } = await client.query('SELECT version FROM athlete_training_zone_profiles WHERE id=$1 AND athlete_id=$2', [req.params.profileId, athleteId]);
    if (!rows[0]) throw notFound();
    if (rows[0].version !== version) throw conflict();
    return version;
  }

  app.get(base, authenticated, asyncRoute(async (req, res) => {
    const athlete = await v2.authorizeAthlete(req, req.params.id);
    const [profiles, metrics] = await Promise.all([listTrainingZoneProfiles(pool, athlete.id), v2.metricsAt(athlete, fitnessToday())]);
    const references = Object.fromEntries(Object.entries(metrics).filter(([, assessment]) => assessment).map(([metric, assessment]) => [metric, {
      type: 'assessment', assessmentId: assessment.id, value: assessment.value, assessedAt: assessment.assessedAt,
    }]));
    // Calculated from the latest assessment of each reference, whatever its method (test, estimate or manual).
    const standard = standardZoneSystems(Object.fromEntries(Object.entries(metrics).filter(([, assessment]) => assessment)
      .map(([metric, assessment]) => [metric, { value: assessment.value, assessedAt: assessment.assessedAt, method: assessment.method }])));
    res.json({ profiles, standard, canManage: canManage(athlete, req.user), references, presets: TRAINING_ZONE_EXAMPLES });
  }));

  app.post(base, authenticated, csrf, limit('training-zones-write', 80), asyncRoute(async (req, res) => {
    const profile = await write(req, async (client, athleteId) => {
      const data = await zoneInput(client, athleteId, req.body);
      const { rows } = await client.query(`INSERT INTO athlete_training_zone_profiles (id,athlete_id,name,sport,basis,reference,zones)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`, [randomUUID(), athleteId, data.name, data.sport, data.basis,
        data.reference === null ? null : JSON.stringify(data.reference), JSON.stringify(data.zones)]);
      return serialize(rows[0]);
    });
    res.status(201).json({ profile });
  }));

  app.put(`${base}/:profileId`, authenticated, csrf, limit('training-zones-write', 80), asyncRoute(async (req, res) => {
    const profile = await write(req, async (client, athleteId) => {
      const version = await readForWrite(client, athleteId, req);
      const data = await zoneInput(client, athleteId, req.body);
      const { rows } = await client.query(`UPDATE athlete_training_zone_profiles
        SET name=$1,sport=$2,basis=$3,reference=$4,zones=$5,version=version+1,updated_at=CURRENT_TIMESTAMP
        WHERE id=$6 AND athlete_id=$7 AND version=$8 RETURNING *`, [data.name, data.sport, data.basis,
        data.reference === null ? null : JSON.stringify(data.reference), JSON.stringify(data.zones), req.params.profileId, athleteId, version]);
      if (!rows[0]) throw conflict();
      return serialize(rows[0]);
    });
    res.json({ profile });
  }));

  app.delete(`${base}/:profileId`, authenticated, csrf, limit('training-zones-write', 80), asyncRoute(async (req, res) => {
    await write(req, async (client, athleteId) => {
      const version = await readForWrite(client, athleteId, req);
      const result = await client.query('DELETE FROM athlete_training_zone_profiles WHERE id=$1 AND athlete_id=$2 AND version=$3', [req.params.profileId, athleteId, version]);
      if (!result.rowCount) throw conflict();
    });
    res.json({ deleted: true });
  }));
}
