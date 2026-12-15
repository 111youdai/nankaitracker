import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import worker,{handle} from '../worker.mjs';
import {poll,classify,baseline,put,refresh,refreshFleet,refreshLiveFormations,liveFormationMap,diagramForDay,read} from '../data.mjs';
import {issueAccountToken,authenticateAccount} from '../accounts.mjs';
import core from '../core.cjs';
import stations from '../stations.cjs';
import fleet from '../fleet.cjs';
import {captureSchedules,inferredDepot} from '../record-schedules.mjs';

test('公式時刻の保存を含めても毎分のSQL予算を守る',async()=>{
 const db=database();try{
  await seed(db);db.count=0;
  await poll(db,now,async()=>feed(Array.from({length:40},(_,i)=>t(String(9900+i)))),8);
  await captureSchedules(db,now,async()=>Response.json({departure_station_name:'なんば',arrival_station_name:'和歌山市',station_infos:[{station_name:'和歌山市',arrival_time:'01:52'}]}));
  assert.ok(db.count+2<=50,db.count); // lease insertion and cleanup
 }finally{db.raw.close();}
});

test('ログAPIで最終在線地点と公式終着予定を分けて返す',async()=>{
 const db=database();try{
  await seed(db);await poll(db,now,async()=>feed([t('8871',{station_id:40,direction:'down'})]));
  const event=await db.prepare('SELECT * FROM events').first();
  await put(db,'schedule:'+event.id,{fetchedAt:at,departure:'なんば',arrival:'和歌山市',stops:[{station:'和歌山市',arrival:'01:52'}]}).run();
  const env={DB:db,ACCOUNT_SESSION_SECRET:accountSecret},headers=await accountHeaders(db,env);
  const body=await (await handle(new Request('https://example.com/api/logs',{headers}),env)).json();
  assert.equal(body.items[0].display_range.last,'和歌山市');
  assert.equal(body.items[0].last_position.current,'紀ノ川駅');
  assert.equal(body.items[0].endpoint_times.last.kind,'official');
  const response=await (await handle(new Request(`https://example.com/api/logs/${event.id}/timeline`,{headers}),env)).json();
  assert.equal(response.timeline.points.at(-1).station,'和歌山市');
 }finally{db.raw.close();}
});

test('閉じたログの区間は壊れた1駅時刻表より車庫出庫と実測終点を優先する',async()=>{
 const db=database();try{
  const first=t('8380',{line_id:2,station_id:117,next_station_id:77,direction:'up'}),last=t('8380',{line_id:2,station_id:110,next_station_id:null,direction:'up'}),form=JSON.stringify(core.formation(last));
  await db.prepare('INSERT INTO events(service_date,group_name,train_key,train_number,first_seen,last_seen,formation,baseline,last_payload) VALUES (?,?,?,?,?,?,?,?,?)').bind('2026-12-14','koya','8380','8380','2026-12-14T04:50:51.000Z','2026-12-14T05:04:50.000Z',form,'[]',JSON.stringify(last)).run();
  const event=await db.prepare('SELECT id FROM events').first();
  for(const [time,payload] of [['2026-12-14T04:50:51.000Z',first],['2026-12-14T05:04:50.000Z',last]])await db.prepare('INSERT INTO observations(event_id,source_time,observed_at,payload) VALUES (?,?,?,?)').bind(event.id,time,time,JSON.stringify(payload)).run();
  await put(db,'schedule:'+event.id,{fetchedAt:at,departure:'白鷺',arrival:'白鷺',stops:[{station:'白鷺',arrival:'14:06',departure:'14:06'}]}).run();
  const env={DB:db,ACCOUNT_SESSION_SECRET:accountSecret},headers=await accountHeaders(db,env),body=await (await handle(new Request('https://example.com/api/logs',{headers}),env)).json(),item=body.items[0];
  assert.equal(item.display_range.text,'千代田 → 白鷺');
  assert.equal(item.endpoint_times.first.station,'千代田');
  assert.equal(item.endpoint_times.last.station,'白鷺');
 }finally{db.raw.close();}
});

test('途中駅始発の公式詳細より千代田・小原田・本線車庫の出庫推定を優先する',()=>{
 const event=(group,number='9991')=>({group_name:group,train_number:number,service_date:'2026-12-14',first_seen:'2026-12-14T11:15:00.000Z',last_seen:'2026-12-14T11:15:00.000Z'});
 assert.equal(inferredDepot(event('koya','9474'),{station_id:117,direction:'up'},'first').station,'千代田');
 assert.equal(inferredDepot(event('koya'),{station_id:126,direction:'up'},'first').station,'小原田');
 assert.equal(inferredDepot(event('nankai'),{station_id:29,direction:'up'},'first').station,'羽倉崎検車区');
 assert.equal(inferredDepot(event('nankai'),{station_id:7,direction:'down'},'first').station,'住ノ江検車区');
});
function database(){
 const raw=new DatabaseSync(':memory:');raw.exec(readFileSync(new URL('../schema.sql',import.meta.url),'utf8'));
 const db={count:0,raw,prepare(sql){const stmt={args:[],bind(...args){this.args=args;return this;},async first(){db.count++;return raw.prepare(sql).get(...this.args)||null;},async all(){db.count++;return {results:raw.prepare(sql).all(...this.args)};},async run(){db.count++;const r=raw.prepare(sql).run(...this.args);return {success:true,meta:{changes:Number(r.changes)}};}};return stmt;},async batch(stmts){raw.exec('BEGIN');try{const result=[];for(const s of stmts)result.push(await s.run());raw.exec('COMMIT');return result;}catch(e){raw.exec('ROLLBACK');throw e;}}};return db;
}
const now=new Date('2026-10-28T16:00:10Z'),at='2026-10-28T16:00:00.000Z';
const accountSecret='test-account-secret-with-enough-entropy';
const t=(n='9991',extra={})=>({line_id:1,train_number:n,train_length_id:4,car_numbers:[8310,0],car_counts:[4,0],station_id:28,...extra});
function feed(trains=[t()]){return {trains,nankai_update_date:'2026/10/29',nankai_update_time:'01:00:00',koya_update_date:'2026/10/29',koya_update_time:'01:00:00'};}
async function seed(db){for(const g of ['nankai','koya']){await put(db,'revisions:'+g,{revisions:['2026-03-28'],checkedAt:at}).run();for(const id of ['weekday','holiday'])await db.prepare('INSERT INTO baselines VALUES (?,?,?,?,?)').bind(g,id,'2026-03-28',at,JSON.stringify({numbers:['201'],branch:[],lines:[]})).run();}}
const enqueue=async(db,trains,ts=at,group='nankai',day='2026-10-28')=>db.prepare('INSERT OR IGNORE INTO pending(group_name,source_time,service_date,payload) VALUES (?,?,?,?)').bind(group,ts,day,JSON.stringify({observedAt:ts,trains})).run();
test('スジ一覧は既存ログ・追加履歴を自動反映し、閲覧権限とCORSを守る',async()=>{
 const db=database();try{
  await seed(db);
  const env={DB:db,ACCOUNT_SESSION_SECRET:accountSecret},headers={...await accountHeaders(db,env),Origin:'https://111youdai.github.io'};
  const req=path=>new Request('https://example.com'+path,{headers});
  assert.equal((await handle(new Request('https://example.com/api/patterns'),env)).status,401);
  assert.equal((await handle(req('/api/patterns'),env)).headers.get('access-control-allow-origin'),headers.Origin);
  assert.deepEqual((await (await handle(req('/api/patterns'),env)).json()).items,[]);
  await poll(db,now,async()=>feed([t('9185',{station_id:118,line_id:2,direction:'down',next_station_id:null})]));
  const event=await db.prepare('SELECT * FROM events').first();
  await db.prepare('INSERT INTO observations(event_id,source_time,observed_at,payload) VALUES (?,?,?,?)').bind(event.id,'2026-10-28T16:16:00Z','2026-10-28T16:16:00Z',JSON.stringify(t('9185',{station_id:126,line_id:2,direction:'down',next_station_id:null}))).run();
  const list=await (await handle(req('/api/patterns'),env)).json();
  assert.equal(list.items[0].trainNumber,'9185');
  const timeline=(await (await handle(req('/api/patterns/'+event.id),env)).json()).timeline;
  assert.equal(timeline.method,'observations-distance');assert.ok(timeline.points.some(x=>x.station==='河内長野'));
  const member=await approvedAccount(db,{email:'position@example.com',role:'member'}),token=await issueAccountToken(member,accountSecret);
  for(const path of ['/api/patterns','/api/patterns/'+event.id])assert.equal((await handle(new Request('https://example.com'+path,{headers:{Authorization:`Bearer ${token}`}}),env)).status,403);
  const preflight=await handle(new Request('https://example.com/api/patterns',{method:'OPTIONS',headers:{Origin:headers.Origin}}),env);assert.equal(preflight.status,204);
 }finally{db.raw.close();}
});
async function approvedAccount(db,{email='owner@example.com',name='Owner',role='owner'}={}){
 await db.prepare('INSERT INTO users(email,display_name,password_salt,password_hash,password_iterations,role,status,session_version,created_at,approved_at) VALUES (?,?,?,?,?,?,?,?,?,?)').bind(email,name,'AA','AA',1,role,'approved',1,at,at).run();
 return db.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
}
async function accountHeaders(db,env){const user=await approvedAccount(db);return {Authorization:`Bearer ${await issueAccountToken(user,env.ACCOUNT_SESSION_SECRET)}`};}
test('通常列車・0088除外、重複抑止・系統分離',async()=>{const db=database();try{await seed(db);await poll(db,now,async()=>feed([t('0201'),t('0088'),t(),t('9991',{line_id:2})]));assert.equal((await db.prepare('SELECT * FROM events').all()).results.length,2);assert.equal((await db.prepare('SELECT * FROM observations').all()).results.length,2);await poll(db,now,async()=>feed([t('0201'),t('0088'),t(),t('9991',{line_id:2})]));assert.equal((await db.prepare('SELECT * FROM observations').all()).results.length,2);}finally{db.raw.close();}});
test('編成変更履歴・後の欠損で確認済み編成を消さない',async()=>{const db=database();try{await seed(db);const b=await baseline(db,'2026-10-28',now);for(const [i,car]of [8310,8311,0].entries()){await enqueue(db,[t('9991',{car_numbers:[car,0]})],`2026-10-28T16:0${i}:00.000Z`);await classify(db,await db.prepare('SELECT * FROM pending').first(),b);}assert.match((await db.prepare('SELECT * FROM events').first()).formation,/8311/);assert.equal((await db.prepare('SELECT COUNT(*) n FROM observations').first()).n,3);}finally{db.raw.close();}});
test('Hub準備前は保留、準備後に回収・古い配信は除外',async()=>{const db=database();try{let s=await poll(db,now,async()=>feed());assert.ok(s.baselineError);assert.equal((await db.prepare('SELECT COUNT(*) n FROM events').first()).n,0);await seed(db);await poll(db,now,async()=>feed());assert.equal((await db.prepare('SELECT COUNT(*) n FROM events').first()).n,1);s=await poll(db,new Date(+now+600000),async()=>feed());assert.ok(s.groups.nankai.error);}finally{db.raw.close();}});
test('Freeの50クエリ以内に分割、残りは次回処理',async()=>{const db=database();try{await seed(db);db.count=0;await poll(db,now,async()=>feed(Array.from({length:40},(_,i)=>t(String(9900+i)))));assert.ok(db.count<=48,db.count);assert.equal((await db.prepare('SELECT COUNT(*) n FROM events').first()).n,10);const p=await db.prepare("SELECT * FROM pending WHERE group_name='nankai'").first();assert.equal(JSON.parse(p.payload).trains.length,30);await poll(db,now,async()=>feed([]));assert.equal((await db.prepare('SELECT COUNT(*) n FROM events').first()).n,20);}finally{db.raw.close();}});
test('バックログは新着より速く処理できる',async()=>{const db=database();try{await seed(db);for(let i=0;i<6;i++)await enqueue(db,[t('0201')],`2026-10-28T15:5${i}:00.000Z`);await poll(db,now,async()=>feed([]));assert.equal((await db.prepare('SELECT COUNT(*) n FROM pending').first()).n,2);}finally{db.raw.close();}});
test('D1バッチ失敗でも照合待ちは失われない',async()=>{const db=database();try{await seed(db);await enqueue(db,[t()]);const row=await db.prepare('SELECT * FROM pending').first(),b=await baseline(db,'2026-10-28',now);db.raw.exec("CREATE TRIGGER fail_insert BEFORE INSERT ON observations BEGIN SELECT RAISE(ABORT,'test failure'); END;");await assert.rejects(classify(db,row,b));assert.equal((await db.prepare('SELECT COUNT(*) n FROM events').first()).n,0);assert.equal((await db.prepare('SELECT COUNT(*) n FROM pending').first()).n,1);}finally{db.raw.close();}});
test('アカウント登録、管理者承認、ログAPI認証、利用停止',async()=>{const db=database();try{
 const env={DB:db,ACCOUNT_SESSION_SECRET:accountSecret,ACCOUNT_SETUP_CODE:'first-owner-code',ASSETS:{fetch:async()=>new Response('page')}};
 await put(db,'fleet-status',{fetchedAt:new Date().toISOString(),items:[]}).run();
 const origin={'Content-Type':'application/json','Origin':'https://111youdai.github.io'};
 const request=(path,body,token='')=>handle(new Request('https://example.com'+path,{method:'POST',headers:{...origin,...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify(body)}),env);
 const setup=await handle(new Request('https://example.com/api/account/setup-status',{headers:{Origin:'https://111youdai.github.io'}}),env);
 assert.equal((await setup.json()).needsOwner,true);assert.equal(setup.headers.get('access-control-allow-origin'),'https://111youdai.github.io');
 assert.equal((await request('/api/account/register',{displayName:'Owner',email:'owner@example.com',password:'long-password',setupCode:'wrong'})).status,401);
 const ownerResponse=await request('/api/account/register',{displayName:'Owner',email:'owner@example.com',password:'long-password',setupCode:'first-owner-code'}),ownerData=await ownerResponse.json();
 assert.equal(ownerResponse.status,201);assert.equal(ownerData.user.role,'owner');assert.equal(ownerData.user.accessLevel,'records');assert.ok(ownerData.token);
 for(const path of ['/api/logs','/api/logs/status','/api/logs/1/observations','/api/fleet-status'])assert.equal((await handle(new Request('https://example.com'+path),env)).status,401);
 for(const path of ['/api/logs','/api/logs/status','/api/logs/1/observations','/api/fleet-status'])assert.equal((await handle(new Request('https://example.com'+path,{headers:{Authorization:'Bearer '+ownerData.token}}),env)).status,200);
 assert.equal(await authenticateAccount(new Request('https://example.com',{headers:{Authorization:'Bearer '+ownerData.token+'x'}}),env),null);
 const pendingResponse=await request('/api/account/register',{displayName:'Member',email:'member@example.com',password:'member-password'}),pending=await pendingResponse.json();
 assert.equal(pending.approved,false);assert.equal((await request('/api/account/login',{email:'member@example.com',password:'member-password'})).status,403);
 const users=await (await handle(new Request('https://example.com/api/account/admin/users',{headers:{Authorization:'Bearer '+ownerData.token}}),env)).json(),member=users.items.find(user=>user.email==='member@example.com');
 assert.equal(member.status,'pending');
 assert.equal((await request(`/api/account/admin/users/${member.id}`,{status:'approved'},ownerData.token)).status,200);
 const memberLogin=await request('/api/account/login',{email:'member@example.com',password:'member-password'}),memberData=await memberLogin.json();assert.ok(memberData.token);
 assert.equal(memberData.user.accessLevel,'position');
 assert.equal((await handle(new Request('https://example.com/api/logs',{headers:{Authorization:'Bearer '+memberData.token}}),env)).status,403);
 assert.equal((await handle(new Request('https://example.com/api/fleet-status',{headers:{Authorization:'Bearer '+memberData.token}}),env)).status,403);
 assert.equal((await request(`/api/account/admin/users/${member.id}`,{accessLevel:'records'},ownerData.token)).status,200);
 assert.equal((await handle(new Request('https://example.com/api/logs',{headers:{Authorization:'Bearer '+memberData.token}}),env)).status,200);
 assert.equal((await request(`/api/account/admin/users/${member.id}`,{accessLevel:'position'},ownerData.token)).status,200);
 assert.equal((await handle(new Request('https://example.com/api/logs',{headers:{Authorization:'Bearer '+memberData.token}}),env)).status,403);
 assert.equal((await request(`/api/account/admin/users/${member.id}`,{status:'disabled'},ownerData.token)).status,200);
 assert.equal(await authenticateAccount(new Request('https://example.com',{headers:{Authorization:'Bearer '+memberData.token}}),env),null);
 assert.equal((await handle(new Request('https://example.com/.env'),env)).status,404);
 }finally{db.raw.close();}});

test('運用Hubの編成状況を両数別にまとめ、列車ログから入出場を推定する',()=>{
 const snapshot=fleet.buildHubFleet({nankai:{'1006F':{caption:'千代田工場入場中',unavailable:1},'1007F':{caption:'羽倉崎検車区にて留置中',unavailable:1},'9001F':{caption:'',unavailable:0}},koya:{'12002F':{caption:'千代田工場へ入場中',unavailable:0}}},{nankai:{formations:{'1006F':{cars:[1,2,3,4,5,6],series_name:'1000系'},'1007F':{cars:[1,2,3,4,5,6]},'9001F':{cars:[1,2]} }},koya:{formations:{'12002F':{cars:[1,2,3,4],series_name:'12000系'}}}},'2026-10-29T15:00:00.000Z');
 assert.deepEqual(snapshot.items.map(x=>x.formation).sort(),['1006F','1007F','12002F']);
 const make=(id,trainNumber,lastSeen,first,last)=>({id,serviceDate:'2026-10-29',groupName:'koya',trainNumber,firstSeen:lastSeen,lastSeen,formation:{verified:true,numbers:[2039,0],counts:[2,0]},firstPosition:{text:first},lastPosition:{text:last},special:null});
 const merged=fleet.mergeFleetStatus(snapshot,[make(1,'9474','2026-10-29T11:18:00.000Z','千代田工場','なんば駅（停車中）'),make(2,'8073','2026-10-29T12:28:00.000Z','なんば駅（停車中）','住ノ江駅（停車中）')]);
 assert.equal(merged.items.find(x=>x.formation==='1006F').category,'6両（固定）');
 assert.equal(merged.items.find(x=>x.formation==='12002F').category,'特急車・その他');
 const inferred=merged.items.find(x=>x.formation==='2039F');assert.equal(inferred.source,'log');assert.equal(inferred.kind,'out');assert.match(inferred.status,/9474レ.*最新は8073レ.*住ノ江駅/);
});

test('翌日以降の通常運用を確認した編成は入場中を除いて編成状況から外す',()=>{
 const snapshot=fleet.buildHubFleet({nankai:{'1006F':{caption:'千代田工場入場中',unavailable:1},'1007F':{caption:'羽倉崎検車区にて留置中',unavailable:1}},koya:{}},{nankai:{formations:{'1006F':{cars:[1,2,3,4,5,6]},'1007F':{cars:[1,2,3,4,5,6]}}},koya:{formations:{}}},'2026-10-29T15:00:00.000Z');
 const make=(id,number,formation,lastSeen,first,last)=>({id,serviceDate:'2026-10-29',groupName:'koya',trainNumber:number,firstSeen:lastSeen,lastSeen,formation:{verified:true,numbers:[formation,0],counts:[2,0]},firstPosition:{text:first},lastPosition:{text:last},special:null});
 const events=[make(1,'9474',2039,'2026-10-29T11:18:00.000Z','千代田工場','なんば駅'),make(2,'8673',2040,'2026-10-29T12:18:00.000Z','なんば駅','千代田工場')];
 const operations=[{formation:'1007F',serviceDate:'2026-10-30'},{formation:'2039F+2040F',serviceDate:'2026-10-30'}];
 const merged=fleet.mergeFleetStatus(snapshot,events,operations);
 assert.equal(merged.items.some(item=>item.formation==='1007F'),false);
 assert.equal(merged.items.some(item=>item.formation==='2039F'),false);
 assert.equal(merged.items.some(item=>item.formation==='1006F'&&item.kind==='works'),true);
 assert.equal(merged.items.some(item=>item.formation==='2040F'&&item.kind==='works'),true);
});

test('編成状況APIはHub記載と保存済み列車ログを統合する',async()=>{const db=database();try{
 const snapshot=fleet.buildHubFleet({nankai:{'1006F':{caption:'千代田工場入場中',unavailable:1}},koya:{}},{nankai:{formations:{'1006F':{cars:[1,2,3,4,5,6]}}},koya:{formations:{}}},new Date().toISOString());await put(db,'fleet-status',snapshot).run();
 const current=new Date(),today=core.serviceDate(current);await put(db,`live-formations:${today}`,{serviceDate:today,fetchedAt:current.toISOString(),items:{}}).run();
 const common={line_id:2,train_length_id:2,car_numbers:[2039,0],car_counts:[2,0],direction:'up'},payloads=[t('9474',{...common,station_id:118,next_station_id:78}),t('9474',{...common,station_id:117,next_station_id:77}),t('9474',{...common,station_id:116,next_station_id:76}),t('9474',{...common,station_id:116,next_station_id:null})],last=payloads.at(-1),form=JSON.stringify(core.formation(last));
 await db.prepare('INSERT INTO events(service_date,group_name,train_key,train_number,first_seen,last_seen,formation,baseline,last_payload) VALUES (?,?,?,?,?,?,?,?,?)').bind('2026-10-29','koya','9474','9474','2026-10-29T11:15:00.000Z','2026-10-29T11:18:00.000Z',form,'[]',JSON.stringify(last)).run();const event=await db.prepare('SELECT id FROM events').first();for(const [index,payload] of payloads.entries()){const source=`2026-10-29T11:${15+index}:00.000Z`;await db.prepare('INSERT INTO observations(event_id,source_time,observed_at,payload) VALUES (?,?,?,?)').bind(event.id,source,source,JSON.stringify(payload)).run();}
 const env={DB:db,ACCOUNT_SESSION_SECRET:accountSecret,ASSETS:{fetch:async()=>new Response('page')}},headers=await accountHeaders(db,env),response=await handle(new Request('https://example.com/api/fleet-status',{headers}),env),body=await response.json();assert.equal(response.status,200);assert.ok(body.items.some(x=>x.formation==='1006F'&&x.source==='hub'));assert.ok(body.items.some(x=>x.formation==='2039F'&&x.kind==='out'));
 }finally{db.raw.close();}});

test('編成状況のHubスナップショットをD1へ更新する',async()=>{const db=database();try{const calls=[];const request=async(endpoint,{railroad_id})=>{calls.push(`${railroad_id}:${endpoint}`);if(endpoint==='formation_overviews')return railroad_id==='nankai'?{'1006F':{caption:'千代田工場入場中',unavailable:1}}:{};return {formations:railroad_id==='nankai'?{'1006F':{cars:[1,2,3,4,5,6]}}:{}};};const result=await refreshFleet(db,now,request);assert.equal(result.items[0].formation,'1006F');assert.equal((await read(db,'fleet-status')).items[0].cars,6);assert.equal(calls.length,4);}finally{db.raw.close();}});
test('運用Hubの当日投稿を運用表から列番別の編成へ変換する',async()=>{
 const table={operations:{'4-6899':{trains:[{train_number:'8048',line_id:'honsen'},{train_number:'_6899__1',line_id:'honsen'},{train_number:'06899',line_id:'honsen'}]},'4-0000':{trains:[{train_number:'0001',line_id:'honsen'}]}}};
 const mapped=liveFormationMap(table,{'4-6899':{formations:'8312F',posts_count:2},'4-0000':{formations:'',posts_count:1}},'nankai');
 assert.equal(mapped['8048'].formation,'8312F');assert.equal(mapped['6899'].formation,'8312F');assert.equal(mapped['1'],undefined);assert.equal(mapped['8048'].source,'unyohub');
 assert.equal(diagramForDay('2026-10-30'),'weekday');assert.equal(diagramForDay('2026-10-31'),'holiday');assert.equal(diagramForDay('2026-10-12'),'holiday');
 const db=database();try{const calls=[];const request=async(endpoint,p)=>{calls.push(`${p.railroad_id}:${endpoint}`);if(endpoint==='diagram_revisions')return ['2024-12-21'];if(endpoint==='operation_table')return table;return {'4-6899':{formations:p.railroad_id==='nankai'?'8312F':'2039F',posts_count:1}};};const result=await refreshLiveFormations(db,new Date('2026-10-30T12:00:00Z'),request);assert.equal(result.items['nankai:6899'].formation,'8312F');assert.equal(result.items['koya:6899'].formation,'2039F');assert.equal(result.serviceDate,'2026-10-30');assert.equal(calls.length,6);await refreshLiveFormations(db,new Date('2026-10-30T12:01:00Z'),request);assert.equal(calls.length,6);}finally{db.raw.close();}
});
test('在線画面用の編成照合APIはパスワードなしでキャッシュを返す',async()=>{const db=database();try{const current=new Date(),day=core.serviceDate(current),snapshot={serviceDate:day,diagram:'weekday',fetchedAt:current.toISOString(),items:{'nankai:6537':{formation:'9511F',source:'unyohub'}}};await put(db,`live-formations:${day}`,snapshot).run();const response=await handle(new Request('https://example.com/api/live-formations'),{DB:db,ASSETS:{fetch:async()=>new Response('page')}}),body=await response.json();assert.equal(response.status,200);assert.equal(body.items['nankai:6537'].formation,'9511F');assert.equal(response.headers.get('access-control-allow-origin'),'*');}finally{db.raw.close();}});
test('在線画面用の定期外判定APIは直近の候補をパスワードなしで返す',async()=>{const db=database();try{const current=new Date(),payload=t('8673',{line_id:2}),form=JSON.stringify(core.formation(payload));await db.prepare('INSERT INTO events(service_date,group_name,train_key,train_number,first_seen,last_seen,formation,baseline,last_payload) VALUES (?,?,?,?,?,?,?,?,?)').bind(core.serviceDate(current),'koya','8673','8673',current.toISOString(),current.toISOString(),form,'[]',JSON.stringify(payload)).run();const response=await handle(new Request('https://example.com/api/live-irregular'),{DB:db,ASSETS:{fetch:async()=>new Response('page')}}),body=await response.json();assert.equal(response.status,200);assert.equal(body.items['koya:8673'].label,'千代田入場回送');assert.equal(response.headers.get('access-control-allow-origin'),'*');}finally{db.raw.close();}});
test('ログAPIが過去履歴から駅名・確認範囲・推定通過時刻を返す',async()=>{const db=database();try{const first=t('8471',{station_id:29,next_station_id:28,direction:'up'}),last=t('8471',{station_id:7,next_station_id:null,direction:'up'}),form=JSON.stringify(core.formation(last));await db.prepare('INSERT INTO events(service_date,group_name,train_key,train_number,first_seen,last_seen,formation,baseline,last_payload) VALUES (?,?,?,?,?,?,?,?,?)').bind('2026-10-29','nankai','8471','8471','2026-10-29T12:00:00.000Z','2026-10-29T13:00:00.000Z',form,'[]',JSON.stringify(last)).run();const event=await db.prepare('SELECT id FROM events').first();for(const [time,payload] of [['2026-10-29T12:00:00.000Z',first],['2026-10-29T13:00:00.000Z',last]])await db.prepare('INSERT INTO observations(event_id,source_time,observed_at,payload) VALUES (?,?,?,?)').bind(event.id,time,time,JSON.stringify(payload)).run();const env={DB:db,ACCOUNT_SESSION_SECRET:accountSecret,ASSETS:{fetch:async()=>new Response('page')}},headers=await accountHeaders(db,env);const list=await (await handle(new Request('https://example.com/api/logs',{headers}),env)).json();assert.equal(list.items[0].first_position.current,'羽倉崎駅');assert.equal(list.items[0].last_position.current,'住ノ江駅');assert.match(list.items[0].observed_range.text,/羽倉崎駅.*住ノ江駅/);assert.equal(list.items[0].display_range.text,'羽倉崎検車区 → 住ノ江検車区');assert.doesNotMatch(list.items[0].display_range.text,/停車中|走行中/);const history=await (await handle(new Request(`https://example.com/api/logs/${event.id}/observations`,{headers}),env)).json();assert.equal(history.items[0].position.text,'羽倉崎駅～泉佐野駅間（走行中）');const timeline=await (await handle(new Request(`https://example.com/api/logs/${event.id}/timeline`,{headers}),env)).json();assert.ok(timeline.timeline.distanceKm>20);assert.equal(timeline.timeline.points.at(-1).station,'住ノ江検車区');assert.equal(timeline.timeline.points.at(-1).kind,'estimated');}finally{db.raw.close();}});
test('改正・片側の運用表欠落・古い基準では分類しない',async()=>{const db=database();try{await seed(db);await put(db,'revisions:koya',{revisions:['2026-10-28','2026-03-28'],checkedAt:at}).run();await assert.rejects(baseline(db,'2026-10-28',now));assert.ok(await baseline(db,'2026-10-27',now));await assert.rejects(baseline(db,'2026-10-27',new Date(+now+10800000)));}finally{db.raw.close();}});
test('毎分Cronは同一分の二重実行を避ける',async()=>{const db=database(),original=globalThis.fetch;try{await seed(db);let calls=0;globalThis.fetch=async()=>{calls++;return Response.json(feed());};const e={cron:'* * * * *',scheduledTime:+now};await worker.scheduled(e,{DB:db});await worker.scheduled(e,{DB:db});assert.equal(calls,2);assert.equal((await db.prepare('SELECT COUNT(*) n FROM events').first()).n,1);}finally{globalThis.fetch=original;db.raw.close();}});
test('深夜運行日・回送の列番・編成スロット不整合',()=>{assert.equal(core.serviceDate('2026-10-28T18:59:59Z'),'2026-10-28');assert.equal(core.serviceDate('2026-10-28T19:00:00Z'),'2026-10-29');assert.equal(core.numberKey('回０２０１'),'201');assert.equal(core.ignoredTrain('００８８'),true);assert.equal(core.formation(t('9991',{car_counts:[0,4]})).verified,false);});
test('既知の試運転・回送列番を注記する',()=>{assert.equal(core.specialService('０８３７６','2026-10-30').label,'千代田出場試運転（上り）');assert.equal(core.specialService('8679','2026-10-30').label,'千代田出場試運転（下り）');assert.equal(core.specialService('9185','2026-10-30').label,'臨時回送');assert.match(core.specialService('9185','2026-10-30').note,/廃回スジ/);assert.match(core.specialService('8680','2026-10-30').schedule,/17:01/);assert.match(core.specialService('8722','2026-10-30').note,/サザン/);assert.match(core.specialService('8450','2026-10-30').note,/8673/);assert.match(core.specialService('8673','2026-10-31').schedule,/土日/);assert.match(core.specialService('8070','2026-10-30').schedule,/10:52/);assert.equal(core.specialService('9991','2026-10-30'),null);});
test('8673・8070レは既知時刻と営業キロから各駅の推定時刻を作る',()=>{
 const timeline=stations.buildTimeline([],{trainNumber:'8673',serviceDate:'2026-10-30'}),pick=name=>timeline.points.filter(point=>point.station===name);
 assert.equal(timeline.distanceKm,32.6);assert.equal(timeline.averageSpeedKmh,40.8);assert.equal(pick('住ノ江')[0].timeLabel,'10:40');assert.equal(pick('天下茶屋')[0].timeLabel,'10:47');assert.equal(pick('なんば')[0].endTimeLabel,'10:58');assert.equal(pick('天下茶屋')[1].timeLabel,'11:04');assert.equal(pick('堺東')[0].timeLabel,'11:12');assert.equal(pick('三国ケ丘')[0].timeLabel,'11:14');assert.equal(pick('北野田')[0].timeLabel,'11:20');assert.equal(pick('金剛')[0].timeLabel,'11:22');assert.equal(pick('千代田')[0].timeLabel,'11:34');assert.equal(stations.buildTimeline([],{trainNumber:'8070',serviceDate:'2026-10-30'}).points.at(-1).station,'千代田');
 const weekend=stations.buildTimeline([],{trainNumber:'8673',serviceDate:'2026-10-31'});assert.equal(weekend.points[0].timeLabel,'10:43');assert.equal(weekend.points.at(-1).timeLabel,'11:24');
});
test('保存した在線時刻から営業キロ・平均速度・駅別通過時刻を補間する',()=>{
 const rows=[{source_time:'2026-10-30T01:00:00.000Z',payload:{station_id:7,next_station_id:null,direction:'up'}},{source_time:'2026-10-30T01:05:00.000Z',payload:{station_id:4,next_station_id:null,direction:'up'}},{source_time:'2026-10-30T01:12:00.000Z',payload:{station_id:1,next_station_id:null,direction:'up'}}],timeline=stations.buildTimeline(rows,{});
 assert.equal(timeline.distanceKm,6.7);assert.equal(timeline.averageSpeedKmh,33.5);assert.deepEqual(timeline.points.map(point=>point.station),['住ノ江','住吉大社','粉浜','岸里玉出','天下茶屋','新今宮','なんば']);assert.equal(timeline.points[0].kind,'observed');assert.equal(timeline.points[1].kind,'estimated');assert.match(timeline.points[1].time,/01:01:/);
});
test('駅IDを駅名に変換し、初回・最終確認地点を表す',()=>{assert.equal(stations.stationName(29),'羽倉崎');assert.equal(stations.stationName(95),'なんば');assert.equal(stations.stationName(154),'栂・美木多');assert.equal(stations.stationName(75),'泉佐野');assert.equal(stations.stationLabel(78),null);assert.equal(stations.stationPosition({station_id:7,next_station_id:null,direction:'down'}).text,'住ノ江駅（停車中）');assert.equal(stations.stationPosition({station_id:29,next_station_id:28,direction:'up'}).text,'羽倉崎駅～泉佐野駅間（走行中）');assert.equal(stations.stationPosition({station_id:118,next_station_id:78,direction:'up'}).text,'千代田駅付近（走行中）');assert.match(stations.observedRange({station_id:29,next_station_id:28},{station_id:7,next_station_id:null}).text,/初回：羽倉崎駅～泉佐野駅間.*最終：住ノ江駅/);});
test('高野線の異常な次駅IDを前後の軌跡から隣駅に補正する',()=>{
 const payloads=[
  {line_id:2,station_id:118,next_station_id:78,direction:'up'},
  {line_id:2,station_id:117,next_station_id:77,direction:'up'},
  {line_id:2,station_id:116,next_station_id:76,direction:'up'},
  {line_id:2,station_id:116,next_station_id:null,direction:'up'},
  {line_id:2,station_id:115,next_station_id:75,direction:'up'},
  {line_id:2,station_id:115,next_station_id:null,direction:'up'},
  {line_id:2,station_id:102,next_station_id:62,direction:'up'},
  {line_id:2,station_id:102,next_station_id:null,direction:'up'}
 ];
 const positions=stations.trajectoryPositions(payloads,{eventStart:true});
 assert.equal(positions[0].text,'千代田工場');
 assert.equal(positions[1].text,'滝谷駅～金剛駅間（走行中）');
 assert.equal(positions[2].text,'滝谷駅～金剛駅間（走行中）');
 assert.equal(positions[4].text,'金剛駅～大阪狭山市駅間（走行中）');
 assert.equal(positions[6].text,'沢ノ町駅～住吉東駅間（走行中）');
 assert.ok(positions.filter(p=>p.running).every(p=>!/りんくうタウン|関西空港|泉佐野|伽羅橋/.test(p.text)));
 const entry=stations.trajectoryPositions([{line_id:2,station_id:117,next_station_id:null,direction:'down'},{line_id:2,station_id:118,next_station_id:78,direction:'down'}],{eventEnd:true});
 assert.equal(entry[1].text,'千代田工場');
});
test('ログAPIで既存の9474型軌跡も千代田工場・隣駅間に補正する',async()=>{const db=database();try{
 const payloads=[t('9474',{line_id:2,station_id:118,next_station_id:78,direction:'up'}),t('9474',{line_id:2,station_id:117,next_station_id:77,direction:'up'}),t('9474',{line_id:2,station_id:116,next_station_id:76,direction:'up'}),t('9474',{line_id:2,station_id:116,next_station_id:null,direction:'up'})],form=JSON.stringify(core.formation(payloads.at(-1)));
 await db.prepare('INSERT INTO events(service_date,group_name,train_key,train_number,first_seen,last_seen,formation,baseline,last_payload) VALUES (?,?,?,?,?,?,?,?,?)').bind('2026-10-29','koya','9474','9474','2026-10-29T11:15:00.000Z','2026-10-29T11:18:00.000Z',form,'[]',JSON.stringify(payloads.at(-1))).run();const event=await db.prepare('SELECT id FROM events').first();
 for(const [index,payload] of payloads.entries()){const time=`2026-10-29T11:${15+index}:00.000Z`;await db.prepare('INSERT INTO observations(event_id,source_time,observed_at,payload) VALUES (?,?,?,?)').bind(event.id,time,time,JSON.stringify(payload)).run();}
 const env={DB:db,ACCOUNT_SESSION_SECRET:accountSecret,ASSETS:{fetch:async()=>new Response('page')}},headers=await accountHeaders(db,env);
 const list=await (await handle(new Request('https://example.com/api/logs',{headers}),env)).json();assert.equal(list.items[0].first_position.text,'千代田工場');assert.match(list.items[0].observed_range.text,/初回：千代田工場/);
 const history=await (await handle(new Request(`https://example.com/api/logs/${event.id}/observations`,{headers}),env)).json();assert.equal(history.items[0].position.text,'千代田工場');assert.equal(history.items[1].position.text,'滝谷駅～金剛駅間（走行中）');assert.equal(history.next,null);
 }finally{db.raw.close();}});
test('Renderは保存先なしで起動・南海線詳細を公開・ログ画面に転送',async()=>{const {createRequire}=await import('node:module');const require=createRequire(import.meta.url);const {createApp}=require('../../server.js');const old=process.env.LOG_WORKER_URL;delete process.env.LOG_WORKER_URL;const app=createApp({detailRequest:async()=>Response.json({result:'OK'})}),server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const u='http://127.0.0.1:'+server.address().port;try{assert.equal((await fetch(u+'/')).status,200);assert.equal((await fetch(u+'/api/train?dia_kind=1&train_number=0201')).status,200);assert.equal((await fetch(u+'/logs.html',{redirect:'manual'})).headers.get('location'),'https://nankai-tracker-logger.youdai-tracker.workers.dev/logs.html');process.env.LOG_WORKER_URL='https://example.workers.dev';assert.equal((await fetch(u+'/logs.html',{redirect:'manual'})).headers.get('location'),'https://example.workers.dev/logs.html');}finally{if(old===undefined)delete process.env.LOG_WORKER_URL;else process.env.LOG_WORKER_URL=old;await new Promise(r=>server.close(r));}});
