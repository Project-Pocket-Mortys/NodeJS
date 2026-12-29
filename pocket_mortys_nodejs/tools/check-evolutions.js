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

// Count each source species/attack pair once, even when evolution chains overlap.
const catalog = require('../lib/growth.json');
const changed = new Set();
let delayed = 0, absent = 0;
for (const [source,[,destination]] of Object.entries(rules)) {
    const levels = new Map(catalog[destination].learnset.map(m=>[m.attack_id,m.level]));
    for (const {attack_id,level} of catalog[source].learnset) {
        if (!levels.has(attack_id)) ++absent;
        else if (levels.get(attack_id)>level) ++delayed;
        else continue;
        changed.add(source);
    }
}
assert.deepEqual([changed.size,delayed,absent],[72,150,20]);
console.log(changed.size+' evolution paths with inherited attack differences, '+delayed+' delayed and '+absent+' absent');
