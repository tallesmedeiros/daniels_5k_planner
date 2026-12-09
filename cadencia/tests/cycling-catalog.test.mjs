import assert from 'node:assert/strict';
import test from 'node:test';
import { LEVELS, SESSION_TYPES } from '../public/catalog.mjs';
import { CYCLING_LTHR_RANGE, CYCLING_TEMPLATES, materializeCyclingSession } from '../public/cycling-catalog.mjs';
import { validateSession } from '../public/validation.mjs';

const find = id => CYCLING_TEMPLATES.find(template => template.id === id);
const totalSeconds = session => session.blocks.reduce((total, block) => {
  if (block.kind === 'continuous') return total + Math.round(block.work.value * 60);
  const recoveries = block.lastRecovery ? block.reps : block.reps - 1;
  return total + Math.round(block.work.value * 60) * block.reps + Math.round(block.recovery.value * 60) * recoveries;
}, 0);

test('biblioteca de ciclismo tem IDs exclusivos, tipos completos e níveis disponíveis', () => {
  assert.equal(CYCLING_TEMPLATES.length, 21);
  assert.equal(new Set(CYCLING_TEMPLATES.map(template => template.id)).size, CYCLING_TEMPLATES.length);
  assert.deepEqual(new Set(CYCLING_TEMPLATES.map(template => template.type)), new Set(Object.keys(SESSION_TYPES)));
  for (const item of CYCLING_TEMPLATES) {
    assert.match(item.id, /^bike-[a-z0-9-]+$/);
    assert.equal(item.sport, 'bike');
    assert.equal(item.targetModes[0], 'PSE');
    assert.ok(item.description && item.rationale && item.code && item.levels.length);
    assert.ok(item.levels.every(level => Object.hasOwn(LEVELS, level)));
  }
  assert.equal(find('bike-vo2-4x3min').name, 'VO₂máx · 4 × 3 min');
  assert.equal(find('bike-flying-sprint-6x8s').name, 'Sprint lançado · 6 × 8 s');
});

test('todos os modos oferecidos passam na validação com minutos derivados de segundos inteiros', () => {
  for (const item of CYCLING_TEMPLATES) {
    const defaultSession = materializeCyclingSession(item);
    assert.equal(defaultSession.sport, 'bike');
    assert.equal(defaultSession.classification, item.classification);
    assert.equal(defaultSession.blocks[0].stage, 'warmup');
    assert.equal(defaultSession.blocks.at(-1).stage, 'cooldown');
    assert.ok(defaultSession.blocks.every(block => block.prescription === 'rpe'));
    for (const mode of item.targetModes) {
      for (const lthr of mode === 'FC' ? [CYCLING_LTHR_RANGE.min, 170.5, CYCLING_LTHR_RANGE.max] : [undefined]) {
        const generated = materializeCyclingSession(item, mode, lthr);
        assert.deepEqual(validateSession(generated), [], `${item.name}, ${mode}`);
        assert.equal(totalSeconds(generated), totalSeconds(defaultSession));
        for (const block of generated.blocks) {
          for (const measure of [block.work, ...(block.recovery ? [block.recovery] : [])]) {
            assert.equal(measure.unit, 'min');
            assert.equal(measure.value, Math.round(measure.value * 60) / 60);
          }
        }
      }
    }
  }
});

test('FTP e CP usam alvos distintos e FC de Friel usa limites de bpm compatíveis', () => {
  const threshold = find('bike-threshold-3x8min');
  const primary = session => session.blocks.find(block => block.stage === 'main').intensity;
  assert.deepEqual(primary(materializeCyclingSession(threshold, 'FTP')), { basis: 'FTP', percentMin: 91, percentMax: 100 });
  assert.deepEqual(primary(materializeCyclingSession(threshold, 'CP')), { basis: 'CP', percentMin: 90, percentMax: 95 });
  assert.deepEqual(primary(materializeCyclingSession(threshold, 'FC', 170)), { hrMin: 160, hrMax: 168 });

  const easy = find('bike-endurance-steady-60min');
  assert.deepEqual(primary(materializeCyclingSession(easy, 'FTP')), { basis: 'FTP', percentMin: 56, percentMax: 75 });
  assert.deepEqual(primary(materializeCyclingSession(easy, 'FC', 170)), { hrMin: 138, hrMax: 151 });
  assert.deepEqual(materializeCyclingSession(easy, 'FC', 200).blocks[0].intensity, { hrMin: 130, hrMax: 161 });
  assert.deepEqual(primary(materializeCyclingSession(find('bike-tempo-2x12min'), 'FC', 170)), { hrMin: 153, hrMax: 158 });
  for (const invalid of [undefined, null, 40, 49.99, 230.1, '170', NaN]) {
    assert.throws(() => materializeCyclingSession(easy, 'FC', invalid), /FC de limiar de ciclismo entre 50 e 230 bpm/);
  }
});

test('estímulos altos limitam referências e preservam duração e recuperação', () => {
  const vo2 = find('bike-vo2-4x3min');
  assert.deepEqual(vo2.targetModes, ['PSE', 'FTP']);
  const work = materializeCyclingSession(vo2, 'FTP').blocks.find(block => block.kind === 'interval');
  assert.deepEqual(work.intensity, { basis: 'FTP', percentMin: 106, percentMax: 120 });
  assert.equal(work.reps, 4);
  assert.equal(work.work.value, 3);
  assert.equal(work.recovery.value, 3);
  assert.throws(() => materializeCyclingSession(vo2, 'FC', 170), /indisponível/);

  const anaerobic = materializeCyclingSession(find('bike-anaerobic-5x45s'), 'FTP').blocks.find(block => block.kind === 'interval');
  assert.ok(anaerobic.intensity.percentMin >= 121);
  assert.equal(anaerobic.work.value, 45 / 60);
  assert.equal(anaerobic.recovery.value, 4);

  for (const id of ['bike-flying-sprint-6x8s', 'bike-neuromuscular-5x10s']) {
    const template = find(id), session = materializeCyclingSession(template);
    assert.deepEqual(template.targetModes, ['PSE']);
    const block = session.blocks.find(item => item.kind === 'interval');
    assert.ok(block.intensity.rpe >= 8);
    assert.ok(block.recovery.value >= 3);
    assert.match(session.notes, /sem trânsito/);
    assert.match(session.notes, /Encerre o bloco/);
    for (const mode of ['FTP', 'CP', 'FC']) assert.throws(() => materializeCyclingSession(template, mode, 170), /indisponível/);
  }
  const speed = materializeCyclingSession(find('bike-flying-sprint-6x8s')).blocks.find(block => block.kind === 'interval');
  assert.equal(speed.reps, 6);
  assert.equal(speed.work.value, 8 / 60);
  assert.equal(speed.lastRecovery, false);
});

test('cópias independentes preservam o modelo oficial ao personalizar a sessão', () => {
  const item = find('bike-flying-sprint-6x8s'), first = materializeCyclingSession(item);
  first.name = 'Treino editado';
  first.blocks[2].work.value = 11 / 60;
  assert.equal(materializeCyclingSession(item).blocks[2].work.value, 8 / 60);
  assert.equal(materializeCyclingSession(item).name, 'Sprint lançado · 6 × 8 s');
  assert.throws(() => materializeCyclingSession({ id: 'inexistente' }), /modelo da biblioteca de ciclismo/);
});
