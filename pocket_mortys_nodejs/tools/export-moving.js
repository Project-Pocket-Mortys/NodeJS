'use strict';
const {execFileSync} = require('node:child_process');
const {writeFileSync} = require('node:fs');
const assert = require('node:assert/strict');
if (!process.argv[2]) throw new Error('Supply the PHP clone directory');
const revision = 'e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251';
const tiles = JSON.parse(execFileSync('git',['-C',process.argv[2],'show',revision+':config/moving_tiles.json']));
for (const id of [1,2,3,4]) {
    assert.ok(tiles[id].length);
    for (const point of tiles[id]) assert.ok(point.length===2 && point.every(Number.isInteger));
}
writeFileSync(__dirname+'/../lib/moving-tiles.json',JSON.stringify(tiles)+'\n');
