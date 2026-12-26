const fail=(status,message)=>Object.assign(Error(message),{status});
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

// Caller holds the athlete row lock. A new coach gets no consent from an
// earlier relationship or from an authorization flow still in progress.
export async function clearCoachSharing(client,athleteId) {
  await client.query('UPDATE athlete_readiness_sharing SET coach_id=NULL,version=version+1,updated_at=CURRENT_TIMESTAMP WHERE athlete_id=$1 AND coach_id IS NOT NULL',[athleteId]);
  await client.query('DELETE FROM device_oauth_states WHERE athlete_id=$1 AND share_with_coach=TRUE',[athleteId]);
  await client.query('UPDATE device_connections SET share_with_coach=FALSE WHERE athlete_id=$1 AND share_with_coach=TRUE',[athleteId]);
  await client.query("UPDATE activities SET source_private=TRUE WHERE athlete_id=$1 AND source_provider IN ('polar','garmin') AND source_private=FALSE",[athleteId]);
  await client.query('DELETE FROM intervals_oauth_states WHERE athlete_id=$1 AND share_with_coach=TRUE',[athleteId]);
  await client.query('UPDATE intervals_connections SET share_with_coach=FALSE WHERE athlete_id=$1 AND share_with_coach=TRUE',[athleteId]);
}

export function installAthleteConnections(app,{pool,authenticated,csrf,limit,asyncRoute,identity}) {
  app.delete('/api/connections/current',authenticated,csrf,limit('connection-end',15),asyncRoute(async(req,res)=>{
    if(req.user.role!=='athlete')throw fail(403,'Somente o atleta pode encerrar seu vínculo.');
    const coachId=req.body?.coachId;
    if(!uuid(coachId))throw fail(422,'Informe o treinador do vínculo a encerrar.');
    const client=await pool.connect();
    let athlete;
    try {
      await client.query('BEGIN');
      athlete=(await client.query("SELECT * FROM users WHERE id=$1 AND role='athlete' AND active=TRUE FOR UPDATE",[req.user.id])).rows[0];
      if(!athlete)throw fail(404,'Atleta não encontrado.');
      if(athlete.coach_id&&athlete.coach_id!==coachId.toLowerCase())throw fail(409,'O treinador do vínculo mudou. Atualize antes de continuar.');
      if(athlete.coach_id){
        const previous=athlete.coach_id;
        athlete=(await client.query("UPDATE users SET coach_id=NULL,coaching_preference='solo' WHERE id=$1 RETURNING *",[athlete.id])).rows[0];
        await clearCoachSharing(client,athlete.id);
        // Retire a prescrição atual e preserve as versões imutáveis já entregues.
        await client.query(`UPDATE plans SET published_document=NULL,published_version=NULL,published_loads=NULL,
          status='draft',version=version+1,updated_at=CURRENT_TIMESTAMP WHERE athlete_id=$1 AND coach_id=$2`,[athlete.id,previous]);
        await client.query('DELETE FROM connection_codes WHERE coach_id=$1 AND email=$2 AND used_at IS NULL',[previous,athlete.email]);
        await client.query("UPDATE coach_directory_requests SET status='cancelled',responded_at=CURRENT_TIMESTAMP WHERE coach_id=$1 AND athlete_id=$2 AND status='pending'",[previous,athlete.id]);
      }
      await client.query('COMMIT');
    } catch(error) {
      await client.query('ROLLBACK');
      throw error;
    } finally { client.release(); }
    res.json(identity(athlete,req.session.csrf_token));
  }));
}
