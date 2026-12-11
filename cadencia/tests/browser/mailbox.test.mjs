import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createApp } from '../../server/app.mjs';
import { loadConfig } from '../../server/config.mjs';
import { bootstrapAdmin, migrate } from '../../server/database.mjs';
import { createMemoryPool } from '../memory-database.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

test('atleta e treinador podem trocar mensagens e excluir apenas suas próprias cópias', async t => {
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
  const password = 'Senha-ficticia-caixa-portal--1';
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: origin, ADMIN_EMAIL: 'treinador-caixa@example.test', ADMIN_NAME: 'Treinador da caixa', ADMIN_PASSWORD: password });
  await migrate(pool);
  await bootstrapAdmin(pool, config);
  server.on('request', await createApp({ pool, config }));
  browser = await chromium.launch(process.env.CADENCIA_BROWSER_CHANNEL ? { channel: process.env.CADENCIA_BROWSER_CHANNEL } : {});
  const pageErrors = [];
  async function newPage() {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => pageErrors.push(error.message));
    return page;
  }
  async function call(page, path, method, data, csrf) {
    const response = await page.request.fetch(origin + path, {
      method, data, headers: { Origin: origin, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
    });
    const body = await response.json();
    assert.ok(response.ok(), `${method} ${path}: ${JSON.stringify(body)}`);
    return body;
  }
  const coachPage = await newPage();
  const athletePage = await newPage();
  const coach = await call(coachPage, '/api/auth/login', 'POST', { email: config.adminEmail, password });
  const athlete = await call(athletePage, '/api/auth/register', 'POST', { email: 'atleta-caixa@example.test', name: 'Atleta da caixa', password, role: 'athlete' });
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1', [athlete.user.id]);
  const { code } = await call(coachPage, '/api/connections/codes', 'POST', { email: athlete.user.email, name: athlete.user.name }, coach.csrfToken);
  await call(athletePage, '/api/connections/redeem', 'POST', { code }, athlete.csrfToken);

  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const mailMenu = (page, name = /^Mensagens/) => page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name });
  const mailbox = page => page.locator('section[data-mailbox]');
  const subject = 'Ajuste de treino para domingo';
  const original = 'Posso pedalar mais cedo?\nA nota <leve> é só texto.';
  const answer = 'Pode sim. Vou ajustar o horário.';
  const openSubject = page => mailbox(page).locator('[data-mailbox-message]').filter({ hasText: subject }).click();
  const badge = page => mailMenu(page).locator('[data-mailbox-unread]');

  await coachPage.clock.install();
  await Promise.all([coachPage.goto(origin), athletePage.goto(origin)]);
  await mailMenu(coachPage).waitFor();
  await badge(coachPage).waitFor({ state: 'hidden' });
  await mailMenu(athletePage).click();
  await button(athletePage, 'Nova mensagem').click();
  await mailbox(athletePage).locator('[name="subject"]').fill(subject);
  await mailbox(athletePage).locator('[name="body"]').fill(original);
  const routePath = '**/api/mailbox';
  let recordedStatus;
  await athletePage.route(routePath, async route => {
    if (route.request().method() !== 'POST') return route.continue();
    recordedStatus = (await route.fetch()).status();
    await route.abort('failed');
  });
  await button(athletePage, 'Enviar').click();
  await mailbox(athletePage).getByRole('alert').waitFor();
  assert.equal(recordedStatus, 201);
  assert.equal(await mailbox(athletePage).locator('[name="body"]').inputValue(), original);
  await athletePage.unroute(routePath);
  const sent = athletePage.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/mailbox');
  await button(athletePage, 'Enviar').click();
  assert.equal((await sent).status(), 201);

  await coachPage.clock.fastForward(31_000);
  await mailMenu(coachPage, /1 não lida/).waitFor();
  assert.equal(await badge(coachPage).innerText(), '1');
  await mailMenu(coachPage).click();
  await openSubject(coachPage);
  await mailbox(coachPage).getByText('Posso pedalar mais cedo?', { exact: false }).waitFor();
  assert.match(await mailbox(coachPage).innerText(), /<leve>/);
  assert.equal(await mailbox(coachPage).locator('leve').count(), 0);
  await badge(coachPage).waitFor({ state: 'hidden' });
  await button(coachPage, 'Responder').click();
  await mailbox(coachPage).locator('[name="body"]').fill(answer);
  const replied = coachPage.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname.endsWith('/reply'));
  await button(coachPage, 'Enviar').click();
  assert.equal((await replied).status(), 201);

  await athletePage.reload();
  await mailMenu(athletePage, /1 não lida/).click();
  await openSubject(athletePage);
  await mailbox(athletePage).getByText(answer, { exact: true }).waitFor();
  await button(athletePage, 'Voltar').click();
  await button(athletePage, 'Enviadas').click();
  await openSubject(athletePage);
  athletePage.once('dialog', dialog => dialog.accept());
  const deleted = athletePage.waitForResponse(response => response.request().method() === 'DELETE' && new URL(response.url()).pathname.startsWith('/api/mailbox/'));
  await mailbox(athletePage).getByRole('button', { name: /^Excluir/ }).click();
  assert.equal((await deleted).status(), 200);
  await button(athletePage, 'Enviadas').waitFor();
  await mailbox(athletePage).locator('[data-mailbox-message]').filter({ hasText: subject }).waitFor({ state: 'detached' });

  await coachPage.reload();
  const inbox = coachPage.waitForResponse(response => {
    const url = new URL(response.url());
    return url.pathname === '/api/mailbox' && url.searchParams.get('folder') === 'inbox';
  });
  await mailMenu(coachPage).click();
  const coachInbox = await (await inbox).json();
  assert.ok(coachInbox.messages?.some(message => message.subject === subject), JSON.stringify(coachInbox));
  await openSubject(coachPage);
  await mailbox(coachPage).getByText('Posso pedalar mais cedo?', { exact: false }).waitFor();

  await button(athletePage, 'Nova mensagem').click();
  await mailbox(athletePage).locator('[name="subject"]').fill('Rascunho do vínculo');
  await mailbox(athletePage).locator('[name="body"]').fill('Quero manter este texto para copiar.');
  await button(athletePage, 'Painel').click();
  athletePage.once('dialog', dialog => dialog.accept());
  await button(athletePage, 'Encerrar vínculo').click();
  await athletePage.getByText('Vínculo encerrado.', { exact: true }).waitFor();
  await mailMenu(athletePage).click();
  assert.equal(await mailbox(athletePage).locator('[name="body"]').inputValue(), 'Quero manter este texto para copiar.');
  assert.equal(await button(athletePage, 'Enviar').isEnabled(), false);
  athletePage.once('dialog', dialog => dialog.accept());
  await button(athletePage, 'Cancelar').click();
  await button(athletePage, 'Enviadas').waitFor();
  assert.equal(await button(athletePage, 'Nova mensagem').count(), 0);
  await button(athletePage, 'Recebidas').click();
  await openSubject(athletePage);
  await mailbox(athletePage).getByText(answer, { exact: true }).waitFor();
  assert.deepEqual(pageErrors, []);
});
