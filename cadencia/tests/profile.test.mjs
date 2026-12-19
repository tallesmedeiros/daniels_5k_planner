import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateAssessment, assessmentStatus, METRIC_INFO } from '../public/fitness.mjs';
import { parseThresholdPace, formatThresholdPace, renderProfile } from '../public/profile-ui.mjs';

test('threshold pace input keeps minutes and seconds distinct from decimal minutes', () => {
  assert.equal(parseThresholdPace('4:30'), 270);
  assert.equal(parseThresholdPace(' 04:05 '), 245);
  assert.equal(parseThresholdPace('2:00'), 120);
  assert.equal(parseThresholdPace('30:00'), 1800);
  for (const input of ['4.30', '4,30', '270', '4:5', '4:60', '1:59', '30:01', '90:00', '-4:30', '', null, 270]) {
    assert.throws(() => parseThresholdPace(input));
  }
});

test('threshold pace display carries rounded seconds and round-trips every whole-second valid pace', () => {
  assert.equal(formatThresholdPace(239.6), '4:00');
  assert.equal(formatThresholdPace(270), '4:30');
  for (let value = 120; value <= 1800; value++) assert.equal(parseThresholdPace(formatThresholdPace(value)), value);
  for (const value of [null, undefined, NaN, Infinity, -1, 0, '270']) assert.equal(formatThresholdPace(value), '—');
});

test('new threshold metrics accept only manual values within their own units and limits', () => {
  for (const [metric, minimum, maximum, unit] of [['LTP', 120, 1800, 's/km'], ['LTHR', 40, 230, 'bpm']]) {
    assert.equal(METRIC_INFO[metric].unit, unit);
    for (const value of [minimum, (minimum + maximum) / 2, maximum]) {
      const assessment = calculateAssessment({ metric, method: 'manual', value });
      assert.equal(assessment.metric, metric);
      assert.equal(assessment.method, 'manual');
      assert.equal(assessment.value, value);
      assert.equal(assessment.unit, unit);
    }
    for (const value of [minimum - 0.01, maximum + 0.01, '170', null, NaN, Infinity]) {
      assert.throws(() => calculateAssessment({ metric, method: 'manual', value }), error => error.status === 422);
    }
    for (const method of ['race', 'critical', 'ftp20', 'VDOT', 'CS']) {
      assert.throws(() => calculateAssessment({ metric, method, value: minimum, raceDistanceMeters: 5000, raceTimeSeconds: 1200 }), error => error.status === 422);
    }
  }
});

test('threshold review becomes due on the configured 84th calendar day', () => {
  for (const metric of ['LTP', 'LTHR']) {
    const assessment = { metric, value: metric === 'LTP' ? 270 : 170, assessedAt: '2026-09-07' };
    assert.equal(assessmentStatus(assessment, { now: '2026-11-29' }).status, 'current');
    assert.equal(assessmentStatus(assessment, { now: '2026-11-30' }).status, 'due');
  }
});

const profileData = () => ({
  profile: { name: 'Atleta <script>alert(1)</script>', availability: null, runBasis: 'CS', bikeBasis: 'CP' },
  metrics: {
    LTP: { metric: 'LTP', value: 270, unit: 's/km', method: 'manual', assessedAt: '2026-09-07' },
    LTHR: { metric: 'LTHR', value: 170, unit: 'bpm', method: 'manual', assessedAt: '2026-11-10' },
  },
  alerts: [{ metric: 'LTP', status: 'due', ageDays: 84, reviewDays: 84 }],
  assessments: [{ metric: 'LTP', value: 270, unit: 's/km', method: 'manual', assessedAt: '2026-09-07', notes: '<img src=x onerror=alert(1)>', recordedByName: '<b>Treinador</b>' }],
});

test('athlete read-only profile exposes threshold values and history without editing controls', () => {
  const html = renderProfile(profileData());
  assert.match(html, /4:30 <small>min\/km<\/small>/);
  assert.match(html, /170 <small>bpm<\/small>/);
  assert.match(html, /4:30 min\/km<\/span>/);
  assert.match(html, /Reavaliar/);
  assert.doesNotMatch(html, /data-profile-action="assess"|id="profile-settings"|id="profile-preferences"/);
  assert.doesNotMatch(html, /<script>|<img|<b>Treinador/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /&lt;img/);
  assert.match(html, /&lt;b&gt;Treinador/);
});

test('coach profile preserves seven review settings and identifies old selectors as legacy', () => {
  const html = renderProfile(profileData(), { canManageFitness: true });
  assert.equal((html.match(/data-profile-action="assess"/g) || []).length, 7);
  assert.equal((html.match(/value="84"/g) || []).length, 7);
  for (const metric of ['CSS', 'LTP', 'LTHR', 'VDOT', 'FTP', 'CP', 'CS']) assert.match(html, new RegExp(`name="review-${metric}"`));
  assert.match(html, /Corrida · referência legada/);
  assert.match(html, /Ciclismo · referência legada/);
  assert.match(html, /Elas não mudam as referências usadas pelo novo TSS/);
  assert.match(html, /Ciclismo usa FTP/);
  assert.match(html, /sem conversão automática de VDOT ou velocidade crítica/);
});

test('perfil mantém avatar e identifica estimativa de treino e limitações também no histórico', () => {
  const data = profileData();
  data.profile.appearance = { kind: 'avatar', avatar: 'cyclist', color: 'amber' };
  const estimated = { metric: 'VDOT', value: 48, unit: 'pontos', method: 'training-estimate', assessedAt: '2026-11-30', details: { eligibleSessions: 4, eligibleDays: 3, algorithmVersion: 1, warnings: ['Esforço máximo precisa ser confirmado.', '<script>unsafe</script>'] } };
  data.metrics.VDOT = estimated; data.assessments.push(estimated);
  const html = renderProfile(data);
  assert.match(html, /avatar-amber/); assert.match(html, /🚴/);
  assert.equal((html.match(/Estimativa de treino aceita após revisão/g) || []).length, 2);
  assert.equal((html.match(/Não é uma medição laboratorial/g) || []).length, 2);
  assert.match(html, /4 sessões elegíveis em 3 dias/); assert.match(html, /Algoritmo: versão 1/);
  assert.match(html, /Esforço máximo precisa ser confirmado/);
  assert.match(html, /&lt;script&gt;unsafe/); assert.doesNotMatch(html, /<script>/);
});

test('same-date assessment history uses server sequence without losing bigint precision', () => {
  const data = profileData();
  data.assessments = [
    { metric: 'LTP', value: 275, assessedAt: '2026-11-01', createdAt: '2026-11-03', recordOrder: '9007199254740992', notes: 'OLDER_RECORD' },
    { metric: 'LTP', value: 270, assessedAt: '2026-11-01', createdAt: '2026-11-02', recordOrder: '9007199254740993', notes: 'NEWER_RECORD' },
  ];
  const html = renderProfile(data);
  assert.ok(html.indexOf('NEWER_RECORD') < html.indexOf('OLDER_RECORD'));
});
