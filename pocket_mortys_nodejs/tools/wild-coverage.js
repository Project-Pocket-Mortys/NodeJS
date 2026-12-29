'use strict';

const {morties} = require('../lib/wild-pool');
const rules = require('../lib/evolutions.json');
const species = require('../lib/growth.json');

function family(root) {
    const stages = [];
    let copies = 1;
    for (let id = root; ; ) {
        if (!Object.hasOwn(species,id) || stages.some(stage => stage.id === id))
            throw new Error('Unknown species or cycle at '+id);
        stages.push({id,copies});
        if (!Object.hasOwn(rules,id)) return stages;
        const [donors,next] = rules[id];
        if (!Number.isSafeInteger(donors) || donors < 1) throw new Error('Invalid threshold for '+id);
        copies *= donors+1;
        id = next;
    }
}

const families = morties.filter(m => m.rarity > 0).map(m => family(m.morty_id));
const reachable = new Set(families.flat().map(stage => stage.id));
const missing = Object.keys(rules).filter(id => !reachable.has(id));
if (require.main === module) {
    console.log('Cumulative same-root copies per stage (normal variant, zero initial points)');
    for (const stages of families) console.log(stages.map(({id,copies}) => id+' x'+copies).join(' -> '));
    console.log(reachable.size+' of '+Object.keys(species).length+' species reachable from wild spawns');
    console.log(missing.length+' evolution sources outside these families:',missing.join(', '));
}
module.exports = {family,families,reachable,missing};
