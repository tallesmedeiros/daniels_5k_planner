import test from 'node:test';
import assert from 'node:assert/strict';
import {mapStravaActivity,stravaHistoryWindow,stravaActivityId} from '../server/strava-mapping.mjs';
const detail={id:123,athlete:{id:4},name:'Treino',sport_type:'Run',start_date:'2026-12-01T02:00:00Z',elapsed_time:1800,moving_time:1600,distance:6000,average_heartrate:150};
test('janelas históricas usam meses civis e preservam limite final fixo',()=>{
 const now=new Date('2026-03-31T12:30:00Z');
 assert.equal(new Date(stravaHistoryWindow(1,now).after*1000).toISOString(),'2026-02-28T12:30:00.000Z');
 assert.equal(new Date(stravaHistoryWindow(6,now).after*1000).toISOString(),'2025-09-30T12:30:00.000Z');
 for(const m of [1,2,3,6])assert.equal(stravaHistoryWindow(m,now).before,Math.floor(now.valueOf()/1000));
 for(const m of [0,4,12,'1'])assert.throws(()=>stravaHistoryWindow(m,now));
});
test('IDs64bits conservam string e rejeitam números sem precisão',()=>{
 assert.equal(stravaActivityId({id:9007199254740992,id_str:'9007199254740993'}),'9007199254740993');
 assert.throws(()=>stravaActivityId(9007199254740992));
});
test('conversão preserva tempo decorrido, data brasileira, sensores e pausas',()=>{
 const a=mapStravaActivity(detail,{time:{data:[0,900,1800]},distance:{data:[0,3000,6000]},heartrate:{data:[140,150,160]}});
 assert.equal(a.performedOn,'2026-11-30');assert.equal(a.input.durationSeconds,1800);assert.equal(a.input.movingSeconds,1600);assert.equal(a.input.paceSecondsPerKm,300);
 assert.equal(a.input.samples[1].gapBefore,true);assert.equal(a.input.averageHeartRate,150);assert.ok(a.warnings.some(x=>x.includes('pausas')));
});
test('sensores ausentes não são inventados e potência estimada não vira NP',()=>{
 const streams={time:{data:[0,1800]},watts:{data:[0,250]}};
 const a=mapStravaActivity({...detail,sport_type:'Ride',average_heartrate:undefined,average_watts:250,device_watts:false,weighted_average_watts:280},streams);
 assert.equal(a.input.normalizedPowerWatts,undefined);assert.equal(a.input.averagePowerWatts,undefined);assert.equal(a.input.averageHeartRate,undefined);assert.ok(a.warnings.length>=2);
 assert.equal(a.input.samples[1].powerWatts,undefined);
 const b=mapStravaActivity({...detail,sport_type:'Ride',average_watts:250,device_watts:true,weighted_average_watts:280},streams);
 assert.equal(b.input.averagePowerWatts,250);assert.equal(b.input.samples[1].powerWatts,250);assert.equal(b.input.normalizedPowerWatts,undefined);
});
test('séries inválidas não fabricam dados e reamostragem conserva extremos',()=>{
 const invalid=mapStravaActivity(detail,{time:{data:[0,900,1800]},distance:{data:[0,3000,5990]}});assert.equal(invalid.input.samples[1].distanceMeters,undefined);
 const times=Array.from({length:30001},(_,i)=>i),dist=times.map(t=>t/10);
 const a=mapStravaActivity({...detail,elapsed_time:30000,distance:3000},{time:{data:times},distance:{data:dist}});
 assert.equal(a.input.samples.length,20000);assert.equal(a.input.samples[0].elapsedSeconds,0);assert.equal(a.input.samples.at(-1).elapsedSeconds,30000);assert.ok(a.warnings.some(w=>w.includes('reamostrada')));
 assert.throws(()=>mapStravaActivity({...detail,elapsed_time:0}));assert.throws(()=>mapStravaActivity({...detail,start_date:'bad'}));
});
