/**
 * intervals.icu API client: read-only access to one athlete's wellness,
 * activities and sport settings, always through the athlete's own OAuth grant.
 * Cadencia is a multi-user app, so it never asks for an athlete's personal API key.
 *
 * OAuth (registered app, intervals.icu/oauth/apply; forum topic 2759):
 * - the athlete authorizes at /oauth/authorize with client_id, redirect_uri,
 *   scope, state and a PKCE S256 code_challenge;
 * - the server exchanges the code within 2 minutes: POST /api/oauth/token with
 *   client_id, client_secret, code, code_verifier and the same redirect_uri
 *   (required for an unregistered localhost redirect, optional otherwise);
 * - the response carries the token, the granted scopes and the athlete's id and
 *   name. There is no refresh token: the token is valid until the athlete
 *   revokes it, and a 401/403 means "connect again".
 *
 * API (Authorization: Bearer <token>; athlete "0" = the token's owner):
 * - GET /api/v1/athlete/0                  athlete id (fallback when the token response lacks it);
 * - GET /api/v1/athlete/0/wellness         ?oldest&newest (local ISO dates, inclusive)   WELLNESS:READ;
 * - GET /api/v1/athlete/0/activities       ?oldest&newest                               ACTIVITY:READ;
 * - GET /api/v1/athlete/0/sport-settings   thresholds per sport                          SETTINGS:READ;
 * - DELETE /api/v1/disconnect-app          revokes the grant and stops webhooks.
 *
 * Extension point: writing planned workouts would need CALENDAR:WRITE, which
 * v1 deliberately does not request (see INTERVALS_SCOPES).
 */
import { createHash, randomBytes } from 'node:crypto';

export const INTERVALS_ORIGIN = 'https://intervals.icu';
export const INTERVALS_AUTHORIZE_URL = INTERVALS_ORIGIN + '/oauth/authorize';
export const INTERVALS_TOKEN_URL = INTERVALS_ORIGIN + '/api/oauth/token';
/** Read-only scopes, in this order. WRITE would imply READ; Cadencia v1 never writes. */
export const INTERVALS_SCOPES = 'ACTIVITY:READ,WELLNESS:READ,SETTINGS:READ';
/** Which grant each imported part needs. */
export const PART_SCOPES = { activities: 'ACTIVITY:READ', wellness: 'WELLNESS:READ', settings: 'SETTINGS:READ' };
export const CALLBACK_PATH = '/api/integrations/intervals/callback';
const USER_AGENT = 'Cadencia-intervals-integration/1.0';

const API = INTERVALS_ORIGIN + '/api/v1';
const MAX_RESPONSE_CHARS = 30_000_000;
const TIMEOUT_MS = 20_000;
/** Read requests are retried at most this many times, and only for transient failures. */
const READ_RETRIES = 2;
/** A Retry-After longer than this is not waited for in-process: the job is rescheduled instead. */
const MAX_INLINE_WAIT_MS = 30_000;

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

/** The redirect URI sent on the authorize URL and in the code exchange. */
export function intervalsRedirectUri(config) {
  return config?.intervals?.redirectUri || (config?.origin || '') + CALLBACK_PATH;
}

/**
 * Why the integration cannot run, in words for administrators; null when it can.
 * Production requires an exact HTTPS redirect URI (no wildcards); development
 * may use http://localhost or http://127.0.0.1.
 */
export function intervalsConfigProblem(config) {
  const c = config?.intervals || {};
  if (c.enabled !== true) return 'INTERVALS_ENABLED não está ligado.';
  if (!keyValid(c.tokenKey)) return 'INTERVALS_TOKEN_KEY ausente ou inválida (64 caracteres hexadecimais).';
  if (!text(c.clientId, 256) || !text(c.clientSecret, 1024)) return 'INTERVALS_CLIENT_ID e INTERVALS_CLIENT_SECRET são obrigatórios.';
  let url;
  try { url = new URL(intervalsRedirectUri(config)); } catch { return 'INTERVALS_REDIRECT_URI inválida.'; }
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  if (url.username || url.password || url.hash || url.href.includes('*')) return 'INTERVALS_REDIRECT_URI deve ser um endereço exato, sem curingas.';
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local && !config.production))
    return 'INTERVALS_REDIRECT_URI deve usar HTTPS (http://localhost só em desenvolvimento).';
  if (url.pathname !== CALLBACK_PATH) return `INTERVALS_REDIRECT_URI deve terminar em ${CALLBACK_PATH}.`;
  return null;
}

/** The integration needs the switch, the token key, the registered app's credentials and a valid redirect URI. */
export const isIntervalsEnabled = config => intervalsConfigProblem(config) === null;

/** Scopes as granted ("ACTIVITY:READ,WELLNESS:READ" or space-separated), normalized; null when unknown. */
export function parseScopes(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  return [...new Set(value.split(/[\s,]+/).filter(Boolean).map(scope => scope.toUpperCase()))].filter(scope => /^[A-Z_]{2,32}:(READ|WRITE)$/.test(scope));
}
/** WRITE on an area implies READ. */
export const hasScope = (granted, scope) => granted.includes(scope) || granted.includes(scope.replace(':READ', ':WRITE'));
/**
 * The parts Cadencia may import under a grant. An unknown grant (the token
 * response did not list scopes) is treated as the full v1 request.
 */
export function grantedParts(scopes) {
  const granted = Array.isArray(scopes) ? scopes : parseScopes(scopes);
  return Object.fromEntries(Object.entries(PART_SCOPES).map(([part, scope]) => [part, !granted || hasScope(granted, scope)]));
}

/** PKCE (RFC 7636, S256 only): a 43-character verifier and its unpadded base64url SHA-256 challenge. */
export function createPkce() {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: pkceChallenge(verifier) };
}
export const pkceChallenge = verifier => createHash('sha256').update(verifier, 'ascii').digest('base64url');

function authorization(auth) {
  if (!object(auth) || auth.kind !== 'oauth' || typeof auth.secret !== 'string' || !SECRET.test(auth.secret)) throw fail(422, 'Credencial do intervals.icu inválida.');
  return 'Bearer ' + auth.secret;
}

function range(oldest, newest) {
  if (!ISO_DATE.test(oldest) || !ISO_DATE.test(newest) || oldest > newest) throw fail(422, 'Período de importação inválido.');
  return new URLSearchParams({ oldest, newest });
}

/** Seconds or an HTTP date, as Retry-After allows; null when absent or unreadable. */
function retryAfterMs(response, now) {
  const header = response.headers?.get?.('retry-after');
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, date - now()) : null;
}

/**
 * Errors carry a short `code` that is safe to store and show (never a token,
 * code or response body): unauthorized, forbidden, not_found, rate_limited,
 * unavailable, rejected, invalid_response.
 */
export function createIntervalsClient({ config, fetchImpl = globalThis.fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), now = () => Date.now() }) {
  const c = config.intervals || {};

  async function once(url, init) {
    let response;
    try {
      response = await fetchImpl(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw fail(503, 'O intervals.icu está temporariamente indisponível. Tente novamente em alguns minutos.', { code: 'unavailable', transient: true });
    }
    if (!response.ok) {
      if (response.status === 401) throw fail(401, 'A autorização do intervals.icu foi recusada ou revogada. Conecte a conta novamente.', { code: 'unauthorized', reauthorize: true });
      if (response.status === 403) throw fail(403, 'O intervals.icu recusou o acesso com esta autorização. Conecte a conta novamente para revisar as permissões.', { code: 'forbidden', reauthorize: true });
      if (response.status === 404) throw fail(404, 'O recurso não foi encontrado no intervals.icu.', { code: 'not_found' });
      if (response.status === 429) {
        const wait = retryAfterMs(response, now);
        throw fail(429, 'O limite de acesso ao intervals.icu foi atingido. Tente novamente mais tarde.', { code: 'rate_limited', transient: true, retryAt: wait === null ? null : new Date(now() + wait), wait });
      }
      if (response.status >= 500) throw fail(503, 'O intervals.icu está temporariamente indisponível. Tente novamente em alguns minutos.', { code: 'unavailable', transient: true });
      throw fail(502, 'O intervals.icu não aceitou a solicitação.', { code: 'rejected' });
    }
    if (response.status === 204) return null;
    let body;
    try { body = await response.text(); } catch { throw fail(502, 'Resposta incompleta do intervals.icu.', { code: 'invalid_response', transient: true }); }
    if (!body) return null;
    if (body.length > MAX_RESPONSE_CHARS) throw fail(502, 'A resposta do intervals.icu excede o limite permitido.', { code: 'invalid_response' });
    try { return JSON.parse(body); } catch { throw fail(502, 'Resposta inválida do intervals.icu.', { code: 'invalid_response' }); }
  }

  /** Reads are idempotent: transient failures are retried with backoff; 401/403 never are. */
  async function read(url, init) {
    for (let attempt = 0; ; attempt++) {
      try {
        return await once(url, init);
      } catch (error) {
        if (!error.transient || attempt >= READ_RETRIES) throw error;
        const wait = error.wait ?? 1000 * 2 ** attempt;
        if (wait > MAX_INLINE_WAIT_MS) throw error;
        await sleep(wait);
      }
    }
  }

  const headers = auth => ({ Authorization: authorization(auth), Accept: 'application/json', 'User-Agent': USER_AGENT });
  const get = (auth, path, query) => read(API + path + (query ? '?' + query : ''), { headers: headers(auth) });

  async function list(auth, path, query, label) {
    const data = await get(auth, path, query);
    if (data === null) return [];
    if (!Array.isArray(data) || data.length > 20_000) throw fail(502, `O intervals.icu retornou uma lista de ${label} inválida.`, { code: 'invalid_response' });
    return data;
  }

  return {
    /** The consent URL. The redirect URI must be the registered one (or localhost in development). */
    authorizationUrl(state, { codeChallenge, redirectUri = intervalsRedirectUri(config) }) {
      if (typeof codeChallenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)) throw fail(500, 'Desafio PKCE inválido.');
      return INTERVALS_AUTHORIZE_URL + '?' + new URLSearchParams({
        client_id: c.clientId, redirect_uri: redirectUri, scope: INTERVALS_SCOPES, state,
        code_challenge: codeChallenge, code_challenge_method: 'S256',
      });
    },

    /**
     * Exchanges the code (valid for 2 minutes) for the access token. Returns the
     * token, the athlete's id and name when the response carries them, and the
     * scopes the athlete actually granted (null when the response does not say).
     * A partial grant is not an error: the caller imports only what was granted.
     */
    async exchange(code, { codeVerifier, redirectUri = intervalsRedirectUri(config) }) {
      if (typeof code !== 'string' || !code || code.length > 2048) throw fail(422, 'Código de autorização do intervals.icu inválido.');
      if (typeof codeVerifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(codeVerifier)) throw fail(422, 'Verificador PKCE inválido.');
      const token = await once(INTERVALS_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', 'User-Agent': USER_AGENT },
        body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, code, code_verifier: codeVerifier, redirect_uri: redirectUri }).toString(),
      });
      if (!object(token) || typeof token.access_token !== 'string' || !SECRET.test(token.access_token)) throw fail(502, 'O intervals.icu retornou uma autorização incompleta.', { code: 'invalid_response' });
      if (token.token_type !== undefined && String(token.token_type).toLowerCase() !== 'bearer') throw fail(502, 'O intervals.icu retornou um tipo de autorização inesperado.', { code: 'invalid_response' });
      let athleteId = null;
      try { athleteId = intervalsAthleteId(token.athlete?.id); } catch { athleteId = null; }
      const athleteName = typeof token.athlete?.name === 'string' && token.athlete.name.trim() ? token.athlete.name.trim().slice(0, 120) : null;
      return { accessToken: token.access_token, athleteId, athleteName, scopes: parseScopes(token.scope) };
    },

    /** The token's owner ("athlete 0"). */
    async athlete(auth) {
      const data = await get(auth, '/athlete/0');
      if (!object(data)) throw fail(502, 'O intervals.icu retornou um atleta inválido.', { code: 'invalid_response' });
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
    /** Not retried: revocation is attempted once, and the local token is dropped either way. */
    async disconnect(auth) {
      return once(API + '/disconnect-app', { method: 'DELETE', headers: headers(auth) });
    },
  };
}
