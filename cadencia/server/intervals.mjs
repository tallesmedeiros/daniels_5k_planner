import { randomToken, digest } from './security.mjs';
import { encryptToken, decryptToken } from './strava-client.mjs';
import { hasScope, isIntervalsEnabled, parseScopes } from './intervals-client.mjs';
import { mapHistory, mapSportSettings, validIsoDate, WELLNESS_COLUMNS } from './intervals-mapping.mjs';

/**
 * intervals.icu history: each athlete connects their own account and imports
 * daily load and wellness (CTL, ATL, ramp rate, HRV, resting HR, sleep...)
 * plus a summary of each activity. The rows are reference history computed by
 * intervals.icu; they do not enter the Cadencia activity diary. The coach sees
 * them only with the athlete's explicit, revocable consent.
 *
 * The connection is always the athlete's own OAuth grant: Cadencia never asks
 * for a personal API key. Data is imported and kept here, so the coach's views
 * never call intervals.icu live; each import spends a few requests of the
 * per-user daily allowance of OAuth apps (about 100), counted in DAILY_CALLS.
 */
export const HISTORY_MONTHS = [1, 3, 6, 12, 24];
const DEFAULT_MONTHS = 12;
const INCREMENTAL_OVERLAP_DAYS = 14;
const VIEW_DAYS = { min: 14, max: 730, default: 180 };
const DAY_MS = 86_400_000;
const NAME = 'intervals.icu';
/** Requests Cadencia allows itself per athlete and day, below the ~100 intervals.icu grants OAuth apps. */
export const DAILY_CALLS = 60;

const fail = (status, message) => Object.assign(Error(message), { status });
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

  async function status(athleteId) {
    const row = await connectionOf(athleteId);
    const [wellness, activities] = await Promise.all([
      pool.query('SELECT COUNT(*) AS count FROM intervals_wellness WHERE athlete_id=$1', [athleteId]),
      pool.query('SELECT COUNT(*) AS count FROM intervals_activities WHERE athlete_id=$1', [athleteId]),
    ]);
    const today = todayBR(now());
    return {
      provider: 'intervals', name: NAME, available: isIntervalsEnabled(config),
      connected: row?.status === 'connected', status: row?.status || 'disconnected',
      scopes: parseScopes(row?.scopes) ?? null,
      sportSettings: Array.isArray(row?.sport_settings) ? row.sport_settings : [],
      settingsSyncedAt: row?.settings_synced_at || null,
      requestsToday: dateString(row?.api_day) === today ? Number(row.api_calls) : 0, dailyRequests: DAILY_CALLS,
      shareWithCoach: row?.share_with_coach === true,
      historyFrom: dateString(row?.history_from), historyTo: dateString(row?.history_to),
      lastSyncAt: row?.last_sync_at || null, lastError: row?.last_error || null,
      counts: { wellnessDays: Number(wellness.rows[0].count), activities: Number(activities.rows[0].count) },
      historyMonths: HISTORY_MONTHS, defaultMonths: DEFAULT_MONTHS,
    };
  }

  async function deleteHistory(db, athleteId) {
    await db.query('DELETE FROM intervals_wellness WHERE athlete_id=$1', [athleteId]);
    await db.query('DELETE FROM intervals_activities WHERE athlete_id=$1', [athleteId]);
  }

  /** Saves a verified credential. A different intervals.icu account replaces the old history. */
  async function saveConnection(athleteId, { externalId, secret, scopes, shareWithCoach }, db) {
    await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE', [athleteId]);
    const owner = (await db.query('SELECT athlete_id FROM intervals_connections WHERE external_athlete_id=$1', [externalId])).rows[0];
    if (owner && owner.athlete_id !== athleteId) throw fail(409, 'Esta conta do intervals.icu já está conectada a outro atleta do Cadencia.');
    const existing = await connectionOf(athleteId, db, true);
    if (existing?.status === 'connected') throw fail(409, 'O intervals.icu já está conectado. Desconecte antes de trocar de conta.');
    if (existing && existing.external_athlete_id !== externalId) {
      await deleteHistory(db, athleteId);
      await db.query('UPDATE intervals_connections SET sport_settings=NULL,settings_synced_at=NULL WHERE athlete_id=$1', [athleteId]);
    }
    const values = [externalId, encryptToken(secret, key()), scopes ? scopes.join(',') : null, shareWithCoach, now(), athleteId];
    if (existing) {
      await db.query(`UPDATE intervals_connections SET external_athlete_id=$1,auth_kind='oauth',credential=$2,scopes=$3,share_with_coach=$4,connected_at=$5,
        status='connected',generation=generation+1,last_error=NULL WHERE athlete_id=$6`, values);
    } else {
      await db.query(`INSERT INTO intervals_connections(external_athlete_id,auth_kind,credential,scopes,share_with_coach,connected_at,status,athlete_id)
        VALUES($1,'oauth',$2,$3,$4,$5,'connected',$6)`, values);
    }
  }

  async function upsertWellness(db, athleteId, row, importedAt) {
    const columns = ['athlete_id', 'day', ...WELLNESS_COLUMNS, 'imported_at'];
    const values = [athleteId, row.day, ...WELLNESS_COLUMNS.map(c => row[c]), importedAt];
    const placeholders = columns.map((_, i) => '$' + (i + 1)).join(',');
    const updates = [...WELLNESS_COLUMNS, 'imported_at'].map(c => `${c}=EXCLUDED.${c}`).join(',');
    await db.query(`INSERT INTO intervals_wellness(${columns.join(',')}) VALUES(${placeholders}) ON CONFLICT (athlete_id,day) DO UPDATE SET ${updates}`, values);
  }
  const ACTIVITY_COLUMNS = ['performed_on', 'started_at', 'type', 'name', 'moving_time', 'elapsed_time', 'distance', 'training_load', 'intensity', 'average_hr', 'trimp', 'session_rpe', 'origin'];
  async function upsertActivity(db, athleteId, row, importedAt) {
    const columns = ['athlete_id', 'external_id', ...ACTIVITY_COLUMNS, 'imported_at'];
    const values = [athleteId, row.external_id, ...ACTIVITY_COLUMNS.map(c => row[c]), importedAt];
    const placeholders = columns.map((_, i) => '$' + (i + 1)).join(',');
    const updates = [...ACTIVITY_COLUMNS, 'imported_at'].map(c => `${c}=EXCLUDED.${c}`).join(',');
    await db.query(`INSERT INTO intervals_activities(${columns.join(',')}) VALUES(${placeholders}) ON CONFLICT (athlete_id,external_id) DO UPDATE SET ${updates}`, values);
  }

  /**
   * Imports [from, to]. Activities deleted in intervals.icu inside the window
   * are removed here too, so a re-import mirrors the source for that period.
   */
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
    if (!rows.length) throw fail(429, 'O limite diário de importações do intervals.icu foi atingido. Tente novamente amanhã.');
  }

  async function importHistory(athleteId, { from, to }) {
    const connection = await connectionOf(athleteId);
    if (connection?.status !== 'connected') throw fail(409, 'Conecte o intervals.icu antes de importar o histórico.');
    let auth;
    try { auth = { kind: 'oauth', secret: decryptToken(connection.credential, key()) }; }
    catch { throw fail(409, 'A credencial do intervals.icu não pôde ser lida. Conecte a conta novamente.'); }
    // Settings are read only when the athlete granted SETTINGS:READ (or the grant did not list scopes).
    const granted = parseScopes(connection.scopes);
    const readSettings = !granted || hasScope(granted, 'SETTINGS:READ');
    await reserveCalls(athleteId, readSettings ? 3 : 2);
    let history, settings = null;
    try {
      const wellness = await client.wellness(auth, from, to);
      const activities = await client.activities(auth, from, to);
      history = mapHistory({ wellness, activities }, { from, to });
      if (readSettings) {
        try { settings = mapSportSettings(await client.sportSettings(auth)); }
        catch (error) { if (error.status === 401) throw error; settings = null; } // optional: a refusal keeps the history
      }
    } catch (error) {
      await pool.query(`UPDATE intervals_connections SET last_error=$1${error.reauthorize ? ",status='reauthorize',credential=NULL" : ''} WHERE athlete_id=$2 AND generation=$3`,
        [String(error.message).slice(0, 300), athleteId, connection.generation]);
      throw error;
    }
    return transaction(async db => {
      const current = await connectionOf(athleteId, db, true);
      if (current?.status !== 'connected' || current.generation !== connection.generation) throw fail(409, 'A conexão mudou durante a importação. Tente novamente.');
      const importedAt = now();
      const kept = history.activities.map(row => row.external_id);
      const stale = (await db.query('SELECT external_id FROM intervals_activities WHERE athlete_id=$1 AND performed_on>=$2 AND performed_on<=$3', [athleteId, from, to])).rows
        .filter(row => !kept.includes(row.external_id));
      for (const row of stale) await db.query('DELETE FROM intervals_activities WHERE athlete_id=$1 AND external_id=$2', [athleteId, row.external_id]);
      for (const row of history.wellness) await upsertWellness(db, athleteId, row, importedAt);
      for (const row of history.activities) await upsertActivity(db, athleteId, row, importedAt);
      const oldFrom = dateString(current.history_from), oldTo = dateString(current.history_to);
      await db.query('UPDATE intervals_connections SET history_from=$1,history_to=$2,last_sync_at=$3,last_error=NULL WHERE athlete_id=$4', [
        oldFrom && oldFrom < from ? oldFrom : from, oldTo && oldTo > to ? oldTo : to, importedAt, athleteId,
      ]);
      if (settings) await db.query('UPDATE intervals_connections SET sport_settings=$1,settings_synced_at=$2 WHERE athlete_id=$3', [JSON.stringify(settings), importedAt, athleteId]);
      return { from, to, wellnessDays: history.wellness.length, activities: history.activities.length, removed: stale.length };
    });
  }

  const windowFor = monthsBack => {
    const to = todayBR(now());
    return { from: shiftMonths(to, monthsBack), to };
  };
  /** Imports after connecting. The connection stays even if this first import fails. */
  async function firstImport(athleteId, monthsBack) {
    try {
      return { imported: await importHistory(athleteId, windowFor(monthsBack)), importError: null };
    } catch (error) {
      return { imported: null, importError: error.message };
    }
  }

  // ---- Athlete: connection management -------------------------------------
  const base = '/api/integrations/intervals';

  app.get(base, authenticated, athleteOnly, asyncRoute(async (req, res) => res.json(await status(req.user.id))));

  app.post(base + '/connect', authenticated, athleteOnly, csrf, limit('intervals-connect', 15), asyncRoute(async (req, res) => {
    if (!isIntervalsEnabled(config)) throw fail(503, 'A autorização pelo intervals.icu ainda não foi configurada nesta instalação.');
    const { shareWithCoach, months: monthsBack } = consentBody(req.body);
    const state = randomToken();
    await transaction(async db => {
      await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE', [req.user.id]);
      if ((await connectionOf(req.user.id, db))?.status === 'connected') throw fail(409, 'O intervals.icu já está conectado. Desconecte antes de trocar de conta.');
      await db.query('DELETE FROM intervals_oauth_states WHERE athlete_id=$1 OR expires_at<$2', [req.user.id, now()]);
      await db.query('INSERT INTO intervals_oauth_states(state_hash,athlete_id,session_hash,expires_at,share_with_coach,history_months) VALUES($1,$2,$3,$4,$5,$6)', [
        digest(state), req.user.id, req.session.token_hash, new Date(now().valueOf() + 10 * 60_000), shareWithCoach, monthsBack,
      ]);
    });
    res.json({ authorizationUrl: client.authorizationUrl(state) });
  }));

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
    if (!isIntervalsEnabled(config) || typeof req.query.code !== 'string' || !req.query.code) { await forget(); return res.redirect(303, destination('error')); }
    try {
      const token = await client.exchange(req.query.code);
      const auth = { kind: 'oauth', secret: token.accessToken };
      const externalId = token.athleteId || (await client.athlete(auth)).id;
      await transaction(async db => {
        const claim = (await db.query('DELETE FROM intervals_oauth_states WHERE state_hash=$1 AND processing=TRUE RETURNING state_hash', [state.state_hash])).rows[0];
        if (!claim) throw fail(409, 'A autorização foi cancelada.');
        await saveConnection(req.user.id, { externalId, secret: token.accessToken, scopes: token.scopes, shareWithCoach: state.share_with_coach }, db);
      });
    } catch {
      await forget().catch(() => {});
      return res.redirect(303, destination('error'));
    }
    const { importError } = await firstImport(req.user.id, state.history_months);
    res.redirect(303, destination(importError ? 'import_pending' : 'connected'));
  }));

  app.post(base + '/sync', authenticated, athleteOnly, csrf, limit('intervals-sync', 20), asyncRoute(async (req, res) => {
    const connection = await connectionOf(req.user.id);
    if (connection?.status !== 'connected') throw fail(409, 'Conecte o intervals.icu antes de importar o histórico.');
    let window;
    if (req.body?.months !== undefined) window = windowFor(months(req.body.months));
    else {
      const to = todayBR(now()), last = dateString(connection.history_to);
      window = { from: last ? shiftDay(last < to ? last : to, -INCREMENTAL_OVERLAP_DAYS) : windowFor(DEFAULT_MONTHS).from, to };
    }
    const imported = await importHistory(req.user.id, window);
    res.json({ ...(await status(req.user.id)), imported });
  }));

  app.patch(base, authenticated, athleteOnly, csrf, limit('intervals-consent', 30), asyncRoute(async (req, res) => {
    if (!object(req.body) || typeof req.body.shareWithCoach !== 'boolean') throw fail(422, 'Informe se autoriza compartilhar o histórico com seu treinador.');
    const updated = await pool.query('UPDATE intervals_connections SET share_with_coach=$1 WHERE athlete_id=$2 RETURNING athlete_id', [req.body.shareWithCoach, req.user.id]);
    if (!updated.rows.length) throw fail(409, 'Conecte o intervals.icu antes de escolher o compartilhamento.');
    res.json(await status(req.user.id));
  }));

  app.delete(base, authenticated, athleteOnly, csrf, limit('intervals-disconnect', 15), asyncRoute(async (req, res) => {
    const revoked = await transaction(async db => {
      await db.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE', [req.user.id]);
      await db.query('DELETE FROM intervals_oauth_states WHERE athlete_id=$1', [req.user.id]);
      const connection = await connectionOf(req.user.id, db, true);
      await deleteHistory(db, req.user.id);
      if (!connection) return null;
      await db.query(`UPDATE intervals_connections SET status='disconnected',credential=NULL,external_athlete_id=NULL,auth_kind=NULL,scopes=NULL,sport_settings=NULL,settings_synced_at=NULL,share_with_coach=FALSE,
        generation=generation+1,history_from=NULL,history_to=NULL,last_sync_at=NULL,last_error=NULL WHERE athlete_id=$1`, [req.user.id]);
      return connection.auth_kind === 'oauth' && connection.credential ? connection.credential : null;
    });
    // Best effort: the local credential and history are already gone.
    let remoteRevoked = null;
    if (revoked) {
      try { await client.disconnect({ kind: 'oauth', secret: decryptToken(revoked, key()) }); remoteRevoked = true; }
      catch { remoteRevoked = false; }
    }
    res.json({
      ok: true, remoteRevoked,
      message: 'intervals.icu desconectado. O histórico importado foi removido do Cadencia.' +
        (remoteRevoked === false ? ' Não foi possível confirmar a revogação no intervals.icu; revise os aplicativos autorizados na sua conta de lá.' : ''),
    });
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

  return { importHistory, status };
}
