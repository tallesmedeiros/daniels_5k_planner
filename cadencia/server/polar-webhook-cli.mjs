import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {loadConfig} from './config.mjs';
import {createPolarClient,isPolarConfigured} from './polar-client.mjs';

/** A one-time signing key is saved to an operator-selected private file, never stdout. */
export async function configurePolarWebhook({config,command='status',fetchImpl=globalThis.fetch,secretFile}){
 if(!['status','create'].includes(command))throw Error('Use status ou create --secret-file CAMINHO.');
 if(!isPolarConfigured(config))throw Error('Configure as credenciais, a chave e o token de caminho Polar.');
 if(command==='create'&&(config.polar.enabled!==true||typeof secretFile!=='string'||!secretFile))throw Error('Habilite Polar e informe --secret-file para guardar a chave retornada uma única vez.');
 const client=createPolarClient({config,fetchImpl}),callback=config.origin+'/integrations/polar/webhook/'+config.polar.webhookToken;
 const response=await client.webhook('status'),items=Array.isArray(response?.data)?response.data:response?.data?[response.data]:Array.isArray(response)?response:[];
 const matching=items.find(item=>item.url===callback);
 if(command==='status')return {registered:!!matching,active:matching?.active===true,otherSubscription:items.length>0&&!matching};
 if(matching)return {registered:true,existing:true,active:matching.active===true};
 if(items.length)throw Error('Já existe uma notificação Polar para outro endereço. Revise-a no portal antes de substituir.');
 // Reserve the output before creating an irreversible, one-time-secret response.
 const file=resolve(secretFile);await writeFile(file,'',{flag:'wx',mode:0o600});
 const created=await client.webhook('create',{url:callback}),data=created?.data||created;
 if(!data||typeof data.signature_secret_key!=='string'||data.signature_secret_key.length<16)throw Error('A Polar não retornou uma chave de assinatura válida. Revise a assinatura no portal.');
 await writeFile(file,JSON.stringify({POLAR_WEBHOOK_SECRET:data.signature_secret_key},null,2)+'\n',{mode:0o600});
 return {registered:true,existing:false,secretFile:file};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 try{const at=process.argv.indexOf('--secret-file');const result=await configurePolarWebhook({config:loadConfig(),command:process.argv[2]||'status',secretFile:at<0?undefined:process.argv[at+1]});
  if(result.secretFile)console.log('Notificações registradas. A chave foi salva no arquivo protegido indicado. Configure POLAR_WEBHOOK_SECRET no servidor e reinicie; não publique esse arquivo.');
  else console.log(result.registered?'Notificação correspondente encontrada. Confira a chave e a ativação no servidor.':result.otherSubscription?'Existe uma notificação para outro endereço.':'Nenhuma notificação correspondente encontrada.');
 }catch(error){console.error(error.message);process.exitCode=1;}
}
