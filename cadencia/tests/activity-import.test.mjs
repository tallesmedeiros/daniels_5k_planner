import test from 'node:test';
import assert from 'node:assert/strict';
import { parseActivityText, parseActivityFile, ACTIVITY_IMPORT_LIMITS } from '../public/activity-import.mjs';

const base = Date.parse('2026-11-30T10:00:00Z');
const at = seconds => new Date(base + seconds * 1000).toISOString();
const point = (seconds, distance, hr = 150) => `<Trackpoint><Time>${at(seconds)}</Time>${distance === null ? '' : `<DistanceMeters>${distance}</DistanceMeters>`}${hr === null ? '' : `<HeartRateBpm><Value>${hr}</Value></HeartRateBpm>`}</Trackpoint>`;
const lap = ({ start = 0, duration = 60, distance = 200, points = '', resting = false, hr = null } = {}) => `<Lap StartTime="${at(start)}"><TotalTimeSeconds>${duration}</TotalTimeSeconds><DistanceMeters>${distance}</DistanceMeters>${hr === null ? '' : `<AverageHeartRateBpm><Value>${hr}</Value></AverageHeartRateBpm>`}${resting ? '<Intensity>Resting</Intensity>' : '<Intensity>Active</Intensity>'}<Track>${points}</Track></Lap>`;
const tcx = (laps, { sport = 'Running', notes = '' } = {}) => `<?xml version="1.0" encoding="UTF-8"?><TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2"><Activities><Activity Sport="${sport}"><Id>${at(0)}</Id>${laps}<Notes>${notes}</Notes></Activity></Activities></TrainingCenterDatabase>`;
const gp = (seconds, lon = 0, hr = 140, lat = 0) => `<trkpt lat="${lat}" lon="${lon}"><time>${at(seconds)}</time>${hr === null ? '' : `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${hr}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>`}</trkpt>`;
const gpx = segments => `<gpx version="1.1" xmlns:gpxtpx="urn:garmin"><trk><name>Treino &amp; recuperação</name><type>running</type>${segments.map(segment => `<trkseg>${segment}</trkseg>`).join('')}</trk></gpx>`;
const parseTcx = source => parseActivityText(source, { fileName: 'treino.tcx' });
const parseGpx = source => parseActivityText(source, { fileName: 'treino.gpx' });

test('TCX imports elapsed measurements, device distance, HR and unlabeled laps without inventing work roles', () => {
  const source = tcx(lap({ points: point(0, 0, 140) + point(30, 100, 150) + point(60, 200, 160) }), { notes: 'Corrida &amp; treino' });
  const activity = parseTcx(source);
  assert.equal(activity.name, 'Corrida & treino');
  assert.equal(activity.performedOn, '2026-11-30');
  assert.equal(activity.input.durationSeconds, 60);
  assert.equal(activity.input.distanceMeters, 200);
  assert.equal(activity.input.paceSecondsPerKm, 300);
  assert.equal(activity.input.averageHeartRate, 150);
  assert.equal(activity.input.samples.length, 3);
  assert.equal(activity.input.blocks[0].kind, undefined);
  assert.deepEqual(activity.input.source, { format: 'tcx', fileName: 'treino.tcx' });
});

test('TCX preserves elapsed pauses between laps and does not silently compress time', () => {
  const activity = parseTcx(tcx(lap({ points: point(0, 0) + point(60, 200) }) + lap({ start: 120, points: point(120, 200) + point(180, 400) })));
  assert.equal(activity.input.durationSeconds, 180);
  assert.equal(activity.input.blocks, undefined);
  assert.deepEqual(activity.input.samples.map(s => s.elapsedSeconds), [0, 60, 120, 180]);
  assert.equal(activity.input.samples[2].gapBefore, true);
  assert.match(activity.warnings.join(' '), /pausas entre voltas/);
});

test('TCX concatenates lap-local distance resets, coalesces duplicate boundaries and recognizes explicit resting laps', () => {
  const activity = parseTcx(tcx(lap({ points: point(0, 0) + point(60, 200) }) + lap({ start: 60, distance: 100, resting: true, points: point(60, 0) + point(120, 100) })));
  assert.deepEqual(activity.input.samples.map(s => s.distanceMeters), [0, 200, 300]);
  assert.equal(activity.input.distanceMeters, 300);
  assert.equal(activity.input.blocks[1].kind, 'recovery');
  assert.match(activity.warnings.join(' '), /reinicia entre voltas/);
});

test('TCX missing samples leaves honest partial import and no fabricated HR', () => {
  const activity = parseTcx(tcx(lap()));
  assert.equal(activity.input.samples, undefined);
  assert.equal(activity.input.averageHeartRate, undefined);
  assert.match(activity.warnings.join(' '), /não contém frequência cardíaca/);
  assert.match(activity.warnings.join(' '), /intervalos programados podem permanecer sem avaliação/);
});

test('TCX retains uncovered beginning when first sensor point is after the lap start', () => {
  const activity = parseTcx(tcx(lap({ points: point(10, 20) + point(60, 200) })));
  assert.equal(activity.input.durationSeconds, 60);
  assert.equal(activity.input.samples[0].elapsedSeconds, 10);
});

test('TCX rejects multiple activities, decreasing distance, conflicting timestamps and missing valid timestamps', () => {
  const source = tcx(lap({ points: point(0, 0) + point(60, 200) }));
  assert.throws(() => parseTcx(source.replace('</Activities>', `<Activity Sport="Running">${lap()}</Activity></Activities>`)), /exatamente uma atividade/);
  assert.throws(() => parseTcx(tcx(lap({ points: point(0, 200) + point(60, 100) }))), /distância acumulada diminui/);
  assert.throws(() => parseTcx(tcx(lap({ points: point(0, 0) + point(0, 100) }))), /amostras conflitantes/);
  assert.throws(() => parseTcx(source.replace(at(60), '2026-11-30T10:01:00')), /fuso/);
  assert.throws(() => parseTcx(source.replaceAll('2026-11-30', '2026-02-30')), /horários válidos/);
});

test('GPX derives distance, uses elapsed clock, parses HR extensions and names safely as text', () => {
  const activity = parseGpx(gpx([gp(0, 0, 140) + gp(30, 0.001, 150) + gp(60, 0.002, 160)]));
  assert.equal(activity.name, 'Treino & recuperação');
  assert.ok(activity.input.distanceMeters > 222 && activity.input.distanceMeters < 223);
  assert.equal(activity.input.durationSeconds, 60);
  assert.equal(activity.input.averageHeartRate, 150);
  assert.equal(activity.input.distanceEstimated, true);
  assert.equal(activity.input.blocks, undefined);
  assert.match(activity.warnings.join(' '), /estimada pelas coordenadas/);
});

test('GPX segment gaps include elapsed time without fabricated connecting distance', () => {
  const activity = parseGpx(gpx([gp(0, 0) + gp(60, 0.001), gp(180, 1) + gp(240, 1.001)]));
  assert.equal(activity.input.durationSeconds, 240);
  assert.ok(activity.input.distanceMeters > 222 && activity.input.distanceMeters < 223);
  assert.equal(activity.input.samples[1].distanceMeters, activity.input.samples[2].distanceMeters);
  assert.match(activity.warnings.join(' '), /sem inventar distância/);
  assert.match(activity.warnings.join(' '), /lacunas maiores que 60/);
});

test('GPX leaves unknown sport as other explicitly and rejects bad coordinates, no time, duplicate time and multiple tracks', () => {
  const source = gpx([gp(0) + gp(60, 0.001)]);
  const activity = parseGpx(source.replace('<type>running</type>', ''));
  assert.equal(activity.input.sport, 'other');
  assert.match(activity.warnings.join(' '), /não informa a modalidade/);
  assert.throws(() => parseGpx(source.replace('lat="0"', 'lat="91"')), /coordenadas/);
  assert.throws(() => parseGpx(source.replace(`<time>${at(0)}</time>`, '')), /horários válidos/);
  assert.throws(() => parseGpx(gpx([gp(0) + gp(0, 0.001)])), /horários.*distintos/);
  assert.throws(() => parseGpx(source.replace('</gpx>', '<trk></trk></gpx>')), /exatamente uma trilha/);
});

test('date imported uses Brazil calendar across UTC midnight', () => {
  const source = gpx([gp(0) + gp(60, 0.001)]).replaceAll('T10:00:', 'T01:00:').replaceAll('T10:01:', 'T01:01:');
  assert.equal(parseGpx(source).performedOn, '2026-11-29');
});

test('XML reader supports namespaces, comments, CDATA and numeric entities without executing text', () => {
  const source = tcx(lap({ points: point(0, 0) + point(60, 200) }), { notes: '<![CDATA[<script>]]>&#32;&#x26; comentário' });
  const activity = parseTcx(source.replace('<Activities>', '<!-- harmless --><Activities>'));
  assert.equal(activity.name, '<script> & comentário');
  const prefixed = source.replaceAll('Trackpoint', 'g:Trackpoint').replace('<TrainingCenterDatabase ', '<TrainingCenterDatabase xmlns:g="urn:g" ');
  assert.equal(parseTcx(prefixed).input.samples.length, 2);
});

test('XML reader rejects entities, DTD, external instructions, malformed nesting and duplicate attributes', () => {
  const source = tcx(lap());
  for (const bad of [
    source.replace('<Activities>', '<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><Activities>'),
    source.replace('<Notes></Notes>', '<Notes>&xxe;</Notes>'),
    source.replace('<Notes></Notes>', '<Notes>A & B</Notes>'),
    source.replace('<Activities>', '<?fetch href="https://example.test"?><Activities>'),
    source.replace('</Lap>', '</NotLap>'),
    source.replace('Sport="Running"', 'Sport="Running" Sport="Biking"'),
    source + '<extra/>',
    source.replace('</Notes>', ''),
  ]) assert.throws(() => parseTcx(bad));
});

test('Cadencia JSON strips assignments and arbitrary fields while retaining structured samples and blocks', () => {
  const activity = parseActivityText(JSON.stringify({ activity: { id: 'ignored', name: 'Intervalado', performedOn: '2026-11-30', input: { sport: 'run', durationSeconds: 60, distanceMeters: 200, dangerous: 'ignored', samples: [{ elapsedSeconds: 0, distanceMeters: 0 }, { elapsedSeconds: 60, distanceMeters: 200 }], blocks: [{ durationSeconds: 60, distanceMeters: 200, kind: 'work' }] } } }), { format: 'json', fileName: '../treino.json' });
  assert.equal(activity.input.dangerous, undefined);
  assert.equal(activity.id, undefined);
  assert.equal(activity.input.blocks[0].kind, 'work');
  assert.equal(activity.source.fileName, 'treino.json');
  assert.match(activity.warnings.join(' '), /frequência cardíaca/);
});

test('Cadencia JSON rejects nonfinite/invalid numbers, reversed samples and inconsistent blocks', () => {
  const baseActivity = { performedOn: '2026-11-30', input: { sport: 'run', durationSeconds: 60 } };
  const parse = value => parseActivityText(JSON.stringify(value), { format: 'json' });
  assert.throws(() => parse({ ...baseActivity, input: { ...baseActivity.input, durationSeconds: null } }), /durar/);
  assert.throws(() => parse({ ...baseActivity, input: { ...baseActivity.input, averageHeartRate: 500 } }), /frequência cardíaca/);
  assert.throws(() => parse({ ...baseActivity, input: { ...baseActivity.input, samples: [{ elapsedSeconds: 60 }, { elapsedSeconds: 30 }] } }), /horários crescentes/);
  assert.throws(() => parse({ ...baseActivity, input: { ...baseActivity.input, blocks: [{ durationSeconds: 30 }] } }), /soma dos blocos/);
  assert.throws(() => parse({ ...baseActivity, performedOn: '2026-02-30' }), /data de realização/);
});

test('file wrapper enforces file limits and states unsupported FIT explicitly', async () => {
  await assert.rejects(parseActivityFile({ name: 'atividade.fit', size: 10, text: async () => 'binary' }), /FIT ainda não/);
  await assert.rejects(parseActivityFile({ name: 'atividade.tcx', size: ACTIVITY_IMPORT_LIMITS.bytes + 1, text: async () => '' }), /até 10 MB/);
  const activity = await parseActivityFile({ name: 'atividade.TCX', size: 100, text: async () => tcx(lap()) });
  assert.equal(activity.source.format, 'tcx');
  assert.throws(() => parseActivityText('', { format: 'tcx' }), /vazio/);
  assert.throws(() => parseActivityText('a', { fileName: 'atividade.csv' }), /TCX, GPX ou JSON/);
});

test('large or deeply nested files are rejected without silent sample truncation', () => {
  const samples = Array.from({ length: 20_001 }, (_, elapsedSeconds) => ({ elapsedSeconds }));
  const source = JSON.stringify({ performedOn: '2026-11-30', input: { sport: 'run', durationSeconds: 20_000, samples } });
  assert.throws(() => parseActivityText(source, { format: 'json' }), /20.000 amostras/);
  assert.throws(() => parseTcx('<a>'.repeat(65) + '</a>'.repeat(65)), /complexidade/);
  assert.throws(() => parseTcx(tcx(lap()).replace('<DistanceMeters>200</DistanceMeters>', '<DistanceMeters>NaN</DistanceMeters>')), /numérico inválido/);
});

test('JSON reimport retains measurement caveats and rejects zero pace instead of treating it as running', () => {
  const original = parseGpx(gpx([gp(0) + gp(60, 0.001)]));
  const imported = parseActivityText(JSON.stringify(original), { format: 'json' });
  assert.equal(imported.input.distanceEstimated, true);
  assert.match(imported.warnings.join(' '), /estimada pelas coordenadas/);
  assert.throws(() => parseActivityText(JSON.stringify({ ...original, input: { ...original.input, paceSecondsPerKm: 0 } }), { format: 'json' }), /ritmo deve ser positivo/);
});

test('short GPX recording interruption is explicitly unknown, never an observed stopped interval', () => {
  const activity = parseGpx(gpx([gp(0, 0, 100) + gp(10, 0.001, 100), gp(40, 1, 200) + gp(50, 1.001, 200)]));
  assert.equal(activity.input.samples[2].gapBefore, true);
  assert.equal(activity.input.samples[2].elapsedSeconds - activity.input.samples[1].elapsedSeconds, 30);
  assert.equal(activity.input.samples[2].distanceMeters, activity.input.samples[1].distanceMeters);
  assert.match(activity.warnings.join(' '), /interrupções explícitas/);
  const imported = parseActivityText(JSON.stringify(activity), { format: 'json' });
  assert.equal(imported.input.samples[2].gapBefore, true);
});

test('TCX track split inside a lap retains explicit unknown gap even under one minute', () => {
  const source = tcx(lap({ points: point(0, 0, 100) + point(10, 100, 100) + '</Track><Track>' + point(40, 100, 200) + point(60, 200, 200) }));
  const activity = parseTcx(source);
  assert.equal(activity.input.samples[2].gapBefore, true);
  assert.equal(activity.input.averageHeartRate, (10 * 100 + 20 * 200) / 30);
  const bad = { ...activity, input: { ...activity.input, samples: activity.input.samples.map((sample, i) => i === 2 ? { ...sample, gapBefore: 'yes' } : sample) } };
  assert.throws(() => parseActivityText(JSON.stringify(bad), { format: 'json' }), /deve ser booleano/);
});

test('adjacent TCX laps do not invent a recording interruption at a normal sample boundary', () => {
  const activity = parseTcx(tcx(lap({ points: point(0, 0) + point(59, 196) }) + lap({ start: 60, points: point(60, 200) + point(120, 400) })));
  assert.equal(activity.input.samples[2].gapBefore, undefined);
});
