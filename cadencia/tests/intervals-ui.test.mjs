import test from 'node:test';
import assert from 'node:assert/strict';
import { renderIntervalsCard, renderIntervalsHistory, lineChart, safeIntervalsAuthorizationUrl, intervalsCallbackNotice, createIntervalsUI } from '../public/intervals-ui.mjs';

const base = { provider: 'intervals', available: true, connected: false, status: 'disconnected', historyMonths: [1, 3, 6, 12, 24], defaultMonths: 12, counts: { wellnessDays: 0, activities: 0 } };

test('cartão: só o atleta vê; conecta apenas pela autorização do intervals.icu', () => {
  assert.equal(renderIntervalsCard(base, { role: 'coach' }), '');
  const html = renderIntervalsCard(base, { role: 'athlete' });
  assert.match(html, />Conectar intervals\.icu<\/button>/);
  assert.match(html, /nunca pede sua senha nem sua chave de API/);
  assert.doesNotMatch(html, /type="password"|name="apiKey"/);
  assert.match(html, /name="consent" required/);
  assert.match(html, /<option value="12" selected>12 meses<\/option>/);
  assert.match(html, /Ao conectar, você autoriza o Cadencia a acessar/);
  assert.match(html, /aviso de privacidade desta instalação ainda não foi publicado/);
  const withPrivacy = renderIntervalsCard({ ...base, privacy: { url: 'https://cadencia.example/privacidade', contact: 'dados@cadencia.example' } }, { role: 'athlete' });
  assert.match(withPrivacy, /href="https:\/\/cadencia\.example\/privacidade"/);
  assert.match(withPrivacy, /mailto:dados@cadencia\.example/);
  const retained = renderIntervalsCard({ ...base, counts: { wellnessDays: 30, activities: 12 }, historyFrom: '2026-01-01', historyTo: '2026-03-01' }, { role: 'athlete' });
  assert.match(retained, /Histórico mantido/);
  assert.match(retained, /data-intervals-action="remove-history"/);
  const off = renderIntervalsCard({ ...base, available: false, setupProblem: 'Defina INTERVALS_CLIENT_ID.' }, { role: 'athlete' });
  assert.match(off, /Configuração pendente: Defina INTERVALS_CLIENT_ID\./);
  assert.match(off, /ainda não habilitou/);
  assert.match(off, /intervals\.icu\/oauth\/apply/);
  assert.match(off, /INTERVALS_CLIENT_SECRET/);
});

test('cartão conectado: fatos, consentimento, ações e confirmação de desconexão', () => {
  const status = { ...base, connected: true, status: 'connected', scopes: ['ACTIVITY:READ', 'WELLNESS:READ', 'SETTINGS:READ'], sportSettings: [{ sport: 'run', types: ['Run'], lthr: 170, thresholdPace: 255, ftp: null, maxHr: null }, { sport: 'swim', types: ['Swim'], thresholdPace: 900 }], shareWithCoach: true, historyFrom: '2025-12-22', historyTo: '2026-12-22', lastSyncAt: '2026-12-22T10:00:00Z', counts: { wellnessDays: 340, activities: 212 } };
  const html = renderIntervalsCard(status, { role: 'athlete' });
  assert.match(html, /Leitura de atividades, bem-estar e limiares/);
  assert.doesNotMatch(html, /intervals-partial/);
  const partial = renderIntervalsCard({ ...status, missingParts: ['wellness'], syncPending: true, athleteName: 'Conta <A>' }, { role: 'athlete' });
  assert.match(partial, /Você não autorizou a leitura de bem-estar \(wellness\)/);
  assert.match(partial, /data-intervals-action="reauthorize"/);
  assert.match(partial, /Importação em andamento/);
  assert.match(partial, /Conta &lt;A&gt;/);
  assert.match(html, /FC de limiar 170 bpm · ritmo de limiar 4:15 \/km/);
  assert.match(html, /ritmo de limiar 1:30 \/100 m/);
  assert.match(html, /pelo Strava não são repassadas/);
  assert.match(html, /22\/12\/2025 a 22\/12\/2026/);
  assert.match(html, /data-intervals-share checked/);
  assert.match(html, />Sincronizar agora</);
  assert.doesNotMatch(html, /Desconectar e remover/);
  const confirm = renderIntervalsCard(status, { role: 'athlete', confirming: true });
  assert.match(confirm, /Desconectar e manter o histórico/);
  assert.match(confirm, /data-intervals-action="confirm-disconnect-remove"/);
  const revoked = renderIntervalsCard({ ...status, connected: false, status: 'reauthorize', lastError: '<b>revogada</b>' }, { role: 'athlete' });
  assert.match(revoked, /autorize de novo/);
  assert.match(revoked, />Reconectar intervals\.icu<\/button>/);
  assert.doesNotMatch(revoked, /<button class="btn primary" type="submit" disabled>/);
  assert.match(revoked, /&lt;b&gt;revogada&lt;\/b&gt;/);
});

test('URLs de autorização e avisos de retorno', () => {
  assert.equal(safeIntervalsAuthorizationUrl('https://intervals.icu/oauth/authorize?state=x'), 'https://intervals.icu/oauth/authorize?state=x');
  assert.equal(safeIntervalsAuthorizationUrl('https://intervals.icu.evil.example/oauth/authorize'), null);
  assert.equal(safeIntervalsAuthorizationUrl('javascript:alert(1)'), null);
  assert.match(intervalsCallbackNotice('intervals', 'connected'), /conectado/);
  assert.equal(intervalsCallbackNotice('polar', 'connected'), '');
  assert.equal(intervalsCallbackNotice('intervals', 'unknown'), '');
});

test('gráfico: lacunas interrompem a linha em vez de ligar dias distantes', () => {
  const days = [{ date: '2026-01-01', ctl: 10 }, { date: '2026-01-02', ctl: null }, { date: '2026-01-03', ctl: 12 }, { date: '2026-01-04', ctl: 13 }];
  const svg = lineChart(days, { ctl: { label: 'CTL', color: '#000' } }, { label: 'teste' });
  const path = svg.match(/<path d="([^"]+)"/)[1];
  assert.equal(path.match(/M/g).length, 2);
  assert.equal(path.match(/L/g).length, 1);
  assert.match(svg, /role="img" aria-label="teste"/);
  assert.match(lineChart([{ date: '2026-01-01', ctl: null }], { ctl: { label: 'CTL', color: '#000' } }), /Sem valores/);
});

const day = (date, values = {}) => ({ date, ctl: null, atl: null, form: null, rampRate: null, load: 0, activityCount: 0, activitiesWithoutLoad: 0, hrv: null, restingHR: null, sleepHours: null, ...values });

test('histórico: privacidade, ausência de dados e condição inicial', () => {
  assert.match(renderIntervalsHistory({ shared: false, connected: true, days: [] }), /não autorizou o compartilhamento/);
  assert.match(renderIntervalsHistory({ shared: false, connected: false, days: [] }), /ainda não conectou/);
  assert.match(renderIntervalsHistory({ shared: true, own: true, connected: false, days: [day('2026-01-01')] }), /Conecte o intervals\.icu em Integrações/);
  // The coach can tell apart: not connected, revoked, not granted, sync failing, and no data.
  assert.match(renderIntervalsHistory({ shared: false, connected: false, status: 'reauthorize', days: [] }), /precisa reconectar/);
  const empty = { shared: true, own: false, connected: true, status: 'connected', days: [day('2026-01-01')] };
  assert.match(renderIntervalsHistory({ ...empty, parts: { activities: true, wellness: true, settings: true } }), /Sem atividades nem dados de bem-estar importados neste período/);
  const notGranted = renderIntervalsHistory({ ...empty, parts: { activities: true, wellness: false, settings: false } });
  assert.match(notGranted, /não autorizou a leitura de bem-estar \(wellness\) e limiares/);
  assert.match(renderIntervalsHistory({ ...empty, parts: { activities: false, wellness: false, settings: true } }), /não autorizou atividades nem bem-estar/);
  assert.match(renderIntervalsHistory({ ...empty, syncError: true }), /última sincronização com o intervals\.icu falhou/);

  const days = [day('2026-01-01'), day('2026-01-02', { ctl: 50, atl: 60, form: -10, hrv: 62, restingHR: 48, load: 80, activitiesWithoutLoad: 1 }), day('2026-01-03', { ctl: 51, atl: 55, form: -4, hrv: 64 })];
  const history = { shared: true, own: false, connected: true, days, summary: { latest: { date: '2026-01-03', ctl: 51, atl: 55, form: -4, rampRate: 1.5 }, hrv7: 63 }, baselineSuggestion: { date: '2026-01-02', ctl: 50, atl: 60, reason: 'before-first-activity' }, currentBaseline: null, canApplyBaseline: true };
  const html = renderIntervalsHistory(history, { days: 180 });
  assert.equal((html.match(/<svg class="intervals-chart"/g) || []).length, 2);
  assert.match(html, /TSB \(CTL − ATL\)<\/span><strong>-4</);
  assert.match(html, /dia anterior à primeira atividade registrada no Cadencia/);
  assert.match(html, /data-intervals-action="baseline" data-date="2026-01-02"/);
  assert.match(html, /80\*/, 'dia com atividade sem carga é marcado');
  assert.match(renderIntervalsHistory({ ...history, canApplyBaseline: false }), /definida pelo treinador/);
  const applied = renderIntervalsHistory({ ...history, currentBaseline: { date: '2026-01-02', ctl: 50, atl: 60, source: 'intervals.icu' } });
  assert.doesNotMatch(applied, /data-intervals-action="baseline"/);
  assert.match(applied, /\(do intervals\.icu\)/);
});

test('controlador: o histórico é buscado uma vez por atleta e período', async () => {
  const calls = [];
  const ui = createIntervalsUI({ api: async path => { calls.push(path); return { shared: true, own: true, connected: true, days: [day('2026-01-01', { ctl: 40, atl: 40, form: 0 })], summary: {} }; } });
  assert.match(ui.renderHistory('athlete-1'), /Carregando/);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.match(ui.renderHistory('athlete-1'), /Carga, condicionamento e forma/);
  assert.deepEqual(calls, ['/api/athletes/athlete-1/intervals?days=180']);
  ui.renderHistory('athlete-2');
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(calls, ['/api/athletes/athlete-1/intervals?days=180', '/api/athletes/athlete-2/intervals?days=180']);
  assert.equal(ui.renderHistory(null), '');
  assert.equal(await ui.refresh({ role: 'coach', render: false }), false);
  assert.equal(ui.render(), '');
});
