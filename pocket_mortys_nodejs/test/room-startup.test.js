'use strict';
const {test,mock} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setupServer} = require('./fixture');
const {stream,until} = require('./stream');

const delayed = Promise.withResolvers();
const env = setupServer({growth:true,async beforeLoad(pool) {
    await pool.execute("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('early','1','1'),('idle','2','1')");
    const execute = pool.execute.bind(pool);
    // Delay delivery of the real startup SELECT while the HTTP listener serves requests.
    mock.method(pool,'execute',async (sql,...params)=>{
        const rows = await execute(sql,...params);
        if (/^SELECT .* FROM room_ids$/i.test(sql.trim())) await delayed.promise;
        return rows;
    });
}});

test('late room initialization preserves a joined room and an in-progress capture',async t=>{
    t.after(()=>delayed.resolve());
    const session_id = randomUUID();
    async function post(path,fields={}) {
        const res = await fetch(env.origin+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({...fields,session_id})});
        const body = await res.json();
        assert.equal(res.status,200,path+' '+JSON.stringify(body.error));
        return body;
    }
    const account = await post('/user/register',{username:'Early',player_avatar_ids:['AvatarRickDefault']});
    const {owned_morty_id} = account.owned_morties[0];
    await env.pool.execute('UPDATE users SET session_id=?',[session_id]);
    const room = await post('/session/join-room',{world_id:'1'});
    const {wild_morty_id} = room.wild_morties[0];
    const {messages} = await stream(env,t,session_id);
    await post('/session/battle-wild-morty',{wild_morty_id});
    await until(()=>messages.some(([name])=>name==='battle:start'));
    const {battle_id} = messages.find(([name])=>name==='battle:start')[1];
    const {SpawnedMorties,SpawnedItems,SpawnedBots} = env.world;
    assert.equal(SpawnedMorties.has('idle'),false);
    delayed.resolve();
    await until(()=>SpawnedBots.has('idle'));
    assert.equal(SpawnedMorties.get('idle').length,8);
    assert.ok(SpawnedItems.get('idle').length);
    const active = SpawnedMorties.get('early').find(m=>m.wild_morty_id===wild_morty_id);
    assert.equal(active?.state,'BATTLE');
    await env.pool.execute('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle_id]);
    await post('/session/battle/ready',{battle_id});
    await post('/session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMortyChip'});
    await until(()=>messages.some(([name])=>name==='room:wild-morty-added'));
    const refresh = await post('/session/room-details');
    assert.deepEqual(refresh.pickups,room.pickups);
    assert.deepEqual(refresh.bots,room.bots);
    const ids = refresh.wild_morties.map(m=>m.wild_morty_id);
    const additions = messages.filter(([name])=>name==='room:wild-morty-added');
    assert.equal(additions.length,1);
    assert.deepEqual(ids.sort(),[...room.wild_morties.slice(1).map(m=>m.wild_morty_id),additions[0][1].wild_morty_id].sort());
    const [[record]] = await env.pool.execute('SELECT outcome FROM wild_encounters WHERE battle_id=?',[battle_id]);
    assert.equal(record.outcome,'CAUGHT');
    const [caught] = await env.pool.execute('SELECT morty_id FROM owned_morties WHERE owned_morty_id<>?',[owned_morty_id]);
    assert.deepEqual(caught.map(m=>m.morty_id),[active.morty_id]);
});
