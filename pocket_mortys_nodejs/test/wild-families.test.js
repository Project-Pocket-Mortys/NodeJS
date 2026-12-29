'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setupServer} = require('./fixture');
const {family,families,reachable,missing} = require('../tools/wild-coverage');
const rules = require('../lib/evolutions.json');
const growth = require('../lib/growth');
const {generate} = require('../lib/wild-combat');
const store = require('../lib/store-morty');
const env = setupServer({growth:true});

test('wild pool reachability counts donors at each stage', () => {
    assert.deepEqual([families.length,reachable.size,missing.length],[23,52,162]);
    assert.deepEqual(family('MortyEgg').at(-1),{id:'MortyTheOneTrue',copies:11});
    assert.deepEqual(family('MortyBlueShirt').at(-1),{id:'MortyRainbowShirt',copies:2160});
});

test('every evolution chain retains its target growth record across HTTP absorbs',async () => {
    const session_id = randomUUID();
    const user = {player_id:randomUUID()};
    const db = await env.pool.getConnection();
    const destinations = new Set(Object.values(rules).map(rule => rule[1]));
    const roots = Object.keys(rules).filter(id => !destinations.has(id));
    const tested = new Set();
    async function seed(id,inputs) {
        return store(db,user,generate(id,'Normal',5,inputs),inputs);
    }
    try {
        await db.execute("INSERT INTO users(secret,session_id,player_id,state,active_deck_id,decks_owned) VALUES ('fixture',?,?,'WORLD',0,1)",
            [session_id,user.player_id]);
        const starter = await seed('MortyDefault',growth.initial('MortyDefault'));
        await db.execute('INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,0,?)',
            [user.player_id,JSON.stringify([starter.row.owned_morty_id])]);
        for (const root of roots) {
            const inputs = growth.initial(root,()=>12);
            const target = await seed(root,inputs);
            let owned = target.row.owned_morty_id;
            for (const {id} of family(root).slice(0,-1)) {
                const [count,next] = rules[id];
                // Keep the real transformed target, synthesizing only same-stage donors.
                const donors = [];
                await db.beginTransaction();
                for (let i=0;i<count;i++) donors.push((await seed(id,growth.initial(id,()=>6))).row.owned_morty_id);
                await db.commit();
                const res = await fetch(env.origin+'/session/owned_morties/absorb',{
                    method:'POST',headers:{'Content-Type':'application/json'},
                    body:JSON.stringify({session_id,owned_morty_id:owned,absorb_owned_morty_ids:donors})
                });
                const result = await res.json();
                assert.equal(res.status,200,id+' '+JSON.stringify(result.error));
                assert.deepEqual(new Set(result.removed),new Set([owned,...donors]),id);
                assert.notEqual(result.created.owned_morty_id,owned);
                owned = result.created.owned_morty_id;
                const [[row]] = await db.execute('SELECT * FROM owned_morties WHERE id=?',[target.id]);
                assert.deepEqual([result.created.morty_id,row.morty_id,row.owned_morty_id,row.xp,row.evolution_points],
                    [next,next,owned,125,0],id);
                assert.deepEqual(await growth.read(db,row),inputs,id);
                // Exercise the first level-up on the persisted evolution without advancing the donor fixture.
                const win = growth.victory(row,inputs,{morty_id:'MortyDefault',level:15},true);
                const [step] = win.steps;
                assert.deepEqual([step.level,step.xp,step.xp_lower,step.xp_upper],[6,232,216,343],id);
                const stats = growth.stats(next,6,{ivs:inputs.ivs,evs:win.evs});
                for (const [key,value] of Object.entries(stats)) assert.equal(step[key],value,id);
                assert.equal(step.hp,step.hp_stat,id);
                tested.add(id);
            }
        }
        assert.deepEqual(tested,new Set(Object.keys(rules)));
        for (const table of ['owned_morties','morty_growth']) {
            const [[{n}]] = await db.query('SELECT COUNT(*) n FROM '+table);
            assert.equal(n,roots.length+1,table);
        }
    } finally {
        await db.rollback();
        db.release();
    }
});
