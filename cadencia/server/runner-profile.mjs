import { createHash } from 'node:crypto';
import {
  RUNNER_CATEGORIES, RUNNER_PROFILE_VERSION, attentionTerms, effectiveHeuristics, levelOfCategory,
  normalizeCalibration, normalizeClassification, normalizeConfirmation,
} from '../public/runner-profile.mjs';

/**
 * Runner profile. The athlete describes limitations, health, routine, stress,
 * sleep and medication in their own words. With specific consent, the text is
 * sent to a language model that suggests restrictions; the coach (or the
 * self-coached athlete) confirms the category, and only a confirmed category
 * reaches the week generator. The coach alone sees and calibrates the
 * heuristics that the category selects.
 */
export const CONSENT_VERSION = 'runner-profile-consent-v1';
export const NARRATIVE_LIMIT = 6000;
const ANALYSES_PER_DAY = 10;

const fail = (status, message) => Object.assign(Error(message), { status });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hashOf = text => createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
const iso = value => (value ? new Date(value).toISOString() : null);
const json = value => (typeof value === 'string' ? JSON.parse(value) : value);

/** Snapshot for the week generator: only a confirmed category changes the plan. */
export async function runnerProfileForPlanner(db, athleteId) {
  const row = (await db.query('SELECT narrative,suggestion,category,restrictions,calibration,confirmed_narrative_hash FROM runner_profiles WHERE athlete_id=$1', [athleteId])).rows[0];
  if (!row) return { status: 'none' };
  if (!row.category) return { status: json(row.suggestion) ? 'pending' : 'none' };
  const restrictions = json(row.restrictions) ?? [];
  const heuristics = effectiveHeuristics({ category: row.category, restrictions, calibration: json(row.calibration) ?? {} });
  return {
    status: 'confirmed', category: row.category, label: RUNNER_CATEGORIES[row.category].label,
    level: levelOfCategory(row.category), restrictionTypes: restrictions.map(item => item.type),
    heuristics: heuristics.values, sources: heuristics.sources,
    narrativeChanged: row.confirmed_narrative_hash !== hashOf(row.narrative),
  };
}

export function installRunnerProfile(app, { pool, authenticated, csrf, limit, rateLimit, asyncRoute, v2, classifier, now = () => new Date() }) {
  async function transaction(work) {
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const result = await work(db);
      await db.query('COMMIT');
      return result;
    } catch (error) { await db.query('ROLLBACK'); throw error; } finally { db.release(); }
  }
  const load = async (db, athleteId, lock = false) =>
    (await db.query(`SELECT * FROM runner_profiles WHERE athlete_id=$1${lock ? ' FOR UPDATE' : ''}`, [athleteId])).rows[0] || null;
  async function ensureRow(db, athleteId) {
    await db.query('INSERT INTO runner_profiles(athlete_id) VALUES($1) ON CONFLICT (athlete_id) DO NOTHING', [athleteId]);
    return load(db, athleteId, true);
  }

  async function access(req, athleteId) {
    const athlete = await v2.authorizeAthlete(req, athleteId);
    const self = req.user.id === athlete.id;
    const coach = req.user.role === 'coach' && athlete.coach_id === req.user.id;
    return { athlete, self, coach, canConfirm: coach || (self && !athlete.coach_id) };
  }

  async function serialize(row, athlete, viewer) {
    const narrative = row?.narrative ?? '', hash = hashOf(narrative);
    const suggestion = json(row?.suggestion) ?? null, restrictions = json(row?.restrictions) ?? [];
    const confirmedByName = row?.confirmed_by
      ? (await pool.query('SELECT name FROM users WHERE id=$1', [row.confirmed_by])).rows[0]?.name ?? null : null;
    const result = {
      athleteId: athlete.id, consentVersion: CONSENT_VERSION, rulesVersion: RUNNER_PROFILE_VERSION,
      viewer: { canEditNarrative: viewer.self, canConfirm: viewer.canConfirm, canCalibrate: viewer.coach },
      analysisAvailable: classifier.enabled,
      narrative, narrativeUpdatedAt: iso(row?.narrative_updated_at),
      consent: { given: !!row?.llm_consent_at, at: iso(row?.llm_consent_at) },
      suggestion: suggestion ? { ...suggestion, stale: suggestion.narrativeHash !== hash } : null,
      suggestionError: row?.suggestion_error ?? null,
      confirmed: row?.category ? {
        category: row.category, label: RUNNER_CATEGORIES[row.category].label, restrictions,
        confirmedAt: iso(row.confirmed_at), confirmedByName, narrativeChanged: row.confirmed_narrative_hash !== hash,
      } : null,
    };
    if (viewer.canConfirm) {
      // Shown when the model did not ask for clearance but the text has words that usually do.
      const terms = attentionTerms(narrative);
      result.attentionTerms = suggestion?.medicalClearance?.required ? [] : terms;
    }
    if (viewer.coach) {
      const calibration = json(row?.calibration) ?? {};
      result.heuristics = {
        ...effectiveHeuristics({ category: row?.category ?? null, restrictions, calibration }),
        calibration, calibratedAt: iso(row?.calibrated_at), appliesToPlans: !!row?.category,
      };
    }
    return result;
  }

  async function respond(req, res, athleteId, extra = {}) {
    const viewer = await access(req, athleteId);
    res.json({ ...(await serialize(await load(pool, viewer.athlete.id), viewer.athlete, viewer)), ...extra });
  }

  /** Runs the model on the stored text; failures are recorded, never thrown to the caller. */
  async function analyze(athlete) {
    const row = await load(pool, athlete.id);
    if (!row?.llm_consent_at) throw fail(422, 'A análise automática exige o consentimento do atleta.');
    if (!row.narrative.trim()) throw fail(422, 'Escreva o relato antes de pedir a análise.');
    if (!classifier.enabled) throw fail(503, 'A análise automática não está configurada nesta instalação.');
    await rateLimit(`runner-profile-analysis:${athlete.id}`, ANALYSES_PER_DAY, 86_400);
    const narrative = row.narrative, hash = hashOf(narrative);
    const level = object(athlete.profile) ? athlete.profile.level : undefined;
    let suggestion = null, error = null;
    try {
      const { result, model, promptVersion } = await classifier.classify(narrative);
      suggestion = { ...normalizeClassification(result, narrative, { level }), model, promptVersion, narrativeHash: hash, createdAt: now().toISOString() };
    } catch (cause) {
      if (!cause.status) throw cause;
      error = cause.message;
    }
    await transaction(async db => {
      const current = await load(db, athlete.id, true);
      // The text or the consent may have changed while the model was answering.
      if (!current?.llm_consent_at || hashOf(current.narrative) !== hash) return;
      if (suggestion) await db.query('UPDATE runner_profiles SET suggestion=$1,suggestion_error=NULL WHERE athlete_id=$2', [JSON.stringify(suggestion), athlete.id]);
      else await db.query('UPDATE runner_profiles SET suggestion_error=$1 WHERE athlete_id=$2', [error, athlete.id]);
    });
    return { analyzed: !!suggestion, analysisError: error };
  }

  app.get('/api/athletes/:id/runner-profile', authenticated, asyncRoute(async (req, res) => respond(req, res, req.params.id)));

  app.put('/api/athletes/:id/runner-profile/narrative', authenticated, csrf, limit('runner-profile-save', 60), asyncRoute(async (req, res) => {
    const viewer = await access(req, req.params.id);
    if (!viewer.self) throw fail(403, 'Somente o próprio atleta escreve o relato.');
    const body = req.body;
    if (!object(body) || typeof body.narrative !== 'string' || typeof body.consent !== 'boolean') throw fail(422, 'Informe o relato e se autoriza a análise automática.');
    if (body.narrative.length > NARRATIVE_LIMIT) throw fail(422, `Use até ${NARRATIVE_LIMIT.toLocaleString('pt-BR')} caracteres no relato.`);
    const narrative = body.narrative.trim(), at = now();
    const before = await transaction(async db => {
      const row = await ensureRow(db, viewer.athlete.id);
      const changed = row.narrative !== narrative;
      const consentAt = body.consent ? (row.llm_consent_at ?? at) : null;
      // Revoking consent removes what was derived from the processing; the coach's decision stays.
      const keepSuggestion = body.consent && !!narrative;
      await db.query(`UPDATE runner_profiles SET narrative=$1,narrative_updated_at=$2,llm_consent_at=$3,llm_consent_version=$4,
        suggestion=${keepSuggestion ? 'suggestion' : 'NULL'},suggestion_error=${keepSuggestion && !changed ? 'suggestion_error' : 'NULL'} WHERE athlete_id=$5`,
      [narrative, changed ? at : row.narrative_updated_at, consentAt, consentAt ? CONSENT_VERSION : null, viewer.athlete.id]);
      return { suggestionHash: json(row.suggestion)?.narrativeHash ?? null };
    });
    const extra = {};
    if (body.consent && narrative && classifier.enabled && before.suggestionHash !== hashOf(narrative)) {
      // The text is already saved; a refused analysis (limit, missing setup) is reported, not raised.
      try { Object.assign(extra, await analyze(viewer.athlete)); } catch (error) {
        if (!error.status) throw error;
        Object.assign(extra, { analyzed: false, analysisError: error.message });
      }
    }
    await respond(req, res, viewer.athlete.id, extra);
  }));

  app.post('/api/athletes/:id/runner-profile/analysis', authenticated, csrf, limit('runner-profile-analysis', 30), asyncRoute(async (req, res) => {
    const viewer = await access(req, req.params.id);
    if (!viewer.self && !viewer.coach) throw fail(404, 'Atleta não encontrado.');
    const extra = await analyze(viewer.athlete);
    await respond(req, res, viewer.athlete.id, extra);
  }));

  app.put('/api/athletes/:id/runner-profile/confirmation', authenticated, csrf, limit('runner-profile-confirm', 60), asyncRoute(async (req, res) => {
    const viewer = await access(req, req.params.id);
    if (!viewer.canConfirm) throw fail(403, 'A categoria é confirmada pelo treinador do atleta.');
    await transaction(async db => {
      const row = await ensureRow(db, viewer.athlete.id);
      const { category, restrictions } = normalizeConfirmation(req.body, row.narrative);
      await db.query('UPDATE runner_profiles SET category=$1,restrictions=$2,confirmed_by=$3,confirmed_at=$4,confirmed_narrative_hash=$5 WHERE athlete_id=$6',
        [category, JSON.stringify(restrictions), req.user.id, now(), hashOf(row.narrative), viewer.athlete.id]);
    });
    await respond(req, res, viewer.athlete.id);
  }));

  app.delete('/api/athletes/:id/runner-profile/confirmation', authenticated, csrf, asyncRoute(async (req, res) => {
    const viewer = await access(req, req.params.id);
    if (!viewer.canConfirm) throw fail(403, 'A categoria é confirmada pelo treinador do atleta.');
    await pool.query("UPDATE runner_profiles SET category=NULL,restrictions='[]',confirmed_by=NULL,confirmed_at=NULL,confirmed_narrative_hash=NULL WHERE athlete_id=$1", [viewer.athlete.id]);
    await respond(req, res, viewer.athlete.id);
  }));

  app.put('/api/athletes/:id/runner-profile/calibration', authenticated, csrf, limit('runner-profile-calibrate', 60), asyncRoute(async (req, res) => {
    const viewer = await access(req, req.params.id);
    if (!viewer.coach) throw fail(403, 'Somente o treinador do atleta calibra as heurísticas.');
    const calibration = normalizeCalibration(req.body?.calibration);
    await transaction(async db => {
      await ensureRow(db, viewer.athlete.id);
      await db.query('UPDATE runner_profiles SET calibration=$1,calibrated_by=$2,calibrated_at=$3 WHERE athlete_id=$4',
        [JSON.stringify(calibration), req.user.id, now(), viewer.athlete.id]);
    });
    await respond(req, res, viewer.athlete.id);
  }));

  // Deletes the text, the AI suggestion, the confirmed category and the calibration.
  app.delete('/api/athletes/:id/runner-profile', authenticated, csrf, asyncRoute(async (req, res) => {
    const viewer = await access(req, req.params.id);
    if (!viewer.self) throw fail(403, 'Somente o próprio atleta apaga o relato.');
    await pool.query('DELETE FROM runner_profiles WHERE athlete_id=$1', [viewer.athlete.id]);
    await respond(req, res, viewer.athlete.id);
  }));
}
