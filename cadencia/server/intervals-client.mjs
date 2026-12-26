/**
 * intervals.icu API client: read-only access to one athlete's wellness and
 * activity history.
 *
 * Confirmed against the intervals.icu OpenAPI description (v1):
 * - auth: HTTP Basic with user "API_KEY" and the athlete's personal key, or
 *   HTTP Bearer with an OAuth access token;
 * - GET  /api/v1/athlete/{id}             athlete (id "0" = the authenticated one);
 * - GET  /api/v1/athlete/{id}/wellness    ?oldest&newest (local ISO dates, inclusive);
 * - GET  /api/v1/athlete/{id}/activities  ?oldest (required)&newest;
 * - DELETE /api/v1/disconnect-app         revokes the app's OAuth grant.
 *
 * The OAuth authorize and token URLs below follow the intervals.icu OAuth
 * announcement and must be confirmed when the app is registered there.
 */
export const INTERVALS_ORIGIN = 'https://intervals.icu';
export const INTERVALS_AUTHORIZE_URL = INTERVALS_ORIGIN + '/oauth/authorize';
export const INTERVALS_TOKEN_URL = INTERVALS_ORIGIN + '/api/oauth/token';
export const INTERVALS_SCOPES = 'ACTIVITY:READ,WELLNESS:READ';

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

/** OAuth needs a registered app; the personal key mode needs only the switch. */
export function intervalsModes(config) {
  const c = config?.intervals || {};
  const base = c.enabled === true && keyValid(c.tokenKey);
  return {
    oauth: base && text(c.clientId, 256) && text(c.clientSecret, 1024),
    apiKey: base && c.allowApiKey === true,
  };
}
export const isIntervalsEnabled = config => {
  const modes = intervalsModes(config);
  return modes.oauth || modes.apiKey;
};

function authorization(auth) {
  if (!object(auth) || typeof auth.secret !== 'string' || !SECRET.test(auth.secret)) throw fail(422, 'Credencial do intervals.icu inválida.');
  if (auth.kind === 'oauth') return 'Bearer ' + auth.secret;
  if (auth.kind === 'api_key') return 'Basic ' + Buffer.from('API_KEY:' + auth.secret).toString('base64');
  throw fail(422, 'Tipo de credencial do intervals.icu inválido.');
}

function range(oldest, newest) {
  if (!ISO_DATE.test(oldest) || !ISO_DATE.test(newest) || oldest > newest) throw fail(422, 'Período de importação inválido.');
  return new URLSearchParams({ oldest, newest });
}

export function createIntervalsClient({ config, fetchImpl = globalThis.fetch }) {
  const c = config.intervals || {};
  const callback = config.origin + '/api/integrations/intervals/callback';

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

    /** Exchanges the code; returns the token and, when present, the athlete id. */
    async exchange(code) {
      if (typeof code !== 'string' || !code || code.length > 2048) throw fail(422, 'Código de autorização do intervals.icu inválido.');
      const token = await request(INTERVALS_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, code, redirect_uri: callback, grant_type: 'authorization_code' }).toString(),
      });
      if (!object(token) || typeof token.access_token !== 'string' || !SECRET.test(token.access_token)) throw fail(502, 'O intervals.icu retornou uma autorização incompleta.');
      if (token.token_type !== undefined && String(token.token_type).toLowerCase() !== 'bearer') throw fail(502, 'O intervals.icu retornou um tipo de autorização inesperado.');
      const granted = typeof token.scope === 'string' ? token.scope.split(/[\s,]+/).map(s => s.toUpperCase()) : null;
      if (granted && !['ACTIVITY:READ', 'WELLNESS:READ'].every(scope => granted.includes(scope) || granted.includes(scope.replace(':READ', ':WRITE'))))
        throw fail(403, 'A autorização do intervals.icu não incluiu atividades e bem-estar.');
      let athleteId = null;
      try { athleteId = intervalsAthleteId(token.athlete?.id); } catch { athleteId = null; }
      return { accessToken: token.access_token, athleteId };
    },

    async athlete(auth, id = '0') {
      const data = await get(auth, '/athlete/' + (id === '0' ? '0' : intervalsAthleteId(id)));
      if (!object(data)) throw fail(502, 'O intervals.icu retornou um atleta inválido.');
      return { id: intervalsAthleteId(data.id) };
    },

    async wellness(auth, id, oldest, newest) {
      return list(auth, '/athlete/' + intervalsAthleteId(id) + '/wellness', range(oldest, newest), 'bem-estar');
    },
    async activities(auth, id, oldest, newest) {
      return list(auth, '/athlete/' + intervalsAthleteId(id) + '/activities', range(oldest, newest), 'atividades');
    },
    async disconnect(auth) {
      return request(API + '/disconnect-app', { method: 'DELETE', headers: { Authorization: authorization(auth), Accept: 'application/json' } });
    },
  };
}
