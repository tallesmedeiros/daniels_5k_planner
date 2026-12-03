import test from 'node:test';
import assert from 'node:assert/strict';
import { availabilityForDate, availabilityDescription } from '../public/availability.mjs';

const monday = new Date('2026-11-30T12:00:00Z');

test('corrida, bike e musculação podem estar disponíveis simultaneamente', () => {
  const preference = { run: [1], bike: [1], strength: [1] };
  assert.deepEqual(availabilityForDate(preference, monday), { run: true, bike: true, strength: true });
  assert.equal(availabilityDescription(preference, monday).label, 'Disponível · corrida, bike e musculação');
});

test('ausência legada de força é desconhecida; array vazio é preferência explicitamente vazia', () => {
  assert.equal(availabilityForDate({ run: [], bike: [] }, monday, 'strength'), null);
  assert.equal(availabilityForDate({ run: [], bike: [], strength: [] }, monday, 'strength'), false);
  assert.equal(availabilityDescription({ run: [], bike: [] }, monday).detail, 'Não informada: musculação');
  assert.equal(availabilityDescription({ run: [], bike: [], strength: [] }, monday).kind, 'unavailable');
  assert.equal(availabilityForDate(null, monday), null);
  assert.equal(availabilityForDate({ run: [], bike: [] }, monday, 'other'), null);
});

test('preferência considera o dia real UTC, incluindo domingo, e permite apenas musculação', () => {
  const preference = { run: [], bike: [], strength: [7] };
  const sunday = new Date('2026-12-06T12:00:00Z');
  assert.equal(availabilityForDate(preference, monday, 'strength'), false);
  assert.equal(availabilityForDate(preference, sunday, 'strength'), true);
  assert.equal(availabilityDescription(preference, sunday).label, 'Disponível · musculação');
});
