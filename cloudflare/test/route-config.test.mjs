import test from 'node:test';
import assert from 'node:assert/strict';

import {
    BRANCH_DEFINITIONS,
    BRANCH_LINE_IDS,
    BRANCH_VISIBLE_STATION_IDS,
    getModeForTrain
} from '../../route-config.mjs';

test('支線画面に汐見橋線を含み南海支線・汐見橋系統だけを受け付ける',()=>{
 const shiomibashi=BRANCH_DEFINITIONS.find(branch=>branch.label==='汐見橋線');
 assert.deepEqual(shiomibashi,{label:'汐見橋線',junctionId:142,stationIds:[141,140,139,138,137]});
 assert.equal(BRANCH_DEFINITIONS[0].label,'汐見橋線');
 assert.deepEqual([...BRANCH_LINE_IDS],[1,8]);
 assert.ok([137,138,139,140,141,142].every(id=>BRANCH_VISIBLE_STATION_IDS.includes(id)));
});

test('列車検索から各支線・汐見橋線・泉北線の表示へ切り替える',()=>{
 assert.equal(getModeForTrain({line_id:8,train_number:'5052',station_id:137,next_station_id:98}),'branches');
 assert.equal(getModeForTrain({line_id:1,train_number:'2168',station_id:76,next_station_id:77}),'branches');
 assert.equal(getModeForTrain({line_id:2,station_id:103,next_station_id:104}),'koya');
 assert.equal(getModeForTrain({line_id:2,station_id:151,next_station_id:152}),'semboku');
 assert.equal(getModeForTrain({line_id:1,station_id:40,next_station_id:41}),'nankai');
 assert.equal(getModeForTrain({line_id:2,train_number:'7527',station_id:137,next_station_id:138}),'koya');
 assert.equal(getModeForTrain({line_id:2,train_number:'5001',station_id:137,next_station_id:138}),'koya');
 assert.equal(getModeForTrain({line_id:1,train_number:'2742',station_id:76,next_station_id:77}),'nankai');
});
