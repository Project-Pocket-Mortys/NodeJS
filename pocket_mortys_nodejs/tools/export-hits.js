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
