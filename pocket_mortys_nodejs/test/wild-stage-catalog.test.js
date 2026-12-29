'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {generate,planWildMove} = require('../lib/wild-combat');
const {initial} = require('../lib/growth');
const maxima = require('../lib/attack-ap.json');

test('all default stat chains emit the catalog effects in order for an accurate nonlethal turn',()=>{
    const actor = generate('MortyDefault','Normal',5,initial('MortyDefault'));
    // A strong target keeps even the hardest hit from ending the chain early.
    const target = generate('MortyScruffy','Normal',100,initial('MortyScruffy',()=>16));
    let count = 0;
    for (const [attack_id,{effects}] of Object.entries(require('../lib/hit-chains.json'))) {
        if (!effects.some(e=>e.type==='Stat') || effects.some(e=>['Poison','Paralyse'].includes(e.type))) continue;
        const pp = maxima[attack_id];
        const slot = {attack_id,position:0,pp,pp_stat:pp};
        const {action} = planWildMove({...actor,owned_attacks:[slot]},target,attack_id,'p','q',()=>0);
        assert.deepEqual(action.effect_datas.map(d=>d.type),effects.map(e=>e.type??'Hit'),attack_id);
        assert.deepEqual(action.effect_datas.filter(d=>d.type==='Stat').map(d=>[d.stat,d.amount,d.to_self]),
            effects.filter(e=>e.type==='Stat').map(e=>[e.stat,e.power,e.to_self??false]),attack_id);
        assert.equal(action.attacker_morty_datas[0].owned_attacks[0].pp,pp-1,attack_id);
        assert.equal(slot.pp,pp);
        count++;
    }
    assert.equal(count,320);
});
