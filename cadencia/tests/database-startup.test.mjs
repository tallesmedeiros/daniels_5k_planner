import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import test from 'node:test';
import pg from 'pg';
import {bootstrapAdmin,migrate} from '../server/database.mjs';

test('duas instâncias no PostgreSQL migram e criam o treinador inicial com segurança',{
  skip:process.env.CADENCIA_TEST_POSTGRES!=='1',
},async t=>{
  const connectionString=process.env.TEST_DATABASE_URL;
  assert.ok(connectionString);
  assert.notEqual(connectionString,process.env.DATABASE_URL);
  const schema='startup_'+randomUUID().replaceAll('-','');
  const ssl=process.env.TEST_DATABASE_SSL==='require'?{rejectUnauthorized:true}:false;
  const control=new pg.Pool({connectionString,ssl,max:1});
  await control.query(`CREATE SCHEMA "${schema}"`);
  const pools=Array.from({length:2},()=>new pg.Pool({connectionString,ssl,max:1,options:`-c search_path=${schema}`}));
  t.after(async()=>{
    await Promise.all(pools.map(pool=>pool.end()));
    try{await control.query(`DROP SCHEMA "${schema}" CASCADE`);}finally{await control.end();}
  });
  await Promise.all(pools.map(migrate));
  const ledger=await pools[0].query('SELECT name FROM schema_migrations ORDER BY name');
  assert.ok(ledger.rows.some(row=>row.name==='013_plan_library_batches.sql'));
  assert.equal(ledger.rows.length,new Set(ledger.rows.map(row=>row.name)).size);
  const config={adminEmail:'initial@example.test',adminName:'Treinador inicial',adminPassword:'Senha-exclusiva-teste-local!'};
  const results=await Promise.all(pools.map(pool=>bootstrapAdmin(pool,config)));
  assert.deepEqual(results.sort(),[false,true]);
  assert.deepEqual((await pools[0].query('SELECT email FROM users')).rows,[{email:config.adminEmail}]);
});
