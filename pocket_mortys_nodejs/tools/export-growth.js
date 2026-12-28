'use strict';
const {execFileSync} = require('node:child_process');
const {writeFileSync} = require('node:fs');
const assert = require('node:assert/strict');
const revision = 'e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251';
const repo = process.argv[2];
if (!repo) throw new Error('Supply the PHP clone directory');
const {species} = JSON.parse(execFileSync('git',['-C',repo,'show',revision+':config/morty_growth.json'],
    {encoding:'utf8',maxBuffer:8*1024*1024}));
const rows = [];
let count = 0;
for (const [name,{campaign_reference:ref,learnset}] of Object.entries(species)) {
    assert.equal(ref.learnset_matches_mp,true);
    const rule = {base:ref.base_stats,yield:ref.base_xp_yield,learnset};
    count += learnset.length;
    rows.push('  '+JSON.stringify(name)+': '+JSON.stringify(rule));
}
assert.equal(rows.length,564);
assert.equal(count,5269);
writeFileSync(__dirname+'/../lib/growth.json','{\n'+rows.join(',\n')+'\n}\n');
