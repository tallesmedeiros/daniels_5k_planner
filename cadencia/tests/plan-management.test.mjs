import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import request from 'supertest';
import {createMemoryPool} from './memory-database.mjs';
import {migrate} from '../server/database.mjs';
import {createApp} from '../server/app.mjs';
import {loadConfig} from '../server/config.mjs';
import {hashPassword} from '../server/security.mjs';
import {renderPlanActions,renderDeletePlanDialog,createPlanManagementUI} from '../public/plan-management-ui.mjs';

const ORIGIN='http://localhost:3000',PASSWORD='Plan-management-tests-only!';
const real=process.env.CADENCIA_TEST_POSTGRES==='1';
async function database(){
  if(!real){const pool=createMemoryPool();return {pool,close:()=>pool.end()};}
  const connectionString=process.env.TEST_DATABASE_URL;
  assert.ok(connectionString);assert.notEqual(connectionString,process.env.DATABASE_URL);
  const schema='cadencia_delete_'+randomUUID().replaceAll('-','');
  const ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
  const control=new pg.Pool({connectionString,ssl,max:1});
  await control.query(`CREATE SCHEMA "${schema}"`);
  const pool=new pg.Pool({connectionString,ssl,max:6,options:'-c search_path='+schema});
  return {pool,close:async()=>{await pool.end();try{await control.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await control.end();}}};
}
const send=(actor,method,path,body={},csrf=actor.csrf)=>{
  let req=actor.client[method](path).set('Origin',ORIGIN);
  if(csrf)req=req.set('X-CSRF-Token',csrf);
  return req.send(body);
};
function expect(response,status=200){assert.equal(response.status,status,JSON.stringify(response.body));return response.body;}
function planDocument(){return {schema:1,name:'Plano a excluir',athlete:'Atleta',start:'2026-01-05',totalWeeks:2,frequency:3,mesocycles:[{id:randomUUID(),phase:'Base',weeks:2}],weekPhases:{},schedule:{1:[],2:[]},completed:false};}

test('exclusão de planejamentos preserva atividades e exige propriedade atual ('+(real?'PostgreSQL':'pg-mem')+')',async t=>{
  const db=await database();t.after(db.close);const {pool}=db;await migrate(pool);
  const config=loadConfig({NODE_ENV:'test',APP_ORIGIN:ORIGIN});
  const app=await createApp({pool,config});
  const hash=await hashPassword(PASSWORD);
  async function actor(name,role,coachId=null){
    const id=randomUUID(),email=name.toLowerCase().replaceAll(' ','-')+'@example.test';
    await pool.query('INSERT INTO users(id,name,email,password_hash,role,coach_id) VALUES($1,$2,$3,$4,$5,$6)',[id,name,email,hash,role,coachId]);
    const a={id,client:request.agent(app)};
    const login=expect(await send(a,'post','/api/auth/login',{email,password:PASSWORD}));a.csrf=login.csrfToken;return a;
  }
  const owner=await actor('Treinador exclusao','coach'),other=await actor('Outro treinador exclusao','coach');
  const athlete=await actor('Atleta exclusao','athlete',owner.id),solo=await actor('Independente exclusao','athlete');
  const anonymous={client:request.agent(app)};
  async function makePlan(who=owner,person=athlete){return expect(await send(who,'post','/api/plans',{athleteId:person.id,document:planDocument()}),201).plan;}
  const deletePlan=(who,plan,body={})=>send(who,'delete','/api/plans/'+plan.id,{version:plan.version,confirmDelete:true,...body});
  const count=async(table,id)=>(await pool.query(`SELECT COUNT(*) AS total FROM ${table} WHERE ${table==='plans'?'id':'plan_id'}=$1`,[id])).rows[0].total;
  let protectedPlan=await makePlan();
  await t.test('autenticação, CSRF, confirmação e controle de acesso',async()=>{
    expect(await deletePlan(anonymous,protectedPlan),401);
    expect(await deletePlan(other,protectedPlan),404);
    expect(await deletePlan(athlete,protectedPlan),403);
    expect(await send(owner,'delete','/api/plans/'+protectedPlan.id,{version:1,confirmDelete:true},null),403);
    expect(await owner.client.delete('/api/plans/'+protectedPlan.id).set('Origin','https://externo.test').set('X-CSRF-Token',owner.csrf).send({version:1,confirmDelete:true}),403);
    expect(await deletePlan(owner,protectedPlan,{confirmDelete:false}),422);
    expect(await deletePlan(owner,protectedPlan,{confirmDelete:'true'}),422);
    expect(await deletePlan(owner,protectedPlan,{version:'1'}),422);
    expect(await deletePlan(owner,{id:'invalid',version:1}),404);
    expect(await deletePlan(owner,protectedPlan,{version:protectedPlan.version+1}),409);
    assert.equal(Number(await count('plans',protectedPlan.id)),1);
  });
  await t.test('versão antiga não exclui alterações recentes',async()=>{
    const changed={...protectedPlan.document,name:'Nome atualizado'};
    const updated=expect(await send(owner,'put','/api/plans/'+protectedPlan.id,{version:protectedPlan.version,document:changed})).plan;
    expect(await deletePlan(owner,protectedPlan),409);protectedPlan=updated;
    assert.equal(expect(await owner.client.get('/api/plans/'+protectedPlan.id)).plan.document.name,'Nome atualizado');
  });
  await t.test('treinador anterior e atleta vinculado não excluem planos sem permissão',async()=>{
    await pool.query('UPDATE users SET coach_id=$1 WHERE id=$2',[other.id,athlete.id]);
    expect(await deletePlan(owner,protectedPlan),404);
    expect(await deletePlan(other,protectedPlan),404);
    await pool.query('UPDATE users SET coach_id=$1 WHERE id=$2',[owner.id,athlete.id]);
    const own=await makePlan(solo,solo);
    await pool.query('UPDATE users SET coach_id=$1 WHERE id=$2',[owner.id,solo.id]);
    expect(await deletePlan(solo,own),403);
    expect(await deletePlan(owner,own),404);
    await pool.query('UPDATE users SET coach_id=NULL WHERE id=$1',[solo.id]);
    expect(await deletePlan(solo,own));
  });
  const target=await makePlan(),untouched=await makePlan();
  const activityId=randomUUID(),executionId=randomUUID(),sessionId=randomUUID(),fitnessTestId=randomUUID();
  await pool.query('INSERT INTO fitness_tests(id,athlete_id,created_by,protocol_id,scheduled_on) VALUES($1,$2,$3,$4,$5)',[fitnessTestId,athlete.id,owner.id,'run-vdot-5k','2026-12-04']);
  await pool.query('INSERT INTO activities(id,athlete_id,recorded_by,updated_by,name,performed_on,sport,input,load,thresholds) VALUES($1,$2,$3,$3,$4,$5,$6,$7,$8,$9)',[activityId,athlete.id,owner.id,'Atividade preservada','2026-01-05','run',JSON.stringify({sport:'run',durationSeconds:1800,distanceMeters:5000}),JSON.stringify({points:50}),JSON.stringify({})]);
  for(const version of [1,2])await pool.query('INSERT INTO plan_publications(plan_id,version,document,prescriptions) VALUES($1,$2,$3,$4)',[target.id,version,JSON.stringify(target.document),JSON.stringify({})]);
  await pool.query('INSERT INTO session_executions(id,plan_id,publication_version,session_id,status,recorded_by,updated_by) VALUES($1,$2,1,$3,$4,$5,$5)',[executionId,target.id,sessionId,'completed',owner.id]);
  await pool.query('INSERT INTO execution_activities(execution_id,activity_id) VALUES($1,$2)',[executionId,activityId]);
  await pool.query('INSERT INTO activity_assignments(activity_id,plan_id,session_id) VALUES($1,$2,$3)',[activityId,target.id,sessionId]);
  await pool.query('INSERT INTO session_comments(id,plan_id,publication_version,session_id,author_id,author_name,author_role,body) VALUES($1,$2,1,$3,$4,$5,$6,$7)',[randomUUID(),target.id,sessionId,athlete.id,'Atleta','athlete','Concluído com sucesso.']);
  await pool.query('INSERT INTO automatic_activity_matches(activity_id,plan_id,publication_version,session_id) VALUES($1,$2,2,$3)',[activityId,target.id,sessionId]);
  await pool.query('INSERT INTO session_analyses(plan_id,publication_version,session_id,result) VALUES($1,1,$2,$3)',[target.id,sessionId,JSON.stringify({score:80})]);
  await t.test('falha em dependência preserva todo o histórico pela transação',{skip:!real?'Rollback e locks precisam de PostgreSQL real.':false},async()=>{
    await pool.query('CREATE TABLE deletion_guard(plan_id TEXT REFERENCES plans(id))');
    await pool.query('INSERT INTO deletion_guard(plan_id) VALUES($1)',[target.id]);
    expect(await deletePlan(owner,target),409);
    for(const table of ['plans','session_executions','session_comments','session_analyses','automatic_activity_matches','activity_assignments'])assert.equal(Number(await count(table,target.id)),1,table);
    assert.equal(Number(await count('plan_publications',target.id)),2);
    assert.equal((await pool.query('SELECT * FROM execution_activities WHERE execution_id=$1',[executionId])).rowCount,1);
    await pool.query('DROP TABLE deletion_guard');
  });
  await t.test('remove todas as publicações e dependências, conservando atividades e demais planos',async()=>{
    const result=expect(await deletePlan(owner,target));assert.equal(result.deletedPlanId,target.id);
    for(const table of ['plans','plan_publications','session_executions','session_comments','session_analyses','automatic_activity_matches','activity_assignments'])assert.equal(Number(await count(table,target.id)),0,table);
    assert.equal((await pool.query('SELECT * FROM execution_activities WHERE execution_id=$1',[executionId])).rowCount,0);
    const activity=(await pool.query('SELECT * FROM activities WHERE id=$1',[activityId])).rows[0];assert.equal(activity.load.points,50);assert.equal(activity.input.distanceMeters,5000);assert.equal(activity.deleted_at,null);
    assert.equal(Number(await count('plans',untouched.id)),1);
    assert.equal((await pool.query('SELECT id FROM fitness_tests WHERE id=$1',[fitnessTestId])).rowCount,1,'O agendamento de aptidão é independente do plano.');
    assert.equal(expect(await athlete.client.get('/api/athletes/'+athlete.id+'/fitness-tests')).tests.some(item=>item.id===fitnessTestId),true);
    expect(await owner.client.get('/api/plans/'+target.id),404);
    expect(await athlete.client.get('/api/plans/'+target.id),404);
    expect(await owner.client.get('/api/plans/'+target.id+'/execution'),404);
    expect(await deletePlan(owner,target),404);
    assert.equal(expect(await owner.client.get('/api/plans')).plans.some(p=>p.id===target.id),false);
  });
  await t.test('duas exclusões concorrentes não removem outro plano',{skip:!real?'Exclusão concorrente precisa de PostgreSQL real.':false},async()=>{
    const plan=await makePlan();
    const results=await Promise.all([deletePlan(owner,plan),deletePlan(owner,plan)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,404]);
    assert.equal(Number(await count('plans',untouched.id)),1);
  });
});

test('ações são explícitas somente para planejamentos editáveis e escapam nomes',()=>{
  const plan={id:'id" data-bad="1',name:'<script>alert(1)</script>',canEdit:true};
  const html=renderPlanActions(plan);assert.match(html,/Editar planejamento/);assert.match(html,/Excluir planejamento/);
  assert.doesNotMatch(html,/<script>|data-bad="1/);assert.equal(renderPlanActions({...plan,canEdit:false}),'');
  assert.equal(renderPlanActions({id:'x'}),'');
  const dialog=renderDeletePlanDialog({...plan,athleteName:'<img src=x>'});
  assert.match(dialog,/ação é permanente/);assert.match(dialog,/comentários por sessão/);assert.match(dialog,/atividades realizadas e suas cargas permanecem/);assert.match(dialog,/name="confirmDelete" required/);assert.doesNotMatch(dialog,/<script>|<img/);
});

test('confirmação envia a versão exibida, evita duplicação e permite corrigir falhas',async()=>{
  let submit,checked=false,closed=0,deleted=0,calls=0,resolve;const error={};
  const form={elements:{namedItem:()=>({checked})},addEventListener:(_,fn)=>{submit=fn;}};
  const dialog={querySelector:s=>s==='#delete-plan-form'?form:error,setAttribute(){},removeAttribute(){}};
  const api=async(_path,options)=>{calls++;assert.equal(options.method,'DELETE');assert.deepEqual(options.body,{version:7,confirmDelete:true});if(calls===1)throw Error('O plano foi alterado.');return new Promise(r=>{resolve=r;});};
  const ui=createPlanManagementUI({api,getDialog:()=>dialog,openDialog(){},closeDialog(){closed++;},toast(){},onDeleted:async id=>{assert.equal(id,'abc');deleted++;}});
  assert.equal(ui.openDelete({canEdit:false}),false);
  assert.equal(ui.openDelete({id:'abc',version:7,canEdit:true}),true);
  const event={preventDefault(){}};
  await submit(event);assert.equal(calls,0);assert.match(error.textContent,/Confirme/);
  checked=true;await submit(event);assert.equal(calls,1);assert.equal(closed,0);assert.equal(dialog.inert,false);assert.match(error.textContent,/alterado/);
  const pending=submit(event);await submit(event);assert.equal(calls,2);assert.equal(dialog.inert,true);
  resolve({ok:true});await pending;assert.equal(closed,1);assert.equal(deleted,1);assert.equal(dialog.inert,false);
});
