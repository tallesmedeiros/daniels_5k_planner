import test from 'node:test';
import assert from 'node:assert/strict';
import { PHASES, validatePlan, validateSession, sessionTotals, isRestorablePlan } from '../public/validation.mjs';

const makeSession = () => ({
  name: '5 × 1.000 m', sport: 'run', classification: 'Q1', prescription: 'zone',
  reps: 5, warmup: { value: 15, unit: 'min' }, work: { value: 1000, unit: 'm' },
  recovery: { value: 0.4, unit: 'km' }, cooldown: { value: 10, unit: 'min' },
  lastRecovery: false, intensity: { zone: 'I' }, notes: 'Recuperação leve.',
});
const slots = () => [1, 3, 6].map((day, id) => ({ id, day, sport: id === 1 ? 'bike' : 'run' }));
const makePlan = () => ({
  name: 'Preparação 5 km', athlete: 'Atleta exemplo', start: '2026-11-30',
  totalWeeks: 2, frequency: 3,
  mesocycles: [{ id: 1, phase: 'Base', weeks: 1 }, { id: 2, phase: 'Taper', weeks: 1 }],
  schedule: { 1: slots(), 2: slots() },
});
const has = (errors, field) => errors.some(error => error.field === field);

test('exports the existing phase order', () => assert.deepEqual(PHASES, ['Base', 'EarlyQ', 'Threshold', 'Interval', 'Repetition', 'RS', 'Taper']));
test('accepts a two-week plan with three combined sessions each week', () => assert.deepEqual(validatePlan(makePlan()), []));
test('accepts a window entirely in Base, without requiring Taper', () => {
  const p = makePlan(); p.mesocycles = [{ phase: 'Base', weeks: 2 }];
  assert.deepEqual(validatePlan(p), []);
});
test('checks each week independently instead of averaging', () => {
  const p = makePlan(); p.schedule[1] = []; p.schedule[2] = [1, 2, 3, 4, 5, 6].map(day => ({ day, sport: 'run' }));
  assert.equal(has(validatePlan(p), 'schedule.1'), true);
});
test('accepts repeated days but rejects missing weeks, unsupported sports and days', () => {
  const p = makePlan(); delete p.schedule[2]; p.schedule[1] = [{ day: 1, sport: 'run' }, { day: 1, sport: 'bike' }, { day: 8, sport: 'unknown-sport' }];
  const e = validatePlan(p);
  for (const field of ['schedule.2', 'schedule.1.2.day', 'schedule.1.2.sport']) assert.equal(has(e, field), true);
});
test('rejects schedule keys outside the window', () => {
  const p = makePlan(); p.schedule[3] = slots();
  assert.equal(has(validatePlan(p), 'schedule.3'), true);
});
test('requires exact mesocycle totals and integer durations', () => {
  const p = makePlan(); p.mesocycles[1].weeks = 2;
  assert.equal(has(validatePlan(p), 'mesocycles'), true);
  p.mesocycles[1].weeks = 1.5;
  assert.equal(has(validatePlan(p), 'mesocycles.1.weeks'), true);
});
test('rejects reversed phases but accepts repeated adjacent phases', () => {
  const p = makePlan(); p.mesocycles = [{ phase: 'Taper', weeks: 1 }, { phase: 'Base', weeks: 1 }];
  assert.equal(has(validatePlan(p), 'mesocycles.1.phase'), true);
  p.mesocycles[0].phase = 'Base'; assert.deepEqual(validatePlan(p), []);
});
test('validates real Gregorian dates without timezone conversion', () => {
  for (const date of ['2026-02-29', '2026-04-31', '2026-13-01', '2026-00-01', '2026-01-00', '2026-1-01', '', '0000-01-01']) {
    const p = makePlan(); p.start = date; assert.equal(has(validatePlan(p), 'start'), true, date);
  }
  for (const date of ['2028-02-29', '2000-02-29', '2026-12-31']) {
    const p = makePlan(); p.start = date; assert.equal(has(validatePlan(p), 'start'), false, date);
  }
  const p = makePlan(); p.start = '2100-02-29'; assert.equal(has(validatePlan(p), 'start'), true);
});
test('rejects blank identity fields and numeric coercions', () => {
  const p = makePlan(); p.name = ' '; p.athlete = ''; p.totalWeeks = '2'; p.frequency = '3';
  for (const field of ['name', 'athlete', 'totalWeeks', 'frequency']) assert.equal(has(validatePlan(p), field), true);
});
test('validates the documented interface limits', () => {
  for (const value of [0, 1, 53, 2.5, NaN, Infinity, null, true]) { const p = makePlan(); p.totalWeeks = value; assert.equal(has(validatePlan(p), 'totalWeeks'), true); }
  for (const value of [0, 2, 29, 3.5, NaN, null, true]) { const p = makePlan(); p.frequency = value; assert.equal(has(validatePlan(p), 'frequency'), true); }
});
test('never throws on malformed plan containers', () => {
  for (const value of [null, undefined, [], 3, '', {}, { schedule: [] }, { mesocycles: [null] }]) assert.doesNotThrow(() => validatePlan(value));
});

test('accepts a complete real interval template', () => assert.deepEqual(validateSession(makeSession()), []));
test('adds mixed distance/time without inventing conversion', () => {
  assert.deepEqual(sessionTotals(makeSession()), { distanceM: 6600, durationMin: 25, recoveries: 4 });
});
test('counts final recovery only when explicitly included', () => {
  const s = makeSession(); s.lastRecovery = true;
  assert.deepEqual(sessionTotals(s), { distanceM: 7000, durationMin: 25, recoveries: 5 });
});
test('one repetition can have zero recoveries', () => {
  const s = makeSession(); s.reps = 1;
  assert.deepEqual(sessionTotals(s), { distanceM: 1000, durationMin: 25, recoveries: 0 });
});
test('supports decimal minute intervals and km warmup', () => {
  const s = makeSession(); s.warmup = { value: 2, unit: 'km' }; s.work = { value: 2.5, unit: 'min' }; s.recovery = { value: 1.25, unit: 'min' }; s.cooldown = { value: 500, unit: 'm' };
  assert.deepEqual(validateSession(s), []);
  assert.deepEqual(sessionTotals(s), { distanceM: 2500, durationMin: 17.5, recoveries: 4 });
});
test('rejects nonfinite, nonpositive and coerced stage values', () => {
  for (const value of [0, -1, NaN, Infinity, '', '15', null, true]) {
    const s = makeSession(); s.work.value = value;
    assert.equal(has(validateSession(s), 'work.value'), true);
  }
  const s = makeSession(); s.work.unit = 'hours'; assert.equal(has(validateSession(s), 'work.unit'), true);
});
test('rejects fractional repetitions and invalid required fields', () => {
  const s = makeSession(); s.name = ''; s.sport = 'unknown-sport'; s.classification = 'X'; s.reps = 2.5; s.lastRecovery = 'false'; s.notes = 12;
  for (const field of ['name', 'sport', 'classification', 'reps', 'lastRecovery', 'notes']) assert.equal(has(validateSession(s), field), true);
});
test('pace validates seconds, positive values and fast/slow direction', () => {
  const s = makeSession(); s.prescription = 'pace'; s.intensity = { paceFast: '04:00', paceSlow: '04:10' };
  assert.deepEqual(validateSession(s), []);
  s.intensity.paceFast = '04:60'; assert.equal(has(validateSession(s), 'intensity.paceFast'), true);
  s.intensity.paceFast = '00:00'; assert.equal(has(validateSession(s), 'intensity.paceFast'), true);
  s.intensity.paceFast = '05:00'; assert.equal(has(validateSession(s), 'intensity.paceSlow'), true);
});
test('bike cannot use running pace', () => {
  const s = makeSession(); s.sport = 'bike'; s.prescription = 'pace'; s.intensity = { paceFast: '04:00', paceSlow: '04:10' };
  assert.equal(has(validateSession(s), 'prescription'), true);
});
test('validates only the selected intensity mode', () => {
  const s = makeSession(); s.intensity = { zone: 'I', hrMin: -5, paceFast: 'bad', rpe: 100 };
  assert.deepEqual(validateSession(s), []);
  s.prescription = 'rpe'; assert.equal(has(validateSession(s), 'intensity.rpe'), true);
  s.intensity.rpe = 0; assert.deepEqual(validateSession(s), []);
  s.intensity.rpe = 10; assert.deepEqual(validateSession(s), []);
});
test('heart rate bounds and ordering are checked', () => {
  const s = makeSession(); s.prescription = 'hr'; s.intensity = { hrMin: 140, hrMax: 160 };
  assert.deepEqual(validateSession(s), []);
  s.intensity.hrMin = 170; assert.equal(has(validateSession(s), 'intensity.hrMax'), true);
  s.intensity = { hrMin: 39, hrMax: 231 };
  assert.equal(has(validateSession(s), 'intensity.hrMin'), true); assert.equal(has(validateSession(s), 'intensity.hrMax'), true);
});
test('validators do not mutate their inputs', () => {
  const p = makePlan(); const s = makeSession(); const before = JSON.stringify([p, s]);
  validatePlan(p); validateSession(s); sessionTotals(s);
  assert.equal(JSON.stringify([p, s]), before);
});
test('partial session drafts remain safe for live totals', () => {
  assert.deepEqual(sessionTotals(null), { distanceM: 0, durationMin: 0, recoveries: 0 });
  assert.deepEqual(sessionTotals({ reps: -1, lastRecovery: true, work: { value: Infinity, unit: 'm' } }), { distanceM: 0, durationMin: 0, recoveries: 0 });
  for (const value of [null, undefined, [], 3, '', {}, { warmup: [] }]) assert.doesNotThrow(() => validateSession(value));
});

const knownIds = new Set(['BASE_EASY_40', 'I_5x1000']);
function restorableDraft() {
  const p = makePlan();
  p.schema = 1;
  p.completed = false;
  p.mesocycles.forEach((block, index) => { block.id = `meso-${index}`; });
  for (const [week, sessions] of Object.entries(p.schedule)) sessions.forEach((s, i) => {
    s.id = `session-${week}-${i}`; s.templateId = 'BASE_EASY_40'; s.sport = 'run'; s.classification = 'E';
  });
  return p;
}
test('restores a complete draft with Set or array template IDs', () => {
  assert.equal(isRestorablePlan(restorableDraft(), knownIds), true);
  assert.equal(isRestorablePlan(restorableDraft(), [...knownIds]), true);
});
test('restores underfilled weeks without requiring completed plans', () => {
  const p = restorableDraft(); p.schedule[1] = []; p.schedule[2] = p.schedule[2].slice(0, 1);
  assert.equal(isRestorablePlan(p, knownIds), true);
});
test('restores valid custom sessions without a template reference', () => {
  const p = restorableDraft(); const s = p.schedule[1][0];
  delete s.templateId; s.custom = makeSession(); s.classification = 'Q1';
  assert.equal(isRestorablePlan(p, knownIds), true);
  s.custom.intensity = null; assert.equal(isRestorablePlan(p, knownIds), false);
});
test('never restores unknown templates or replaces missing references', () => {
  const p = restorableDraft(); p.schedule[1][0].templateId = 'no-longer-available';
  assert.equal(isRestorablePlan(p, knownIds), false);
  delete p.schedule[1][0].templateId; assert.equal(isRestorablePlan(p, knownIds), false);
});
test('rejects malformed custom values and conflicting wrapper metadata', () => {
  for (const custom of [null, {}, [], 'bad']) {
    const p = restorableDraft(); p.schedule[1][0].custom = custom;
    assert.equal(isRestorablePlan(p, knownIds), false);
  }
  const p = restorableDraft(); p.schedule[1][0].custom = makeSession();
  assert.equal(isRestorablePlan(p, knownIds), false); // Q1 inside, E outside.
});
test('rejects unsafe and duplicated IDs across the entire draft', () => {
  for (const id of ['<img src=x>', 'a" onclick="alert(1)', '', 1, null, 'x'.repeat(201)]) {
    const p = restorableDraft(); p.schedule[1][0].id = id;
    assert.equal(isRestorablePlan(p, knownIds), false);
  }
  const p = restorableDraft(); p.schedule[2][0].id = p.schedule[1][0].id;
  assert.equal(isRestorablePlan(p, knownIds), false);
  p.schedule[2][0].id = p.mesocycles[0].id; assert.equal(isRestorablePlan(p, knownIds), false);
  const q = restorableDraft(); q.mesocycles[1].id = q.mesocycles[0].id;
  assert.equal(isRestorablePlan(q, knownIds), false);
});
test('rejects unsafe classifications, wrong versions and invalid completion flags', () => {
  const p = restorableDraft(); p.schedule[1][0].classification = '<img onerror=alert(1)>';
  assert.equal(isRestorablePlan(p, knownIds), false);
  for (const [key, value] of [['schema', 2], ['schema', '1'], ['completed', 'true'], ['completed', null]]) {
    const q = restorableDraft(); q[key] = value; assert.equal(isRestorablePlan(q, knownIds), false);
  }
});
test('rejects malformed, missing, overfull or out-of-window weekly arrays', () => {
  for (const replacement of [undefined, null, {}, 'bad', Array(29).fill(null)]) {
    const p = restorableDraft(); p.schedule[1] = replacement;
    assert.equal(isRestorablePlan(p, knownIds), false);
  }
  const p = restorableDraft(); p.schedule[0] = []; assert.equal(isRestorablePlan(p, knownIds), false);
});
test('preserves all non-frequency consistency checks during restoration', () => {
  const mutations = [
    p => { p.start = '2026-02-30'; },
    p => { p.frequency = 2; },
    p => { p.mesocycles[0].weeks = 2; },
    p => { p.mesocycles[0].phase = 'Taper'; p.mesocycles[1].phase = 'Base'; },
    p => { p.schedule[1][0].time = '24:01'; },
    p => { p.schedule[1][0].sport = 'unknown-sport'; },
  ];
  for (const mutate of mutations) { const p = restorableDraft(); mutate(p); assert.equal(isRestorablePlan(p, knownIds), false); }
});
test('checks stored string limits', () => {
  for (const field of ['name', 'athlete']) {
    const p = restorableDraft(); p[field] = 'x'.repeat(101); assert.equal(isRestorablePlan(p, knownIds), false);
  }
  for (const [field, size] of [['name', 101], ['notes', 1201]]) {
    const p = restorableDraft(); const s = p.schedule[1][0]; s.custom = makeSession(); s.classification = 'Q1'; s.custom[field] = 'x'.repeat(size);
    assert.equal(isRestorablePlan(p, knownIds), false);
  }
});
test('restoration checks fail safely for unrelated values', () => {
  for (const raw of [null, undefined, '', [], true, {}, { schema: 1 }]) assert.equal(isRestorablePlan(raw, knownIds), false);
  assert.equal(isRestorablePlan(restorableDraft(), null), false);
});
