import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  createIntervalsClient, createPkce, grantedParts, intervalsAthleteId, intervalsConfigProblem, intervalsRedirectUri, isIntervalsEnabled, parseScopes, pkceChallenge, INTERVALS_SCOPES,
} from '../server/intervals-client.mjs';
import { wellnessRow, activityRow, mapHistory, mapSportSettings } from '../server/intervals-mapping.mjs';

const config = { origin: 'https://cadencia.example', production: true, intervals: { enabled: true, clientId: 'cadencia-app', clientSecret: 'app-secret', tokenKey: 'ab'.repeat(32) } };
const CHALLENGE = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';

function recorder(responses) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url: String(url), init });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return new Response(next.body === undefined ? '' : JSON.stringify(next.body), { status: next.status || 200, headers: next.headers || {} });
  };
  return { requests, fetchImpl };
}
const waits = [];
const clientWith = fetchImpl => createIntervalsClient({ config, fetchImpl, sleep: async ms => { waits.push(ms); } });

test('habilitação: app registrado, chave dos tokens e redirect URI exata (HTTPS em produção)', () => {
  assert.equal(isIntervalsEnabled(config), true);
  assert.equal(intervalsRedirectUri(config), 'https://cadencia.example/api/integrations/intervals/callback');
  const withIntervals = patch => ({ ...config, intervals: { ...config.intervals, ...patch } });
  assert.match(intervalsConfigProblem(withIntervals({ tokenKey: 'short' })), /INTERVALS_TOKEN_KEY/);
  assert.match(intervalsConfigProblem(withIntervals({ enabled: false })), /INTERVALS_ENABLED/);
  assert.match(intervalsConfigProblem(withIntervals({ clientSecret: '' })), /CLIENT_SECRET/);
  assert.match(intervalsConfigProblem(withIntervals({ redirectUri: 'http://cadencia.example/api/integrations/intervals/callback' })), /HTTPS/);
  assert.match(intervalsConfigProblem(withIntervals({ redirectUri: 'https://*.cadencia.example/api/integrations/intervals/callback' })), /curingas|inválida/);
  assert.match(intervalsConfigProblem(withIntervals({ redirectUri: 'https://cadencia.example/outra' })), /terminar em/);
  assert.match(intervalsConfigProblem({ ...withIntervals({ redirectUri: 'http://localhost:3000/api/integrations/intervals/callback' }) }), /HTTPS/, 'localhost não vale em produção');
  assert.equal(intervalsConfigProblem({ ...withIntervals({ redirectUri: 'http://127.0.0.1:3000/api/integrations/intervals/callback' }), production: false }), null, 'localhost vale em desenvolvimento');
  assert.equal(intervalsAthleteId('i12345'), 'i12345');
  assert.equal(intervalsAthleteId(987), '987');
  assert.throws(() => intervalsAthleteId('../i1'), /inválido/);
});

test('PKCE S256: verificador de 43 caracteres e desafio base64url sem preenchimento', () => {
  // RFC 7636, appendix B.
  assert.equal(pkceChallenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), CHALLENGE);
  const a = createPkce(), b = createPkce();
  assert.match(a.verifier, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(a.verifier, b.verifier);
  assert.equal(a.challenge, createHash('sha256').update(a.verifier).digest('base64url'));
  assert.doesNotMatch(a.challenge, /=/);
});

test('API: Bearer do OAuth, atleta 0, User-Agent e tempo limite; chave pessoal recusada', async () => {
  const { requests, fetchImpl } = recorder([{ body: { id: 'i77' } }, { body: [{ id: '2026-01-01', ctl: 40 }] }, { body: [] }, { body: [{ types: ['Run'], lthr: 168 }] }]);
  const client = clientWith(fetchImpl);
  const auth = { kind: 'oauth', secret: 'token-0001' };
  assert.deepEqual(await client.athlete(auth), { id: 'i77' });
  assert.equal(requests[0].url, 'https://intervals.icu/api/v1/athlete/0');
  assert.equal(requests[0].init.headers.Authorization, 'Bearer token-0001');
  assert.match(requests[0].init.headers['User-Agent'], /^Cadencia/);
  assert.doesNotMatch(requests[0].init.headers['User-Agent'], /@|token/);
  assert.equal(requests[0].init.redirect, 'error');
  assert.ok(requests[0].init.signal instanceof AbortSignal, 'toda chamada tem tempo limite');
  await client.wellness(auth, '2025-01-01', '2026-01-01');
  assert.equal(requests[1].url, 'https://intervals.icu/api/v1/athlete/0/wellness?oldest=2025-01-01&newest=2026-01-01');
  assert.deepEqual(await client.activities(auth, '2025-01-01', '2026-01-01'), []);
  assert.match(requests[2].url, /\/athlete\/0\/activities\?oldest=2025-01-01&newest=2026-01-01$/);
  assert.equal((await client.sportSettings(auth))[0].lthr, 168);
  assert.equal(requests[3].url, 'https://intervals.icu/api/v1/athlete/0/sport-settings');
  await assert.rejects(client.wellness(auth, '2026-02-01', '2026-01-01'), /Período/);
  await assert.rejects(client.wellness({ kind: 'api_key', secret: 'abc123def456' }, '2026-01-01', '2026-01-02'), /Credencial/);
  assert.equal(requests.length, 4);
});

test('OAuth: URL com escopos de leitura, state e PKCE; troca envia verificador e redirect_uri', async () => {
  const { requests, fetchImpl } = recorder([
    { body: { token_type: 'Bearer', access_token: 'tok-xyz-123', scope: 'ACTIVITY:READ,WELLNESS:READ,SETTINGS:READ', athlete: { id: 'i42', name: 'Ana (intervals)' } } },
    { body: { token_type: 'Bearer', access_token: 'tok-xyz-123', scope: 'ACTIVITY:READ' } },
  ]);
  const client = clientWith(fetchImpl);
  const url = new URL(client.authorizationUrl('state-1', { codeChallenge: CHALLENGE }));
  assert.equal(url.origin + url.pathname, 'https://intervals.icu/oauth/authorize');
  assert.deepEqual([...url.searchParams.keys()], ['client_id', 'redirect_uri', 'scope', 'state', 'code_challenge', 'code_challenge_method']);
  assert.equal(url.searchParams.get('scope'), 'ACTIVITY:READ,WELLNESS:READ,SETTINGS:READ');
  assert.equal(INTERVALS_SCOPES, 'ACTIVITY:READ,WELLNESS:READ,SETTINGS:READ');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://cadencia.example/api/integrations/intervals/callback');
  assert.equal(url.searchParams.get('code_challenge'), CHALLENGE);
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.throws(() => client.authorizationUrl('state-1', { codeChallenge: 'curto' }), /PKCE/);

  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  const token = await client.exchange('the-code', { codeVerifier: verifier });
  assert.deepEqual(token, { accessToken: 'tok-xyz-123', athleteId: 'i42', athleteName: 'Ana (intervals)', scopes: ['ACTIVITY:READ', 'WELLNESS:READ', 'SETTINGS:READ'] });
  assert.equal(requests[0].url, 'https://intervals.icu/api/oauth/token');
  assert.equal(requests[0].init.method, 'POST');
  assert.equal(requests[0].init.headers['Content-Type'], 'application/x-www-form-urlencoded');
  assert.deepEqual(Object.fromEntries(new URLSearchParams(requests[0].init.body)), {
    client_id: 'cadencia-app', client_secret: 'app-secret', code: 'the-code', code_verifier: verifier,
    redirect_uri: 'https://cadencia.example/api/integrations/intervals/callback',
  });
  // A partial grant is accepted: only the granted parts will be imported.
  const partial = await client.exchange('the-code', { codeVerifier: verifier, redirectUri: 'http://localhost:3000/api/integrations/intervals/callback' });
  assert.deepEqual(partial.scopes, ['ACTIVITY:READ']);
  assert.equal(new URLSearchParams(requests[1].init.body).get('redirect_uri'), 'http://localhost:3000/api/integrations/intervals/callback');
  assert.deepEqual(grantedParts(partial.scopes), { activities: true, wellness: false, settings: false });
  assert.deepEqual(grantedParts(null), { activities: true, wellness: true, settings: true });
  await assert.rejects(client.exchange('the-code', { codeVerifier: 'x' }), /PKCE/);
});

test('erros: 401/403 pedem reconexão sem nova tentativa; 429 e 5xx são repetidos com espera', async () => {
  const auth = { kind: 'oauth', secret: 'token-0001' };
  for (const status of [401, 403]) {
    const { requests, fetchImpl } = recorder([{ status }, { body: [] }]);
    const error = await clientWith(fetchImpl).wellness(auth, '2026-01-01', '2026-01-02').catch(e => e);
    assert.equal(error.status, status);
    assert.equal(error.reauthorize, true);
    assert.equal(requests.length, 1, 'erro de autorização nunca é repetido');
    assert.doesNotMatch(error.message, /token-0001/);
  }
  waits.length = 0;
  let r = recorder([{ status: 503 }, { status: 429, headers: { 'Retry-After': '3' } }, { body: [{ id: '2026-01-01', ctl: 1 }] }]);
  assert.equal((await clientWith(r.fetchImpl).wellness(auth, '2026-01-01', '2026-01-02')).length, 1);
  assert.equal(r.requests.length, 3);
  assert.deepEqual(waits, [1000, 3000], 'backoff e depois o Retry-After informado');
  r = recorder([{ status: 429, headers: { 'Retry-After': '3600' } }]);
  const limited = await clientWith(r.fetchImpl).activities(auth, '2026-01-01', '2026-01-02').catch(e => e);
  assert.equal(limited.status, 429);
  assert.ok(limited.retryAt instanceof Date, 'uma espera longa vira reagendamento');
  assert.equal(r.requests.length, 1);
  r = recorder([{ status: 500 }, { status: 502 }, { status: 503 }]);
  assert.equal((await clientWith(r.fetchImpl).activities(auth, '2026-01-01', '2026-01-02').catch(e => e)).code, 'unavailable');
  assert.equal(r.requests.length, 3, 'no máximo duas repetições');
  r = recorder([{ status: 404 }]);
  assert.equal((await clientWith(r.fetchImpl).athlete(auth).catch(e => e)).status, 404);
  r = recorder([{ status: 400 }]);
  assert.equal((await clientWith(r.fetchImpl).athlete(auth).catch(e => e)).code, 'rejected');
  r = recorder([{ status: 503 }]);
  await assert.rejects(clientWith(r.fetchImpl).disconnect(auth), /indisponível/);
  assert.equal(r.requests.length, 1, 'a revogação não é repetida');
  assert.equal(r.requests[0].init.method, 'DELETE');
  assert.equal(r.requests[0].url, 'https://intervals.icu/api/v1/disconnect-app');
  assert.deepEqual(parseScopes('activity:read wellness:write'), ['ACTIVITY:READ', 'WELLNESS:WRITE']);
});

test('mapeamento: faixas plausíveis viram NULL fora do intervalo, nunca são truncadas', () => {
  const row = wellnessRow({ id: '2026-02-03', ctl: 61.25, atl: -4, hrv: 72, restingHR: 300, sleepSecs: 25200, sleepQuality: 2, spO2: 97, weight: 'x' });
  assert.equal(row.ctl, 61.25);
  assert.equal(row.atl, null);
  assert.equal(row.hrv, 72);
  assert.equal(row.resting_hr, null);
  assert.equal(row.sleep_secs, 25200);
  assert.equal(row.weight, null);
  assert.equal(wellnessRow({ id: '2026-02-30', ctl: 10 }), null, 'data inexistente');
  assert.equal(wellnessRow({ id: '2026-02-03' }), null, 'dia sem nenhum valor');
  assert.equal(wellnessRow({ id: '2026-02-03', ctl: 1 }, { from: '2026-02-04' }), null, 'fora da janela');

  const activity = activityRow({ id: 12345, start_date_local: '2026-02-03T06:15:00', type: 'Run', name: '  Tiros  ', moving_time: 2400.4, icu_training_load: 71, icu_intensity: 88.5, average_heartrate: 10, source: 'GARMIN_CONNECT' });
  assert.deepEqual(
    { id: activity.external_id, day: activity.performed_on, at: activity.started_at, name: activity.name, moving: activity.moving_time, load: activity.training_load, hr: activity.average_hr, origin: activity.origin },
    { id: '12345', day: '2026-02-03', at: '2026-02-03T06:15:00', name: 'Tiros', moving: 2400, load: 71, hr: null, origin: 'GARMIN_CONNECT' },
  );
  assert.equal(activityRow({ id: 'x/y', start_date_local: '2026-02-03T06:15:00' }), null);
  assert.equal(activityRow({ id: 'a', start_date_local: 'ontem' }), null);
  const strava = activityRow({ id: 'a9', start_date_local: '2026-02-03T07:00:00', source: 'STRAVA' });
  assert.equal(strava.training_load, null);
  assert.equal(strava.performed_on, '2026-02-03');

  const mapped = mapHistory({ wellness: [{ id: '2026-02-03', ctl: 1 }, { id: '2026-02-03', ctl: 2 }, { id: 'bad' }], activities: [{ id: 'a', start_date_local: '2026-02-03T00:00:00' }] });
  assert.equal(mapped.wellness.length, 1);
  assert.equal(mapped.wellness[0].ctl, 2, 'o último registro do mesmo dia prevalece');
  assert.equal(mapped.skipped, 2);
});

test('escopos e limiares: WRITE vale como READ; limiares fora da faixa são descartados', () => {
  assert.deepEqual(parseScopes('activity:read wellness:write,SETTINGS:READ junk'), ['ACTIVITY:READ', 'WELLNESS:WRITE', 'SETTINGS:READ']);
  assert.equal(parseScopes(''), null);
  const settings = mapSportSettings([
    { types: ['Ride', 'VirtualRide'], ftp: 250, lthr: 165, max_hr: 185 },
    { types: ['Run', 'TrailRun'], lthr: 170, threshold_pace: 1000 / 255, max_hr: 9999 },
    { types: ['Swim'], threshold_pace: 1000 / 900 },
    { types: ['Yoga'] },
    'x',
  ]);
  assert.deepEqual(settings.map(item => item.sport), ['bike', 'run', 'swim']);
  assert.equal(settings[0].ftp, 250);
  assert.equal(settings[1].thresholdPace, 255);
  assert.equal(settings[1].maxHr, null);
  assert.equal(settings[2].thresholdPace, 900);
});
