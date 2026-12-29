'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {stream,until} = require('./stream');
const env = require('./fixture').setupServer({growth:true,parkTeams:require('../tools/park-fixture').teams});
process.env.PM_NODE_DIMENSIONS='quests-v1';
const sql = async (...args)=>(await env.pool.query(...args))[0];

async function trainer(name) {
    const session_id = randomUUID();
    const call = async (path,data={},status=200)=>{
        const r = await fetch(env.origin+'/'+path,{method:'POST',headers:{'content-type':'application/json'},
            body:JSON.stringify({session_id,...data})});
        assert.equal(r.status,status,path);
        return r.json();
    };
    const {player_id} = await call('user/register',{username:name,player_avatar_ids:['AvatarRickDefault']});
    await sql("UPDATE users SET session_id=?,level=10,state='WORLD',room_id='park' WHERE player_id=?",[session_id,player_id]);
    const start = (n,status)=>call('session/battle-custom-battle',{battle_config_id:'AnatomyParkFTUE'+n},status);
    const claim = status=>call('session/dimensions/dispense-dimension-ftue-rewards',{dimension_id:6},status);
    return {player_id,session_id,call,start,claim};
}

test('park checkpoints survive stream changes, rollback and earlier stage replay without sharing credit',async t=>{
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('park','6','1')");
    const a = await trainer('ParkOne'), b = await trainer('ParkTwo');
    const observer = await stream(env,t,b.session_id);
    let live = await stream(env,t,a.session_id);
    const stock = async ()=>(await sql("SELECT quantity FROM owned_items WHERE player_id=? AND item_id='ItemMrMeeseek'",[a.player_id]))[0].quantity;
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',8)",[a.player_id]);
    await a.claim(409);
    await a.start(2,409);
    const wins = ()=>sql('SELECT stage,battle_id FROM park_wins ORDER BY stage');
    const run = async (n,mode)=>{
        await a.start(n);
        await until(()=>live.messages.some(([name])=>name==='battle:start'));
        const [,start] = live.messages.splice(live.messages.findIndex(([name])=>name==='battle:start'),1)[0];
        const {battle_id,player} = start;
        const move = (type,status)=>a.call('session/battle/move',{battle_id,type,
            move_id:type==='ITEM'?'ItemMrMeeseek':null,owned_morty_id:player.active_owned_morty},status);
        if (mode==='retreat') return move('RUN');
        for (let i=0;i<2;i++) {
            await a.call('session/battle/ready',{battle_id});
            if (i===1 && mode==='rollback') {
                const left = await stock();
                await sql("CREATE TRIGGER fail_park BEFORE INSERT ON park_wins FOR EACH ROW SIGNAL SQLSTATE '45000'");
                try {
                    await move('ITEM',500);
                    assert.equal(await stock(),left);
                    assert.deepEqual(await wins(),[]);
                    assert.deepEqual(await sql('SELECT outcome,turn_number FROM wild_encounters WHERE battle_id=?',[battle_id]),
                        [{outcome:'ACTIVE',turn_number:1}]);
                } finally { await sql('DROP TRIGGER fail_park'); }
            }
            await move('ITEM');
        }
        await move('ITEM',404);
        return battle_id;
    };
    await run(1,'retreat');
    await a.start(2,409);
    const first = await run(1,'rollback');
    await live.close();
    live = await stream(env,t,a.session_id);
    await run(1);
    assert.deepEqual(await wins(),[{stage:1,battle_id:first}]);
    await a.start(3,409);
    const second = await run(2);
    await a.claim(409);
    const third = await run(3);
    assert.deepEqual(await wins(),[first,second,third].map((battle_id,i)=>({stage:i+1,battle_id})));
    assert.equal(await stock(),0);
    await b.start(2,409);
    await b.claim(409);
    assert.ok(!observer.messages.some(([name])=>name.startsWith('battle:')));
    const claims = await Promise.all([a.claim(),a.claim()]);
    assert.deepEqual(claims.flatMap(r=>r.rewards.map(m=>m.player_avatar_id)),['AvatarDrXenonBloom']);
    await a.start(1,409);
    await sql('DELETE FROM park_wins');
    assert.deepEqual(await a.claim(),{rewards:[]});
    await a.start(1,409);
});
