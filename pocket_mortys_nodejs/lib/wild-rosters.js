'use strict';
const divisions = require('./divisions.json');

// Prepare a complete local roster before generating any rooms. Select the
// division first so adding a species does not change that division's odds.
module.exports = function compileRosters(dimensions,weights,draw=Math.random) {
    if (!Array.isArray(weights) || weights.length!==4 ||
        !weights.every(w=>Number.isSafeInteger(w) && w>0) || weights.reduce((a,b)=>a+b,0)!==100)
        throw new Error('Expected four positive division weights totaling 100');
    const cutoffs = weights.map((_,i)=>weights.slice(0,i+1).reduce((a,b)=>a+b,0));
    const worlds = new Map();
    for (let i=1;i<=7;i++) {
        const pools = dimensions[i]?.pools;
        if (!Array.isArray(pools) || pools.length!==4) throw new Error('Missing pools for world '+i);
        const seen = new Set();
        const groups = [];
        for (const [index,pool] of pools.entries()) {
            if (!Array.isArray(pool) || !pool.length) throw new Error('Empty division in world '+i);
            for (const id of pool) {
                if (typeof id!=='string' || divisions[id]!==index+1 || seen.has(id))
                    throw new Error('Invalid species or division in world '+i);
                seen.add(id);
            }
            groups.push(pool.slice());
        }
        worlds.set(String(i),groups);
    }
    return world=>{
        const groups = worlds.get(String(world));
        if (!groups) throw new Error('Unknown wild world');
        const roll = draw()*100;
        const pool = groups[cutoffs.findIndex(limit=>roll<limit)];
        return pool[Math.floor(draw()*pool.length)];
    };
};
