import { parseActivityFile } from './activity-import.mjs';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number = value => typeof value === 'number' && Number.isFinite(value) ? value.toLocaleString('pt-BR', {maximumFractionDigits: 1}) : 'Não informado';
const sports = {run:'Corrida',bike:'Ciclismo',swim:'Natação',strength:'Força / musculação',other:'Outra atividade'};
const heading = (title, subtitle) => `<header class="dialog-head"><div><h2 id="dialog-title">${esc(title)}</h2><p class="subtle">${esc(subtitle)}</p></div><button type="button" class="icon-btn" data-action="close" aria-label="Fechar janela">×</button></header>`;

export function renderUploadPreview(activity) {
  const input = activity.input;
  return `<section class="form-section"><h3>Confira a atividade</h3><dl class="load-thresholds"><div><dt>Nome</dt><dd>${esc(activity.name)}</dd></div><div><dt>Data</dt><dd>${esc(activity.performedOn)}</dd></div><div><dt>Modalidade</dt><dd>${esc(sports[input.sport] || input.sport)}</dd></div><div><dt>Tempo decorrido</dt><dd>${number(input.durationSeconds / 60)} min</dd></div><div><dt>Distância</dt><dd>${input.distanceMeters == null ? 'Não informada' : input.sport==='swim'?number(input.distanceMeters)+' m':number(input.distanceMeters / 1000) + ' km'}</dd></div><div><dt>FC média</dt><dd>${number(input.averageHeartRate)}${input.averageHeartRate == null ? '' : ' bpm'}</dd></div></dl><div class="field"><label for="upload-sport">Modalidade da atividade</label><select id="upload-sport">${Object.entries(sports).map(([value,label])=>`<option value="${value}" ${value===input.sport?'selected':''}>${label}</option>`).join('')}</select><small>Confira a modalidade, especialmente quando o arquivo GPX não a identifica.</small></div><p>${input.samples?.length || 0} amostras temporais · ${input.blocks?.length || 0} voltas/blocos.</p>${activity.warnings?.length ? `<ul class="load-warning-list">${activity.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}<p class="footer-minor">Ao salvar, a análise procura uma sessão publicada da mesma modalidade e data. Se houver mais de uma candidata, você poderá escolher a sessão.</p></section>`;
}

export function renderActivityAnalysis(result) {
  const analysis = result.analysis || {};
  if (analysis.state === 'pending') return `<p>${esc(analysis.reason || 'Há mais de uma sessão possível. Selecione a prescrição correspondente para calcular o índice.')} A atividade já foi salva.</p>${analysis.candidates?.some(c=>c.requiresReview)?'<p>Uma sessão já possui registro manual. Para acrescentar uma atividade a ela, use Execução e comentários do planejamento.</p>':''}`;
  if (!analysis.sessions?.length) return `<p>${esc(analysis.reason || analysis.message || 'Atividade salva. Nenhuma sessão publicada compatível foi identificada automaticamente. Você também pode vinculá-la em Execução e comentários do planejamento.')}</p>`;
  return analysis.sessions.map(item => {
    const a = item.analysis || {};
    const score = Number.isFinite(a.score) ? `${number(a.score)}/100` : 'Dados insuficientes';
    return `<section class="form-section"><h3>${esc(item.name || 'Aderência à prescrição')}</h3><p><strong>${score}</strong>${a.band?.label ? ` · ${esc(a.band.label)}` : ''}</p><p>Cobertura dos critérios: ${number(a.coveragePercent)}%${a.confidence === 'partial' ? ' · análise parcial' : ''}.</p>${a.warnings?.length ? `<ul>${a.warnings.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}<p class="footer-minor">O detalhamento está disponível para atleta e treinador em Execução e comentários.</p></section>`;
  }).join('');
}

export function createActivityUploadUI({api, getAthleteId, openDialog, onDirtyChange = () => {}, onSaved = async () => {}, parseFile = parseActivityFile}) {
  let parsed = null, busy = false, owner = null, generation = 0;
  const dialog = () => document.querySelector('#dialog');
  const endpoint = suffix => `/api/athletes/${encodeURIComponent(owner)}${suffix}`;
  const error = message => {const box = dialog()?.querySelector('#upload-error'); if (box) {box.textContent = message; box.focus();}};
  function setBusy(value) {busy = value; const d = dialog(); if (d) {d.inert = value; d.setAttribute('aria-busy', String(value));}}
  async function changed() {
    onDirtyChange(false);
    try {await onSaved();} catch { /* Persisted activity stays successful even if refreshing a panel fails. */ }
  }
  function open() {
    owner = getAthleteId(); parsed = null; generation++; onDirtyChange(false);
    openDialog(`${heading('Importar atividade realizada', 'Envie um arquivo exportado do relógio ou do aplicativo de treinamento.')}<form id="activity-upload-form"><div class="dialog-body"><div id="upload-error" role="alert" class="error-summary" tabindex="-1"></div><div class="field"><label for="activity-upload-file">Arquivo de treino</label><input id="activity-upload-file" type="file" accept=".tcx,.gpx,.json,application/xml,text/xml,application/json" required><small>TCX, GPX ou JSON do Cadencia, até 10 MB e 20.000 amostras. Para arquivos FIT, exporte a atividade como TCX.</small></div><p class="subtle">FC, ritmo e pausas serão avaliados quando os dados correspondentes estiverem presentes no arquivo e na prescrição.</p><div id="upload-preview" aria-live="polite"></div></div><footer class="dialog-foot"><button type="button" class="btn" data-action="close">Cancelar</button><button type="submit" class="btn primary" id="upload-save" disabled>Salvar e analisar</button></footer></form>`);
    const form = dialog().querySelector('#activity-upload-form');
    form.addEventListener('change', event => {if (event.target.id === 'upload-sport' && parsed && Object.hasOwn(sports,event.target.value)) {parsed.input.sport=event.target.value;if(parsed.input.sport==='run'&&!Number.isFinite(parsed.input.paceSecondsPerKm)&&parsed.input.distanceMeters>0)parsed.input.paceSecondsPerKm=parsed.input.durationSeconds*1000/parsed.input.distanceMeters;onDirtyChange(true);}});
    form.querySelector('#activity-upload-file').addEventListener('change', async event => {
      const request = ++generation, file = event.target.files?.[0]; parsed = null;
      form.querySelector('#upload-save').disabled = true;
      form.querySelector('#upload-preview').innerHTML = '';
      error(''); onDirtyChange(false); if (!file) return;
      setBusy(true);
      try {
        const next = await parseFile(file);
        if (request !== generation) return;
        parsed = next; onDirtyChange(true);
        form.querySelector('#upload-preview').innerHTML = renderUploadPreview(next);
        form.querySelector('#upload-save').disabled = false;
      } catch (e) {if (request === generation) error(e.message || 'Não foi possível ler o arquivo.');}
      finally {if (request === generation) setBusy(false);}
    });
    form.addEventListener('submit', async event => {
      event.preventDefault(); if (!parsed || busy) return;
      setBusy(true);
      try {
        const result = await api(endpoint('/activities'), {method:'POST',body:{name:parsed.name,performedOn:parsed.performedOn,input:parsed.input}});
        parsed = null;
        await changed();
        showResult(result, owner);
      } catch (e) {error(e.message || 'Não foi possível salvar a atividade.');}
      finally {setBusy(false);}
    });
  }
  function showResult(result, athleteId = getAthleteId()) {
    owner = athleteId; generation++; onDirtyChange(false);
    const candidates = result.analysis?.state === 'pending' ? (result.analysis.candidates || []).filter(c=>!c.requiresReview) : [];
    openDialog(`${heading('Análise da atividade', result.activity?.name || 'Atividade realizada')}<div class="dialog-body"><div id="upload-error" role="alert" class="error-summary" tabindex="-1"></div>${renderActivityAnalysis(result)}${candidates.length ? `<form id="activity-match-form"><div class="field"><label for="activity-match-target">Sessão prescrita</label><select id="activity-match-target" required><option value="">Selecione a sessão</option>${candidates.map((c,i) => `<option value="${i}">${esc(c.date)} · ${esc(c.name || 'Sessão')} · ${esc(c.time || '')}${c.planName ? ' · ' + esc(c.planName) : ''}</option>`).join('')}</select></div><button class="btn primary" type="submit">Vincular e analisar</button></form><p class="footer-minor">Se preferir escolher depois, abra os detalhes da atividade em Carga e evolução e selecione Analisar / vincular.</p>` : ''}</div><footer class="dialog-foot"><button class="btn" data-action="close">Fechar</button></footer>`);
    dialog().querySelector('#activity-match-form')?.addEventListener('submit', async event => {
      event.preventDefault(); if (busy) return;
      const value = dialog().querySelector('#activity-match-target').value;
      if (value === '' || !candidates[Number(value)]) {error('Selecione uma sessão prescrita.'); return;}
      const c = candidates[Number(value)]; setBusy(true);
      try {
        const next = await api(endpoint(`/activities/${encodeURIComponent(result.activity.id)}/analyze`),{method:'POST',body:{version:result.activity.version,sessionTarget:{planId:c.planId,publicationVersion:c.publicationVersion,sessionId:c.sessionId}}});
        await changed(); showResult(next, owner);
      } catch (e) {error(e.message || 'Não foi possível vincular a atividade.');}
      finally {setBusy(false);}
    });
  }
  async function analyze(activity) {
    owner = getAthleteId();
    const result = await api(endpoint(`/activities/${encodeURIComponent(activity.id)}/analyze`), {method:'POST',body:{version:activity.version}});
    await changed(); showResult(result, owner);
  }
  return {open,showResult,analyze};
}
