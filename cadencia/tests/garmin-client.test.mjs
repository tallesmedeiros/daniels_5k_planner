import test from 'node:test';
import assert from 'node:assert/strict';
import {createGarminClient,createGarminPkce,garminPkceChallenge,garminId,isGarminConfigured,isGarminEnabled,GARMIN_DELIVERY_AVAILABLE} from '../server/garmin-client.mjs';

const config=()=>({origin:'https://cadencia.test',garmin:{enabled:true,clientId:'client-id',clientSecret:'test-client-secret',tokenKey:'ab'.repeat(32)}});
const response=(body,status=200,headers={})=>new Response(body===null?null:JSON.stringify(body),{status,headers});
const tokens=()=>({access_token:'test-access',refresh_token:'test-refresh',token_type:'Bearer',expires_in:86400,refresh_token_expires_in:7775998,scope:'PARTNER_READ CONNECT_READ'});

test('Garmin usa PKCE S256 com vetor conhecido e não envia o verificador no link',()=>{
  const codeVerifier='dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
  assert.equal(garminPkceChallenge(codeVerifier),'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  const first=createGarminPkce(),second=createGarminPkce();assert.notEqual(first.codeVerifier,second.codeVerifier);assert.equal(first.codeChallenge,garminPkceChallenge(first.codeVerifier));
  const client=createGarminClient({config:config()}),state='s'.repeat(43),url=new URL(client.authorizationUrl(state,codeVerifier));
  assert.equal(url.origin,'https://connect.garmin.com');assert.equal(url.pathname,'/oauth2Confirm');assert.equal(url.searchParams.get('code_challenge_method'),'S256');assert.equal(url.searchParams.get('code_challenge'),'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');assert.equal(url.searchParams.get('state'),state);assert.equal(url.searchParams.get('redirect_uri'),'https://cadencia.test/api/integrations/garmin/callback');assert.ok(!url.href.includes(codeVerifier));assert.ok(!url.href.includes('test-client-secret'));
  assert.throws(()=>client.authorizationUrl('short',codeVerifier));assert.throws(()=>client.authorizationUrl(state,'bad'));
  assert.throws(()=>createGarminClient({config:{...config(),origin:'https://evil.example/path'}}).authorizationUrl(state,codeVerifier));
});

test('Garmin troca e renova tokens pelos endpoints oficiais, usando validade retornada',async()=>{
  const seen=[],c=config(),client=createGarminClient({config:c,fetchImpl:async(url,init)=>{seen.push({url,init});return response(tokens());}}),pkce=createGarminPkce();
  const result=await client.exchange('one-use-code',pkce.codeVerifier);assert.equal(result.expires_in,86400);assert.equal(result.refresh_token_expires_in,7775998);assert.equal(result.token_type,'bearer');
  await client.refresh('rotated-token');
  for(const {url,init} of seen){assert.equal(url,'https://diauth.garmin.com/di-oauth2-service/oauth/token');assert.equal(init.method,'POST');assert.equal(init.redirect,'error');assert.ok(init.signal instanceof AbortSignal);assert.equal(init.headers['Content-Type'],'application/x-www-form-urlencoded');assert.equal(new URLSearchParams(init.body).get('client_secret'),c.garmin.clientSecret);}
  const first=new URLSearchParams(seen[0].init.body),second=new URLSearchParams(seen[1].init.body);assert.equal(first.get('code_verifier'),pkce.codeVerifier);assert.equal(first.get('grant_type'),'authorization_code');assert.equal(first.get('redirect_uri'),'https://cadencia.test/api/integrations/garmin/callback');assert.equal(second.get('grant_type'),'refresh_token');assert.equal(second.get('refresh_token'),'rotated-token');assert.equal(second.has('code_verifier'),false);
});

test('Garmin consulta identidade, permissões e remove registro sem endpoints de atividades inventados',async()=>{
  const seen=[],replies=[response({userId:'garmin_user_123'}),response(['ACTIVITY_EXPORT','HEALTH_EXPORT','ACTIVITY_EXPORT']),response(null,204)];
  const client=createGarminClient({config:config(),fetchImpl:async(url,init)=>{seen.push({url,init});return replies.shift();}});
  assert.equal(await client.userId('access'),'garmin_user_123');assert.deepEqual(await client.permissions('access'),['ACTIVITY_EXPORT','HEALTH_EXPORT']);assert.equal(await client.revoke('access'),null);
  assert.deepEqual(seen.map(r=>r.url),['https://apis.garmin.com/wellness-api/rest/user/id','https://apis.garmin.com/wellness-api/rest/user/permissions','https://apis.garmin.com/wellness-api/rest/user/registration']);assert.equal(seen[2].init.method,'DELETE');for(const row of seen)assert.equal(row.init.headers.Authorization,'Bearer access');
  assert.equal(client.deliveryAvailable,false);assert.equal(client.listActivities,undefined);assert.throws(()=>client.revoke('bad\r\nheader'));
  assert.equal(garminId({userId:'d3315b1072421d0dd7c8f6b8e1de4df8'}),'d3315b1072421d0dd7c8f6b8e1de4df8');assert.throws(()=>garminId({userId:'https://evil.invalid'}));
});

test('credenciais Garmin não tornam a transferência operacional sem contrato de entrega validado',()=>{
  assert.equal(isGarminConfigured(config()),true);assert.equal(isGarminConfigured({}),false);assert.equal(isGarminConfigured({garmin:{...config().garmin,tokenKey:'bad'}}),false);assert.equal(GARMIN_DELIVERY_AVAILABLE,false);assert.equal(isGarminEnabled(config()),false);
});

test('falhas Garmin são sanitizadas e distinguem token expirado de configuração inválida',async()=>{
  let reply=response({error:'invalid_grant',secret:'never-expose-this'},400);const client=createGarminClient({config:config(),fetchImpl:async()=>reply});
  await assert.rejects(client.refresh('refresh'),e=>e.status===401&&e.reauthorize===true&&!e.message.includes('never-expose-this'));
  reply=response({error:'invalid_client',secret:'never-expose-this'},400);await assert.rejects(client.refresh('refresh'),e=>e.status===400&&!e.reauthorize&&!e.message.includes('never-expose-this'));
  reply=response({error:'invalid_client'},401);await assert.rejects(client.refresh('refresh'),e=>e.status===401&&!e.reauthorize);
  reply=response({},401);await assert.rejects(client.userId('access'),e=>e.status===401&&e.reauthorize===true);
  reply=response({},401);await assert.rejects(client.revoke('access'),e=>e.status===401&&!e.reauthorize);
  reply=response({...tokens(),expires_in:0});await assert.rejects(client.refresh('refresh'),e=>e.status===502);
  reply=response({userId:'unsafe/id'});await assert.rejects(client.userId('access'),e=>e.status===502);
  reply=response({permissions:['ACTIVITY_EXPORT']});await assert.rejects(client.permissions('access'),e=>e.status===502);
});

test('Garmin respeita Retry-After e não propaga falha de rede ou resposta inválida',async()=>{
  const clock=new Date('2026-12-04T12:00:00Z');let reply=response({secret:'test-access'},429,{'Retry-After':'120'});
  const client=createGarminClient({config:config(),now:()=>clock,fetchImpl:async()=>reply});
  await assert.rejects(client.userId('access'),e=>e.status===429&&e.retryAt.toISOString()==='2026-12-04T12:02:00.000Z');assert.equal(client.retryAt.toISOString(),'2026-12-04T12:02:00.000Z');
  reply=response({},429,{'Retry-After':'Fri, 04 Dec 2026 12:05:00 GMT'});await assert.rejects(client.userId('access'),e=>e.retryAt.toISOString()==='2026-12-04T12:05:00.000Z');
  reply=new Response('invalid-json',{status:200});await assert.rejects(client.userId('access'),e=>e.status===502);
  const offline=createGarminClient({config:config(),now:()=>clock,fetchImpl:async()=>{throw Error('sensitive-url-token');}});await assert.rejects(offline.userId('access'),e=>e.status===503&&!e.message.includes('sensitive-url-token'));
});
