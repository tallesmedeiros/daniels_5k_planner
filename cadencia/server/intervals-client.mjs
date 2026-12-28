/**
 * intervals.icu API client: read-only access to one athlete's wellness,
 * activities and sport settings, always through the athlete's own OAuth grant.
 * Cadencia is a multi-user app, so it never asks for an athlete's personal API key.
 *
 * OAuth (registered app, intervals.icu/oauth/apply):
 * - the athlete authorizes at /oauth/authorize with client_id, redirect_uri, scope and state;
 * - the server exchanges the code within 2 minutes: POST /api/oauth/token with
 *   client_id, client_secret and code;
 * - there is no refresh token: the access token is valid until the athlete
 *   revokes it, and a 401 means "connect again".
 *
 * API (Authorization: Bearer <token>; athlete "0" = the token's owner):
 * - GET /api/v1/athlete/0                  athlete id;
 * - GET /api/v1/athlete/0/wellness         ?oldest&newest (local ISO dates, inclusive);
 * - GET /api/v1/athlete/0/activities       ?oldest&newest;
 * - GET /api/v1/athlete/0/sport-settings   thresholds per sport (SETTINGS:READ);
 * - DELETE /api/v1/disconnect-app          revokes the app's grant.
 */
export const INTERVALS_ORIGIN = 'https://intervals.icu';
export const INTERVALS_AUTHORIZE_URL = INTERVALS_ORIGIN + '/oauth/authorize';
export const INTERVALS_TOKEN_URL = INTERVALS_ORIGIN + '/api/oauth/token';
/** Read-only scopes. Each area appears once; WRITE would imply READ, and Cadencia never writes. */
export const INTERVALS_SCOPES = 'ACTIVITY:READ,WELLNESS:READ,SETTINGS:READ';
export const REQUIRED_SCOPES = ['ACTIVITY:READ', 'WELLNESS:READ'];

const API = INTERVALS_ORIGIN + '/api/v1';
const MAX_RESPONSE_CHARS = 30_000_000;
const TIMEOUT_MS = 20_000;

const fail = (status, message, extra = {}) => Object.assign(Error(message), { status, ...extra });
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const SECRET = /^[A-Za-z0-9._~+/=-]{8,4096}$/;

/** intervals.icu athlete ids look like "i12345"; older ones may be numeric. */
export function intervalsAthleteId(value) {
  const id = typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value) : value;
  if (typeof id === 'string' && /^i?[1-9][0-9]{0,19}$/.test(id)) return id;
  throw fail(422, 'Identificador do atleta no intervals.icu inválido.');
}

const keyValid = value => typeof value === 'string' && /^[a-fA-F0-9]{64}$/.test(value);
const text = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max && !/[\r\n]/.test(value);

/** The integration needs the switch, the token encryption key and the registered app's credentials. */
export function isIntervalsEnabled(config) {
  const c = config?.intervals || {};
  return c.enabled === true && keyValid(c.tokenKey) && text(c.clientId, 256) && text(c.clientSecret, 1024);
}

/** Scopes as granted ("ACTIVITY:READ,WELLNESS:READ" or space-separated), normalized; null when unknown. */
export function parseScopes(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  return [...new Set(value.split(/[\s,]+/).filter(Boolean).map(scope => scope.toUpperCase()))].filter(scope => /^[A-Z_]{2,32}:(READ|WRITE)$/.test(scope));
}
/** WRITE on an area implies READ. */
export const hasScope = (granted, scope) => granted.includes(scope) || granted.includes(scope.replace(':READ', ':WRITE'));

function authorization(auth) {
  if (!object(auth) || auth.kind !== 'oauth' || typeof auth.secret !== 'string' || !SECRET.test(auth.secret)) throw fail(422, 'Credencial do intervals.icu inválida.');
  return 'Bearer ' + auth.secret;
}

function range(oldest, newest) {
  if (!ISO_DATE.test(oldest) || !ISO_DATE.test(newest) || oldest > newest) throw fail(422, 'Período de importação inválido.');
  return new URLSearchParams({ oldest, newest });
}

/** The redirect URI to register in the intervals.icu app, exactly as Cadencia sends it. */
export const intervalsCallbackUrl = config => config.origin + '/api/integrations/intervals/callback';

export function createIntervalsClient({ config, fetchImpl = globalThis.fetch }) {
  const c = config.intervals || {};
  const callback = intervalsCallbackUrl(config);

  async function request(url, init = {}) {
    let response;
    try {
      response = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw fail(503, 'O intervals.icu está temporariamente indisponível. Tente novamente em alguns minutos.');
    }
    if (!response.ok) {
      if (response.status === 401) throw fail(401, 'A autorização do intervals.icu foi recusada ou revogada. Conecte a conta novamente.', { reauthorize: true });
      if (response.status === 403) throw fail(403, 'A autorização do intervals.icu não inclui os dados solicitados.', { reauthorize: true });
      if (response.status === 404) throw fail(404, 'O recurso não foi encontrado no intervals.icu.');
      if (response.status === 429) throw fail(429, 'O limite de acesso ao intervals.icu foi atingido. Tente novamente mais tarde.');
      if (response.status >= 500) throw fail(503, 'O intervals.icu está temporariamente indisponível. Tente novamente em alguns minutos.');
      throw fail(502, 'O intervals.icu não aceitou a solicitação.');
    }
    if (response.status === 204) return null;
    let body;
    try { body = await response.text(); } catch { throw fail(502, 'Resposta incompleta do intervals.icu.'); }
    if (!body) return null;
    if (body.length > MAX_RESPONSE_CHARS) throw fail(502, 'A resposta do intervals.icu excede o limite permitido.');
    try { return JSON.parse(body); } catch { throw fail(502, 'Resposta inválida do intervals.icu.'); }
  }

  const get = (auth, path, query) =>
    request(API + path + (query ? '?' + query : ''), { headers: { Authorization: authorization(auth), Accept: 'application/json' } });

  async function list(auth, path, query, label) {
    const data = await get(auth, path, query);
    if (data === null) return [];
    if (!Array.isArray(data) || data.length > 20_000) throw fail(502, `O intervals.icu retornou uma lista de ${label} inválida.`);
    return data;
  }

  return {
    authorizationUrl(state) {
      return INTERVALS_AUTHORIZE_URL + '?' + new URLSearchParams({
        client_id: c.clientId, redirect_uri: callback, scope: INTERVALS_SCOPES, response_type: 'code', state,
      });
    },

    /**
     * Exchanges the code (valid for 2 minutes) for the access token. Returns the
     * token, the athlete id when the response carries it, and the scopes the
     * athlete actually granted (null when the response does not say).
     */
    async exchange(code) {
      if (typeof code !== 'string' || !code || code.length > 2048) throw fail(422, 'Código de autorização do intervals.icu inválido.');
      const token = await request(INTERVALS_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, code }).toString(),
      });
      if (!object(token) || typeof token.access_token !== 'string' || !SECRET.test(token.access_token)) throw fail(502, 'O intervals.icu retornou uma autorização incompleta.');
      if (token.token_type !== undefined && String(token.token_type).toLowerCase() !== 'bearer') throw fail(502, 'O intervals.icu retornou um tipo de autorização inesperado.');
      const scopes = parseScopes(token.scope);
      if (scopes && !REQUIRED_SCOPES.every(scope => hasScope(scopes, scope)))
        throw fail(403, 'A autorização do intervals.icu não incluiu atividades e bem-estar.');
      let athleteId = null;
      try { athleteId = intervalsAthleteId(token.athlete?.id); } catch { athleteId = null; }
      return { accessToken: token.access_token, athleteId, scopes };
    },

    /** The token's owner ("athlete 0"). */
    async athlete(auth) {
      const data = await get(auth, '/athlete/0');
      if (!object(data)) throw fail(502, 'O intervals.icu retornou um atleta inválido.');
      return { id: intervalsAthleteId(data.id) };
    },

    async wellness(auth, oldest, newest) {
      return list(auth, '/athlete/0/wellness', range(oldest, newest), 'bem-estar');
    },
    async activities(auth, oldest, newest) {
      return list(auth, '/athlete/0/activities', range(oldest, newest), 'atividades');
    },
    /** Thresholds per sport (FTP, threshold HR and pace, max HR). Needs SETTINGS:READ. */
    async sportSettings(auth) {
      return list(auth, '/athlete/0/sport-settings', null, 'configurações de esporte');
    },
    async disconnect(auth) {
      return request(API + '/disconnect-app', { method: 'DELETE', headers: { Authorization: authorization(auth), Accept: 'application/json' } });
    },
  };
}
