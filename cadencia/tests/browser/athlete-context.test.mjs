import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApp } from '../../server/app.mjs';
import { loadConfig } from '../../server/config.mjs';
import { bootstrapAdmin, migrate } from '../../server/database.mjs';
import { createMemoryPool } from '../memory-database.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const password = 'Senha-local-para-auditoria--1';
const library = id => `/api/library?athleteId=${id}`;
const nav = (page, name) => page.getByRole('navigation', { name: 'Navegação principal' }).getByRole('button', { name, exact: true });
const button = (page, name) => page.getByRole('button', { name, exact: true });
const runSession = page => page.locator('[data-action="select-session"][data-id="corrida"]');
const workDuration = '#session-form [name="blocks.0.work.value"]';
const session = name => ({
  name, sport: 'run', classification: 'E', notes: 'Orientação particular.',
  blocks: [{ stage: 'main', kind: 'continuous', work: { value: 30, unit: 'min' }, prescription: 'rpe', intensity: { rpe: 3 } }],
});

function planDocument(name, athlete) {
  const custom = session(`Corrida de ${athlete}`);
  return {
    schema: 1, name, athlete, start: '2026-11-30', totalWeeks: 2, frequency: 3,
    mesocycles: [{ id: 'base', phase: 'Base', weeks: 2 }], weekPhases: {},
    schedule: { 1: [{ id: 'corrida', day: 2, sport: 'run', classification: 'E', custom }], 2: [] },
    completed: false,
  };
}

test('prescrições respeitam o contexto nas trocas de atleta, plano, vínculo e zona', async t => {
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
  const config = loadConfig({ NODE_ENV: 'test', APP_ORIGIN: origin, ADMIN_EMAIL: 'treinador-contexto@example.test', ADMIN_NAME: 'Treinador de teste', ADMIN_PASSWORD: password });
  await migrate(pool);
  await bootstrapAdmin(pool, config);
  server.on('request', await createApp({ pool, config }));
  browser = await chromium.launch(process.env.CADENCIA_BROWSER_CHANNEL ? { channel: process.env.CADENCIA_BROWSER_CHANNEL } : {});
  const pageErrors = [];
  async function browserPage(options) {
    const page = await browser.newPage(options);
    page.setDefaultTimeout(6000);
    page.on('pageerror', error => pageErrors.push(error.message));
    return page;
  }
  async function call(page, path, { method = 'GET', data, csrf } = {}) {
    const response = await page.request.fetch(origin + path, { method, data, headers: { Origin: origin, ...(csrf ? { 'X-CSRF-Token': csrf } : {}) } });
    const body = await response.json();
    assert.ok(response.ok(), `${method} ${path}: ${JSON.stringify(body)}`);
    return body;
  }
  const coachFixture = await browserPage();
  const coach = await call(coachFixture, '/api/auth/login', { method: 'POST', data: { email: config.adminEmail, password } });
  const coachSession = await coachFixture.context().storageState();
  async function coachWorkspace(t) {
    const page = await browserPage({ storageState: coachSession });
    t.after(() => page.close());
    await page.goto(origin);
    return page;
  }
  async function athlete(name, alias) {
    const page = await browserPage();
    const account = await call(page, '/api/auth/register', { method: 'POST', data: { name, email: `${alias}@example.test`, password, role: 'athlete', coachingPreference: 'solo' } });
    await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1', [account.user.id]);
    return { ...account, page };
  }
  async function link(account) {
    const { code } = await call(coachFixture, '/api/connections/codes', { method: 'POST', csrf: coach.csrfToken, data: { name: account.user.name, email: account.user.email } });
    return call(account.page, '/api/connections/redeem', { method: 'POST', csrf: account.csrfToken, data: { code } });
  }
  async function createPlan(account, author, name) {
    const { plan } = await call(author.page, '/api/plans', {
      method: 'POST', csrf: author.csrfToken, data: { athleteId: account.user.id, document: planDocument(name, account.user.name) },
    });
    return plan;
  }
  const openPlan = (page, plan) => page.locator(`[data-action="open-plan"][data-id="${plan.id}"]`).click();
  const editRun = page => runSession(page).click();
  const alpha = await athlete('Atleta Alfa', 'atleta-alfa');
  const beta = await athlete('Atleta Beta', 'atleta-beta');
  await link(alpha);
  await link(beta);
  const alphaLibraryName = 'Corrida particular de Alfa';
  await call(coachFixture, `/api/athletes/${alpha.user.id}/library`, {
    method: 'POST', csrf: coach.csrfToken, data: { name: alphaLibraryName, type: 'easy', levels: ['beginner'], session: session(alphaLibraryName) },
  });
  const betaProfile = `**/api/athletes/${beta.user.id}/profile`;
  const failure = 'Perfil temporariamente indisponível';
  const failBetaProfile = page => page.route(betaProfile, route => route.fulfill({ status: 503, json: { error: failure } }));

  await t.test('uma falha ao trocar de atleta mantém a biblioteca e o destinatário em Alfa', async t => {
    const coachPage = await coachWorkspace(t);
    await nav(coachPage, 'Biblioteca').click();
    await coachPage.locator('#library-scope').selectOption('personal');
    await coachPage.locator('[data-action="library-type"][data-type="easy"]').click();
    await coachPage.getByRole('heading', { name: alphaLibraryName }).waitFor();
    await failBetaProfile(coachPage);
    const select = coachPage.locator('[name="libraryAthlete"]');
    await select.selectOption(beta.user.id);
    await coachPage.getByText(failure, { exact: true }).waitFor();
    assert.equal(await select.inputValue(), alpha.user.id);
    await button(coachPage, 'Criar sessão').click();
    assert.match(await coachPage.locator('#dialog').innerText(), /Biblioteca pessoal de Atleta Alfa/);
    const name = 'Treino registrado em Alfa após a falha';
    await coachPage.locator('#session-form [name=name]').fill(name);
    await button(coachPage, 'Salvar na biblioteca do atleta').click();
    await coachPage.locator('#personal-save-status').getByText('Sessão salva na biblioteca deste atleta.', { exact: true }).waitFor();
    assert.ok((await call(coachPage, library(alpha.user.id))).personalSessions.some(item => item.name === name));
    assert.deepEqual((await call(coachPage, library(beta.user.id))).personalSessions, []);
  });

  const author = { ...coach, page: coachFixture };
  const planAlpha = await createPlan(alpha, author, 'Planejamento Alfa');
  const planBeta = await createPlan(beta, author, 'Planejamento Beta');
  await t.test('o editor conserva o foco escolhido logo após abrir', async t => {
    const coachPage = await coachWorkspace(t);
    await openPlan(coachPage, planAlpha);
    await coachPage.evaluate(selector => {
      const dialog = document.querySelector('#dialog');
      const opened = new MutationObserver(() => {
        opened.disconnect();
        const duration = dialog.querySelector(selector);
        duration.focus();
        requestAnimationFrame(() => {
          dialog.dataset.testFocusPreserved = String(document.activeElement === duration);
        });
      });
      opened.observe(dialog, { attributes: true, attributeFilter: ['open'] });
    }, workDuration);
    await editRun(coachPage);
    const result = coachPage.locator('#dialog[data-test-focus-preserved]');
    assert.equal(await result.getAttribute('data-test-focus-preserved'), 'true', 'O foco deve continuar no campo de duração depois da abertura.');

    await button(coachPage, 'Cancelar').click();
    await nav(coachPage, 'Painel').click();
    await coachPage.getByRole('group', { name: 'Gerenciar Planejamento Alfa' })
      .getByRole('button', { name: 'Editar planejamento', exact: true }).click();
    await coachPage.locator('#plan-form [name="name"]:focus').waitFor();
  });

  await t.test('a abertura de Beta falha sem trocar a tela nem apagar o rascunho de Alfa', async t => {
    const coachPage = await coachWorkspace(t);
    await openPlan(coachPage, planAlpha);
    await editRun(coachPage);
    const duration = coachPage.locator(workDuration);
    await duration.fill('37');
    assert.equal(await duration.inputValue(), '37');
    await button(coachPage, 'Aplicar ao calendário').click();
    await coachPage.getByText('Sessão personalizada no rascunho.', { exact: true }).waitFor();
    await editRun(coachPage);
    assert.equal(await duration.inputValue(), '37');
    await button(coachPage, 'Cancelar').click();
    await nav(coachPage, 'Painel').click();
    await failBetaProfile(coachPage);
    const confirmation = coachPage.waitForEvent('dialog').then(async dialog => {
      await dialog.accept();
      return dialog.message();
    });
    const [, message] = await Promise.all([openPlan(coachPage, planBeta), confirmation]);
    assert.match(message, /Há alterações não salvas/);
    await coachPage.getByText(failure, { exact: true }).waitFor();
    await coachPage.getByRole('heading', { name: 'Planejamentos', exact: true }).waitFor();
    await nav(coachPage, 'Calendário').click();
    await coachPage.getByRole('heading', { name: 'Planejamento Alfa', exact: true }).waitFor();
    await editRun(coachPage);
    assert.equal(await duration.inputValue(), '37');
    const { plan: saved } = await call(coachPage, `/api/plans/${planAlpha.id}`);
    assert.equal(saved.document.schedule[1][0].custom.blocks[0].work.value, 30);
  });

  await t.test('mudanças de alvo atualizam o selo de zona antes de aplicar', async t => {
    const coachPage = await coachWorkspace(t);
    await openPlan(coachPage, planAlpha);
    const { profile } = await call(coachPage, `/api/athletes/${alpha.user.id}/training-zones`, {
      method: 'POST', csrf: coach.csrfToken, data: { name: 'FC de corrida', sport: 'run', basis: 'hr', zones: [{ id: 'leve', name: 'Leve', lower: 130, upper: 150 }] },
    });
    await nav(coachPage, 'Biblioteca').click();
    await nav(coachPage, 'Calendário').click();
    await editRun(coachPage);
    await coachPage.locator('[data-training-zone-block="0"]').selectOption(`${profile.id}:leve`);
    const label = coachPage.locator('[data-zone-block-label="0"]');
    await label.getByText(/Zona aplicada/).waitFor();
    const minimum = coachPage.locator('#session-form [name="blocks.0.intensity.hrMin"]');
    await minimum.fill('135');
    await label.getByText(/Alvo manual/).waitFor();
    await minimum.fill('130');
    await label.getByText(/Zona aplicada/).waitFor();
    await minimum.fill('135');
    await button(coachPage, 'Aplicar ao calendário').click();
    await editRun(coachPage);
    assert.equal(await label.count(), 0);
    assert.equal(await minimum.inputValue(), '135');
    await coachPage.locator('#dialog').getByRole('button', { name: 'Cancelar', exact: true }).click();
  });

  await t.test('o diário carrega as amostras no detalhe e preserva os sensores após editar', async t => {
    const coachPage = await coachWorkspace(t);
    await openPlan(coachPage, planAlpha);
    const base = `/api/athletes/${alpha.user.id}`;
    const performedOn = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const samples = [{ elapsedSeconds: 0, distanceMeters: 0, heartRate: 115 }, { elapsedSeconds: 300, distanceMeters: 1000, heartRate: 142 }, { elapsedSeconds: 600, distanceMeters: 2100, heartRate: 141 }];
    const input = { sport: 'run', durationSeconds: 600, distanceMeters: 2100, paceSecondsPerKm: 286, averageHeartRate: 141, samples, source: { format: 'tcx', fileName: 'sensor-teste.tcx' } };
    const { activity } = await call(coachPage, `${base}/activities`, { method: 'POST', csrf: coach.csrfToken, data: { name: 'Atividade com sensores', performedOn, input } });
    const listing = coachPage.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === `${base}/training-load` && url.searchParams.get('activities') === 'summary';
    });
    await nav(coachPage, 'Carga e evolução').click();
    const listingBody = await (await listing).json();
    const summary = listingBody.activities.find(item => item.id === activity.id);
    assert.equal(Object.hasOwn(summary.input, 'samples'), false);
    const detailPath = `${base}/activities/${activity.id}`;
    const detail = coachPage.waitForResponse(response => response.request().method() === 'GET' && new URL(response.url()).pathname === detailPath);
    await coachPage.getByRole('row').filter({ hasText: 'Atividade com sensores' }).getByRole('button', { name: 'Detalhes', exact: true }).click();
    const detailBody = await (await detail).json();
    assert.deepEqual(detailBody.activity.input.samples, samples);
    await button(coachPage, 'Editar / recalcular').click();
    const form = coachPage.locator('#load-activity-form');
    assert.equal(await form.locator('[name="averageHeartRate"]').inputValue(), '141');
    await form.locator('[name="name"]').fill('Atividade com sensores revisada');
    await form.getByRole('button', { name: 'Calcular prévia', exact: true }).click();
    const save = coachPage.waitForResponse(response => response.request().method() === 'PUT' && new URL(response.url()).pathname === detailPath);
    await form.locator('button[type="submit"]').click();
    assert.ok((await save).ok());
    const { activity: updated } = await call(coachPage, detailPath);
    assert.equal(updated.name, 'Atividade com sensores revisada');
    assert.equal(updated.version, activity.version + 1);
    assert.deepEqual(updated.input.samples, samples);
    assert.deepEqual(updated.input.source, input.source);
  });

  await t.test('um vínculo novo retira a edição local e preserva o rascunho exportável', async () => {
    const solo = await athlete('Atleta Individual', 'atleta-individual');
    const plan = await createPlan(solo, solo, 'Planejamento individual');
    const page = solo.page;
    await page.goto(origin);
    await openPlan(page, plan);
    await editRun(page);
    await page.locator('#session-form [name="blocks.0.work.value"]').fill('41');
    await button(page, 'Aplicar ao calendário').click();
    await nav(page, 'Buscar treinador').click();
    await button(page, 'Minhas solicitações').click();
    await page.getByRole('heading', { name: 'Solicitações de vínculo' }).waitFor();
    await link(solo);
    await button(page, 'Atualizar').click();
    await page.getByText('Atleta com treinador', { exact: true }).waitFor();
    await nav(page, 'Calendário').click();
    await page.getByRole('heading', { name: 'Planejamento individual' }).waitFor();
    assert.equal(await button(page, 'Salvar rascunho').count(), 0);
    const download = page.waitForEvent('download');
    await button(page, 'Exportar').click();
    const exported = JSON.parse(await readFile(await (await download).path(), 'utf8'));
    assert.equal(exported.plan.schedule[1][0].custom.blocks[0].work.value, 41);
    await editRun(page);
    assert.equal(await page.locator('#session-form').count(), 0);
    assert.match(await page.locator('#dialog').innerText(), /41 min/);
  });

  await t.test('o atleta encerra o vínculo pelo painel e volta a poder criar planos', async () => {
    const page = beta.page;
    await page.goto(origin);
    const end = button(page, 'Encerrar vínculo');
    await end.waitFor();
    page.once('dialog', dialog => dialog.dismiss());
    await end.click();
    assert.equal((await call(page, '/api/session')).user.coachId, coach.user.id);

    page.once('dialog', dialog => dialog.accept());
    await end.click();
    await page.getByText('Vínculo encerrado.', { exact: true }).waitFor();
    await end.waitFor({ state: 'detached' });
    await button(page, 'Criar plano').waitFor();
    assert.equal((await call(page, '/api/session')).user.coachId, null);
    assert.equal((await coachFixture.request.get(origin + `/api/plans/${planBeta.id}`)).status(), 404);
  });
  assert.deepEqual(pageErrors, []);
});
