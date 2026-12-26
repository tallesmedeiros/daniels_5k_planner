import {
  MAX_ZONES_IN_PROFILE, TRAINING_ZONE_SPORTS, ZONE_BASES, ZONE_BASES_BY_SPORT, ZONE_RACES, TRAINING_ZONE_EXAMPLES,
  normalizeTrainingZoneProfile, sportForZones, zonePrescription, zoneTargetLabel,
} from './training-zones.mjs';
export { resolveZoneSelection, keepBlockZoneSnapshot } from './training-zones.mjs';
import { withStandardZones } from './standard-zones.mjs';
import { renderStandardZoneSystem } from './standard-zones-ui.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const options = (items, selected) => items.map(([value, label]) => `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(label)}</option>`).join('');
const num = value => value === '' || value == null ? undefined : Number(value);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dateLabel = value => value?.split('-').reverse().join('/');
const zoneId = () => crypto.randomUUID();
const raceList = [5000, 10000, 21097.5, 42195].map(distance => [distance, ZONE_RACES[distance]]);
const labels = { VDOT: 'pontos', FTP: 'W', CP: 'W', CS: 'm/s', LTP: 's/km', LTHR: 'bpm' };

export function renderZonePicker(block, index, profiles = [], sport) {
  const compatible = profiles.filter(profile => profile.sport === sportForZones(sport));
  const assigned = block.zoneSnapshot;
  if (!compatible.length && !assigned) return '';
  const picker = compatible.length ? `<label class="field"><span>Aplicar zona do atleta</span><select data-training-zone-block="${index}"><option value="">Selecionar zona</option>${compatible.map(profile => `<optgroup label="${esc(profile.name)}">${profile.zones.map(zone => `<option value="${esc(profile.id)}:${esc(zone.id)}">${esc(zone.name)} · ${esc(zoneTargetLabel(zonePrescription(profile, zone.id)))}</option>`).join('')}</optgroup>`).join('')}</select></label>` : '';
  const label = assigned ? `Zona aplicada · ${assigned.profileName} / ${assigned.zone.name} · versão ${assigned.profileVersion}` : '';
  const note = assigned ? `<p class="zone-block-note" data-zone-block-label="${index}" data-zone-applied="${esc(label)}" role="status">${esc(label)}</p>` : '';
  return `<div class="zone-block-control">${picker}${note}</div>`;
}

function referenceLabel(profile) {
  const reference = profile.reference;
  if (!reference) return 'Limites definidos diretamente';
  const when = reference.assessedAt ? ` · ${dateLabel(reference.assessedAt)}` : '';
  const metric = ZONE_BASES[profile.basis].metric;
  const value = `${reference.value} ${labels[metric]}`;
  if (reference.type === 'race') return `${value} · Resultado de ${ZONE_RACES[reference.raceDistanceMeters]}${when}`;
  return `${value} · ${reference.type === 'assessment' ? 'Avaliação salva' : 'Valor informado'}${when}`;
}

function referenceChoices(draft, metrics) {
  const { metric } = ZONE_BASES[draft.basis];
  const result = new Map();
  if (draft.assignedReference && draft.assignedBasis === draft.basis) result.set(draft.assignedReference.assessmentId, draft.assignedReference);
  if (metrics[metric]) result.set(metrics[metric].assessmentId, metrics[metric]);
  return result;
}

function renderReference(draft, references) {
  const { basis, sport, referenceType, referenceValue, assessedAt, assessmentId, raceDistance, raceTime } = draft;
  const { metric } = ZONE_BASES[basis];
  if (!metric) return '';
  const assessmentOptions = referenceChoices(draft, references);
  const sources = [['manual', 'Informar valor']];
  if (assessmentOptions.size && (basis !== 'lthr' || sport === 'run')) sources.push(['assessment', 'Usar avaliação do atleta']);
  if (basis === 'vdot') sources.push(['race', 'Calcular a partir de prova']);
  const dateInput = `<label class="field"><span>Data da referência (opcional)</span><input type="date" name="assessedAt" max="${today()}" value="${esc(assessedAt)}"></label>`;
  const valueInput = referenceType === 'assessment'
    ? `<label class="field"><span>Referência salva</span><select name="assessmentId" required><option value="">Selecione a avaliação</option>${options(Array.from(assessmentOptions, ([id, row]) => [id, `${row.value} ${labels[metric]} · ${dateLabel(row.assessedAt)}`]), assessmentId)}</select></label>`
    : referenceType === 'race'
      ? `<label class="field"><span>Distância da prova</span><select name="raceDistance" required>${options(raceList, raceDistance)}</select></label><label class="field"><span>Tempo da prova</span><input type="text" name="raceTime" value="${esc(raceTime)}" maxlength="12" placeholder="23:40 ou 1:45:00" required></label>${dateInput}`
      : `<label class="field"><span>${basis === 'lthr' ? 'FC de limiar da modalidade' : metric} · ${labels[metric]}</span><input type="number" name="referenceValue" min="0.1" step="any" value="${esc(referenceValue)}" required></label>${dateInput}`;
  return `<fieldset class="zone-reference"><legend>Origem da referência</legend><div class="form-grid"><label class="field"><span>Como obter a referência?</span><select name="referenceType">${options(sources, referenceType)}</select></label>${valueInput}</div>${basis === 'lthr' ? '<p class="subtle">Use a FC de limiar avaliada para esta modalidade.</p>' : ''}</fieldset>`;
}

function htmlHeader(title) {
  return `<header class="dialog-head"><div><h2 id="dialog-title">${title}</h2></div><button type="button" class="icon-btn" data-action="close" aria-label="Fechar">×</button></header>`;
}

function renderList(context) {
  const profiles = context.data.profiles;
  const standard = Array.isArray(context.data.standard) ? context.data.standard : [];
  const calculated = standard.length ? `<section class="standard-zones-catalogue"><h3>Calculadas automaticamente</h3><p class="subtle">Atualizadas a cada nova avaliação. Não podem ser editadas aqui; para outros limites, crie um perfil próprio abaixo.</p>${standard.map(renderStandardZoneSystem).join('')}</section><h3>Perfis próprios</h3>` : '';
  return `${htmlHeader('Zonas de treino')}<section data-training-zones-view="list" class="dialog-body training-zones-content"><div class="error-summary" data-zone-error role="alert"></div>${calculated}${profiles.length ? profiles.map(profile => `<article class="training-zone-profile"><div class="section-top"><div><h3>${esc(profile.name)}</h3><p class="subtle">${esc(TRAINING_ZONE_SPORTS[profile.sport])} · ${esc(ZONE_BASES[profile.basis].label)}</p><p class="subtle">${esc(referenceLabel(profile))}</p></div>${context.data.canManage ? `<div class="button-group"><button type="button" class="btn small" data-zone-action="edit" data-zone-id="${esc(profile.id)}">Editar</button><button type="button" class="btn small danger" data-zone-action="ask-delete" data-zone-id="${esc(profile.id)}">Excluir</button></div>` : ''}</div><dl class="training-zone-targets">${profile.zones.map(zone => `<div><dt>${esc(zone.name)}</dt><dd>${esc(zoneTargetLabel(zonePrescription(profile, zone.id)))}</dd></div>`).join('')}</dl></article>`).join('') : '<p class="empty-state">Nenhum perfil de zonas salvo para este atleta.</p>'}</section><footer class="dialog-foot"><button type="button" class="btn" data-zone-action="back">${context.back ? 'Voltar ao perfil' : 'Fechar'}</button>${context.data.canManage ? '<button type="button" class="btn primary" data-zone-action="new">Novo perfil de zonas</button>' : ''}</footer>`;
}

function renderEditor(draft, data) {
  const basis = ZONE_BASES[draft.basis];
  const example = data.presets?.[draft.basis] ?? TRAINING_ZONE_EXAMPLES[draft.basis];
  return `${htmlHeader(draft.id ? 'Editar perfil de zonas' : 'Novo perfil de zonas')}<form id="training-zone-form"><div class="dialog-body training-zones-content" data-training-zones-view="editor"><div class="error-summary" data-zone-error role="alert"></div><div class="form-grid"><label class="field"><span>Nome do perfil</span><input type="text" name="name" maxlength="80" required value="${esc(draft.name)}"></label><label class="field"><span>Modalidade</span><select name="sport">${options(Object.entries(TRAINING_ZONE_SPORTS), draft.sport)}</select></label><label class="field"><span>Referência</span><select name="basis">${options(ZONE_BASES_BY_SPORT[draft.sport].map(key => [key, ZONE_BASES[key].label]), draft.basis)}</select></label></div>${renderReference(draft, data.references)}<h3>Limites das zonas · ${esc(basis.unit)}</h3>${draft.basis === 'pace' ? '<p class="subtle">Use segundos por quilômetro. 4:30 min/km corresponde a 270 s/km.</p>' : ''}${draft.basis === 'rpe' ? '<p class="subtle">Ao aplicar uma faixa, o bloco recebe sua PSE central arredondada para meio ponto.</p>' : ''}<div class="training-zone-rows">${draft.zones.map((zone, index) => `<fieldset class="training-zone-row"><legend>Zona ${index + 1}</legend><label class="field"><span>Nome da zona</span><input name="zoneName.${index}" maxlength="48" value="${esc(zone.name)}" required></label><label class="field"><span>Limite inferior</span><input name="lower.${index}" type="number" min="${basis.min}" max="${basis.max}" step="${['hr', 'pace', 'power'].includes(draft.basis) ? '1' : 'any'}" value="${esc(zone.lower)}" required></label><label class="field"><span>Limite superior</span><input name="upper.${index}" type="number" min="${basis.min}" max="${basis.max}" step="${['hr', 'pace', 'power'].includes(draft.basis) ? '1' : 'any'}" value="${esc(zone.upper)}" required></label><button type="button" class="btn small" data-zone-action="remove-row" data-zone-index="${index}" ${draft.zones.length <= 1 ? 'disabled' : ''}>Remover zona</button></fieldset>`).join('')}</div><div class="button-group"><button type="button" class="btn small" data-zone-action="add-row" ${draft.zones.length >= MAX_ZONES_IN_PROFILE ? 'disabled' : ''}>Adicionar zona</button>${example ? '<button type="button" class="btn small" data-zone-action="example">Carregar faixas de exemplo</button>' : ''}<button type="button" class="btn small" data-zone-action="preview">Conferir alvos</button></div><div data-zone-preview aria-live="polite"></div></div><footer class="dialog-foot"><button type="button" class="btn" data-zone-action="list">Voltar aos perfis</button><button type="submit" class="btn primary">Salvar perfil de zonas</button></footer></form>`;
}

function raceSeconds(value) {
  const parts = value?.trim().split(':') ?? [];
  if (!/^\d+(?::[0-5]\d){0,2}$/.test(value?.trim() ?? '')) throw Error('Use segundos, mm:ss ou h:mm:ss para o tempo da prova.');
  return parts.reduce((sum, part) => sum * 60 + Number(part), 0);
}

function makeDraft(profile) {
  const reference = profile?.reference;
  return {
    id: profile?.id, version: profile?.version ?? 1, name: profile?.name ?? '', sport: profile?.sport ?? 'run', basis: profile?.basis ?? 'pace',
    referenceType: reference?.type ?? 'manual', referenceValue: reference?.value ?? '', assessedAt: reference?.assessedAt ?? '',
    assignedReference: reference?.type === 'assessment' ? reference : null, assignedBasis: profile?.basis,
    assessmentId: reference?.assessmentId ?? '', raceDistance: reference?.raceDistanceMeters ?? 5000, raceTime: String(reference?.raceTimeSeconds ?? ''),
    zones: profile ? profile.zones.map(zone => ({ ...zone })) : [{ id: zoneId(), name: '', lower: '', upper: '' }],
  };
}

export function createTrainingZonesUI({ api, openDialog, closeDialog, toast, onDirtyChange = () => {}, onChanged = () => {} }) {
  let context = null, draft = null, pending = false, dirty = false, generation = 0;
  const dialog = () => document.querySelector('#dialog');
  const endpoint = () => `/api/athletes/${encodeURIComponent(context.id)}/training-zones`;
  const setDirty = value => { dirty = value; onDirtyChange(value); };
  const approved = () => !dirty || confirm('Descartar as alterações do perfil de zonas?');
  const live = ticket => generation === ticket && dialog()?.open && dialog()?.querySelector('[data-training-zones-view]');
  const showError = error => {
    const node = dialog()?.querySelector('[data-zone-error]');
    if (node) { node.textContent = error.message || 'Não foi possível carregar as zonas.'; node.scrollIntoView({ block: 'nearest' }); }
  };

  function show(html, keepDirty = false) {
    openDialog(html);
    setDirty(keepDirty);
    dialog().querySelectorAll('[data-zone-action]').forEach(button => button.addEventListener('click', act));
    const form = dialog().querySelector('#training-zone-form');
    form?.addEventListener('submit', save);
    form?.addEventListener('input', () => { setDirty(true); form.querySelector('[data-zone-preview]').textContent = ''; });
    form?.addEventListener('change', event => {
      const field = event.target.name;
      if (!['sport', 'basis', 'referenceType'].includes(field)) return;
      const previous = { sport: draft.sport, basis: draft.basis };
      collect();
      if (field === 'sport' && !ZONE_BASES_BY_SPORT[draft.sport].includes(draft.basis)) draft.basis = ZONE_BASES_BY_SPORT[draft.sport][0];
      if (previous.sport !== draft.sport || previous.basis !== draft.basis) {
        draft.referenceType = 'manual'; draft.referenceValue = ''; draft.assessmentId = ''; draft.assessedAt = '';
        if (previous.basis !== draft.basis) draft.zones = draft.zones.map(zone => ({ ...zone, lower: '', upper: '' }));
      }
      show(renderEditor(draft, context.data), true);
    });
  }

  async function run(work, done) {
    if (pending) return;
    const ticket = generation, node = dialog();
    const controls = [...node.querySelectorAll('button,input,select')].filter(element => !element.disabled);
    pending = true;
    node.setAttribute('aria-busy', 'true');
    controls.forEach(element => { element.disabled = true; });
    node.querySelector('[data-zone-error]')?.replaceChildren();
    try {
      const result = await work();
      if (live(ticket)) done(result);
    } catch (error) { if (live(ticket)) showError(error); }
    finally {
      if (ticket === generation) { pending = false; node.removeAttribute('aria-busy'); }
      controls.forEach(element => { if (element.isConnected) element.disabled = false; });
    }
  }

  async function open(id, { back } = {}) {
    context = { id, back, data: null };
    draft = null;
    pending = false;
    const ticket = ++generation;
    show(`${htmlHeader('Zonas de treino')}<div class="dialog-body" data-training-zones-view="loading"><div class="error-summary" data-zone-error role="alert"></div><p role="status">Carregando perfis…</p></div>`);
    await run(() => api(endpoint()), data => { context.data = data; show(renderList(context)); });
    const loading = live(ticket) && dialog().querySelector('[data-training-zones-view="loading"]');
    if (loading) loading.querySelector('[role=status]').hidden = true;
  }

  function collect() {
    const form = dialog().querySelector('#training-zone-form');
    if (!form) return;
    const fields = new FormData(form);
    for (const key of ['name', 'sport', 'basis', 'referenceType', 'referenceValue', 'assessmentId', 'assessedAt', 'raceDistance', 'raceTime']) {
      if (fields.has(key)) draft[key] = fields.get(key);
    }
    draft.zones = draft.zones.map(({ id }, index) => ({ id, name: fields.get(`zoneName.${index}`), lower: fields.get(`lower.${index}`), upper: fields.get(`upper.${index}`) }));
  }

  function bodyForDraft() {
    const { id, version, name, sport, basis, referenceType, assessedAt, raceDistance, raceTime, referenceValue, assessmentId, zones } = draft;
    const reference = !ZONE_BASES[basis].metric ? null : referenceType === 'assessment'
      ? referenceChoices(draft, context.data.references).get(assessmentId)
      : referenceType === 'race'
        ? { type: 'race', raceDistanceMeters: Number(raceDistance), raceTimeSeconds: raceSeconds(raceTime), assessedAt }
        : { type: 'manual', value: num(referenceValue), assessedAt };
    const clean = normalizeTrainingZoneProfile({ name, sport, basis, reference, zones: zones.map(zone => ({ ...zone, lower: num(zone.lower), upper: num(zone.upper) })) });
    return { id: id ?? 'preview', version, ...clean };
  }

  function changed(message) {
    show(renderList(context));
    toast?.(message);
    const { id, data } = context;
    Promise.resolve().then(() => onChanged(id, withStandardZones(data))).catch(() => {});
  }

  function save(event) {
    event.preventDefault();
    collect();
    let body;
    try { body = bodyForDraft(); } catch (error) { showError(error); return; }
    const existing = draft.id;
    const path = existing ? `${endpoint()}/${encodeURIComponent(existing)}` : endpoint();
    return run(() => api(path, { method: existing ? 'PUT' : 'POST', body }), ({ profile }) => {
      context.data.profiles = [...context.data.profiles.filter(item => item.id !== profile.id), profile].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
      changed('Perfil de zonas salvo.');
    });
  }

  async function act(event) {
    if (pending) return;
    const { zoneAction, zoneId: id, zoneIndex } = event.currentTarget.dataset;
    const profile = context.data.profiles.find(item => item.id === id);
    if (zoneAction === 'back') {
      if (context.back) await context.back(); else closeDialog();
    } else if (zoneAction === 'list') {
      if (approved()) show(renderList(context));
    } else if (zoneAction === 'new' || zoneAction === 'edit') {
      draft = makeDraft(profile);
      show(renderEditor(draft, context.data));
    } else if (zoneAction === 'ask-delete') {
      show(`${htmlHeader('Excluir perfil de zonas?')}<div class="dialog-body" data-training-zones-view="delete"><div class="error-summary" data-zone-error role="alert"></div><p>As zonas de <strong>${esc(profile.name)}</strong> deixarão de aparecer nas novas prescrições. Sessões existentes conservam os alvos já aplicados.</p></div><footer class="dialog-foot"><button type="button" class="btn" data-zone-action="list">Cancelar</button><button type="button" class="btn danger" data-zone-action="delete" data-zone-id="${esc(id)}">Excluir perfil</button></footer>`);
    } else if (zoneAction === 'delete') {
      await run(() => api(`${endpoint()}/${encodeURIComponent(id)}`, { method: 'DELETE', body: { version: profile.version } }), () => {
        context.data.profiles = context.data.profiles.filter(item => item.id !== id);
        changed('Perfil de zonas excluído.');
      });
    } else {
      collect();
      if (zoneAction === 'preview') {
        try {
          const preview = bodyForDraft();
          dialog().querySelector('[data-zone-error]').replaceChildren();
          dialog().querySelector('[data-zone-preview]').innerHTML = `<p class="subtle">${esc(referenceLabel(preview))}</p><ul>${preview.zones.map(zone => `<li>${esc(zone.name)} · ${esc(zoneTargetLabel(zonePrescription(preview, zone.id)))}</li>`).join('')}</ul>`;
        } catch (error) { showError(error); }
        return;
      }
      if (zoneAction === 'add-row') draft.zones.push({ id: zoneId(), name: '', lower: '', upper: '' });
      if (zoneAction === 'remove-row') draft.zones.splice(Number(zoneIndex), 1);
      if (zoneAction === 'example') {
        if (draft.zones.some(zone => zone.name || zone.lower || zone.upper) && !confirm('Substituir as faixas atuais por essas faixas de exemplo?')) return;
        draft.zones = (context.data.presets?.[draft.basis] ?? TRAINING_ZONE_EXAMPLES[draft.basis]).map(([lower, upper], index) => ({ id: zoneId(), name: `Zona ${index + 1}`, lower, upper }));
      }
      show(renderEditor(draft, context.data), true);
    }
  }

  function reset() { generation++; context = null; pending = false; draft = null; setDirty(false); }
  return { open, reset };
}
