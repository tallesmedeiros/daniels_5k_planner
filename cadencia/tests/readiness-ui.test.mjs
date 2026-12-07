import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadinessUI, renderReadinessNotice, renderReadinessPanel } from '../public/readiness-ui.mjs';

const today = '2026-12-07';
const sample = { date:today, sleepQuality:2, fatigue:4, discomfort:0, version:1 };
const owned = {
  athlete: { id:'me', name:'<script>alert(1)</script>' }, today, historyDays:14,
  status:'reported', latest:sample, entries:[sample], canEdit:true,
  lastSessionRpe:{ date:'2026-12-02', value:5 },
  sharing:{ enabled:false, coachId:'coach', coachName:'<img src=x>', version:0 },
};

test('private and stale views are neutral and coaches never get write controls', () => {
  const privateView = renderReadinessPanel({ ...owned, canEdit:false, status:'private' });
  assert.match(privateView,/O atleta pode optar por compartilhar/);
  assert.doesNotMatch(privateView,/Última PSE|Últimos 14|readiness-daily-form|data-readiness-sharing/);
  const latest = { ...sample, date:'2026-12-05' };
  const stale = renderReadinessPanel({ ...owned, canEdit:false, status:'stale', latest, entries:[latest] });
  assert.match(stale,/Ainda sem check-in de hoje\. Último registro em 05\/12\/2026/);
  assert.match(stale,/Última PSE após um treino/);
  assert.doesNotMatch(stale,/readiness-daily-form|data-readiness-sharing/);
});

test('athlete form preserves zero discomfort and explains exactly what the share action exposes', () => {
  const html = renderReadinessPanel(owned);
  assert.match(html,/Qualidade do sono.*Fadiga percebida.*Desconforto percebido/);
  assert.match(html,/<option value="0" selected>0 · Nenhum<\/option>/);
  assert.match(html,/últimos 14 dias de check-ins e a PSE recente registrada por você/);
  assert.match(html,/Compartilhar com meu treinador/);
  assert.doesNotMatch(html,/<script>|<img src=x>/);
  assert.match(renderReadinessPanel({ ...owned, sharing:{ ...owned.sharing, enabled:true } }),/Parar de compartilhar/);
});

test('contextual notice asks for review only for today with a relevant planned or recorded-load context', () => {
  assert.equal(renderReadinessNotice(owned),'');
  assert.equal(renderReadinessNotice({ ...owned, status:'private' },{ highVolume:true }),'');
  assert.equal(renderReadinessNotice({ ...owned, status:'stale' },{ upcomingQuality:true }),'');
  assert.equal(renderReadinessNotice({ ...owned, latest:{ ...sample, date:'2026-12-06' } },{ upcomingQuality:true }),'');
  assert.equal(renderReadinessNotice({ ...owned, latest:{ ...sample, sleepQuality:5, fatigue:2 } },{ upcomingQuality:true }),'');
  assert.match(renderReadinessNotice(owned,{ upcomingQuality:true, highVolume:true }),/sono ruim e fadiga alta.*treino de qualidade previsto e o volume recente acima da referência/);
});

test('switching athletes cannot repopulate the panel with an earlier response', async () => {
  let finish;
  const ui = createReadinessUI({ api: url => url.includes('/old/') ? new Promise(resolve => { finish = resolve; }) : Promise.resolve(owned) });
  const old = ui.open('old');
  assert.match(ui.render(),/Carregando check-in/);
  await ui.open('new',{ render:false });
  finish({ ...owned, athlete:{ id:'old', name:'previous athlete' } });
  assert.equal(await old,null);
  assert.equal(ui.getData(),owned);
  ui.reset();
  assert.equal(ui.getData(),null);
  assert.doesNotMatch(ui.render(),/Última PSE|readiness-daily-form/);
});

test('UI submits the current sharing version and the specific coach selected by the athlete', async () => {
  const calls = [], listeners = {};
  const ui = createReadinessUI({ api: async (url,options) => {
    calls.push({url,options});
    return options ? { ...owned, sharing:{ ...owned.sharing, enabled:true, version:1 } } : owned;
  } });
  await ui.open('me');
  const panel = {
    matches: () => true,
    querySelector: selector => ({ addEventListener: (event,callback) => { listeners[selector] = callback; } }),
  };
  ui.bind(panel);
  listeners['[data-readiness-sharing]']();
  await Promise.resolve();
  assert.deepEqual(calls.at(-1),{ url:'/api/athletes/me/readiness/sharing', options:{ method:'PUT', body:{ enabled:true, coachId:'coach', version:0 } } });
  assert.match(ui.render(),/Compartilhamento autorizado/);
  assert.match(ui.render(),/Parar de compartilhar/);
});
