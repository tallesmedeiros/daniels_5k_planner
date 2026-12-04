import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,stat,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {configurePolarWebhook} from '../server/polar-webhook-cli.mjs';
const config={origin:'https://cadencia.example.test',polar:{enabled:true,clientId:'test-id',clientSecret:'test-secret',tokenKey:'a'.repeat(64),webhookToken:'b'.repeat(43)}};
test('Polar webhook guarda segredo apenas em arquivo privado novo e não substitui outra assinatura',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'polar-cli-'));t.after(()=>rm(dir,{recursive:true,force:true}));const file=join(dir,'key.json');let count=0;
 const fetchImpl=async(_url,init)=>{count++;return new Response(JSON.stringify(init.method==='POST'?{data:{id:'123',signature_secret_key:'fake-one-time-signing-key'}}:{data:[]}),{status:init.method==='POST'?201:200});};
 const result=await configurePolarWebhook({config,command:'create',fetchImpl,secretFile:file});assert.equal(result.registered,true);assert.equal(count,2);assert.doesNotMatch(JSON.stringify(result),/fake-one-time/);assert.equal(JSON.parse(await readFile(file,'utf8')).POLAR_WEBHOOK_SECRET,'fake-one-time-signing-key');assert.equal((await stat(file)).mode&0o777,0o600);
 await assert.rejects(configurePolarWebhook({config,command:'create',fetchImpl,secretFile:file}),/EEXIST/);assert.equal(count,3);
 const other=async()=>new Response(JSON.stringify({data:[{url:'https://other.example.test',active:true}]}));await assert.rejects(configurePolarWebhook({config,command:'create',fetchImpl:other,secretFile:join(dir,'other.json')}),/outro endereço/);
});
test('Polar webhook não cria assinatura sem habilitação ou destino de chave',async()=>{
 let count=0;const fetchImpl=async()=>{count++;throw Error();};
 await assert.rejects(configurePolarWebhook({config:{...config,polar:{...config.polar,enabled:false}},command:'create',secretFile:'unused',fetchImpl}),/Habilite/);
 await assert.rejects(configurePolarWebhook({config,command:'create',fetchImpl}),/secret-file/);assert.equal(count,0);
});
