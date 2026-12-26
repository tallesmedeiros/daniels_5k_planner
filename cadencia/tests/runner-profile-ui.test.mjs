import test from 'node:test';
import assert from 'node:assert/strict';
import { calibrationPayload, confirmationPayload, renderRunnerProfile } from '../public/runner-profile-ui.mjs';
import { effectiveHeuristics } from '../public/runner-profile.mjs';

const form = entries => ({ get: key => (Object.hasOwn(entries, key) ? entries[key] : null) });
const base = {
  athleteId: 'a1', analysisAvailable: true, narrative: 'Tenho <b>dor</b> no joelho.', narrativeUpdatedAt: '2026-12-01T10:00:00Z',
  consent: { given: true, at: '2026-12-01T10:00:00Z' }, suggestionError: null, confirmed: null,
  suggestion: { category: 'intermediate_restricted', summary: 'Joelho.', restrictions: [{ type: 'musculoskeletal', severity: 'moderate', summary: 'Dor no joelho.', evidence: 'dor no joelho' }], medicalClearance: { required: false, reasons: [] }, discardedWithoutEvidence: 0, insufficientInformation: false, model: 'claude-opus-5-6', createdAt: '2026-12-01T10:00:00Z', stale: false },
};

test('the athlete edits the account and never sees the calibration', () => {
  const html = renderRunnerProfile({ ...base, viewer: { canEditNarrative: true, canConfirm: false, canCalibrate: false } });
  assert.match(html, /id="runner-narrative"/);
  assert.match(html, /Autorizo o envio deste relato/);
  assert.match(html, /&lt;b&gt;dor&lt;\/b&gt;/, 'the account is escaped');
  assert.doesNotMatch(html, /runner-confirmation|runner-calibration/);
});

test('the coach reads the account, confirms and calibrates', () => {
  const heuristics = { ...effectiveHeuristics({ category: 'intermediate_restricted', restrictions: base.suggestion.restrictions }), calibration: {}, calibratedAt: null, appliesToPlans: false };
  const html = renderRunnerProfile({ ...base, viewer: { canEditNarrative: false, canConfirm: true, canCalibrate: true }, attentionTerms: ['desmaio'], heuristics });
  assert.doesNotMatch(html, /id="runner-narrative"/);
  assert.match(html, /Relato do atleta/);
  assert.match(html, /O relato menciona: desmaio/);
  assert.match(html, /visível só para o treinador/);
  assert.match(html, /ainda não afetam o planejamento/);
});

test('form readers build the API bodies', () => {
  assert.deepEqual(confirmationPayload(form({ category: 'beginner_restricted', 'r-medication': 'on', 'rs-medication': 'low', 'rd-medication': ' Betabloqueador ', 'r-hr': 'on' })), {
    category: 'beginner_restricted', restrictions: [{ type: 'medication', severity: 'low', summary: 'Betabloqueador', evidence: null, heartRateAffected: true }],
  });
  assert.deepEqual(calibrationPayload(form({ 'h-maxRunSessions': 'none', 'h-growthPercent': '1.5', 'h-avoidHeartRate': 'false', 'h-crossTrainingModes-0': 'elliptical', 'h-crossTrainingModes-1': 'elliptical', 'h-volumePercent': '' })), {
    calibration: { growthPercent: 1.5, maxRunSessions: 'none', crossTrainingModes: ['elliptical'], avoidHeartRate: false },
  });
  assert.deepEqual(calibrationPayload(form({ 'h-crossTrainingModes-default': 'on' })), { calibration: {} });
});
