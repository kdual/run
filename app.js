import { requestJson, requestFailureLabel } from './request.js?v=61';
import { APP_CONFIG } from './running-score-config.js?v=14';
import { ensureAreaCode, fetchWeather, reverseGeocode, searchLocations } from './weather.js?v=61';
import { fetchAirQuality } from './air-quality.js?v=63';
import { getStored, setStored, getCache, setCache } from './storage.js?v=63';
import { currentConditions, dailyCoverage, hourlySlots, poorAir, veryPoorAir, dailyScore, findBestRunningTimes, includeCurrentObservation, mergeHourly, rowsForDate, runnableRows, runningScoreDeductions, workoutScores } from './running-score.js?v=61';
import { coachMessage, environmentAlerts, gearAdvice, runNowMessage, temperatureFactorAdvice } from './running-coach.js?v=61';
import { fromPace, fromSpeed, parsePaceInput, renderPace } from './pace-calculator.js?v=30';
import { renderHourlyChart } from './charts.js?v=63';
import { solarTimes } from './solar-times.js?v=39';
import { dateOnly, escapeHtml, formatValue, monthDay, round, secondsToClock, timeOnly, weatherIcon, weekday } from './utils.js?v=44';

const $ = id => document.getElementById(id);
const state = { duration:getStored('runDuration',60), location:getStored('location',APP_CONFIG.defaultLocation), selectedLocation:null, data:null, bestDay:0, hourlyDay:0, hourlySelection:{}, hourlyKey:null, dateKey:currentSeoulDate(), calcMode:'pace',calcInputs:{pace:'500',speed:'12'}, controller:null, map:null, marker:null };

function setTheme(theme){
 document.documentElement.dataset.theme=theme;
 setStored('theme',theme);
 const button=$('themeButton');
 button.setAttribute('aria-label',theme==='dark'?'라이트 모드 전환':'다크 모드 전환');
 button.textContent=theme==='dark'?'◐ 라이트':'◐ 다크';
}
const designButtons=[...document.querySelectorAll('[data-design]')];
const lightDesigns=new Set(['swiss','paper','modern','ink']);
let lightDesign=getStored('runwiseLightDesign','swiss');
if(!lightDesigns.has(lightDesign))lightDesign='swiss';
function selectDesign(design){
 const night=design==='night';
 if(!night){ lightDesign=design; setStored('runwiseLightDesign',design); }
 document.documentElement.dataset.design=design;
 setTheme(night?'dark':'light');
 for(const button of designButtons) button.setAttribute('aria-pressed',String(button.dataset.design===design));
}
const previousTheme=getStored('theme',matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light');
selectDesign(previousTheme==='dark'?'night':lightDesign);
const designPicker=$('designPicker');
const designToggle=designPicker.querySelector('summary');
function closeDesignPicker(restoreFocus=false){
 designPicker.open=false;
 if(restoreFocus)designToggle.focus({preventScroll:true});
}
for(const button of designButtons) button.addEventListener('click',()=>{
 selectDesign(button.dataset.design);
 closeDesignPicker(true);
});
designPicker.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&designPicker.open){
   event.preventDefault();
   closeDesignPicker(true);
 }
});
document.addEventListener('click',event=>{
 if(designPicker.open&&!designPicker.contains(event.target))closeDesignPicker();
});

function setLoading(isLoading){
 const button=$('refreshButton');
 button.disabled=isLoading;
 button.setAttribute('aria-busy',String(isLoading));
}
function showError(message,label='일부 자료 갱신 실패'){
 state.dataNotice=message?{message,label}:null;
 renderAdvisory();
}
// The weather API uses local KST (including YYYYMMDDTHH:mm), alerts use UTC.
function kstStamp(value){
  if(typeof value==='string'){
    let iso=value.trim().replace(/^(\d{4})(\d{2})(\d{2})T/,'$1-$2-$3T').replace(' ','T');
    if(!/(Z|[+-]\d\d:?\d\d)$/i.test(iso))iso+='+09:00';
    value=Date.parse(iso);
  }
  if(!Number.isFinite(value))return '';
  const date=new Date(value+9*3600000);
  return Number.isFinite(date.getTime())?date.toISOString().slice(0,16).replace('T',' ')+' KST':'';
}

function renderAdvisory(){
  const offline=!navigator.onLine;
  const report=state.alertReport;
  const data=state.data;
  const notices=[],summary=[];
  if(offline){
    summary.push('오프라인');
    notices.push(data?.weather?'마지막 저장 데이터를 표시합니다.':'표시할 저장 날씨가 없습니다.');
  }else if(state.dataNotice){
    summary.push(state.dataNotice.label);
    notices.push(state.dataNotice.message);
  }
  if(data?.fromCache)notices.push('날씨 저장 시각 '+kstStamp(data.savedAt));
  if(data?.forecastFromCache){
    summary.push('이전 단기예보');
    const issued=kstStamp(data.weather.source_updated_at);
    notices.push('기상청 단기예보 '+(issued?'발표 '+issued:'저장 '+kstStamp(data.forecastSavedAt||data.savedAt)));
  }
  if(data?.airForecastFromCache)notices.push('미세먼지 일일 예보는 저장된 권역 자료입니다.');

  const unverified=offline||state.alertsUnverified||!report;
  const partial=state.partialAlertReport;
  const count=report?.alerts?.length||0;
  if(unverified){
    const last=count?'직전 '+report.scope+' 경보 '+count+'건':'미세먼지 경보';
    if(partial?.alerts.length)summary.push(partial.scope+' 경보 '+partial.alerts.length+'건 확인 · 일부 조회');
    else if(state.alertsPending)summary.push(last+(report?' 재확인 중':' 확인 중'));
    else summary.push(last+(partial?' · 일부 조회 · 전체 미확인':' · 현재 미확인'));
    notices.push(state.alertsPending?'최신 경보를 확인하고 있습니다.':'현재 경보 발령 또는 해제 여부를 모두 확인하지 못했습니다.');
  }else{
    summary.push(count?report.scope+' 미세먼지 경보 '+count+'건':'올해 '+report.scope+' 발령 자료 중 미해제 경보 없음');
  }
  for(const item of new Set([partial,report])){
    if(!item)continue;
    const checked=kstStamp(item.checked_at);
    const label=item===partial?'일부 조회':unverified?'직전 확인':'확인';
    notices.push(item.scope+' 시·도 기준 · '+label+(checked?' '+checked:'')+(item.partial&&item!==partial?' · 일부 자료':''));
    for(const alert of item.alerts){
      notices.push([alert.pollutant||'미세먼지',alert.level||'경보','·',alert.region||item.scope].join(' '));
    }
  }
  if(!state.location.region1&&!state.alertsPending)notices.push('시·도가 확인되지 않아 지역 대기질과 경보를 조회할 수 없습니다.');
  const label=summary.join(' · ');
  if($('advisorySummary').textContent!==label)$('advisorySummary').textContent=label;
  const detail=$('advisoryDetail');
  const text=notices.join('\n');
  if(detail.textContent!==text)detail.textContent=text;
}
function nowSeoul(){return new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric',weekday:'short',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(new Date());}
function currentSeoulDate(date=new Date()){return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);}
function addCalendarDays(date,days){const [year,month,day]=date.split('-').map(Number);return new Date(Date.UTC(year,month-1,day+days)).toISOString().slice(0,10);}
function updateClock(){
  $('headerClock').textContent=nowSeoul();
  const minute=currentSeoulMinute();
  if(state.minuteKey===minute)return;
  state.minuteKey=minute;
  const dayChanged=state.dateKey!==dateOnly(minute);
  const hourChanged=state.hourlyKey!==minute.slice(0,13)+':00';
  if(dayChanged){
    state.dateKey=dateOnly(minute);
    state.hourlyDay=state.bestDay=0;
    state.hourlySelection={};
    state.selectedRunStart=state.selectedWeekDate=null;
  }
  if(state.data)render();
  if(dayChanged||(state.data&&hourChanged))void loadData(true);
}
updateClock();setInterval(updateClock,1000);

function hasRemainingForecast(weather){
  const hour=currentSeoulHour();
  return Array.isArray(weather?.hourly?.time)&&weather.hourly.time.some(time=>time>=hour);
}

function applyWeather(payload,weather){
  const previous=payload.weather;
  const missing=weather.weather_status?.forecast==='unavailable'||!weather.hourly?.time?.length;
  const reuse=missing&&hasRemainingForecast(previous);
  if(missing){
    // Keep only the forecast columns, never replace the new observation with a saved one.
    weather={...weather,hourly:reuse?previous.hourly:{time:[]},daily:reuse?previous.daily:{time:[]},
      source_updated_at:reuse?previous.source_updated_at:null};
  }
  if(!Array.isArray(weather.hourly?.time)||!Array.isArray(weather.daily?.time))throw new Error('기상 예보 형식 오류');
  const savedAt=Date.now();
  payload.forecastSavedAt=reuse?(payload.forecastSavedAt||payload.savedAt):savedAt;
  Object.assign(payload,{weather,savedAt,fromCache:false,forecastFromCache:reuse});
}

async function loadData(force=false){
  if(!force&&state.loading)return;
  state.controller?.abort();
  const controller=new AbortController(),{signal}=controller;
  state.controller=controller;
  state.loading=true;
  const loc={...state.location};
  const cached=getCache(loc);
  const previous=state.data||cached?.payload;
  const payload={...previous,airPending:navigator.onLine,airError:false,airFailureReason:null,
    fromCache:Boolean(previous?.weather),savedAt:previous?.savedAt||cached?.savedAt,
    forecastFromCache:hasRemainingForecast(previous?.weather),
    airForecastFromCache:Boolean(previous?.forecast?.daily?.length)};
  loc.region1=loc.region1?.trim()||'';
  if(!loc.region1||(!state.data&&cached&&!cached.region1)){
    // Older clients could save a default region even when geocoding failed.
    Object.assign(payload,{air:null,forecast:null,airForecastFromCache:false,alertReport:null});
  }
  const locationKey=[loc.latitude,loc.longitude,loc.region1].join('/');
  if(state.alertLocation!==locationKey)state.alertReport=payload.alertReport||null;
  payload.alertReport=state.alertReport;
  state.alertLocation=locationKey;
  state.alertsUnverified=true;
  state.alertsPending=navigator.onLine;
  state.partialAlertReport=null;
  setLoading(true);
  showError('');
  const apply=()=>{
    if(signal.aborted||!payload.weather)return;
    state.data={...payload};
    render();
    renderAdvisory();
  };
  try{
    if(!navigator.onLine){
      if(payload.weather)apply();
      else showUnavailable('오프라인입니다. 저장한 날씨가 없습니다.');
      return;
    }
    if(payload.weather&&Date.now()-payload.savedAt<APP_CONFIG.cacheMinutes*60000)apply();
    if(!loc.areaNo||!loc.region1){
      let timeout;
      try{Object.assign(loc,await Promise.race([ensureAreaCode(loc),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('지역 확인 시간 초과')),8000);})]));}
      catch{}finally{clearTimeout(timeout);}
    }
    if(signal.aborted)return;
    loc.region1=loc.region1?.trim()||'';
    state.location=loc;setStored('location',loc);$('headerLocation').textContent=loc.name;
    state.alertLocation=[loc.latitude,loc.longitude,loc.region1].join('/');
    const publicRequest=path=>loc.region1
      ?requestJson(APP_CONFIG.apiBaseUrl+path,signal,{retries:0}).then(r=>r.data).catch(()=>null)
      :Promise.resolve(null);
    const region=encodeURIComponent(loc.region1);
    const forecastJob=publicRequest('/air/forecast?sidoName='+region).then(data=>{
      if(signal.aborted)return;
      if(data?.available!==false&&Array.isArray(data?.daily)&&data.daily.length){
        payload.forecast=data;
        payload.airForecastFromCache=false;
      }
      apply();
    });
    const alertsJob=publicRequest('/air/alerts?sidoName='+region+'&districtName='+encodeURIComponent(loc.region2||'')).then(data=>{
      if(signal.aborted)return;
      state.alertsPending=false;
      if(data?.scope&&Array.isArray(data.alerts)){
        // An incomplete list cannot confirm that an earlier alert was lifted.
        if(data.partial)state.partialAlertReport=data;
        if(!data.partial||!state.alertReport||(!state.alertReport.alerts.length&&data.alerts.length))state.alertReport=data;
        state.alertsUnverified=Boolean(data.partial);
        payload.alertReport=state.alertReport;
      }
      if(payload.weather)apply();
      else renderAdvisory();
    });
    const airJob=fetchAirQuality(loc,signal).then(data=>{
      if(payload.air?.current?.measured_at&&data.current.measured_at<payload.air.current.measured_at)throw Object.assign(new Error('저장값보다 이전 관측'),{code:'OLDER'});
      payload.air=data;
      payload.airStale=false;
    }).catch(error=>{
      if(error.name!=='AbortError'){
        payload.airError=true;
        payload.airFailureReason=requestFailureLabel(error);
        payload.airStale=Boolean(payload.air);
      }
    }).finally(()=>{payload.airPending=false;apply();});

    let weatherError;
    const weatherJob=fetchWeather(loc,signal).then(weather=>applyWeather(payload,weather))
      .catch(error=>{weatherError=error;})
      .finally(()=>{
        if(signal.aborted)return;
        if(!weatherError)setCache(loc,payload);
        apply();
      });
    await Promise.all([weatherJob,airJob,forecastJob,alertsJob]);
    if(signal.aborted)return;
    if(!payload.weather)throw weatherError||new Error('날씨 자료 없음');
    apply();
    setCache(loc,payload);
    const warnings=[];
    if(weatherError)warnings.push('최신 날씨 조회에 실패해 저장된 관측을 표시합니다.');
    else if(payload.forecastFromCache)warnings.push('단기예보 갱신에 실패해 유효한 이전 예보를 표시합니다.');
    else if(!payload.weather.hourly.time.length)warnings.push('단기예보를 확인하지 못해 현재 관측만 표시합니다.');
    if(payload.airError)warnings.push('대기질 최신 조회 실패 ('+(payload.airFailureReason||'원인 미확인')+'). '+(payload.airStale?'저장된 측정값을 표시하며, 3시간이 지나면 현재 점수에서 제외합니다.':'대기질 없이 계산하며 새로고침으로 다시 시도할 수 있습니다.'));
    if(payload.weather.life_indices?.uv!=='ok'||payload.weather.life_indices?.air_stagnation!=='ok')warnings.push('일부 생활기상지수를 조회하지 못했습니다.');
    showError(warnings.join(' '));
  }catch(error){
    if(error.name!=='AbortError'&&!signal.aborted){
      showError('날씨를 가져오지 못했습니다. 다시 시도해 주세요. ('+error.message+')','날씨 조회 실패');
      if(!state.data?.weather)showUnavailable('날씨를 불러오지 못했습니다. 새로고침으로 다시 시도하세요.');
    }
  }
  finally{if(state.controller===controller){state.loading=false;state.alertsPending=false;state.lastAttempt=Date.now();setLoading(false);renderAdvisory();}}
}

function showUnavailable(message){
  $('currentScore').classList.remove('skeleton-text');
  $('currentGrade').textContent=$('currentWeatherCondition').textContent='정보 없음';
  $('runNowMessage').textContent=alertGuidance()||message;
  $('updatedAt').textContent='자료 없음';
  $('todayBestTime').textContent='—';
  $('scoreDataStatus').textContent=$('observationSource').textContent=message;
  $('departureComparisonNote').textContent='날씨 자료가 없어 비교할 수 없습니다.';
  $('bestTimes').innerHTML='<li class="best-empty">출발 구간을 확인할 수 없습니다.</li>';
  $('hourlyDetail').textContent='시간별 자료 없음';
  $('forecastSummary').textContent='예보 자료 없음';
  $('coachInsights').textContent='최신 자료가 필요합니다.';
  $('sunStatus').textContent='';
  renderSunTimes();
}

function render(){
  const {weather,air}=state.data;
  const now=new Date(),today=currentSeoulDate(now);
  const forecastHourly=mergeHourly(weather,air,state.data.forecast);
  const current=currentConditions(weather,forecastHourly,air,now,state.location);
  const hourly=includeCurrentObservation(forecastHourly,current,now);
  const todayRows=rowsForDate(hourly,today),tomorrowRows=rowsForDate(hourly,addCalendarDays(today,1));
  const windows=[todayRows,tomorrowRows].map(rows=>findBestRunningTimes(rows,3,state.duration,now));
  const best=windows[state.bestDay];
  state.computed={hourly,current,today,todayRows,tomorrowRows,windows,best};
  renderHero(current);
  renderCurrent(current,weather);
  renderBest(best);
  renderHourly();
  renderWeekly(weather,hourly);
  renderWorkouts(current);
  renderGear(current);
  $('updatedAt').textContent=`업데이트 ${new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',hour:'2-digit',minute:'2-digit'}).format(new Date(state.data.savedAt))}${state.data.fromCache?' · 저장 데이터':''}`;
  const station=air?.current?.station_name;const measured=air?.current?.measured_at;
  const living=weather.life_indices;const livingReady=living?.uv==='ok'||living?.air_stagnation==='ok';
  const airSource=state.data.airError?` · 에어코리아 최신 조회 실패${station?` · ${station} 저장 측정값`:''}`:state.data.airPending?' · 에어코리아 갱신 중':station?` · 에어코리아 ${station} 측정소${measured?` ${measured} 측정`:''}`:' · 대기질 정보 없음';
  const airState=state.data.airError?'대기질 최신 조회 실패 · '+(Number.isFinite(current.pm2_5)||Number.isFinite(current.pm10)||Number.isFinite(current.air_quality_index)?'저장된 대기질 사용 중 · ':'대기질 미반영 · '):state.data.airPending?'대기질 갱신 중 · ':'';
  $('scoreDataStatus').textContent=airState+(current.score===null?'계산 불가 · '+current.missing.join(' · '):current.missing.length?'일부 정보 미반영: '+current.missing.join(' · '):'확인된 자료로 계산한 추정 점수입니다.');
  $('observationSource').textContent=`기상청 ${timeOnly(current.observation_time)} 관측${livingReady?'·생활기상지수':''}${airSource}`;$('airSourceDetail').textContent=station?`PM 실측: ${station} · ${measured||'측정 시각 없음'}${Number.isFinite(air?.station_distance_km)?` · 약 ${air.station_distance_km}km`:''}. 3시간이 지나면 현재 점수에서 제외합니다.`:'PM 실측 측정소 또는 값이 확인되지 않았습니다.';$('forecastSourceDetail').textContent=state.data.forecast?.daily?.length?`미래 대기질: 에어코리아 ${state.data.forecast.sido_name} 권역 일일 예보 등급 (시간별 농도 아님)`:'미래 대기질: 권역 예보 없음 · 점수에 대기질 반영 안 함';
}

function renderHero(current){
 const condition=scoreCondition(current.score);
 $('top').dataset.condition=condition.key;
 $('currentScore').classList.remove('skeleton-text');
 $('currentScore').textContent=current.score??'--';
 $('currentScoreScale').hidden=!Number.isFinite(current.score);
 $('currentScoreScale').dataset.condition=condition.key;
 $('currentScoreMeter').value=current.score??0;
 $('currentGrade').textContent=condition.label;
 $('currentGrade').className='grade-pill condition-'+condition.key;
 $('currentScoreFactors').innerHTML=factorChips([current],true);
 $('heroTemp').textContent=formatValue(current.temperature_2m,'°C',1);
 $('heroFeels').textContent=formatValue(current.apparent_temperature,'°C',1);
 $('heroHumidity').textContent=formatValue(current.relative_humidity_2m,'%');
 $('heroDew').textContent=formatValue(current.dew_point_2m,'°C',1);
 $('heroWind').textContent=formatValue(current.wind_speed_10m,' km/h',1);
 $('heroUv').textContent=Number.isFinite(current.uv_index)?'UV '+round(current.uv_index,1):'UV 정보 없음';
}

function alertGuidance(){
 const report=state.partialAlertReport?.alerts.length?state.partialAlertReport:state.alertReport;
 const alert=report?.alerts?.find(a=>a.level==='경보')||report?.alerts?.[0];
 if(!alert)return '';
 const area=[...new Set([report.scope,alert.region].filter(Boolean))].join(' ');
 const name=[area,alert.pollutant,alert.level||'특보'].filter(Boolean).join(' ');
 return state.alertsUnverified
   ? name+' · 최신 발령 상태를 다시 확인해 주세요.'
   : name+' · 내 위치가 발령 권역에 해당하는지 확인하세요.';
}
function renderBestSelection(best){
 state.computed.selected=best;
 const day=state.bestDay?'내일':'오늘';
 const alert=alertGuidance();
 const current=state.computed.current;
 const difference=best&&Number.isFinite(current.score)?best.score-current.score:null;
 const selectedIsHighest=!best||best===state.computed.best[0];
 const poorConditions=Number.isFinite(current.score)&&current.score<60;
 $('runNowMessage').textContent=alert||(poorConditions?'현재는 실내 운동이나 휴식을 권합니다.':runNowMessage(current,!state.bestDay&&best?.score>=75?best:null));
 $('todayBestLabel').textContent=day+(selectedIsHighest?' 최고 구간':' 선택 구간');
 $('bestHourly').hidden=!best;
 if(best)$('bestHourly').textContent=timeOnly(best.start)+' 시간대 보기';
 $('todayBestTime').textContent=best?timeOnly(best.start)+'–'+endLabel(best):'해당 구간 없음';
 $('todayBestScore').textContent=best?`(${best.score}점${difference===null?'':difference===0?', 현재와 동일':`, ${difference>0?'+':'−'}${Math.abs(difference)}점`})`:'';
 const observationTime=current.observation_time;
 $('heroReferenceTime').textContent=observationTime?`관측 ${timeOnly(observationTime)} · ${state.duration}분 러닝 기준 · `:`${state.duration}분 러닝 기준 · `;
 renderDepartureComparison(current,best);
 renderDaylightRecommendation(best);
 renderEnvironmentNotice(current,best);
 renderCoach(current,best,alert);
}
function mountDepartureComparison(){
  const weather=document.querySelector('.hero-side');
  const aside=document.createElement('div');
  aside.className='hero-aside';
  weather.before(aside);
  aside.append(weather);
  aside.insertAdjacentHTML('beforeend', `
    <section id="departureComparison" class="departure-comparison" aria-labelledby="departureComparisonTitle">
      <h2 id="departureComparisonTitle">지금 vs 추천 시간 비교</h2>
      <table aria-labelledby="departureComparisonTitle" aria-describedby="departureComparisonNote">
        <thead><tr><th scope="col">항목</th><th scope="col">지금 <span id="departureObservationTime"></span></th><th scope="col"><span id="departureLabel">추천</span> <span id="departureBestTime"></span></th></tr></thead>
        <tbody>
          <tr><th scope="row">러닝 점수</th><td id="departureCurrentScore">—</td><td><strong id="departureBestScore">—</strong><span id="departureScoreDelta" hidden></span></td></tr>
          <tr><th scope="row">체감온도</th><td id="departureCurrentFeels">—</td><td id="departureBestFeels">—</td></tr>
          <tr><th scope="row">바람</th><td id="departureCurrentWind">—</td><td id="departureBestWind">—</td></tr>
        </tbody>
      </table>
      <p id="departureComparisonNote">러닝 조건을 확인하는 중입니다.</p>
    </section>
  `);
}
function renderDepartureComparison(current,best){
  const recommended=best?.averageWeather;
  const values=[
    ['departureCurrentScore',current?.score,'점',0],
    ['departureBestScore',best?.score,'점',0],
    ['departureCurrentFeels',current?.apparent_temperature,'°C',1],
    ['departureBestFeels',recommended?.apparent_temperature,'°C',1],
    ['departureCurrentWind',current?.wind_speed_10m,' km/h',1],
    ['departureBestWind',recommended?.wind_speed_10m,' km/h',1]
  ];
  for(const [id,value,unit,digits] of values){
    $(id).textContent=Number.isFinite(value)?formatValue(value,unit,digits):'—';
  }
  const day=state.bestDay?'내일':'오늘';
  const canRecommend=best?.score>=75&&!alertGuidance();
  $('departureComparisonTitle').textContent='지금 vs '+(state.bestDay?'내일 ':'')+(canRecommend?'추천':'선택')+' 시간 비교';
  $('departureLabel').textContent=state.bestDay?'내일':canRecommend?'추천':'오늘';
  $('departureBestTime').textContent=best?timeOnly(best.start)+'–'+endLabel(best):'';
  $('departureObservationTime').textContent=current?.observation_time?`(${timeOnly(current.observation_time)})`:'';
  const delta=$('departureScoreDelta');
  const comparable=Number.isFinite(current?.score)&&Number.isFinite(best?.score);
  delta.hidden=!comparable;
  if(comparable){
    const difference=best.score-current.score;
    delta.textContent=difference===0?'동일':(difference>0?'+':'−')+Math.abs(difference)+'점';
  }else{
    delta.textContent='';
  }
  $('departureComparisonNote').textContent=best
    ? day+' '+best.durationMinutes+'분 구간 평균입니다.'+(best.score<75?' '+scoreCondition(best.score).label+' 등급입니다.':'')
    :current?day+' '+state.duration+'분 연속 구간이 없습니다.':'러닝 조건을 확인하는 중입니다.';
}
function endLabel(block){const d=new Date(Date.parse(`${block.start}:00+09:00`)+block.durationMinutes*60000);return String((d.getUTCHours()+9)%24).padStart(2,'0')+':'+String(d.getUTCMinutes()).padStart(2,'0');}
function renderBest(best){
 const list=$('bestTimes');
 const day=state.bestDay?'내일':'오늘';
 const normal=best[0]?.score>=75&&!alertGuidance();
 $('bestTimesTitle').textContent=day+(normal?' 추천 시간':' 시간대 비교');
 $('bestOtherDay').textContent=state.bestDay?'오늘 보기':'내일 보기';
 $('bestOtherDay').hidden=false;
 const focused=list.contains(document.activeElement);
 if(!best.length){
   list.innerHTML='<li class="best-empty">'+day+' '+state.duration+'분 연속 구간을 확인할 수 없습니다.</li>';
   renderBestSelection();
   return;
 }
 const selected=best.find(block=>block.start===state.selectedRunStart&&block.durationMinutes===state.selectedRunDuration)??best[0];
 list.innerHTML=best.map((block,index)=>`<li><button type="button" aria-pressed="${block===selected}" aria-controls="departureComparison">
   <span class="rank-index" aria-hidden="true">${String(index+1).padStart(2,'0')}</span>
   <span><strong>${timeOnly(block.start)}–${endLabel(block)}</strong><small>${block.durationMinutes}분 ${block.score<75?scoreCondition(block.score).label:normal?'추천 구간':'구간 평균'}${block.durationMinutes===30?' · 시간별 예보 기반':''}</small></span>
   <span class="point">${block.score}점</span>
 </button></li>`).join('');
 const buttons=[...list.querySelectorAll('button')];
 buttons.forEach((button,index)=>button.addEventListener('click',()=>{
   const block=best[index];
   state.selectedRunStart=block.start;
   state.selectedRunDuration=block.durationMinutes;
   buttons.forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
   renderBestSelection(block);
 }));
 if(focused)buttons[best.indexOf(selected)].focus({preventScroll:true});
 renderBestSelection(selected);
}

function renderCurrent(c,w){const overall=scoreCondition(c.score);$('currentWeatherCard').dataset.condition=overall.key;$('currentWeatherCondition').className=`score-condition-badge condition-${overall.key}`;$('currentWeatherCondition').textContent=`${c.score??'--'}점 · ${overall.label}`;$('weatherIcon').innerHTML=weatherIcon(c.weather_code);const items=[['temperature_2m','기온',formatValue(c.temperature_2m,'°C',1),c.temperature_2m],['apparent_temperature','체감',formatValue(c.apparent_temperature,'°C',1),c.apparent_temperature],['relative_humidity_2m','습도',formatValue(c.relative_humidity_2m,'%'),c.relative_humidity_2m],['dew_point_2m','이슬점',formatValue(c.dew_point_2m,'°C',1),c.dew_point_2m],['precipitation_probability','강수확률',formatValue(c.precipitation_probability,'%'),c.precipitation_probability],['precipitation','강수량',formatValue(c.precipitation,' mm',1),c.precipitation],['wind_speed_10m','바람',formatValue(c.wind_speed_10m,' km/h',1),c.wind_speed_10m],['air_stagnation_index','대기정체',formatValue(c.air_stagnation_index,'',0),c.air_stagnation_index],['pm2_5','PM2.5',formatValue(c.pm2_5,' μg/m³',1),c.pm2_5],['pm10','PM10',formatValue(c.pm10,' μg/m³',1),c.pm10],['air_quality_index','통합대기지수',formatValue(c.air_quality_index,''),c.air_quality_index],['uv_index','UV',formatValue(c.uv_index,'',1),c.uv_index]];const primaryKeys=['temperature_2m','apparent_temperature','air_stagnation_index','precipitation_probability'];
 const airKeys=new Set(['pm2_5','pm10','air_quality_index']);
 const metricTile=([key,label,value,raw])=>{
   const pending=state.data?.airPending&&airKeys.has(key)&&!Number.isFinite(raw);
   const condition=pending?{key:'unknown',label:'갱신 중'}:conditionFor(key,raw);
   const display=Number.isFinite(raw)?value:'—';
   return `<div class="weather-summary-cell" data-metric="${key}" data-condition="${condition.key}">
     <dt>${label}</dt>
     <dd><strong class="weather-summary-value">${display}</strong>
       <span class="weather-summary-badge" data-condition="${condition.key}">${condition.label}</span></dd>
   </div>`;
 };
 const byKey=new Map(items.map(item=>[item[0],item]));
 $('weatherMetrics').innerHTML=primaryKeys.map(key=>metricTile(byKey.get(key))).join('');
 $('weatherDetails').innerHTML=items.filter(([key])=>!primaryKeys.includes(key)).map(metricTile).join('');
 renderSunTimes();
}

function sunForDate(date){
  const computed=solarTimes(date,Number(state.location.latitude),Number(state.location.longitude));
  if(!computed)return null;
  return computed;
}
function renderSunTimes(){
  const today=currentSeoulDate(),sun=sunForDate(today);state.todaySun=sun;
  const ids={astronomical_dawn:'astronomicalDawn',nautical_dawn:'nauticalDawn',sunrise:'sunrise',sunset:'sunset',nautical_dusk:'nauticalDusk',astronomical_dusk:'astronomicalDusk'};
  for(const [key,id] of Object.entries(ids))$(id).textContent=sun?.[key]?timeOnly(sun[key]):'--:--';
  renderSunStatus();
}
function renderSunStatus(){
  const sun=state.todaySun,now=currentSeoulMinute();
  const timeline=$('daylightTimeline');
  const points=[sun?.astronomical_dawn,sun?.sunrise,sun?.sunset,sun?.astronomical_dusk,now];
  timeline.hidden=!points.every(Boolean);
  $('daylightLegend').hidden=timeline.hidden;
  $('daylightClock').textContent=sun?`${timeOnly(now)} 현재`:'';
  if(!timeline.hidden){
    const positions=['--dawn','--sunrise','--sunset','--dusk','--now'];
    const minutes=points.map(time=>{
      const [hours,minutes]=timeOnly(time).split(':').map(Number);
      return hours*60+minutes;
    });
    const start=Math.max(0,minutes[0]-120);
    const end=Math.min(1440,minutes[3]+120);
    minutes.forEach((value,index)=>{
      const percent=(Math.min(end,Math.max(start,value))-start)*100/(end-start);
      timeline.style.setProperty(positions[index],`${percent}%`);
    });
    $('daylightLegend').innerHTML=['첫빛','일출','일몰','어둠'].map((label,index)=>`<span>${timeOnly(points[index])} ${label}</span>`).join('');
  }
  if(!sun){$('sunStatus').textContent='일출·일몰 시각을 계산할 수 없습니다.';$('daylightBadge').textContent='정보 없음';return;}
  const phase=now<(sun.astronomical_dawn||sun.sunrise)||now>=(sun.astronomical_dusk||sun.sunset)
    ?'완전한 어둠':now<sun.sunrise?'일출 전 박명':now<sun.sunset?'낮':'일몰 후 박명';
  $('daylightBadge').textContent=phase;
  $('daylightBadge').dataset.phase=phase==='낮'?'day':'night';
  const countdown=target=>{const minutes=Math.max(0,Math.ceil((Date.parse(`${target}:00+09:00`)-Date.parse(`${now}:00+09:00`))/60000));return `${Math.floor(minutes/60)}시간 ${minutes%60}분`;};
  const nextDawn=sunForDate(addCalendarDays(currentSeoulDate(),1))?.astronomical_dawn;
  let message;
  if(now<(sun.astronomical_dawn||sun.sunrise))message=`첫빛까지 ${countdown(sun.astronomical_dawn||sun.sunrise)} · 새벽 러닝에는 조명을 준비하세요.`;
  else if(now<(sun.nautical_dawn||sun.sunrise))message=`새벽빛이 시작됐습니다 · 일출까지 ${countdown(sun.sunrise)}.`;
  else if(now<sun.sunrise)message=`항해박명(BMNT) 이후 · 일출까지 ${countdown(sun.sunrise)}.`;
  else if(now<sun.sunset){
    $('sunStatus').innerHTML=`일몰까지 <strong>${countdown(sun.sunset)}</strong> 남음`;
    return;
  }
  else if(now<(sun.nautical_dusk||sun.astronomical_dusk))message=`일몰 후 박명 · 완전한 어둠까지 ${countdown(sun.astronomical_dusk||sun.nautical_dusk)}.`;
  else if(now<sun.astronomical_dusk)message=`항해박명 종료(EENT) 이후 · 완전한 어둠까지 ${countdown(sun.astronomical_dusk)}.`;
  else message=nextDawn?`완전한 어둠 · 내일 첫빛까지 ${countdown(nextDawn)}. 반사 장비와 조명을 챙기세요.`:'완전한 어둠 · 반사 장비와 조명을 챙기세요.';
  $('sunStatus').textContent=message;
}

function recommendationNeedsLights(best){
  const sun=state.bestDay&&best?sunForDate(dateOnly(best.start)):state.todaySun;
  return Boolean(best&&sun?.sunrise&&sun?.sunset&&(best.start<sun.sunrise||best.end>sun.sunset));
}

function renderDaylightRecommendation(best){
  const note=$('daylightRunNote');
  const sun=state.bestDay&&best?sunForDate(dateOnly(best.start)):state.todaySun;
  const hasDaylight=best&&sun?.sunrise&&sun?.sunset;
  note.hidden=!hasDaylight;
  if(hasDaylight)note.textContent=recommendationNeedsLights(best)
    ?`${state.bestDay?'내일 ':''}${timeOnly(best.start)} 구간에 어두운 시간이 포함됩니다 · 반사 밴드와 조명 권장`
    :`${state.bestDay?'내일 ':''}${timeOnly(best.start)} 구간은 일출과 일몰 사이입니다.`;
}

function renderEnvironmentNotice(current,best){
  const notices=environmentAlerts(current).filter(message=>message!=='특별한 환경 주의사항이 없습니다.');
  const feels=current.apparent_temperature;
  const rain=current.precipitation_probability;
  const chips=notices.map(message=>message==='비 · 미끄러운 노면 주의'
    ? [Number.isFinite(rain)?`노면 미끄러움 주의 (강수 ${rain}%)`:'노면 미끄러움 주의','warning']
    : [message,'warning']);
  if(Number.isFinite(current.wind_speed_10m)&&current.wind_speed_10m>20&&!chips.some(([message])=>message.startsWith('강풍'))){
    chips.push(['바람 20 km/h 초과 · 노출 구간 확인','warning']);
  }
  if(Number.isFinite(feels)&&feels<10)chips.push(['쌀쌀한 체감온도 · 충분한 워밍업','cold']);
  if(recommendationNeedsLights(best))chips.push([`${state.bestDay?'내일 ':''}${timeOnly(best.start)} 구간 · 야간 가시성 확보`,'neutral']);
  if(!chips.length)chips.push(['특별한 환경 주의사항이 없습니다.','neutral']);
  $('alerts').innerHTML=chips.map(([message,tone])=>`<li data-tone="${tone}">${escapeHtml(message)}</li>`).join('');
  $('environmentNotice').hidden=false;
}

function currentSeoulMinute(){return new Date().toLocaleString('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).replace(' ','T');}
function currentSeoulHour(){return currentSeoulMinute().slice(0,13)+':00';}
function renderHourly(start, focus = false) {
  if (!state.computed) return;
  const { today, todayRows, tomorrowRows } = state.computed;
  const tomorrow = addCalendarDays(today, 1);
  const nowHour = currentSeoulHour();
  state.hourlyKey = nowHour;
  const chart = $('hourlyChart');
  const compact = matchMedia('(max-width:700px)').matches;
  const selections = state.hourlySelection ??= {};
  for (const date of Object.keys(selections)) {
    if (date !== today && date !== tomorrow) delete selections[date];
  }
  const targetDate = typeof start === 'string' ? dateOnly(start) : '';
  if (targetDate === today || targetDate === tomorrow) {
    state.hourlyDay = targetDate === today ? 0 : 1;
    const hour = start.slice(0, 13) + ':00';
    const source = (state.hourlyDay === 0 ? todayRows : tomorrowRows).findLast(row => row.time <= hour);
    // A three-hour forecast has one bar. Keep the source time visible instead of inventing an hourly reading.
    const covered = source?.forecast_interval_hours === 3 &&
      Number(hour.slice(11, 13)) - Number(source.time.slice(11, 13)) < 3;
    selections[targetDate] = covered ? source.time : hour;
    focus = true;
  }
  if (focus) chart.closest('details').open = true;
  const isToday = state.hourlyDay === 0;
  const date = isToday ? today : tomorrow;
  const remaining = compact && isToday && dateOnly(nowHour) === today;
  const allRows = isToday ? todayRows : tomorrowRows;
  const rows = remaining ? allRows.filter(row => row.time >= nowHour ||
    (row.forecast_interval_hours===3 && Date.parse(row.time+':00+09:00')+3*3600000>Date.now())) : allRows;
  if (!rows.some(row => row.time === selections[date] && Number.isFinite(row.score))) delete selections[date];

  // Only a deliberate choice overrides the clock. Mouse previews and refreshes are temporary.
  renderHourlyChart(chart, rows, (row, explicit) => {
    if (explicit) selections[date] = row.time;
    renderHourlyDetail(row);
  }, { nowHour, selectedTime: selections[date], focus });
  $('hourlyTextAlternative').textContent = rows.map(row =>
    `${timeOnly(row.time)} ${Number.isFinite(row.score) ? row.score + '점' : '정보 없음'}${row.observed ? ` 최신 관측(${timeOnly(row.observation_time)}) 반영` : ''}`
  ).join(', ');
  if (!rows.some(row => Number.isFinite(row.score))) {
    $('hourlySelection').textContent = '';
    $('hourlyDetail').innerHTML = `<p class="muted">${remaining ? '오늘 남은 시간대' : '선택한 날짜'}의 기상청 예보가 없습니다.</p>`;
  }
  $('hourlyNow').hidden=!todayRows.some(row=>row.time===nowHour&&Number.isFinite(row.score));
  const observed = isToday && rows.find(row => row.observed && row.time === nowHour);
  $('hourlyDataNote').textContent = observed
    ? `현재 시간대는 ${timeOnly(observed.observation_time)} 기상청 관측값을 반영합니다. 대기질은 3시간 이내 측정값이 있을 때만 반영합니다. 이후 시간대는 예보 점수입니다.`
    : '시간대별 점수는 기상청 예보를 바탕으로 계산합니다.';
  if(state.data?.forecastFromCache)$('hourlyDataNote').textContent+=' 이전 예보 · '+kstStamp(state.data.weather.source_updated_at||state.data.forecastSavedAt);
  $('hourlyNextDay').hidden = !(compact && isToday && rows.length <= 3);
  document.querySelectorAll('[data-hourly-day]').forEach((button, index) => {
    button.classList.toggle('active', index === state.hourlyDay);
    button.setAttribute('aria-pressed', String(index === state.hourlyDay));
  });
}
function conditionFor(key,value){if(!Number.isFinite(value))return{key:'unknown',label:'정보 없음'};if(key==='air_stagnation_index'){if(value<=25)return{key:'good',label:'낮음'};if(value<=50)return{key:'normal',label:'보통'};if(value<=75)return{key:'bad',label:'높음'};return{key:'very-bad',label:'매우 높음'};}if(key==='uv_index'){if(value<=2)return{key:'good',label:'낮음'};if(value<=5)return{key:'normal',label:'보통'};if(value<=7)return{key:'bad',label:'높음'};return{key:'very-bad',label:value>=11?'위험':'매우 높음'};}const rules={temperature_2m:[[5,18],[0,23],[-5,29]],apparent_temperature:[[5,18],[0,23],[-5,29]],relative_humidity_2m:[[30,60],[20,70],[10,82]],dew_point_2m:[[-30,10],[-30,15],[-30,20]],precipitation_probability:[[0,10],[0,30],[0,60]],precipitation:[[0,0],[0,.5],[0,2]],wind_speed_10m:[[0,12],[0,20],[0,30]],wind_gusts_10m:[[0,20],[0,30],[0,45]],pm2_5:[[0,15],[0,35],[0,75]],pm10:[[0,30],[0,80],[0,150]],air_quality_index:[[0,50],[0,100],[0,250]]};const bands=rules[key];if(!bands)return{key:'unknown',label:'참고'};if(value>=bands[0][0]&&value<=bands[0][1])return{key:'good',label:'좋음'};if(value>=bands[1][0]&&value<=bands[1][1])return{key:'normal',label:'보통'};if(value>=bands[2][0]&&value<=bands[2][1])return{key:'bad',label:'안좋음'};return{key:'very-bad',label:'아주 안좋음'};}
function scoreCondition(score){if(!Number.isFinite(score))return{key:'unknown',label:'정보 없음'};if(score>=90)return{key:'good',label:'좋음'};if(score>=75)return{key:'normal',label:'보통'};if(score>=60)return{key:'bad',label:'안좋음'};return{key:'very-bad',label:'아주 안좋음'};}
function scoreFactors(basis){if(!basis.length)return [];const keys=[['temperature','체감'],['sunExposure','햇빛 열부담(추정)'],['dewPoint','습기(이슬점)'],['humidity','습기(습도)'],['rain','강수'],['wind','바람'],['airQuality','대기질'],['uv','자외선']];return keys.map(([key,label])=>({label,loss:Math.round(basis.reduce((n,r)=>n+(r.deductions||runningScoreDeductions(r))[key],0)/basis.length)})).filter(f=>f.loss>0).sort((a,b)=>b.loss-a.loss).slice(0,3);}
function factorChips(rows,instant=false){const basis=instant?rows.filter(r=>Number.isFinite(r.score)):hourlySlots(rows).sort((a,b)=>b.score-a.score).slice(0,4);if(!basis.length)return '<span class="factor-chip">자료 부족 · 감점 계산 제한</span>';const factors=scoreFactors(basis);return factors.length?factors.map(f=>`<span class="factor-chip">${f.label} −${f.loss}</span>`).join(''):'<span class="factor-chip favorable">큰 감점 없음</span>';}
function renderHourlyDetail(r){$('hourlySelection').textContent=' · '+timeOnly(r.time);const overall=scoreCondition(r.score);const date=new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',month:'long',day:'numeric',weekday:'short'}).format(new Date(`${r.time}:00+09:00`));const forecastAir=r.air_quality_estimated;const measuredIndex=forecastAir?null:r.air_quality_index;const metrics=[['temperature_2m','기온',formatValue(r.temperature_2m,'°C',1),r.temperature_2m],['apparent_temperature','체감',formatValue(r.apparent_temperature,'°C',1),r.apparent_temperature],['relative_humidity_2m','습도',formatValue(r.relative_humidity_2m,'%'),r.relative_humidity_2m],['dew_point_2m','이슬점',formatValue(r.dew_point_2m,'°C',1),r.dew_point_2m],['precipitation_probability','강수확률',formatValue(r.precipitation_probability,'%'),r.precipitation_probability],['precipitation','강수량',formatValue(r.precipitation,' mm',1),r.precipitation],['wind_speed_10m','바람',formatValue(r.wind_speed_10m,' km/h',1),r.wind_speed_10m],['uv_index','UV',formatValue(r.uv_index,'',1),r.uv_index],['air_stagnation_index','대기정체',formatValue(r.air_stagnation_index,'',0),r.air_stagnation_index],['pm2_5','PM2.5 실측',formatValue(r.pm2_5,' μg/m³',1),r.pm2_5],['pm10','PM10 실측',formatValue(r.pm10,' μg/m³',1),r.pm10],['air_quality_index','통합대기지수',forecastAir?'미래 실측값 없음':formatValue(measuredIndex,''),measuredIndex]];const missingNote=r.missing?.length?`<p class="hourly-air-note">일부 정보 미반영: ${escapeHtml(r.missing.join(' · '))}</p>`:'';const forecastNote=forecastAir?`<p class="hourly-air-note">권역 PM 일일 예보: <strong>${escapeHtml(r.air_forecast_grade||'정보 없음')}</strong> · 시간별 통합대기지수 예보는 아닙니다.</p>`:'';$('hourlyDetail').innerHTML=`<div class="hourly-detail-heading"><strong>${date} · ${r.observed?`${timeOnly(r.observation_time)} 관측 반영`:'예보'}</strong><span class="hourly-score condition-${overall.key}">${r.score??'--'}점 · ${overall.label}</span></div><div class="hourly-metrics">${metrics.map(([key,label,value,raw])=>{const c=conditionFor(key,raw);return`<span class="condition-${c.key}"><small>${label}</small><strong>${value}</strong><em>${forecastAir&&key==='air_quality_index'?'시간별 값 없음':c.label}</em></span>`;}).join('')}</div>${forecastNote}${missingNote}`;}

function bestDeparture(date,rows){
 // Keep the comparison and the weekly cards independent of the selected tab.
 const {today,windows}=state.computed;
 if(windows&&date===today)return windows[0][0];
 if(windows&&date===addCalendarDays(today,1))return windows[1][0];
 return findBestRunningTimes(rows,1,state.duration)[0];
}
function unavailableDeparture(date){
 const midnight=Date.parse(addCalendarDays(date,1)+'T00:00:00+09:00');
 return Date.now()+state.duration*60000>midnight?'자정까지 남은 시간 부족':'연속 자료 부족';
}
function dailyComparison(){
 const {today,todayRows,tomorrowRows}=state.computed;
 const tomorrow=addCalendarDays(today,1);
 const a=bestDeparture(today,todayRows),b=bestDeparture(tomorrow,tomorrowRows);
 const describe=(date,block)=>block?`${timeOnly(block.start)}–${endLabel(block)} ${block.score}점`:unavailableDeparture(date);
 const windows=`${state.duration}분 최고 구간 · 오늘 ${describe(today,a)} · 내일 ${describe(tomorrow,b)}`;
 if(!a||!b)return windows+'. 두 날짜를 비교할 수 없습니다.';
 const diff=b.score-a.score;
 const summary=Math.max(a.score,b.score)<75?'두 날 모두 러닝 여건이 좋지 않습니다.':
   diff===0?'두 날의 점수가 같습니다.':`${diff>0?'내일':'오늘'}이 ${Math.abs(diff)}점 높습니다.`;
 const coverageToday=dailyCoverage(todayRows),coverageTomorrow=dailyCoverage(tomorrowRows);
 return `${windows}. ${summary} (일별 자료 오늘 ${coverageToday.hours}/${coverageToday.total}시간, 내일 ${coverageTomorrow.hours}/${coverageTomorrow.total}시간)`;
}
function renderCoach(c,best,alert){
 const airPoor=poorAir(c);
 const intensity=!Number.isFinite(c.score)?'자료 확인 후 결정':veryPoorAir(c)||c.score<60?'실내 운동 또는 휴식':airPoor||c.score<70?'짧고 가벼운 러닝':c.score<85?'대화 가능한 편안한 페이스':'평소 계획한 강도';
 const intensityDetail=!Number.isFinite(c.score)?'최신 날씨가 부족해 강도를 추천할 수 없습니다.':veryPoorAir(c)?'대기질이 매우 나쁨 구간입니다. 실내 대안을 먼저 고려하세요.':c.score<60?'현재 환경 점수가 낮아 야외 러닝에 신중하세요.':airPoor?'현재 측정된 대기질을 고려하세요.':c.score<70?'강도보다 편안한 움직임을 우선하세요.':c.score<85?'몸 상태에 맞춰 페이스를 조절하세요.':'날씨 외에 몸 상태도 확인하세요.';
 const difference=best&&Number.isFinite(c.score)?best.score-c.score:null;
 const timing=best&&difference===null?'자료 확인 후 결정':best?(difference>=5?`${timeOnly(best.start)} 이후 검토`:difference<=-5?'지금 출발도 고려':'시간 차이 크지 않음'):'남은 예보 없음';
 const timingDetail=best&&difference===null?'최신 현재 점수가 없어 추천 구간과 비교할 수 없습니다.':best?(difference>=5?`선택한 ${state.duration}분 구간의 예보 점수가 현재보다 ${difference}점 높습니다.`:difference<=-5?`현재 점수가 선택 구간보다 ${Math.abs(difference)}점 높습니다.`:`현재와 선택 구간의 예상 점수 차이는 ${Math.abs(difference)}점입니다.`):'남은 러닝 가능 시간대의 예보를 확인할 수 없습니다.';
 const reasons=Object.entries(c.deductions||runningScoreDeductions(c)).sort((a,b)=>b[1]-a[1]);
 const primary=reasons[0],factorInfo={temperature:['체감온도',temperatureFactorAdvice(c)],sunExposure:['햇빛 열부담(추정)','그늘이 적은 코스라면 페이스를 낮추거나 해가 약한 시간대를 선택하세요.'],dewPoint:['이슬점','후반부 체감 부담을 살펴보세요.'],humidity:['습도','땀 배출이 불편한지 살펴보세요.'],rain:['비','노면 상태를 확인하세요.'],wind:['바람','바람이 강한 구간을 확인하세요.'],airQuality:['대기질','측정된 미세먼지 수치를 다시 확인하세요.'],uv:['자외선','노출이 적은 시간대를 고려하세요.']};
 const factor=Number.isFinite(c.score)&&primary&&primary[1]>=1?factorInfo[primary[0]]:null;
 const badge=$('coachBadge');
 badge.hidden=!factor;
 badge.textContent=factor?`${factor[0]} −${Math.round(primary[1])}점`:'';
 const insights=[
   alert?['권역 특보 확인',alert]:best&&best.score<75?['선택 구간 주의',state.duration+'분 평균 '+best.score+'점 · '+scoreCondition(best.score).label]:[state.bestDay&&best?'내일 '+timeOnly(best.start)+' 비교':timing,timingDetail],
   alert?['현재 강도 판단 보류','발령 범위와 최신 측정값을 확인한 뒤 결정하세요.']:[intensity,Number.isFinite(c.score)&&c.score<60?intensityDetail:factor?`${factor[1]} ${intensityDetail}`:coachMessage(c,state.bestDay?null:best)],
   ['오늘과 내일 비교',dailyComparison()]
 ];
 $('coachInsights').innerHTML=insights.map(([title,detail])=>`<li class="coach-insight"><strong>${escapeHtml(title)}</strong><small>${escapeHtml(detail)}</small></li>`).join('');
}

function renderWeekly(w,hourly){
 const today=currentSeoulDate();
 const days=w.daily.time;
 const scores=days.map(date=>dailyScore(rowsForDate(hourly,date)));
 const forecast=days.map((date,index)=>({date,index,score:scores[index]}))
   .filter(({date,score})=>date>=today&&Number.isFinite(score))
   .sort((a,b)=>a.date.localeCompare(b.date))
   .slice(0,4)
   .map(day=>({...day,best:bestDeparture(day.date,rowsForDate(hourly,day.date))}));
 const cards=$('weeklyCards');
 $('weeklyIndex').textContent=forecast.length?'07 / '+forecast.length+'-DAY FORECAST':'07 / FORECAST';
 $('weeklyTitle').textContent=forecast.length?`향후 ${forecast.length}일 러닝 날씨`:'단기 러닝 날씨';
 $('forecastDetails').hidden=!forecast.length;
 if(!forecast.length){
   cards.replaceChildren();
   $('selectedDayDetail').replaceChildren();
   $('forecastSummary').textContent='표시할 수 있는 러닝 예보가 없습니다.';
   return;
 }
 cards.style.setProperty('--forecast-columns',String(forecast.length));
 const selected=(forecast.find(day=>day.date===state.selectedWeekDate)??forecast[0]).index;
 const bestScore=alertGuidance()?null:Math.max(...forecast.filter(day=>day.best?.score>=75).map(day=>day.best.score));
 const duration=state.duration+'분';
 const legend=Number.isFinite(bestScore)?`★는 ${duration} 기준 최고점입니다.`:`${duration} 점수는 각 날짜의 최고 구간 기준입니다.`;
 cards.innerHTML=forecast.map(({date,index,score,best})=>{
   const highlight=Number.isFinite(bestScore)&&best?.score===bestScore;
   const condition=scoreCondition(score);
   const weather=dailyForecastWeather(w.daily,index);
   const periodLabel=best?`최고 구간 ${best.score}점${highlight?' (전체 최고)':''}`:unavailableDeparture(date);
   return `<button type="button" class="day-card ${index===selected?'active':''}" data-day-index="${index}"
    aria-pressed="${index===selected}" aria-label="${monthDay(date)} 일별 ${score}점 ${condition.label} · ${duration} ${periodLabel} · ${weather}">
    <span class="forecast-day-heading">${date===today?'오늘':weekday(date)} ${Number(date.slice(-2))}</span>
    <strong><small class="daily-label">일별</small>${score}<small>점</small></strong>
    <span class="forecast-weather">${weather}</span>
    <span class="forecast-period${highlight?' forecast-best':''}">${highlight?'★ ':''}${duration} <b>${best?best.score+'점':'없음'}</b></span>
   </button>`;
 }).join('')+`<p class="forecast-key">일별 점수는 상위 시간대(최대 4개)의 평균입니다. ${legend}</p>`;
 const buttons=cards.querySelectorAll('.day-card');
 for(const button of buttons)button.addEventListener('click',()=>{
   const index=Number(button.dataset.dayIndex);
   state.selectedWeekDate=days[index];
   for(const item of buttons){
     item.classList.toggle('active',item===button);
     item.setAttribute('aria-pressed',String(item===button));
   }
   renderSelectedDay(index,w,hourly,scores);
 });
 renderSelectedDay(selected,w,hourly,scores);
}
function dailyForecastWeather(daily,index){
 const low=daily.temperature_2m_min?.[index];
 const high=daily.temperature_2m_max?.[index];
 const rain=daily.precipitation_probability_max?.[index];
 const temperature=Number.isFinite(low)&&Number.isFinite(high)?`${formatValue(low,'°',0)}/${formatValue(high,'°',0)}`:'기온 정보 없음';
 return `${temperature} · ${Number.isFinite(rain)?'비\u00a0'+formatValue(rain,'%'):'강수 정보 없음'}`;
}
function renderSelectedDay(i,w,hourly,scores){
 const date=w.daily.time[i],allRows=rowsForDate(hourly,date),available=Number.isFinite(scores[i]),condition=scoreCondition(scores[i]);
 if(!available){
   $('forecastSummary').textContent=`${monthDay(date)} · 일별 점수를 계산할 자료가 부족합니다.`;
   $('selectedDayDetail').replaceChildren();
   return;
 }
 const best=bestDeparture(date,allRows),stagnation=conditionFor('air_stagnation_index',w.daily.air_stagnation_index_max?.[i]);
 const label=`${date===currentSeoulDate()?'오늘':weekday(date)} ${Number(date.slice(-2))}`;
 const heading=best?.score>=75&&!alertGuidance()?'추천 러닝':best?'최고 구간':'출발 구간 없음';
 const value=best?`${timeOnly(best.start)}–${endLabel(best)} · ${best.score}점 · ${scoreCondition(best.score).label}`:unavailableDeparture(date);
 $('forecastSummary').innerHTML=`<strong>[${label}]</strong> ${state.duration}분 ${heading} · ${value}`;
 const missing=[...new Set(allRows.flatMap(r=>r.missing||[]))];
 const coverage=dailyCoverage(allRows);
 const low=w.daily.temperature_2m_min?.[i],high=w.daily.temperature_2m_max?.[i];
 const temperature=Number.isFinite(low)&&Number.isFinite(high)?`${formatValue(low,'°',0)}–${formatValue(high,'°C',0)}`:'정보 없음';
 const tiles=[['기온',temperature],['강수확률',formatValue(w.daily.precipitation_probability_max?.[i],'%')],['최대 UV',formatValue(w.daily.uv_index_max?.[i],'',1)],['대기정체',stagnation.label]];
 $('selectedDayDetail').innerHTML=`<div class="week-detail-header"><strong>${monthDay(date)} (${weekday(date)}) <span class="condition-text-${condition.key}">일별 ${scores[i]}점 · ${condition.label}</span></strong><small>기상청 단기예보 · ${coverage.hours}/${coverage.total}시간 자료 · 상위 ${Math.min(4,coverage.hours)}시간 평균${allRows.some(row=>row.forecast_interval_hours===3)?' · 3시간 간격 예보를 확장한 추정':''}</small></div><div class="week-detail-tiles">${tiles.map(([label,value])=>`<div><span>${label}</span><strong>${value}</strong></div>`).join('')}</div><div class="week-best"><span>${state.duration}분 ${heading}</span><strong>${value}</strong></div><div class="factor-row">${factorChips(allRows)}</div>${missing.length?`<p class="hourly-air-note">일부 시간대 미반영: ${escapeHtml(missing.join(" · "))}</p>`:""}`;
}
function renderWorkouts(c){
 const scores=workoutScores(c);
 const weather=[['현재',c.temperature_2m,'°C'],['체감',c.apparent_temperature,'°C'],['강수',c.precipitation_probability,'%']]
   .filter(([,value])=>Number.isFinite(value)).map(([label,value,unit])=>`${label} ${formatValue(value,unit,1)}`);
 $('workoutWeather').textContent=alertGuidance()?'환경 점수와 별도로 권역 특보 확인 필요':weather.length?`${weather.join(' · ')} 기준`:'';
 const workouts=[
   ['Easy','Easy Run','편안한 강도의 조깅'],
   ['Recovery','Recovery','가벼운 회복 조깅'],
   ['Long Run','Long Run','꾸준한 페이스로 거리 늘리기'],
   ['Tempo','Tempo Run','일정한 빠른 페이스 유지'],
   ['Interval','Interval','빠른 구간과 회복 구간 반복'],
   ['Race','Race Pace','목표 레이스 페이스 연습']
 ];
 $('workoutScores').innerHTML=workouts.map(([key,label,detail])=>{
   const score=scores[key];
   return `<div class="workout-row" data-workout-condition="${scoreCondition(score).key}">
     <span class="workout-label">${label} <small>${detail}</small></span>
     <strong>${Number.isFinite(score)?`${score}점`:'—'}</strong>
     <div class="bar" aria-hidden="true"><i style="width:${score??0}%"></i></div>
   </div>`;
 }).join('');
}
function renderGear(c){
 const gear=gearAdvice(c);
 $('gearAdvice').innerHTML=[['TOP','상의'],['BOTTOM','하의'],['ACC','추가']].map(([tag,label])=>
   `<div class="gear-item"><span>${tag} · ${label}</span><strong>${escapeHtml(gear[label])}</strong></div>`).join('');
}

function calculatorTemplate(){
 const pace=state.calcMode==='pace';
 const id=pace?'paceInput':'speedInput';
 $('calculatorInputs').innerHTML=`<div class="field">
   <label for="${id}">${pace?'페이스 (분:초/km)':'속도 (km/h)'}</label>
   <input id="${id}" type="text" inputmode="${pace?'numeric':'decimal'}" autocomplete="off" aria-describedby="${id}Hint calculatorError">
   <small id="${id}Hint">${pace?'숫자만 입력: 530 → 5:30, 600 → 6:00 · 5:30도 가능':'소수점 입력 가능: 10.5 km/h'}</small>
 </div>`;
 const input=$(id);
 input.value=state.calcInputs[state.calcMode];
 input.addEventListener('input',()=>{
   state.calcInputs[state.calcMode]=input.value;
   calculate(input,false);
 });
 input.addEventListener('blur',()=>calculate(input,true));
 input.addEventListener('keydown',event=>{
   if(event.key==='Enter')calculate(input,true);
 });
 calculate(input,true);
}
function calculate(input,finished){
 const isPace=state.calcMode==='pace';
 const value=input.value.trim();
 const speed=Number(value.replace(',','.'));
 const data=isPace?fromPace(parsePaceInput(value)):Number.isFinite(speed)?fromSpeed(speed):null;
 const valid=data&&data.paceSeconds>=120&&data.paceSeconds<=1800;
 const showError=Boolean(finished&&value&&!valid);
 input.setAttribute('aria-invalid',String(showError));
 $('calculatorError').textContent=!showError?'':isPace?'2:00~30:00 사이의 페이스를 입력해 주세요. 예) 530 또는 5:30':'속도를 2~30 km/h 범위로 입력해 주세요.';
 $('resultPace').textContent=valid?renderPace(data.paceSeconds):'--:--/km';
 $('resultSpeed').textContent=valid?round(data.speed,1)+' km/h':'-- km/h';
 $('splitResults').innerHTML=valid?Object.entries(data.splits).map(([n,s])=>
   `<div class="split-item"><span>${escapeHtml(n)}</span><strong>${secondsToClock(s)}</strong></div>`).join(''):'';
}

function initLocationMap(){
  if(state.map||!window.kakao?.maps)return;
  const center=new kakao.maps.LatLng(state.location.latitude,state.location.longitude);
  state.map=new kakao.maps.Map($('locationMap'),{center,level:5});
  state.marker=new kakao.maps.Marker({position:center,map:state.map});
}
function showLocationOnMap(loc){
  initLocationMap();if(!state.map)return;
  const position=new kakao.maps.LatLng(loc.latitude,loc.longitude);
  state.map.relayout();state.map.setCenter(position);state.map.setLevel(4);state.marker.setPosition(position);
}
function previewLocation(loc,button){
  state.selectedLocation=loc;showLocationOnMap(loc);$('locationConfirm').hidden=false;
  $('locationResults').querySelectorAll('.location-result').forEach(item=>{item.classList.toggle('selected',item===button);item.setAttribute('aria-pressed',String(item===button));});
  $('locationError').textContent=`${loc.address||loc.name} 위치를 확인한 뒤 사용 버튼을 눌러주세요.`;
}
function chooseLocation(loc){
  state.controller?.abort();
  Object.assign(state,{data:null,computed:null,location:loc,selectedWeekDate:null,hourlyDay:0,bestDay:0,
    hourlySelection:{},todaySun:null,selectedRunStart:null,alertReport:null,partialAlertReport:null,alertLocation:null});
  $('headerLocation').textContent=loc.name;
  $('currentScore').textContent='--';
  $('currentGrade').textContent='조회 중';
  $('currentGrade').className='grade-pill';
  $('currentWeatherCondition').className='score-condition-badge';
  $('currentWeatherCondition').textContent='조회 중';
  $('top').dataset.condition=$('currentWeatherCard').dataset.condition='unknown';
  $('scoreDataStatus').textContent=$('runNowMessage').textContent='선택한 지역의 자료를 조회하고 있습니다.';
  $('observationSource').textContent=loc.name+' 조회 중';
  $('bestTimesTitle').textContent='오늘 추천 시간';
  $('weeklyTitle').textContent='단기 러닝 날씨';
  $('weeklyIndex').textContent='07 / FORECAST';
  for(const id of ['currentScoreFactors','weatherMetrics','weatherDetails','weatherIcon','bestTimes','hourlyChart',
    'hourlyDetail','hourlyDataNote','hourlyTextAlternative','hourlySelection','weeklyCards','forecastSummary',
    'selectedDayDetail','coachInsights','workoutScores','gearAdvice','workoutWeather','alerts','airSourceDetail',
    'forecastSourceDetail','daylightLegend','daylightRunNote'])$(id).replaceChildren();
  for(const id of ['forecastDetails','coachBadge','bestHourly','bestOtherDay','hourlyNextDay','hourlyNow'])$(id).hidden=true;
  for(const id of ['sunrise','sunset','astronomicalDawn','astronomicalDusk','nauticalDawn','nauticalDusk','daylightBadge'])$(id).textContent='--';
  document.querySelectorAll('[data-hourly-day]').forEach((button,i)=>{
    button.classList.toggle('active',i===0);
    button.setAttribute('aria-pressed',String(i===0));
  });
  for(const id of ['heroTemp','heroFeels','heroHumidity','heroDew','heroWind','heroUv'])$(id).textContent='--';
  renderDepartureComparison();
  $('currentScoreScale').hidden=true;
  $('daylightTimeline').hidden=true;
  $('daylightLegend').hidden=true;
  $('daylightRunNote').hidden=true;
  $('daylightClock').textContent='';
  $('sunStatus').textContent='';
  $('environmentNotice').hidden=true;
  $('heroReferenceTime').textContent='';
  $('todayBestLabel').textContent='오늘 최고 구간';
  $('todayBestScore').textContent='';
  $('todayBestTime').textContent='조회 중';$('updatedAt').textContent='조회 중';
  state.selectedLocation=null;
  setStored('location',loc);
  $('locationDialog').close();
  void loadData(true);
}
const locationDialog=$('locationDialog');
let locationRequest=0;
function resetLocationSelection(){
  locationRequest++;
  state.selectedLocation=null;
  $('locationConfirm').hidden=true;
  $('locationResults').replaceChildren();
  $('locationError').textContent='';
}
function locate(){
  resetLocationSelection();
  const request=locationRequest;
  if(!navigator.geolocation){$('locationError').textContent='이 브라우저는 위치 기능을 지원하지 않습니다.';return;}
  $('locationError').textContent='현재 위치와 주소를 확인하고 있습니다…';
  navigator.geolocation.getCurrentPosition(async pos=>{
    if(request!==locationRequest||!locationDialog.open)return;
    const latitude=round(pos.coords.latitude,6),longitude=round(pos.coords.longitude,6);
    let loc;
    try{loc=await reverseGeocode(latitude,longitude);}
    catch{loc={name:'현재 위치',address:'현재 위치',region1:'',region2:'',latitude,longitude};}
    if(request===locationRequest&&locationDialog.open)chooseLocation(loc);
  },()=>{
    if(request===locationRequest&&locationDialog.open)$('locationError').textContent='위치를 확인할 수 없습니다. 지역 검색을 이용해 주세요.';
  },{timeout:15000,maximumAge:300000,enableHighAccuracy:true});
}
async function search(){
  resetLocationSelection();
  const request=locationRequest;
  const q=$('locationSearch').value.trim();
  if(q.length<2){$('locationError').textContent='주소나 장소명을 두 글자 이상 입력해 주세요.';return;}
  $('locationError').textContent='카카오에서 검색 중…';
  try{
    const results=await searchLocations(q);
    if(request!==locationRequest||!locationDialog.open)return;
    $('locationError').textContent=results.length?'검색 결과를 선택하면 지도에서 위치를 확인할 수 있습니다.':'검색 결과가 없습니다.';
    $('locationResults').innerHTML=results.map((r,i)=>`<button type="button" class="location-result" data-index="${i}" aria-pressed="false"><strong>${escapeHtml(r.name)}</strong><small>${escapeHtml([r.category,r.roadAddress||r.address].filter(Boolean).join(' · '))}</small></button>`).join('');
    const buttons=$('locationResults').querySelectorAll('button');
    buttons.forEach((button,i)=>button.addEventListener('click',()=>previewLocation(results[i],button)));
    if(results[0])previewLocation(results[0],buttons[0]);
  }catch(e){if(request===locationRequest&&locationDialog.open)$('locationError').textContent=e.message;}
}

mountDepartureComparison();
$('locationButton').addEventListener('click',()=>{
  resetLocationSelection();
  $('locationSearch').value='';
  locationDialog.showModal();
  $('locationSearch').focus();
  showLocationOnMap(state.location);
});
locationDialog.addEventListener('close',resetLocationSelection);
$('locationSearch').addEventListener('input',resetLocationSelection);
$('locationConfirm').addEventListener('click',()=>{if(state.selectedLocation)chooseLocation(state.selectedLocation);});
$('useMyLocation').addEventListener('click',locate);
$('searchLocation').addEventListener('click',search);
$('locationSearch').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();search();}});
$('refreshButton').addEventListener('click',()=>loadData(true));
$('themeButton').addEventListener('click',()=>selectDesign(document.documentElement.dataset.theme==='dark'?lightDesign:'night'));
document.querySelectorAll('[data-hourly-day]').forEach((b,i)=>b.addEventListener('click',()=>{
  if(state.computed){state.hourlyDay=i;renderHourly();}
}));
$('hourlyNextDay').addEventListener('click',()=>{state.hourlyDay=1;renderHourly();});
$('bestOtherDay').addEventListener('click',()=>{
  if(!state.computed)return;
  state.bestDay=1-state.bestDay;
  state.selectedRunStart=null;
  render();
});
$('bestHourly').addEventListener('click',()=>{
  const selected=state.computed?.selected;
  if(!selected)return;
  renderHourly(selected.start);
  $('hourlyTitle').closest('section').scrollIntoView({block:'start'});
});
$('hourlyNow').addEventListener('click',()=>{
  if(!state.computed)return;
  state.hourlyDay=0;
  delete state.hourlySelection[state.computed.today];
  renderHourly(null,true);
});
matchMedia('(max-width:700px)').addEventListener('change',()=>renderHourly());
const durations=[...document.querySelectorAll('[data-duration]')];
function setDuration(duration){
  state.duration=duration;
  for(const b of durations){
    const active=Number(b.dataset.duration)===duration;
    b.classList.toggle('active',active);
    b.setAttribute('aria-pressed',String(active));
  }
}
for(const b of durations)b.addEventListener('click',()=>{
  setDuration(Number(b.dataset.duration));
  setStored('runDuration',state.duration);
  if(state.data)render();
});
setDuration([30,60,120].includes(state.duration)?state.duration:60);
const modeTabs=[...document.querySelectorAll('[data-calc-mode]')];
for (const [index, tab] of modeTabs.entries()) {
  tab.addEventListener('click',()=>{
    state.calcMode=tab.dataset.calcMode;
    for (const option of modeTabs) {
      const selected=option===tab;
      option.classList.toggle('active',selected);
      option.setAttribute('aria-selected',String(selected));
      option.tabIndex=selected?0:-1;
    }
    $('calculatorPanel').setAttribute('aria-labelledby',tab.id);
    calculatorTemplate();
  });
  tab.addEventListener('keydown',event=>{
    const next={ArrowLeft:(index+modeTabs.length-1)%modeTabs.length,
      ArrowRight:(index+1)%modeTabs.length,Home:0,End:modeTabs.length-1}[event.key];
    if(next===undefined)return;
    event.preventDefault();
    modeTabs[next].focus();
    modeTabs[next].click();
  });
}
addEventListener('online',()=>loadData(true));
addEventListener('offline',()=>loadData(true));

calculatorTemplate();loadData();
setInterval(()=>{if(document.visibilityState==='visible'&&!state.loading&&Date.now()-(state.lastAttempt||0)>=10*60000)loadData();},60000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){updateClock();if(!state.loading&&Date.now()-(state.lastAttempt||0)>60000)loadData();}});
if('serviceWorker'in navigator)addEventListener('load',async()=>{try{const registration=await navigator.serviceWorker.register('./service-worker.js?v=64',{updateViaCache:'none'});registration.update();let reloading=false;navigator.serviceWorker.addEventListener('controllerchange',()=>{if(!reloading){reloading=true;location.reload();}});}catch{}});
