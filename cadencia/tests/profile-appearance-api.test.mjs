import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import {createMemoryPool} from './memory-database.mjs';
import {createApp} from '../server/app.mjs';
import {migrate} from '../server/database.mjs';
import {loadConfig} from '../server/config.mjs';

const ORIGIN='http://localhost:3000',PASSWORD='Profile-appearance-test-password!';
const PNG='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aG20AAAAASUVORK5CYII=';
async function database(){
  if(process.env.CADENCIA_TEST_POSTGRES!=='1'){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
  const connectionString=process.env.TEST_DATABASE_URL;assert.ok(connectionString);assert.notEqual(connectionString,process.env.DATABASE_URL);
  const schema=`appearance_${randomUUID().replaceAll('-','')}`,ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
  const control=new pg.Pool({connectionString,ssl,max:1});await control.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString,ssl,max:4,options:`-c search_path=${schema}`});
  return {pool,close:async()=>{await pool.end();try{await control.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await control.end();}}};
}
const send=(actor,method,path,body)=>actor.client[method](path).set('Origin',ORIGIN).set('X-CSRF-Token',actor.csrf||'').send(body);
const ok=response=>{assert.ok([200,201].includes(response.status),JSON.stringify(response.body));return response.body;};

test('foto e avatar no cadastro, alteração própria e visibilidade apenas entre contas vinculadas',async t=>{
  const db=await database();t.after(db.close);await migrate(db.pool);
  const app=await createApp({pool:db.pool,config:loadConfig({NODE_ENV:'test',APP_ORIGIN:ORIGIN})});
  const register=async(name,role,appearance)=>{const actor={client:request.agent(app)};const body=ok(await send(actor,'post','/api/auth/register',{name,email:`${name}@example.test`,password:PASSWORD,role,appearance}));if(role==='coach')await db.pool.query('UPDATE users SET professional_required=FALSE WHERE id=$1',[body.user.id]);
    actor.user=body.user;actor.csrf=body.csrfToken;return actor;};
  const coach=await register('coach-photo','coach',{kind:'photo',dataUrl:PNG});
  const athlete=await register('athlete-avatar','athlete',{kind:'avatar',avatar:'cyclist',color:'amber'});
  const stranger=await register('stranger-avatar','athlete');
  await t.test('cadastro e login preservam aparência, mas não expõem o perfil interno completo',async()=>{
    assert.equal(ok(await coach.client.get('/api/account/appearance')).appearance.dataUrl,PNG);
    assert.equal(ok(await athlete.client.get('/api/account/appearance')).appearance.avatar,'cyclist');
    assert.equal((await db.pool.query('SELECT profile FROM users WHERE id=$1',[coach.user.id])).rows[0].profile.appearance.kind,'photo');
    assert.equal(coach.user.profile,undefined);
    const fresh=request.agent(app),logged=ok(await fresh.post('/api/auth/login').set('Origin',ORIGIN).send({email:coach.user.email,password:PASSWORD}));
    assert.equal(logged.user.appearance.kind,'photo');
    assert.equal(ok(await fresh.get('/api/session')).user.appearance.dataUrl,PNG);
  });
  await t.test('aparência é opcional; URLs, SVG e conteúdo inválido bloqueiam a criação',async()=>{
    assert.equal(ok(await stranger.client.get('/api/account/appearance')).appearance.avatar,'initials');
    const invalid=await send({client:request.agent(app)},'post','/api/auth/register',{name:'invalid',email:'invalid@example.test',password:PASSWORD,role:'athlete',appearance:{kind:'photo',dataUrl:'data:image/svg+xml;base64,PHN2Zz4='}});
    assert.equal(invalid.status,422);
    assert.equal((await db.pool.query("SELECT id FROM users WHERE email='invalid@example.test'")).rowCount,0);
  });
  await t.test('somente o titular altera a foto, com CSRF e preservação das preferências',async()=>{
    await send(athlete,'put','/api/profile',{notes:'Preservar disponibilidade',availability:{run:[1],bike:[2],strength:[3]}});
    const next={kind:'avatar',avatar:'swimmer',color:'blue'};
    const missing=await athlete.client.put('/api/account/appearance').set('Origin',ORIGIN).send({appearance:next});assert.equal(missing.status,403);
    const anonymous=await request(app).put('/api/account/appearance').set('Origin',ORIGIN).send({appearance:next});assert.equal(anonymous.status,401);
    ok(await send(athlete,'put','/api/account/appearance',{appearance:next,athleteId:stranger.user.id}));
    const own=ok(await athlete.client.get('/api/profile')).profile;
    assert.equal(own.appearance.avatar,'swimmer');assert.equal(own.notes,'Preservar disponibilidade');assert.deepEqual(own.availability.strength,[3]);
    assert.equal(ok(await stranger.client.get('/api/account/appearance')).appearance.avatar,'initials');
    assert.equal((await send(athlete,'put','/api/account/appearance',{appearance:{kind:'photo',dataUrl:'https://external.test/pic'}})).status,422);
    assert.equal(ok(await athlete.client.get('/api/account/appearance')).appearance.avatar,'swimmer');
  });
  await t.test('treinador só recebe a aparência dos atletas vinculados e atleta vê seu treinador',async()=>{
    assert.deepEqual(ok(await coach.client.get('/api/athletes')).athletes,[]);
    assert.equal((await coach.client.get(`/api/athletes/${athlete.user.id}/profile`)).status,404);
    await db.pool.query('UPDATE users SET email_verified_at=CURRENT_TIMESTAMP WHERE id=$1',[athlete.user.id]);
    const code=ok(await send(coach,'post','/api/connections/codes',{email:athlete.user.email,name:athlete.user.name}));
    const linked=ok(await send(athlete,'post','/api/connections/redeem',{code:code.code}));assert.equal(linked.user.appearance.avatar,'swimmer');
    const people=ok(await coach.client.get('/api/athletes')).athletes;
    assert.equal(people.length,1);assert.equal(people[0].id,athlete.user.id);assert.equal(people[0].appearance.avatar,'swimmer');assert.equal(people[0].profile,undefined);
    const connection=ok(await athlete.client.get('/api/connections'));assert.equal(connection.coach.appearance.dataUrl,PNG);
    assert.equal((await stranger.client.get(`/api/athletes/${athlete.user.id}/profile`)).status,404);
  });
});
