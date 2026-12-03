import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSessionComparison, buildAdherence } from '../public/execution.mjs';
import { estimatePlannedTss } from '../public/training-load.mjs';

const block = (value, unit = 'min', prescription = 'pace', intensity = { paceFast: '05:00', paceSlow: '05:00' }) => ({ stage: 'main', kind: 'continuous', work: { value, unit }, prescription, intensity });
const run = (...blocks) => ({ name: 'Corrida', sport: 'run', classification: 'E', blocks });
const load = (points = 50, method = 'tss-pace-estimate-v1') => ({ available: true, points, method, estimated: true });
const activity = (input = {}, overrides = {}) => ({ id: 'a', name: 'Corrida realizada', input: { sport: 'run', durationSeconds: 1800, paceSecondsPerKm: 300, ...input }, load: load(), ...overrides });

test('comparison uses full durations, explicitly estimated distances and signed deltas', () => {
  const result = buildSessionComparison(run(block(30)), load(), [activity({ durationSeconds: 2100, distanceMeters: 6500 })]);
  assert.equal(result.planned.durationSeconds, 1800);
  assert.equal(result.planned.distanceMeters, 6000);
  assert.equal(result.planned.distanceEstimated, true);
  assert.equal(result.actual.distanceMeters, 6500);
  assert.equal(result.actual.distanceEstimated, false);
  assert.deepEqual(result.delta, { durationSeconds: 300, distanceMeters: 500, loadPoints: 0 });
});

test('no activities leaves actual totals unavailable, not zero', () => {
  const result = buildSessionComparison(run(block(30)), load(), []);
  assert.equal(result.actual.durationSeconds, null);
  assert.equal(result.actual.distanceMeters, null);
  assert.equal(result.actual.loadPoints, null);
  assert.equal(result.delta.loadPoints, null);
});

test('multiple activity records add once and preserve method provenance', () => {
  const a = activity(), b = activity({}, { id: 'b' });
  const result = buildSessionComparison(run(block(60)), load(100), [a, b, a]);
  assert.equal(result.actual.activityCount, 2);
  assert.equal(result.actual.durationSeconds, 3600);
  assert.equal(result.actual.distanceMeters, 12000);
  assert.equal(result.actual.loadPoints, 100);
  assert.deepEqual(result.actual.methods, ['tss-pace-estimate-v1']);
});

test('partial duration and distance in a mixed prescription are not labelled complete', () => {
  const result = buildSessionComparison(run(block(10, 'min', 'rpe', { rpe: 4 }), block(2, 'km', 'rpe', { rpe: 6 })), null, []);
  assert.equal(result.planned.durationSeconds, null);
  assert.equal(result.planned.distanceMeters, null);
  assert.equal(result.planned.knownDurationSeconds, 600);
  assert.equal(result.planned.knownDistanceMeters, 2000);
  assert.ok(result.warnings.some(w => w.includes('subtotal')));
});

test('frozen publication pace can estimate a zone distance without current metrics', () => {
  const frozen = { ...load(), durationMinutes: 30, blocks: [{ durationSeconds: 1800, intensity: 360, intensityUnit: 's/km' }] };
  const result = buildSessionComparison(run(block(30, 'min', 'zone', { zone: 'E' })), frozen, []);
  assert.equal(result.planned.distanceMeters, 5000);
  assert.equal(result.planned.method, 'tss-pace-estimate-v1');
});

test('intervals count recoveries exactly and do not assume their unknown pace', () => {
  const interval = { ...block(1, 'km'), kind: 'interval', reps: 3, recovery: { value: 2, unit: 'min' }, lastRecovery: false };
  const result = buildSessionComparison(run(interval), null, []);
  assert.equal(result.planned.durationSeconds, 1140);
  assert.equal(result.planned.distanceMeters, null);
  assert.equal(result.planned.knownDistanceMeters, 3000);
});

test('legacy load and missing load do not fabricate numeric TSS differences', () => {
  const result = buildSessionComparison(run(block(30)), load(80, 'normalized-block-load-v1'), [activity()]);
  assert.equal(result.planned.loadPoints, null);
  assert.equal(result.delta.loadPoints, null);
  const missing = buildSessionComparison(run(block(60)), load(100), [activity(), activity({}, { id: 'b', load: { available: false, points: null } })]);
  assert.equal(missing.actual.loadPoints, null);
  assert.equal(missing.actual.knownLoadPoints, 50);
});

test('different pace and HR load methods are displayed without a false numeric difference', () => {
  const result = buildSessionComparison(run(block(30)), load(), [activity({}, { load: load(65, 'tss-hr-estimate-v1') })]);
  assert.equal(result.actual.loadPoints, 65);
  assert.equal(result.delta.loadPoints, null);
  assert.ok(result.warnings.some(w => w.includes('métodos')));
});

test('cycling planned mean-power estimates can be compared with actual NP with context', () => {
  const p = { sport: 'bike', blocks: [block(60, 'min', 'power', { powerMin: 180, powerMax: 220 })] };
  const a = activity({ sport: 'bike', durationSeconds: 3600, normalizedPowerWatts: 210, paceSecondsPerKm: undefined }, { load: load(75, 'tss-power-np-v1') });
  const result = buildSessionComparison(p, load(64, 'tss-power-average-estimate-v1'), [a]);
  assert.equal(result.delta.loadPoints, 11);
  assert.equal(result.actual.distanceMeters, null);
  assert.equal(result.planned.distanceMeters, null);
  assert.ok(result.warnings.some(w => w.includes('variantes')));
});

test('deleted linked records make actual totals incomplete and keep known subtotals', () => {
  const result = buildSessionComparison(run(block(30)), load(), [activity()], { missingActivityCount: 1 });
  assert.equal(result.actual.durationSeconds, null);
  assert.equal(result.actual.loadPoints, null);
  assert.equal(result.actual.knownLoadPoints, 50);
  assert.equal(result.actual.missingActivityCount, 1);
});

test('substitution across modalities does not compare distance or load as equivalent', () => {
  const result = buildSessionComparison(run(block(30)), load(), [activity({ sport: 'bike', distanceMeters: 20000 })]);
  assert.equal(result.delta.distanceMeters, null);
  assert.equal(result.delta.loadPoints, null);
  assert.equal(result.delta.durationSeconds, 0);
});

test('unreliable pace never invents actual distance; an explicit measurement is preserved', () => {
  let result = buildSessionComparison(run(block(30)), load(), [activity({ paceReliable: false })]);
  assert.equal(result.actual.distanceMeters, null);
  result = buildSessionComparison(run(block(30)), load(), [activity({ paceReliable: false, distanceMeters: 5500 })]);
  assert.equal(result.actual.distanceMeters, 5500);
  assert.ok(result.actual.intensity[0].includes('não confiável'));
});

test('adherence keeps no-report distinct from skipped and excludes future sessions', () => {
  const states = ['completed', 'partial', 'substituted', 'not_done', 'unreported'];
  const rows = states.map(status => ({ date: '2026-11-01', execution: { status } }));
  rows.push({ date: '2026-12-03', execution: { status: 'completed' } });
  assert.deepEqual(buildAdherence(rows, '2026-12-01'), { due: 5, reported: 4, completed: 1, partial: 1, substituted: 1, notDone: 1, unreported: 1, completionPercent: 20, reportingPercent: 80 });
  assert.equal(buildAdherence([], '2026-12-01').completionPercent, null);
});

test('strength planning uses HR when available without converting PSE into TSS', () => {
  const p = { sport: 'strength', blocks: [block(30, 'min', 'hr', { hrMin: 150, hrMax: 150 })] };
  const result = estimatePlannedTss(p, { LTHR: 150 });
  assert.equal(result.available, true);
  assert.equal(result.points, 50);
  assert.equal(result.source, 'planned');
  assert.ok(result.warnings.some(w => w.includes('muscular')));
  p.blocks[0] = block(30, 'min', 'rpe', { rpe: 6 });
  const missing = estimatePlannedTss(p, { LTHR: 150 });
  assert.equal(missing.available, false);
  assert.equal(missing.durationMinutes, 30);
  assert.match(missing.reason, /PSE/);
});

test('comparison does not mutate prescriptions, load snapshots or records', () => {
  const p = run(block(30)), l = load(), activities = [activity()];
  const original = structuredClone([p, l, activities]);
  buildSessionComparison(p, l, activities);
  assert.deepEqual([p, l, activities], original);
});
