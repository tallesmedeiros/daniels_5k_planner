import test from 'node:test';
import assert from 'node:assert/strict';
import {createPolarClient,isPolarConfigured,isPolarEnabled,polarId} from '../server/polar-client.mjs';
const config={origin:'https://cadencia.example',polar:{enabled:true,clientId:'polar-app',clientSecret:'server-secret',tokenKey:'ab'.repeat(32),webhookToken:'p'.repeat(43),webhookSecret:'test-signature-secret'}};
const response=(body,status=200,headers={})=>new Response(body===null?null:JSON.stringify(body),{status,headers});
test('Polar usa configuração explícita e IDs sem perda de precisão',()=>{
 assert.equal(isPolarConfigured(config),true);assert.equal(isPolarEnabled(config),true);
 assert.equal(isPolarEnabled({...config,polar:{...config.polar,enabled:false}}),false);
 assert.equal(isPolarEnabled({...config,polar:{...config.polar,webhookSecret:''}}),false);
 assert.equal(isPolarConfigured({}),false);assert.equal(polarId('9007199254740993'),'9007199254740993');assert.throws(()=>polarId(9007199254740993));assert.throws(()=>polarId('../me'));
});
test('OAuth Polar usa formulário oficial, valida identidade e não devolve dados extras',async()=>{
 let call;const client=createPolarClient({config,fetchImpl:async(url,init)=>{call={url,init};return response({access_token:'access-value',token_type:'bearer',x_user_id:123,expires_in:31535999,unwanted:'hidden'});}});
 const auth=new URL(client.authorizationUrl('csrf-state'));assert.equal(auth.origin,'https://flow.polar.com');assert.equal(auth.pathname,'/oauth2/authorization');assert.equal(auth.searchParams.get('state'),'csrf-state');assert.equal(auth.searchParams.get('scope'),'accesslink.read_all');
 const token=await client.exchange('code-value');assert.equal(token.x_user_id,'123');assert.equal(token.unwanted,undefined);
 assert.equal(call.url,'https://polarremote.com/v2/oauth2/token');assert.equal(call.init.redirect,'error');assert.equal(call.init.headers.Authorization,'Basic '+Buffer.from('polar-app:server-secret').toString('base64'));
 const body=new URLSearchParams(call.init.body);assert.equal(body.get('grant_type'),'authorization_code');assert.equal(body.get('redirect_uri'),'https://cadencia.example/api/integrations/polar/callback');
 const bad=createPolarClient({config,fetchImpl:async()=>response({access_token:'value',token_type:'bearer',x_user_id:9007199254740992})});await assert.rejects(()=>bad.exchange('code'));
 const malformed=createPolarClient({config,fetchImpl:async()=>response({access_token:'value',token_type:'unknown',x_user_id:1})});await assert.rejects(()=>malformed.exchange('code'));
});
test('registro409 exige identidade e member-id do mesmo atleta',async()=>{
 const calls=[];const client=createPolarClient({config,fetchImpl:async(url,init)=>{calls.push({url,init});return init.method==='POST'?response({},409):response({'polar-user-id':123,'member-id':'cadencia-user','registration-date':'2026-12-04T12:00:00Z'});}});
 const registered=await client.register('access','cadencia-user','123');assert.equal(registered['polar-user-id'],'123');assert.equal(calls[1].url,'https://www.polaraccesslink.com/v3/users/123');assert.deepEqual(JSON.parse(calls[0].init.body),{'member-id':'cadencia-user'});
 const wrong=createPolarClient({config,fetchImpl:async(_url,init)=>init.method==='POST'?response({},409):response({'polar-user-id':123,'member-id':'other-user'})});await assert.rejects(()=>wrong.register('access','cadencia-user',123),{status:409});
 const wrongNew=createPolarClient({config,fetchImpl:async()=>response({'polar-user-id':999,'member-id':'cadencia-user'})});await assert.rejects(()=>wrongNew.register('access','cadencia-user',123),{status:409});
});
test('exercícios e revogação usam endpoints fixos e ignoram URLs externas',async()=>{
 const calls=[];const client=createPolarClient({config,fetchImpl:async(url,init)=>{calls.push({url,init});return init.method==='DELETE'?response(null,204):url.endsWith('/exercises')?response([{id:'abc123'}]):response({id:'abc123'});}});
 assert.equal((await client.listExercises('access')).length,1);await client.exercise('access','abc123');await client.revoke('access',123);
 assert.equal(calls[1].url,'https://www.polaraccesslink.com/v3/exercises/abc123?samples=true&zones=true');assert.equal(calls[2].init.method,'DELETE');assert.equal(calls[2].url,'https://www.polaraccesslink.com/v3/users/123');
 assert.throws(()=>client.exercise('access','https://attacker.invalid/x'));assert.throws(()=>client.exercise('access','../123'));assert.equal(calls.length,3);
});
test('cotas Polar impedem próxima requisição até reset e mantêm maior espera',async()=>{
 let clock=new Date('2026-12-04T12:00:00Z'),calls=0;
 const client=createPolarClient({config,now:()=>clock,fetchImpl:async()=>{calls++;return response([] ,200,{'RateLimit-Limit':'500,5000','RateLimit-Usage':'500,5000','RateLimit-Reset':'60,3600'});}});
 await client.listExercises('access');assert.equal(client.retryAt.toISOString(),'2026-12-04T13:00:01.000Z');await assert.rejects(()=>client.listExercises('access'),{status:429});assert.equal(calls,1);
 clock=new Date('2026-12-04T13:00:02Z');await client.listExercises('access');assert.equal(calls,2);
 const throttled=createPolarClient({config,now:()=>clock,fetchImpl:async()=>response({secret:'never'},429,{'Retry-After':'120'})});await assert.rejects(()=>throttled.listExercises('access'),error=>error.status===429&&error.retryAt.valueOf()>=clock.valueOf()+120000&&!error.message.includes('never'));
});
test('erros não vazam corpo nem credenciais e distinguem autorização do aplicativo',async()=>{
 const client=createPolarClient({config,fetchImpl:async()=>response({error:'access-value server-secret'},401)});
 await assert.rejects(()=>client.exercise('access-value','abc123'),error=>error.status===401&&error.reauthorize===true&&!error.message.includes('access-value')&&!error.message.includes('server-secret'));
 await assert.rejects(()=>client.exchange('code'),error=>error.status===401&&error.reauthorize===false);
 const forbidden=createPolarClient({config,fetchImpl:async()=>response({},403)});await assert.rejects(()=>forbidden.listExercises('access'),error=>error.status===403&&!error.reauthorize);
 const network=createPolarClient({config,fetchImpl:async()=>{throw Error('https://secret.invalid?token=server-secret');}});await assert.rejects(()=>network.listExercises('access'),error=>error.status===503&&!error.message.includes('secret'));
});
test('webhook Polar registra somente callback HTTPS configurado',async()=>{
 const calls=[];const client=createPolarClient({config,fetchImpl:async(url,init)=>{calls.push({url,init});return response({data:{id:'webhook-id',signature_secret_key:'new-secret'}});}});
 const url=config.origin+'/integrations/polar/webhook/'+config.polar.webhookToken;
 await client.webhook('create',{url});assert.equal(calls[0].url,'https://www.polaraccesslink.com/v3/webhooks');assert.deepEqual(JSON.parse(calls[0].init.body),{events:['EXERCISE'],url});
 await client.webhook('status');await client.webhook('activate');assert.equal(calls[2].url,'https://www.polaraccesslink.com/v3/webhooks/activate');
 assert.throws(()=>client.webhook('create',{url:'https://attacker.invalid/callback'}));assert.throws(()=>client.webhook('delete'));assert.equal(calls.length,3);
});
