import { isPrivateActivity } from './activity-access.mjs';
import { fitnessDate, fitnessToday, shiftFitnessDay } from './fitness-estimates.mjs';

const HISTORY_DAYS = 14;
const fail = (status, message) => Object.assign(new Error(message), { status });
const conflict = () => fail(409, 'O registro foi atualizado em outro acesso. Atualize o painel antes de salvar.');
const integerBetween = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

function readVersion(value) {
  if (!integerBetween(value, 0, 2147483646)) throw fail(422, 'Informe a versão atual do registro.');
  return value;
}

/** Daily self-reports are independent of activity imports and published plans. */
export function installReadiness(app, { pool, authenticated, csrf, limit, asyncRoute, v2 }) {
  const base = '/api/athletes/:id/readiness';

  async function hasUpcomingQuality(athleteId, viewerId, coachId, today) {
    const through = shiftFitnessDay(today, 2);
    const { rows } = await pool.query(`SELECT published_document FROM plans
      WHERE athlete_id=$1 AND (coach_id=$2 OR coach_id=$3) AND published_document IS NOT NULL`, [athleteId, viewerId, coachId ?? athleteId]);
    return rows.some(({ published_document: plan }) => {
      const start = plan?.start;
      if (typeof start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(Date.parse(`${start}T12:00:00Z`)) || start > through) return false;
      return Object.entries(plan.schedule ?? {}).some(([week, sessions]) => {
        if (!integerBetween(Number(week), 1, 52) || !Array.isArray(sessions)) return false;
        return sessions.some(session => {
          if (!['Q1', 'Q2'].includes(session?.classification) || !integerBetween(session.day, 1, 7)) return false;
          const date = shiftFitnessDay(start, (Number(week) - 1) * 7 + session.day - 1);
          return date >= today && date <= through;
        });
      });
    });
  }

  async function lastNativeSessionRpe(athleteId, viewerId, from, today) {
    const { rows } = await pool.query(`
      SELECT e.plan_id, e.session_id, e.feedback, pp.document
      FROM session_executions e
      JOIN plans p ON p.id=e.plan_id
      JOIN users a ON a.id=p.athlete_id
      JOIN plan_publications pp ON pp.plan_id=e.plan_id AND pp.version=e.publication_version
      LEFT JOIN athlete_readiness_sharing s ON s.athlete_id=a.id
      WHERE a.id=$1 AND a.active=TRUE AND e.feedback_by=$1 AND e.feedback_at>=$3
        AND (a.id=$2 OR (a.coach_id=$2 AND s.coach_id=$2))
        AND (p.coach_id=a.coach_id OR (a.id=$2 AND p.coach_id=a.id))
      ORDER BY e.feedback_at DESC, e.publication_version DESC, e.id
    `, [athleteId, viewerId, new Date(`${shiftFitnessDay(from,-1)}T00:00:00Z`)]);
    const candidates = [];
    const seen = new Set();
    for (const row of rows) {
      // Edits to athlete feedback and later copies of the same session should
      // never make a stale report count as an additional observation.
      const key = `${row.plan_id}:${row.session_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const value = row.feedback?.rpe;
      if (!(typeof value === 'number' && value >= 0 && value <= 10)) continue;
      const start = row.document?.start;
      if (typeof start !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(start) || !Number.isFinite(Date.parse(`${start}T12:00:00Z`))) continue;
      for (const [week, sessions] of Object.entries(row.document?.schedule ?? {})) {
        if (!integerBetween(Number(week),1,52) || !Array.isArray(sessions)) continue;
        const slot = sessions.find(session => session?.id === row.session_id);
        if (!slot || !integerBetween(slot.day,1,7)) continue;
        const date = shiftFitnessDay(start, (Number(week)-1)*7 + slot.day-1);
        if (date >= from && date <= today) candidates.push({ row, date, value });
        break;
      }
    }
    candidates.sort((a, b) => b.date.localeCompare(a.date));
    for (const { row, date, value } of candidates) {
      const links = (await pool.query(`
        SELECT a.source_provider, a.source_private
        FROM execution_activities x JOIN activities a ON a.id=x.activity_id
        JOIN session_executions e ON e.id=x.execution_id
        WHERE e.plan_id=$1 AND e.session_id=$2
        UNION ALL
        SELECT a.source_provider, a.source_private
        FROM automatic_activity_matches m JOIN activities a ON a.id=m.activity_id
        WHERE m.plan_id=$1 AND m.session_id=$2
      `, [row.plan_id, row.session_id])).rows;
      if (!links.some(isPrivateActivity)) return { date, value };
    }
    return null;
  }

  async function responseFor(athleteId, viewerId, today) {
    const from = shiftFitnessDay(today, 1-HISTORY_DAYS);
    // Authorization, consent, and records are read in one statement. A coach
    // without consent gets the same empty response regardless of entries.
    const { rows } = await pool.query(`
      SELECT a.id, a.name, c.id AS current_coach_id, c.name AS coach_name,
             s.coach_id AS shared_coach_id, s.version AS sharing_version,
             r.checked_on, r.sleep_quality, r.fatigue, r.discomfort, r.version
      FROM users a
      LEFT JOIN users c ON c.id=a.coach_id AND c.active=TRUE AND c.role='coach'
      LEFT JOIN athlete_readiness_sharing s ON s.athlete_id=a.id
      LEFT JOIN athlete_readiness r ON r.athlete_id=a.id AND r.checked_on BETWEEN $3 AND $4
        AND (a.id=$2 OR s.coach_id=$2)
      WHERE a.id=$1 AND a.active=TRUE AND a.role='athlete' AND (a.id=$2 OR c.id=$2)
      ORDER BY r.checked_on DESC
    `, [athleteId, viewerId, from, today]);
    const athlete = rows[0];
    if (!athlete) throw fail(404, 'Atleta não encontrado.');
    const self = athlete.id === viewerId;
    const shared = athlete.current_coach_id != null && athlete.shared_coach_id === athlete.current_coach_id;
    const readable = self || shared;
    const entries = readable ? rows.filter(row => row.checked_on != null).map(row => ({
      date: fitnessDate(row.checked_on), sleepQuality: row.sleep_quality,
      fatigue: row.fatigue, discomfort: row.discomfort, ...(self ? { version: row.version } : {}),
    })) : [];
    const latest = entries[0] ?? null;
    const [lastSessionRpe, upcomingQuality] = await Promise.all([
      readable ? lastNativeSessionRpe(athleteId, viewerId, from, today) : null,
      latest?.date === today ? hasUpcomingQuality(athleteId, viewerId, athlete.current_coach_id, today) : false,
    ]);
    return {
      athlete: { id: athlete.id, name: athlete.name }, today, historyDays: HISTORY_DAYS,
      status: !readable ? 'private' : !latest ? 'missing' : latest.date === today ? 'reported' : 'stale',
      latest, entries, canEdit: self,
      lastSessionRpe, upcomingQuality,
      ...(self ? { sharing: {
        enabled: shared, version: athlete.sharing_version ?? 0,
        coachId: athlete.current_coach_id ?? null, coachName: athlete.coach_name ?? null,
      } } : {}),
    };
  }

  async function writeAsAthlete(req, work) {
    const athlete = await v2.authorizeAthlete(req, req.params.id);
    if (req.user.role !== 'athlete' || req.user.id !== athlete.id) throw fail(403, 'Somente o atleta pode editar seu check-in e o compartilhamento.');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const current = (await client.query("SELECT id,coach_id FROM users WHERE id=$1 AND role='athlete' AND active=TRUE FOR UPDATE", [athlete.id])).rows[0];
      if (!current) throw fail(404, 'Atleta não encontrado.');
      await work(client, current);
      await client.query('COMMIT');
      return current.id;
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') throw conflict();
      throw error;
    } finally {
      client.release();
    }
  }

  app.get(base, authenticated, asyncRoute(async (req, res) => {
    const athlete = await v2.authorizeAthlete(req, req.params.id);
    res.json(await responseFor(athlete.id, req.user.id, fitnessToday()));
  }));

  app.put(`${base}/today`, authenticated, csrf, limit('readiness-write', 40), asyncRoute(async (req, res) => {
    const today = fitnessToday();
    const id = await writeAsAthlete(req, async (client, athlete) => {
      const { date, sleepQuality, fatigue, discomfort, version } = req.body ?? {};
      if (typeof date !== 'string') throw fail(422, 'Informe a data do check-in.');
      if (date !== today) throw fail(409, 'O check-in só pode ser atualizado na data de hoje. Atualize o painel.');
      if (!integerBetween(sleepQuality,1,5) || !integerBetween(fatigue,1,5) || !integerBetween(discomfort,0,10)) {
        throw fail(422, 'Informe qualidade do sono e fadiga de 1 a 5 e desconforto de 0 a 10.');
      }
      const previous = readVersion(version), values = [athlete.id, today, sleepQuality, fatigue, discomfort];
      const current = (await client.query('SELECT version FROM athlete_readiness WHERE athlete_id=$1 AND checked_on=$2', values.slice(0,2))).rows[0];
      if ((current?.version ?? 0) !== previous) throw conflict();
      const result = previous === 0
        ? await client.query(`INSERT INTO athlete_readiness (athlete_id, checked_on, sleep_quality, fatigue, discomfort)
          VALUES ($1,$2,$3,$4,$5) RETURNING version`, values)
        : await client.query(`UPDATE athlete_readiness SET sleep_quality=$3, fatigue=$4, discomfort=$5,
          version=version+1, updated_at=CURRENT_TIMESTAMP WHERE athlete_id=$1 AND checked_on=$2 AND version=$6 RETURNING version`, [...values, previous]);
      if (!result.rowCount) throw conflict();
    });
    res.json(await responseFor(id, req.user.id, today));
  }));

  app.put(`${base}/sharing`, authenticated, csrf, limit('readiness-sharing', 25), asyncRoute(async (req, res) => {
    const id = await writeAsAthlete(req, async (client, athlete) => {
      const { enabled, coachId, version } = req.body ?? {};
      if (typeof enabled !== 'boolean') throw fail(422, 'Informe se deseja compartilhar o check-in.');
      if (enabled && (!athlete.coach_id || coachId !== athlete.coach_id)) throw fail(409, 'O vínculo com o treinador mudou. Atualize o painel para rever o compartilhamento.');
      const previous = readVersion(version), values = [athlete.id, enabled ? athlete.coach_id : null];
      const current = (await client.query('SELECT version FROM athlete_readiness_sharing WHERE athlete_id=$1', [athlete.id])).rows[0];
      if ((current?.version ?? 0) !== previous) throw conflict();
      const result = previous === 0
        ? await client.query(`INSERT INTO athlete_readiness_sharing (athlete_id, coach_id)
          VALUES ($1,$2) RETURNING version`, values)
        : await client.query(`UPDATE athlete_readiness_sharing SET coach_id=$2, version=version+1,
          updated_at=CURRENT_TIMESTAMP WHERE athlete_id=$1 AND version=$3 RETURNING version`, [...values, previous]);
      if (!result.rowCount) throw conflict();
    });
    res.json(await responseFor(id, req.user.id, fitnessToday()));
  }));
}
