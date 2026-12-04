const API='https://www.polaraccesslink.com/v3';
const TOKEN='https://polarremote.com/v2/oauth2/token';
const fail=(status,message,extra={})=>Object.assign(Error(message),{status,...extra});
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const keyValid=value=>typeof value==='string'&&/^[a-fA-F0-9]{64}$/.test(value);
const pathTokenValid=value=>typeof value==='string'&&/^[A-Za-z0-9_-]{43,128}$/.test(value);
const secretValid=value=>typeof value==='string'&&value.length>=16&&value.length<=256&&!/[\r\n]/.test(value);
export function polarId(value){if(typeof value==='string'&&/^[1-9][0-9]{0,19}$/.test(value))return value;if(Number.isSafeInteger(value)&&value>0)return String(value);throw fail(422,'Identificador da conta Polar inválido.');}
export function polarExerciseId(value){if(typeof value==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(value))return value;throw fail(422,'Identificador do exercício Polar inválido.');}
export function isPolarConfigured(config){const c=config?.polar||{};return typeof c.clientId==='string'&&c.clientId.length>0&&c.clientId.length<=256&&!/[\r\n:]/.test(c.clientId)&&typeof c.clientSecret==='string'&&c.clientSecret.length>0&&c.clientSecret.length<=1024&&!/[\r\n]/.test(c.clientSecret)&&keyValid(c.tokenKey)&&pathTokenValid(c.webhookToken);}
export function isPolarEnabled(config){return config?.polar?.enabled===true&&isPolarConfigured(config)&&secretValid(config.polar.webhookSecret);}
function pair(headers,name){const value=headers?.get?.(name);if(!value)return null;const parts=value.split(',').map(Number);return parts.length===2&&parts.every(n=>Number.isFinite(n)&&n>=0)?parts:null;}
function throttle(headers,status,clock){
 let until=0;const limits=pair(headers,'RateLimit-Limit'),usage=pair(headers,'RateLimit-Usage'),reset=pair(headers,'RateLimit-Reset');
 if(limits&&usage)for(let i=0;i<2;i++)if(usage[i]>=limits[i])until=Math.max(until,clock+1000*((reset?.[i]??(i?86400:900))+1));
 if(status===429){const raw=headers?.get?.('Retry-After'),seconds=raw?.trim()?Number(raw):NaN,date=Number.isFinite(seconds)?clock+Math.max(1,seconds)*1000:Date.parse(raw||'');until=Math.max(until,Number.isFinite(date)?date:clock+1000*((reset?Math.max(...reset):900)+1));}
 return until?new Date(until):null;
}

/** Official AccessLink v3 endpoints only. No Flow password or private API calls. */
export function createPolarClient({config,fetchImpl=globalThis.fetch,now=()=>new Date()}){
 const c=config.polar||{},callback=config.origin+'/api/integrations/polar/callback';let retryAt=null;
 const basic=()=>({Authorization:'Basic '+Buffer.from(c.clientId+':'+c.clientSecret).toString('base64'),Accept:'application/json'});
 const bearer=token=>{if(typeof token!=='string'||!token||token.length>4096||/[\r\n]/.test(token))throw fail(422,'Autorização Polar inválida.');return {Authorization:'Bearer '+token,Accept:'application/json'};};
 async function request(url,init={}){
  if(retryAt&&retryAt>now())throw fail(429,'Aguardando a renovação do limite da Polar.',{retryAt});
  let response;try{response=await fetchImpl(url,{...init,redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw fail(503,'A Polar está temporariamente indisponível.',{retryAt:new Date(now().valueOf()+60000)});}
  const limit=throttle(response.headers,response.status,now().valueOf());if(limit&&(!retryAt||limit>retryAt))retryAt=limit;
  if(!response.ok){
   if(response.status===429)throw fail(429,'O limite de acesso à Polar foi atingido. Aguarde a próxima tentativa.',{retryAt});
   if(response.status===401)throw fail(401,'A autorização Polar precisa ser renovada.',{reauthorize:url.startsWith(API+'/')&&!init.headers?.Authorization?.startsWith('Basic ')});
   if(response.status===403)throw fail(403,'Confira os consentimentos obrigatórios da conta Polar.');
   if(response.status===404)throw fail(404,'O recurso não está disponível na Polar.');
   if(response.status===409)throw fail(409,'O registro já existe na Polar ou o identificador está em uso.');
   if(response.status>=500)throw fail(503,'A Polar está temporariamente indisponível.',{retryAt:new Date(now().valueOf()+60000)});
   throw fail(response.status>=400&&response.status<600?response.status:502,'A Polar não aceitou a solicitação. Confira a configuração e tente novamente.');
  }
  if(response.status===204)return null;
  let text;try{text=await response.text();}catch{throw fail(502,'Resposta incompleta da Polar.');}
  if(!text)return null;if(text.length>15_000_000)throw fail(502,'A resposta da Polar excede o limite permitido.');
  try{return JSON.parse(text);}catch{throw fail(502,'Resposta inválida da Polar.');}
 }
 function checkRegistered(user,athleteId,externalId){
  if(!object(user)||polarId(user['polar-user-id'])!==externalId||user['member-id']!==athleteId)throw fail(409,'Esta conta Polar não corresponde ao vínculo solicitado.');
  return {'polar-user-id':externalId,'member-id':athleteId,'registration-date':user['registration-date']||null};
 }
 return {
  get retryAt(){return retryAt;},
  authorizationUrl(state){return 'https://flow.polar.com/oauth2/authorization?'+new URLSearchParams({client_id:c.clientId,response_type:'code',scope:'accesslink.read_all',redirect_uri:callback,state});},
  async exchange(code){
   if(typeof code!=='string'||!code||code.length>2048)throw fail(422,'Código de autorização Polar inválido.');
   const token=await request(TOKEN,{method:'POST',headers:{...basic(),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:callback}).toString()});
   if(!object(token)||typeof token.access_token!=='string'||!token.access_token||token.access_token.length>4096||/[\r\n]/.test(token.access_token)||String(token.token_type).toLowerCase()!=='bearer')throw fail(502,'A Polar retornou uma autorização incompleta.');
   const id=polarId(token.x_user_id);if(token.expires_in!==undefined&&(!Number.isSafeInteger(token.expires_in)||token.expires_in<=0))throw fail(502,'A Polar retornou uma validade de autorização inválida.');
   return {access_token:token.access_token,token_type:'bearer',x_user_id:id,...(token.expires_in!==undefined?{expires_in:token.expires_in}:{})};
  },
  async register(token,athleteId,externalUserId){
   const id=polarId(externalUserId);if(typeof athleteId!=='string'||!athleteId||athleteId.length>128)throw fail(422,'Identificador Cadencia inválido.');
   let user;try{user=await request(API+'/users',{method:'POST',headers:{...bearer(token),'Content-Type':'application/json'},body:JSON.stringify({'member-id':athleteId})});}
   catch(error){if(error.status!==409)throw error;user=await request(API+'/users/'+id,{headers:bearer(token)});}
   return checkRegistered(user,athleteId,id);
  },
  async listExercises(token){const data=await request(API+'/exercises',{headers:bearer(token)});if(data===null)return [];if(!Array.isArray(data)||data.length>10000)throw fail(502,'A Polar retornou uma lista de exercícios inválida.');return data;},
  exercise:(token,id)=>request(API+'/exercises/'+polarExerciseId(id)+'?samples=true&zones=true',{headers:bearer(token)}),
  revoke:(token,id)=>request(API+'/users/'+polarId(id),{method:'DELETE',headers:bearer(token)}),
  webhook(command,params={}){
   if(command==='status')return request(API+'/webhooks',{headers:basic()});
   if(command==='activate')return request(API+'/webhooks/activate',{method:'POST',headers:basic()});
   if(command!=='create')throw fail(422,'Comando de notificação Polar inválido.');
   let url;try{url=new URL(params.url);}catch{throw fail(422,'Endereço de notificação Polar inválido.');}
   const expected=config.origin+'/integrations/polar/webhook/'+c.webhookToken;
   if(url.href!==expected||url.protocol!=='https:'||url.username||url.password||url.search||url.hash||['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw fail(422,'Use a origem HTTPS pública configurada para a notificação Polar.');
   return request(API+'/webhooks',{method:'POST',headers:{...basic(),'Content-Type':'application/json'},body:JSON.stringify({events:['EXERCISE'],url:url.href})});
  },
 };
}
