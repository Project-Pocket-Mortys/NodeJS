'use strict';

// Read only the JSON literal from the pinned peer snapshot. Never execute peer code.
const {family,reachable} = require('./wild-coverage');
const rules = require('../lib/evolutions.json');
const {generate,choose,strike} = require('../lib/wild-combat');
const divisions = require('../lib/divisions.json');
const {initial} = require('../lib/growth');
const repo = process.argv[2];
if (!repo) throw new Error('Usage: node tools/compare-wild.js <local RE Online checkout>');
const dimensions = require('./peer-dimensions')(repo);
const direct = new Set();
for (const {name,pools} of Object.values(dimensions)) {
    console.log(name,pools.map(pool => pool.length));
    for (const [index,pool] of pools.entries()) {
        for (const id of pool) {
            if (divisions[id] !== index+1) throw new Error('Division mismatch in '+name+' for '+id);
            direct.add(id);
        }
    }
}
const available = new Set();
const nonDamaging = {};
let loadouts = 0;
for (const id of direct) {
    const inputs = initial(id,()=>12);
    for (let level=1;level<=100;level++) {
        const actor = generate(id,'Normal',level,inputs);
        const target = generate('MortyDefault','Normal',level,initial('MortyDefault'));
        target.owned_morty_id = 'target';
        const slot = choose(actor,target);
        const before = slot.pp;
        const action = strike(actor,target,slot,'wild','player',()=>0);
        if (slot.pp!==before-1 || !action.effect_datas.length) throw new Error('Invalid opening move for '+id);
        if (target.hp===target.hp_stat) nonDamaging[id] = (nonDamaging[id] ?? 0)+1;
        loadouts++;
    }
    for (const stage of family(id)) available.add(stage.id);
}
console.log({loadouts,nonDamaging});
console.log({direct:direct.size,withEvolution:available.size,
    reachableSteps:Object.keys(rules).filter(id=>available.has(id)).length,
    lostFromCurrent:[...reachable].filter(id=>!available.has(id))});

// Count missing evolution chains separately from species without transformations.
// Model repeated Normal rewards only. This does not install an event schedule.
const successors = new Set(Object.values(rules).map(([,next])=>next));
const hypothetical = new Set(available);
const roots = Object.keys(rules).filter(id=>!successors.has(id) && !available.has(id));
require('node:assert/strict').deepEqual(roots.sort(),[...require('./hunt-families').roots].sort(),
    'Review hunt fixtures against the missing families');
for (const root of roots) {
    const stages = family(root);
    const missing = stages.filter(stage=>!available.has(stage.id));
    for (const {id} of missing) hypothetical.add(id);
    console.log('Missing family',root,'through',missing.at(-1).id,'Normal copies',missing.at(-1).copies);
}
const catalog = Object.keys(require('../lib/growth.json'));
console.log({missingRoots:roots.length,withRepeatedRootRewards:hypothetical.size,
    remainingSources:Object.keys(rules).filter(id=>!hypothetical.has(id)),
    outsideModel:catalog.filter(id=>!hypothetical.has(id))});
