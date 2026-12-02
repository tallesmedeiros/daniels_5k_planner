import test from 'node:test';
import assert from 'node:assert/strict';
import { createExecutionUI, renderExecutionComparison, renderExecutionComments, renderExecutionAdherence } from '../public/execution-ui.mjs';

test('comparação não apresenta dados ausentes como zero e preserva zero medido', () => {
  const html = renderExecutionComparison({
    planned: { durationSeconds: 3600, distanceMeters: null, loadPoints: null },
    actual: { durationSeconds: 3000, distanceMeters: null, loadPoints: 0, activityCount: 1, methods: ['tss-power-np-v1'] },
    delta: { durationSeconds: -600, distanceMeters: null, loadPoints: null },
  });
  assert.match(html, /60 min/);
  assert.match(html, /50 min/);
  assert.match(html, /-10 min/);
  assert.match(html, /0 TSS/);
  assert.match(html, /Indisponível/);
  assert.doesNotMatch(html, /0 km/);
  assert.match(html, /TSS por potência normalizada/);
  assert.match(html, /Diferença = realizado − prescrito/);
});

test('comparação identifica estimativas e não mistura intensidades em HTML arbitrário', () => {
  const html = renderExecutionComparison({
    planned: { durationSeconds: 1800, durationEstimated: true, intensity: ['2 × 10 min <forte>'] },
    actual: { distanceMeters: 5000, distanceEstimated: true, intensity: ['<img src=x onerror=alert(1)>'], methods: ['tss-pace-estimate-v1'] },
    warnings: ['<script>alert(1)</script>'],
  });
  assert.equal((html.match(/<small>Estimativa<\/small>/g) || []).length, 2);
  assert.match(html, /5 km/);
  assert.match(html, /&lt;forte&gt;/);
  assert.match(html, /&lt;img/);
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>|<img/);
});

test('comentários escapam corpo e autor e distinguem papel de quem escreve', () => {
  const html = renderExecutionComments([
    { authorName: '<svg onload=alert(1)>', authorRole: 'coach', body: '<script>bad()</script>\nBoa sessão.', createdAt: '2026-12-01T12:00:00Z' },
    { authorName: 'Atleta', authorRole: 'athlete', body: 'RPE 7 & cansado', createdAt: 'invalid-date' },
  ]);
  assert.doesNotMatch(html, /<svg|<script>/);
  assert.match(html, /&lt;svg/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /RPE 7 &amp; cansado/);
  assert.match(html, /Treinador/);
  assert.match(html, /Atleta/);
  assert.match(html, /Data não informada/);
});

test('conversa vazia informa a vinculação à publicação', () => {
  assert.match(renderExecutionComments(), /Nenhum comentário nesta sessão e publicação/);
});

test('aderência separa não informado de não realizado e não cria porcentagem sem base', () => {
  const html = renderExecutionAdherence({ due: 0, reported: 0, completed: 0, partial: 0, substituted: 0, notDone: 0, unreported: 0, completionPercent: null });
  assert.match(html, /Ainda não informadas/);
  assert.match(html, /não realizadas/);
  assert.match(html, /Sessões futuras não entram/);
  assert.doesNotMatch(html, /Conclusão integral/);
});

test('aderência apresenta conclusão zero como resultado válido', () => {
  const html = renderExecutionAdherence({ due: 3, reported: 1, completed: 0, partial: 1, substituted: 0, notDone: 0, unreported: 2, completionPercent: 0 });
  assert.match(html, /Conclusão integral: 0%/);
  assert.match(html, /Ausência de registro não significa treino não realizado/);
});

async function openedFixture(t, changes = {}, apiOverride) {
  const originalDocument = globalThis.document;
  const dialog = { inert: false, querySelector: () => null, setAttribute() {}, removeAttribute() {} };
  globalThis.document = { querySelector: () => dialog };
  t.after(() => { globalThis.document = originalDocument; });
  let html = '';
  const payload = {
    planId: 'plan-1', athleteId: 'athlete-1', publicationVersion: 3, today: '2026-12-01',
    publications: [{ version: 3, publishedAt: '2026-11-30T12:00:00Z' }],
    permissions: { canRecord: true, canFeedback: true, canComment: true }, activities: [],
    adherence: { due: 1, reported: 0, completed: 0, partial: 0, substituted: 0, notDone: 0, unreported: 1 },
    sessions: [{ id: 'session-1', date: '2026-12-01', week: 1, session: { sport: 'run' }, prescription: { name: 'Corrida <script>x</script>' }, execution: null, comparison: {}, comments: [] }],
    ...changes,
  };
  const ui = createExecutionUI({ api: apiOverride || (async () => payload), openDialog: text => { html = text; }, closeDialog() {}, toast() {} });
  await ui.open('plan-1', { sessionId: 'session-1' });
  return { html, ui, dialog };
}

test('treinador vê retorno do atleta sem controles para alterá-lo', async t => {
  const { html, dialog } = await openedFixture(t, { permissions: { canRecord: true, canFeedback: false, canComment: true } });
  assert.match(html, /name="execution.status"/);
  assert.match(html, /Somente o atleta pode preencher ou alterar/);
  assert.doesNotMatch(html, /name="feedback.rpe"/);
  assert.match(html, /Salvar execução<\/button>/);
  assert.match(html, /name="comment.body"/);
  assert.match(html, /Corrida &lt;script&gt;x&lt;\/script&gt;/);
  assert.equal(dialog.inert, false);
});

test('sessão futura permite conversa mas impede registro e atividade rápida', async t => {
  const { html } = await openedFixture(t, { today: '2026-11-30' });
  assert.match(html, /fieldset class="execution-fieldset" disabled/);
  assert.match(html, /Sessão futura/);
  assert.match(html, /name="comment.body"/);
  assert.doesNotMatch(html, /id="execution-quick-form"/);
  assert.doesNotMatch(html, /Salvar execução e retorno<\/button>/);
});

test('histórico privado somente leitura não expõe escrita de retorno nem conversa', async t => {
  const { html } = await openedFixture(t, { permissions: { canRecord: false, canFeedback: false, canComment: false } });
  assert.match(html, /somente para consulta/);
  assert.doesNotMatch(html, /id="execution-comment-form"/);
  assert.doesNotMatch(html, /id="execution-quick-form"/);
});

test('falha ao carregar mostra erro escapado e permite tentar novamente', async t => {
  const { html, dialog } = await openedFixture(t, {}, async () => { throw Error('<img onerror=bad()> Falhou'); });
  assert.match(html, /&lt;img onerror=bad\(\)&gt;/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /execution-retry-open/);
  assert.equal(dialog.inert, false);
});
