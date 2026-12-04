import test from 'node:test';
import assert from 'node:assert/strict';
import { availabilityForDate, availabilityDescription, availabilityMarkup, availabilityLegendMarkup } from '../public/availability.mjs';

const monday = new Date('2026-11-30T12:00:00Z');

test('corrida, ciclismo, natação e musculação podem estar disponíveis simultaneamente', () => {
  const preference = { run: [1], bike: [1], swim: [1], strength: [1] };
  assert.deepEqual(availabilityForDate(preference, monday), { run: true, bike: true, swim: true, strength: true });
  assert.equal(availabilityDescription(preference, monday).label, 'Disponível · corrida, ciclismo, natação e musculação');
});

test('ausência legada de força é desconhecida; array vazio é preferência explicitamente vazia', () => {
  assert.equal(availabilityForDate({ run: [], bike: [] }, monday, 'strength'), null);
  assert.equal(availabilityForDate({ run: [], bike: [], strength: [] }, monday, 'strength'), false);
  assert.equal(availabilityDescription({ run: [], bike: [] }, monday).detail, 'Não informada: natação e musculação');
  assert.equal(availabilityDescription({ run: [], bike: [], swim: [], strength: [] }, monday).kind, 'unavailable');
  assert.equal(availabilityForDate(null, monday), null);
  assert.equal(availabilityForDate({ run: [], bike: [] }, monday, 'other'), null);
});

test('calendário mostra emojis simultâneos e mantém descrição completa acessível', () => {
  const html = availabilityMarkup({ run: [1], bike: [1], swim: [1], strength: [1] }, monday);
  for (const [sport, emoji] of Object.entries({ run: '🏃', bike: '🚴', swim: '🏊', strength: '🏋️' })) {
    assert.match(html, new RegExp(`data-availability-sport="${sport}"[^>]*>${emoji}</span>`));
  }
  assert.match(html, /role="img" aria-label="Disponível · corrida, ciclismo, natação e musculação"/);
  assert.doesNotMatch(html.replace(/<[^>]*>/g, ''), /Disponível|corrida|ciclismo|natação|musculação/);
  assert.doesNotMatch(html, /availability-unknown|availability-none/);
});

test('calendário distingue preferências desconhecidas de nenhuma modalidade indicada', () => {
  const unknown = availabilityMarkup(null, monday);
  assert.match(unknown, /Preferências não informadas/);
  assert.match(unknown, /availability-unknown/);
  assert.doesNotMatch(unknown, /data-availability-sport/);
  const partial = availabilityMarkup({ run: [1], bike: [], strength: [] }, monday);
  assert.match(partial, /data-availability-sport="run"/);
  assert.match(partial, /Não informada: natação/);
  assert.match(partial, /availability-unknown/);
  const none = availabilityMarkup({ run: [], bike: [], swim: [], strength: [] }, monday);
  assert.match(none, /Sem disponibilidade indicada/);
  assert.match(none, /availability-none/);
  assert.doesNotMatch(none, /availability-unknown|data-availability-sport/);
});

test('legenda explica os quatro emojis e que a preferência não bloqueia sessões', () => {
  const html = availabilityLegendMarkup();
  for (const sport of ['run', 'bike', 'swim', 'strength']) assert.match(html, new RegExp(`data-availability-legend="${sport}"`));
  assert.match(html, /não informada/);
  assert.match(html, /nenhuma modalidade indicada/);
  assert.match(html, /não bloqueiam o agendamento/);
});

test('preferência considera o dia real UTC, incluindo domingo, e permite apenas musculação', () => {
  const preference = { run: [], bike: [], strength: [7] };
  const sunday = new Date('2026-12-06T12:00:00Z');
  assert.equal(availabilityForDate(preference, monday, 'strength'), false);
  assert.equal(availabilityForDate(preference, sunday, 'strength'), true);
  assert.equal(availabilityDescription(preference, sunday).label, 'Disponível · musculação');
});
