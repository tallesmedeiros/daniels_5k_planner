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
const nav = (page, name) => page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name, exact: true });

// O servidor e o navegador usam a data de São Paulo; o plano é montado em torno dela
// para que "hoje" caia sempre na semana 2 de um plano de 3 semanas.
const todayBr = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const shift = (date, days) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

function publishedPlan(athlete) {
  const today = todayBr(), weekday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7 + 1;
  const run = (name, minutes) => ({ name, sport: 'run', classification: 'E', notes: '', blocks: [{ stage: 'main', kind: 'continuous', work: { value: minutes, unit: 'min' }, prescription: 'rpe', intensity: { rpe: 3 } }] });
  // Filler sessions never share today's weekday, so "today" has exactly one workout on any day of the week.
  const week = n => [2, 4, 6].map(day => (day === weekday ? day - 1 : day)).map(day => ({ id: `w${n}d${day}`, day, time: '06:00', sport: 'run', classification: 'E', custom: run(`Rodagem S${n}D${day}`, 40) }));
  const schedule = { 1: week(1), 2: week(2), 3: week(3) };
  schedule[2].push({ id: 'treino-de-hoje', day: weekday, time: '18:00', sport: 'run', classification: 'E', custom: run('Treino de hoje no calendário', 45) });
  return {
    schema: 1, name: 'Plano vigente do atleta', athlete, start: shift(today, -(weekday - 1) - 7), totalWeeks: 3, frequency: 4,
    mesocycles: [{ id: 'base', phase: 'Base', weeks: 3 }], weekPhases: {}, schedule, completed: false,
  };
}

test('o menu Calendário do atleta abre o plano publicado na semana de hoje', async t => {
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
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: origin, ADMIN_EMAIL: 'treinador-calendario@example.test', ADMIN_NAME: 'Treinador de teste', ADMIN_PASSWORD: password });
  await migrate(pool);
  await bootstrapAdmin(pool, config);
  server.on('request', await createApp({ pool, config }));
  browser = await chromium.launch(process.env.CADENCIA_BROWSER_CHANNEL ? { channel: process.env.CADENCIA_BROWSER_CHANNEL } : {});
  const pageErrors = [];
  async function browserPage(options) {
    const page = await browser.newPage(options);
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
  async function athlete(name, alias) {
    const page = await browserPage();
    const account = await call(page, '/api/auth/register', { method: 'POST', data: { name, email: `${alias}@example.test`, password, role: 'athlete', coachingPreference: 'solo' } });
    await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1', [account.user.id]);
    const { code } = await call(coachPage, '/api/connections/codes', { method: 'POST', csrf: coach.csrfToken, data: { name, email: `${alias}@example.test` } });
    await call(page, '/api/connections/redeem', { method: 'POST', csrf: account.csrfToken, data: { code } });
    return { ...account, page };
  }

  const withPlan = await athlete('Atleta com plano', 'atleta-com-plano');
  const created = await call(coachPage, '/api/plans', { method: 'POST', csrf: coach.csrfToken, data: { athleteId: withPlan.user.id, document: publishedPlan(withPlan.user.name) } });
  await call(coachPage, `/api/plans/${created.plan.id}/publish`, { method: 'POST', csrf: coach.csrfToken, data: { version: created.plan.version } });
  // Um rascunho posterior do treinador não pode aparecer para o atleta.
  const draft = publishedPlan(withPlan.user.name);
  draft.schedule[2].find(session => session.id === 'treino-de-hoje').custom.name = 'Rascunho não publicado';
  const { plan: current } = await call(coachPage, `/api/plans/${created.plan.id}`);
  await call(coachPage, `/api/plans/${created.plan.id}`, { method: 'PUT', csrf: coach.csrfToken, data: { version: current.version, document: draft } });
  const withoutPlan = await athlete('Atleta sem plano', 'atleta-sem-plano');

  await t.test('com plano publicado, abre a semana atual com o treino de hoje selecionado', async () => {
    const { page } = withPlan;
    await page.goto(origin);
    await page.locator('#athlete-today').getByText('Treino de hoje no calendário').waitFor();
    await nav(page, 'Calendário').click();
    await page.getByText('2 de 3', { exact: true }).waitFor();
    const selected = page.locator('.session-card.selected');
    await selected.waitFor();
    assert.match(await selected.innerText(), /Treino de hoje no calendário/);
    assert.equal(await page.getByText('Rascunho não publicado').count(), 0);
    assert.equal(await page.getByRole('button', { name: 'Revisar e publicar', exact: true }).count(), 0);
    assert.equal(await nav(page, 'Calendário').getAttribute('aria-current'), 'page');
  });

  await t.test('o botão Abrir calendário do Painel também abre a semana atual', async () => {
    const { page } = withPlan;
    await page.goto(origin);
    await page.locator(`[data-action="open-plan"][data-id="${created.plan.id}"]`).click();
    await page.getByText('2 de 3', { exact: true }).waitFor();
    assert.match(await page.locator('.session-card.selected').innerText(), /Treino de hoje no calendário/);
  });

  await t.test('sem plano publicado, continua abrindo as atividades realizadas', async () => {
    const { page } = withoutPlan;
    await page.goto(origin);
    await page.locator('#athlete-today').getByText(/ainda não publicou um plano/).waitFor();
    await nav(page, 'Calendário').click();
    await page.getByRole('heading', { name: /Atividades realizadas/ }).waitFor();
  });

  await t.test('o menu Calendário do treinador não muda', async () => {
    await coachPage.goto(origin);
    await coachPage.getByRole('heading', { name: 'Alunos conectados' }).waitFor();
    await nav(coachPage, 'Calendário').click();
    await coachPage.getByRole('heading', { name: /Atividades realizadas/ }).waitFor();
  });

  assert.deepEqual(pageErrors, []);
});
