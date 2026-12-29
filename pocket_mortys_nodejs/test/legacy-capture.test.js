'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const env = require('./fixture').setupServer();
const sql = async (q,args=[]) => (await env.pool.query(q,args))[0];
let battle_id,frames,neighbor,spawn;
async function post(path,body={}) {
    const res = await fetch(env.origin+'/session/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id:'s',battle_id,...body})});
    return {status:res.status,body:await res.json()};
}
const move = (extra={})=>post('battle/move',{type:'ITEM',move_id:'ItemMortyChip',owned_morty_id:'lead',...extra});
const ready = (extra={})=>post('battle/ready',extra);
const stock = async ()=> (await sql("SELECT quantity FROM owned_items WHERE item_id='ItemMortyChip'"))[0]?.quantity;
const turns = ()=> frames.filter(([name])=>name==='battle:turn-result').map(([,data])=>data);
beforeEach(async ()=>{
    for (const map of Object.values(env.world)) map.clear();
    for (const table of ['room_ids','users','decks','owned_morties','owned_items','mortydex']) await sql('DELETE FROM '+table);
    await sql("INSERT INTO users(secret,session_id,player_id,room_id,state,active_deck_id) VALUES "+
        "('one','s','p','field','WORLD',0),('two','t','q','field','WORLD',0)");
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('field','1','1')");
    await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attacks_array) "+
        "VALUES ('p','lead','MortyDefault',5,20,20,'[]')");
    await sql("INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES ('p',0,?)",[JSON.stringify(['lead'])]);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemMortyChip',2)");
    spawn = {state:'WORLD',wild_morty_id:'wild',morty_id:'MortyScruffy',is_shiny:'Shiny',placement:[1,1]};
    env.world.SpawnedMorties.set('field',[spawn]);
    frames = []; neighbor = [];
    env.world.activeSseConnections.set('p',(name,json)=>frames.push([name,JSON.parse(json)]));
    env.world.activeRoomSseConnections.set('field',new Set([(name)=>neighbor.push(name)]));
    assert.equal((await post('battle-wild-morty',{wild_morty_id:'wild'})).status,200);
    battle_id = frames.find(([name])=>name==='battle:start')[1].battle_id;
});

test('default capture spends one chip per ready turn and saves a single Shiny catch',async t=>{
    t.mock.method(Math,'random',()=>0.99);
    assert.equal((await ready()).status,200);
    assert.equal((await move()).status,200);
    assert.equal(await stock(),1);
    assert.equal(turns()[0].outcome,'CONTINUE');
    assert.equal((await move()).status,409);
    assert.equal((await ready()).status,200);
    t.mock.method(Math,'random',()=>0);
    const requests = await Promise.all([move(),move()]);
    assert.equal(requests.filter(r=>r.status===200).length,1);
    assert.equal((await move()).status,404);
    assert.equal(await stock(),0);
    assert.deepEqual(turns().map(x=>x.outcome),['CONTINUE','CAUGHT']);
    const player = turns()[1].player_datas.player;
    assert.deepEqual(player.owned_items,[{item_id:'ItemMortyChip',quantity:0}]);
    const id = player.rewards[0].owned_morty.owned_morty_id;
    assert.equal(player.rewards[0].added_to_active_deck,true);
    const profile = (await post('player-details')).body;
    assert.deepEqual(profile.owned_morties.map(m=>m.owned_morty_id),['lead',id]);
    assert.equal(profile.owned_morties[1].variant,'Shiny');
    assert.deepEqual(await sql('SELECT morty_id,caught FROM mortydex'),[{morty_id:'MortyScruffy',caught:'true'}]);
    assert.equal(neighbor.filter(n=>n==='room:wild-morty-removed').length,1);
    assert.ok(!neighbor.includes('battle:turn-result'));
});

test('default capture rejects unready, foreign, empty and full-storage attempts without closing the turn',async t=>{
    t.mock.method(Math,'random',()=>0);
    assert.equal((await ready({session_id:'t'})).status,403);
    assert.equal((await move()).status,409);
    await ready();
    assert.equal((await move({session_id:'t'})).status,403);
    assert.equal((await move({owned_morty_id:'other'})).status,409);
    await sql('UPDATE owned_items SET quantity=0');
    assert.equal((await move()).status,409);
    await sql('UPDATE owned_items SET quantity=1');
    await sql('UPDATE users SET morty_slots=1');
    assert.equal((await move()).status,409);
    assert.equal(await stock(),1);
    assert.deepEqual(turns(),[]);
    assert.equal(spawn.state,'BATTLE');
    await sql('UPDATE users SET morty_slots=2');
    assert.equal((await move()).status,200);
    assert.equal(await stock(),0);
});

test('failed default deck write rolls back chip, dex and catch before room replacement',async t=>{
    t.mock.method(Math,'random',()=>0);
    await ready();
    await sql("CREATE TRIGGER stop_deck BEFORE UPDATE ON decks FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await move()).status,500); }
    finally { await sql('DROP TRIGGER stop_deck'); }
    assert.equal(await stock(),2);
    assert.deepEqual(await sql('SELECT owned_morty_id FROM owned_morties'),[{owned_morty_id:'lead'}]);
    assert.deepEqual(await sql('SELECT caught FROM mortydex'),[{caught:'false'}]);
    assert.deepEqual(turns(),[]);
    assert.ok(!neighbor.includes('room:wild-morty-removed'));
    assert.equal(env.world.SpawnedMorties.get('field')[0],spawn);
    assert.equal((await move()).status,200);
    assert.equal(await stock(),1);
});

test('legacy storage capture preserves an unreadable deck and accepts an oversized historical stack',async t=>{
    t.mock.method(Math,'random',()=>0);
    await sql("UPDATE decks SET owned_morty_ids='lead'");
    await sql('UPDATE owned_items SET quantity=11');
    await ready();
    assert.equal((await move()).status,200);
    assert.equal(await stock(),10);
    assert.equal(turns()[0].player_datas.player.rewards[0].added_to_active_deck,false);
    assert.deepEqual(await sql('SELECT owned_morty_ids FROM decks'),[{owned_morty_ids:'lead'}]);
    assert.equal((await sql('SELECT id FROM owned_morties')).length,2);
});

test('a lost default encounter before commit leaves all capture writes uncommitted',async t=>{
    t.mock.method(Math,'random',()=>0);
    await ready();
    const get = env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db = await get();
        const execute = db.execute.bind(db);
        db.execute = async (query,args)=>{
            const result = await execute(query,args);
            if (query.startsWith('UPDATE decks SET')) env.battles.delete(battle_id);
            return result;
        };
        return db;
    });
    assert.equal((await move()).status,409);
    assert.equal(await stock(),2);
    assert.deepEqual(turns(),[]);
    assert.equal((await sql('SELECT id FROM owned_morties')).length,1);
    assert.deepEqual(await sql('SELECT caught FROM mortydex'),[{caught:'false'}]);
});
