const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const fail=(status,message)=>Object.assign(Error(message),{status});

/** Delete a prescription and its dependent records, never the athlete's activities. */
export function installPlanManagement(app,{pool,authenticated,planner,csrf,asyncRoute}) {
  app.delete('/api/plans/:id',authenticated,planner,csrf,asyncRoute(async(req,res)=>{
    if(!UUID.test(req.params.id||''))throw fail(404,'Planejamento não encontrado.');
    if(req.body?.confirmDelete!==true)throw fail(422,'Confirme a exclusão permanente do planejamento e de seu histórico.');
    if(!Number.isSafeInteger(req.body?.version)||req.body.version<1)throw fail(422,'Informe a versão do planejamento.');
    const client=await pool.connect();
    try {
      await client.query('BEGIN');
      // The ownership check is repeated under the lock, including the athlete's
      // current relationship. A former coach cannot delete a previous plan.
      const {rows}=await client.query('SELECT p.id,p.version FROM plans p JOIN users u ON u.id=p.athlete_id WHERE p.id=$1 AND p.coach_id=$2 AND (u.coach_id=$2 OR (u.id=$2 AND u.coach_id IS NULL)) FOR UPDATE',[req.params.id,req.user.id]);
      const plan=rows[0];
      if(!plan)throw fail(404,'Planejamento não encontrado.');
      if(plan.version!==req.body.version)throw fail(409,'O planejamento foi alterado em outro acesso. Atualize a lista e revise antes de excluir.');
      // Block new references to old publications while dependent records are
      // removed. PostgreSQL foreign keys remain the final consistency guard.
      await client.query('SELECT version FROM plan_publications WHERE plan_id=$1 FOR UPDATE',[plan.id]);
      await client.query('DELETE FROM execution_activities WHERE execution_id IN (SELECT id FROM session_executions WHERE plan_id=$1)',[plan.id]);
      for(const table of ['activity_assignments','automatic_activity_matches','session_analyses','session_comments','session_executions','plan_publications']) {
        // Table names are a fixed application list, never request parameters.
        await client.query(`DELETE FROM ${table} WHERE plan_id=$1`,[plan.id]);
      }
      await client.query('DELETE FROM plans WHERE id=$1',[plan.id]);
      await client.query('COMMIT');
      res.json({ok:true,deletedPlanId:plan.id});
    } catch(error) {
      await client.query('ROLLBACK');
      if(['40P01','40001','23503'].includes(error.code))throw fail(409,'Há outra atualização neste planejamento. Atualize a lista e tente excluir novamente.');
      throw error;
    } finally {client.release();}
  }));
}
