import test from 'node:test';
import assert from 'node:assert/strict';

import {
    BRANCH_DEFINITIONS,
    BRANCH_LINE_IDS,
    BRANCH_VISIBLE_STATION_IDS,
    getModeForTrain
} from '../../route-config.mjs';

test('支線画面に汐見橋線を含み南海・高野両系統の列車を受け付ける',()=>{
 const shiomibashi=BRANCH_DEFINITIONS.find(branch=>branch.label==='汐見橋線');
 assert.deepEqual(shiomibashi,{label:'汐見橋線',junctionId:142,stationIds:[141,140,139,138,137]});
 assert.deepEqual([...BRANCH_LINE_IDS],[1,2]);
 assert.ok([137,138,139,140,141,142].every(id=>BRANCH_VISIBLE_STATION_IDS.includes(id)));
});

test('列車検索から各支線・汐見橋線・泉北線の表示へ切り替える',()=>{
 assert.equal(getModeForTrain({line_id:2,station_id:137,next_station_id:138}),'branches');
 assert.equal(getModeForTrain({line_id:1,station_id:76,next_station_id:77}),'branches');
 assert.equal(getModeForTrain({line_id:2,station_id:103,next_station_id:104}),'koya');
 assert.equal(getModeForTrain({line_id:2,station_id:151,next_station_id:152}),'semboku');
 assert.equal(getModeForTrain({line_id:1,station_id:40,next_station_id:41}),'nankai');
});
