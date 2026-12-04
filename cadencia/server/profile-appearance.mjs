import { AVATAR_OPTIONS, AVATAR_COLORS, DEFAULT_APPEARANCE } from '../public/profile-appearance.mjs';

const MAX_PHOTO_BYTES=180*1024;
const MAX_DIMENSION=512;
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const fail=message=>{throw Object.assign(Error(message),{status:422});};

function imageDimensions(bytes,mime){
  if(mime==='image/png'){
    if(bytes.length<45||bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a'||bytes.readUInt32BE(8)!==13||bytes.toString('ascii',12,16)!=='IHDR'||bytes.subarray(-12).toString('hex')!=='0000000049454e44ae426082')return null;
    return [bytes.readUInt32BE(16),bytes.readUInt32BE(20)];
  }
  if(mime==='image/jpeg'){
    if(bytes.length<12||bytes[0]!==255||bytes[1]!==216||bytes.at(-2)!==255||bytes.at(-1)!==217)return null;
    let offset=2;
    while(offset+4<bytes.length){
      if(bytes[offset++]!==255)return null;
      while(bytes[offset]===255)offset++;
      const marker=bytes[offset++];
      if(marker===0xda||marker===0xd9)return null;
      if(marker===0x01||(marker>=0xd0&&marker<=0xd7))continue;
      if(offset+2>bytes.length)return null;
      const length=bytes.readUInt16BE(offset);
      if(length<2||offset+length>bytes.length)return null;
      if([0xc0,0xc1,0xc2].includes(marker)){
        if(length<8)return null;
        return [bytes.readUInt16BE(offset+5),bytes.readUInt16BE(offset+3)];
      }
      offset+=length;
    }
    return null;
  }
  if(mime==='image/webp'){
    if(bytes.length<30||bytes.toString('ascii',0,4)!=='RIFF'||bytes.toString('ascii',8,12)!=='WEBP'||bytes.readUInt32LE(4)!==bytes.length-8)return null;
    const chunk=bytes.toString('ascii',12,16),size=bytes.readUInt32LE(16);
    if(size>bytes.length-20)return null;
    if(chunk==='VP8X'&&size===10)return [1+bytes.readUIntLE(24,3),1+bytes.readUIntLE(27,3)];
    if(chunk==='VP8L'&&size>=5&&bytes[20]===0x2f){const bits=bytes.readUInt32LE(21);return [(bits&0x3fff)+1,((bits>>>14)&0x3fff)+1];}
    if(chunk==='VP8 '&&size>=10&&bytes.subarray(23,26).toString('hex')==='9d012a')return [bytes.readUInt16LE(26)&0x3fff,bytes.readUInt16LE(28)&0x3fff];
  }
  return null;
}

export function normalizeAppearance(value){
  if(value===undefined||value===null)return {...DEFAULT_APPEARANCE};
  if(!object(value))fail('Escolha um avatar ou uma foto de perfil.');
  if(value.kind==='avatar'){
    if(!AVATAR_OPTIONS.some(item=>item.id===value.avatar)||!AVATAR_COLORS.some(item=>item.id===value.color))fail('Escolha um avatar e uma cor disponíveis.');
    return {kind:'avatar',avatar:value.avatar,color:value.color};
  }
  if(value.kind!=='photo'||typeof value.dataUrl!=='string')fail('Escolha um avatar ou uma foto de perfil.');
  if(value.dataUrl.length>MAX_PHOTO_BYTES*4/3+80)fail('A foto de perfil deve ter até 180 KB após o ajuste.');
  const match=/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(value.dataUrl);
  if(!match||match[2].length%4!==0)fail('Use uma imagem JPEG, PNG ou WebP válida.');
  const bytes=Buffer.from(match[2],'base64');
  if(!bytes.length||bytes.length>MAX_PHOTO_BYTES||bytes.toString('base64')!==match[2])fail('Use uma imagem JPEG, PNG ou WebP válida de até 180 KB.');
  const dimensions=imageDimensions(bytes,match[1]);
  if(!dimensions||dimensions.some(value=>value<1||value>MAX_DIMENSION))fail('A foto deve ser uma imagem válida com até 512 × 512 pixels. Selecione o arquivo novamente para ajustá-lo.');
  return {kind:'photo',dataUrl:`data:${match[1]};base64,${match[2]}`};
}

// Legacy accounts and malformed stored values always get a local, safe fallback.
export function publicAppearance(value){try{return normalizeAppearance(value);}catch{return {...DEFAULT_APPEARANCE};}}

export function installProfileAppearance(app,{pool,authenticated,csrf,asyncRoute}){
  app.get('/api/account/appearance',authenticated,asyncRoute(async(req,res)=>{
    const {rows}=await pool.query('SELECT profile FROM users WHERE id=$1 AND active=TRUE',[req.user.id]);
    if(!rows[0])throw Object.assign(Error('Conta não encontrada.'),{status:404});
    res.json({appearance:publicAppearance(rows[0].profile?.appearance)});
  }));
  app.put('/api/account/appearance',authenticated,csrf,asyncRoute(async(req,res)=>{
    if(!object(req.body)||!Object.hasOwn(req.body,'appearance'))fail('Informe a foto ou o avatar.');
    const appearance=normalizeAppearance(req.body.appearance),client=await pool.connect();
    try{
      await client.query('BEGIN');
      const {rows}=await client.query('SELECT profile FROM users WHERE id=$1 AND active=TRUE FOR UPDATE',[req.user.id]);
      if(!rows[0])throw Object.assign(Error('Conta não encontrada.'),{status:404});
      const profile=object(rows[0].profile)?rows[0].profile:{};
      await client.query('UPDATE users SET profile=$1 WHERE id=$2',[JSON.stringify({...profile,appearance}),req.user.id]);
      await client.query('COMMIT');
    }catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
    res.json({appearance});
  }));
}
