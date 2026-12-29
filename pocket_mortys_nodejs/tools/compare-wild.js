'use strict';

// Read only the JSON literal from the pinned peer snapshot. Never execute peer code.
const {family,reachable} = require('./wild-coverage');
const rules = require('../lib/evolutions.json');
const {generate} = require('../lib/wild-combat');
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
for (const id of direct) {
    generate(id,'Normal',5,initial(id,()=>12));
    for (const stage of family(id)) available.add(stage.id);
}
console.log({direct:direct.size,withEvolution:available.size,
    reachableSteps:Object.keys(rules).filter(id=>available.has(id)).length,
    lostFromCurrent:[...reachable].filter(id=>!available.has(id))});
