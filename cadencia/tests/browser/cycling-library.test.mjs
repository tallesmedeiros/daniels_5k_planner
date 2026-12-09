import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../../server/app.mjs';
import { loadConfig } from '../../server/config.mjs';
import { migrate } from '../../server/database.mjs';
import { createMemoryPool } from '../memory-database.mjs';

const { chromium, request } = createRequire(import.meta.url)('playwright');
const password = 'Senha-local-biblioteca-ciclismo--1';
const titles = {
  vo2: 'VO₂máx · 4 × 3 min',
  sprint: 'Sprint lançado · 6 × 8 s',
  endurance: 'Endurance estável · 60 min',
  threshold: 'Limiar fracionado · 3 × 8 min',
};

test('biblioteca de ciclismo conserva alvos e estrutura no calendário e na biblioteca particular', async t => {
  const pool = createMemoryPool();
  const server = createServer();
  let browser;
  let api;
  t.after(async () => {
    await browser?.close();
    await api?.dispose();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    await pool.end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  await migrate(pool);
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: origin });
  server.on('request', await createApp({ pool, config }));
  browser = await chromium.launch(process.env.CADENCIA_BROWSER_CHANNEL ? { channel: process.env.CADENCIA_BROWSER_CHANNEL } : {});
  api = await request.newContext({ baseURL: origin });
  let csrf;
  const call = async (path, { method = 'GET', data } = {}) => {
    const response = await api.fetch(path, {
      method, data, headers: { Origin: origin, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
    });
    const body = await response.json();
    assert.ok(response.ok(), `${method} ${path}: ${JSON.stringify(body)}`);
    return body;
  };
  const account = await call('/api/auth/register', {
    method: 'POST', data: { name: 'Atleta ciclista', email: 'atleta-ciclismo@example.test', password, role: 'athlete', coachingPreference: 'solo' },
  });
  csrf = account.csrfToken;
  const { plan } = await call('/api/plans', {
    method: 'POST', data: {
      athleteId: account.user.id,
      document: {
        schema: 1, name: 'Plano com sessões de ciclismo', athlete: account.user.name, start: '2026-11-30', totalWeeks: 2,
        frequency: 3, mesocycles: [{ id: 'base-ciclismo', phase: 'Base', weeks: 2 }], weekPhases: {},
        schedule: { 1: [], 2: [] }, completed: false,
      },
    },
  });
  const storageState = await api.storageState();
  const planPath = `/api/plans/${plan.id}`;
  const readPlan = async () => (await call(planPath)).plan.document;
  const newPage = async subtest => {
    const page = await browser.newPage({ storageState });
    page.setDefaultTimeout(6000);
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.message));
    subtest.after(async () => {
      await page.close();
      assert.deepEqual(pageErrors, []);
    });
    const button = name => page.getByRole('button', { name, exact: true });
    const openLibrary = () => page.getByRole('navigation', { name: 'Navegação principal' })
      .getByRole('button', { name: 'Biblioteca', exact: true }).click();
    const selectCycling = async (type, scope = 'global') => {
      await page.locator('#library-scope').selectOption(scope);
      await page.locator('#library-sport').selectOption('bike');
      await page.locator(`[data-action="library-type"][data-type="${type}"]`).click();
    };
    const card = name => page.locator('.library-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
    const openModel = name => card(name).getByRole('button', { name: 'Ver sessão', exact: true }).click();
    const dialog = page.locator('#dialog');
    const form = page.locator('#session-form');
    const field = name => form.locator(`[name="${name}"]`);
    const repetitionPrefix = async reps => (await form.locator(`input[name$=".reps"][value="${reps}"]`).getAttribute('name')).replace(/\.reps$/, '');
    await page.goto(origin);
    return { page, button, openLibrary, selectCycling, card, openModel, dialog, field, repetitionPrefix,
      target: dialog.locator('#cycling-target'), preview: dialog.locator('#template-preview') };
  };

  await t.test('adiciona um intervalado com FTP a um dia do calendário mensal e reabre o plano salvo', async subtest => {
    const { page, button, selectCycling, openModel, dialog, field, repetitionPrefix, target, preview } = await newPage(subtest);
    const openPlan = () => page.locator(`[data-action="open-plan"][data-id="${plan.id}"]`).click();
    await openPlan();
    await page.locator('[data-action="calendar-mode"][data-mode="month"]').click();
    await page.locator('[data-action="month-add"][data-week="1"][data-day="1"]').click();
    await button('Usar modelo da biblioteca').click();
    await selectCycling('interval');
    await openModel(titles.vo2);
    assert.equal(await target.inputValue(), 'PSE');
    await preview.getByText(/4 × 3 min · PSE/).waitFor();
    await target.selectOption('FTP');
    await preview.getByText(/4 × 3 min · 106–120% FTP/).waitFor();
    await dialog.getByRole('button', { name: /adicionar à semana|usar no calendário/i }).click();
    const day = dialog.locator('[data-pick-day="1"]');
    assert.match(await day.getAttribute('class'), /\btarget-day\b/);
    await day.click();
    const save = page.waitForResponse(response => response.request().method() === 'PUT' && new URL(response.url()).pathname === planPath);
    await button('Salvar rascunho').click();
    assert.ok((await save).ok());
    await page.getByText('Rascunho salvo no servidor.', { exact: true }).waitFor();
    const stored = await readPlan();
    assert.equal(stored.schedule[1].length, 1);
    const [slot] = stored.schedule[1];
    assert.equal(slot.sport, 'bike');
    assert.equal(slot.day, 1);
    const interval = slot.custom.blocks.find(block => block.kind === 'interval' && block.reps === 4);
    assert.ok(interval);
    assert.deepEqual(interval.work, { value: 3, unit: 'min' });
    assert.equal(interval.prescription, 'powerPct');
    assert.equal(interval.intensity.basis, 'FTP');
    await page.reload();
    await openPlan();
    await page.locator('[data-action="select-session"]').filter({ hasText: titles.vo2 }).click();
    assert.equal(await field(`${await repetitionPrefix(4)}.intensity.basis`).inputValue(), 'FTP');
  });

  await t.test('personaliza o sprint em segundos e conserva a cópia privada em minutos canônicos', async subtest => {
    const { page, button, openLibrary, selectCycling, card, openModel, dialog, field, repetitionPrefix, target, preview } = await newPage(subtest);
    const before = await readPlan();
    await openLibrary();
    await selectCycling('repetition');
    await openModel(titles.sprint);
    assert.equal(await target.inputValue(), 'PSE');
    await button('Personalizar').click();
    const stimulus = await repetitionPrefix(6);
    assert.equal(await field(`${stimulus}.work.unit`).inputValue(), 's');
    assert.equal(await field(`${stimulus}.work.value`).inputValue(), '8');
    await field('name').fill('Sprint pessoal de nove segundos');
    await field(`${stimulus}.work.value`).fill('9');
    const saved = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/athletes/${account.user.id}/library`);
    await button('Salvar na biblioteca do atleta').click();
    assert.ok((await saved).ok());
    await page.locator('#personal-save-status').getByText(/Sessão salva/).waitFor();
    const library = await call(`/api/library?athleteId=${account.user.id}`);
    const copy = library.personalSessions.find(item => item.name === 'Sprint pessoal de nove segundos');
    assert.equal(copy.type, 'repetition');
    assert.equal(copy.session.sport, 'bike');
    const interval = copy.session.blocks.find(block => block.kind === 'interval' && block.reps === 6);
    assert.equal(interval.prescription, 'rpe');
    assert.equal(interval.work.unit, 'min');
    assert.equal(interval.work.value, 9 / 60);
    assert.deepEqual((await readPlan()).schedule, before.schedule);
    page.once('dialog', confirm => confirm.accept());
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();
    await page.reload();
    await openLibrary();
    await selectCycling('repetition', 'personal');
    assert.equal(await card(titles.sprint).count(), 0);
    await openModel(copy.name);
    await preview.getByText(/6 × 9 s · PSE/).waitFor();
  });

  await t.test('distingue potência crítica de FTP na prévia do treino de limiar', async subtest => {
    const { openLibrary, selectCycling, openModel, target, preview } = await newPage(subtest);
    await openLibrary();
    await selectCycling('tempo');
    await openModel(titles.threshold);
    await target.selectOption('CP');
    await preview.getByText(/3 × 8 min · 90–95% CP/).waitFor();
    await target.selectOption('FTP');
    await preview.getByText(/3 × 8 min · 91–100% FTP/).waitFor();
  });

  await t.test('converte um limiar informado manualmente em faixa de frequência cardíaca', async subtest => {
    const { button, openLibrary, selectCycling, openModel, dialog, field, target, preview } = await newPage(subtest);
    await openLibrary();
    await selectCycling('easy');
    await openModel(titles.endurance);
    await target.selectOption('FC');
    const lthr = dialog.locator('#cycling-lthr');
    assert.equal(await lthr.inputValue(), '');
    assert.equal(await button('Personalizar').isEnabled(), false);
    await lthr.fill('175');
    // A faixa inteira fica dentro de 81–89% da FC de limiar.
    await preview.getByText(/40 min · 142–155 bpm/).waitFor();
    await button('Personalizar').click();
    assert.equal(await field('blocks.1.prescription').inputValue(), 'hr');
    assert.equal(await field('blocks.1.intensity.hrMin').inputValue(), '142');
    assert.equal(await field('blocks.1.intensity.hrMax').inputValue(), '155');
  });
});
