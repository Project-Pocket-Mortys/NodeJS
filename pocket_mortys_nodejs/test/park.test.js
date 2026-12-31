'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {stream,until} = require('./stream');
const {launcherTeams,teams} = require('../tools/park-fixture');
const parkTeams = launcherTeams({checkOnly:false,preview:false,requested:true});
const env = require('./fixture').setupServer({growth:true,parkTeams});
process.env.PM_NODE_DIMENSIONS='quests-v1';
const sql = async (...args)=>(await env.pool.query(...args))[0];

beforeEach(async()=>{
    for (const battle of env.battles.values()) clearTimeout(battle.timeoutId);
    for (const map of Object.values(env.world)) map.clear();
    for (const table of ['park_wins','wild_encounters','room_ids','owned_items','owned_morties',
        'decks','mortydex','owned_avatars','users']) await sql('DELETE FROM '+table);
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('park','6','1')");
});

test('only explicit interactive Park rehearsals and preview checks inject synthetic teams',()=>{
    assert.equal(parkTeams,teams);
    assert.equal(launcherTeams({checkOnly:false,preview:true,requested:false}),null);
    assert.equal(launcherTeams({checkOnly:false,preview:false,requested:false}),null);
    assert.equal(launcherTeams({checkOnly:true,preview:true,requested:false}),teams);
    assert.equal(launcherTeams({checkOnly:true,preview:false,requested:false}),null);
    assert.throws(()=>launcherTeams({checkOnly:true,preview:false,requested:true}),/shop-preview/);
});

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

test('Park entry requires an exact connected room before the first battle frame',async t=>{
    const a=await trainer('ParkRoom');
    const live=await stream(env,t,a.session_id);
    for (const room of ['PARK','null']) {
        await sql('UPDATE users SET room_id=? WHERE player_id=?',[room,a.player_id]);
        if (room==='null') await sql("UPDATE room_ids SET room_id='null'");
        await a.start(1,409);
        assert.deepEqual(await sql('SELECT * FROM wild_encounters'),[]);
        assert.equal(live.messages.some(([name])=>name==='battle:start'),false);
    }
    await sql("UPDATE room_ids SET room_id='park'");
    await sql("UPDATE users SET room_id='park' WHERE player_id=?",[a.player_id]);
    await a.start(1);
    await until(()=>live.messages.some(([name])=>name==='battle:start'));
    const [,start]=live.messages.find(([name])=>name==='battle:start');
    await a.call('session/battle/move',{battle_id:start.battle_id,type:'RUN',owned_morty_id:start.player.active_owned_morty});
    assert.deepEqual(await sql('SELECT * FROM park_wins'),[]);
});

for (const legacy of [false,true]) test('park checkpoints survive reconnect, rollback and replay, legacy trainer '+legacy,async t=>{
    const a = await trainer(legacy?'OldOne':'ParkOne'), b = await trainer(legacy?'OldTwo':'ParkTwo');
    if (legacy) {
        await sql('DELETE FROM trainer_growth WHERE player_id=?',[a.player_id]);
        await sql('DELETE FROM morty_growth WHERE player_id=?',[a.player_id]);
    }
    const saved=async()=>sql('SELECT u.level,u.xp,u.coins,u.coupons,m.xp AS fighter,m.level AS fighter_level '+
        'FROM users u JOIN owned_morties m ON m.player_id=u.player_id WHERE u.player_id=?',[a.player_id]);
    const before=await saved();
    const observer = await stream(env,t,b.session_id);
    let live = await stream(env,t,a.session_id);
    const stock = async ()=>(await sql("SELECT quantity FROM owned_items WHERE player_id=? AND item_id='ItemMrMeeseek'",[a.player_id]))[0].quantity;
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',8)",[a.player_id]);
    await a.claim(409);
    await a.start(2,409);
    await sql('UPDATE users SET level=9 WHERE player_id=?',[a.player_id]);
    await a.start(1,409);
    await sql('UPDATE users SET level=10 WHERE player_id=?',[a.player_id]);
    await sql("UPDATE room_ids SET world_id='1' WHERE room_id='park'");
    await a.start(1,409);
    await sql("UPDATE room_ids SET world_id='6' WHERE room_id='park'");
    assert.equal(live.messages.some(([name])=>name==='battle:start'),false);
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
    // A second connection can insert a conflicting room even after the
    // existing row was locked. Reject the encounter before publishing it.
    const challenges=require('../lib/challenges');
    const commit=challenges.commit;
    const prior=await sql('SELECT battle_id,outcome FROM wild_encounters ORDER BY battle_id');
    t.mock.method(challenges,'commit',async (...args)=>{
        await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('PARK','1','1')");
        return commit(...args);
    },{times:1});
    await a.start(2,409);
    assert.deepEqual(await sql('SELECT battle_id,outcome FROM wild_encounters ORDER BY battle_id'),prior);
    assert.deepEqual(await wins(),[{stage:1,battle_id:first}]);
    assert.equal(env.battles.size,0);
    assert.equal(live.messages.some(([name])=>name==='battle:start'),false);
    assert.equal(observer.messages.some(([name])=>name==='battle:start'),false);
    await sql("DELETE FROM room_ids WHERE world_id='1'");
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
    assert.deepEqual(await saved(),before);
    assert.equal((await sql('SELECT * FROM trainer_growth WHERE player_id=?',[a.player_id])).length,legacy?0:1);
    assert.equal((await sql('SELECT * FROM morty_growth WHERE player_id=?',[a.player_id])).length,legacy?0:1);
    await sql('DELETE FROM park_wins');
    assert.deepEqual(await a.claim(),{rewards:[]});
    await a.start(1,409);
});

test('failed park start delivery leaves stage one retryable without reporting success',async()=>{
    const a=await trainer('ClosedPark');
    env.world.activeSseConnections.set(a.player_id,()=>{throw Error('stream closed');});
    await a.start(1,409);
    assert.equal(env.battles.size,0);
    assert.deepEqual(await sql('SELECT stage FROM park_wins'),[]);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE player_id=?',[a.player_id]),[{outcome:'ABANDONED'}]);
    const frames=[];
    env.world.activeSseConnections.set(a.player_id,(name,json)=>frames.push([name,JSON.parse(json)]));
    await a.start(1);
    const [,start]=frames.find(([name])=>name==='battle:start');
    assert.equal(start.battle_type,'PvCB');
    assert.equal(start.opponent.username,'Anatomy Park');
    await a.call('session/battle/move',{battle_id:start.battle_id,type:'RUN'});
});

test('a starter can clear all three synthetic Park teams with Outburst and shop Serums',async t=>{
    const a = await trainer('ParkStarter');
    await sql('UPDATE users SET coins=6000 WHERE player_id=?',[a.player_id]);
    const events = [];
    env.world.activeSseConnections.set(a.player_id,(name,data)=>events.push([name,JSON.parse(data)]));
    t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
    const growth = require('../lib/growth');
    const initialStats = growth.initial;
    t.mock.method(growth,'initial',name=>initialStats(name,()=>8));
    const profile = ()=>a.call('session/player-details');
    const initial = await profile();
    const [lead] = initial.owned_morties;
    assert.equal(lead.level,5);
    let coins = initial.coins, serums = 1;
    const ap = m=>m.owned_attacks.find(r=>r.attack_id==='AttackOutburst').pp;
    // The fixed median draws knock out an unassisted starter. A lost
    // attempt must not advance the stage or prevent healing and retry.
    await a.start(1);
    const lost = events.findLast(([name])=>name==='battle:start')[1].battle_id;
    for (let turn=0;turn<ap(lead);turn++) {
        await a.call('session/battle/ready',{battle_id:lost});
        await a.call('session/battle/move',{battle_id:lost,owned_morty_id:lead.owned_morty_id,
            type:'ATTACK',move_id:'AttackOutburst'});
        if (events.findLast(([name])=>name==='battle:turn-result')[1].outcome!=='CONTINUE') break;
    }
    assert.equal(events.findLast(([name])=>name==='battle:turn-result')[1].outcome,'LOSE');
    assert.deepEqual(await sql('SELECT stage FROM park_wins'),[]);
    await a.start(2,409);
    for (const n of [1,2,3]) {
        await a.call('session/heal');
        while (serums<9) {
            const sale = await a.call('session/buy-item',{item_id:'ItemSerum'});
            coins -= 250;
            serums++;
            assert.equal(sale.coins,coins);
            assert.equal(sale.result.quantity,serums);
        }
        await a.start(n);
        const {battle_id,opponent} = events.findLast(([name])=>name==='battle:start')[1];
        assert.equal(opponent.type,8);
        const opponents = new Set([opponent.active_owned_morty]);
        let outcome,spent=0;
        while (spent<ap(lead)) {
            await a.call('session/battle/ready',{battle_id});
            const heal = (await profile()).owned_morties[0].hp<=9;
            await a.call('session/battle/move',{battle_id,owned_morty_id:lead.owned_morty_id,
                type:heal?'ITEM':'ATTACK',move_id:heal?'ItemSerum':'AttackOutburst'});
            if (heal) serums--;
            else spent++;
            const result = events.findLast(([name])=>name==='battle:turn-result')[1];
            assert.equal(result.battle_id,battle_id);
            outcome = result.outcome;
            if (outcome!=='CONTINUE') break;
            const next = result.player_datas.opponent.active_owned_morty;
            if (next) opponents.add(next);
        }
        assert.equal(outcome,'WIN');
        assert.deepEqual([...opponents],opponent.owned_morties.map(m=>m.owned_morty_id));
        const after = await profile();
        assert.equal(ap(after.owned_morties[0]),ap(lead)-spent);
        assert.equal(after.owned_morties[0].xp,lead.xp);
        assert.equal(after.xp,initial.xp);
        assert.equal(after.owned_items.find(r=>r.item_id==='ItemSerum').quantity,serums);
        assert.equal(after.coins,coins);
        if (n<3) await a.claim(409);
    }
    assert.deepEqual((await a.claim()).rewards.map(r=>r.player_avatar_id),['AvatarDrXenonBloom']);
    assert.deepEqual((await a.claim()).rewards,[]);
    assert.equal((await profile()).owned_avatars.filter(a=>a.player_avatar_id==='AvatarDrXenonBloom').length,1);
});

test('reserve validation keeps Anatomy Park turn and checkpoint intact until the winning hit',async t=>{
    t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
    const a=await trainer('ParkBench');
    const [{owned_morty_id}]=await sql('SELECT owned_morty_id FROM owned_morties');
    const {broken}=await require('./event-reserves')(sql,a.player_id,owned_morty_id);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',2)",[a.player_id]);
    const live=await stream(env,t,a.session_id);
    await a.start(1);
    await until(()=>live.messages.some(([name])=>name==='battle:start'));
    const {battle_id}=live.messages.find(([name])=>name==='battle:start')[1];
    const turns=()=>live.messages.filter(([name])=>name==='battle:turn-result').map(([,data])=>data);
    for (let i=0;i<2;i++) {
        await a.call('session/battle/ready',{battle_id});
        await a.call('session/battle/move',{battle_id,owned_morty_id,type:'SWITCH',move_id:broken},409);
        assert.deepEqual(await sql('SELECT stage FROM park_wins'),[]);
        assert.deepEqual(await sql("SELECT quantity FROM owned_items WHERE item_id='ItemMrMeeseek'"),[{quantity:2-i}]);
        await a.call('session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMrMeeseek'});
        await until(()=>turns().length>=i+1);
        assert.equal(turns()[i].outcome,i===0?'CONTINUE':'WIN');
    }
    assert.deepEqual(await sql('SELECT stage,battle_id FROM park_wins'),[{stage:1,battle_id}]);
    assert.equal(turns().length,2);
    await a.claim(409);
    await live.close();
});
