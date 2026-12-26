import test from 'node:test';
import assert from 'node:assert/strict';
import { cogganZones, danielsZones, heartRateZones, predictedRaceSpeed, standardZoneSystems, withStandardZones, paceLabel } from '../public/standard-zones.mjs';
import { normalizeTrainingZoneProfile, resolveZoneSelection, zoneTargetLabel, normalizeBlockZoneSnapshot } from '../public/training-zones.mjs';
import { renderStandardZones } from '../public/standard-zones-ui.mjs';

const time = seconds => { const s = Math.round(seconds); return `${Math.floor(s / 3600)}:${String(Math.floor(s % 3600 / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };

test('Daniels race predictions match the published VDOT tables', () => {
  // VDOT 50: 5 km 19:57 and marathon 3:10:49 in Daniels' tables; VDOT 30: 30:40 and 4:49:17.
  assert.equal(time(5000 / predictedRaceSpeed(50, 5000)), '0:19:56');
  assert.equal(time(42195 / predictedRaceSpeed(50, 42195)), '3:10:40');
  assert.equal(time(5000 / predictedRaceSpeed(30, 5000)), '0:30:41');
  assert.equal(time(42195 / predictedRaceSpeed(30, 42195)), '4:49:49');
});

test('Daniels paces for VDOT 50 sit on the published E, M, T, I and R paces', () => {
  const zones = Object.fromEntries(danielsZones(50).map(zone => [zone.id, `${paceLabel(zone.paceFast)}-${paceLabel(zone.paceSlow)}`]));
  // Daniels VDOT 50 per km: E about 4:57-5:27, M 4:31, T 4:15, I 3:55, R about 3:40.
  assert.deepEqual(zones, { E: '4:54-5:26', M: '4:31-4:31', T: '4:15-4:20', I: '3:50-4:00', R: '3:33-3:41' });
  const order = danielsZones(50).map(zone => zone.paceSlow);
  assert.deepEqual([...order].sort((a, b) => b - a), order, 'each zone is faster than the one before');
});

test('Coggan levels and heart-rate zones convert to watts and beats per minute', () => {
  assert.deepEqual(cogganZones(250).map(zone => [zone.wattsLower, zone.wattsUpper]), [[null, 138], [140, 188], [190, 225], [228, 263], [265, 300], [303, 375], [378, null]]);
  assert.deepEqual(heartRateZones(170).map(zone => [zone.bpmLower, zone.bpmUpper]), [[null, 143], [145, 151], [153, 160], [162, 168], [170, null]]);
  assert.throws(() => cogganZones(0), /FTP/);
});

test('each calculated system is a valid zone profile for the session editor, at any reference', () => {
  // Realistic ranges: VDOT 20–85, FTP 60–600 W, threshold heart rate 100–220 bpm.
  for (const vdot of [20, 30, 45, 60, 75, 85]) for (const ftp of [60, 150, 300, 450, 600]) for (const lthr of [100, 140, 170, 200, 220]) {
    for (const system of standardZoneSystems({ VDOT: { value: vdot }, FTP: { value: ftp }, LTHR: { value: lthr } })) {
      assert.ok(system.profile, `${system.id} ${vdot}/${ftp}/${lthr}`);
      normalizeTrainingZoneProfile(system.profile);
    }
  }
  // Out of range, the zones are still described but kept out of the editor.
  const extreme = standardZoneSystems({ FTP: { value: 1 } });
  assert.equal(extreme[0].zones.length, 7);
  assert.equal(extreme[0].profile, null);
  assert.deepEqual(withStandardZones({ standard: extreme, profiles: [] }), []);
  const data = { profiles: [{ id: 'own', name: 'Próprio', sport: 'bike' }], standard: standardZoneSystems({ VDOT: { value: 50, assessedAt: '2026-11-02', method: 'race' }, FTP: { value: 250 } }) };
  const zones = withStandardZones(data);
  assert.deepEqual(zones.map(item => item.id), ['auto-daniels', 'auto-coggan', 'own']);
  const threshold = resolveZoneSelection(zones, 'run', 'auto-daniels:T');
  assert.equal(zoneTargetLabel(threshold), '4:15–4:20 min/km');
  assert.equal(threshold.zoneSnapshot.reference.value, 50);
  // A block prescribed from a calculated zone passes the shared session validation.
  assert.ok(normalizeBlockZoneSnapshot({ prescription: threshold.prescription, intensity: threshold.intensity, zoneSnapshot: threshold.zoneSnapshot }, 'run'));
  assert.equal(zoneTargetLabel(resolveZoneSelection(zones, 'bike', 'auto-coggan:Z2')), '140–188 W');
});

test('the profile section lists the available systems and what is missing', () => {
  const html = renderStandardZones({ VDOT: { value: 48.5, assessedAt: '2026-12-01', method: 'manual' }, FTP: null, LTHR: { value: 168, method: 'training-estimate' } });
  assert.match(html, /Corrida · ritmos de Daniels/);
  assert.match(html, /VDOT 48,5 · 01\/12\/2026 · valor informado/);
  assert.match(html, /Corrida · 5 zonas de frequência cardíaca/);
  assert.match(html, /142 bpm ou menos|até 141 bpm/);
  assert.match(html, /registre o FTP/);
  assert.doesNotMatch(html, /níveis de potência de Coggan<\/h4>/);
});
