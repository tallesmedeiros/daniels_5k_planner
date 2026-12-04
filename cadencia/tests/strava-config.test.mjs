import test from 'node:test';
import assert from 'node:assert/strict';
import {loadConfig} from '../server/config.mjs';
import {configureStravaWebhook} from '../server/strava-webhook-cli.mjs';
const env={NODE_ENV:'test',APP_ORIGIN:'https://cadencia.example.test',STRAVA_ENABLED:'true',STRAVA_USAGE_APPROVED:'true',STRAVA_CLIENT_ID:'123',STRAVA_CLIENT_SECRET:'test-only-secret',STRAVA_TOKEN_KEY:'a'.repeat(64),STRAVA_WEBHOOK_TOKEN:'b'.repeat(43),STRAVA_VERIFY_TOKEN:'c'.repeat(43)};
test('integração desabilitada por padrão e configuração rejeita valores inseguros',()=>{
  const c=loadConfig({NODE_ENV:'test'});assert.equal(c.strava.enabled,false);assert.equal(c.strava.usageApproved,false);
  for(const patch of [{STRAVA_ENABLED:'yes'},{STRAVA_USAGE_APPROVED:'yes'},{STRAVA_TOKEN_KEY:'short'},{STRAVA_WEBHOOK_TOKEN:'short'},{STRAVA_VERIFY_TOKEN:'x/y'},{STRAVA_CLIENT_ID:'not-numeric'},{STRAVA_SUBSCRIPTION_ID:'-1'}])assert.throws(()=>loadConfig({...env,...patch}));
  assert.equal(loadConfig(env).strava.apiBase,'https://www.strava.com/api/v3');
});
test('registro de webhook é explícito, idempotente e não substitui outra assinatura',async()=>{
  const config=loadConfig(env),calls=[],callback=config.origin+'/integrations/strava/webhook/'+config.strava.webhookToken;
  const fetchImpl=async(url,init)=>{calls.push({url,init});return {ok:true,json:async()=>init.method==='GET'?[]:{id:456}};};
  const created=await configureStravaWebhook({config,command:'create',fetchImpl});assert.equal(created.subscriptionId,'456');
  const form=new URLSearchParams(calls[1].init.body);assert.equal(form.get('callback_url'),callback);assert.equal(form.get('verify_token'),config.strava.verifyToken);
  assert.equal(calls[1].init.redirect,'error');
  const existing=await configureStravaWebhook({config,command:'create',fetchImpl:async()=>({ok:true,json:async()=>[{id:456,callback_url:callback}]})});assert.equal(existing.existing,true);
  await assert.rejects(configureStravaWebhook({config,command:'create',fetchImpl:async()=>({ok:true,json:async()=>[{id:999,callback_url:'https://other.example.test'}]})}),/outro endereço/);
});
test('aprovação ausente impede criação e erros não expõem credenciais',async()=>{
  let calls=0;const config=loadConfig({...env,STRAVA_USAGE_APPROVED:'false'});
  await assert.rejects(configureStravaWebhook({config,command:'create',fetchImpl:async()=>{calls++;}}),/autorização específica/);assert.equal(calls,0);
  await assert.rejects(configureStravaWebhook({config:loadConfig(env),fetchImpl:async()=>{throw Error(env.STRAVA_CLIENT_SECRET);}}),e=>!e.message.includes(env.STRAVA_CLIENT_SECRET));
});
