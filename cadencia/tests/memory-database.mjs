import { newDb } from 'pg-mem';

// PostgreSQL names this v1 unnamed table CHECK users_check. pg-mem chooses a
// different name. Assign the real name while creating the emulator schema;
// the constraint expression and all subsequent migrations are unchanged.
export function createMemoryPool() {
  const memory=newDb();
  const adapter=memory.adapters.createPg();
  const pool=new adapter.Pool();
  const patched=new WeakSet();
  const patch=client=>{
    if(patched.has(client))return client;
    patched.add(client);
    const query=client.query.bind(client);
    client.query=async(sql,...args)=>{
      let statement=sql;
      // Advisory locks are exercised in the real PostgreSQL startup suite.
      if(typeof statement==='string'&&/^SELECT pg_advisory_(lock|unlock)\(/.test(statement))return {rows:[{}],rowCount:1};
      if(typeof statement==='string'&&statement.includes('CREATE TABLE users ('))statement=statement.replace("CHECK ((role = 'coach' AND coach_id IS NULL) OR (role = 'athlete' AND coach_id IS NOT NULL))", "CONSTRAINT users_check CHECK ((role = 'coach' AND coach_id IS NULL) OR (role = 'athlete' AND coach_id IS NOT NULL))");
      if(typeof statement==='string'&&statement.includes('CREATE TABLE assessments ('))statement=statement.replace("metric TEXT NOT NULL CHECK", "metric TEXT NOT NULL CONSTRAINT assessments_metric_check CHECK");
      if(typeof statement==='string'&&statement.includes('CREATE TABLE activities ('))statement=statement.replace("sport TEXT NOT NULL CHECK", "sport TEXT NOT NULL CONSTRAINT activities_sport_check CHECK");
      const result=await query(statement,...args);
      // pg-mem emits DATE at UTC midnight; pg emits it at local midnight.
      // Match the actual driver's civil-date semantics without changing rows in storage.
      if(result?.rows)result.rows=result.rows.map(row=>{
        const copy={...row};
        for(const key of ['assessed_at','performed_on','scheduled_on','checked_on'])if(row[key] instanceof Date)copy[key]=new Date(row[key].getUTCFullYear(),row[key].getUTCMonth(),row[key].getUTCDate());
        return copy;
      });
      return result;
    };
    return client;
  };
  patch(pool);
  const connect=pool.connect.bind(pool);
  pool.connect=async(...args)=>patch(await connect(...args));
  return pool;
}

export function withQueryOverride(pool,override) {
  return {connect:async()=>{
    const client=await pool.connect();
    return {
      query:(sql,...args)=>override(sql,args)??client.query(sql,...args),
      release:error=>client.release(error),
    };
  }};
}
