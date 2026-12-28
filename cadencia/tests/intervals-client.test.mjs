import test from 'node:test';
import assert from 'node:assert/strict';
import { createIntervalsClient, isIntervalsEnabled, intervalsAthleteId, intervalsCallbackUrl, parseScopes, INTERVALS_SCOPES } from '../server/intervals-client.mjs';
import { wellnessRow, activityRow, mapHistory, mapSportSettings } from '../server/intervals-mapping.mjs';

const config = { origin: 'https://cadencia.example', intervals: { enabled: true, clientId: 'cadencia-app', clientSecret: 'app-secret', tokenKey: 'ab'.repeat(32) } };

function recorder(responses) {
  const requests = [];
  const fetchImpl = async (url, init) => {
    requests.push({ url: String(url), init });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return new Response(next.body === undefined ? '' : JSON.stringify(next.body), { status: next.status || 200 });
  };
  return { requests, fetchImpl };
}

test('habilitação: exige o aplicativo OAuth registrado e a chave de proteção dos tokens', () => {
  assert.equal(isIntervalsEnabled(config), true);
  assert.equal(isIntervalsEnabled({ intervals: { ...config.intervals, tokenKey: 'short' } }), false);
  assert.equal(isIntervalsEnabled({ intervals: { ...config.intervals, enabled: false } }), false);
  assert.equal(isIntervalsEnabled({ intervals: { ...config.intervals, clientSecret: '' } }), false);
  assert.equal(isIntervalsEnabled({ intervals: { ...config.intervals, clientId: '' } }), false);
  assert.equal(intervalsCallbackUrl(config), 'https://cadencia.example/api/integrations/intervals/callback');
  assert.equal(intervalsAthleteId('i12345'), 'i12345');
  assert.equal(intervalsAthleteId(987), '987');
  assert.throws(() => intervalsAthleteId('../i1'), /inválido/);
});

test('API: só Bearer do OAuth, sempre como atleta 0; chave pessoal recusada', async () => {
  const { requests, fetchImpl } = recorder([{ body: { id: 'i77' } }, { body: [{ id: '2026-01-01', ctl: 40 }] }, { body: [] }, { body: [{ types: ['Run'], lthr: 168 }] }]);
  const client = createIntervalsClient({ config, fetchImpl });
  const auth = { kind: 'oauth', secret: 'token-0001' };
  assert.deepEqual(await client.athlete(auth), { id: 'i77' });
  assert.equal(requests[0].url, 'https://intervals.icu/api/v1/athlete/0');
  assert.equal(requests[0].init.headers.Authorization, 'Bearer token-0001');
  assert.equal(requests[0].init.redirect, 'error');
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

test('OAuth: URL de autorização, troca do código e escopos concedidos', async () => {
  const { requests, fetchImpl } = recorder([
    { body: { token_type: 'Bearer', access_token: 'tok-xyz-123', scope: 'ACTIVITY:READ,WELLNESS:READ,SETTINGS:READ', athlete: { id: 'i42', name: 'A' } } },
    { body: { token_type: 'Bearer', access_token: 'tok-xyz-123', scope: 'ACTIVITY:READ' } },
  ]);
  const client = createIntervalsClient({ config, fetchImpl });
  const url = new URL(client.authorizationUrl('state-1'));
  assert.equal(url.origin + url.pathname, 'https://intervals.icu/oauth/authorize');
  assert.equal(url.searchParams.get('scope'), INTERVALS_SCOPES);
  assert.equal(url.searchParams.get('redirect_uri'), 'https://cadencia.example/api/integrations/intervals/callback');
  assert.equal(url.searchParams.get('state'), 'state-1');
  assert.equal(INTERVALS_SCOPES, 'ACTIVITY:READ,WELLNESS:READ,SETTINGS:READ');
  assert.deepEqual(await client.exchange('code-1'), { accessToken: 'tok-xyz-123', athleteId: 'i42', scopes: ['ACTIVITY:READ', 'WELLNESS:READ', 'SETTINGS:READ'] });
  const form = new URLSearchParams(requests[0].init.body);
  assert.equal(requests[0].url, 'https://intervals.icu/api/oauth/token');
  assert.equal(form.get('client_secret'), 'app-secret');
  assert.equal(form.get('code'), 'code-1');
  assert.equal(form.get('client_id'), 'cadencia-app');
  assert.deepEqual([...form.keys()].sort(), ['client_id', 'client_secret', 'code']);
  await assert.rejects(client.exchange('code-2'), /atividades e bem-estar/);
});

test('erros do serviço viram mensagens claras; 401 pede nova autorização', async () => {
  const { fetchImpl } = recorder([{ status: 401 }, { status: 429 }, { status: 503 }, new TypeError('network'), { status: 200, body: { not: 'a list' } }]);
  const client = createIntervalsClient({ config, fetchImpl });
  const auth = { kind: 'oauth', secret: 'token-0001' };
  await assert.rejects(client.wellness(auth, '2026-01-01', '2026-01-02'), error => error.status === 401 && error.reauthorize === true);
  await assert.rejects(client.wellness(auth, '2026-01-01', '2026-01-02'), error => error.status === 429);
  await assert.rejects(client.wellness(auth, '2026-01-01', '2026-01-02'), error => error.status === 503);
  await assert.rejects(client.wellness(auth, '2026-01-01', '2026-01-02'), error => error.status === 503);
  await assert.rejects(client.wellness(auth, '2026-01-01', '2026-01-02'), /bem-estar inválida/);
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
