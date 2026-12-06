import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAppearance,publicAppearance } from '../server/profile-appearance.mjs';
import { DEFAULT_APPEARANCE,profileInitials,renderProfileAvatar,createAppearancePicker,prepareProfilePhoto } from '../public/profile-appearance.mjs';

const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG20AAAAASUVORK5CYII=';
const avatar={kind:'avatar',avatar:'runner',color:'blue'};
const rejected=value=>assert.throws(()=>normalizeAppearance(value),error=>error.status===422);

test('aparência opcional, avatares locais e fotos possuem formato limitado',()=>{
  assert.deepEqual(normalizeAppearance(),DEFAULT_APPEARANCE);
  assert.deepEqual(normalizeAppearance(null),DEFAULT_APPEARANCE);
  assert.deepEqual(normalizeAppearance({...avatar,unexpected:'removed'}),avatar);
  assert.deepEqual(normalizeAppearance({kind:'photo',dataUrl:PNG}),{kind:'photo',dataUrl:PNG});
  for(const value of [[],false,'initials',{}, {...avatar,avatar:'__proto__'}, {...avatar,color:'red" onclick="alert(1)'}, {kind:'photo',dataUrl:'https://tracker.test/photo.jpg'}, {kind:'photo',dataUrl:'data:image/svg+xml;base64,PHN2Zz4='}, {kind:'photo',dataUrl:PNG.replace('image/png','image/jpeg')}, {kind:'photo',dataUrl:PNG+'\n'}])rejected(value);
  assert.deepEqual(publicAppearance({kind:'photo',dataUrl:'javascript:alert(1)'}),DEFAULT_APPEARANCE);
});

test('foto rejeita dimensões excessivas, base64 não canônico e conteúdo enorme antes de persistir',()=>{
  const bytes=Buffer.from(PNG.split(',')[1],'base64');bytes.writeUInt32BE(513,16);
  rejected({kind:'photo',dataUrl:'data:image/png;base64,'+bytes.toString('base64')});
  bytes.writeUInt32BE(0,16);rejected({kind:'photo',dataUrl:'data:image/png;base64,'+bytes.toString('base64')});
  rejected({kind:'photo',dataUrl:'data:image/png;base64,'+'A'.repeat(250000)});
  rejected({kind:'photo',dataUrl:PNG.slice(0,-1)});
  rejected({kind:'photo',dataUrl:'data:image/jpeg;base64,'+Buffer.from('<html>not a photo</html>').toString('base64')});
});

test('renderização da foto e do avatar escapa nomes e nunca aceita uma URL externa',()=>{
  assert.equal(profileInitials('  Talles de Medeiros  '),'TM');assert.equal(profileInitials('Álvaro'),'Á');
  assert.equal(profileInitials(''),'?');
  const html=renderProfileAvatar({name:'<img onerror="bad">',appearance:avatar});
  assert.match(html,/🏃/);assert.match(html,/avatar-blue/);assert.doesNotMatch(html,/<img/);assert.match(html,/&lt;img/);
  const photo=renderProfileAvatar({name:'Atleta',appearance:{kind:'photo',dataUrl:PNG}},{size:'small'});
  assert.match(photo,/alt="Foto de Atleta"/);assert.match(photo,/profile-avatar-small/);
  assert.doesNotMatch(renderProfileAvatar({name:'Atleta',appearance:{kind:'photo',dataUrl:'https://tracker.test/photo'}}),/src=/);
  assert.match(renderProfileAvatar({name:'Atleta'},{decorative:true}),/aria-hidden="true"/);
});

test('seletor possui alternativas locais, foto opcional e prévia',()=>{
  const picker=createAppearancePicker({name:'Talles Medeiros'}),html=picker.render();
  assert.deepEqual(picker.value(),DEFAULT_APPEARANCE);
  assert.match(html,/Foto ou avatar/);assert.match(html,/opcional/);assert.match(html,/Minhas iniciais/);
  assert.match(html,/type="file"/);assert.match(html,/256 × 256/);assert.doesNotMatch(html,/type="file"[^>]*required/);
  assert.match(html,/data-appearance-preview/);assert.match(html,/>TM</);
});

test('preparação da foto recorta, reduz e recodifica sem metadados do arquivo original',async()=>{
  const calls=[],bitmap={width:800,height:600,close(){calls.push(['close']);}};
  const ctx={fillRect(...args){calls.push(['fill',...args]);},drawImage(...args){calls.push(['draw',...args.slice(1)]);}};
  const canvas={getContext:()=>ctx,toDataURL(...args){calls.push(['encode',...args]);return PNG.replace('image/png','image/jpeg');}};
  const result=await prepareProfilePhoto({type:'image/jpeg',size:1024},{createBitmap:async(_file,options)=>{assert.equal(options.imageOrientation,'from-image');return bitmap;},documentObject:{createElement:()=>canvas}});
  assert.equal(canvas.width,256);assert.equal(canvas.height,256);
  assert.deepEqual(calls.find(c=>c[0]==='draw'),['draw',100,0,600,600,0,0,256,256]);
  assert.deepEqual(calls.find(c=>c[0]==='encode'),['encode','image/jpeg',0.85]);
  assert.equal(result.kind,'photo');assert.deepEqual(calls.at(-1),['close']);
  await assert.rejects(()=>prepareProfilePhoto({type:'image/svg+xml',size:200}),/JPEG/);
  await assert.rejects(()=>prepareProfilePhoto({type:'image/jpeg',size:9*1024*1024}),/8 MB/);
  await assert.rejects(()=>prepareProfilePhoto({type:'image/png',size:123},{createBitmap:async()=>{throw Error('decode failed');},documentObject:{createElement:()=>canvas}}),/Não foi possível ler/);
});

test('uma foto em processamento não pode ser salva e seleção posterior vence a resposta atrasada',async()=>{
  let complete;const listeners={},inputs=[{value:'initials'},{value:'runner'}],status={textContent:''},preview={innerHTML:''},color={value:'teal'},initial={nextElementSibling:{textContent:''}};
  const root={querySelector:selector=>selector.includes('preview')?preview:selector.includes('status')?status:selector.includes('color')?color:initial,querySelectorAll:()=>inputs,addEventListener:(event,fn)=>{listeners[event]=fn;},removeEventListener(){}};
  const container={querySelector:()=>root,addEventListener(){},removeEventListener(){}};
  const picker=createAppearancePicker({preparePhoto:()=>new Promise(resolve=>{complete=resolve;})});picker.bind(container);
  const radioName=/name="([^"]+)-avatar"/.exec(picker.render())[1]+'-avatar';
  const file={files:[{type:'image/png',size:100}],matches:selector=>selector==='[data-appearance-file]'};
  listeners.change({target:file});assert.throws(()=>picker.value(),/Aguarde/);await Promise.resolve();
  listeners.change({target:{name:radioName,value:'runner'}});
  complete({kind:'photo',dataUrl:PNG});await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(picker.value(),{kind:'avatar',avatar:'runner',color:'teal'});
  assert.equal(picker.isBusy(),false);picker.destroy();
});

test('voltar ao avatar após uma foto inválida preserva a escolha anterior e libera o cadastro',async()=>{
  const listeners={},back={hidden:true},status={},preview={},color={value:'blue'};
  const file={files:[{type:'image/png',size:100}],matches:selector=>selector==='[data-appearance-file]'};
  const nodes={'[data-appearance-use-avatar]':back,'[data-appearance-status]':status,'[data-appearance-preview]':preview,'[data-appearance-color]':color,'[data-appearance-file]':file};
  const root={querySelector:selector=>nodes[selector],querySelectorAll:()=>[],addEventListener:(event,fn)=>{listeners[event]=fn;},removeEventListener(){}};
  const container={querySelector:()=>root,addEventListener(){},removeEventListener(){}};
  const picker=createAppearancePicker({appearance:avatar,preparePhoto:async()=>{throw Error('Foto inválida.');}});
  picker.bind(container);
  listeners.change({target:file});
  await new Promise(resolve=>setImmediate(resolve));
  assert.match(status.textContent,/Foto inválida/);
  assert.equal(back.hidden,false);
  listeners.click({target:{closest:selector=>nodes[selector]}});
  assert.deepEqual(picker.value(),avatar);
  assert.equal(back.hidden,true);
  assert.equal(status.textContent,'');
  picker.destroy();
});
