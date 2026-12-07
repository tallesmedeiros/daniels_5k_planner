import assert from 'node:assert/strict';
import test from 'node:test';
import { LEVELS } from '../public/catalog.mjs';
import { renderSessionGenerator } from '../public/session-generator-ui.mjs';
import { SESSION_GENERATOR_PHASES, SESSION_GENERATOR_SPORTS, SESSION_MINUTES_BY_METHOD, sessionMethodsFor } from '../public/session-methods.mjs';
import { validateSession } from '../public/validation.mjs';
import { generateSessionProposal, installSessionGenerator } from '../server/session-generator.mjs';

const today = '2026-12-08';
const base = { sport: 'run', method: 'easy', minutes: 40, phase: 'Base' };
const total = blocks => blocks.reduce((minutes, block) => minutes + (block.kind === 'continuous' ? block.work.value
  : block.work.value * block.reps + block.recovery.value * (block.lastRecovery ? block.reps : block.reps - 1)), 0);

test('every supported standalone method preserves stage order, duration budget and session validation', () => {
  for (const sport of Object.keys(SESSION_GENERATOR_SPORTS)) {
    for (const method of sessionMethodsFor(sport)) {
      for (const level of Object.keys(LEVELS)) {
        for (const phase of Object.keys(SESSION_GENERATOR_PHASES)) {
          for (const minutes of [SESSION_MINUTES_BY_METHOD[method], 60, 240]) {
            const proposal = generateSessionProposal({ sport, method, phase, minutes }, { athleteProfile: { level }, today });
            const { blocks } = proposal.session;
            assert.deepEqual(validateSession(proposal.session), []);
            assert.equal(blocks[0].stage, 'warmup');
            assert.equal(blocks.at(-1).stage, 'cooldown');
            assert.equal(proposal.session.sport, sport);
            assert.equal(proposal.type, method);
            assert.deepEqual(proposal.levels, [level]);
            assert.ok(Math.abs(total(blocks) - proposal.actualMinutes) < 1e-8);
            assert.ok(proposal.actualMinutes <= minutes);
            assert.equal(blocks.filter(block => block.kind === 'interval').length, method === 'fartlek' ? 2 : ['easy', 'long'].includes(method) ? 0 : 1);
            assert.ok(blocks.every(block => block.prescription === 'rpe' && block.intensity.rpe <= 6));
          }
        }
      }
    }
  }
});

test('running uses the preferred current race or critical-speed reference and drops expired or invalid values', () => {
  const metrics = { VDOT: { value: 48, assessedAt: today }, CS: { value: 4.2, assessedAt: today, reviewDays: 5 } };
  const input = { ...base, method: 'repetition', phase: 'Repetition' };
  const propose = (date, runBasis) => generateSessionProposal({ ...input, date }, { today, athleteProfile: { level: 'advanced', runBasis }, metrics });
  assert.equal(propose(today).reference.basis, 'VDOT');
  const current = propose('2026-12-12', 'CS');
  assert.equal(current.reference.basis, 'CS');
  assert.ok(current.session.blocks.every(block => block.prescription === 'pace'));
  assert.match(current.session.notes, /Velocidade crítica avaliado em 08\/12\/2026/i);
  const expired = propose('2026-12-13', 'CS');
  assert.equal(expired.reference.basis, 'PSE');
  assert.match(expired.warnings.join(' '), /Sem avaliação vigente/);
  const invalidPace = generateSessionProposal(base, { today, athleteProfile: { runBasis: 'CS' }, metrics: { CS: { value: 0.1, assessedAt: today } } });
  assert.equal(invalidPace.reference.basis, 'PSE');
});

test('cycling keeps FTP and CP distinct, and phase and level limit intensity and available duration', () => {
  const metrics = { FTP: { value: 220, assessedAt: today }, CP: { value: 240, assessedAt: today } };
  const input = { ...base, sport: 'bike', method: 'interval', phase: 'Interval', minutes: 120 };
  const propose = (level, bikeBasis, phase = input.phase) => generateSessionProposal({ ...input, phase }, { today, athleteProfile: { level, bikeBasis }, metrics });
  const advanced = propose('advanced', 'FTP'), beginner = propose('beginner', 'FTP');
  assert.equal(advanced.actualMinutes, 100);
  assert.equal(beginner.actualMinutes, 55);
  assert.deepEqual(advanced.session.blocks.find(block => block.kind === 'interval').intensity, { basis: 'FTP', percentMin: 106, percentMax: 120 });
  assert.deepEqual(beginner.session.blocks.find(block => block.kind === 'interval').intensity, { basis: 'FTP', percentMin: 91, percentMax: 105 });
  const taper = propose('advanced', 'CP', 'Taper');
  assert.equal(taper.actualMinutes, 75);
  assert.ok(taper.session.blocks.every(block => block.prescription === 'powerPct' && block.intensity.basis === 'CP'));
  assert.deepEqual(taper.session.blocks.find(block => block.kind === 'interval').intensity, { basis: 'CP', percentMin: 72, percentMax: 85 });
});

test('malformed date, incompatible method and insufficient time cannot invoke a proposal', () => {
  for (const input of [
    { date: '2026-02-30' }, { sport: 'other', method: 'repetition' }, { sport: 'strength' },
    { method: 'tempo', minutes: 29 }, { minutes: '40' }, { phase: 'winter' },
  ]) assert.throws(() => generateSessionProposal({ ...base, ...input }, { today }), { status: 422 });
});

test('proposal endpoint requires write authorization, keeps assessments read-only and checks the reference date', async () => {
  let route;
  const app = { post: (...args) => { route = args; } }, loggedIn = () => {}, csrf = () => {}, limit = () => () => {};
  const calls = [];
  const v2 = {
    authorizeAthlete: async (req, id, options) => {
      calls.push({ id, options });
      if (!req.user.allowed) throw Object.assign(new Error('Sem acesso'), { status: 403 });
      return { id, profile: { level: 'intermediate', runBasis: 'CS' } };
    },
    metricsAt: async (athlete, date) => { calls.push({ assessmentDate: date, id: athlete.id }); return {}; },
  };
  installSessionGenerator(app, { authenticated: loggedIn, csrf, limit, asyncRoute: handler => handler, v2 });
  assert.equal(route[0], '/api/athletes/:id/session-proposal');
  assert.equal(route[1], loggedIn);
  assert.equal(route[2], csrf);
  const handler = route.at(-1), request = { params: { id: 'athlete' }, body: { ...base, date: '2020-01-15' }, user: { allowed: false } };
  let body;
  await assert.rejects(() => handler(request, { json: result => { body = result; } }), { status: 403 });
  assert.deepEqual(calls, [{ id: 'athlete', options: { write: true } }]);
  request.user.allowed = true;
  await handler(request, { json: result => { body = result; } });
  assert.deepEqual(calls.slice(1), [{ id: 'athlete', options: { write: true } }, { assessmentDate: '2020-01-15', id: 'athlete' }]);
  assert.equal(body.proposal.session.sport, 'run');
  assert.equal(body.proposal.reference.unavailableBasis, 'CS');
  assert.deepEqual(body.proposal.levels, ['intermediate']);
});

test('session preview is escaped and only offers editor handoff after proposal generation', () => {
  const context = { ...base, athleteName: '<img onerror=x>', date: today };
  assert.doesNotMatch(renderSessionGenerator(context), /Abrir no editor|<img/);
  const proposal = generateSessionProposal({ ...base, method: 'repetition' }, { today });
  proposal.session.name = '<img onerror=x>';
  const html = renderSessionGenerator(context, { proposal });
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;img onerror=x&gt;/);
  assert.match(html, /Abrir no editor/);
  assert.match(html, /× \d+ s · PSE/);
  assert.doesNotMatch(renderSessionGenerator({ ...base, sport: 'other' }), /<option value="(?:interval|tempo|repetition|fartlek)"/);
});
