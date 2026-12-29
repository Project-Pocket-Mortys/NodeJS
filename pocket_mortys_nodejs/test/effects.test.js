'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const combat = require('../lib/wild-combat');
const effects = require('../lib/wild-effects');
const growth = require('../lib/growth');
const maxima = require('../lib/attack-ap.json');

function fighter(id) {
    const m = combat.generate('MortyDefault','Normal',100,growth.initial('MortyDefault'));
    m.owned_morty_id = id;
    return m;
}
function perform(id,actor,target,own={},other={},draw=()=>0.5) {
    const slot = {attack_id:id,position:0,pp:maxima[id],pp_stat:maxima[id]};
    actor.owned_attacks = id === 'AttackStruggle' ? [{attack_id:'AttackCry',position:0,pp:0,pp_stat:18}] : [slot];
    const action = combat.strike(actor,target,combat.select(actor,id),'a','b',draw,own,other);
    assert.equal(slot.pp,maxima[id]-(action.type === 'ATTACK' && id !== 'AttackStruggle' ? 1 : 0));
    return action;
}

test('all 690 Android moves resolve at both draw extremes and only spend a single AP',() => {
    assert.equal(Object.keys(maxima).length,690);
    const kinds = new Set();
    for (const id of Object.keys(maxima)) {
        for (const value of [0,1]) {
            const actor = fighter('actor'), target = fighter('target');
            const action = perform(id,actor,target,{},{},()=>value);
            assert.ok(action.effect_datas.length > 0,id);
            for (const delta of action.effect_datas) {
                kinds.add(delta.type);
                assert.ok(Number.isInteger(delta.damage) && delta.damage >= 0,id);
                if (delta.type === 'Absorb') assert.ok(Number.isInteger(delta.amount),id);
            }
            for (const m of [actor,target]) assert.ok(Number.isInteger(m.hp) && m.hp >= 0 && m.hp <= m.hp_stat,id);
        }
    }
    assert.deepEqual([...kinds].sort(),['Absorb','Hit','Paralyse','Poison','Stat']);
});

test('all fresh loadouts have a selectable move and 56191 have direct damage',() => {
    let total = 0, damaging = 0;
    const direct = require('../lib/single-hits.json').attacks;
    const chains = require('../lib/hit-chains.json');
    const target = fighter('target');
    for (const name of Object.keys(require('../lib/growth.json'))) {
        const inputs = growth.initial(name,()=>8);
        for (let level=1;level<=100;level++) {
            const actor = combat.generate(name,'Normal',level,inputs);
            const {attack_id} = combat.choose(actor,target);
            if (direct[attack_id] || chains[attack_id].effects.some(e =>
                !e.to_self && ['Hit','Absorb'].includes(e.type ?? 'Hit'))) ++damaging;
            ++total;
        }
    }
    assert.deepEqual([total,damaging],[56400,56191]);
});

test('stage bounds, self accuracy, initiative and one-shot damage modifiers',() => {
    const a = fighter('one'), b = fighter('two'), own = {}, other = {};
    assert.equal(effects.step(-1),Math.fround(4/5));
    effects.change(own,'Speed',12);
    assert.equal(own.Speed,6);
    assert.equal(effects.speed(a,own),Math.floor(a.speed_stat*2.5));
    effects.change(own,'Accuracy',-8);
    assert.equal(own.Accuracy,-6);
    perform('AttackMortify',a,b,own,other,()=>0.9);
    assert.equal(own.Attack,2);
    perform('AttackCry',a,b,own,other,()=>0.9);
    assert.equal(other.Defence,undefined);
    perform('AttackBrotherhood',a,b,own,other);
    perform('AttackCry',a,b,own,other);
    assert.equal(own.Next_attack,3);
    assert.equal(other.Defence,-1);
    const baseline = perform('AttackOutburst',fighter('actor'),fighter('target'),{Attack:2},other);
    const boosted = perform('AttackOutburst',a,b,own,other);
    assert.equal(boosted.effect_datas[0].damage,Math.min(b.hp_stat,baseline.effect_datas[0].damage*3));
    assert.equal(own.Next_attack,undefined);
    perform('AttackBrotherhood',a,b,own,other);
    perform('AttackOutburst',a,b,own,other,()=>1);
    assert.equal(own.Next_attack,undefined);
});

test('critical bonus persists on its actor and applies before damage within the same move',() => {
    const a = fighter('a'), b = fighter('b'), own = {};
    const result = perform('AttackAfterlife',a,b,own);
    assert.equal(own.Current_move_crit,0.5);
    assert.equal(result.effect_datas[1].is_critical,true);
    assert.equal(perform('AttackOutburst',a,fighter('c'),own).effect_datas[0].is_critical,true);
    assert.equal(perform('AttackOutburst',fighter('unmodified'),a).effect_datas[0].is_critical,false);
    effects.change(own,'Crit',1);
    assert.equal(own.Crit,0.5);
});

test('paralysis skips AP, preserves the multiplier and uses a strict binary32 threshold',() => {
    const a = fighter('a'), b = fighter('b'), stages = {Next_attack:3};
    const result = perform('AttackFamilyTree',a,b);
    assert.deepEqual(result.effect_datas[0].defender_morty_datas,[{owned_morty_id:'b',is_paralysed:true}]);
    const blocked = perform('AttackOutburst',b,a,stages,{},()=>0.199);
    assert.equal(blocked.type,'PARALYSED');
    assert.equal(stages.Next_attack,3);
    assert.equal(perform('AttackOutburst',b,a,stages,{},()=>0.2).type,'ATTACK');
    assert.equal(stages.Next_attack,undefined);
});

test('poison is nonstacking and fainting clears both conditions with absolute HP',() => {
    const a = fighter('a'), b = fighter('b'), actions = [];
    perform('AttackNoxiousFumes',a,b);
    perform('AttackNoxiousFumes',a,b);
    perform('AttackFamilyTree',a,b);
    effects.poison(b,'a','b',actions);
    assert.equal(b.hp,b.hp_stat-Math.floor(b.hp_stat/10));
    b.hp = 1;
    effects.poison(b,'a','b',actions);
    assert.deepEqual(actions[1].defender_morty_datas,[{owned_morty_id:'b',hp:0,is_poisoned:false,is_paralysed:false}]);
});

test('every non-damaging loadout exhausts AP and reaches Struggle without adding an attack slot',()=>{
    const chains = require('../lib/hit-chains.json');
    const seen = new Set();
    let count = 0, longest = 0;
    for (const name of Object.keys(require('../lib/growth.json'))) {
        const inputs = growth.initial(name,()=>8);
        for (let level=1;level<=100;level++) {
            const actor = combat.generate(name,'Normal',level,inputs);
            if (!actor.owned_attacks.every(slot=>chains[slot.attack_id]?.effects.every(e=>
                e.to_self || !['Hit','Absorb'].includes(e.type ?? 'Hit')))) continue;
            ++count;
            seen.add(name);
            const target = fighter('target');
            const own = {}, other = {};
            const budget = actor.owned_attacks.reduce((sum,a)=>sum+a.pp,0);
            longest = Math.max(longest,budget);
            for (let left=budget;left>0;left--) {
                const slot = combat.choose(actor,target);
                assert.notEqual(slot.attack_id,'AttackStruggle');
                const before = slot.pp;
                combat.strike(actor,target,slot,'a','b',()=>0.5,own,other);
                assert.equal(slot.pp,before-1);
            }
            const slot = combat.choose(actor,target);
            assert.equal(slot.attack_id,'AttackStruggle');
            const recoil = combat.strike(actor,target,slot,'a','b',()=>0.5,own,other);
            assert.ok(recoil.effect_datas[0].damage>0);
            assert.ok(actor.hp<actor.hp_stat);
            assert.ok(actor.owned_attacks.every(a=>a.pp===0 && a.attack_id!=='AttackStruggle'));
        }
    }
    assert.deepEqual([count,seen.size,longest],[209,16,61]);
});
