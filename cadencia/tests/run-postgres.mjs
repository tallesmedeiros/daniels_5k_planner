import { spawn } from 'node:child_process';
const suites=['api','intervals-api','runner-profile-api','v2-api','v3-api','v4-api','v5-api','strava-auth','strava-sync','strava-privacy','strava-integration','device-integrations','device-flow','device-sync','import-policy','plan-management','profile-appearance-api','fitness-workflow','week-planner-api','readiness-api','realized-calendar','plan-library-api','coach-professionals','training-zones','database-startup','athlete-connections','mailbox-api'];
const child=spawn(process.execPath,['--test',...suites.map(name=>`tests/${name}.test.mjs`)],{
  stdio:'inherit',env:{...process.env,CADENCIA_TEST_POSTGRES:'1'},
});
child.on('exit',code=>{process.exitCode=code??1;});
child.on('error',error=>{console.error(error.message);process.exitCode=1;});
