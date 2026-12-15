import {poll,refresh,refreshFleet,refreshLiveFormations,read,put} from './data.mjs';
import {handleAccountRequest,authenticateAccount,canAccessRecords,accountJson,corsHeaders} from './accounts.mjs';
import core from './core.cjs';
import stations from './stations.cjs';
import fleet from './fleet.cjs';
import {trafficInfo} from './traffic.mjs';
import {captureSchedules,enrichedTimeline,inferredDepot,schedulePoints} from './record-schedules.mjs';
import {fetchAtis,requestedAirports} from './swim-atis.mjs';
const {specialService}=core;
const {trajectoryPositions,buildTimeline}=stations;
const {mergeFleetStatus}=fleet;
const json=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json;charset=UTF-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
const publicJson=(v,status=200)=>new Response(JSON.stringify(v),{status,headers:{'Content-Type':'application/json;charset=UTF-8','Cache-Control':'public, max-age=60','Access-Control-Allow-Origin':'*','X-Content-Type-Options':'nosniff'}});
const AVIATION_FAMILY_USER_EMAIL='hanwaliner381@ezweb.ne.jp';
const normalizedEmail=value=>String(value||'').trim().toLowerCase();
function aviationAccess(user){
 if(user?.role==='owner')return {allowed:true,rawText:true};
 const allowed=!!user&&user.status==='approved'&&normalizedEmail(user.email)===AVIATION_FAMILY_USER_EMAIL;
 return {allowed,rawText:false};
}
function extractedAtisOnly(result){
 return {...result,items:(result.items||[]).map(({text,...item})=>item)};
}
const DEPOT_NAMES=Object.freeze({'羽倉崎':'羽倉崎検車区','住ノ江':'住ノ江検車区','千代田':'千代田工場','小原田':'小原田検車区'});
function cleanPlace(position){
 let text=String(position?.text||position?.current||'確認できません').replace(/駅/g,'').replace(/（(?:停車中|走行中)）/g,'').replace(/\s+/g,' ').trim();
 return text.replace(/付近$/,'').trim()||'確認できません';
}
function exactPlace(value){return !/[～・]|間$/.test(value)&&value!=='確認できません';}
function depotPlace(value){return exactPlace(value)&&DEPOT_NAMES[value]?DEPOT_NAMES[value]:value;}
function endpointPlace(value,side){
 if(exactPlace(value))return depotPlace(value);
 const stations=value.replace(/間$/,'').split('～').map(item=>item.trim()).filter(Boolean),candidate=side==='first'?stations[0]:stations.at(-1);
 return candidate&&DEPOT_NAMES[candidate]?DEPOT_NAMES[candidate]:value;
}
function specialEndpoint(special,side){
 const route=String(special?.route||'').split('→').map(value=>value.trim()).filter(Boolean),value=side==='first'?route[0]:route.at(-1);
 return value&&exactPlace(value)?depotPlace(value):null;
}
function scheduleTerminal(schedule,side,position){
 const departure=String(schedule?.departure||'').trim(),arrival=String(schedule?.arrival||'').trim();
 const terminal=side==='first'?departure:arrival;
 if(!terminal)return null;
 // 詳細APIが1駅分しか返せず「白鷺発・白鷺着」のようになった場合、
 // 実際にその駅で確認できた側だけを端点として採用する。
 if(departure&&arrival&&departure===arrival&&!cleanPlace(position).includes(terminal))return null;
 return terminal;
}
function displayRange(firstPosition,lastPosition,special){
 let first=endpointPlace(cleanPlace(firstPosition),'first'),last=endpointPlace(cleanPlace(lastPosition),'last');
 const knownFirst=specialEndpoint(special,'first'),knownLast=specialEndpoint(special,'last');
 if(special?.category==='chiyoda-entry-feeder'){
  const observed=cleanPlace(firstPosition);
  if(observed.includes('羽倉崎'))first=DEPOT_NAMES['羽倉崎'];
  else if(observed.includes('住ノ江'))first=DEPOT_NAMES['住ノ江'];
 }
 if(knownFirst&&special?.category!=='chiyoda-entry')first=knownFirst;
 if(knownLast)last=knownLast;
 return {first,last,text:`${first} → ${last}`};
}
function decodeEvent(e){
 const {second_payload,previous_payload,...event}=e,first=JSON.parse(e.first_payload||e.last_payload),second=second_payload?JSON.parse(second_payload):null,previous=previous_payload?JSON.parse(previous_payload):null,last=JSON.parse(e.last_payload);
 const firstPosition=trajectoryPositions(second?[first,second]:[first],{eventStart:true})[0],lastPositions=trajectoryPositions(previous?[previous,last]:[last],{eventEnd:true}),lastPosition=lastPositions.at(-1);
 const special=specialService(e.train_number,e.service_date),range=displayRange(firstPosition,lastPosition,special),schedule=e.saved_schedule?JSON.parse(e.saved_schedule):null;
 const official=schedulePoints(schedule,e.service_date),endpoints={};
 for(const side of ['first','last']){
  const position=side==='first'?firstPosition:lastPosition;
  const terminal=scheduleTerminal(schedule,side,position);
  const depot=inferredDepot(e,side==='first'?first:last,side);
  if(terminal){range[side]=depotPlace(terminal);const point=official.find(p=>p.station===terminal);if(point)endpoints[side]={...point,station:terminal};}
  // 始点側で車庫出庫を推定できた場合は、途中駅から始まる公式詳細より
  // 千代田・小原田・羽倉崎・住ノ江の出庫元を優先する。
  if(depot&&(side==='first'||!terminal||terminal===stations.stationName(depot.stationId))){range[side]=depot.station;endpoints[side]=depot;}
 }
 range.text=`${range.first} → ${range.last}`;
 return {...event,official_schedule:schedule,endpoint_times:endpoints,formation:JSON.parse(e.formation),baseline:JSON.parse(e.baseline),first_payload:first,last_payload:last,first_position:firstPosition,last_position:lastPosition,observed_range:{first:firstPosition,last:lastPosition,text:`初回：${firstPosition.text} ／ 最終：${lastPosition.text}`},display_range:range,special};
}
const eventSelect=`SELECT events.*,
 (SELECT value FROM meta WHERE key='schedule:'||events.id) AS saved_schedule,
 (SELECT payload FROM observations o WHERE o.event_id=events.id ORDER BY o.source_time,o.id LIMIT 1) AS first_payload,
 (SELECT payload FROM observations o WHERE o.event_id=events.id ORDER BY o.source_time,o.id LIMIT 1 OFFSET 1) AS second_payload,
 (SELECT payload FROM observations o WHERE o.event_id=events.id ORDER BY o.source_time DESC,o.id DESC LIMIT 1 OFFSET 1) AS previous_payload
 FROM events`;
export async function handle(request,env){
 const u=new URL(request.url),p=u.pathname,db=env.DB;
 try{
  if(p==='/api/traffic'){
   if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, OPTIONS'}});
   if(request.method!=='GET')return publicJson({error:'許可されていない操作です'},405);
   try{return publicJson(await trafficInfo());}
   catch{return new Response(JSON.stringify({error:'運行情報を取得できません'}),{status:503,headers:{'Content-Type':'application/json','Access-Control-Allow-Origin':'*','Cache-Control':'no-store'}});}
  }
  const accountResponse=await handleAccountRequest(request,env);
  if(accountResponse)return accountResponse;
  if(p==='/api/aviation/access'){
   if(request.method==='OPTIONS')return new Response(null,{status:204,headers:corsHeaders(request)});
   if(request.method!=='GET')return accountJson(request,{error:'許可されていない操作です'},405);
   const user=await authenticateAccount(request,env);
   if(!user)return accountJson(request,{error:'ログインが必要です'},401);
   return accountJson(request,aviationAccess(user));
  }
  if(p==='/api/aviation/atis'){
   if(request.method==='OPTIONS')return new Response(null,{status:204,headers:corsHeaders(request)});
   if(request.method!=='GET')return accountJson(request,{error:'許可されていない操作です'},405);
   const user=await authenticateAccount(request,env);
   if(!user)return accountJson(request,{error:'ログインが必要です'},401);
   const access=aviationAccess(user);
   if(!access.allowed)return accountJson(request,{error:'このアカウントは航空情報の利用対象ではありません'},403);
   const airports=requestedAirports(u.searchParams.get('airport'));
   if(!airports)return accountJson(request,{error:'空港コードを確認してください'},400);
   try{
    const result=await fetchAtis(db,env,airports);
    return accountJson(request,{...(access.rawText?result:extractedAtisOnly(result)),access:{rawText:access.rawText}});
   }
   catch(error){return accountJson(request,{error:error.message||'ATIS情報を取得できません',code:error.code||'SWIM_FETCH_FAILED'},error.status||503);}
  }
  if(p==='/api/patterns'||p.startsWith('/api/patterns/')){
   if(request.method==='OPTIONS')return new Response(null,{status:204,headers:corsHeaders(request)});
   const user=await authenticateAccount(request,env);
   if(!user)return accountJson(request,{error:'ログインが必要です'},401);
   if(!canAccessRecords(user))return accountJson(request,{error:'スジ一覧を閲覧する権限がありません'},403);
   if(request.method!=='GET')return accountJson(request,{error:'許可されていない操作です'},405);
   if(p==='/api/patterns'){
    const before=Number(u.searchParams.get('before')||Number.MAX_SAFE_INTEGER);
    if(!Number.isSafeInteger(before)||before<1)return accountJson(request,{error:'検索条件が不正です'},400);
    const rows=(await db.prepare(eventSelect+' WHERE events.id<? AND events.train_key NOT IN (?) ORDER BY events.id DESC LIMIT 100').bind(before,...core.IGNORED_TRAIN_KEYS).all()).results;
    const items=rows.map(decodeEvent).map(e=>({id:e.id,trainNumber:e.train_number,trainKey:e.train_key,serviceDate:e.service_date,group:e.group_name,firstSeen:e.first_seen,lastSeen:e.last_seen,scheduleVersion:e.official_schedule?.fetchedAt||null,formation:e.formation.text,range:e.display_range,firstStation:e.first_position.current,lastStation:e.last_position.current,special:e.special}));
    return accountJson(request,{items,next:rows.length===100?rows.at(-1).id:null});
   }
   const match=p.match(/^\/api\/patterns\/(\d+)$/);
   if(!match)return accountJson(request,{error:'見つかりません'},404);
   const id=Number(match[1]);
   if(!Number.isSafeInteger(id)||id<1)return accountJson(request,{error:'IDが不正です'},400);
   const event=await db.prepare(eventSelect+' WHERE events.id=?').bind(id).first();
   if(!event||core.ignoredTrain(event.train_key))return accountJson(request,{error:'記録が見つかりません'},404);
   const rows=(await db.prepare('SELECT source_time,payload FROM observations WHERE event_id=? ORDER BY source_time,id LIMIT 2001').bind(id).all()).results;
   // Use actual observations only here: known reference schedules must not be
   // presented as a recorded run. Never silently present a truncated history.
   if(rows.length>2000)return accountJson(request,{timeline:null,reason:'記録が長いため、元のログで確認してください'});
   const observations=rows.map(row=>({...row,payload:JSON.parse(row.payload)}));
   return accountJson(request,{timeline:enrichedTimeline(event,observations,event.saved_schedule?JSON.parse(event.saved_schedule):null,stations.observedTimeline(observations))});
  }
  if(p==='/api/live-formations'){
   if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Max-Age':'86400'}});
   if(request.method!=='GET')return publicJson({error:'許可されていない操作です'},405);
   return publicJson(await refreshLiveFormations(db,new Date()));
  }
  if(p==='/api/live-irregular'){
   if(request.method==='OPTIONS')return new Response(null,{status:204,headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Methods':'GET, OPTIONS','Access-Control-Max-Age':'86400'}});
   if(request.method!=='GET')return publicJson({error:'許可されていない操作です'},405);
   const cutoff=new Date(Date.now()-5*60000).toISOString(),rows=(await db.prepare('SELECT group_name,train_number,last_seen FROM events WHERE last_seen>=? ORDER BY last_seen DESC LIMIT 100').bind(cutoff).all()).results,items={};
   for(const row of rows){const trainKey=core.numberKey(row.train_number),special=specialService(row.train_number);items[`${row.group_name}:${trainKey}`]={trainNumber:row.train_number,label:special?.label||'定期外候補',category:special?.category||'candidate',lastSeen:row.last_seen};}
   return publicJson({fetchedAt:new Date().toISOString(),items});
  }
  if(p==='/api/fleet-status'){
   const user=await authenticateAccount(request,env);
   if(!user)return json({error:'編成状況表の閲覧にはログインが必要です'},401);
   if(!canAccessRecords(user))return json({error:'編成状況表を閲覧する権限がありません'},403);
   if(!['GET','POST'].includes(request.method))return json({error:'許可されていない操作です'},405);
   let snapshot=await read(db,'fleet-status');
   const stale=!snapshot||!Number.isFinite(Date.parse(snapshot.fetchedAt))||Date.now()-Date.parse(snapshot.fetchedAt)>3600000;
   if(request.method==='POST'||stale)snapshot=await refreshFleet(db,new Date());
   snapshot=snapshot||{fetchedAt:null,items:[]};
   const today=core.serviceDate(new Date());
   let live=await read(db,`live-formations:${today}`);
   const liveStale=!live||!Number.isFinite(Date.parse(live.fetchedAt))||Date.now()-Date.parse(live.fetchedAt)>900000;
   if(liveStale){try{live=await refreshLiveFormations(db,new Date());}catch(e){console.error('live formations refresh',e.message);}}
   const normalOperations=Object.values(live?.items||{}).map(item=>({formation:item.formation,serviceDate:live.serviceDate}));
   const rows=(await db.prepare(eventSelect+' ORDER BY events.last_seen DESC,events.id DESC LIMIT 500').all()).results,events=rows.map(decodeEvent).map(e=>({id:e.id,serviceDate:e.service_date,groupName:e.group_name,trainNumber:e.train_number,firstSeen:e.first_seen,lastSeen:e.last_seen,scheduleVersion:e.official_schedule?.fetchedAt||null,formation:e.formation,firstPosition:e.first_position,lastPosition:e.last_position,special:e.special}));
   return json(mergeFleetStatus(snapshot,events,normalOperations));
  }
  if(p.startsWith('/api/logs')){
   const user=await authenticateAccount(request,env);
   if(!user)return json({error:'ログ閲覧にはログインが必要です'},401);
   if(!canAccessRecords(user))return json({error:'ログを閲覧する権限がありません'},403);
   if(request.method!=='GET')return json({error:'許可されていない操作です'},405);
   if(p==='/api/logs/status'){
    const s=await read(db,'monitor')||{intervalSeconds:60,groups:{},lastSuccess:null};
    s.refresh=await read(db,'refresh');
    s.pending=(await db.prepare('SELECT COUNT(*) AS n FROM pending').first()).n;
    s.healthy=!!s.baseline&&!s.feedError&&!s.baselineError&&Date.now()-Date.parse(s.lastSuccess)<180000&&Object.keys(s.groups).length===2&&Object.values(s.groups).every(g=>!g.error);
    return json(s);
   }
   if(p==='/api/logs'){
    const date=u.searchParams.get('date')||'',group=u.searchParams.get('group')||'',q=(u.searchParams.get('q')||'').slice(0,80),before=Number(u.searchParams.get('before')||Number.MAX_SAFE_INTEGER);
    if((date&&!/^\d{4}-\d{2}-\d{2}$/.test(date))||(group&&!['nankai','koya'].includes(group))||!Number.isSafeInteger(before)||before<1)return json({error:'検索条件が不正です'},400);
    const ignored=core.IGNORED_TRAIN_KEYS;
    let sql=eventSelect+` WHERE events.id<?${ignored.length?` AND events.train_key NOT IN (${ignored.map(()=>'?').join(',')})`:''}`,args=[before,...ignored];
    if(date){sql+=' AND service_date=?';args.push(date);}if(group){sql+=' AND group_name=?';args.push(group);}
    if(q){sql+=' AND (train_number LIKE ? OR formation LIKE ? OR EXISTS(SELECT 1 FROM observations o WHERE o.event_id=events.id AND o.payload LIKE ?))';args.push(`%${q}%`,`%${q}%`,`%${q}%`);}
    const rows=(await db.prepare(sql+' ORDER BY id DESC LIMIT 100').bind(...args).all()).results,items=rows.map(decodeEvent);
    return json({items,next:items.length===100?items.at(-1).id:null});
   }
   const m=p.match(/^\/api\/logs\/(\d+)\/observations$/);
   if(m){const id=Number(m[1]),after=Number(u.searchParams.get('after')||0);if(!Number.isSafeInteger(id)||id<1||!Number.isSafeInteger(after)||after<0)return json({error:'IDが不正です'},400);
    const rows=(await db.prepare('SELECT * FROM observations WHERE event_id=? AND id>? ORDER BY id LIMIT 501').bind(id,after).all()).results,hasMore=rows.length>500,page=rows.slice(0,500),payloads=rows.map(r=>JSON.parse(r.payload)),positions=trajectoryPositions(payloads,{eventStart:after===0,eventEnd:!hasMore});
    return json({items:page.map((r,index)=>({...r,payload:payloads[index],position:positions[index]})),next:hasMore?page.at(-1).id:null});
   }
   const timelineMatch=p.match(/^\/api\/logs\/(\d+)\/timeline$/);
   if(timelineMatch){const id=Number(timelineMatch[1]);if(!Number.isSafeInteger(id)||id<1)return json({error:'IDが不正です'},400);
    const event=await db.prepare(eventSelect+' WHERE events.id=?').bind(id).first();if(!event)return json({error:'記録が見つかりません'},404);
    const rows=(await db.prepare('SELECT source_time,payload FROM observations WHERE event_id=? ORDER BY source_time,id LIMIT 2000').bind(id).all()).results.map(row=>({...row,payload:JSON.parse(row.payload)}));
    return json({timeline:enrichedTimeline(event,rows,event.saved_schedule?JSON.parse(event.saved_schedule):null,buildTimeline(rows,{trainNumber:event.train_number,serviceDate:event.service_date}))});
   }
   return json({error:'見つかりません'},404);
  }
  if(p.startsWith('/api/'))return json({error:'見つかりません'},404);
  if(p==='/'||p==='/logs.html'||p==='/logs'||p==='/logs.js'){
   u.pathname=p==='/logs.js'?'/logs.js':'/logs.html';return env.ASSETS.fetch(new Request(u,request));
  }
  return json({error:'見つかりません'},404);
 }catch(e){console.error('request failed',e.message);const body={error:'データを取得できません。時間をおいて再試行してください'};return p.startsWith('/api/patterns')?accountJson(request,body,503):json(body,503);}
}
export default {
 fetch:handle,
 async scheduled(event,env){
  const now=new Date(event.scheduledTime);
  if(event.cron==='*/15 * * * *'){
   try{await refresh(env.DB,now);}catch(e){console.error('baseline refresh',e.message);await put(env.DB,'refresh',{error:e.message,attemptedAt:now.toISOString()}).run();throw e;}
   try{const snapshot=await read(env.DB,'fleet-status');if(!snapshot||now-Date.parse(snapshot.fetchedAt)>3600000)await refreshFleet(env.DB,now);}catch(e){console.error('fleet refresh',e.message);}
   try{await refreshLiveFormations(env.DB,now);}catch(e){console.error('live formations refresh',e.message);}
  }else{
   // SQL lease avoids double processing if scheduled executions overlap.
   const minute=Math.floor(event.scheduledTime/60000),lease=await env.DB.prepare(`INSERT OR IGNORE INTO meta(key,value) VALUES (?,?)`).bind('lease:'+minute,JSON.stringify(now.toISOString())).run();
   if(!lease.meta.changes)return;
   try{await poll(env.DB,now,undefined,8);}catch(e){console.error('monitor',e.message);await put(env.DB,'monitor',{lastPoll:now.toISOString(),lastSuccess:null,intervalSeconds:60,groups:{},feedError:e.message}).run();throw e;}
   finally{await env.DB.prepare("DELETE FROM meta WHERE key LIKE 'lease:%' AND key<?").bind('lease:'+(minute-60)).run();}
   try{await captureSchedules(env.DB,now);}catch(e){console.error('schedule capture',e.message);}
  }
 }
};
