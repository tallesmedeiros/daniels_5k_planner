/** Trusted provenance lives in columns written only by the integration worker. */
export const PRIVATE_ACTIVITY_NOTICE='Dados de integrações privadas e seus indicadores são exibidos somente ao próprio atleta. Este painel considera apenas os registros compartilháveis.';
export const isImportedActivity=row=>['strava','polar','garmin'].includes(row?.source_provider);
export const isPrivateActivity=row=>row?.source_provider==='strava'||(isImportedActivity(row)&&row.source_private===true);
export const canReadActivity=(user,row)=>!!row&&(!isPrivateActivity(row)||user?.id===row.athlete_id);
export function activitySource(row){
  const sourceProvider=isImportedActivity(row)?row.source_provider:null;
  const externalId=sourceProvider&&typeof row.external_id==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(row.external_id)?row.external_id:null;
  return {sourceProvider,sourcePrivate:isPrivateActivity(row),externalId,externalUrl:sourceProvider==='strava'&&externalId&&/^\d+$/.test(externalId)?`https://www.strava.com/activities/${externalId}`:null,canEdit:!sourceProvider};
}

/** The caller owns the transaction. Purge measurements and derived snapshots,
 * keeping athlete-authored feedback and the published prescription intact. */
export async function purgeImportedActivity(client,activityId,{eventTime=0,forgetMapping=false,version}={}){
  // Every association writer locks the activity before its execution. Discover
  // links only after that lock so a concurrent new link cannot escape the purge.
  const row=(await client.query('SELECT * FROM activities WHERE id=$1 FOR UPDATE',[activityId])).rows[0];
  if(!isImportedActivity(row))return {deleted:false,keys:[]};
  if(version!==undefined&&row.version!==version)throw Object.assign(Error('A atividade foi alterada. Atualize antes de excluir.'),{status:409});
  const executions=(await client.query('SELECT se.id,se.plan_id,se.publication_version,se.session_id FROM session_executions se JOIN execution_activities ea ON ea.execution_id=se.id WHERE ea.activity_id=$1 ORDER BY se.id',[activityId])).rows;
  for(const execution of executions)await client.query('SELECT id FROM session_executions WHERE id=$1 FOR UPDATE',[execution.id]);
  const matches=(await client.query('SELECT plan_id,publication_version,session_id FROM automatic_activity_matches WHERE activity_id=$1',[activityId])).rows;
  const keys=[...executions,...matches];
  // Canonical analysis writes hold the plan lock before reading measurements.
  // Share that lock so an in-flight recomputation cannot restore a purged result.
  for(const planId of [...new Set(keys.map(key=>key.plan_id))].sort())await client.query('SELECT id FROM plans WHERE id=$1 FOR UPDATE',[planId]);
  await client.query('DELETE FROM execution_activities WHERE activity_id=$1',[activityId]);
  await client.query('DELETE FROM automatic_activity_matches WHERE activity_id=$1',[activityId]);
  await client.query('DELETE FROM activity_assignments WHERE activity_id=$1',[activityId]);
  for(const execution of executions)await client.query('UPDATE session_executions SET version=version+1,updated_at=$1 WHERE id=$2',[new Date(),execution.id]);
  for(const key of keys)await client.query('DELETE FROM session_analyses WHERE plan_id=$1 AND publication_version=$2 AND session_id=$3',[key.plan_id,key.publication_version,key.session_id]);
  if(row.source_provider==='strava'){
    if(forgetMapping)await client.query('DELETE FROM strava_imports WHERE activity_id=$1',[activityId]);
    else await client.query('UPDATE strava_imports SET activity_id=NULL,deleted=TRUE,last_event_time=$1 WHERE activity_id=$2',[eventTime,activityId]);
  }else{
    if(forgetMapping)await client.query('DELETE FROM device_imports WHERE activity_id=$1',[activityId]);
    else await client.query("UPDATE device_imports SET activity_id=NULL,status='deleted',reason=$1 WHERE activity_id=$2",['Excluída localmente pelo atleta.',activityId]);
  }
  await client.query('DELETE FROM activities WHERE id=$1',[activityId]);
  return {deleted:true,keys};
}

// Compatibility name used by the Strava worker.
export const purgePrivateActivity=purgeImportedActivity;
