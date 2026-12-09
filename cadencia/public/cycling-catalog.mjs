// Original Cadência sessions. The power bands follow Coggan, the heart-rate
// bands follow Friel, and the interval doses are choices of this catalog.
// Friel: https://joefrieltraining.com/intervals-part-5/
// Friel: https://www.trainingpeaks.com/learn/articles/joe-friel-s-quick-guide-to-setting-zones/
// Coggan: https://www.trainingpeaks.com/blog/power-training-levels/
// Allen: https://www.trainingpeaks.com/blog/how-to-interpret-power-data-and-what-to-do-with-it/

const ALL = ['beginner', 'intermediate', 'advanced'];
const EXPERIENCED = ['intermediate', 'advanced'];
const ADVANCED = ['advanced'];
const STEADY = ['PSE', 'FTP', 'FC'];
const THRESHOLD = ['PSE', 'FTP', 'CP', 'FC'];
const POWER = ['PSE', 'FTP'];
const PERCEIVED = ['PSE'];

// LTHR 50 is the first integer that permits a 40 bpm target strictly below
// 81% of LTHR, within the application's accepted 40–230 bpm range.
export const CYCLING_LTHR_RANGE = Object.freeze({ min: 50, max: 230 });

const recovery = { pse: 2, ftp: [35, 54], cp: [40, 58], fc: 'recovery' };
const endurance = { pse: 3, ftp: [56, 75], cp: [58, 70], fc: 'endurance' };
const enduranceLow = { pse: 2, ftp: [56, 65], fc: 'enduranceLow' };
const enduranceHigh = { pse: 3, ftp: [66, 75], fc: 'enduranceHigh' };
const tempo = { pse: 4, ftp: [76, 86], fc: 'tempo' };
const subThreshold = { pse: 5, ftp: [86, 90], fc: 'tempo' };
const thresholdEntry = { pse: 6, ftp: [91, 100], cp: [90, 95], fc: 'threshold' };
const thresholdSustained = { pse: 6, ftp: [95, 102], cp: [91, 96], fc: 'threshold' };
const thresholdLong = { pse: 6, ftp: [92, 98], cp: [88, 94], fc: 'threshold' };
const vo2 = { pse: 8, ftp: [106, 120] };
const vo2Short = { pse: 8, ftp: [109, 118] };
const microInterval = { pse: 8, ftp: [112, 120] };
const anaerobicShort = { pse: 9, ftp: [122, 136] };
const anaerobicLong = { pse: 9, ftp: [121, 130] };
const sprint = { pse: 9 };
const acceleration = { pse: 8 };

function continuous(stage, seconds, effort) {
  return { stage, kind: 'continuous', seconds, effort };
}

const main = (seconds, effort) => continuous('main', seconds, effort);

function repeat(reps, seconds, recoverySeconds, effort, lastRecovery = false) {
  return { stage: 'main', kind: 'interval', seconds, effort, reps, recoverySeconds, lastRecovery };
}

function ride(warmupSeconds, mainBlocks, cooldownSeconds) {
  return [continuous('warmup', warmupSeconds, recovery), ...mainBlocks, continuous('cooldown', cooldownSeconds, recovery)];
}

function template({ levels, targetModes, blocks, ...details }) {
  return Object.freeze({
    sport: 'bike', ...details, levels: Object.freeze([...levels]), targetModes: Object.freeze([...targetModes]),
    blocks: Object.freeze(blocks.map(({ effort, ...block }) => Object.freeze({
      ...block,
      effort: Object.freeze({ ...effort, ...(effort.ftp ? { ftp: Object.freeze([...effort.ftp]) } : {}), ...(effort.cp ? { cp: Object.freeze([...effort.cp]) } : {}) }),
    }))),
  });
}

export const CYCLING_TEMPLATES = Object.freeze([
  template({
    id: 'bike-recovery-30min', name: 'Recuperação ativa · 30 min', code: 'REC30', type: 'easy', classification: 'E', levels: ALL, targetModes: STEADY,
    description: 'Pedalada muito leve, com marcha solta e conversa confortável.',
    rationale: 'Cabe após uma sessão exigente ou entre dias de maior volume. Mantenha a resistência baixa em subidas e no rolo.',
    blocks: ride(300, [main(1200, recovery)], 300),
  }),
  template({
    id: 'bike-endurance-steady-60min', name: 'Endurance estável · 60 min', code: 'END60', type: 'easy', classification: 'E', levels: ALL, targetModes: STEADY,
    description: 'Bloco aeróbico contínuo em terreno regular ou no rolo.',
    rationale: 'Trabalhe a regularidade do esforço. Use a marcha para manter intensidade estável quando o terreno variar.',
    blocks: ride(600, [main(2400, endurance)], 600),
  }),
  template({
    id: 'bike-endurance-3x12min', name: 'Endurance em blocos · 3 × 12 min', code: 'END312', type: 'easy', classification: 'E', levels: ALL, targetModes: STEADY,
    description: 'Três trechos de endurance com pausas leves para retomar o ritmo.',
    rationale: 'Fracionar o tempo facilita manter o esforço aeróbico por igual. Pedale solto durante as pausas.',
    blocks: ride(720, [repeat(3, 720, 180, endurance)], 480),
  }),
  template({
    id: 'bike-endurance-progressive-50min', name: 'Endurance progressivo · 50 min', code: 'END50P', type: 'easy', classification: 'E', levels: ALL, targetModes: STEADY,
    description: 'Comece pela parte baixa do endurance e avance até a parte alta, mantendo a conversa possível.',
    rationale: 'A progressão acontece dentro da mesma intensidade aeróbica. Mantenha a parte alta somente enquanto o esforço estiver estável.',
    blocks: ride(600, [main(900, enduranceLow), main(900, enduranceHigh)], 600),
  }),
  template({
    id: 'bike-long-steady-90min', name: 'Longo constante · 90 min', code: 'LON90', type: 'long', classification: 'L', levels: ALL, targetModes: STEADY,
    description: 'Pedal contínuo para acumular tempo aeróbico com intensidade estável.',
    rationale: 'Escolha esta duração quando ela for compatível com os pedais recentes. Ajuste o percurso e planeje a hidratação.',
    blocks: ride(720, [main(4080, endurance)], 600),
  }),
  template({
    id: 'bike-long-3x30min', name: 'Longo em blocos · 3 × 30 min', code: 'LON330', type: 'long', classification: 'L', levels: EXPERIENCED, targetModes: STEADY,
    description: 'Três blocos longos de endurance com tempo de giro leve entre eles.',
    rationale: 'As pausas ajudam a retomar a técnica e o esforço com regularidade. Combine alimentação e hidratação conforme sua rotina de pedais longos.',
    blocks: ride(720, [repeat(3, 1800, 240, endurance)], 600),
  }),
  template({
    id: 'bike-long-progressive-150min', name: 'Longo progressivo · 150 min', code: 'LON150P', type: 'long', classification: 'L', levels: ADVANCED, targetModes: STEADY,
    description: 'Pedal de duas horas e meia com progressão suave dentro do endurance.',
    rationale: 'Quem já tolera esta duração pode firmar o esforço no final. Se a fadiga comprometer a regularidade, conclua a parte final em giro leve.',
    blocks: ride(900, [main(3600, enduranceLow), main(2100, endurance), main(1500, enduranceHigh)], 900),
  }),
  template({
    id: 'bike-tempo-2x12min', name: 'Tempo controlado · 2 × 12 min', code: 'TMP212', type: 'tempo', classification: 'Q2', levels: EXPERIENCED, targetModes: STEADY,
    description: 'Dois blocos de tempo com esforço firme e repetível.',
    rationale: 'Comece na parte baixa da faixa e procure repetir a mesma execução na segunda passagem. Recupere girando leve.',
    blocks: ride(720, [repeat(2, 720, 240, tempo)], 600),
  }),
  template({
    id: 'bike-subthreshold-3x10min', name: 'Sublimiar · 3 × 10 min', code: 'SUB310', type: 'tempo', classification: 'Q2', levels: EXPERIENCED, targetModes: STEADY,
    description: 'Três blocos firmes abaixo do limiar com pausas curtas.',
    rationale: 'O objetivo é repetir os blocos de forma estável. Se a cadência ou a intensidade cair, reduza a exigência da parte final.',
    blocks: ride(840, [repeat(3, 600, 180, subThreshold)], 600),
  }),
  template({
    id: 'bike-subthreshold-steady-25min', name: 'Sublimiar sustentado · 25 min', code: 'SUB25', type: 'tempo', classification: 'Q2', levels: EXPERIENCED, targetModes: STEADY,
    description: 'Trecho único de 25 minutos para praticar um ritmo sub-limiar constante.',
    rationale: 'A duração contínua pede uma intensidade que você consiga sustentar. Escolha um trecho regular e mantenha a pedalada uniforme até o fim.',
    blocks: ride(900, [main(1500, subThreshold)], 600),
  }),
  template({
    id: 'bike-threshold-3x8min', name: 'Limiar fracionado · 3 × 8 min', code: 'LIM38', type: 'tempo', classification: 'Q1', levels: EXPERIENCED, targetModes: THRESHOLD,
    description: 'Três blocos de oito minutos próximos do limiar com breves recuperações.',
    rationale: 'Um primeiro passo para acumular tempo perto do limiar. Pedale leve nas pausas e mantenha a intensidade repetível.',
    blocks: ride(900, [repeat(3, 480, 120, thresholdEntry)], 600),
  }),
  template({
    id: 'bike-threshold-2x12min', name: 'Limiar sustentado · 2 × 12 min', code: 'LIM212', type: 'tempo', classification: 'Q1', levels: EXPERIENCED, targetModes: THRESHOLD,
    description: 'Dois esforços mais longos para sustentar a potência ou o esforço de limiar.',
    rationale: 'Depois de tolerar trechos mais curtos perto do limiar, procure distribuir a intensidade igualmente entre as duas repetições.',
    blocks: ride(900, [repeat(2, 720, 180, thresholdSustained)], 720),
  }),
  template({
    id: 'bike-threshold-2x16min', name: 'Limiar longo · 2 × 16 min', code: 'LIM216', type: 'tempo', classification: 'Q1', levels: ADVANCED, targetModes: THRESHOLD,
    description: 'Dois blocos prolongados na parte controlada do limiar.',
    rationale: 'O aumento do tempo pede um alvo mais contido. Preserve o ritmo da segunda metade e encerre a parte principal se o esforço deixar de ser sustentável.',
    blocks: ride(1080, [repeat(2, 960, 240, thresholdLong)], 720),
  }),
  template({
    id: 'bike-vo2-4x3min', name: 'VO₂máx · 4 × 3 min', code: 'VO243', type: 'interval', classification: 'Q1', levels: EXPERIENCED, targetModes: POWER,
    description: 'Quatro esforços aeróbicos altos de três minutos, com giro leve pelo mesmo tempo entre eles.',
    rationale: 'Comece na parte baixa da faixa para manter a qualidade nas quatro repetições. Faça este treino em condição de recuperar bem entre estímulos.',
    blocks: ride(960, [repeat(4, 180, 180, vo2)], 720),
  }),
  template({
    id: 'bike-vo2-5x150s', name: 'VO₂máx · 5 × 2 min 30 s', code: 'VO25150', type: 'interval', classification: 'Q1', levels: EXPERIENCED, targetModes: POWER,
    description: 'Cinco intervalos de dois minutos e meio, com resistência bem distribuída do início ao fim.',
    rationale: 'Os estímulos mais curtos dão outra forma de acumular esforço aeróbico alto. Reduza a intensidade se a qualidade cair antes da última repetição.',
    blocks: ride(900, [repeat(5, 150, 150, vo2Short)], 720),
  }),
  template({
    id: 'bike-vo2-microinterval-2x6', name: 'VO₂máx alternado · 2 séries de 6 × 30 s', code: 'VO22630', type: 'interval', classification: 'Q1', levels: ADVANCED, targetModes: POWER,
    description: 'Duas séries de seis esforços de 30 segundos, alternados com 30 segundos leves.',
    rationale: 'O giro leve entre séries permite retomar a qualidade dos intervalos curtos. A intensidade precisa ficar repetível, com uma aceleração controlada.',
    blocks: ride(1080, [repeat(6, 30, 30, microInterval, true), main(180, recovery), repeat(6, 30, 30, microInterval)], 720),
  }),
  template({
    id: 'bike-anaerobic-5x45s', name: 'Capacidade anaeróbia · 5 × 45 s', code: 'ANA545', type: 'interval', classification: 'Q1', levels: ADVANCED, targetModes: POWER,
    description: 'Cinco esforços fortes de 45 segundos com quatro minutos de giro leve entre eles.',
    rationale: 'A pausa longa ajuda a preservar a qualidade de cada esforço. Encerre os estímulos se a potência, a cadência ou o controle da bicicleta cair de forma clara.',
    blocks: ride(1080, [repeat(5, 45, 240, anaerobicShort)], 720),
  }),
  template({
    id: 'bike-anaerobic-4x60s', name: 'Capacidade anaeróbia · 4 × 1 min', code: 'ANA460', type: 'interval', classification: 'Q1', levels: ADVANCED, targetModes: POWER,
    description: 'Quatro esforços de um minuto com recuperação suficiente para repetir o alvo.',
    rationale: 'Um estímulo mais longo pede uma faixa mais contida e uma pausa mais longa. Mantenha a execução estável até o fim da repetição.',
    blocks: ride(1080, [repeat(4, 60, 270, anaerobicLong)], 720),
  }),
  template({
    id: 'bike-flying-sprint-6x8s', name: 'Sprint lançado · 6 × 8 s', code: 'SPR68', type: 'repetition', classification: 'Q2', levels: ADVANCED, targetModes: PERCEIVED,
    description: 'Acelere forte por oito segundos a partir de uma pedalada já em movimento. Use o rolo ou um trecho plano, reto e sem trânsito.',
    rationale: 'Recupere quatro minutos em giro muito leve entre sprints. Encerre o bloco assim que perder qualidade de aceleração, controle ou coordenação.',
    blocks: [continuous('warmup', 480, recovery), continuous('warmup', 480, endurance), repeat(6, 8, 240, sprint), continuous('cooldown', 720, recovery)],
  }),
  template({
    id: 'bike-neuromuscular-5x10s', name: 'Aceleração neuromuscular · 5 × 10 s', code: 'NEU510', type: 'repetition', classification: 'Q2', levels: EXPERIENCED, targetModes: PERCEIVED,
    description: 'Cinco acelerações curtas sentado, em marcha moderada, no rolo ou em local seguro e sem trânsito.',
    rationale: 'Aumente a cadência mantendo o tronco estável e recupere em giro leve por três minutos e meio. Encerre o bloco se a pedalada perder coordenação.',
    blocks: [continuous('warmup', 600, recovery), continuous('warmup', 480, endurance), repeat(5, 10, 210, acceleration), continuous('cooldown', 600, recovery)],
  }),
  template({
    id: 'bike-fartlek-5x2plus2min', name: 'Fartlek de potência · 5 × (2 min + 2 min)', code: 'FAR522', type: 'fartlek', classification: 'Q2', levels: EXPERIENCED, targetModes: POWER,
    description: 'Alterne dois minutos firmes e dois minutos de endurance em cinco ciclos.',
    rationale: 'As duas intensidades formam um bloco contínuo com mudanças de ritmo. Volte ao endurance de forma gradual ao terminar cada estímulo.',
    blocks: ride(720, Array.from({ length: 5 }, () => [main(120, tempo), main(120, endurance)]).flat(), 600),
  }),
]);

const catalog = new Map(CYCLING_TEMPLATES.map(item => [item.id, item]));
const hrBands = { enduranceLow: [81, 84], endurance: [81, 89], enduranceHigh: [85, 89], tempo: [90, 93], threshold: [94, 99] };
const minutes = seconds => ({ value: seconds / 60, unit: 'min' });

function intensity(effort, mode, lthr) {
  if (mode === 'PSE') return { prescription: 'rpe', intensity: { rpe: effort.pse } };
  if (mode === 'FC') {
    if (effort.fc === 'recovery') {
      return { prescription: 'hr', intensity: { hrMin: Math.max(40, Math.ceil(lthr * 65 / 100)), hrMax: Math.ceil(lthr * 81 / 100) - 1 } };
    }
    const [lower, upper] = hrBands[effort.fc];
    return { prescription: 'hr', intensity: { hrMin: Math.ceil(lthr * lower / 100), hrMax: Math.floor(lthr * upper / 100) } };
  }
  const [percentMin, percentMax] = effort[mode.toLowerCase()];
  return { prescription: 'powerPct', intensity: { basis: mode, percentMin, percentMax } };
}

export function materializeCyclingSession(template, mode = 'PSE', lthr) {
  const source = catalog.get(template?.id);
  if (!source) throw new Error('Escolha um modelo da biblioteca de ciclismo.');
  if (!source.targetModes.includes(mode)) throw new Error('Esta referência de intensidade está indisponível para o treino selecionado.');
  if (mode === 'FC' && (!Number.isFinite(lthr) || lthr < CYCLING_LTHR_RANGE.min || lthr > CYCLING_LTHR_RANGE.max)) {
    throw new Error(`Informe a FC de limiar de ciclismo entre ${CYCLING_LTHR_RANGE.min} e ${CYCLING_LTHR_RANGE.max} bpm.`);
  }
  const modeNote = mode === 'FC' ? `Os alvos usam a FC de limiar de ciclismo de ${lthr.toLocaleString('pt-BR')} bpm informada para este treino.` : {
    PSE: 'Use a escala de esforço percebido de 0 a 10.',
    FTP: 'Os alvos de potência usam percentuais do FTP.',
    CP: 'Os alvos de potência usam percentuais da potência crítica. Confira a avaliação antes de aplicar.',
  }[mode];
  return {
    name: source.name, sport: source.sport, classification: source.classification,
    notes: `${source.description} ${source.rationale} ${modeNote}`,
    blocks: source.blocks.map(block => ({
      stage: block.stage, kind: block.kind, work: minutes(block.seconds), ...intensity(block.effort, mode, lthr),
      ...(block.kind === 'interval' ? { reps: block.reps, recovery: minutes(block.recoverySeconds), lastRecovery: block.lastRecovery } : {}),
    })),
  };
}
