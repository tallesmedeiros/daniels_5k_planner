import test from 'node:test';
import assert from 'node:assert/strict';
import {sortSessions,enduranceCount,applyCombination,removeScheduledSession,moveScheduledSession,dissolveCombination} from '../public/schedule.mjs';

const slots=()=>[{id:'bike',day:2,sport:'bike',time:'07:00'}, {id:'run',day:2,sport:'run',time:'08:00'}, {id:'strength',day:2,sport:'strength',time:'18:00'}, {id:'run2',day:4,sport:'run'}];
const combined=()=>applyCombination(slots(),{id:'brick',name:'Bike + corrida',stages:[{id:'bike',transitionMinutes:0},{id:'run',transitionMinutes:3}]});

test('combinado preserva ids, modalidades e carga independente',()=>{
 const base=slots(), result=applyCombination(base,{id:'brick',name:'  Duathlon  ',stages:[{id:'bike',transitionMinutes:5},{id:'run',transitionMinutes:2}]});
 assert.equal(result.length,base.length);assert.equal(enduranceCount(result),3);assert.ok(!base[0].combination);
 assert.deepEqual(result[0].combination,{id:'brick',name:'Duathlon',order:1,transitionMinutes:0});
 assert.equal(result[1].combination.transitionMinutes,2);
});
test('ordenar mantém etapas contíguas mesmo quando outros horários se intercalam',()=>{
 const result=combined();result[2].time='07:30';
 assert.deepEqual(sortSessions([result[2],result[1],result[3],result[0]]).map(s=>s.id),['bike','run','strength','run2']);
 assert.equal(result[2].id,'strength');
});
test('mover etapa move combinado completo sem alterar sessões independentes',()=>{
 const base=combined(), result=moveScheduledSession(base,'run',6);
 assert.equal(result[0].day,6);assert.equal(result[1].day,6);assert.equal(result[2].day,2);assert.equal(base[0].day,2);
});
test('remover uma de duas etapas desfaz vínculo restante sem remover outro treino',()=>{
 const result=removeScheduledSession(combined(),'bike');
 assert.equal(result.length,3);assert.ok(!result.find(s=>s.id==='run').combination);
});
test('remover primeira etapa de três renumera e zera transição inicial',()=>{
 const base=applyCombination(slots(),{id:'brick',name:'Combinado',stages:[{id:'bike',transitionMinutes:0},{id:'run',transitionMinutes:3},{id:'strength',transitionMinutes:5}]});
 const result=removeScheduledSession(base,'bike');
 assert.equal(result[0].combination.order,1);assert.equal(result[0].combination.transitionMinutes,0);assert.equal(result[1].combination.order,2);
});
test('editar combinado pode soltar etapas sem alterar outros dados',()=>{
 const base=combined(), result=dissolveCombination(base,'brick');
 assert.ok(result.every(s=>!s.combination));assert.deepEqual(result,slots());assert.ok(base[0].combination);
});
test('recusa etapas em dias distintos, repetidas ou apropriadas de outro combinado',()=>{
 assert.throws(()=>applyCombination(slots(),{id:'x',name:'x',stages:[{id:'bike',transitionMinutes:0},{id:'run2',transitionMinutes:2}]}),/mesmo dia/);
 assert.throws(()=>applyCombination(slots(),{id:'x',name:'x',stages:[{id:'bike',transitionMinutes:0},{id:'bike',transitionMinutes:2}]}),/única/);
 assert.throws(()=>applyCombination(combined(),{id:'other',name:'x',stages:[{id:'bike',transitionMinutes:0},{id:'strength',transitionMinutes:2}]}),/atual/);
});
