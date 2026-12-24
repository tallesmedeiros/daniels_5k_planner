import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_HEURISTICS, RUNNER_CATEGORIES, attentionTerms, categoryFor, describeHeuristic, effectiveHeuristics,
  normalizeCalibration, normalizeClassification, normalizeConfirmation, verifiedEvidence,
} from '../public/runner-profile.mjs';

const TEXT = 'Tenho  condromalácia no joelho direito.\nDurmo mal, umas 5 horas. Trabalho em turnos.';

test('seven categories combine the declared level with restrictions or medical clearance', () => {
  assert.equal(Object.keys(RUNNER_CATEGORIES).length, 7);
  assert.equal(categoryFor({ level: 'advanced' }), 'advanced_unrestricted');
  assert.equal(categoryFor({ level: 'advanced', restrictions: [{}] }), 'advanced_restricted');
  assert.equal(categoryFor({ level: 'unknown', restrictions: [] }), 'beginner_unrestricted');
  assert.equal(categoryFor({ level: 'intermediate', restrictions: [{}], medicalClearanceRequired: true }), 'medical_clearance');
});

test('evidence must occur in the athlete text, ignoring case, accents and spacing', () => {
  assert.equal(verifiedEvidence('condromalacia no JOELHO direito', TEXT), 'condromalacia no JOELHO direito');
  assert.equal(verifiedEvidence('durmo mal, umas 5 horas', TEXT), 'durmo mal, umas 5 horas');
  assert.equal(verifiedEvidence('tenho asma', TEXT), null);
  assert.equal(verifiedEvidence('', TEXT), null);
});

test('the model answer is normalised: unknown types and invented quotes are dropped, duplicates merged', () => {
  const result = normalizeClassification({
    summary: 'Resumo.', insufficientInformation: false,
    restrictions: [
      { type: 'musculoskeletal', severity: 'moderate', summary: 'Joelho.', evidence: 'condromalácia no joelho direito' },
      { type: 'musculoskeletal', severity: 'high', summary: 'Joelho piora.', evidence: 'Tenho condromalácia' },
      { type: 'sleep', severity: 'moderate', summary: 'Sono curto.', evidence: 'umas 5 horas' },
      { type: 'diet', severity: 'low', summary: 'Inventado.', evidence: 'Trabalho em turnos' },
      { type: 'stress', severity: 'high', summary: 'Sem trecho.', evidence: 'vivo muito estressado' },
    ],
    medicalClearance: { required: false, reasons: [] },
  }, TEXT, { level: 'intermediate' });
  assert.equal(result.category, 'intermediate_restricted');
  assert.deepEqual(result.restrictions.map(item => [item.type, item.severity]), [['musculoskeletal', 'high'], ['sleep', 'moderate']]);
  assert.equal(result.discardedWithoutEvidence, 2);
  assert.throws(() => normalizeClassification(null, TEXT), /resultado válido/);
});

test('the coach confirmation must agree with the category', () => {
  assert.throws(() => normalizeConfirmation({ category: 'advanced_restricted', restrictions: [] }, TEXT), /pelo menos uma/);
  assert.throws(() => normalizeConfirmation({ category: 'advanced_unrestricted', restrictions: [{ type: 'sleep', severity: 'low' }] }, TEXT), /não pode ter/);
  assert.throws(() => normalizeConfirmation({ category: 'elite', restrictions: [] }, TEXT), /categorias/);
  const ok = normalizeConfirmation({ category: 'medical_clearance', restrictions: [] }, TEXT);
  assert.deepEqual(ok, { category: 'medical_clearance', restrictions: [] });
  const edited = normalizeConfirmation({ category: 'beginner_restricted', restrictions: [{ type: 'medication', severity: 'low', summary: '', evidence: 'não está no texto', heartRateAffected: true }] }, TEXT);
  assert.equal(edited.restrictions[0].evidence, null);
  assert.equal(edited.restrictions[0].summary, 'Medicação com efeito no treino');
  assert.equal(edited.restrictions[0].heartRateAffected, true);
});

test('defaults choose the most conservative value of every restriction; the coach has the last word', () => {
  assert.deepEqual(effectiveHeuristics({ category: 'advanced_unrestricted' }).values, BASE_HEURISTICS);
  const restrictions = [{ type: 'musculoskeletal', severity: 'moderate' }, { type: 'stress', severity: 'high' }, { type: 'medication', severity: 'low', heartRateAffected: true }];
  const { values, sources } = effectiveHeuristics({ category: 'advanced_restricted', restrictions });
  assert.equal(values.growthPercent, 2.5); assert.equal(sources.growthPercent, 'musculoskeletal');
  assert.equal(values.volumePercent, 90); assert.equal(values.qualitySessions, 0); assert.equal(values.minFreeDays, 2);
  assert.equal(values.maxRunSessions, 3); assert.equal(values.recoveryEveryWeeks, 3); assert.equal(values.avoidHeartRate, true);
  assert.deepEqual(values.crossTrainingModes, ['bike', 'spinning', 'elliptical', 'deep_water_running']);
  const clearance = effectiveHeuristics({ category: 'medical_clearance' });
  assert.equal(clearance.values.qualitySessions, 0); assert.equal(clearance.sources.growthPercent, 'medical_clearance');
  const coach = effectiveHeuristics({ category: 'advanced_restricted', restrictions, calibration: { qualitySessions: 1, maxRunSessions: 'none' } });
  assert.equal(coach.values.qualitySessions, 1); assert.equal(coach.values.maxRunSessions, null);
  assert.equal(coach.defaults.maxRunSessions, 3); assert.deepEqual(coach.overridden, ['qualitySessions', 'maxRunSessions']);
});

test('calibration is bounded and typed', () => {
  assert.deepEqual(normalizeCalibration({ growthPercent: 1.5, maxRunSessions: null, avoidHeartRate: false, recoveryEveryWeeks: 'none' }), { growthPercent: 1.5, avoidHeartRate: false, recoveryEveryWeeks: 'none' });
  const error = (() => { try { normalizeCalibration({ growthPercent: 1.3, volumePercent: 40, minFreeDays: 'none', avoidHeartRate: 'yes', crossTrainingModes: ['bike', 'bike'], invented: 1 }); } catch (cause) { return cause; } })();
  assert.equal(error.status, 422);
  assert.deepEqual(error.details.map(item => item.field).sort(), ['avoidHeartRate', 'crossTrainingModes', 'growthPercent', 'invented', 'minFreeDays', 'volumePercent']);
});

test('attention terms flag words that usually call for medical evaluation', () => {
  assert.deepEqual(attentionTerms('Senti DOR NO PEITO e palpitações; tive um AVC em 2020.'), ['dor no peito', 'palpitações', 'AVC']);
  assert.deepEqual(attentionTerms('Gosto de avaliar meus treinos.'), []);
  assert.equal(describeHeuristic('growthPercent', 2.5), '2,5 %');
  assert.equal(describeHeuristic('maxRunSessions', null), 'Sem limite');
  assert.equal(describeHeuristic('crossTrainingModes', ['elliptical']), 'Elíptico');
});

test('counted values read in the singular for one', () => {
  assert.equal(describeHeuristic('qualitySessions', 1), '1 sessão');
  assert.equal(describeHeuristic('minFreeDays', 2), '2 dias');
  assert.equal(describeHeuristic('minFreeDays', 1), '1 dia');
});
