// Emergency recovery requires operator access to DATABASE_URL on the server.
// No password is accepted on the command line and no password is printed.
import { createPool } from './database.mjs';
import { loadConfig } from './config.mjs';
import { emailAddress, randomToken, digest } from './security.mjs';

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
    const token=randomToken();
    await pool.query('INSERT INTO password_resets(token_hash,user_id,expires_at) VALUES($1,$2,$3)',[digest(token),rows[0].id,new Date(Date.now()+60*60*1000)]);
    console.log('Link de uso único, válido por 1 hora. Trate-o como uma senha e abra apenas no navegador do titular:');
    console.log(`${config.origin}/?reset=${token}`);
  }catch(error){console.error(error.message);process.exitCode=1;}finally{await pool?.end();}
}
