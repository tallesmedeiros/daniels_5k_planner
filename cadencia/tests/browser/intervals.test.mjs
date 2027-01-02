import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../../server/app.mjs';
import { loadConfig } from '../../server/config.mjs';
import { bootstrapAdmin, migrate } from '../../server/database.mjs';
import { createMemoryPool } from '../memory-database.mjs';
import { pkceChallenge } from '../../server/intervals-client.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const password = 'Senha-local-para-auditoria--1';
const button = (page, name) => page.getByRole('button', { name, exact: true });
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const shift = (date, days) => new Date(Date.parse(date + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);

/** 120 days of plausible history, up to yesterday, as intervals.icu would return. */
function fakeIntervals() {
  const requests = [];
  const wellness = Array.from({ length: 120 }, (_, i) => {
    const day = shift(today, i - 120);
    return { id: day, ctl: 40 + i * 0.12, atl: 45 + 8 * Math.sin(i / 3), rampRate: 0.8, hrv: 60 + 4 * Math.sin(i / 5), restingHR: 49 + (i % 4), sleepSecs: 26000 + (i % 3) * 1200 };
  });
  const activities = wellness.filter((_, i) => i % 2 === 0).map((w, i) => ({ id: 'act' + i, start_date_local: w.id + 'T06:30:00', type: i % 3 ? 'Run' : 'Ride', name: 'Treino ' + i, moving_time: 3600, icu_training_load: 55 + (i % 5) * 6 }));
  const tokenRequests = [];
  const fetchImpl = async (url, init = {}) => {
    const target = new URL(url);
    requests.push(target.pathname);
    if (target.pathname === '/api/oauth/token') {
      tokenRequests.push(Object.fromEntries(new URLSearchParams(init.body)));
      return new Response(JSON.stringify({ token_type: 'Bearer', access_token: 'oauth-token-browser', scope: 'ACTIVITY:READ,WELLNESS:READ,SETTINGS:READ', athlete: { id: 'i555', name: 'Atleta' } }));
    }
    if (init.headers?.Authorization !== 'Bearer oauth-token-browser') return new Response('{}', { status: 401 });
    const body = target.pathname === '/api/v1/athlete/0' ? { id: 'i555' }
      : target.pathname === '/api/v1/athlete/0/wellness' ? wellness
      : target.pathname === '/api/v1/athlete/0/activities' ? activities
      : target.pathname === '/api/v1/athlete/0/sport-settings' ? [{ types: ['Run', 'TrailRun'], lthr: 168, threshold_pace: 1000 / 262, max_hr: 189 }]
      : target.pathname === '/api/v1/disconnect-app' ? {} : null;
    return new Response(JSON.stringify(body), { status: body ? 200 : 404 });
  };
  return { fetchImpl, requests, tokenRequests };
}

test('o atleta autoriza o Cadencia no intervals.icu (OAuth) e o treinador usa o histórico como condição inicial', async t => {
  const pool = createMemoryPool();
  const server = createServer();
  let browser;
  t.after(async () => {
    await browser?.close();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await pool.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const config = loadConfig({
    NODE_ENV: 'test', APP_ORIGIN: origin, ADMIN_EMAIL: 'treinador-intervals@example.test', ADMIN_NAME: 'Treinador de teste', ADMIN_PASSWORD: password,
    INTERVALS_ENABLED: 'true', INTERVALS_CLIENT_ID: 'cadencia-teste', INTERVALS_CLIENT_SECRET: 'segredo-de-teste', INTERVALS_TOKEN_KEY: '7a'.repeat(32),
    INTERVALS_WEBHOOK_SECRET: 'segredo-do-webhook',
  });
  await migrate(pool);
  await bootstrapAdmin(pool, config);
  const intervals = fakeIntervals();
  const app = await createApp({ pool, config, intervalsFetch: intervals.fetchImpl });
  server.on('request', app);
  // The background worker is not started in tests: each step runs the due jobs explicitly.
  const runJobs = () => app.locals.intervalsJobs.drain();
  browser = await chromium.launch(process.env.CADENCIA_BROWSER_CHANNEL ? { channel: process.env.CADENCIA_BROWSER_CHANNEL } : {});
  const pageErrors = [];
  async function browserPage() {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(8000);
    page.on('pageerror', error => pageErrors.push(error.message));
    t.after(() => page.close());
    return page;
  }
  async function call(page, path, { method = 'GET', data, csrf } = {}) {
    const response = await page.request.fetch(origin + path, { method, data, headers: { Origin: origin, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) } });
    const body = await response.json();
    assert.ok(response.ok(), `${method} ${path}: ${JSON.stringify(body)}`);
    return body;
  }
  const coachPage = await browserPage();
  const coach = await call(coachPage, '/api/auth/login', { method: 'POST', data: { email: config.adminEmail, password } });
  const athletePage = await browserPage();
  const athlete = await call(athletePage, '/api/auth/register', { method: 'POST', data: { name: 'Atleta intervals', email: 'atleta-intervals@example.test', password, role: 'athlete', coachingPreference: 'solo' } });
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1', [athlete.user.id]);
  const { code } = await call(coachPage, '/api/connections/codes', { method: 'POST', csrf: coach.csrfToken, data: { name: 'Atleta intervals', email: 'atleta-intervals@example.test' } });
  await call(athletePage, '/api/connections/redeem', { method: 'POST', csrf: athlete.csrfToken, data: { code } });

  // Stands in for intervals.icu's consent screen: the athlete approves and is sent back with a code.
  const authorizations = [];
  await athletePage.route('https://intervals.icu/oauth/authorize**', route => {
    const url = new URL(route.request().url());
    authorizations.push(url);
    return route.fulfill({ status: 302, headers: { location: `${origin}/api/integrations/intervals/callback?code=codigo-aprovado&state=${url.searchParams.get('state')}` } });
  });

  await t.test('o atleta conecta pela autorização do intervals.icu e o histórico é importado', async () => {
    await athletePage.goto(origin);
    // The dashboard points to the Integrações screen, which holds the connection card.
    await button(athletePage, 'Abrir integrações').click();
    await athletePage.getByRole('heading', { name: 'Integrações', level: 1 }).waitFor();
    const card = athletePage.locator('#intervals-panel');
    await card.getByText('Não conectado').waitFor();
    assert.equal(await card.locator('input[type="password"], [name="apiKey"]').count(), 0, 'o Cadencia nunca pede a chave pessoal');
    await card.locator('[name="months"]').selectOption('6');
    await card.getByLabel(/Autorizo o Cadencia a ler/).check();
    await card.getByLabel(/Permito que meu treinador/).check();
    await button(athletePage, 'Conectar intervals.icu').click();
    // Back from intervals.icu, the athlete lands on Integrações with the account connected.
    await athletePage.getByRole('heading', { name: 'Integrações', level: 1 }).waitFor();
    await athletePage.locator('#intervals-panel').getByText('Conectado', { exact: true }).waitFor();
    await athletePage.getByText('intervals.icu conectado. A importação do seu histórico começou e leva alguns instantes.').waitFor();
    await athletePage.locator('#intervals-panel').getByText(/Importação em andamento/).waitFor();
    assert.equal(await runJobs(), 1, 'a importação inicial roda na fila, fora do retorno do OAuth');
    // The card refreshes itself while the import runs.
    await athletePage.locator('#intervals-panel').getByText(/Importação em andamento/).waitFor({ state: 'detached', timeout: 10000 });
    const authorize = authorizations[0];
    assert.equal(authorize.searchParams.get('client_id'), 'cadencia-teste');
    assert.equal(authorize.searchParams.get('scope'), 'ACTIVITY:READ,WELLNESS:READ,SETTINGS:READ');
    assert.equal(authorize.searchParams.get('redirect_uri'), origin + '/api/integrations/intervals/callback');
    assert.match(authorize.searchParams.get('state'), /^[A-Za-z0-9_-]{43}$/);
    assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(intervals.tokenRequests.length, 1);
    const exchange = intervals.tokenRequests[0];
    assert.deepEqual(Object.keys(exchange).sort(), ['client_id', 'client_secret', 'code', 'code_verifier', 'redirect_uri']);
    assert.equal(exchange.code, 'codigo-aprovado');
    assert.equal(pkceChallenge(exchange.code_verifier), authorize.searchParams.get('code_challenge'), 'PKCE confere');
    const html = await athletePage.content();
    for (const secret of ['segredo-de-teste', 'oauth-token-browser', exchange.code_verifier]) assert.ok(!html.includes(secret), 'nenhum segredo chega ao navegador');
    assert.ok(intervals.requests.includes('/api/v1/athlete/0/wellness'));
    const panel = athletePage.locator('#intervals-panel');
    await panel.getByText(/FC de limiar 168 bpm · ritmo de limiar 4:22 \/km · FC máxima 189 bpm/).waitFor();
    await panel.getByText(/Leitura de atividades, bem-estar e limiares/).waitFor();
    if (process.env.CADENCIA_SCREENSHOT_DIR) await panel.screenshot({ path: process.env.CADENCIA_SCREENSHOT_DIR + '/intervals-card.png' });
  });

  await t.test('o atleta abre o histórico na tela de carga', async () => {
    await button(athletePage, 'Ver histórico').click();
    const history = athletePage.locator('#intervals-history');
    await history.getByText('Carga, condicionamento e forma').waitFor();
    assert.equal(await history.locator('svg.intervals-chart').count(), 2);
    assert.match(await history.innerText(), /TSB \(CTL − ATL\)/);
    // Atleta com treinador: a condição inicial é definida pelo treinador.
    await history.getByText('A condição inicial é definida pelo treinador.').waitFor();
  });

  await t.test('o treinador vê o histórico compartilhado e aplica a condição inicial', async () => {
    await coachPage.goto(origin);
    await coachPage.getByRole('button', { name: /Carga e evolução/ }).first().click();
    const history = coachPage.locator('#intervals-history');
    await history.getByText('Carga, condicionamento e forma').waitFor();
    await history.getByText('Limiares no intervals.icu').waitFor();
    const suggestion = await history.locator('[data-intervals-action="baseline"]').getAttribute('data-date');
    assert.equal(suggestion, shift(today, -1));
    await button(coachPage, 'Usar como condição inicial').click();
    await history.getByText(/Condição inicial atualizada a partir do intervals.icu/).waitFor();
    await history.getByText(/\(do intervals.icu\)/).waitFor();
    const baseline = (await pool.query('SELECT profile FROM users WHERE id=$1', [athlete.user.id])).rows[0].profile.trainingBaseline;
    assert.equal(baseline.date, shift(today, -1));
    assert.equal(baseline.source, 'intervals.icu');
    if (process.env.CADENCIA_SCREENSHOT_DIR) await history.screenshot({ path: process.env.CADENCIA_SCREENSHOT_DIR + '/intervals-history.png' });
  });

  await t.test('sem consentimento, o treinador não vê os dados', async () => {
    await athletePage.goto(origin);
    await athletePage.getByRole('button', { name: 'Integrações', exact: true }).click();
    await athletePage.locator('#intervals-panel [data-intervals-share]').uncheck();
    await athletePage.locator('#intervals-panel').getByText(/deixou de ser compartilhado/).waitFor();
    await coachPage.goto(origin);
    await coachPage.getByRole('button', { name: /Carga e evolução/ }).first().click();
    await coachPage.locator('#intervals-history').getByText(/não autorizou o compartilhamento/).waitFor();
    assert.equal(await coachPage.locator('#intervals-history svg').count(), 0);
  });

  await t.test('um webhook do intervals.icu agenda uma importação curta', async () => {
    const before = intervals.requests.length;
    const refused = await athletePage.request.post(origin + '/integrations/intervals/webhook', { data: { secret: 'errado', events: [] } });
    assert.equal(refused.status(), 401);
    const accepted = await athletePage.request.post(origin + '/integrations/intervals/webhook', {
      data: { secret: 'segredo-do-webhook', events: [{ athlete_id: 'i555', type: 'ACTIVITY_UPLOADED', timestamp: new Date().toISOString(), activity: { id: 'nova', start_date_local: shift(today, -1) + 'T07:00:00' } }] },
    });
    assert.equal(accepted.status(), 200);
    assert.equal(intervals.requests.length, before, 'o webhook responde sem chamar o intervals.icu');
    assert.equal(await runJobs(), 1);
    assert.deepEqual(intervals.requests.slice(before), ['/api/v1/athlete/0/activities']);
  });

  await t.test('desconectar revoga o acesso e mantém o histórico até o atleta removê-lo', async () => {
    await athletePage.goto(origin);
    await athletePage.getByRole('button', { name: 'Integrações', exact: true }).click();
    await button(athletePage, 'Desconectar').click();
    await button(athletePage, 'Desconectar e manter o histórico').click();
    const panel = athletePage.locator('#intervals-panel');
    await panel.getByText(/O histórico já importado continua salvo/).waitFor();
    assert.equal(intervals.requests.at(-1), '/api/v1/disconnect-app', 'o acesso é revogado no intervals.icu');
    await panel.getByText('Histórico mantido').waitFor();
    assert.ok(Number((await pool.query('SELECT COUNT(*) AS c FROM intervals_wellness')).rows[0].c) > 0);
    await button(athletePage, 'Remover histórico importado').click();
    await panel.getByText(/O histórico importado do intervals\.icu foi removido/).waitFor();
    assert.equal(Number((await pool.query('SELECT COUNT(*) AS c FROM intervals_wellness')).rows[0].c), 0);
  });

  assert.deepEqual(pageErrors, []);
});
