import {createCipheriv,createDecipheriv,randomBytes} from 'node:crypto';

const API='https://www.strava.com/api/v3';
const SCOPES='activity:read,activity:read_all';
const fail=(status,message,extra={})=>Object.assign(Error(message),{status,...extra});
const options=config=>config?.strava||{};
export function stravaId(value) {
  const candidate=value&&typeof value==='object'?(value.id_str??value.id):value;
  if(typeof candidate==='string'&&/^[1-9][0-9]{0,19}$/.test(candidate))return candidate;
  if(Number.isSafeInteger(candidate)&&candidate>0)return String(candidate);
  throw fail(422,'Identificador Strava inválido.');
}
export function isStravaConfigured(config) {
  const c=options(config);
  return /^\d+$/.test(c.clientId||'')&&typeof c.clientSecret==='string'&&c.clientSecret.length>0&&/^[a-fA-F0-9]{64}$/.test(c.tokenKey||'')&&/^[A-Za-z0-9_-]{43,128}$/.test(c.webhookToken||'')&&/^[A-Za-z0-9_-]{43,128}$/.test(c.verifyToken||'');
}
export function isStravaEnabled(config) {return isStravaConfigured(config)&&options(config).enabled===true&&options(config).usageApproved===true;}
function key(value) {if(typeof value!=='string'||!/^[a-fA-F0-9]{64}$/.test(value))throw Error('Chave de proteção Strava inválida.');return Buffer.from(value,'hex');}
export function encryptToken(value,tokenKey) {
  if(typeof value!=='string'||!value||value.length>4096)throw Error('Token Strava inválido.');
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key(tokenKey),iv);
  cipher.setAAD(Buffer.from('cadencia-strava-v1'));
  const data=Buffer.concat([cipher.update(value,'utf8'),cipher.final()]);
  return ['v1',iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),data.toString('base64url')].join('.');
}
export function decryptToken(value,tokenKey) {
  try {
    if(typeof value!=='string'||value.length>7000)throw Error();
    const parts=value.split('.');if(parts.length!==4||parts[0]!=='v1'||parts.slice(1).some(p=>!/^[A-Za-z0-9_-]+$/.test(p)))throw Error();
    const iv=Buffer.from(parts[1],'base64url'),tag=Buffer.from(parts[2],'base64url');if(iv.length!==12||tag.length!==16)throw Error();
    const decipher=createDecipheriv('aes-256-gcm',key(tokenKey),iv);decipher.setAAD(Buffer.from('cadencia-strava-v1'));decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(Buffer.from(parts[3],'base64url')),decipher.final()]).toString('utf8');
  } catch {throw fail(503,'Não foi possível acessar a autorização Strava. Confira a chave de proteção da instalação.');}
}
function headerPair(headers,name) {const raw=headers?.get?.(name);if(!raw)return null;const pair=raw.split(',').map(Number);return pair.length===2&&pair.every(n=>Number.isFinite(n)&&n>=0)?pair:null;}
function nextQuarter(time) {return Math.floor(time/900000)*900000+900000+1000;}
function nextDay(time) {const date=new Date(time);return Date.UTC(date.getUTCFullYear(),date.getUTCMonth(),date.getUTCDate()+1)+1000;}
function throttle(headers,time,status) {
  let until=0;
  for(const prefix of ['X-RateLimit','X-ReadRateLimit']) {
    const limits=headerPair(headers,prefix+'-Limit'),usage=headerPair(headers,prefix+'-Usage');
    if(limits&&usage){if(usage[0]>=limits[0])until=Math.max(until,nextQuarter(time));if(usage[1]>=limits[1])until=Math.max(until,nextDay(time));}
  }
  if(status===429) {
    const retry=headers?.get?.('Retry-After');let seconds=Number(retry);
    const parsed=retry&&Number.isFinite(seconds)?time+Math.max(1,seconds)*1000:Date.parse(retry||'');
    until=Math.max(until,Number.isFinite(parsed)?parsed:nextQuarter(time));
  }
  return until?new Date(until):null;
}

/** Fixed upstream origins; tokens never reach the browser or arbitrary URLs. */
export function createStravaClient({config,fetchImpl=globalThis.fetch,now=()=>new Date()}) {
  const c=options(config);let retryAt=null;
  const apiBase=c.apiBase||API;
  if(![API,'https://api-v3.strava.com'].includes(apiBase))throw Error('Endereço da API Strava inválido.');
  async function fetchJson(url,init={}) {
    let response;
    try {response=await fetchImpl(url,{...init,redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw fail(503,'O Strava está temporariamente indisponível.',{retryAt:new Date(now().valueOf()+60000)});}
    const time=now().valueOf(),limit=throttle(response.headers,time,response.status);if(limit)retryAt=limit;
    if(!response.ok) {
      if(response.status===429)throw fail(429,'O limite de acesso ao Strava foi atingido. A sincronização será retomada automaticamente.',{retryAt:limit||new Date(nextQuarter(time))});
      if([401,403].includes(response.status))throw fail(response.status,'A autorização do Strava precisa ser renovada.',{reauthorize:response.status===401});
      if(response.status===400&&url==='https://www.strava.com/oauth/token'&&new URLSearchParams(init.body).get('grant_type')==='refresh_token'){
        let fault=null;try{const body=await response.text();if(body.length<=16384)fault=JSON.parse(body);}catch{}
        const invalid=fault?.error==='invalid_grant'||(Array.isArray(fault?.errors)&&fault.errors.some(e=>e?.code==='invalid'&&(e?.field==='refresh_token'||e?.resource==='RefreshToken')));
        if(invalid)throw fail(401,'A autorização do Strava precisa ser renovada.',{reauthorize:true});
      }
      if(response.status===404)throw fail(404,'Atividade não disponível no Strava.');
      if(response.status>=500)throw fail(503,'O Strava está temporariamente indisponível.',{retryAt:new Date(time+60000)});
      throw fail(response.status,'O Strava não aceitou esta solicitação. Reconecte a conta ou tente novamente.');
    }
    if(response.status===204)return null;
    let text;try{text=await response.text();}catch{throw fail(502,'Resposta incompleta do Strava.');}
    if(!text)return null;
    if(text.length>15_000_000)throw fail(502,'A resposta do Strava excede o tamanho permitido.');
    try{return JSON.parse(text);}catch{throw fail(502,'Resposta inválida do Strava.');}
  }
  function tokenRequest(values) {
    return fetchJson('https://www.strava.com/oauth/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:c.clientId,client_secret:c.clientSecret,...values}).toString()});
  }
  return {
    get retryAt(){return retryAt;},
    authorizationUrl(state){const query=new URLSearchParams({client_id:c.clientId,redirect_uri:config.origin+'/api/integrations/strava/callback',response_type:'code',approval_prompt:'force',scope:SCOPES,state});return 'https://www.strava.com/oauth/authorize?'+query;},
    exchange:code=>tokenRequest({code,grant_type:'authorization_code'}),
    refresh:refreshToken=>tokenRequest({refresh_token:refreshToken,grant_type:'refresh_token'}),
    revoke:refreshToken=>fetchJson('https://www.strava.com/oauth/revoke',{method:'POST',headers:{Authorization:'Basic '+Buffer.from(c.clientId+':'+c.clientSecret).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({token:refreshToken,token_type_hint:'refresh_token'}).toString()}),
    request(accessToken,path,query={}) {
      if(typeof path!=='string'||!/^\/(?:athlete\/activities|athlete|activities\/[1-9][0-9]{0,19}(?:\/streams|\/laps)?)$/.test(path))throw fail(422,'Recurso Strava inválido.');
      const url=new URL(apiBase+path);for(const [name,value] of Object.entries(query))if(value!==undefined)url.searchParams.set(name,String(value));
      return fetchJson(url.href,{headers:{Authorization:'Bearer '+accessToken}});
    },
  };
}
