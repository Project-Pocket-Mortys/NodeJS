'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setupServer} = require('./fixture');
const combat = require('../lib/wild-combat');
const growth = require('../lib/growth');
const env = setupServer({growth:true});
const session = randomUUID(), other = randomUUID(), room = 'meadow';
const query = async (sql,params=[]) => (await env.pool.execute(sql,params))[0];
async function post(path,fields) {
    const response = await fetch(env.origin+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id:session,...fields})});
    return {status:response.status,body:await response.json()};
}
const tables = ['wild_encounters','wild_xp_awards','owned_items','decks','mortydex','owned_morties','users','room_ids','owned_avatars'];
beforeEach(async () => {
    for (const battle of env.battles.values()) clearTimeout(battle.timeoutId);
    for (const map of Object.values(env.world)) map.clear();
    for (const table of tables) await query('DELETE FROM '+table);
});

async function encounter(t) {
    t.mock.method(require('node:crypto'),'randomInt',n => Math.floor(n/2));
    const r = await post('/user/register',{username:'Fixture',player_avatar_ids:['AvatarRickDefault']});
    assert.equal(r.status,200);
    const [{player_id,owned_morty_id}] = await query('SELECT player_id,owned_morty_id FROM owned_morties');
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await query("UPDATE users SET session_id=?,room_id=?,state='WORLD'",[session,room]);
    await query("INSERT INTO users(player_id,session_id,room_id,secret,state) VALUES (?,?,?,'fixture','WORLD')",
        [randomUUID(),other,room]);
    const spawn = {wild_morty_id:randomUUID(),state:'WORLD',morty_id:'MortyScruffy',is_shiny:'Shiny',placement:[1,2]};
    env.world.SpawnedMorties.set(room,[spawn]);
    const privateEvents = [],publicEvents = [];
    env.world.activeSseConnections.set(player_id,(name,data)=>privateEvents.push([name,JSON.parse(data)]));
    env.world.activeRoomSseConnections.set(room,new Set([(name,data)=>publicEvents.push([name,JSON.parse(data)])]));
    const start = () => post('/session/battle-wild-morty',{wild_morty_id:spawn.wild_morty_id});
    assert.equal((await start()).status,200);
    const [name,payload] = privateEvents.shift();
    assert.equal(name,'battle:start');
    const {battle_id} = payload;
    const ready = (fields={}) => post('/session/battle/ready',{battle_id,...fields});
    const move = (fields={}) => post('/session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMortyChip',...fields});
    const roll = value => query('UPDATE wild_encounters SET next_roll=? WHERE battle_id=?',[value,battle_id]);
    const stock = async () => (await query("SELECT quantity FROM owned_items WHERE item_id='ItemMortyChip'"))[0].quantity;
    const record = async () => (await query('SELECT * FROM wild_encounters WHERE battle_id=?',[battle_id]))[0];
    const turns = () => privateEvents.filter(([name])=>name==='battle:turn-result').map(pair=>pair[1]);
    return {payload,ready,move,roll,stock,record,start,turns,spawn,publicEvents,player_id,owned_morty_id,battle_id};
}

test('campaign chip boundaries and binary32 damage fixtures',() => {
    for (const [max,hp,count] of [[100,100,86],[100,50,171],[100,34,251],[100,33,255],[299,100,255],[1,1,86]]) {
        for (let roll=0;roll<255;roll++) assert.equal(combat.caught(max,hp,roll),roll<count);
    }
    for (const args of [[0,0,1],[100,0,1],[100,101,1],[100,100,255],[100,100,-1]]) {
        assert.throws(()=>combat.caught(...args),/FAILED/);
    }
    for (const [args,expected] of [
        [[12,12,30,29,45,1,false,0.85],9],[[12,12,30,29,45,1,false,1],11],
        [[12,12,30,29,45,1,true,1],16],[[5,16,10,40,50,1.75,false,0.90],10],
        [[60,70,130,80,100,0.75,false,0.90],65],[[1,1,1,100,1,0.75,false,0.85],1],
        [[100,100,255,100,100,1.75,true,1],576],[[5,5,11,11,50,1,false,1],8],
        [[1,73,15,20,65,1,false,1],7]
    ]) assert.equal(combat.damage(...args),expected);
});

test('capture preserves damaged HP, spent AP, variant and private growth on reload exactly once',async t => {
    const f = await encounter(t);
    const [enemy] = f.payload.opponent.owned_morties;
    assert.equal(enemy.owned_morty_id,combat.model);
    assert.equal(enemy.level,5);
    assert.equal(enemy.variant,'Shiny');
    assert.deepEqual(enemy.owned_attacks.map(a=>a.attack_id),['AttackSlam']);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.move({type:'ATTACK',move_id:'AttackOutburst'})).status,200);
    const current = (await f.record()).current_json;
    assert.ok(current.hp < enemy.hp);
    assert.equal(current.owned_attacks[0].pp,enemy.owned_attacks[0].pp-1);
    await f.roll(0);
    assert.equal((await f.ready()).status,200);
    const results = await Promise.all([f.move(),f.move()]);
    assert.equal(results.filter(r=>r.status===200).length,1,JSON.stringify(results));
    assert.equal(await f.stock(),0);
    assert.equal((await f.move()).status,404);
    const win = f.turns().at(-1);
    assert.equal(win.outcome,'CAUGHT');
    assert.equal(win.turn_datas[0].success,true);
    const [reward] = win.player_datas.player.rewards;
    assert.equal(reward.added_to_active_deck,false);
    const captured = reward.owned_morty;
    assert.equal(captured.hp,current.hp);
    assert.deepEqual(captured.owned_attacks,current.owned_attacks);
    assert.ok(![combat.model,f.spawn.wild_morty_id].includes(captured.owned_morty_id));
    const {body} = await post('/session/player-details',{});
    assert.equal(body.owned_morties.length,2);
    assert.deepEqual(body.owned_morties.find(m=>m.morty_id===enemy.morty_id),captured);
    assert.deepEqual(body.decks[0].owned_morty_ids,[f.owned_morty_id]);
    assert.deepEqual(body.mortydex.filter(m=>m.morty_id===enemy.morty_id),[{morty_id:enemy.morty_id,caught:true}]);
    const record = await f.record();
    const [saved] = await query('SELECT * FROM owned_morties WHERE id=?',[record.captured_row_id]);
    assert.deepEqual(await growth.read(env.pool,saved),record.growth_json);
    assert.deepEqual(await query('SELECT * FROM wild_xp_awards'),[]);
    assert.ok(f.publicEvents.some(([n,d])=>n==='room:wild-morty-removed' && d.wild_morty_id===f.spawn.wild_morty_id));
    assert.doesNotMatch(JSON.stringify(f.publicEvents),/battle:turn-result|owned_items|owned_attacks|rewards/);
    assert.doesNotMatch(JSON.stringify([f.payload,f.turns()]),/next_roll|growth_json|ivs|evs/);
});

test('failure consumes one chip, retaliates once and closes the selection until ready',async t => {
    const f = await encounter(t);
    await query("UPDATE owned_items SET quantity=2 WHERE item_id='ItemMortyChip'");
    await f.roll(86);
    assert.equal((await f.move()).status,409);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.ready()).status,409);
    assert.equal((await f.move()).status,200);
    const [turn] = f.turns();
    assert.equal(turn.outcome,'CONTINUE');
    assert.equal(turn.turn_datas[0].success,false);
    assert.equal(turn.turn_datas[1].attack_id,'AttackSlam');
    assert.equal((await f.move()).status,409);
    assert.equal(await f.stock(),1);
    assert.equal(f.turns().length,1);
    assert.equal((await f.record()).turn_number,1);
    await f.roll(85);
    await f.ready();
    assert.equal((await f.move()).status,200);
    assert.equal(await f.stock(),0);
    assert.equal(f.turns().at(-1).outcome,'CAUGHT');
});

test('foreign player, bad actor, empty stock, storage cap and corrupt inputs leave turn untouched',async t => {
    const f = await encounter(t);
    assert.equal((await f.ready({session_id:other})).status,403);
    await f.roll(0);
    await f.ready();
    assert.equal((await f.move({session_id:other})).status,403);
    assert.equal((await f.move({owned_morty_id:randomUUID()})).status,409);
    await query("UPDATE owned_items SET quantity=0 WHERE item_id='ItemMortyChip'");
    assert.equal((await f.move()).status,409);
    await query("UPDATE owned_items SET quantity=1 WHERE item_id='ItemMortyChip'");
    await query('UPDATE users SET morty_slots=1');
    assert.equal((await f.move()).status,409);
    await query('UPDATE users SET morty_slots=350');
    await query("UPDATE wild_encounters SET growth_json=JSON_SET(growth_json,'$.ivs.hp',16)");
    assert.equal((await f.move()).status,409);
    assert.equal(await f.stock(),1);
    assert.equal(f.turns().length,0);
    assert.equal((await f.record()).turn_number,0);
});

test('late ledger failure rolls back stock, dex, capture and growth before retry',async t => {
    const f = await encounter(t);
    await f.roll(0);
    await f.ready();
    await query("CREATE TRIGGER fail_capture BEFORE UPDATE ON wild_encounters FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await f.move()).status,500);
        assert.equal(await f.stock(),1);
        assert.equal(f.turns().length,0);
        assert.equal((await query('SELECT * FROM morty_growth')).length,1);
        assert.equal((await query('SELECT * FROM owned_morties')).length,1);
        assert.equal((await query("SELECT caught FROM mortydex WHERE morty_id='MortyScruffy'"))[0].caught,'false');
    } finally { await query('DROP TRIGGER fail_capture'); }
    assert.equal((await f.move()).status,200);
    assert.equal((await f.record()).outcome,'CAUGHT');
});
test('timeout releases the real spawn and does not charge',async t => {
    const f = await encounter(t);
    await f.ready();
    env.battles.get(f.battle_id).deadline = Date.now()-1;
    assert.equal((await f.move()).status,409);
    assert.equal((await f.record()).outcome,'ABANDONED');
    assert.equal(f.spawn.state,'WORLD');
    assert.equal(await f.stock(),1);
    assert.equal(f.turns()[0].outcome,'ABANDONED');
    assert.equal((await f.start()).status,200);
});
