import {createHash,randomBytes} from 'node:crypto';

// Only the publicly documented OAuth surface is implemented. Activity delivery
// must be checked against the app's current Garmin Developer Portal contract.
export const GARMIN_DELIVERY_AVAILABLE=false;
const AUTHORIZE='https://connect.garmin.com/oauth2Confirm';
const TOKEN='https://diauth.garmin.com/di-oauth2-service/oauth/token';
const API='https://apis.garmin.com/wellness-api/rest/user';
const fail=(status,message,extra={})=>Object.assign(Error(message),{status,...extra});
const settings=config=>config?.garmin||{};
const credential=value=>typeof value==='string'&&value.length>0&&value.length<=4096&&!/[\r\n]/.test(value);
const verifier=value=>typeof value==='string'&&/^[A-Za-z0-9._~-]{43,128}$/.test(value);
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);

export function isGarminConfigured(config){
  const c=settings(config);
  return credential(c.clientId)&&c.clientId.length<=256&&credential(c.clientSecret)&&/^[a-f\d]{64}$/i.test(c.tokenKey||'');
}
export function isGarminEnabled(config){return GARMIN_DELIVERY_AVAILABLE&&isGarminConfigured(config)&&settings(config).enabled===true;}
export function garminId(value){
  const id=object(value)?value.userId:value;
  if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,200}$/.test(id))throw fail(502,'Identificação de usuário Garmin inválida.');
  return id;
}
export function garminPkceChallenge(codeVerifier){
  if(!verifier(codeVerifier))throw fail(422,'Verificador de autorização Garmin inválido.');
  return createHash('sha256').update(codeVerifier).digest('base64url');
}
export function createGarminPkce(){const codeVerifier=randomBytes(64).toString('base64url');return {codeVerifier,codeChallenge:garminPkceChallenge(codeVerifier)};}

function retryTime(response,clock){
  const raw=response.headers?.get?.('Retry-After');
  if(raw&&/^\d+(?:\.\d+)?$/.test(raw))return new Date(clock+Math.max(1,Number(raw))*1000);
  const parsed=raw?Date.parse(raw):NaN;
  return new Date(Number.isFinite(parsed)?Math.max(clock+1000,parsed):clock+60000);
}
function tokenPayload(data){
  if(!object(data)||!credential(data.access_token)||!credential(data.refresh_token)||!Number.isSafeInteger(data.expires_in)||data.expires_in<=0||data.expires_in>366*86400||String(data.token_type).toLowerCase()!=='bearer')throw fail(502,'A Garmin retornou uma autorização incompleta.');
  if(data.refresh_token_expires_in!==undefined&&(!Number.isSafeInteger(data.refresh_token_expires_in)||data.refresh_token_expires_in<=0))throw fail(502,'A Garmin retornou uma validade de autorização inválida.');
  return {access_token:data.access_token,refresh_token:data.refresh_token,expires_in:data.expires_in,token_type:'bearer',...(typeof data.scope==='string'?{scope:data.scope}:{}),...(data.refresh_token_expires_in!==undefined?{refresh_token_expires_in:data.refresh_token_expires_in}:{})};
}

export function createGarminClient({config,fetchImpl=globalThis.fetch,now=()=>new Date()}){
  const c=settings(config);let retryAt=null;
  function requireCredentials(){if(!isGarminConfigured(config))throw fail(503,'As credenciais Garmin ainda não foram configuradas.');}
  function redirectUri(){
    let origin;try{const url=new URL(config.origin);if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||!['','/'].includes(url.pathname))throw Error();origin=url.origin;}catch{throw fail(503,'A origem do Cadencia é inválida para autorização Garmin.');}
    return origin+'/api/integrations/garmin/callback';
  }
  async function json(url,init={},kind='read'){
    let response;try{response=await fetchImpl(url,{...init,redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw fail(503,'A Garmin está temporariamente indisponível.',{retryAt:new Date(now().valueOf()+60000)});}
    if(!response.ok){
      if(response.status===429){retryAt=retryTime(response,now().valueOf());throw fail(429,'O limite de acesso à Garmin foi atingido. Aguarde para tentar novamente.',{retryAt});}
      if(response.status===400&&kind==='refresh'){
        let body;try{const text=await response.text();if(text.length<=16384)body=JSON.parse(text);}catch{}
        if(body?.error==='invalid_grant')throw fail(401,'Autorize novamente a conexão com a Garmin.',{reauthorize:true});
      }
      if(response.status===401&&kind==='read')throw fail(401,'Autorize novamente a conexão com a Garmin.',{reauthorize:true});
      if(response.status>=500)throw fail(503,'A Garmin está temporariamente indisponível.',{retryAt:new Date(now().valueOf()+60000)});
      throw fail(response.status,'A Garmin não aceitou a solicitação. Confira a autorização e a configuração do aplicativo.');
    }
    if(response.status===204)return null;
    let text;try{text=await response.text();}catch{throw fail(502,'Resposta incompleta da Garmin.');}
    if(!text)return null;
    if(text.length>262144)throw fail(502,'A resposta da Garmin excede o tamanho permitido.');
    try{return JSON.parse(text);}catch{throw fail(502,'Resposta inválida da Garmin.');}
  }
  async function token(values,kind){
    requireCredentials();
    return tokenPayload(await json(TOKEN,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:c.clientId,client_secret:c.clientSecret,...values}).toString()},kind));
  }
  function bearer(accessToken){if(!credential(accessToken))throw fail(422,'Token Garmin inválido.');return {Authorization:'Bearer '+accessToken};}
  return {
    deliveryAvailable:GARMIN_DELIVERY_AVAILABLE,
    get retryAt(){return retryAt;},
    authorizationUrl(state,codeVerifier){
      requireCredentials();
      if(typeof state!=='string'||!/^[A-Za-z0-9_-]{32,128}$/.test(state))throw fail(422,'Estado de autorização Garmin inválido.');
      const query=new URLSearchParams({response_type:'code',client_id:c.clientId,redirect_uri:redirectUri(),state,code_challenge:garminPkceChallenge(codeVerifier),code_challenge_method:'S256'});
      return AUTHORIZE+'?'+query;
    },
    exchange(code,codeVerifier){
      if(!credential(code)||!verifier(codeVerifier))throw fail(422,'Código de autorização Garmin inválido.');
      return token({grant_type:'authorization_code',code,code_verifier:codeVerifier,redirect_uri:redirectUri()},'exchange');
    },
    refresh(refreshToken){if(!credential(refreshToken))throw fail(422,'Token Garmin inválido.');return token({grant_type:'refresh_token',refresh_token:refreshToken},'refresh');},
    async userId(accessToken){return garminId(await json(API+'/id',{headers:bearer(accessToken)}));},
    async permissions(accessToken){
      const data=await json(API+'/permissions',{headers:bearer(accessToken)});
      if(!Array.isArray(data)||data.length>100||data.some(value=>typeof value!=='string'||!/^[A-Z_]{1,100}$/.test(value)))throw fail(502,'Permissões Garmin inválidas.');
      return [...new Set(data)];
    },
    revoke(accessToken){return json(API+'/registration',{method:'DELETE',headers:bearer(accessToken)},'revoke');},
  };
}
