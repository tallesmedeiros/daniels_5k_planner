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

const NARRATIVE = 'Corro há 4 anos. Tive fascite plantar no pé esquerdo e ela volta quando aumento o volume. Trabalho em turnos e durmo umas 5 horas. Tomo propranolol há 2 anos.';

/** Messages API stand-in behind the official SDK. */
function fakeAnthropic() {
  const bodies = [];
  const fetchImpl = async (_url, init) => {
    bodies.push(init.body);
    const result = {
      summary: 'Corredor intermediário com fascite recorrente, sono curto e betabloqueador.', insufficientInformation: false,
      restrictions: [
        { type: 'musculoskeletal', severity: 'moderate', summary: 'Fascite plantar recorrente.', evidence: 'Tive fascite plantar no pé esquerdo e ela volta quando aumento o volume', heartRateAffected: null },
        { type: 'medication', severity: 'low', summary: 'Propranolol contínuo.', evidence: 'Tomo propranolol há 2 anos', heartRateAffected: true },
      ],
      medicalClearance: { required: false, reasons: [] },
    };
    const message = { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', stop_reason: 'end_turn', stop_details: null, content: [{ type: 'text', text: JSON.stringify(result) }], usage: { input_tokens: 1, output_tokens: 1 } };
    return new Response(JSON.stringify(message), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, bodies };
}

test('o atleta escreve o relato, autoriza a análise e o treinador confirma e calibra a categoria', async t => {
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
    NODE_ENV: 'test', APP_ORIGIN: origin, ADMIN_EMAIL: 'treinador-perfil@example.test', ADMIN_NAME: 'Treinador de teste', ADMIN_PASSWORD: password,
    RUNNER_PROFILE_LLM_ENABLED: 'true', ANTHROPIC_API_KEY: 'sk-ant-browser-test',
  });
  await migrate(pool);
  await bootstrapAdmin(pool, config);
  const anthropic = fakeAnthropic();
  server.on('request', await createApp({ pool, config, anthropicFetch: anthropic.fetchImpl }));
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
  const athlete = await call(athletePage, '/api/auth/register', { method: 'POST', data: { name: 'Atleta Perfil Corredor', email: 'atleta-perfil@example.test', password, role: 'athlete', coachingPreference: 'solo' } });
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1', [athlete.user.id]);
  const { code } = await call(coachPage, '/api/connections/codes', { method: 'POST', csrf: coach.csrfToken, data: { name: 'Atleta Perfil Corredor', email: 'atleta-perfil@example.test' } });
  await call(athletePage, '/api/connections/redeem', { method: 'POST', csrf: athlete.csrfToken, data: { code } });

  const stored = (await pool.query('SELECT profile FROM users WHERE id=$1', [athlete.user.id])).rows[0].profile || {};
  await pool.query('UPDATE users SET profile=$2 WHERE id=$1', [athlete.user.id, JSON.stringify({ ...stored, level: 'intermediate' })]);

  await t.test('o atleta escreve o relato e autoriza a análise', async () => {
    await athletePage.goto(origin);
    await button(athletePage, 'Meu perfil').click();
    const section = athletePage.locator('#runner-profile');
    await section.getByText('Suas maiores limitações para treinar até hoje').waitFor();
    await section.getByLabel('Meu relato').fill(NARRATIVE);
    await section.getByLabel(/Autorizo o envio deste relato/).check();
    await button(athletePage, 'Salvar relato').click();
    await section.getByText('Intermediário com restrições').first().waitFor();
    await section.getByText('“Tomo propranolol há 2 anos”').waitFor();
    await section.getByText('A sugestão ainda não foi confirmada; o planejamento não a usa.').waitFor();
    assert.equal(await section.locator('#runner-confirmation').count(), 0, 'atleta com treinador não confirma');
    assert.equal(await section.locator('#runner-calibration').count(), 0, 'atleta não vê a calibração');
    assert.equal(anthropic.bodies.length, 1);
    for (const secret of ['Atleta Perfil Corredor', 'atleta-perfil@example.test', athlete.user.id]) assert.ok(!anthropic.bodies[0].includes(secret), 'não envia ' + secret);
  });

  await t.test('o treinador confirma a categoria e calibra as heurísticas', async () => {
    await coachPage.goto(origin);
    await coachPage.locator('li', { hasText: 'Atleta Perfil Corredor' }).getByRole('button', { name: 'Ver avaliação' }).first().click();
    const section = coachPage.locator('#runner-profile');
    await section.getByText('Relato do atleta').waitFor();
    assert.equal(await section.getByLabel('Meu relato').count(), 0, 'o treinador não edita o relato');
    const form = section.locator('#runner-confirmation');
    assert.equal(await form.getByLabel('Categoria').inputValue(), 'intermediate_restricted');
    assert.ok(await form.locator('[name="r-musculoskeletal"]').isChecked());
    assert.ok(await form.locator('[name="r-hr"]').isChecked());
    await button(coachPage, 'Confirmar categoria').click();
    await section.getByText('Categoria em uso no planejamento').waitFor();
    const table = section.locator('#runner-calibration');
    await table.getByText('visível só para o treinador').waitFor();
    const row = table.locator('tr', { hasText: 'Corridas por semana' });
    assert.match(await row.innerText(), /3/);
    await row.locator('select').selectOption('2');
    await button(coachPage, 'Salvar calibração').click();
    await section.locator('#runner-calibration tr', { hasText: 'Corridas por semana' }).locator('td').last().getByText('2 sessões', { exact: true }).waitFor();
    if (process.env.CADENCIA_SCREENSHOT_DIR) await section.screenshot({ path: process.env.CADENCIA_SCREENSHOT_DIR + '/runner-profile-coach.png' });
  });

  await t.test('o atleta vê a categoria confirmada, sem a calibração', async () => {
    await athletePage.goto(origin);
    await button(athletePage, 'Meu perfil').click();
    const section = athletePage.locator('#runner-profile');
    await section.getByText('Categoria em uso no planejamento').waitFor();
    await section.getByText(/Confirmada por Treinador de teste/).waitFor();
    assert.equal(await section.locator('#runner-calibration').count(), 0);
    assert.equal(await section.getByText('Corridas por semana').count(), 0);
    if (process.env.CADENCIA_SCREENSHOT_DIR) await section.screenshot({ path: process.env.CADENCIA_SCREENSHOT_DIR + '/runner-profile-athlete.png' });
  });

  assert.deepEqual(pageErrors, []);
});
