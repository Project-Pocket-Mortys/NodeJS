'use strict';
const {execFileSync} = require('node:child_process');
const {writeFileSync} = require('node:fs');
const assert = require('node:assert/strict');
const revision = 'e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251';
if (!process.argv[2]) throw new Error('Supply the PHP clone directory');
const metadata = JSON.parse(execFileSync('git',['-C',process.argv[2],'show',revision+':config/single_hits.json'],
    {encoding:'utf8'}));
assert.equal(Object.keys(metadata.attacks).length,222);
assert.equal(Object.keys(metadata.species).length,564);
writeFileSync(__dirname+'/../lib/single-hits.json',JSON.stringify({
    attacks:metadata.attacks,species:metadata.species
},null,2)+'\n');

const chains = {};
for (const kind of ['multi','absorb','self','stat','ailment']) {
    const {attacks,unsupported_special} = JSON.parse(execFileSync('git',['-C',process.argv[2],'show',revision+':config/'+kind+'_hits.json'],
        {encoding:'utf8'}));
    if (kind === 'stat') {
        assert.equal(Object.keys(unsupported_special).length,8);
        for (const id of Object.keys(unsupported_special)) assert.ok(!attacks[id]);
        Object.assign(attacks,unsupported_special);
    }
    for (const [id,move] of Object.entries(attacks)) {
        assert.ok(move.effects.length && move.effects.every(e =>
            ['Hit','Absorb','Stat','Poison','Paralyse'].includes(e.type ?? 'Hit')));
        assert.ok(!chains[id] && !metadata.attacks[id]);
        chains[id] = move;
    }
}
assert.ok(chains.AttackStruggle);
const all = {...metadata.attacks,...chains};
assert.equal(Object.keys(all).length,690);
assert.deepEqual(Object.keys(all).sort(),Object.keys(require('../lib/attack-ap.json')).sort());
writeFileSync(__dirname+'/../lib/hit-chains.json','{\n'+Object.entries(chains)
    .map(([name,data]) => '  '+JSON.stringify(name)+': '+JSON.stringify(data)).join(',\n')+'\n}\n');
