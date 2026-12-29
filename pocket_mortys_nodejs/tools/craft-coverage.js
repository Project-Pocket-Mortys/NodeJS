'use strict';

const pool = require('../lib/pickup-pool');
const recipes = require('../lib/recipes.json');

// A positive chance permits repeated collection. No event grants or shop stock.
function coverage() {
    const sources = new Set();
    const add = rows=>{
        for (const item of rows) if (item.type==='ITEM' && item.amount>0 && item.rarity>0) sources.add(item.item_id);
    };
    if (pool.crate.probability<1) add(pool.contents);
    if (pool.crate.probability>0 && pool.crate.contains_max>0) add(pool.crate.contents);
    const available = new Set(sources);
    const reachable = new Set();
    const blocked = new Map(Object.entries(recipes));
    for (;;) {
        const before = blocked.size;
        for (const [id,recipe] of blocked) {
            if (!Object.keys(recipe.ingredients).every(item=>available.has(item))) continue;
            reachable.add(id);
            available.add(recipe.result.item_id);
            blocked.delete(id);
        }
        if (blocked.size===before) break;
    }
    const missing = new Map();
    for (const [id,recipe] of blocked) {
        missing.set(id,Object.keys(recipe.ingredients).filter(item=>!available.has(item)));
    }
    return {sources,reachable,missing,available};
}

// Minimum starting inventory for a specified ordered sequence, consuming earlier outputs.
function required(sequence) {
    const need = new Map(), made = new Map();
    for (const id of sequence) {
        if (!Object.hasOwn(recipes,id)) throw new Error('Unknown recipe '+id);
        const {ingredients,result} = recipes[id];
        for (const [item,count] of Object.entries(ingredients)) {
            const have = made.get(item)??0;
            if (count>have) need.set(item,(need.get(item)??0)+count-have);
            made.set(item,Math.max(0,have-count));
        }
        made.set(result.item_id,(made.get(result.item_id)??0)+result.quantity);
    }
    return need;
}

// Prefer collecting a direct drop. Craft intermediate parts only when necessary.
function fromPickups(id) {
    const {sources,reachable} = coverage();
    if (!reachable.has(id)) throw new Error('No pickup route for '+id);
    const producers = new Map();
    for (const key of reachable) {
        const item = recipes[key].result.item_id;
        if (!producers.has(item)) producers.set(item,key);
    }
    const sequence = [];
    function append(key) {
        for (const [item,count] of Object.entries(recipes[key].ingredients)) {
            if (sources.has(item)) continue;
            const source = producers.get(item);
            for (let n=0;n<count;n+=recipes[source].result.quantity) append(source);
        }
        sequence.push(key);
    }
    append(id);
    return {sequence,stock:required(sequence)};
}

if (require.main===module) {
    const {sources,reachable,missing} = coverage();
    console.log(sources.size,'pickup items and',reachable.size,'reachable recipes');
    for (const [id,items] of missing) console.log(id,'needs',items.join(', '));
    for (const id of process.argv.slice(2)) {
        const {sequence,stock} = fromPickups(id);
        console.log(sequence.join(' -> '),Object.fromEntries(stock));
    }
}
module.exports = {coverage,required,fromPickups};
