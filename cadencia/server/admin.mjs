// Emergency recovery requires operator access to DATABASE_URL on the server.
// No password is accepted on the command line and no password is printed.
import { createPool } from './database.mjs';
import { loadConfig } from './config.mjs';
import { emailAddress } from './security.mjs';
import { issuePasswordReset } from './password-recovery.mjs';

const [action,emailArg]=process.argv.slice(2);
if(action!=='reset-link'||!emailArg){
  console.error('Uso: node server/admin.mjs reset-link email@exemplo.com');process.exitCode=1;
}else{
  let pool;
  try{
    const config=loadConfig();pool=createPool(config);
    const email=emailAddress(emailArg);
    const {rows}=await pool.query('SELECT id FROM users WHERE email=$1 AND active=TRUE',[email]);
    if(!rows[0])throw Error('Conta não encontrada.');
    const link=await issuePasswordReset(pool,{origin:config.origin,userId:rows[0].id,deliveryMethod:'support_operator'});
    console.log('Link de uso único, válido por 1 hora. Entregue-o ao titular após verificar a identidade:');
    console.log(link);
  }catch(error){console.error(error.message);process.exitCode=1;}finally{await pool?.end();}
}
