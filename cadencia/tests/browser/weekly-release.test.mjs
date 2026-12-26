import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../../server/app.mjs';
import { loadConfig } from '../../server/config.mjs';
import { bootstrapAdmin, migrate } from '../../server/database.mjs';
import { createMemoryPool } from '../memory-database.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const password = 'Senha-local-para-auditoria--1';
const button = (page, name) => page.getByRole('button', { name, exact: true });

const run = (id, day, name) => ({ id, day, time: '06:00', sport: 'run', classification: 'E', custom: {
  name, sport: 'run', classification: 'E', notes: '',
  blocks: [{ stage: 'main', kind: 'continuous', work: { value: 40, unit: 'min' }, prescription: 'rpe', intensity: { rpe: 3 } }],
} });
/** Só a semana 1 está completa; a semana 2 tem um treino ainda em preparação. */
const document = athlete => ({
  schema: 1, name: 'Plano por semanas', athlete, start: '2026-11-02', totalWeeks: 3, frequency: 3,
  mesocycles: [{ id: 'base', phase: 'Base', weeks: 3 }], weekPhases: {},
  schedule: { 1: [run('a', 1, 'Rodagem A'), run('b', 3, 'Rodagem B'), run('c', 5, 'Rodagem C')], 2: [run('rascunho', 2, 'Treino em preparação')], 3: [] },
  completed: false,
});

test('o treinador libera só a primeira semana e o atleta vê as demais como não liberadas', async t => {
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
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: origin, ADMIN_EMAIL: 'treinador-semanas@example.test', ADMIN_NAME: 'Treinador de teste', ADMIN_PASSWORD: password });
  await migrate(pool);
  await bootstrapAdmin(pool, config);
  server.on('request', await createApp({ pool, config }));
  browser = await chromium.launch(process.env.CADENCIA_BROWSER_CHANNEL ? { channel: process.env.CADENCIA_BROWSER_CHANNEL } : {});
  const pageErrors = [];
  async function browserPage() {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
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
  const athlete = await call(athletePage, '/api/auth/register', { method: 'POST', data: { name: 'Atleta semanal', email: 'atleta-semanal@example.test', password, role: 'athlete', coachingPreference: 'solo' } });
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1', [athlete.user.id]);
  const { code } = await call(coachPage, '/api/connections/codes', { method: 'POST', csrf: coach.csrfToken, data: { name: 'Atleta semanal', email: 'atleta-semanal@example.test' } });
  await call(athletePage, '/api/connections/redeem', { method: 'POST', csrf: athlete.csrfToken, data: { code } });
  const { plan } = await call(coachPage, '/api/plans', { method: 'POST', csrf: coach.csrfToken, data: { athleteId: athlete.user.id, document: document('Atleta semanal') } });

  await t.test('a revisão sugere liberar a semana completa e publica só ela', async () => {
    await coachPage.goto(origin);
    await coachPage.locator(`[data-action="open-plan"][data-id="${plan.id}"]`).click();
    await button(coachPage, 'Revisar e publicar').click();
    const dialog = coachPage.locator('#dialog');
    const release = dialog.locator('[name="releasedWeeks"]');
    assert.equal(await release.inputValue(), '1');
    assert.match(await dialog.innerText(), /As semanas 2 a 3 continuam no rascunho/);
    // Liberar uma semana incompleta mostra o ajuste necessário e bloqueia a publicação.
    await release.selectOption('2');
    await dialog.getByText(/Semana 2: há 1 sessões/).waitFor();
    assert.ok(await dialog.locator('[data-action="complete"]').isDisabled());
    await dialog.locator('[name="releasedWeeks"]').selectOption('1');
    await button(coachPage, 'Publicar a semana 1').click();
    await coachPage.getByText(/Liberadas ao atleta: semana 1 de 3/).waitFor();
  });

  await t.test('o atleta vê a semana 1 e as demais marcadas como não liberadas', async () => {
    await athletePage.goto(origin);
    await athletePage.getByText('Publicado · semana 1 de 3').waitFor();
    await athletePage.locator(`[data-action="open-plan"][data-id="${plan.id}"]`).click();
    await athletePage.locator('[data-action="select-session"][data-id="a"]').waitFor();
    await athletePage.locator('[data-action="select-week"][data-week="2"]').click();
    await athletePage.getByText('A semana 2 ainda não foi liberada.', { exact: false }).waitFor();
    assert.equal(await athletePage.getByText('Treino em preparação').count(), 0);
    assert.equal(await athletePage.getByText('Ainda não liberada').count(), 7);
    assert.match(await athletePage.locator('[data-action="select-week"][data-week="2"]').getAttribute('class'), /unreleased/);
  });

  assert.deepEqual(pageErrors, []);
});
