'use strict';
const {execFileSync} = require('node:child_process');
const {writeFileSync} = require('node:fs');
const assert = require('node:assert/strict');
const revision = 'e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251';
if (!process.argv[2]) throw new Error('Supply the PHP clone directory');
const read = name => JSON.parse(execFileSync('git',['-C',process.argv[2],'show',revision+':config/'+name+'.json'],
    {encoding:'utf8'}));
const catalog = read('challenge_boards');
const {item_ids} = read('multiplayer_start_ids');
assert.equal(Object.keys(catalog.daily.templates).length,13);
assert.equal(Object.keys(catalog.weekly.templates).length,10);
for (const {templates} of Object.values(catalog)) {
    for (const t of Object.values(templates)) {
        assert.ok(['COIN','COUPON','ITEM'].includes(t.reward_type));
        if (t.reward_type === 'ITEM') assert.ok(item_ids.includes(t.reward_id));
        for (const n of [t.target,t.reward_amount]) assert.ok(Number.isInteger(n) && n > 0);
    }
}
writeFileSync(__dirname+'/../lib/challenge-boards.json',JSON.stringify(catalog,null,2)+'\n');
