import { createApp } from './app.mjs';
import { intervalsConfigProblem } from './intervals-client.mjs';
import { createPool, migrate, bootstrapAdmin } from './database.mjs';
import { loadConfig } from './config.mjs';

let pool,server,cleanup,stravaSync,deviceSync,intervalsJobs;
try {
  const config=loadConfig();
  pool=createPool(config);
  await migrate(pool);
  const created=await bootstrapAdmin(pool,config);
  if(created)console.log('Treinador inicial criado. Remova ADMIN_PASSWORD das variáveis de ambiente após confirmar o acesso.');
  const app=await createApp({pool,config});
  stravaSync=app.locals.stravaSync;
  stravaSync?.start();
  deviceSync=app.locals.deviceSync;
  deviceSync?.start();
  intervalsJobs=app.locals.intervalsJobs;
  // Visible to whoever runs the server; names only the missing setting, never a value.
  const intervalsProblem=config.intervals?.enabled?intervalsConfigProblem(config):null;
  if(intervalsProblem)console.warn('intervals.icu desativado: '+intervalsProblem);
  else if(config.intervals?.enabled&&!config.intervals.webhookSecret)console.warn('intervals.icu: INTERVALS_WEBHOOK_SECRET ausente; a atualização depende do polling diário.');
  if(config.intervals?.syncEnabled!==false)intervalsJobs?.start();
  server=app.listen(config.port,'0.0.0.0',()=>console.log(`Cadencia disponível na porta ${config.port}.`));
  // Expired authentication material is regularly removed; live plans are never touched.
  cleanup=setInterval(async()=>{
    try{
      await pool.query('DELETE FROM sessions WHERE expires_at<$1',[new Date()]);
      await pool.query('DELETE FROM rate_limits WHERE expires_at<$1',[new Date()]);
      await pool.query('DELETE FROM invitations WHERE expires_at<$1',[new Date()]);
      await pool.query('DELETE FROM connection_codes WHERE expires_at<$1',[new Date()]);
      await pool.query('DELETE FROM password_resets WHERE expires_at<$1',[new Date()]);
      await pool.query('DELETE FROM email_verifications WHERE expires_at<$1',[new Date()]);
    }catch{console.error('Não foi possível limpar registros de autenticação expirados.');}
  },60*60*1000);
  cleanup.unref();
} catch(error) {
  console.error('Não foi possível iniciar o Cadencia:',error.message);
  await pool?.end();process.exitCode=1;
}
async function shutdown(){clearInterval(cleanup);if(server)await new Promise(resolve=>server.close(resolve));await Promise.all([stravaSync?.stop(),deviceSync?.stop(),intervalsJobs?.stop()]);await pool?.end();process.exit(0);}
process.once('SIGTERM',shutdown);process.once('SIGINT',shutdown);
