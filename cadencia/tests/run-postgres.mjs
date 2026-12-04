import { spawn } from 'node:child_process';
const child=spawn(process.execPath,['--test','tests/api.test.mjs','tests/v2-api.test.mjs','tests/v3-api.test.mjs','tests/v4-api.test.mjs','tests/v5-api.test.mjs','tests/v5-api.test.mjs'],{
  stdio:'inherit',env:{...process.env,CADENCIA_TEST_POSTGRES:'1'},
});
child.on('exit',code=>{process.exitCode=code??1;});
child.on('error',error=>{console.error(error.message);process.exitCode=1;});
