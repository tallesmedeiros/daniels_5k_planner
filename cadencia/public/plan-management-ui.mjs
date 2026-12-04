const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function renderPlanActions(plan) {
  if(plan?.canEdit!==true)return '';
  return `<div class="button-group plan-management-actions" role="group" aria-label="Gerenciar ${esc(plan.name)}"><button class="btn small" type="button" data-action="edit-plan" data-id="${esc(plan.id)}">Editar planejamento</button><button class="btn small danger" type="button" data-action="delete-plan" data-id="${esc(plan.id)}">Excluir planejamento</button></div>`;
}

export function renderDeletePlanDialog(plan,{error=''}={}) {
  return `<div class="dialog-head"><div><p class="eyebrow">Gerenciar planejamento</p><h2 id="dialog-title">Excluir planejamento?</h2></div><button class="icon-btn" type="button" data-action="close" aria-label="Cancelar exclusão">×</button></div><form id="delete-plan-form"><div class="dialog-body"><p><strong>${esc(plan.name||plan.document?.name||'Planejamento')}</strong><br>Atleta: ${esc(plan.athleteName||'Não informado')}</p><p>Esta ação é permanente. Serão excluídos este planejamento, suas publicações, os registros de execução, os comentários por sessão e os indicadores de conformidade associados.</p><p>As atividades realizadas e suas cargas permanecem no histórico do atleta, sem vínculo com este planejamento. Os outros planejamentos permanecem disponíveis.</p><label class="check-label"><input type="checkbox" name="confirmDelete" required>Entendo e confirmo a exclusão do planejamento e dos registros associados.</label><p id="delete-plan-error" class="notice error" role="alert" ${error?'':'hidden'}>${esc(error)}</p></div><footer class="dialog-foot"><button class="btn" type="button" data-action="close">Cancelar</button><button class="btn danger" type="submit">Excluir definitivamente</button></footer></form>`;
}

export function createPlanManagementUI({api,openDialog,closeDialog,toast,onDeleted=async()=>{},getDialog=()=>document.querySelector('#dialog')}) {
  function openDelete(plan) {
    if(plan?.canEdit!==true)return false;
    const target={...plan};
    let busy=false;
    openDialog(renderDeletePlanDialog(target));
    const dialog=getDialog(),form=dialog.querySelector('#delete-plan-form');
    form.addEventListener('submit',async event=>{
      event.preventDefault();
      if(busy)return;
      const error=dialog.querySelector('#delete-plan-error');
      if(!form.elements.namedItem('confirmDelete')?.checked){error.textContent='Confirme que compreendeu a exclusão permanente.';error.hidden=false;return;}
      busy=true;dialog.inert=true;dialog.setAttribute('aria-busy','true');
      try {
        await api(`/api/plans/${encodeURIComponent(target.id)}`,{method:'DELETE',body:{version:target.version,confirmDelete:true}});
      } catch(cause) {
        error.textContent=cause?.message||'Não foi possível excluir o planejamento.';error.hidden=false;
        return;
      } finally {busy=false;dialog.inert=false;dialog.removeAttribute('aria-busy');}
      closeDialog();toast('Planejamento excluído. As atividades do atleta foram preservadas.');
      try{await onDeleted(target.id);}catch{toast('Planejamento excluído. Atualize o painel para recarregar a lista.');}
    });
    return true;
  }
  return {openDelete};
}
