'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const revision = 'e3eb51fb3b30dfc66ac884e6ff9ca39d36a18251';
const repo = process.argv[2];
if (!repo) throw new Error('Pass the PHP repository directory as the first argument');

function read(name) {
    return JSON.parse(execFileSync('git',['-C',repo,'show',revision+':config/morty_evolution_'+name+'.json'],
        {encoding:'utf8'}));
}

const requirements = read('requirements');
const targets = read('targets');
assert.equal(Object.keys(requirements).length,564);
assert.equal(Object.keys(targets).length,191);
const rules = {};
for (const [species,points] of Object.entries(requirements)) {
    assert.ok(Number.isSafeInteger(points) && points >= 0);
    if (!points) continue;
    rules[species] = [points,targets[species]];
    const seen = new Set();
    let current = species;
    while (requirements[current] > 0) {
        assert.ok(!seen.has(current),'Loop at '+current);
        seen.add(current);
        current = targets[current];
    }
    assert.equal(requirements[current],0,'Missing destination for '+species);
}
assert.deepEqual(Object.keys(rules).sort(),Object.keys(targets).sort());
assert.deepEqual(require('../lib/evolutions.json'),rules);
console.log('All 191 transformations agree with PHP at '+revision);
