import assert from 'node:assert/strict';
import fs from 'node:fs';
import {calculateRunningScore as score, runningScoreDeductions as losses, mergeHourly,currentConditions,workoutScores,shadeHeatIndexF,includeCurrentObservation,findBestRunningTimes,scoreMissing} from '../running-score.js';
import {environmentAlerts} from '../running-coach.js';
import {requestJson} from '../request.js';
import {fetchAirQuality} from '../air-quality.js';
const base={time:'2026-12-07T13:00',temperature_2m:12,apparent_temperature:12,relative_humidity_2m:50,dew_point_2m:5,wind_speed_10m:4,precipitation:0,uv_index:0,is_day:1,cloud_cover:10,pm2_5:10,pm10:20,air_quality_index:30};
assert.equal(score(base),100);
for(const [key,moderate,bad,severe] of [['pm2_5',35,36,76],['pm10',80,81,151],['air_quality_index',100,101,251]]){
  assert(score({...base,[key]:moderate})>74);
  for(const [v,cap] of [[bad,74],[severe,59]]){
    const c={...base,[key]:v}; assert.equal(score(c),cap);
    assert(Object.values(workoutScores(c)).every(n=>n<=cap));
    assert.equal(Math.round(100-Object.values(losses(c)).reduce((a,b)=>a+b)),cap);
  }
}
const air={current:{measured_at:'2026-12-07 13:00',pm2_5:10,pm10:20,air_quality_index:30}};
const times=['2026-12-07T13:00','2026-12-07T14:00'];
const w={current:base,latitude:37.5,longitude:127.1,hourly:{time:times,...Object.fromEntries(Object.entries(base).filter(([k])=>k!=='time').map(([k,v])=>[k,[v,v]]))}};
const fc={daily:[{date:'2026-12-07',pm2_5_grade:'좋음',pm10_grade:'매우 나쁨'}]};
const rows=mergeHourly(w,air,fc);assert.equal(rows[0].pm2_5,10);assert.equal(rows[1].pm2_5,null);assert.equal(rows[1].air_quality_index,null);assert.equal(rows[1].air_forecast_grade,'매우나쁨');assert.equal(rows[1].score,59);
const now=new Date('2026-12-07T13:45+09:00');const current=currentConditions(w,rows,air,now);assert.equal(current.pm2_5,10);
const inserted=includeCurrentObservation(rows.slice(1),current,now);assert(inserted[0].observed);assert.equal(inserted[0].score,current.score);
assert.equal(includeCurrentObservation(rows,current,now).length,2);
const staleWeather=currentConditions(w,rows,air,new Date('2026-12-07T16:00+09:00'));assert.equal(staleWeather.pm2_5,null);assert.equal(staleWeather.score,null);assert(Object.values(workoutScores(staleWeather)).every(n=>n===null));
const recentWeather={...w,current:{...base,time:'2026-12-07T15:00'}};
assert.equal(currentConditions(recentWeather,[],air,new Date('2026-12-07T15:59+09:00')).pm10,20);
assert.equal(currentConditions(recentWeather,[],air,new Date('2026-12-07T16:00+09:00')).pm10,null);
assert(scoreMissing({...base,pm2_5:null}).includes('PM2.5'));
for(const [rh,reference,cap] of [[60,100,74],[70,106,59]]){
  const night={...base,temperature_2m:(90-32)/1.8,apparent_temperature:33,relative_humidity_2m:rh,is_day:0};
  assert.equal(Math.round(shadeHeatIndexF(night)),reference);assert(score(night)<=cap);assert(Object.values(workoutScores(night)).every(n=>n<=cap));
}
const hot={...base,time:'2026-07-10T12:00',latitude:37.5,longitude:127,apparent_temperature:33,dew_point_2m:23,uv_index:7};
assert(score({...hot,is_day:0})>score(hot));assert(score({...hot,route_shade:1})>score(hot));assert.equal(losses({...hot,cloud_cover:null}).sunExposure,0);
assert.equal(losses(hot).dewPoint,0);assert.equal(losses(hot).humidity,0);
assert(score({...base,apparent_temperature:-20})<score({...base,apparent_temperature:-5})); assert.equal(score({...base,relative_humidity_2m:null}),null);
assert(!environmentAlerts({...base,apparent_temperature:9,relative_humidity_2m:81}).some(x=>x.includes('체열 배출')));
assert.equal(findBestRunningTimes([rows[0],{...rows[1],time:'2026-12-07T15:00'}],1,120,new Date('2026-12-07T13:00+09:00')).length,0);
globalThis.fetch=async()=>new Response('Temporarily unavailable',{status:503});
await assert.rejects(requestJson('https://test',undefined,{retries:0}),e=>e.status===503 && e.code==='API');
globalThis.fetch=async()=>Response.json({current:{pm2_5:null,pm10:null,air_quality_index:null}});
await assert.rejects(fetchAirQuality({region1:'서울',latitude:37,longitude:127}),e=>e.code==='NO_MEASUREMENT');
const worker=await import('data:text/javascript;base64,'+Buffer.from(fs.readFileSync(new URL('../cloudflare-worker.js',import.meta.url),'utf8')+'\nexport {parsePrecipitation};').toString('base64'));
assert.equal(worker.parsePrecipitation('강수없음'),0);assert.equal(worker.parsePrecipitation(null),null);assert.equal(worker.parsePrecipitation('-'),null);
globalThis.caches={default:{match:async()=>null,put:async()=>{}}};
const route=path=>worker.default.fetch(new Request('https://test'+path,{headers:{Origin:'https://kdual.github.io'}}),{DATA_GO_KR_SERVICE_KEY:'dummy'});
globalThis.fetch=async()=>new Response('',{status:403});
const failed=await route('/air/alerts');assert.equal(failed.status,500);assert.equal(failed.headers.get('Access-Control-Allow-Origin'),'https://kdual.github.io');
globalThis.fetch=async()=>Response.json({response:{header:{resultCode:'00'},body:{totalCount:501,items:[{districtName:'경기',moveName:'중부권',issueDate:'2026-01-01',clearDate:'',itemCode:'PM25'}]}}});
const report=await (await route('/air/alerts?sidoName=경기&districtName=시흥시')).json();assert.equal(report.alerts.length,1);assert(report.partial);
console.log('PASS: air grade boundaries, workout ceilings, observed vs forecast and timestamps, stale data, heat/shade/cold, missing inputs, gaps, error handling and alert scope');
