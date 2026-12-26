import test from 'node:test';
import assert from 'node:assert/strict';
import { generateWeekProposal } from '../server/week-planner-engine.mjs';
import { validateSession } from '../public/validation.mjs';
import { RUNNER_CATEGORIES, effectiveHeuristics, levelOfCategory } from '../public/runner-profile.mjs';

const TODAY = '2026-12-07'; // Monday

/** The same snapshot runnerProfileForPlanner hands to the generator. */
function confirmed(category, restrictions = [], calibration = {}) {
  const heuristics = effectiveHeuristics({ category, restrictions, calibration });
  return { status: 'confirmed', category, label: RUNNER_CATEGORIES[category].label, level: levelOfCategory(category), heuristics: heuristics.values, sources: heuristics.sources, narrativeChanged: false };
}
function draftPlan(phases = [{ id: 'base', phase: 'Base', weeks: 4 }]) {
  const totalWeeks = phases.reduce((sum, item) => sum + item.weeks, 0);
  return { schema: 1, name: 'Plano', athlete: 'Atleta', start: TODAY, totalWeeks, frequency: 7, mesocycles: phases, weekPhases: {}, schedule: Object.fromEntries(Array.from({ length: totalWeeks }, (_, i) => [i + 1, []])) };
}
const propose = (extra = {}) => generateWeekProposal({
  document: draftPlan(), targetWeek: 1, today: TODAY, allowPlanned: true,
  profile: { level: 'intermediate', availability: { run: [1, 3, 4, 5, 7], bike: [2, 4, 6] } }, ...extra,
});
const runs = result => result.sessions.filter(session => session.sport === 'run');
const msk = severity => [{ type: 'musculoskeletal', severity, summary: 'Fascite recorrente.', evidence: null }];

test('without a confirmed category the proposal is unchanged; a pending suggestion is only announced', () => {
  const none = propose(), pending = propose({ runnerProfile: { status: 'pending' } });
  assert.deepEqual(pending.sessions, none.sessions);
  assert.ok(pending.warnings.some(item => item.includes('aguardando confirmação')));
  assert.equal(pending.analysis.runnerProfile.status, 'pending');
  assert.equal(none.analysis.runnerProfile.status, 'none');
  // An unrestricted category changes nothing but the explanation.
  const plain = propose({ runnerProfile: confirmed('intermediate_unrestricted') });
  assert.deepEqual(plain.sessions, none.sessions);
  assert.ok(plain.reasons.some(item => item.startsWith('Perfil do corredor: Intermediário sem limitações')));
});

test('a recurring injury caps the runs and swaps the excess for a low-impact aerobic session of the same duration', () => {
  const none = propose(), result = propose({ runnerProfile: confirmed('intermediate_restricted', msk('moderate')) });
  assert.equal(runs(none).length, 4);
  assert.equal(runs(result).length, 3, 'moderate injury: three runs at most');
  const swap = result.analysis.runnerProfile.substitutions;
  assert.equal(swap.length, 1);
  assert.equal(swap[0].mode, 'bike');
  const replaced = result.sessions.find(session => session.id === swap[0].sessionId);
  assert.equal(replaced.sport, 'bike'); assert.equal(replaced.classification, 'E');
  assert.match(replaced.custom.notes, /Substitui uma corrida/);
  assert.ok(replaced.custom.blocks.every(block => block.prescription === 'rpe' && block.intensity.rpe === 3));
  assert.deepEqual(validateSession(replaced.custom), []);
  // The long run is the last to go, and the time is kept.
  assert.ok(runs(result).some(session => session.classification === 'L'));
  const detail = result.sessionDetails.find(item => item.sessionId === replaced.id);
  assert.equal(detail.substitutedFrom, 'run'); assert.equal(detail.durationMinutes, swap[0].minutes);
  assert.equal(result.analysis.sports.find(row => row.sport === 'run').proposedSessions, 3);
  for (const session of result.sessions) assert.deepEqual(validateSession(session.custom), []);
});

test('the coach chooses the substitute; options outside run and bike warn about the publication rule', () => {
  const elliptical = propose({ runnerProfile: confirmed('intermediate_restricted', msk('high'), { crossTrainingModes: ['elliptical', 'deep_water_running'] }) });
  assert.equal(runs(elliptical).length, 2, 'high severity: two runs at most');
  const swapped = elliptical.sessions.filter(session => session.sport === 'other');
  assert.equal(swapped.length, 2);
  assert.match(swapped[0].custom.name, /Elíptico/);
  assert.match(swapped[0].custom.notes, /Corrida em piscina funda/);
  assert.ok(elliptical.warnings.some(item => item.includes('regra de publicação')));
  // No substitute chosen: the excess runs are removed, never redistributed.
  const removed = propose({ runnerProfile: confirmed('intermediate_restricted', msk('moderate'), { crossTrainingModes: [] }) });
  assert.equal(runs(removed).length, 3);
  assert.equal(removed.sessions.length, propose().sessions.length - 1);
  assert.ok(removed.reasons.some(item => item.includes('saiu da proposta')));
});

test('poor sleep or high stress add free days, remove quality and schedule recovery weeks', () => {
  const stress = [{ type: 'stress', severity: 'high', summary: 'Estresse alto.', evidence: null }];
  const result = propose({ runnerProfile: confirmed('intermediate_restricted', stress) });
  assert.equal(result.analysis.freeDays.length, 2);
  for (const day of result.analysis.freeDays) assert.ok(!result.sessions.some(session => session.day === day));
  assert.ok(!result.sessions.some(session => ['Q1', 'Q2'].includes(session.classification)));

  // Every third week is a recovery week: less volume than the same week without the profile.
  const document = draftPlan([{ id: 'base', phase: 'Base', weeks: 2 }, { id: 'build', phase: 'EarlyQ', weeks: 2 }]);
  const week = (targetWeek, runnerProfile) => {
    const plan = structuredClone(document);
    for (let w = 1; w < targetWeek; w++) plan.schedule[w] = generateWeekProposal({ document: plan, targetWeek: w, today: TODAY, allowPlanned: true, profile: { level: 'intermediate', availability: { run: [1, 3, 5] } }, runnerProfile }).sessions;
    return generateWeekProposal({ document: plan, targetWeek, today: TODAY, allowPlanned: true, profile: { level: 'intermediate', availability: { run: [1, 3, 5] } }, runnerProfile });
  };
  const sleep = confirmed('intermediate_restricted', [{ type: 'sleep', severity: 'high', summary: 'Dorme 5 h.', evidence: null }]);
  const recovery = week(3, sleep), regular = week(3, null);
  assert.equal(recovery.analysis.runnerProfile.recoveryWeek, true);
  assert.ok(recovery.analysis.sports[0].proposedMinutes < regular.analysis.sports[0].proposedMinutes);
  assert.ok(!recovery.sessions.some(session => session.classification === 'Q1'));
  assert.ok(regular.sessions.some(session => session.classification === 'Q1'), 'without the profile week 3 brings moderate work');
  assert.equal(week(2, sleep).analysis.runnerProfile.recoveryWeek, false);
});

test('the confirmed category sets the starting level and medical clearance keeps everything easy', () => {
  const beginner = propose({ runnerProfile: confirmed('beginner_unrestricted') });
  const intermediate = propose();
  assert.ok(beginner.analysis.load.proposedMinutes < intermediate.analysis.load.proposedMinutes);
  const clearance = propose({ runnerProfile: confirmed('medical_clearance') });
  assert.ok(clearance.warnings.some(item => item.includes('Requer liberação médica')));
  assert.ok(!clearance.sessions.some(session => ['Q1', 'Q2'].includes(session.classification)));
  assert.equal(clearance.analysis.runnerProfile.heuristics.growthPercent, 0);
});

test('medication that alters heart rate moves the intensity guide away from heart rate', () => {
  const medication = [{ type: 'medication', severity: 'low', summary: 'Betabloqueador.', evidence: null, heartRateAffected: true }];
  const result = propose({ runnerProfile: confirmed('intermediate_restricted', medication) });
  assert.ok(result.warnings.some(item => item.includes('frequência cardíaca')));
  for (const session of result.sessions.filter(item => ['run', 'bike'].includes(item.sport))) {
    assert.match(session.custom.notes, /não pela frequência cardíaca/);
    assert.deepEqual(validateSession(session.custom), []);
  }
});

test('the coach calibration overrides the defaults and a changed narrative asks for review', () => {
  const calibrated = confirmed('intermediate_restricted', msk('moderate'), { maxRunSessions: 'none', volumePercent: 80 });
  const result = propose({ runnerProfile: { ...calibrated, narrativeChanged: true } });
  assert.equal(runs(result).length, 4, 'no ceiling: availability alone limits the runs');
  assert.ok(result.analysis.load.proposedMinutes < propose().analysis.load.proposedMinutes);
  assert.ok(result.warnings.some(item => item.includes('relato do atleta mudou')));
  assert.deepEqual(generateWeekProposal({ document: draftPlan(), targetWeek: 1, today: TODAY, allowPlanned: true, profile: { level: 'intermediate', availability: { run: [1, 3, 4, 5, 7], bike: [2, 4, 6] } }, runnerProfile: calibrated }),
    generateWeekProposal({ document: draftPlan(), targetWeek: 1, today: TODAY, allowPlanned: true, profile: { level: 'intermediate', availability: { run: [1, 3, 4, 5, 7], bike: [2, 4, 6] } }, runnerProfile: calibrated }), 'deterministic');
});
