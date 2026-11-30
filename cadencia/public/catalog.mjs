/** Editorial grouping; labels are transparent heuristics, never athlete clearance. */
export const SESSION_TYPES=Object.freeze({easy:'Leves',long:'Longos',tempo:'Tempo run / limiar',interval:'Intervalados',fartlek:'Fartleks',repetition:'Velocidade / repetições'});
export const LEVELS=Object.freeze({beginner:'Iniciante',intermediate:'Intermediário',advanced:'Avançado'});
const finite=v=>typeof v==='number'&&Number.isFinite(v);
function workload(template){
  let minutes=0,km=0,qualityKm=0,reps=0;
  const zones=new Set(template.main_zones??[]);
  for(const segment of template.main??[]){
    if(segment.kind==='interval'){
      const count=finite(segment.reps)?segment.reps:0;reps+=count;zones.add(segment.work_zone);
      if(finite(segment.work_distance_m)){
        const workKm=count*segment.work_distance_m/1000;km+=workKm;
        if(['T','I','R'].includes(segment.work_zone))qualityKm+=workKm;
      }
      if(finite(segment.work_duration_min))minutes+=count*segment.work_duration_min;
      if(finite(segment.recovery_distance_m))km+=count*segment.recovery_distance_m/1000;
      if(finite(segment.recovery_duration_min))minutes+=count*segment.recovery_duration_min;
    }else{
      if(finite(segment.distance_km)){km+=segment.distance_km;if(['T','I','R'].includes(segment.zone))qualityKm+=segment.distance_km;}
      if(finite(segment.duration_min))minutes+=segment.duration_min;
      zones.add(segment.zone);
    }
  }
  for(const block of template.blocks??template.custom?.blocks??[]){
    if(block.stage!=='main')continue;
    const count=block.kind==='interval'?(block.reps||1):1;
    reps+=block.kind==='interval'?count:0;zones.add(block.intensity?.zone);
    if(block.work?.unit==='min')minutes+=block.work.value*count;
    else {
      const distance=block.work?.unit==='m'?block.work.value*count/1000:block.work?.unit==='km'?block.work.value*count:0;
      km+=distance;
      if(['T','I','R'].includes(block.intensity?.zone))qualityKm+=distance;
    }
    if(block.kind==='interval'){
      const recoveries=block.lastRecovery===true?count:Math.max(0,count-1);
      if(block.recovery?.unit==='min')minutes+=block.recovery.value*recoveries;
      else if(block.recovery?.unit==='m')km+=block.recovery.value*recoveries/1000;
      else if(block.recovery?.unit==='km')km+=block.recovery.value*recoveries;
    }
  }
  return {minutes,km,qualityKm,reps,zones};
}
export function classifyTemplate(template){
  const t=template??{},w=workload(t);
  const text=[t.name,t.code,t.description,...(t.tags??[])].filter(v=>typeof v==='string').join(' ').toLowerCase();
  let type;
  if(Object.hasOwn(SESSION_TYPES,t.type))type=t.type;
  else if(/fartlek|alternad|alternat|surge/.test(text)||(w.zones.size>=2&&(t.main?.length??0)>=3))type='fartlek';
  else if(/\blong\b|longão|longao|long run/.test(text))type='long';
  else if(w.zones.has('R')||t.phase==='Repetition')type='repetition';
  else if(w.zones.has('I')||t.phase==='Interval')type='interval';
  else if(w.zones.has('T')||t.phase==='Threshold'||/tempo|limiar|threshold/.test(text))type='tempo';
  else if(w.reps>1)type='interval';
  else type='easy';
  let levels,rationale,classificationSource='heuristic-v1';
  if(Array.isArray(t.levels)&&t.levels.length&&t.levels.every(k=>Object.hasOwn(LEVELS,k))){
    levels=[...new Set(t.levels)];rationale=typeof t.rationale==='string'?t.rationale:'Classificação definida pelo autor da sessão.';classificationSource=t.classificationSource||'author';
  }else if(type==='easy'&&w.minutes<=50&&w.km<=8){
    levels=['beginner','intermediate','advanced'];rationale='Sessão leve com parte principal até 50 min e até 8 km quando essas medidas estão prescritas.';
  }else if(type==='long'&&w.minutes<=60&&w.km<=10){
    levels=['beginner','intermediate','advanced'];rationale='Longo de menor extensão na biblioteca; requer adaptação ao histórico do atleta.';
  }else if(w.qualityKm>=8||w.km>=18||w.minutes>=90||w.reps>=16){
    levels=['advanced'];rationale='Volume principal elevado: pelo menos 8 km de qualidade, 18 km totais, 90 min ou 16 repetições.';
  }else{
    levels=['intermediate','advanced'];rationale='Sessão de qualidade ou maior duração: a seleção inicial pressupõe experiência prévia de treinamento.';
  }
  return {type,levels,rationale,classificationSource};
}
export function decorateCatalog(sessions){
  if(!Array.isArray(sessions))throw new TypeError('A biblioteca deve ser uma lista de sessões.');
  return sessions.map(t=>({...t,...classifyTemplate(t)}));
}
