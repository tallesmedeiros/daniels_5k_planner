import pg from 'pg';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { emailAddress, personName, hashPassword } from './security.mjs';
import { loadConfig } from './config.mjs';

export function createPool(config) {
  if (!config.databaseUrl) throw Error('Configure DATABASE_URL para o PostgreSQL.');
  return new pg.Pool({connectionString:config.databaseUrl, max:10, connectionTimeoutMillis:10000,
    ssl:config.databaseSsl === 'require' ? {rejectUnauthorized:true} : false});
}
export async function migrate(pool) {
  const directory = fileURLToPath(new URL('../migrations/', import.meta.url));
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP)');
  for (const name of (await readdir(directory)).filter(n => /^\d+.*\.sql$/.test(n)).sort()) {
    const found = await pool.query('SELECT name FROM schema_migrations WHERE name = $1', [name]);
    if (found.rowCount) continue;
    const sql = await readFile(resolve(directory, name), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations(name) VALUES ($1)', [name]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
  }
}
export async function bootstrapAdmin(pool, config) {
  const found = await pool.query('SELECT id FROM users LIMIT 1');
  if (found.rowCount) return false;
  if (!config.adminEmail || !config.adminPassword) throw Error('Banco vazio: configure ADMIN_EMAIL e ADMIN_PASSWORD para criar o treinador inicial.');
  const email = emailAddress(config.adminEmail);
  const name = personName(config.adminName || 'Treinador');
  const passwordHash = await hashPassword(config.adminPassword);
  await pool.query('INSERT INTO users(id,email,name,password_hash,role) VALUES ($1,$2,$3,$4,$5)', [randomUUID(),email,name,passwordHash,'coach']);
  return true;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const pool = createPool(loadConfig());
  try { await migrate(pool); console.log('Migrações concluídas.'); }
  catch { console.error('Falha nas migrações. Verifique conexão e permissões do PostgreSQL.'); process.exitCode = 1; }
  finally { await pool.end(); }
}
