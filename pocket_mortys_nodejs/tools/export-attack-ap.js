'use strict';
const {execFileSync} = require('node:child_process');
const {writeFileSync} = require('node:fs');
const assert = require('node:assert/strict');
const revision = 'e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251';
const repo = process.argv[2];
if (!repo) throw new Error('Supply the PHP clone directory');
const maxima = JSON.parse(execFileSync('git',['-C',repo,'show',revision+':config/attack_max_ap.json'],
    {encoding:'utf8'}));
assert.equal(Object.keys(maxima).length,690);
assert.equal(maxima.AttackStruggle,-1);
assert.equal(maxima.AttackOutburst,12);
for (const amount of Object.values(maxima)) assert.ok(Number.isInteger(amount));
writeFileSync(__dirname+'/../lib/attack-ap.json',JSON.stringify(maxima,null,2)+'\n');
