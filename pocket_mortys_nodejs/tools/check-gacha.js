'use strict';
const {readFileSync} = require('node:fs');
const {createHash} = require('node:crypto');
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');
const divisions = require('../lib/divisions.json');
const {coverage} = require('./craft-coverage');
const [bundle,repo] = process.argv.slice(2);
if (!bundle || !repo) throw new Error('Supply Android 1011 mpdata.assetbundle and a local RE Online checkout');
const bytes = readFileSync(bundle);
assert.equal(createHash('sha256').update(bytes).digest('hex'),'f9101d6012defb85545913db6a0f3fa0d1eb06014d604a6f341937a61887b413');
const items = JSON.parse(bytes.subarray(1228848,1228848+29995));
const revision = 'f7b2a96aaaa134555790ff053660d2599c624de4';
const source = execFileSync('git',['-C',repo,'show',revision+':src/mpGacha.ts'],{encoding:'utf8'});
// Parse only the two JSON literals. Never load peer TypeScript.
const literal = name=>{
    const line = source.split('\n').find(s=>s.startsWith('export const '+name+':'));
    return JSON.parse(line.split(' = ')[1].replace(/;\s*$/,''));
};
const peer = literal('MP_GACHA_ITEMS');
const roster = literal('MP_MORTYS_BY_DIVISION');
const android = items.filter(i=>i.in_gacha).map(i=>i.item_id);
assert.deepEqual([...peer].sort(),android.sort());
const mapped = Object.fromEntries(Object.entries(roster).flatMap(([key,ids])=>ids.map(id=>[id,Number(key)])));
const {MortyDefault,...others} = divisions;
assert.deepEqual(mapped,others);
const parts = [...coverage().missing.values()].flat();
for (const id of parts) {
    const row = items.find(i=>i.item_id===id);
    assert.deepEqual([row.type,row.in_gacha,row.reward_level_lower,row.reward_level_upper],['PART',true,1000,1000]);
}
for (const product of require('../lib/gacha-catalog')(false).gacha) {
    const ids = product.gacha_content.find(c=>c.reward==='ITEM').parameters.ids;
    assert.ok(ids.every(id=>android.includes(id)));
    console.log(product.gacha_id,ids.length,'items, missing parts offered',parts.filter(id=>ids.includes(id)));
}
console.log('Peer and Android match on',peer.length,'flagged items and',Object.keys(mapped).length,'non-starter divisions');
console.log('Quest items in peer pool',items.filter(i=>i.type==='PART' && i.reward_level_lower===-1 &&
    i.reward_level_upper===1000 && peer.includes(i.item_id)).map(i=>i.item_id));
