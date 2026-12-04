import test from 'node:test';
import assert from 'node:assert/strict';
import {mapPolarExercise,polarCategory} from '../server/polar-mapping.mjs';
const detail={id:'aQlC83',polar_user:'https://www.polaraccesslink.com/v3/users/475',device:'Polar Vantage V3',device_id:'ABC100',start_time:'2026-12-04T00:30:00',start_time_utc_offset:180,duration:'PT30M',distance:6000,heart_rate:{average:150},detailed_sport_info:'RUNNING'};
test('Polar classifica modalidades e dispositivos sem misturar indoor e outdoor',()=>{
 const cases={RUNNING:'run',TRAIL_RUNNING:'run',TREADMILL_RUNNING:'run_indoor',CYCLING:'bike',ROAD_BIKING:'bike',GRAVEL:'bike',INDOOR_CYCLING:'bike_indoor',SPINNING:'bike_indoor',STRENGTH_TRAINING:'strength',SWIMMING:'swim',OTHER_INDOOR:'other',WATER_RUNNING:'other',UNKNOWN:'unknown'};
 for(const [kind,category] of Object.entries(cases))assert.equal(polarCategory({detailed_sport_info:kind}),category,kind);
 assert.equal(polarCategory({}),'unknown');const mapped=mapPolarExercise(detail);assert.equal(mapped.deviceId,'ABC100');assert.equal(mapped.input.source.format,'polar');assert.equal(mapped.externalUserId,'475');
 assert.equal(mapPolarExercise({...detail,device_id:undefined}).deviceId,'model:Polar Vantage V3');assert.equal(mapPolarExercise({...detail,device_id:undefined,device:undefined}).deviceId,null);
});
test('Polar respeita offset UTC, data brasileira e duração ISO8601',()=>{
 const mapped=mapPolarExercise(detail);assert.equal(mapped.input.startedAt,'2026-12-03T21:30:00.000Z');assert.equal(mapped.performedOn,'2026-12-03');assert.equal(mapped.input.durationSeconds,1800);assert.equal(mapped.input.paceSecondsPerKm,300);assert.equal(mapped.input.averageHeartRate,150);
 assert.equal(mapPolarExercise({...detail,duration:'PT1H2M3.5S'}).input.durationSeconds,3723.5);
 for(const overrides of [{duration:'PT0S'},{duration:'P2D'},{duration:'P'},{start_time:'2026-02-30T12:00:00'},{start_time_utc_offset:undefined},{polar_user:'https://attacker.invalid/v3/users/475'},{polar_user:'https://www.polaraccesslink.com/v3/users/475?token=1'},{id:'../other'}])assert.throws(()=>mapPolarExercise({...detail,...overrides}));
});
test('amostras Polar mantêm lacunas e FC zero/ausente não vira medição',()=>{
 const mapped=mapPolarExercise({...detail,duration:'PT20S',distance:40,heart_rate:{average:0},samples:[{'sample-type':'0','recording-rate':5,data:'120,0,null,150,160'},{'sample-type':'10','recording-rate':5,data:'0,10,null,30,40'}]});
 assert.equal(mapped.input.timelineReliable,false);assert.equal(mapped.input.averageHeartRate,undefined);assert.equal(mapped.input.samples[1].heartRate,undefined);assert.equal(mapped.input.samples[2].distanceMeters,undefined);assert.equal(mapped.input.samples[3].gapBefore,true);assert.equal(mapped.input.samples[4].distanceMeters,40);
 assert.ok(mapped.warnings.some(w=>w.includes('pausas')));
});
test('canal de distância inválido não vira ritmo por trecho; sensores não são inventados',()=>{
 const mapped=mapPolarExercise({...detail,duration:'PT20S',distance:40,heart_rate:undefined,samples:[{'sample-type':'10','recording-rate':5,data:'0,10,5,30,40'}]});assert.equal(mapped.input.samples,undefined);assert.equal(mapped.input.averageHeartRate,undefined);assert.ok(mapped.warnings.some(w=>w.includes('incompatível')));
 const speedOnly=mapPolarExercise({...detail,distance:undefined,samples:[{'sample-type':'1','recording-rate':5,data:'0,8,10,12'}]});assert.equal(speedOnly.input.distanceMeters,undefined);assert.equal(speedOnly.input.samples,undefined);
});
test('amostras grandes são reamostradas sem esconder interrupção de sensor',()=>{
 const values=Array.from({length:30001},()=>150);values[14]=0;
 const mapped=mapPolarExercise({...detail,duration:'PT30000S',samples:[{'sample-type':'0','recording-rate':1,data:values.join(',')}]});
 assert.equal(mapped.input.samples.length,20000);assert.equal(mapped.input.samples[0].elapsedSeconds,0);assert.equal(mapped.input.samples.at(-1).elapsedSeconds,30000);assert.ok(mapped.input.samples.some(s=>s.gapBefore));assert.ok(mapped.warnings.some(w=>w.includes('reamostrada')));
});
test('potência média utiliza apenas canal medido completo e nunca vira NP',()=>{
 const mapped=mapPolarExercise({...detail,detailed_sport_info:'INDOOR_CYCLING',duration:'PT20S',samples:[{'sample-type':'4','recording-rate':5,data:'100,200,200,200,100'}]});
 assert.equal(mapped.input.averagePowerWatts,175);assert.equal(mapped.input.normalizedPowerWatts,undefined);assert.equal(mapped.category,'bike_indoor');
 const absent=mapPolarExercise({...detail,detailed_sport_info:'CYCLING',duration:'PT20S',samples:[{'sample-type':'4','recording-rate':5,data:'100,null,null,200,100'}]});assert.equal(absent.input.averagePowerWatts,undefined);
 const tailMissing=mapPolarExercise({...detail,detailed_sport_info:'CYCLING',duration:'PT20S',samples:[{'sample-type':'4','recording-rate':5,data:'100,200,200,200'}]});assert.equal(tailMissing.input.averagePowerWatts,undefined);
});
