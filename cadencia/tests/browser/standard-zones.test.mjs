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
const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const shift = (date, days) => new Date(Date.parse(date + 'T12:00:00Z') + days * 86400000).toISOString().slice(0, 10);

test('as zonas calculadas aparecem no perfil assim que a avaliação é registrada', async t => {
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
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: origin, ADMIN_EMAIL: 'treinador-zonas@example.test', ADMIN_NAME: 'Treinador de teste', ADMIN_PASSWORD: password });
  await migrate(pool);
  await bootstrapAdmin(pool, config);
  server.on('request', await createApp({ pool, config }));
  browser = await chromium.launch(process.env.CADENCIA_BROWSER_CHANNEL ? { channel: process.env.CADENCIA_BROWSER_CHANNEL } : {});
  const pageErrors = [];
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => pageErrors.push(error.message));
  async function call(path, { method = 'GET', data, csrf } = {}) {
    const response = await page.request.fetch(origin + path, { method, data, headers: { Origin: origin, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) } });
    const body = await response.json();
    assert.ok(response.ok(), `${method} ${path}: ${JSON.stringify(body)}`);
    return body;
  }
  const athlete = await call('/api/auth/register', { method: 'POST', data: { name: 'Atleta Zonas', email: 'atleta-zonas@example.test', password, role: 'athlete', coachingPreference: 'solo' } });
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1', [athlete.user.id]);
  const base = `/api/athletes/${athlete.user.id}`;

  await page.goto(origin);
  await button(page, 'Meu perfil').click();
  const section = page.locator('#standard-zones');
  await section.getByText(/registre o VDOT/).waitFor();
  await page.getByRole('button', { name: 'Fechar perfil' }).first().click();

  // A manual VDOT and an FTP estimate, as the athlete would type them in.
  await call(`${base}/assessments`, { method: 'POST', csrf: athlete.csrfToken, data: { metric: 'VDOT', method: 'manual', value: 50, assessedAt: today, notes: 'Valor informado pelo atleta.' } });
  await call(`${base}/assessments`, { method: 'POST', csrf: athlete.csrfToken, data: { metric: 'FTP', method: 'manual', value: 250, assessedAt: today, notes: 'Valor informado pelo atleta.' } });
  await call(`${base}/assessments`, { method: 'POST', csrf: athlete.csrfToken, data: { metric: 'LTHR', method: 'manual', value: 170, assessedAt: today, notes: 'Valor informado pelo atleta.' } });
  await page.reload();
  await button(page, 'Meu perfil').click();
  const daniels = section.locator('[data-standard-zones="daniels"]');
  await daniels.getByText('T · Limiar').waitFor();
  assert.match(await daniels.innerText(), /4:15–4:20 min\/km/);
  assert.match(await daniels.innerText(), /4:31 min\/km/);
  assert.match(await section.locator('[data-standard-zones="coggan"]').innerText(), /140–188 W/);
  assert.match(await section.locator('[data-standard-zones="heartRate"]').innerText(), /170 bpm ou mais/);
  assert.equal(await section.locator('.standard-zones-missing').count(), 0);
  if (process.env.CADENCIA_SCREENSHOT_DIR) {
    await section.evaluate(node => node.scrollIntoView({ block: 'start' }));
    await page.screenshot({ path: process.env.CADENCIA_SCREENSHOT_DIR + '/zonas-perfil.png' });
  }

  // The same zones are offered in the zone catalogue, ready for the session editor.
  await button(page, 'Zonas de treino').click();
  await page.getByText('Calculadas automaticamente').waitFor();
  assert.equal(await page.locator('.standard-zones-catalogue [data-standard-zones]').count(), 3);
  assert.deepEqual(pageErrors, []);
});
