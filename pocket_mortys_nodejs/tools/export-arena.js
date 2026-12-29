'use strict';
const {execFileSync} = require('node:child_process');
const {writeFileSync} = require('node:fs');
const assert = require('node:assert/strict');
if (!process.argv[2]) throw new Error('Supply the PHP clone directory');
const revision = 'e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251';
const read = name=>execFileSync('git',['-C',process.argv[2],'show',revision+':config/'+name+'.json']);
const raw = read('arena_rewards');
const rewards = JSON.parse(raw);
const {item_ids} = JSON.parse(read('multiplayer_start_ids'));
assert.equal(rewards.length,48);
const bands = new Map();
for (const row of rewards) {
    const {bracket_start:start,bracket_end:end,base_type:type,base_quantity:n,base_parameters:params} = row;
    assert.ok(Number.isInteger(start) && Number.isInteger(end) && end>=start);
    assert.ok(Number.isInteger(n) && n>0);
    if (type==='ITEM') {
        assert.equal(params.ids.length,1);
        assert.ok(item_ids.includes(params.ids[0]) && n<=10);
    } else {
        assert.equal(type,'COIN');
        assert.equal(params,null);
    }
    if (bands.has(start)) assert.equal(bands.get(start),end);
    bands.set(start,end);
}
assert.equal(bands.size,15);
let next = 1;
for (const [start,end] of bands) {
    assert.equal(start,next);
    next = end+1;
}
assert.equal(next,5001);
writeFileSync(__dirname+'/../lib/arena-rewards.json',raw);
