import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {loadConfig} from './config.mjs';
import {isStravaConfigured,isStravaEnabled,stravaId} from './strava-client.mjs';

/** Explicit operator command; the web server never creates/deletes subscriptions on startup. */
export async function configureStravaWebhook({config,command='status',fetchImpl=globalThis.fetch}) {
  if(!['status','create'].includes(command))throw Error('Use npm run strava:webhook -- status ou create.');
  if(!isStravaConfigured(config))throw Error('Configure as credenciais e os tokens Strava no servidor.');
  if(command==='create'&&!isStravaEnabled(config))throw Error('A integração precisa estar habilitada e ter autorização específica de uso antes de registrar notificações.');
  const c=config.strava,endpoint='https://www.strava.com/api/v3/push_subscriptions';
  const callback=config.origin+'/integrations/strava/webhook/'+c.webhookToken;
  async function responseJson(url,init) {
    let response;
    try {response=await fetchImpl(url,{...init,redirect:'error',signal:AbortSignal.timeout(15000)});}catch{throw Error('Não foi possível acessar o Strava. Confira a rede e tente novamente.');}
    if(!response.ok)throw Error(`O Strava recusou a configuração (HTTP ${response.status}). Confira as credenciais e a disponibilidade pública do callback.`);
    try{return await response.json();}catch{throw Error('O Strava retornou uma resposta inválida.');}
  }
  const query=new URLSearchParams({client_id:c.clientId,client_secret:c.clientSecret});
  const subscriptions=await responseJson(endpoint+'?'+query,{method:'GET'});
  if(!Array.isArray(subscriptions))throw Error('Não foi possível consultar a assinatura de notificações.');
  const matching=subscriptions.find(s=>s.callback_url===callback);
  if(command==='status')return {subscriptionId:matching?stravaId(matching):null,registered:!!matching,otherSubscription:subscriptions.length>0&&!matching};
  if(!config.origin.startsWith('https://')||['localhost','127.0.0.1','[::1]'].includes(new URL(config.origin).hostname))throw Error('Configure APP_ORIGIN com um endereço HTTPS público acessível ao Strava.');
  if(matching)return {subscriptionId:stravaId(matching),registered:true,existing:true};
  if(subscriptions.length)throw Error('O aplicativo Strava já possui uma assinatura em outro endereço. Revise-a no provedor antes de substituir; nenhuma assinatura foi removida.');
  const result=await responseJson(endpoint,{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:c.clientId,client_secret:c.clientSecret,callback_url:callback,verify_token:c.verifyToken}).toString()});
  return {subscriptionId:stravaId(result),registered:true,existing:false};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  try{
    const result=await configureStravaWebhook({config:loadConfig(),command:process.argv[2]||'status'});
    if(result.subscriptionId)console.log(`STRAVA_SUBSCRIPTION_ID=${result.subscriptionId}\nSalve este identificador nas variáveis do serviço e reinicie a aplicação.`);
    else console.log(result.otherSubscription?'Existe uma assinatura para outro endereço; confira a configuração do aplicativo.':'Nenhuma assinatura correspondente ao Cadencia foi encontrada.');
  }catch(error){console.error(error.message);process.exitCode=1;}
}
