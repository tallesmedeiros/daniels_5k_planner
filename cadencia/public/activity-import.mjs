/** Local, dependency-free TCX/GPX/Cadencia JSON import. Files are treated as data only. */
export const ACTIVITY_IMPORT_LIMITS = Object.freeze({ bytes: 10_000_000, samples: 20_000, blocks: 200 });
const fail = message => { throw new Error(message); };
const finite = value => typeof value === 'number' && Number.isFinite(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const cleanName = value => String(value || '').replaceAll('\\', '/').split('/').at(-1).slice(0, 200);
const localName = name => name.split(':').at(-1);
const children = (node, name) => (node?.children || []).filter(child => localName(child.name) === name);
const child = (node, name) => children(node, name)[0];
const textOf = node => node ? node.text + node.children.map(textOf).join('') : '';
const valueOf = (node, name) => textOf(child(node, name)).trim();
const decimal = value => {
  if (typeof value !== 'string' || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(value.trim())) return null;
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
};
const numeric = (node, name) => {
  const value = valueOf(node, name);
  if (!value) return null;
  const result = decimal(value);
  if (result === null) fail(`O arquivo contém um valor numérico inválido (${name}).`);
  return result;
};
const descendants = (node, name) => {
  const result = [];
  const visit = current => { for (const item of current.children) { if (localName(item.name) === name) result.push(item); visit(item); } };
  visit(node);
  return result;
};

function decodeXml(value) {
  return value.replace(/&([^;]*);|&/g, (entity, name) => {
    if (name === 'amp') return '&';
    if (name === 'lt') return '<';
    if (name === 'gt') return '>';
    if (name === 'quot') return '"';
    if (name === 'apos') return "'";
    if (name && /^(?:#\d+|#x[\da-fA-F]+)$/.test(name)) {
      const point = name.startsWith('#x') ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      if (point === 9 || point === 10 || point === 13 || (point >= 32 && point <= 0x10ffff && !(point >= 0xd800 && point <= 0xdfff) && point !== 0xfffe && point !== 0xffff)) return String.fromCodePoint(point);
    }
    fail('O XML contém uma entidade inválida ou não permitida.');
  });
}

/** A bounded XML subset reader, deliberately without DTDs, custom entities or execution. */
function readXml(source) {
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(source)) fail('O arquivo XML contém caracteres inválidos.');
  const document = { name: '#document', children: [], text: '' }, stack = [document];
  let index = 0, count = 0;
  while (index < source.length) {
    if (source[index] !== '<') {
      const end = source.indexOf('<', index), stop = end < 0 ? source.length : end;
      const content = source.slice(index, stop);
      if (content.includes(']]>')) fail('O XML contém uma sequência de texto inválida.');
      stack.at(-1).text += decodeXml(content);
      index = stop;
      continue;
    }
    if (source.startsWith('<!--', index)) {
      const end = source.indexOf('-->', index + 4);
      if (end < 0 || source.slice(index + 4, end).includes('--')) fail('Comentário XML inválido.');
      index = end + 3;
      continue;
    }
    if (source.startsWith('<![CDATA[', index)) {
      const end = source.indexOf(']]>', index + 9);
      if (end < 0 || stack.length === 1) fail('Bloco CDATA inválido.');
      stack.at(-1).text += source.slice(index + 9, end);
      index = end + 3;
      continue;
    }
    if (source.startsWith('<?xml', index)) {
      const end = source.indexOf('?>', index + 5);
      if (end < 0 || source.slice(0, index).trim() || !/^<\?xml\s/.test(source.slice(index, index + 7))) fail('Declaração XML inválida.');
      index = end + 2;
      continue;
    }
    if (source.startsWith('<!', index) || source.startsWith('<?', index)) fail('DTD, entidades externas e instruções XML não são permitidos.');
    let cursor = index + 1, closing = false;
    if (source[cursor] === '/') { closing = true; cursor++; }
    const nameMatch = /^[A-Za-z_][A-Za-z0-9_.:-]*/.exec(source.slice(cursor));
    if (!nameMatch) fail('O arquivo XML contém uma tag inválida.');
    const name = nameMatch[0]; cursor += name.length;
    const attrs = Object.create(null);
    let selfClosing = false;
    while (cursor < source.length) {
      const before = cursor;
      while (/\s/.test(source[cursor] || '') && cursor < source.length) cursor++;
      if (source[cursor] === '>') { cursor++; break; }
      if (!closing && source.startsWith('/>', cursor)) { selfClosing = true; cursor += 2; break; }
      if (closing || before === cursor) fail('Atributos XML inválidos.');
      const attributeMatch = /^[A-Za-z_][A-Za-z0-9_.:-]*/.exec(source.slice(cursor));
      if (!attributeMatch) fail('Atributo XML inválido.');
      const attribute = attributeMatch[0]; cursor += attribute.length;
      if (Object.hasOwn(attrs, attribute)) fail('O XML contém um atributo duplicado.');
      while (/\s/.test(source[cursor] || '') && cursor < source.length) cursor++;
      if (source[cursor++] !== '=') fail('Atributo XML sem valor.');
      while (/\s/.test(source[cursor] || '') && cursor < source.length) cursor++;
      const quote = source[cursor++];
      if (quote !== '"' && quote !== "'") fail('Use atributos XML entre aspas.');
      const end = source.indexOf(quote, cursor);
      if (end < 0 || source.slice(cursor, end).includes('<')) fail('Valor de atributo XML inválido.');
      attrs[attribute] = decodeXml(source.slice(cursor, end));
      cursor = end + 1;
    }
    if (source[cursor - 1] !== '>') fail('O arquivo XML está incompleto.');
    if (closing) {
      if (stack.length === 1 || stack.at(-1).name !== name) fail('As tags do arquivo XML não estão corretamente fechadas.');
      stack.pop();
    } else {
      if (++count > 300_000 || stack.length > 64) fail('O arquivo XML excede o limite de complexidade.');
      const node = { name, attrs, children: [], text: '' };
      stack.at(-1).children.push(node);
      if (!selfClosing) stack.push(node);
    }
    index = cursor;
  }
  if (stack.length !== 1 || document.children.length !== 1 || document.text.trim()) fail('O arquivo não contém um documento XML válido.');
  return document.children[0];
}

function instant(value, required = true) {
  if (!value && !required) return null;
  // An explicit offset avoids silently interpreting a device timestamp in the computer's timezone.
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(value) || !validDate(value.slice(0, 10)) || !Number.isFinite(Date.parse(value))) fail('O arquivo precisa de horários válidos com fuso (UTC ou deslocamento explícito).');
  return Date.parse(value);
}
function dateBrazil(time) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));
}
function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T12:00:00Z`)) && new Date(`${value}T12:00:00Z`).toISOString().slice(0, 10) === value;
}
function heartRate(value) {
  if (value === null) return undefined;
  if (!finite(value) || value < 20 || value > 260) fail('O arquivo contém uma frequência cardíaca fora do intervalo de 20 a 260 bpm.');
  return value;
}
function sampleAverage(samples) {
  let sum = 0, seconds = 0;
  for (let i = 1; i < samples.length; i++) {
    const a = samples[i - 1], b = samples[i], duration = b.elapsedSeconds - a.elapsedSeconds;
    if (!b.gapBefore && finite(a.heartRate) && finite(b.heartRate) && duration <= 60) { sum += (a.heartRate + b.heartRate) * duration / 2; seconds += duration; }
  }
  return seconds ? sum / seconds : undefined;
}
function warnGaps(samples, warnings) {
  if (samples.some((sample, index) => index && sample.elapsedSeconds - samples[index - 1].elapsedSeconds > 60)) warnings.push('Há lacunas maiores que 60 segundos entre registros. O tempo decorrido inclui essas lacunas; a intensidade nelas não foi medida.');
  if (samples.some(sample => sample.gapBefore)) warnings.push('Há interrupções explícitas da gravação. Os intervalos entre segmentos ficam sem informação de movimento e FC, mesmo quando curtos.');
}

function parseTcx(root) {
  if (localName(root.name) !== 'TrainingCenterDatabase') fail('O arquivo não é um TCX compatível.');
  const activities = descendants(root, 'Activity');
  if (activities.length !== 1) fail('Importe um TCX contendo exatamente uma atividade.');
  const activity = activities[0], laps = children(activity, 'Lap');
  if (!laps.length) fail('O TCX não contém voltas com duração.');
  if (laps.length > ACTIVITY_IMPORT_LIMITS.blocks) fail('O TCX contém mais de 200 voltas; exporte uma atividade menor.');
  const sport = { Running: 'run', Biking: 'bike', Swimming: 'swim', Other: 'other' }[activity.attrs.Sport];
  if (!sport) fail('A modalidade do TCX não é reconhecida.');
  const warnings = [], points = [], blocks = [];
  const declaredStart = instant(valueOf(activity, 'Id'), false);
  let summedDuration = 0, summedDistance = 0, allDistances = true, firstStart = null, lastEnd = null;
  let offset = 0, previousRawDistance = null, previousGlobalDistance = null, previousLap = -1, previousTime = null;
  for (const [lapIndex, lap] of laps.entries()) {
    const duration = numeric(lap, 'TotalTimeSeconds'), distance = numeric(lap, 'DistanceMeters');
    if (!(duration > 0) || duration > 86400) fail('Cada volta do TCX precisa de duração positiva, de até 24 horas.');
    if (distance !== null && (distance < 0 || distance > 2_000_000)) fail('O TCX contém uma distância inválida.');
    const start = instant(lap.attrs.StartTime, false), previousLapEnd = lastEnd;
    if (firstStart === null && start !== null) firstStart = start;
    if (start !== null) lastEnd = Math.max(lastEnd ?? 0, start + duration * 1000);
    summedDuration += duration;
    if (distance === null) allDistances = false; else summedDistance += distance;
    const block = { durationSeconds: duration };
    if (distance !== null) block.distanceMeters = distance;
    if (distance > 0 && ['run','swim'].includes(sport)) block.paceSecondsPerKm = duration * 1000 / distance;
    const hr = heartRate(numeric(child(lap, 'AverageHeartRateBpm'), 'Value'));
    if (hr !== undefined) block.heartRate = hr;
    if (valueOf(lap, 'Intensity') === 'Resting') block.kind = 'recovery';
    blocks.push(block);
    for (const track of children(lap, 'Track')) for (const [pointIndex, point] of children(track, 'Trackpoint').entries()) {
      if (points.length >= ACTIVITY_IMPORT_LIMITS.samples) fail('O arquivo ultrapassa o limite de 20.000 registros de tempo.');
      const time = instant(valueOf(point, 'Time'));
      if (previousTime !== null && time < previousTime) fail('Os horários do TCX precisam estar em ordem cronológica.');
      const rawDistance = numeric(point, 'DistanceMeters');
      if (rawDistance !== null && (rawDistance < 0 || rawDistance > 2_000_000)) fail('O TCX contém distância de amostra inválida.');
      if (rawDistance !== null && previousRawDistance !== null && rawDistance < previousRawDistance) {
        if (lapIndex === previousLap) fail('A distância acumulada diminui dentro de uma volta do TCX.');
        offset = previousGlobalDistance;
        warnings.push('A distância do dispositivo reinicia entre voltas; as voltas foram concatenadas.');
      }
      const measured = { time };
      // Separate Track elements within a lap are recording breaks. A normal
      // new lap is not: mark it only when its start proves an inter-lap gap.
      if (pointIndex === 0 && previousTime !== null && time > previousTime && (lapIndex === previousLap || (start !== null && previousLapEnd !== null && start > previousLapEnd))) measured.gapBefore = true;
      if (rawDistance !== null) { measured.distanceMeters = offset + rawDistance; previousRawDistance = rawDistance; previousGlobalDistance = measured.distanceMeters; }
      const hr = heartRate(numeric(child(point, 'HeartRateBpm'), 'Value'));
      if (hr !== undefined) measured.heartRate = hr;
      // Some exporters duplicate the boundary point at the beginning of the next lap.
      if (previousTime === time) {
        const old = points.at(-1);
        if ((finite(old.distanceMeters) && finite(measured.distanceMeters) && Math.abs(old.distanceMeters - measured.distanceMeters) > 1) || (finite(old.heartRate) && finite(measured.heartRate) && old.heartRate !== measured.heartRate)) fail('O TCX contém amostras conflitantes no mesmo horário.');
        Object.assign(old, measured);
      } else points.push(measured);
      previousTime = time; previousLap = lapIndex;
    }
  }
  const start = firstStart ?? points[0]?.time ?? declaredStart;
  if (start === null || start === undefined) fail('O TCX não contém a data inicial da atividade.');
  if (points.some(point => point.time < start)) fail('Há amostras anteriores ao início da atividade no TCX.');
  const end = Math.max(lastEnd ?? start, start + summedDuration * 1000, points.at(-1)?.time ?? start);
  const input = { sport, durationSeconds: (end - start) / 1000, startedAt: new Date(start).toISOString(), paceReliable: true };
  if (allDistances && summedDistance > 0) input.distanceMeters = summedDistance;
  else if (previousGlobalDistance > 0) input.distanceMeters = previousGlobalDistance;
  if (points.length >= 2) input.samples = points.map(({ time, ...sample }) => ({ elapsedSeconds: (time - start) / 1000, ...sample }));
  if (Math.abs(summedDuration - input.durationSeconds) <= 1) input.blocks = blocks;
  else warnings.push('O tempo decorrido inclui pausas entre voltas; os totais ativos das voltas não foram usados como sequência completa.');
  if (input.samples) { input.averageHeartRate = sampleAverage(input.samples); warnGaps(input.samples, warnings); }
  if (input.averageHeartRate === undefined && blocks.every(block => finite(block.heartRate))) input.averageHeartRate = blocks.reduce((sum, block) => sum + block.durationSeconds * block.heartRate, 0) / summedDuration;
  if (['run','swim'].includes(sport) && input.distanceMeters > 0) input.paceSecondsPerKm = input.durationSeconds * 1000 / input.distanceMeters;
  if (!input.samples) warnings.push('O TCX não contém uma série temporal suficiente. Voltas e totais não demonstram, sozinhos, o cumprimento de todas as pausas.');
  if (!input.samples && !blocks.some(block => block.kind)) warnings.push('As voltas não identificam estímulos e recuperações; intervalos programados podem permanecer sem avaliação.');
  return { name: valueOf(activity, 'Notes') || `Atividade ${sport === 'run' ? 'de corrida' : sport === 'bike' ? 'de ciclismo' : 'importada'}`, performedOn: dateBrazil(start), input, warnings };
}

function haversine(a, b) {
  const radians = value => value * Math.PI / 180;
  const dlat = radians(b.lat - a.lat), dlon = radians(b.lon - a.lon);
  const sin = Math.sin(dlat / 2) ** 2 + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(dlon / 2) ** 2;
  return 6_371_000 * 2 * Math.atan2(Math.sqrt(sin), Math.sqrt(Math.max(0, 1 - sin)));
}
function parseGpx(root) {
  if (localName(root.name) !== 'gpx') fail('O arquivo não é um GPX compatível.');
  const tracks = children(root, 'trk');
  if (tracks.length !== 1) fail('Importe um GPX contendo exatamente uma trilha de atividade.');
  const track = tracks[0], segments = children(track, 'trkseg'), samples = [];
  const type = valueOf(track, 'type').toLowerCase();
  const sport = ['cycling', 'biking', 'bike', 'ride', 'ciclismo'].includes(type) ? 'bike' : ['running', 'run', 'corrida'].includes(type) ? 'run' : ['swimming','swim','natação','natacao'].includes(type) ? 'swim' : 'other';
  const warnings = ['A distância do GPX foi estimada pelas coordenadas GPS; precisão e lacunas de gravação podem alterar o resultado.'];
  if (!type) warnings.push('O GPX não informa a modalidade. Selecione a modalidade correta antes de salvar.');
  else if (sport === 'other') warnings.push('A modalidade indicada no GPX não foi reconhecida. Selecione a modalidade correta antes de salvar.');
  let start = null, lastTime = null, distance = 0;
  for (const segment of segments) {
    let previous = null;
    for (const point of children(segment, 'trkpt')) {
      if (samples.length >= ACTIVITY_IMPORT_LIMITS.samples) fail('O arquivo ultrapassa o limite de 20.000 registros de tempo.');
      const lat = decimal(point.attrs.lat), lon = decimal(point.attrs.lon), time = instant(valueOf(point, 'time'));
      if (lat === null || lon === null || Math.abs(lat) > 90 || Math.abs(lon) > 180) fail('O GPX contém coordenadas inválidas.');
      if (lastTime !== null && time <= lastTime) fail('Os horários do GPX precisam ser distintos e estar em ordem cronológica.');
      if (start === null) start = time;
      if (previous) distance += haversine(previous, { lat, lon });
      const sample = { elapsedSeconds: (time - start) / 1000, distanceMeters: distance };
      if (!previous && samples.length) sample.gapBefore = true;
      const hrText = textOf(descendants(point, 'hr')[0]).trim();
      if (hrText && decimal(hrText) === null) fail('O GPX contém uma frequência cardíaca inválida.');
      const hr = heartRate(decimal(hrText));
      if (hr !== undefined) sample.heartRate = hr;
      samples.push(sample);
      previous = { lat, lon }; lastTime = time;
    }
  }
  if (samples.length < 2) fail('O GPX precisa de pelo menos dois pontos com horário.');
  const input = { sport, durationSeconds: (lastTime - start) / 1000, startedAt: new Date(start).toISOString(), samples, distanceEstimated: true, paceReliable: true };
  if (distance > 0) { input.distanceMeters = distance; if (['run','swim'].includes(sport)) input.paceSecondsPerKm = input.durationSeconds * 1000 / distance; }
  input.averageHeartRate = sampleAverage(samples);
  if (segments.length > 1) warnings.push('O GPX tem interrupções entre segmentos: o tempo das lacunas foi preservado, sem inventar distância entre os segmentos.');
  warnGaps(samples, warnings);
  return { name: valueOf(track, 'name') || 'Atividade GPX', performedOn: dateBrazil(start), input, warnings };
}

function parseJson(source) {
  let parsed;
  try { parsed = JSON.parse(source); } catch { fail('O arquivo não contém JSON válido.'); }
  const raw = object(parsed?.activity) ? parsed.activity : parsed;
  if (!object(raw) || !object(raw.input)) fail('Use um JSON de atividade Cadencia com os campos performedOn e input.');
  const input = {};
  for (const key of ['sport', 'durationSeconds', 'distanceMeters', 'paceSecondsPerKm', 'normalizedPowerWatts', 'averagePowerWatts', 'averageHeartRate', 'paceReliable', 'distanceEstimated', 'startedAt']) if (raw.input[key] !== undefined) input[key] = raw.input[key];
  if (raw.input.samples !== undefined) {
    if (!Array.isArray(raw.input.samples)) fail('As amostras do JSON devem ser uma lista.');
    input.samples = raw.input.samples.map(sample => {
      if (!object(sample)) fail('Amostra JSON inválida.');
      return Object.fromEntries(['elapsedSeconds', 'distanceMeters', 'heartRate', 'gapBefore'].filter(key => sample[key] !== undefined).map(key => [key, sample[key]]));
    });
  }
  if (raw.input.blocks !== undefined) {
    if (!Array.isArray(raw.input.blocks)) fail('Os blocos do JSON devem ser uma lista.');
    input.blocks = raw.input.blocks.map(block => {
      if (!object(block)) fail('Bloco JSON inválido.');
      return Object.fromEntries(['durationSeconds', 'distanceMeters', 'paceSecondsPerKm', 'powerWatts', 'heartRate', 'kind'].filter(key => block[key] !== undefined).map(key => [key, block[key]]));
    });
  }
  const warnings = Array.isArray(raw.input.importWarnings) ? raw.input.importWarnings.filter(warning => typeof warning === 'string').slice(0, 20).map(warning => warning.slice(0, 300)) : [];
  return { name: raw.name || 'Atividade importada', performedOn: raw.performedOn, input, warnings };
}

function validateActivity(activity) {
  const input = activity.input;
  if (!validDate(activity.performedOn) || activity.performedOn < '2000-01-01') fail('Informe uma data de realização válida a partir do ano 2000.');
  if (!['run', 'bike', 'swim', 'strength', 'other'].includes(input.sport)) fail('A modalidade da atividade não é válida.');
  if (!finite(input.durationSeconds) || input.durationSeconds <= 0 || input.durationSeconds > 86400) fail('A atividade deve durar mais de zero e no máximo 24 horas.');
  if (input.startedAt !== undefined) instant(input.startedAt);
  if (input.distanceMeters !== undefined && (!finite(input.distanceMeters) || input.distanceMeters <= 0 || input.distanceMeters > 2_000_000)) fail('A distância da atividade deve ser positiva, de até 2.000 km.');
  for (const key of ['paceReliable', 'distanceEstimated']) if (input[key] !== undefined && typeof input[key] !== 'boolean') fail('Os indicadores de confiabilidade do JSON devem ser booleanos.');
  for (const key of ['paceSecondsPerKm', 'normalizedPowerWatts', 'averagePowerWatts', 'averageHeartRate']) if (input[key] !== undefined && (!finite(input[key]) || input[key] < 0)) fail('A atividade contém medidas inválidas.');
  if (input.paceSecondsPerKm === 0) fail('O ritmo deve ser positivo ou não informado.');
  if (input.averageHeartRate !== undefined) heartRate(input.averageHeartRate);
  if (input.samples) {
    if (input.samples.length < 2 || input.samples.length > ACTIVITY_IMPORT_LIMITS.samples) fail('Use de 2 a 20.000 amostras de tempo.');
    let lastTime = -1, lastDistance = -1;
    for (const sample of input.samples) {
      if (!finite(sample.elapsedSeconds) || sample.elapsedSeconds < 0 || sample.elapsedSeconds <= lastTime || sample.elapsedSeconds > input.durationSeconds + 1) fail('As amostras devem ter horários crescentes dentro da duração da atividade.');
      if (sample.distanceMeters !== undefined) {
        if (!finite(sample.distanceMeters) || sample.distanceMeters < 0 || sample.distanceMeters < lastDistance || sample.distanceMeters > 2_000_000) fail('As distâncias acumuladas das amostras devem ser válidas e não decrescentes.');
        lastDistance = sample.distanceMeters;
      }
      if (sample.heartRate !== undefined) heartRate(sample.heartRate);
      if (sample.gapBefore !== undefined && typeof sample.gapBefore !== 'boolean') fail('O indicador de interrupção da amostra deve ser booleano.');
      lastTime = sample.elapsedSeconds;
    }
  }
  if (input.blocks) {
    if (input.blocks.length < 1 || input.blocks.length > ACTIVITY_IMPORT_LIMITS.blocks) fail('Use de 1 a 200 blocos na atividade.');
    let duration = 0;
    for (const block of input.blocks) {
      if (!finite(block.durationSeconds) || block.durationSeconds <= 0 || block.durationSeconds > 86400) fail('Cada bloco precisa de uma duração positiva válida.');
      duration += block.durationSeconds;
      if (block.distanceMeters !== undefined && (!finite(block.distanceMeters) || block.distanceMeters < 0 || block.distanceMeters > 2_000_000)) fail('A distância de um bloco é inválida.');
      for (const key of ['paceSecondsPerKm', 'powerWatts']) if (block[key] !== undefined && (!finite(block[key]) || block[key] < 0)) fail('As medidas de um bloco são inválidas.');
      if (block.paceSecondsPerKm === 0) fail('O ritmo de um bloco deve ser positivo ou não informado.');
      if (block.heartRate !== undefined) heartRate(block.heartRate);
      if (block.kind !== undefined && !['work', 'recovery', 'warmup', 'cooldown'].includes(block.kind)) fail('O tipo de bloco é inválido.');
    }
    if (Math.abs(duration - input.durationSeconds) > 1) fail('A soma dos blocos deve corresponder à duração da atividade.');
  }
  if (!finite(input.averageHeartRate) && !input.samples?.some(sample => finite(sample.heartRate)) && !input.blocks?.some(block => finite(block.heartRate))) activity.warnings.push('O arquivo não contém frequência cardíaca; alvos de FC não poderão ser avaliados.');
  activity.name = String(activity.name).trim().slice(0, 100) || 'Atividade importada';
  for (const key of Object.keys(input)) if (input[key] === undefined) delete input[key];
  return activity;
}

export function parseActivityText(source, { format, fileName = '' } = {}) {
  if (typeof source !== 'string' || !source.trim()) fail('O arquivo está vazio.');
  if (new TextEncoder().encode(source).byteLength > ACTIVITY_IMPORT_LIMITS.bytes) fail('Use um arquivo de até 10 MB.');
  const name = cleanName(fileName), extension = String(format || name.split('.').at(-1) || '').toLowerCase().replace(/^\./, '');
  const selected = extension || (source.trim().startsWith('{') ? 'json' : '');
  if (selected === 'fit') fail('Arquivos FIT ainda não são aceitos. Exporte a atividade como TCX ou GPX.');
  if (!['tcx', 'gpx', 'json'].includes(selected)) fail('Escolha um arquivo TCX, GPX ou JSON de atividade Cadencia.');
  const text = source.replace(/^\uFEFF/, '');
  const activity = validateActivity(selected === 'json' ? parseJson(text) : selected === 'tcx' ? parseTcx(readXml(text)) : parseGpx(readXml(text)));
  const sourceInfo = { format: selected, fileName: name || `atividade.${selected}` };
  activity.warnings = [...new Set(activity.warnings)].slice(0, 20).map(warning => warning.slice(0, 300));
  activity.source = sourceInfo;
  activity.input.source = sourceInfo;
  activity.input.importWarnings = activity.warnings;
  return activity;
}

export async function parseActivityFile(file) {
  if (!file || typeof file.text !== 'function') fail('Selecione um arquivo de atividade.');
  if (file.size > ACTIVITY_IMPORT_LIMITS.bytes) fail('Use um arquivo de até 10 MB.');
  if (/\.fit$/i.test(file.name || '')) fail('Arquivos FIT ainda não são aceitos. Exporte a atividade como TCX ou GPX.');
  return parseActivityText(await file.text(), { fileName: file.name });
}
