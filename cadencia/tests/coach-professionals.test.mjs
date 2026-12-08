import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import request from 'supertest';
import { createApp } from '../server/app.mjs';
import { loadConfig } from '../server/config.mjs';
import { bootstrapAdmin,migrate } from '../server/database.mjs';
import { createMemoryPool } from './memory-database.mjs';

const origin = 'http://localhost:3000';
const password = 'Fixture-privada-de-cadastro-1!';
const real = process.env.CADENCIA_TEST_POSTGRES==='1';
const base = '/api/coach-professional', review = '/api/coach-professional-review', directory = '/api/coach-directory';
const pdf = Buffer.from('%PDF-1.7\n% documento de teste\n%%EOF\n');

async function database() {
  if (!real) { const pool=createMemoryPool(); return {pool, close:()=>pool.end()}; }
  const connectionString=process.env.TEST_DATABASE_URL;
  assert.ok(connectionString);
  assert.notEqual(connectionString,process.env.DATABASE_URL);
  const schema=`coach_professionals_${randomUUID().replaceAll('-','')}`;
  const ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
  const admin=new pg.Pool({connectionString,ssl,max:1});
  await admin.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString,ssl,max:6,options:`-c search_path=${schema}`});
  return {pool,close:async()=>{await pool.end();try{await admin.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await admin.end();}}};
}

function send(actor,method,path,body) {
  let message=actor.client[method](path).set('Origin',origin);
  if(actor.csrf)message=message.set('X-CSRF-Token',actor.csrf);
  return body!==undefined?message.send(body):message;
}

function ok(response,status=200) {
  assert.equal(response.status,status,JSON.stringify(response.body));
  return response.body;
}

test(`cadastro profissional, consultas oficiais, documentos privados e vínculo (${real?'PostgreSQL':'pg-mem'})`,async t=>{
  const {pool,close}=await database(); t.after(close); await migrate(pool);
  const config=loadConfig({NODE_ENV:'test',APP_ORIGIN:origin,ADMIN_EMAIL:'legado@example.test',ADMIN_PASSWORD:password,CREF_VERIFICATION_API_URL:'https://consulta.example.test/cref',CREF_VERIFICATION_API_TOKEN:'fixture'});
  await bootstrapAdmin(pool,config);
  const checks=[];
  const crefFetch=async (url,init)=>{
    assert.equal(url,'https://consulta.example.test/cref');
    assert.equal(init.redirect,'error');
    assert.equal(init.headers.Authorization,'Bearer fixture');
    const identity=JSON.parse(init.body);checks.push(identity);
    if(identity.region==='MG')return Response.json({status:'regular',name:'Outra pessoa',region:'MG',registration:identity.registration});
    return Response.json({status:'regular',...identity,name:'Alvaro Teste'});
  };
  const app=await createApp({pool,config,crefFetch});
  function session(actor,result) { return Object.assign(actor,{user:result.user,csrf:result.csrfToken}); }
  async function register(name,email,role) {
    const actor={client:request.agent(app)};
    return session(actor,ok(await send(actor,'post','/api/auth/register',{name,email,password,role,professional_required:false,professionalStatus:'verified'}),201));
  }
  const staff={client:request.agent(app)};
  session(staff,ok(await send(staff,'post','/api/auth/login',{email:config.adminEmail,password})));
  const coach=await register('Álvaro Teste','treinador@example.test','coach');
  const otherCoach=await register('Outro Treinador','outro@example.test','coach');
  const athlete=await register('Atleta Teste','atleta@example.test','athlete');
  assert.equal(staff.user.canReviewCoaches,true);
  assert.equal(coach.user.professionalRequired,true);
  assert.equal(coach.user.professionalStatus,'draft');
  const ficha={registration:'CREF 012345-G/SP',region:'SP',city:'Campinas',specialties:['run','bike'],remote:true,curriculum:'Treinamento de resistência',listed:true,version:0};
  const docsUpload=(who,kind,id,version,file,title='')=>send(who,'post',`${base}/documents/${kind}?id=${id}&title=${encodeURIComponent(title)}`).set('X-Profile-Version',String(version)).set('Content-Type','application/octet-stream').send(file);
  assert.equal((await send(coach,'get','/api/plans')).status,403);
  assert.equal((await send(coach,'post','/api/connections/codes',{name:athlete.user.name,email:athlete.user.email})).status,403);
  assert.equal((await send(coach,'get',review)).status,403);
  assert.equal((await send(athlete,'get',base)).status,403);
  assert.deepEqual(ok(await send(athlete,'get',directory)).coaches,[]);
  let profile=ok(await send(coach,'put',base,ficha)).profile;
  assert.equal(profile.registration,'012345-G');
  assert.equal((await send(coach,'put',base,ficha)).status,409);
  assert.equal((await send(coach,'post',`${base}/submit`,{version:profile.version})).status,422);
  const diplomaId=randomUUID(),certificateId=randomUUID();
  assert.equal((await docsUpload(coach,'diploma',diplomaId,profile.version,Buffer.from('<script>alert(1)</script>'))).status,422);
  profile=ok(await docsUpload(coach,'diploma',diplomaId,profile.version,pdf),201).profile;
  profile=ok(await docsUpload(coach,'certificate',certificateId,profile.version,pdf,'Treinamento endurance'),201).profile;
  assert.equal((await send(athlete,'get',`${base}/documents/${diplomaId}`)).status,403);
  assert.equal((await send(otherCoach,'get',`${base}/documents/${diplomaId}`)).status,404);
  const own=await send(coach,'get',`${base}/documents/${diplomaId}`);
  assert.equal(own.status,200);
  assert.match(own.headers['content-disposition'],/^attachment/);
  assert.equal(own.headers['cache-control'],'no-store');
  assert.deepEqual(own.body,pdf);
  profile=ok(await send(coach,'post',`${base}/submit`,{version:profile.version})).profile;
  assert.equal(profile.status,'pending');
  assert.deepEqual(profile.documents.map(doc=>[doc.kind,doc.id]).sort(),[['certificate',certificateId],['diploma',diplomaId]]);
  assert.equal(profile.cref.result,'regular');
  assert.equal(checks.length,1);
  assert.deepEqual(ok(await send(athlete,'get',directory)).coaches,[]);
  assert.equal(ok(await send(staff,'get',review)).reviews[0].id,coach.user.id);
  assert.equal((await send(staff,'get',`${review}/${coach.user.id}/documents/${diplomaId}`)).status,200);
  assert.equal((await send(staff,'put',`${review}/${coach.user.id}`,{version:profile.version,decision:'verify'})).status,422);
  const verify={decision:'verify',version:profile.version,diplomaReviewed:true,certificates:[certificateId]};
  profile=ok(await send(staff,'put',`${review}/${coach.user.id}`,verify)).profile;
  assert.equal(profile.status,'verified');
  assert.equal(ok(await send(coach,'get','/api/session')).user.professionalStatus,'verified');
  assert.equal((await send(coach,'get','/api/plans')).status,200);
  const listed=ok(await send(athlete,'get',`${directory}?q=Campinas&sport=run&region=SP&remote=true`)).coaches[0];
  assert.equal(listed.id,coach.user.id);
  assert.deepEqual(listed.certificates,['Treinamento endurance']);
  assert.equal(listed.documents,undefined);
  assert.equal(listed.email,undefined);
  assert.doesNotMatch(JSON.stringify(listed),new RegExp(`${diplomaId}|${certificateId}`));
  assert.deepEqual(ok(await send(athlete,'get',`${directory}?sport=swim`)).coaches,[]);
  assert.equal((await send(athlete,'post',`${directory}/requests`,{coachId:coach.user.id})).status,403);
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[athlete.user.id]);
  const link=ok(await send(athlete,'post',`${directory}/requests`,{coachId:coach.user.id}),201);
  assert.equal(ok(await send(athlete,'post',`${directory}/requests`,{coachId:coach.user.id}),201).id,link.id);
  assert.equal((await send(athlete,'put',`${directory}/requests/${link.id}`,{decision:'accepted'})).status,422);
  assert.equal(ok(await send(coach,'get',`${directory}/requests`)).requests[0].name,athlete.user.name);
  await pool.query('UPDATE users SET email_verified_at=NULL WHERE id=$1',[athlete.user.id]);
  assert.equal((await send(coach,'put',`${directory}/requests/${link.id}`,{decision:'accepted'})).status,409);
  await pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[athlete.user.id]);
  ok(await send(coach,'put',`${directory}/requests/${link.id}`,{decision:'accepted'}));
  assert.equal(ok(await send(athlete,'get','/api/session')).user.coachId,coach.user.id);
  assert.equal((await send(athlete,'post',`${directory}/requests`,{coachId:coach.user.id})).status,409);

  let secondary=ok(await send(otherCoach,'put',base,{...ficha,region:'MG',registration:'5789-G'})).profile;
  secondary=ok(await docsUpload(otherCoach,'diploma',randomUUID(),secondary.version,pdf),201).profile;
  secondary=ok(await send(otherCoach,'post',`${base}/submit`,{version:secondary.version})).profile;
  assert.equal(secondary.cref.result,'mismatch');
  assert.equal((await send(staff,'put',`${review}/${otherCoach.user.id}`,{...verify,version:secondary.version,certificates:[]})).status,422);
  const response=ok(await send(staff,'put',`${review}/${otherCoach.user.id}`,{...verify,version:secondary.version,certificates:[],crefReviewed:true}));
  assert.equal(response.profile.cref.method,'official_manual');
  assert.equal(response.profile.status,'verified');
  profile=ok(await send(coach,'put',base,{...ficha,registration:'012346-G',version:profile.version})).profile;
  assert.equal(profile.status,'draft');
  assert.equal((await send(coach,'get','/api/plans')).status,403);
  assert.deepEqual(ok(await send(athlete,'get',`${directory}?region=SP`)).coaches,[]);
});
