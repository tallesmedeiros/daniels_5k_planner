import { PHASES } from './validation.mjs';

export const SESSION_GENERATOR_SPORTS = Object.freeze({ run: 'Corrida', bike: 'Ciclismo', other: 'Geral' });
export const SESSION_METHOD_LABELS = Object.freeze({
  easy: 'Leve', long: 'Longo', tempo: 'Limiar / tempo', interval: 'Intervalado', repetition: 'Repetições', fartlek: 'Fartlek',
});
const PHASE_LABELS = ['Base aeróbica', 'Introdução à qualidade', 'Limiar', 'Intervalados', 'Repetições', 'Específico', 'Polimento'];
export const SESSION_GENERATOR_PHASES = Object.freeze(Object.fromEntries(PHASES.map((phase, index) => [phase, PHASE_LABELS[index]])));
export const SESSION_MINUTES_RANGE = Object.freeze({ min: 10, max: 240 });
export const SESSION_MINUTES_BY_METHOD = Object.freeze({ easy: 10, long: 20, tempo: 30, interval: 25, repetition: 25, fartlek: 25 });

const ENDURANCE_METHODS = Object.freeze(Object.keys(SESSION_METHOD_LABELS));
const GENERAL_METHODS = Object.freeze(['easy', 'long']);

export function sessionMethodsFor(sport) {
  if (sport === 'other') return GENERAL_METHODS;
  return sport === 'run' || sport === 'bike' ? ENDURANCE_METHODS : [];
}

export const FRIEL_POWER_RANGES = Object.freeze({
  E: Object.freeze([56, 75]), M: Object.freeze([76, 90]), T: Object.freeze([91, 105]), I: Object.freeze([106, 120]),
});
