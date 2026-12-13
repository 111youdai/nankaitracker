import test from 'node:test';
import assert from 'node:assert/strict';

import {
 canPlaceOnBranchByNumber,
 getBranchServiceByNumber,
 trainKindLineId
} from '../../branch-placement.mjs';

test('列番の運転区間から各支線を判定する',()=>{
 assert.equal(getBranchServiceByNumber(1,'5257'),'takashinohama');
 assert.equal(getBranchServiceByNumber(1,'2168'),'airport');
 assert.equal(getBranchServiceByNumber(1,'5428'),'tanagawa');
 assert.equal(getBranchServiceByNumber(1,'5652'),'kada');
 assert.equal(getBranchServiceByNumber(8,'5052'),'shiomibashi');
 assert.equal(getBranchServiceByNumber(8,'9001'),'shiomibashi');
 assert.equal(getBranchServiceByNumber(2,'5001'),'');
 assert.equal(trainKindLineId(8),2);
 assert.equal(trainKindLineId(1),1);
});

test('報告された誤配置列車を支線から除外する',()=>{
 assert.equal(canPlaceOnBranchByNumber({line_id:2,train_number:'6213'},62),false);
 assert.equal(canPlaceOnBranchByNumber({line_id:2,train_number:'6449'},76),false);
 assert.equal(canPlaceOnBranchByNumber({line_id:1,train_number:'2742'},76),false);
 assert.equal(canPlaceOnBranchByNumber({line_id:2,train_number:'3609'},83),false);
 assert.equal(canPlaceOnBranchByNumber({line_id:2,train_number:'7527'},137),false);
 assert.equal(canPlaceOnBranchByNumber({line_id:2,train_number:'0803'},141),false);
});

test('正しい支線列車は対応する支線だけへ配置する',()=>{
 assert.equal(canPlaceOnBranchByNumber({line_id:1,train_number:'5257'},62),true);
 assert.equal(canPlaceOnBranchByNumber({line_id:1,train_number:'2168'},76),true);
 assert.equal(canPlaceOnBranchByNumber({line_id:1,train_number:'5428'},83),true);
 assert.equal(canPlaceOnBranchByNumber({line_id:1,train_number:'5652'},88),true);
 assert.equal(canPlaceOnBranchByNumber({line_id:8,train_number:'5052'},137),true);
 assert.equal(canPlaceOnBranchByNumber({line_id:1,train_number:'5257'},76),false);
});
