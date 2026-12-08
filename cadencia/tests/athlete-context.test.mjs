import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAthleteContextLoader } from '../public/athlete-context.mjs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

test('carregamento em escopo descarta uma resposta e um erro atrasados', async () => {
  const alpha = deferred(), gamma = deferred();
  const loader = createAthleteContextLoader({
    getActorId: () => 'coach',
    api: async path => {
      if (path === '/api/athletes/alpha/profile') return alpha.promise;
      if (path === '/api/athletes/gamma/profile') return gamma.promise;
      if (path.endsWith('/profile')) return { profile: { name: 'Beta' } };
      if (path.endsWith('/fitness-tests')) return { tests: ['teste'] };
      if (path.endsWith('/training-zones')) return { profiles: ['zona'] };
      if (path.startsWith('/api/library?')) return { personalSessions: [] };
      throw Error(`Rota inesperada: ${path}`);
    },
  });
  const slow = loader.load('alpha');
  const active = await loader.load('beta');
  assert.equal(active.athleteId, 'beta');
  assert.equal(active.profile.profile.name, 'Beta');
  assert.deepEqual(active.tests, ['teste']);
  assert.deepEqual(active.zones, ['zona']);
  alpha.resolve({ profile: { name: 'Alfa' } });
  assert.equal(await slow, null);

  const failure = loader.load('gamma');
  loader.invalidate();
  gamma.reject(Error('Falha de outro escopo'));
  assert.equal(await failure, null);
});

test('uma conta diferente não recebe o contexto da sessão anterior', async () => {
  let actor = 'primeiro';
  const profile = deferred();
  const loader = createAthleteContextLoader({
    getActorId: () => actor,
    api: async path => path.endsWith('/profile') ? profile.promise : { personalSessions: [], tests: [], profiles: [] },
  });
  const pending = loader.load('atleta');
  actor = 'segundo';
  profile.resolve({ profile: { name: 'Atleta' } });
  assert.equal(await pending, null);
});
