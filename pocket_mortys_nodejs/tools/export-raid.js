'use strict';
const {execFileSync} = require('node:child_process');
const {writeFileSync} = require('node:fs');
const assert = require('node:assert/strict');
if (!process.argv[2]) throw new Error('Supply the PHP clone directory');
const revision = 'e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251';
const read = name=>JSON.parse(execFileSync('git',['-C',process.argv[2],'show',revision+':config/'+name+'.json']));
const {results} = read('raid_brackets');
const {killer_asteroid:boss} = read('raid_data').bosses;
assert.equal(boss.asset_id,'RaidBossKillerAsteroid');
assert.equal(boss.element,'Rock');
const {item_ids} = read('multiplayer_start_ids');
assert.equal(results.length,50);
for (const row of results) {
    assert.equal(row.raid_event_id,'RaidBossKillerAsteroid_2025');
    for (const key of ['base','bonus']) {
        const type = row[key+'_type'];
        if (type===null && key==='bonus') continue;
        assert.ok(['ITEM','COUPON','COIN','MORTY'].includes(type));
        const n = row[key+'_quantity'];
        assert.ok(Number.isInteger(n) && n>0);
        if (type==='ITEM') assert.ok(item_ids.includes(row[key+'_parameters'].ids[0]));
        if (type==='MORTY') {
            assert.deepEqual(row[key+'_parameters'].ids,['MortyNoDinos']);
            assert.equal(n,1);
        }
    }
}
for (let rank=1;rank<=750;rank++) {
    const tier = results.filter(r=>r.reward_bracket_start<=rank && r.reward_bracket_end>=rank);
    assert.ok(tier.length);
    assert.equal(tier.filter(r=>r.base_type==='MORTY').length,Number(rank<=100));
}
writeFileSync(__dirname+'/../lib/raid-brackets.json',JSON.stringify({results},null,2)+'\n');
