const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export const AVATAR_OPTIONS=Object.freeze([
  {id:'initials',label:'Minhas iniciais',symbol:null},
  {id:'runner',label:'Corrida',symbol:'🏃'},
  {id:'cyclist',label:'Ciclismo',symbol:'🚴'},
  {id:'swimmer',label:'Natação',symbol:'🏊'},
  {id:'strength',label:'Musculação',symbol:'🏋️'},
  {id:'mountain',label:'Montanha',symbol:'⛰️'},
  {id:'sun',label:'Sol',symbol:'☀️'},
]);
export const AVATAR_COLORS=Object.freeze([
  {id:'slate',label:'Cinza'}, {id:'teal',label:'Verde'}, {id:'blue',label:'Azul'},
  {id:'amber',label:'Âmbar'}, {id:'rose',label:'Rosa'},
]);
export const DEFAULT_APPEARANCE=Object.freeze({kind:'avatar',avatar:'initials',color:'teal'});
const safePhoto=value=>typeof value==='string'&&value.length<=245840&&/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
const localAppearance=value=>value?.kind==='photo'&&safePhoto(value.dataUrl)?{kind:'photo',dataUrl:value.dataUrl}:value?.kind==='avatar'&&AVATAR_OPTIONS.some(a=>a.id===value.avatar)&&AVATAR_COLORS.some(c=>c.id===value.color)?{kind:'avatar',avatar:value.avatar,color:value.color}:{...DEFAULT_APPEARANCE};
export function profileInitials(name){const words=String(name??'').trim().split(/\s+/).filter(Boolean);return words.length?[words[0],...(words.length>1?[words.at(-1)]:[])].map(word=>Array.from(word)[0]).join('').toLocaleUpperCase('pt-BR'):'?';}

export function renderProfileAvatar(user,{size='medium',decorative=false}={}){
  const appearance=localAppearance(user?.appearance),safeSize=['small','medium','large'].includes(size)?size:'medium';
  const name=String(user?.name||'Usuário'),label=appearance.kind==='photo'?`Foto de ${name}`:`Avatar de ${name}`;
  if(appearance.kind==='photo')return `<img class="profile-avatar profile-avatar-${safeSize}" src="${esc(appearance.dataUrl)}" alt="${decorative?'':esc(label)}" width="48" height="48" decoding="async"${decorative?' aria-hidden="true"':''}>`;
  const option=AVATAR_OPTIONS.find(a=>a.id===appearance.avatar),symbol=option.symbol||profileInitials(name);
  return `<span class="profile-avatar profile-avatar-${safeSize} avatar-${appearance.color}${option.symbol?' avatar-symbol':''}" ${decorative?'aria-hidden="true"':`role="img" aria-label="${esc(label)}"`}>${esc(symbol)}</span>`;
}

export async function prepareProfilePhoto(file,{createBitmap=globalThis.createImageBitmap,documentObject=globalThis.document}={}){
  if(!file||!['image/jpeg','image/png','image/webp'].includes(file.type))throw Error('Selecione uma foto JPEG, PNG ou WebP.');
  if(!Number.isFinite(file.size)||file.size<=0||file.size>8*1024*1024)throw Error('A imagem original deve ter até 8 MB.');
  if(typeof createBitmap!=='function'||!documentObject?.createElement)throw Error('Este navegador não conseguiu preparar a foto. Use um avatar ou tente um navegador atualizado.');
  let bitmap;
  try{
    bitmap=await createBitmap(file,{imageOrientation:'from-image'});
    if(!bitmap.width||!bitmap.height||bitmap.width*bitmap.height>64_000_000)throw Error('As dimensões da imagem são muito grandes. Use uma foto menor.');
    const canvas=documentObject.createElement('canvas');canvas.width=256;canvas.height=256;
    const ctx=canvas.getContext('2d');if(!ctx)throw Error('Não foi possível preparar a foto.');
    ctx.fillStyle='#ffffff';ctx.fillRect(0,0,256,256);
    const side=Math.min(bitmap.width,bitmap.height);
    ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,256,256);
    const dataUrl=canvas.toDataURL('image/jpeg',0.85);
    if(!safePhoto(dataUrl))throw Error('A foto ficou muito grande. Escolha outra imagem.');
    return {kind:'photo',dataUrl};
  }catch(error){if(error instanceof Error&&/dimensões|preparar|grande/.test(error.message))throw error;throw Error('Não foi possível ler a foto. Escolha uma imagem JPEG, PNG ou WebP válida.');}
  finally{bitmap?.close?.();}
}

let pickerCount=0;
export function createAppearancePicker({appearance=null,name=()=>'',onChange=()=>{},preparePhoto=prepareProfilePhoto}={}){
  let current=localAppearance(appearance),busy=false,error='',sequence=0,root=null,unbind=()=>{};
  let avatar=current.kind==='avatar'?current:{...DEFAULT_APPEARANCE};
  const id=`appearance-${++pickerCount}`;
  const currentName=()=>typeof name==='function'?name():name;
  function render(){
    return `<fieldset class="appearance-picker" data-appearance-picker="${id}">
      <legend>Foto ou avatar <span class="footer-minor">(opcional)</span></legend>
      <div class="appearance-preview" data-appearance-preview>${renderProfileAvatar({name:currentName(),appearance:current},{size:'large'})}</div>
      <label class="appearance-upload">Usar uma foto de perfil<input type="file" data-appearance-file accept="image/jpeg,image/png,image/webp" aria-describedby="${id}-photo-help"></label>
      <p class="footer-minor" id="${id}-photo-help">JPEG, PNG ou WebP, até 8 MB. A foto será recortada no centro e ajustada para 256 × 256 pixels.</p>
      <p class="appearance-status" data-appearance-status role="status" aria-live="polite">${esc(error)}</p>
      <button type="button" class="btn small" data-appearance-use-avatar ${current.kind==='photo'?'':'hidden'}>Voltar ao avatar</button>
      <fieldset class="appearance-avatar-options"><legend>Escolher um avatar</legend>
        <div class="appearance-options">${AVATAR_OPTIONS.map(option=>`<label class="appearance-option"><input type="radio" name="${id}-avatar" value="${option.id}" ${current.kind==='avatar'&&current.avatar===option.id?'checked':''}><span aria-hidden="true">${esc(option.symbol||profileInitials(currentName()))}</span><span class="appearance-option-label">${option.label}</span></label>`).join('')}</div>
        <label class="appearance-color">Cor do avatar<select data-appearance-color>${AVATAR_COLORS.map(color=>`<option value="${color.id}" ${avatar.color===color.id?'selected':''}>${color.label}</option>`).join('')}</select></label>
      </fieldset>
      <p class="footer-minor">Sua foto ou avatar aparece para as pessoas vinculadas à sua conta e pode ser alterado depois.</p>
    </fieldset>`;
  }
  function repaint(){
    if(!root)return;
    root.querySelector('[data-appearance-preview]').innerHTML=renderProfileAvatar({name:currentName(),appearance:current},{size:'large'});
    root.querySelector('[data-appearance-status]').textContent=busy?'Preparando a foto…':error;
    root.querySelector('[data-appearance-color]').disabled=current.kind==='photo';
    const useAvatar=root.querySelector('[data-appearance-use-avatar]');
    if(useAvatar)useAvatar.hidden=current.kind==='avatar'&&!busy&&!error;
    for(const input of root.querySelectorAll(`input[name="${id}-avatar"]`))input.checked=current.kind==='avatar'&&current.avatar===input.value;
    const initial=root.querySelector(`input[value="initials"]`)?.nextElementSibling;if(initial)initial.textContent=profileInitials(currentName());
  }
  function selectAvatar(value){
    sequence++;busy=false;error='';avatar=value;current=avatar;
    const file=root.querySelector('[data-appearance-file]');
    if(file)file.value='';
    repaint();onChange(current);
  }
  function click(event){
    if(!event.target.closest('[data-appearance-use-avatar]'))return;
    selectAvatar(avatar);
    root.querySelector(`input[name="${id}-avatar"]:checked`)?.focus?.();
  }
  function change(event){
    const target=event.target;
    if(target?.name===`${id}-avatar`){selectAvatar({kind:'avatar',avatar:target.value,color:avatar.color});return;}
    if(target?.matches?.('[data-appearance-color]')&&current.kind==='avatar'){selectAvatar({...avatar,color:target.value});return;}
    if(!target?.matches?.('[data-appearance-file]'))return;
    const file=target.files?.[0];if(!file)return;
    const attempt=++sequence;busy=true;error='';repaint();
    Promise.resolve().then(()=>preparePhoto(file)).then(value=>{if(attempt!==sequence)return;current=localAppearance(value);onChange(current);}).catch(reason=>{if(attempt!==sequence)return;error=reason?.message||'Não foi possível preparar a foto.';}).finally(()=>{if(attempt!==sequence)return;busy=false;target.value='';repaint();});
  }
  function bind(container){
    unbind();root=container?.querySelector(`[data-appearance-picker="${id}"]`);if(!root)return;
    root.addEventListener('change',change);
    root.addEventListener('click',click);
    const refresh=()=>repaint();container.addEventListener('input',refresh);
    const element=root;unbind=()=>{element.removeEventListener('change',change);element.removeEventListener('click',click);container.removeEventListener('input',refresh);};repaint();
  }
  function value(){if(busy)throw Error('Aguarde a preparação da foto antes de continuar.');if(error)throw Error(error);return {...current};}
  return {render,bind,value,refresh:repaint,isBusy:()=>busy,destroy:()=>{sequence++;unbind();root=null;busy=false;}};
}
