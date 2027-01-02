import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { randomToken, digest } from './security.mjs';
import { encryptToken, decryptToken } from './strava-client.mjs';
import { createPkce, grantedParts, intervalsAthleteId, intervalsConfigProblem, intervalsRedirectUri, isIntervalsEnabled, parseScopes } from './intervals-client.mjs';
import { mapHistory, mapSportSettings, validIsoDate, WELLNESS_COLUMNS } from './intervals-mapping.mjs';

/**
 * intervals.icu history: each athlete connects their own account and imports
 * daily load and wellness (CTL, ATL, ramp rate, HRV, resting HR, sleep...)
 * plus a summary of each activity. The rows are reference history computed by
 * intervals.icu; they do not enter the Cadencia activity diary. The coach sees
 * them only with the athlete's explicit, revocable consent.
 *
 * The connection is always the athlete's own OAuth grant (with PKCE): Cadencia
 * never asks for a personal API key. Data is imported and kept here, so no
 * screen calls intervals.icu live. Imports run as background jobs: the first
 * one after connecting, short windows requested by webhooks, and a daily
 * fallback poll of the last POLL_DAYS days. Each import spends one request per
 * part (wellness, activities, settings) of the per-user daily allowance of
 * OAuth apps (about 100), capped here at DAILY_CALLS.
 *
 * Only the parts the athlete actually granted are read. A 401/403 drops the
 * token at once and asks the athlete to connect again; it is never retried.
 */
export const HISTORY_MONTHS = [1, 3, 6, 12, 24];
const DEFAULT_MONTHS = 12;
const INCREMENTAL_OVERLAP_DAYS = 14;
const VIEW_DAYS = { min: 14, max: 730, default: 180 };
const DAY_MS = 86_400_000;
const NAME = 'intervals.icu';
/** Requests Cadencia allows itself per athlete and day, below the ~100 intervals.icu grants OAuth apps. */
export const DAILY_CALLS = 60;
/** Fallback polling window, in days (webhooks are the main signal). */
export const POLL_DAYS = 14;
const WEBHOOK_FALLBACK_DAYS = 7;
/** The webhook URL to configure in the app's Manage App page: APP_ORIGIN + WEBHOOK_PATH. */
export const WEBHOOK_PATH = '/integrations/intervals/webhook';
const MAX_WEBHOOK_EVENTS = 200;
const STATE_TTL_MS = 10 * 60_000;
const JOB_LEASE_MS = 5 * 60_000;
const JOB_MAX_ATTEMPTS = 5;
const RETENTION_DAYS = 30;

const fail = (status, message, extra = {}) => Object.assign(Error(message), { status, ...extra });
const safeUrl = value => {
  try { const url = new URL(value); return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null; } catch { return null; }
};
const safeEmail = value => (typeof value === 'string' && /^[^\s@<>"']{1,64}@[^\s@<>"']{1,190}$/.test(value) ? value : null);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const todayBR = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
const shiftDay = (date, days) => new Date(Date.parse(date + 'T12:00:00Z') + days * DAY_MS).toISOString().slice(0, 10);
const shiftMonths = (date, months) => {
  const d = new Date(date + 'T12:00:00Z');
  d.setUTCMonth(d.getUTCMonth() - months);
  return d.toISOString().slice(0, 10);
};
const dateString = value =>
  value instanceof Date
    ? `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
    : value == null ? null : String(value).slice(0, 10);
const number = value => (value === null || value === undefined ? null : Number(value));
const round = (value, digits = 1) => (value === null || !Number.isFinite(value) ? null : Number(value.toFixed(digits)));
const mean = values => {
  const known = values.filter(v => v !== null && Number.isFinite(v));
  return known.length ? known.reduce((a, b) => a + b, 0) / known.length : null;
};
const athleteOnly = (req, _res, next) =>
  req.user?.role === 'athlete' ? next() : next(fail(403, 'Somente o atleta pode gerenciar a conexão com o intervals.icu.'));
const destination = result => '/?integration=intervals&result=' + result;

function months(value, fallback = DEFAULT_MONTHS) {
  if (value === undefined) return fallback;
  if (!HISTORY_MONTHS.includes(value)) throw fail(422, 'Escolha um histórico de 1, 3, 6, 12 ou 24 meses.');
  return value;
}
function consentBody(body) {
  if (!object(body) || body.consent !== true || typeof body.shareWithCoach !== 'boolean')
    throw fail(422, 'Confirme a importação e informe se autoriza compartilhar o histórico com seu treinador.');
  return { shareWithCoach: body.shareWithCoach, months: months(body.months) };
}

export function installIntervals(app, { pool, config, authenticated, csrf, limit, asyncRoute, client, v2, now = () => new Date() }) {
  const key = () => config.intervals?.tokenKey;
  const syncEnabled = () => config.intervals?.syncEnabled !== false;

  async function transaction(work) {
    const db = await pool.connect();
    try {
      await db.query('BEGIN');
      const result = await work(db);
      await db.query('COMMIT');
      return result;
    } catch (error) {
      await db.query('ROLLBACK');
      throw error;
    } finally {
      db.release();
    }
  }
  const connectionOf = async (athleteId, db = pool, lock = false) =>
    (await db.query(`SELECT * FROM intervals_connections WHERE athlete_id=$1${lock ? ' FOR UPDATE' : ''}`, [athleteId])).rows[0] || null;
  const activeJob = async (athleteId, generation) =>
    (await pool.query("SELECT id FROM intervals_jobs WHERE athlete_id=$1 AND generation=$2 AND status IN ('pending','running') LIMIT 1", [athleteId, generation])).rows.length > 0;

  async function status(athleteId) {
    const row = await connectionOf(athleteId);
    const [wellness, activities] = await Promise.all([
      pool.query('SELECT COUNT(*) AS count FROM intervals_wellness WHERE athlete_id=$1', [athleteId]),
      pool.query('SELECT COUNT(*) AS count FROM intervals_activities WHERE athlete_id=$1', [athleteId]),
    ]);
    const today = todayBR(now());
    const connected = row?.status === 'connected';
    const parts = connected ? grantedParts(row.scopes) : null;
    const problem = intervalsConfigProblem(config);
    return {
      provider: 'intervals', name: NAME, available: problem === null,
      // Names only the missing setting (never a value), so whoever administers the installation can fix it.
      setupProblem: problem,
      connected, status: row?.status || 'disconnected',
      athleteName: connected || row?.status === 'reauthorize' ? row?.athlete_name || null : null,
      connectedAt: row?.connected_at || null, disconnectedAt: row?.disconnected_at || null,
      scopes: parseScopes(row?.scopes) ?? null, parts,
      missingParts: parts ? Object.keys(parts).filter(part => !parts[part]) : [],
      syncPending: connected ? await activeJob(athleteId, row.generation) : false,
      sportSettings: Array.isArray(row?.sport_settings) ? row.sport_settings : [],
      settingsSyncedAt: row?.settings_synced_at || null,
      requestsToday: dateString(row?.api_day) === today ? Number(row.api_calls) : 0, dailyRequests: DAILY_CALLS,
      shareWithCoach: row?.share_with_coach === true,
      historyFrom: dateString(row?.history_from), historyTo: dateString(row?.history_to),
      lastSyncAt: row?.last_sync_at || null, lastError: row?.last_error || null, lastErrorCode: row?.last_error_code || null,
      counts: { wellnessDays: Number(wellness.rows[0].count), activities: Number(activities.rows[0].count) },
      historyMonths: HISTORY_MONTHS, defaultMonths: DEFAULT_MONTHS,
      // The policy served at /privacidade is the default; INTERVALS_PRIVACY_URL points elsewhere if needed.
      privacy: { url: safeUrl(config.intervals?.privacyUrl || (config.origin ? config.origin + '/privacidade' : '')), contact: safeEmail(config.intervals?.contactEmail) },
    };
  }

  async function deleteHistory(db, athleteId) {
    await db.query('DELETE FROM intervals_wellness WHERE athlete_id=$1', [athleteId]);
    await db.query('DELETE FROM intervals_activities WHERE athlete_id=$1', [athleteId]);
  }
  const cancelJobs = (db, athleteId, reason) =>
    db.query("UPDATE intervals_jobs SET status='cancelled',locked_until=NULL,last_error=$1,updated_at=$2 WHERE athlete_id=$3 AND status IN ('pending','running')", [reason, now(), athleteId]);

  /**
   * Saves a verified grant, transactionally: one connection (and one token) per
   * athlete. Re-authorizing replaces the token; a different intervals.icu
   * account also replaces the history kept from the previous one.
   */
  async function saveConnection(athleteId, { externalId, athleteName, secret, scopes, shareWithCoach }, db) {
    await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE', [athleteId]);
    const owner = (await db.query('SELECT athlete_id,status FROM intervals_connections WHERE external_athlete_id=$1', [externalId])).rows[0];
    if (owner && owner.athlete_id !== athleteId) {
      if (owner.status === 'connected') throw fail(409, 'Esta conta do intervals.icu já está conectada a outro atleta do Cadencia.');
      // A disconnected athlete only kept history from this account; the account itself is free again.
      await db.query('UPDATE intervals_connections SET external_athlete_id=NULL WHERE athlete_id=$1', [owner.athlete_id]);
    }
    const existing = await connectionOf(athleteId, db, true);
    if (existing?.external_athlete_id && existing.external_athlete_id !== externalId) {
      await deleteHistory(db, athleteId);
      await db.query('UPDATE intervals_connections SET sport_settings=NULL,settings_synced_at=NULL,history_from=NULL,history_to=NULL WHERE athlete_id=$1', [athleteId]);
    }
    await cancelJobs(db, athleteId, 'Substituído por uma nova autorização.');
    const values = [externalId, encryptToken(secret, key()), scopes ? scopes.join(',') : null, shareWithCoach, now(), athleteName, athleteId];
    const saved = existing
      ? await db.query(`UPDATE intervals_connections SET external_athlete_id=$1,auth_kind='oauth',credential=$2,scopes=$3,share_with_coach=$4,connected_at=$5,athlete_name=$6,
          status='connected',generation=generation+1,disconnected_at=NULL,last_error=NULL,last_error_code=NULL WHERE athlete_id=$7 RETURNING generation`, values)
      : await db.query(`INSERT INTO intervals_connections(external_athlete_id,auth_kind,credential,scopes,share_with_coach,connected_at,athlete_name,status,athlete_id)
          VALUES($1,'oauth',$2,$3,$4,$5,$6,'connected',$7) RETURNING generation`, values);
    return saved.rows[0].generation;
  }

  async function upsertWellness(db, athleteId, row, importedAt) {
    const columns = ['athlete_id', 'day', ...WELLNESS_COLUMNS, 'imported_at'];
    const values = [athleteId, row.day, ...WELLNESS_COLUMNS.map(c => row[c]), importedAt];
    const placeholders = columns.map((_, i) => '$' + (i + 1)).join(',');
    const updates = [...WELLNESS_COLUMNS, 'imported_at'].map(c => `${c}=EXCLUDED.${c}`).join(',');
    await db.query(`INSERT INTO intervals_wellness(${columns.join(',')}) VALUES(${placeholders}) ON CONFLICT (athlete_id,day) DO UPDATE SET ${updates}`, values);
  }
  const ACTIVITY_COLUMNS = ['performed_on', 'started_at', 'type', 'name', 'moving_time', 'elapsed_time', 'distance', 'elevation_gain', 'training_load', 'intensity',
    'average_hr', 'max_hr', 'calories', 'trimp', 'session_rpe', 'origin'];
  async function upsertActivity(db, athleteId, row, importedAt) {
    const columns = ['athlete_id', 'external_id', ...ACTIVITY_COLUMNS, 'imported_at'];
    const values = [athleteId, row.external_id, ...ACTIVITY_COLUMNS.map(c => row[c]), importedAt];
    const placeholders = columns.map((_, i) => '$' + (i + 1)).join(',');
    const updates = [...ACTIVITY_COLUMNS, 'imported_at'].map(c => `${c}=EXCLUDED.${c}`).join(',');
    await db.query(`INSERT INTO intervals_activities(${columns.join(',')}) VALUES(${placeholders}) ON CONFLICT (athlete_id,external_id) DO UPDATE SET ${updates}`, values);
  }

  /**
   * Reserves requests from today's allowance before calling intervals.icu, so
   * that repeated imports cannot exhaust the athlete's quota there.
   */
  async function reserveCalls(athleteId, count) {
    const today = todayBR(now());
    const { rows } = await pool.query(
      `UPDATE intervals_connections SET api_calls=CASE WHEN api_day=$2 THEN api_calls+$3 ELSE $3 END, api_day=$2
        WHERE athlete_id=$1 AND (api_day IS NULL OR api_day<>$2 OR api_calls+$3<=$4) RETURNING athlete_id`,
      [athleteId, today, count, DAILY_CALLS]);
    if (!rows.length) throw fail(429, 'O limite diário de importações do intervals.icu foi atingido. Tente novamente amanhã.', { quota: true });
  }

  /**
   * A refused or revoked grant stops all access at once: the token is dropped,
   * pending jobs are cancelled, and the athlete is asked to connect again.
   * Imported history is kept.
   */
  async function markReauthorize(athleteId, generation, error) {
    await transaction(async db => {
      const updated = await db.query(`UPDATE intervals_connections SET status='reauthorize',credential=NULL,last_error=$1,last_error_code=$2
        WHERE athlete_id=$3 AND generation=$4 AND status='connected' RETURNING athlete_id`, [String(error.message).slice(0, 300), error.code || 'unauthorized', athleteId, generation]);
      if (updated.rows.length) await cancelJobs(db, athleteId, 'Autorização revogada no intervals.icu.');
    });
  }

  /**
   * Imports [from, to] for the requested parts that the grant allows. Upserts
   * make a repeated import idempotent. Activities deleted in intervals.icu
   * inside a successfully read window are removed here too. On failure, what
   * was already stored stays, and last_sync_at moves only after success.
   */
  async function importHistory(athleteId, { from, to }, { parts: requested = null, generation = null } = {}) {
    const connection = await connectionOf(athleteId);
    if (connection?.status !== 'connected' || (generation !== null && connection.generation !== generation))
      throw fail(409, 'Conecte o intervals.icu antes de importar o histórico.', { cancelled: true });
    let auth;
    try { auth = { kind: 'oauth', secret: decryptToken(connection.credential, key()) }; }
    catch { throw fail(409, 'A credencial do intervals.icu não pôde ser lida. Conecte a conta novamente.'); }
    const allowed = grantedParts(connection.scopes);
    const wanted = Object.fromEntries(Object.keys(allowed).map(part => [part, allowed[part] && (!requested || requested[part] === true)]));
    const count = Object.values(wanted).filter(Boolean).length;
    if (!count) return { from, to, wellnessDays: 0, activities: 0, removed: 0, parts: wanted };
    await reserveCalls(athleteId, count);
    let wellness = null, activities = null, settings = null;
    try {
      if (wanted.wellness) wellness = await client.wellness(auth, from, to);
      if (wanted.activities) activities = await client.activities(auth, from, to);
      if (wanted.settings) {
        try { settings = mapSportSettings(await client.sportSettings(auth)); }
        catch (error) { if (error.reauthorize) throw error; settings = null; } // optional: a refusal keeps the rest
      }
    } catch (error) {
      if (error.reauthorize) await markReauthorize(athleteId, connection.generation, error);
      else await pool.query('UPDATE intervals_connections SET last_error=$1,last_error_code=$2 WHERE athlete_id=$3 AND generation=$4',
        [String(error.message).slice(0, 300), error.code || 'error', athleteId, connection.generation]);
      throw error;
    }
    const history = mapHistory({ wellness: wellness || [], activities: activities || [] }, { from, to });
    return transaction(async db => {
      const current = await connectionOf(athleteId, db, true);
      if (current?.status !== 'connected' || current.generation !== connection.generation) throw fail(409, 'A conexão mudou durante a importação. Tente novamente.', { cancelled: true });
      const importedAt = now();
      let stale = [];
      if (activities) {
        const kept = new Set(history.activities.map(row => row.external_id));
        stale = (await db.query('SELECT external_id FROM intervals_activities WHERE athlete_id=$1 AND performed_on>=$2 AND performed_on<=$3', [athleteId, from, to])).rows
          .filter(row => !kept.has(row.external_id));
        for (const row of stale) await db.query('DELETE FROM intervals_activities WHERE athlete_id=$1 AND external_id=$2', [athleteId, row.external_id]);
      }
      for (const row of history.wellness) await upsertWellness(db, athleteId, row, importedAt);
      for (const row of history.activities) await upsertActivity(db, athleteId, row, importedAt);
      if (wellness || activities) {
        const oldFrom = dateString(current.history_from), oldTo = dateString(current.history_to);
        await db.query('UPDATE intervals_connections SET history_from=$1,history_to=$2 WHERE athlete_id=$3', [oldFrom && oldFrom < from ? oldFrom : from, oldTo && oldTo > to ? oldTo : to, athleteId]);
      }
      await db.query('UPDATE intervals_connections SET last_sync_at=$1,last_error=NULL,last_error_code=NULL WHERE athlete_id=$2', [importedAt, athleteId]);
      if (settings) await db.query('UPDATE intervals_connections SET sport_settings=$1,settings_synced_at=$2 WHERE athlete_id=$3', [JSON.stringify(settings), importedAt, athleteId]);
      return { from, to, wellnessDays: history.wellness.length, activities: history.activities.length, removed: stale.length, parts: wanted };
    });
  }

  const windowFor = monthsBack => {
    const to = todayBR(now());
    return { from: shiftMonths(to, monthsBack), to };
  };
  const ALL_PARTS = { activities: true, wellness: true, settings: true };

  // ---- Background jobs: initial import, webhook windows, daily fallback -----
  /**
   * Jobs are leased rows: a crashed worker's lease expires and the job runs
   * again, which is safe because imports are idempotent upserts. A job belongs
   * to one connection generation; reconnecting or disconnecting cancels it.
   */
  async function enqueue(db, athleteId, generation, kind, payload, dedupeKey) {
    await db.query(`INSERT INTO intervals_jobs(id,athlete_id,generation,kind,dedupe_key,payload,status,run_after) VALUES($1,$2,$3,$4,$5,$6,'pending',$7)
      ON CONFLICT(dedupe_key) DO NOTHING`, [randomUUID(), athleteId, generation, kind, dedupeKey, JSON.stringify(payload), now()]);
  }
  /** Webhook windows for the same connection merge into one pending job, so a burst of events costs one import. */
  async function enqueueWindow(db, athleteId, generation, plan) {
    const pending = (await db.query("SELECT id,payload FROM intervals_jobs WHERE athlete_id=$1 AND generation=$2 AND kind='webhook' AND status='pending' ORDER BY created_at LIMIT 1 FOR UPDATE",
      [athleteId, generation])).rows[0];
    if (!pending) return enqueue(db, athleteId, generation, 'webhook', plan, 'webhook:' + randomUUID());
    const old = pending.payload || {};
    const merged = {
      from: old.from && old.from < plan.from ? old.from : plan.from, to: old.to && old.to > plan.to ? old.to : plan.to,
      parts: Object.fromEntries(Object.keys(ALL_PARTS).map(part => [part, old.parts?.[part] === true || plan.parts[part] === true])),
    };
    await db.query('UPDATE intervals_jobs SET payload=$1,updated_at=$2 WHERE id=$3', [JSON.stringify(merged), now(), pending.id]);
  }

  const jobs = (() => {
    let timer = null, running = null, stopping = false, lastPoll = 0;
    async function claim() {
      const clock = now();
      const rows = (await pool.query("SELECT * FROM intervals_jobs WHERE (status='pending' AND run_after<=$1) OR (status='running' AND locked_until<=$1) ORDER BY run_after,created_at LIMIT 20", [clock])).rows;
      for (const job of rows) {
        const saved = (await pool.query(`UPDATE intervals_jobs SET status='running',attempts=attempts+1,locked_until=$1,updated_at=$2
          WHERE id=$3 AND status=$4 AND attempts=$5 RETURNING *`, [new Date(clock.valueOf() + JOB_LEASE_MS), clock, job.id, job.status, job.attempts])).rows[0];
        if (saved) return saved;
      }
      return null;
    }
    const finish = (job, status, fields = {}) => pool.query(
      `UPDATE intervals_jobs SET status=$1,locked_until=NULL,last_error=$2,run_after=COALESCE($3,run_after),updated_at=$4 WHERE id=$5 AND status='running' AND attempts=$6`,
      [status, fields.error || null, fields.runAfter || null, now(), job.id, job.attempts]);
    async function run(job) {
      const payload = job.payload || {};
      try {
        await importHistory(job.athlete_id, { from: payload.from, to: payload.to }, { parts: payload.parts || ALL_PARTS, generation: job.generation });
        await finish(job, 'completed');
      } catch (error) {
        // Authorization errors were handled by importHistory (token dropped, jobs cancelled): never retried.
        if (error.reauthorize || error.cancelled) return finish(job, 'cancelled', { error: error.message });
        if (error.quota) return finish(job, 'pending', { error: error.message, runAfter: new Date(Date.parse(shiftDay(todayBR(now()), 1) + 'T03:05:00Z')) });
        if (error.status === 429) return finish(job, 'pending', { error: error.message, runAfter: error.retryAt || new Date(now().valueOf() + 3_600_000) });
        const failed = job.attempts >= JOB_MAX_ATTEMPTS;
        await finish(job, failed ? 'failed' : 'pending', {
          error: failed ? 'Não foi possível importar. Use Importar novidades para tentar de novo.' : error.message,
          runAfter: new Date(now().valueOf() + Math.min(3_600_000, 30_000 * 2 ** job.attempts)),
        });
      }
    }
    async function cleanup() {
      const cutoff = new Date(now().valueOf() - RETENTION_DAYS * DAY_MS);
      await pool.query('DELETE FROM intervals_oauth_states WHERE expires_at<$1', [now()]);
      await pool.query('DELETE FROM intervals_webhook_events WHERE received_at<$1', [cutoff]);
      await pool.query("DELETE FROM intervals_jobs WHERE status IN ('completed','cancelled','failed') AND updated_at<$1", [cutoff]);
    }
    /**
     * Fallback for lost webhooks: at most one import of the last POLL_DAYS days
     * per active connection and day (three requests of the daily allowance).
     */
    async function schedulePolls() {
      const today = todayBR(now()), from = shiftDay(today, -(POLL_DAYS - 1));
      const rows = (await pool.query("SELECT athlete_id,generation FROM intervals_connections WHERE status='connected'")).rows;
      for (const row of rows)
        await enqueue(pool, row.athlete_id, row.generation, 'poll', { from, to: today, parts: ALL_PARTS }, `poll:${row.athlete_id}:${row.generation}:${today}`);
    }
    /** Runs every due job once; returns how many ran. */
    async function drain(max = 50) {
      let count = 0;
      for (; count < max; count++) {
        const job = await claim();
        if (!job) break;
        await run(job);
      }
      return count;
    }
    async function tick() {
      if (stopping || running || !isIntervalsEnabled(config) || !syncEnabled()) return;
      running = (async () => {
        await cleanup();
        if (now().valueOf() - lastPoll >= 3_600_000) { lastPoll = now().valueOf(); await schedulePolls(); }
        await drain(10);
      })().catch(() => {}).finally(() => { running = null; });
      await running;
    }
    return {
      drain, schedulePolls, cleanup,
      /** Starts work right away (after a connection or webhook) when the worker is running. */
      kick() { if (timer) void tick(); },
      start() { if (timer || stopping) return; timer = setInterval(tick, 5000); timer.unref?.(); void tick(); },
      async stop() { stopping = true; clearInterval(timer); timer = null; if (running) await running; },
    };
  })();

  // ---- Athlete: connection management -------------------------------------
  const base = '/api/integrations/intervals';

  app.get(base, authenticated, athleteOnly, asyncRoute(async (req, res) => res.json(await status(req.user.id))));

  /** Starts the OAuth flow: a single-use state bound to this athlete and session, plus PKCE (S256). */
  app.post(base + '/connect', authenticated, athleteOnly, csrf, limit('intervals-connect', 15), asyncRoute(async (req, res) => {
    if (!isIntervalsEnabled(config)) throw fail(503, 'A autorização pelo intervals.icu ainda não foi configurada nesta instalação.');
    const { shareWithCoach, months: monthsBack } = consentBody(req.body);
    const state = randomToken(), pkce = createPkce(), redirectUri = intervalsRedirectUri(config);
    await transaction(async db => {
      await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE', [req.user.id]);
      await db.query('DELETE FROM intervals_oauth_states WHERE athlete_id=$1 OR expires_at<$2', [req.user.id, now()]);
      await db.query(`INSERT INTO intervals_oauth_states(state_hash,athlete_id,session_hash,expires_at,share_with_coach,history_months,code_verifier,redirect_uri)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [
        digest(state), req.user.id, req.session.token_hash, new Date(now().valueOf() + STATE_TTL_MS), shareWithCoach, monthsBack, encryptToken(pkce.verifier, key()), redirectUri,
      ]);
    });
    res.json({ authorizationUrl: client.authorizationUrl(state, { codeChallenge: pkce.challenge, redirectUri }) });
  }));

  /**
   * Back from intervals.icu: validates the state, exchanges the code at once
   * (it expires in 2 minutes), saves the encrypted token with the granted
   * scopes and queues the first import. Nothing sensitive goes into the
   * redirect URL.
   */
  app.get(base + '/callback', authenticated, athleteOnly, limit('intervals-callback', 30), asyncRoute(async (req, res) => {
    const raw = req.query.state;
    if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(raw)) return res.redirect(303, destination('error'));
    const state = (await pool.query(
      'UPDATE intervals_oauth_states SET processing=TRUE WHERE state_hash=$1 AND athlete_id=$2 AND session_hash=$3 AND expires_at>$4 AND processing=FALSE RETURNING *',
      [digest(raw), req.user.id, req.session.token_hash, now()],
    )).rows[0];
    if (!state) return res.redirect(303, destination('error'));
    const forget = () => pool.query('DELETE FROM intervals_oauth_states WHERE state_hash=$1', [state.state_hash]);
    if (req.query.error !== undefined) { await forget(); return res.redirect(303, destination('denied')); }
    if (!isIntervalsEnabled(config) || typeof req.query.code !== 'string' || !req.query.code || !state.code_verifier) { await forget(); return res.redirect(303, destination('error')); }
    try {
      const token = await client.exchange(req.query.code, { codeVerifier: decryptToken(state.code_verifier, key()), redirectUri: state.redirect_uri || intervalsRedirectUri(config) });
      const auth = { kind: 'oauth', secret: token.accessToken };
      const externalId = token.athleteId || (await client.athlete(auth)).id;
      await transaction(async db => {
        const claim = (await db.query('DELETE FROM intervals_oauth_states WHERE state_hash=$1 AND processing=TRUE RETURNING state_hash', [state.state_hash])).rows[0];
        if (!claim) throw fail(409, 'A autorização foi cancelada.');
        const generation = await saveConnection(req.user.id, {
          externalId, athleteName: token.athleteName, secret: token.accessToken, scopes: token.scopes, shareWithCoach: state.share_with_coach,
        }, db);
        await enqueue(db, req.user.id, generation, 'initial', { ...windowFor(state.history_months), parts: ALL_PARTS }, `initial:${req.user.id}:${generation}`);
      });
    } catch (error) {
      await forget().catch(() => {});
      return res.redirect(303, destination(error.status === 409 && /outro atleta/.test(error.message) ? 'in_use' : 'error'));
    }
    jobs.kick();
    res.redirect(303, destination('connected'));
  }));

  /** Manual import, on the athlete's request: runs now and reports what came in. */
  app.post(base + '/sync', authenticated, athleteOnly, csrf, limit('intervals-sync', 20), asyncRoute(async (req, res) => {
    const connection = await connectionOf(req.user.id);
    if (connection?.status !== 'connected') throw fail(409, 'Conecte o intervals.icu antes de importar o histórico.');
    let window;
    if (req.body?.months !== undefined) window = windowFor(months(req.body.months));
    else {
      const to = todayBR(now()), last = dateString(connection.history_to);
      window = { from: last ? shiftDay(last < to ? last : to, -INCREMENTAL_OVERLAP_DAYS) : windowFor(DEFAULT_MONTHS).from, to };
    }
    const imported = await importHistory(req.user.id, window, { generation: connection.generation });
    res.json({ ...(await status(req.user.id)), imported });
  }));

  app.patch(base, authenticated, athleteOnly, csrf, limit('intervals-consent', 30), asyncRoute(async (req, res) => {
    if (!object(req.body) || typeof req.body.shareWithCoach !== 'boolean') throw fail(422, 'Informe se autoriza compartilhar o histórico com seu treinador.');
    const updated = await pool.query('UPDATE intervals_connections SET share_with_coach=$1 WHERE athlete_id=$2 RETURNING athlete_id', [req.body.shareWithCoach, req.user.id]);
    if (!updated.rows.length) throw fail(409, 'Conecte o intervals.icu antes de escolher o compartilhamento.');
    res.json(await status(req.user.id));
  }));

  const clearRetained = `external_athlete_id=NULL,sport_settings=NULL,settings_synced_at=NULL,history_from=NULL,history_to=NULL,last_sync_at=NULL,share_with_coach=FALSE`;

  /**
   * Disconnects: revokes the grant at intervals.icu, drops the token and stops
   * every future job. The imported history stays unless the athlete also asks
   * to remove it (?removeHistory=true): revoking access and deleting data are
   * separate decisions.
   */
  app.delete(base, authenticated, athleteOnly, csrf, limit('intervals-disconnect', 15), asyncRoute(async (req, res) => {
    const removeHistory = req.query.removeHistory === 'true';
    const revoked = await transaction(async db => {
      await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE', [req.user.id]);
      await db.query('DELETE FROM intervals_oauth_states WHERE athlete_id=$1', [req.user.id]);
      await cancelJobs(db, req.user.id, 'Conexão encerrada pelo atleta.');
      const connection = await connectionOf(req.user.id, db, true);
      if (removeHistory) await deleteHistory(db, req.user.id);
      if (!connection) return null;
      await db.query(`UPDATE intervals_connections SET status='disconnected',credential=NULL,auth_kind=NULL,scopes=NULL,generation=generation+1,disconnected_at=$2,
        last_error=NULL,last_error_code=NULL${removeHistory ? ',' + clearRetained : ''} WHERE athlete_id=$1`, [req.user.id, now()]);
      return connection.credential || null;
    });
    // The local token is already gone; revocation at intervals.icu is attempted once.
    let remoteRevoked = null;
    if (revoked) {
      try { await client.disconnect({ kind: 'oauth', secret: decryptToken(revoked, key()) }); remoteRevoked = true; }
      catch (error) { remoteRevoked = error.status === 401 || error.status === 403 ? true : false; } // already revoked there
    }
    res.json({
      ok: true, remoteRevoked, historyRemoved: removeHistory,
      message: 'intervals.icu desconectado. O Cadencia não acessa mais sua conta.' +
        (removeHistory ? ' O histórico importado foi removido.' : ' O histórico já importado continua salvo; você pode removê-lo quando quiser.') +
        (remoteRevoked === false ? ' Não foi possível confirmar a revogação no intervals.icu; revise os aplicativos autorizados na sua conta de lá.' : ''),
    });
  }));

  /** Removes retained history after disconnecting (LGPD request handled by the athlete). */
  app.delete(base + '/history', authenticated, athleteOnly, csrf, limit('intervals-history-delete', 15), asyncRoute(async (req, res) => {
    await transaction(async db => {
      await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE', [req.user.id]);
      const connection = await connectionOf(req.user.id, db, true);
      if (connection?.status === 'connected') throw fail(409, 'Desconecte o intervals.icu antes de remover o histórico importado.');
      await deleteHistory(db, req.user.id);
      if (connection) await db.query(`UPDATE intervals_connections SET ${clearRetained} WHERE athlete_id=$1`, [req.user.id]);
    });
    res.json({ ...(await status(req.user.id)), message: 'O histórico importado do intervals.icu foi removido do Cadencia.' });
  }));

  // ---- Webhooks (configured in the app's "Manage App" page) ------------------
  /** Which part and window an event asks for; null when v1 has no use for it. */
  function eventPlan(event, today) {
    const type = event.type;
    if (/^ACTIVITY_(UPLOADED|ANALYZED|UPDATED|DELETED)$/.test(type)) {
      const day = typeof event.activity?.start_date_local === 'string' ? event.activity.start_date_local.slice(0, 10) : null;
      const center = validIsoDate(day) && day <= today ? day : today;
      const to = shiftDay(center, 1) > today ? today : shiftDay(center, 1);
      return { from: shiftDay(center, validIsoDate(day) ? -1 : -(WEBHOOK_FALLBACK_DAYS - 1)), to, parts: { activities: true, wellness: false, settings: false } };
    }
    if (type === 'WELLNESS_UPDATED') return { from: shiftDay(today, -(WEBHOOK_FALLBACK_DAYS - 1)), to: today, parts: { activities: false, wellness: true, settings: false } };
    if (type === 'SPORT_SETTINGS_UPDATED') return { from: today, to: today, parts: { activities: false, wellness: false, settings: true } };
    return null; // CALENDAR_UPDATED and others: not used in v1
  }

  /** Records one event by identity (no payload kept) and queues the import it needs. */
  async function acceptEvent(event) {
    if (!object(event) || typeof event.type !== 'string' || !/^[A-Z_]{3,64}$/.test(event.type)) return 'invalid';
    let externalId;
    try { externalId = intervalsAthleteId(event.athlete_id); } catch { return 'invalid'; }
    const identity = [externalId, event.type, typeof event.timestamp === 'string' ? event.timestamp.slice(0, 40) : '', String(event.activity?.id ?? '').slice(0, 64)];
    const eventKey = createHash('sha256').update(JSON.stringify(identity)).digest('hex');
    return transaction(async db => {
      const connection = (await db.query("SELECT athlete_id,generation,scopes FROM intervals_connections WHERE external_athlete_id=$1 AND status='connected'", [externalId])).rows[0];
      const plan = connection ? eventPlan(event, todayBR(now())) : null;
      const allowed = connection ? grantedParts(connection.scopes) : null;
      if (plan) for (const part of Object.keys(plan.parts)) plan.parts[part] &&= allowed[part];
      const useful = plan && Object.values(plan.parts).some(Boolean);
      const outcome = !connection ? 'unknown_athlete' : useful ? 'queued' : 'ignored';
      const inserted = await db.query('INSERT INTO intervals_webhook_events(event_key,athlete_id,type,outcome,received_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(event_key) DO NOTHING RETURNING event_key',
        [eventKey, connection?.athlete_id || null, event.type, outcome, now()]);
      if (!inserted.rows.length) return 'duplicate';
      if (useful) await enqueueWindow(db, connection.athlete_id, connection.generation, plan);
      return outcome;
    });
  }

  const sameSecret = (given, expected) => {
    const a = createHash('sha256').update(String(given)).digest(), b = createHash('sha256').update(String(expected)).digest();
    return timingSafeEqual(a, b);
  };

  /**
   * Public endpoint for intervals.icu. The secret in the body is compared in
   * constant time; a wrong or missing secret is refused without detail. The
   * reply is immediate: imports run later as jobs.
   */
  // Outside /api on purpose: intervals.icu sends no Origin header, which /api mutations require.
  app.post(WEBHOOK_PATH, limit('intervals-webhook', 600, 60), asyncRoute(async (req, res) => {
    const secret = config.intervals?.webhookSecret;
    if (!secret || !isIntervalsEnabled(config) || !syncEnabled()) return res.status(404).json({ error: 'Não encontrado.' });
    const body = req.body;
    if (!object(body) || typeof body.secret !== 'string' || !sameSecret(body.secret, secret)) return res.status(401).json({ ok: false });
    const events = Array.isArray(body.events) ? body.events.slice(0, MAX_WEBHOOK_EVENTS) : [];
    const outcomes = {};
    for (const event of events) {
      const outcome = await acceptEvent(event);
      outcomes[outcome] = (outcomes[outcome] || 0) + 1;
    }
    if (outcomes.queued) jobs.kick();
    res.status(200).json({ ok: true, received: events.length });
  }));

  // ---- History: athlete, or coach with consent ------------------------------
  async function visibleHistory(req) {
    const athlete = await v2.authorizeAthlete(req, req.params.id);
    const own = req.user.id === athlete.id;
    const connection = await connectionOf(athlete.id);
    const shared = own || connection?.share_with_coach === true;
    return { athlete, own, connection, shared };
  }

  async function baselineSuggestion(athleteId, today) {
    const first = (await pool.query('SELECT MIN(performed_on) AS first FROM activities WHERE athlete_id=$1 AND deleted_at IS NULL', [athleteId])).rows[0]?.first;
    const rows = (await pool.query('SELECT day,ctl,atl FROM intervals_wellness WHERE athlete_id=$1 AND ctl IS NOT NULL AND atl IS NOT NULL AND day<$2 ORDER BY day DESC LIMIT 800', [athleteId, today])).rows
      .map(row => ({ date: dateString(row.day), ctl: number(row.ctl), atl: number(row.atl) }))
      .filter(row => row.ctl <= 500 && row.atl <= 500);
    if (!rows.length) return null;
    const firstActivity = dateString(first);
    if (firstActivity) {
      const before = shiftDay(firstActivity, -1);
      const exact = rows.find(row => row.date === before);
      if (exact) return { ...exact, reason: 'before-first-activity' };
    }
    return { ...rows[0], reason: 'latest' };
  }

  app.get('/api/athletes/:id/intervals', authenticated, asyncRoute(async (req, res) => {
    const { athlete, own, connection, shared } = await visibleHistory(req);
    const days = req.query.days === undefined ? VIEW_DAYS.default : Number(req.query.days);
    if (!Number.isInteger(days) || days < VIEW_DAYS.min || days > VIEW_DAYS.max) throw fail(422, `Escolha um período de ${VIEW_DAYS.min} a ${VIEW_DAYS.max} dias.`);
    const connected = connection?.status === 'connected';
    const head = {
      athlete: { id: athlete.id, name: athlete.name }, own, connected, status: connection?.status || 'disconnected', shared,
      lastSyncAt: shared ? connection?.last_sync_at || null : null,
      historyFrom: shared ? dateString(connection?.history_from) : null, historyTo: shared ? dateString(connection?.history_to) : null,
      sportSettings: shared && Array.isArray(connection?.sport_settings) ? connection.sport_settings : [],
      // Lets the coach tell "not granted" and "sync failing" apart from "no data in the period".
      parts: shared && connected ? grantedParts(connection.scopes) : null,
      syncError: shared && connected && connection?.last_error_code ? true : false,
    };
    if (!shared) return res.json({ ...head, days: [], summary: null, baselineSuggestion: null, canApplyBaseline: false });
    const today = todayBR(now()), from = shiftDay(today, -(days - 1));
    const [wellness, loads] = await Promise.all([
      pool.query(`SELECT * FROM intervals_wellness WHERE athlete_id=$1 AND day>=$2 AND day<=$3`, [athlete.id, from, today]),
      pool.query(`SELECT performed_on,training_load FROM intervals_activities WHERE athlete_id=$1 AND performed_on>=$2 AND performed_on<=$3`, [athlete.id, from, today]),
    ]);
    const byDay = new Map(wellness.rows.map(row => [dateString(row.day), row]));
    const loadByDay = new Map();
    for (const row of loads.rows) {
      const day = dateString(row.performed_on), entry = loadByDay.get(day) || { load: 0, count: 0, unknown: 0 };
      entry.count++;
      if (row.training_load === null) entry.unknown++; else entry.load += Number(row.training_load);
      loadByDay.set(day, entry);
    }
    const series = [];
    for (let date = from; date <= today; date = shiftDay(date, 1)) {
      const w = byDay.get(date), l = loadByDay.get(date);
      const ctl = number(w?.ctl ?? null), atl = number(w?.atl ?? null);
      series.push({
        date, ctl: round(ctl), atl: round(atl), form: ctl !== null && atl !== null ? round(ctl - atl) : null,
        rampRate: round(number(w?.ramp_rate ?? null)),
        load: l ? round(l.load, 0) : connection?.history_from && date >= dateString(connection.history_from) ? 0 : null,
        activityCount: l?.count || 0, activitiesWithoutLoad: l?.unknown || 0,
        hrv: round(number(w?.hrv ?? null)), restingHR: round(number(w?.resting_hr ?? null), 0),
        sleepHours: w?.sleep_secs == null ? null : round(Number(w.sleep_secs) / 3600, 2), sleepScore: round(number(w?.sleep_score ?? null), 0),
        readiness: round(number(w?.readiness ?? null), 0), weight: round(number(w?.weight ?? null)),
      });
    }
    const latestLoad = [...series].reverse().find(d => d.ctl !== null);
    const lastDays = n => series.slice(-n);
    const summary = {
      latest: latestLoad ? { date: latestLoad.date, ctl: latestLoad.ctl, atl: latestLoad.atl, form: latestLoad.form, rampRate: latestLoad.rampRate } : null,
      hrv7: round(mean(lastDays(7).map(d => d.hrv))), hrv60: round(mean(lastDays(60).map(d => d.hrv))),
      restingHR7: round(mean(lastDays(7).map(d => d.restingHR)), 0), restingHR60: round(mean(lastDays(60).map(d => d.restingHR)), 0),
      sleep7: round(mean(lastDays(7).map(d => d.sleepHours)), 2),
      load7: lastDays(7).reduce((sum, d) => sum + (d.load || 0), 0), load28: lastDays(28).reduce((sum, d) => sum + (d.load || 0), 0),
    };
    const canManage = req.user.role === 'coach' || !athlete.coach_id;
    const baseline = object(athlete.profile?.trainingBaseline) ? athlete.profile.trainingBaseline : null;
    res.json({ ...head, from, to: today, days: series, summary, currentBaseline: baseline, baselineSuggestion: await baselineSuggestion(athlete.id, today), canApplyBaseline: canManage });
  }));

  app.post('/api/athletes/:id/intervals/baseline', authenticated, csrf, limit('intervals-baseline', 30), asyncRoute(async (req, res) => {
    const athlete = await v2.authorizeAthlete(req, req.params.id, { write: true });
    const own = req.user.id === athlete.id;
    const connection = await connectionOf(athlete.id);
    if (!own && connection?.share_with_coach !== true) throw fail(403, 'O atleta não compartilhou o histórico do intervals.icu.');
    const date = req.body?.date;
    if (!validIsoDate(date) || date >= todayBR(now())) throw fail(422, 'Escolha um dia anterior a hoje com CTL e ATL importados.');
    const row = (await pool.query('SELECT ctl,atl FROM intervals_wellness WHERE athlete_id=$1 AND day=$2', [athlete.id, date])).rows[0];
    const ctl = number(row?.ctl ?? null), atl = number(row?.atl ?? null);
    if (ctl === null || atl === null || ctl > 500 || atl > 500) throw fail(422, 'Não há CTL e ATL válidos do intervals.icu nesta data.');
    const baseline = { date, ctl: round(ctl, 2), atl: round(atl, 2), source: NAME };
    await v2.mergeProfile(athlete.id, { trainingBaseline: baseline });
    res.json({ baseline });
  }));

  return { importHistory, status, jobs };
}
