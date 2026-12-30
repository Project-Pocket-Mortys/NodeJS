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
    for (const battle of env.battles.values()) clearTimeout(battle.timeoutId);
    for (const map of Object.values(env.world)) map.clear();
    for (const table of ['room_ids','users','decks','owned_morties','owned_items','mortydex']) await sql('DELETE FROM '+table);
    await sql("INSERT INTO users(secret,session_id,player_id,room_id,state,active_deck_id) VALUES "+
        "('one','s','p','field','WORLD',0),('two','t','q','field','WORLD',0)");
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('field','1','1')");
    await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attacks_array) "+
        "VALUES ('p','lead','MortyDefault',5,20,20,?)",[JSON.stringify([
            {attack_id:'AttackOutburst',position:0,pp:2,pp_stat:12}
        ])]);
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
    assert.deepEqual([player.rewards[0].amount,player.rewards[0].amount_received],[1,1]);
    assert.equal(player.rewards[0].added_to_active_deck,true);
    const profile = (await post('player-details')).body;
    assert.deepEqual(profile.owned_morties.map(m=>m.owned_morty_id),['lead',id]);
    assert.equal(profile.owned_morties[1].variant,'Shiny');
    const enemy = frames.find(([name])=>name==='battle:start')[1].opponent.owned_morties[0];
    assert.deepEqual([enemy.level,enemy.xp,enemy.xp_lower,enemy.xp_upper],[5,125,125,216]);
    const caught = player.rewards[0].owned_morty;
    assert.deepEqual([caught.xp,caught.xp_lower,caught.xp_upper,caught.evolution_points],[125,125,216,0]);
    assert.deepEqual(enemy.owned_attacks,[{attack_id:'AttackSlam',position:0,pp:12,pp_stat:12}]);
    assert.deepEqual(turns()[0].turn_datas[1].attacker_morty_datas[0].owned_attacks,[{attack_id:'AttackSlam',pp:11}]);
    assert.deepEqual(caught.owned_attacks,[{attack_id:'AttackSlam',position:0,pp:11,pp_stat:12}]);
    assert.deepEqual(profile.owned_morties[1],caught);
    assert.equal((await post('heal')).status,200);
    assert.deepEqual((await post('player-details')).body.owned_morties[1].owned_attacks,enemy.owned_attacks);
    assert.deepEqual(await sql('SELECT morty_id,caught FROM mortydex'),[{morty_id:'MortyScruffy',caught:'true'}]);
    assert.equal(neighbor.filter(n=>n==='room:wild-morty-removed').length,1);
    assert.ok(!neighbor.includes('battle:turn-result'));
});

for (const [level,lower,upper] of [[1,1,8],[100,1000000,1030301]]) {
    test('default capture at level '+level+' keeps its XP bounds without changing the lead',async t=>{
        t.mock.method(Math,'random',()=>0);
        assert.equal((await move({type:'RUN'})).status,200);
        await sql("UPDATE owned_morties SET level=? WHERE owned_morty_id='lead'",[level]);
        assert.equal((await post('battle-wild-morty',{wild_morty_id:'wild'})).status,200);
        const start = frames.filter(([name])=>name==='battle:start').at(-1)[1];
        battle_id = start.battle_id;
        assert.equal((await ready()).status,200);
        assert.equal((await move()).status,200);
        const caught = turns().at(-1).player_datas.player.rewards[0].owned_morty;
        const [lead,saved] = (await post('player-details')).body.owned_morties;
        for (const m of [start.opponent.owned_morties[0],caught,saved]) {
            assert.deepEqual([m.level,m.xp,m.xp_lower,m.xp_upper],[level,lower,lower,upper]);
        }
        assert.deepEqual(caught,saved);
        assert.deepEqual([lead.xp_lower,lead.xp_upper],[null,null]);
    });
}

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
    const reward = turns()[0].player_datas.player.rewards[0];
    assert.equal(reward.added_to_active_deck,false);
    const [stored] = await sql("SELECT xp,xp_lower,xp_upper,evolution_points FROM owned_morties WHERE owned_morty_id=?",
        [reward.owned_morty.owned_morty_id]);
    assert.deepEqual(stored,{xp:125,xp_lower:125,xp_upper:216,evolution_points:0});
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

const attack = (move_id='AttackOutburst',extra={})=>move({type:'ATTACK',move_id,...extra});
async function savedLead() {
    const [{hp,attacks_array}] = await sql("SELECT hp,attacks_array FROM owned_morties WHERE owned_morty_id='lead'");
    return [hp,JSON.parse(attacks_array)[0].pp];
}

test('default wild attack and missed chip preserve retaliation through retreat, reload and healing',async t=>{
    t.mock.method(Math,'random',()=>0.99);
    await ready();
    assert.equal((await move()).status,200);
    assert.deepEqual(await savedLead(),[17,2]);
    assert.equal(await stock(),1);
    assert.equal((await attack()).status,409);
    await ready();
    assert.equal((await attack('AttackCry')).status,409);
    assert.equal((await attack('AttackStruggle')).status,409);
    assert.equal((await attack('AttackOutburst',{owned_morty_id:'other'})).status,409);
    const pair = await Promise.all([attack(),attack()]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(await savedLead(),[14,1]);
    const [hit,counter] = turns()[1].turn_datas;
    assert.deepEqual(hit.attacker_morty_datas[0].owned_attacks,[{attack_id:'AttackOutburst',pp:1}]);
    assert.equal(counter.effect_datas[0].defender_morty_datas[0].hp,14);
    assert.deepEqual(counter.attacker_morty_datas[0].owned_attacks,[{attack_id:'AttackSlam',pp:10}]);
    assert.equal((await move({type:'RUN'})).status,200);
    const [lead] = (await post('player-details')).body.owned_morties;
    assert.deepEqual([lead.hp,lead.owned_attacks[0].pp],[14,1]);
    assert.equal((await post('heal')).status,200);
    assert.deepEqual(await savedLead(),[20,12]);
});

test('default wild exhaustion permits Struggle and the winning hit takes no retaliation',async t=>{
    t.mock.method(Math,'random',()=>0);
    for (let i=0;i<2;i++) {
        await ready();
        assert.equal((await attack()).status,200);
    }
    assert.deepEqual(await savedLead(),[18,0]);
    await ready();
    assert.equal((await attack()).status,409);
    assert.equal((await attack('AttackStruggle')).status,200);
    assert.equal(turns().at(-1).outcome,'WIN');
    assert.deepEqual(turns().at(-1).turn_datas[0].attacker_morty_datas,[]);
    assert.deepEqual(await savedLead(),[18,0]);
    assert.equal((await attack()).status,404);
});

test('retaliation failure restores chip and attack costs and leaves the same default turn open',async t=>{
    t.mock.method(Math,'random',()=>0.99);
    await ready();
    await sql("CREATE TRIGGER stop_damage BEFORE UPDATE ON owned_morties FOR EACH ROW "+
        "BEGIN IF NEW.hp<>OLD.hp THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try {
        assert.equal((await move()).status,500);
        assert.equal((await attack()).status,500);
    } finally { await sql('DROP TRIGGER stop_damage'); }
    assert.deepEqual(await savedLead(),[20,2]);
    assert.equal(await stock(),2);
    assert.deepEqual(turns(),[]);
    assert.equal((await attack()).status,200);
    assert.deepEqual(await savedLead(),[17,1]);
    const enemy = frames.find(([key])=>key==='battle:start')[1].opponent.owned_morties[0];
    assert.equal(turns()[0].turn_datas[0].effect_datas[0].defender_morty_datas[0].hp,enemy.hp_stat-7);
});

test('default wild attacks accept a missing saved maximum but reject stale AP and HP',async t=>{
    t.mock.method(Math,'random',()=>0);
    assert.equal((await move({type:'RUN'})).status,200);
    const set = (hp,pp)=>sql('UPDATE owned_morties SET hp=?,attacks_array=?',
        [hp,JSON.stringify([{attack_id:'AttackOutburst',position:3,pp}])]);
    await set(1,2);
    assert.equal((await post('battle-wild-morty',{wild_morty_id:'wild'})).status,200);
    battle_id = frames.filter(([name])=>name==='battle:start').at(-1)[1].battle_id;
    await ready();
    await set(1,1);
    assert.equal((await attack()).status,409);
    await set(2,2);
    assert.equal((await attack()).status,409);
    await set(1,2);
    assert.equal((await attack()).status,200);
    assert.equal(turns().at(-1).outcome,'LOSE');
    assert.deepEqual(await savedLead(),[20,12]);
    const [lead] = (await post('player-details')).body.owned_morties;
    assert.equal(lead.hp,20);
    assert.deepEqual(lead.owned_attacks,[{attack_id:'AttackOutburst',position:3,pp:12,pp_stat:12}]);
    assert.equal((await post('heal')).status,200);
    assert.deepEqual(await savedLead(),[20,12]);
});

async function withReserve(hp,leadHp=20) {
    assert.equal((await move({type:'RUN'})).status,200);
    await sql('UPDATE owned_morties SET hp=?',[leadHp]);
    await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attacks_array) "+
        "VALUES ('p','bench','MortyScruffy',5,?,20,?)",[hp,JSON.stringify([
            {attack_id:'AttackFlail',position:2,pp:3,pp_stat:require('../lib/attack-ap.json').AttackFlail}
        ])]);
    await sql('UPDATE decks SET owned_morty_ids=?',[JSON.stringify(['lead','bench'])]);
    frames.length = 0;
    assert.equal((await post('battle-wild-morty',{wild_morty_id:'wild'})).status,200);
    battle_id = frames.find(([name])=>name==='battle:start')[1].battle_id;
}
const swap = (owned_morty_id='lead',move_id='bench')=>move({type:'SWITCH',owned_morty_id,move_id});
const benchHp = async ()=> (await sql("SELECT hp FROM owned_morties WHERE owned_morty_id='bench'"))[0].hp;

test('default voluntary switch takes one counter then forced replacement takes none',async t=>{
    await withReserve(1);
    t.mock.method(Math,'random',()=>0.5);
    assert.equal((await swap()).status,409);
    await ready();
    for (const ids of [['lead','lead'],['bench','lead'],['lead','foreign']])
        assert.equal((await swap(...ids)).status,409);
    assert.equal((await swap()).status,200);
    const first = turns()[0];
    assert.equal(first.outcome,'FORCE_SWITCH');
    assert.deepEqual(first.turn_datas.map(a=>a.type),['SWITCH','ATTACK']);
    assert.equal(first.turn_datas[0].owned_morty_id,'bench');
    assert.deepEqual(first.turn_datas[1].effect_datas[0].defender_morty_datas,[{owned_morty_id:'bench',hp:0}]);
    assert.equal(await benchHp(),0);
    assert.equal(spawn.state,'BATTLE');
    assert.equal((await swap('bench','lead')).status,409);
    await ready();
    assert.equal((await move({owned_morty_id:'bench'})).status,409);
    assert.equal((await attack('AttackFlail',{owned_morty_id:'bench'})).status,409);
    const pair = await Promise.all([swap('bench','lead'),swap('bench','lead')]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(turns()[1].turn_datas.map(a=>a.type),['SWITCH']);
    assert.equal(turns()[1].outcome,'CONTINUE');
    assert.equal(turns()[1].player_datas.player.active_owned_morty,'lead');
    assert.equal((await move({type:'RUN'})).status,200);
    assert.deepEqual(await savedLead(),[20,2]);
    assert.equal(await stock(),2);
    assert.deepEqual((await post('player-details')).body.owned_morties.map(m=>m.hp),[20,0]);
    assert.ok(!neighbor.includes('battle:turn-result'));
});

for (const source of ['chip','attack']) test('default '+source+' knockout lets the reserve fight and capture',async t=>{
    await withReserve(20,1);
    t.mock.method(Math,'random',()=>0.99);
    await ready();
    assert.equal((await (source==='chip'?move():attack())).status,200);
    assert.equal(turns()[0].outcome,'FORCE_SWITCH');
    assert.notEqual(turns()[0].battle_abandoned,true);
    await ready();
    assert.equal((await swap()).status,200);
    assert.equal(await benchHp(),20);
    await ready();
    assert.equal((await attack()).status,409);
    assert.equal((await attack('AttackFlail',{owned_morty_id:'bench'})).status,200);
    assert.equal(await benchHp(),17);
    assert.equal(turns()[2].turn_datas[0].attacker_morty_datas[0].owned_attacks[0].pp,2);
    await ready();
    t.mock.method(Math,'random',()=>0);
    assert.equal((await move({owned_morty_id:'bench'})).status,200);
    assert.equal(turns().at(-1).outcome,'CAUGHT');
    assert.equal(await stock(),source==='chip'?0:1);
    const [lead,bench,caught] = (await post('player-details')).body.owned_morties;
    assert.deepEqual([lead.hp,bench.hp,bench.owned_attacks[0].pp,caught.variant],[0,17,2,'Shiny']);
});

test('default switch rejects stale and fainted targets and rolls back failed damage',async t=>{
    await withReserve(10);
    t.mock.method(Math,'random',()=>0);
    await ready();
    await sql("UPDATE owned_morties SET hp=0 WHERE owned_morty_id='bench'");
    assert.equal((await swap()).status,409);
    await sql("UPDATE owned_morties SET hp=10 WHERE owned_morty_id='bench'");
    await sql("CREATE TRIGGER stop_switch BEFORE UPDATE ON owned_morties FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await swap()).status,500); }
    finally { await sql('DROP TRIGGER stop_switch'); }
    assert.deepEqual(turns(),[]);
    assert.equal(await benchHp(),10);
    assert.equal(env.battles.get(battle_id).player.active_owned_morty,'lead');
    assert.equal((await swap()).status,200);
    assert.equal(await benchHp(),9);
    assert.deepEqual(await savedLead(),[20,2]);
});

test('a stale reserve cannot be switched in or trigger a forced switch on a paid turn',async t=>{
    await withReserve(10,1);
    t.mock.method(Math,'random',()=>0.99);
    await ready();
    await sql('UPDATE decks SET owned_morty_ids=?',[JSON.stringify(['lead'])]);
    assert.equal((await swap()).status,409);
    assert.equal((await move()).status,409);
    assert.equal((await attack()).status,409);
    assert.deepEqual(await savedLead(),[1,2]);
    assert.equal(await stock(),2);
    assert.deepEqual(turns(),[]);
    await sql('UPDATE decks SET owned_morty_ids=?',[JSON.stringify(['lead','bench'])]);
    assert.equal((await move()).status,200);
    assert.equal(turns()[0].outcome,'FORCE_SWITCH');
});

test('a fainted reserve leaves the final knockout terminal',async t=>{
    await withReserve(0,1);
    t.mock.method(Math,'random',()=>0.99);
    await ready();
    assert.equal((await swap()).status,409);
    await sql("INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,level,hp,hp_stat,attacks_array) "+
        "VALUES ('p','storage','MortyDefault',5,0,20,'[]')");
    await sql("CREATE TRIGGER reject_recovery BEFORE UPDATE ON owned_morties FOR EACH ROW BEGIN IF OLD.owned_morty_id='bench' AND NEW.hp>0 THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try {
        assert.equal((await move()).status,500);
        assert.deepEqual(turns(),[]);
        assert.equal(await stock(),2);
        assert.deepEqual(await savedLead(),[1,2]);
        assert.equal(await benchHp(),0);
    } finally {
        await sql('DROP TRIGGER reject_recovery');
    }
    assert.equal((await move()).status,200);
    assert.equal(turns()[0].outcome,'LOSE');
    assert.equal(env.battles.has(battle_id),false);
    assert.equal(spawn.state,'WORLD');
    assert.equal((await move()).status,404);
    assert.deepEqual(await savedLead(),[20,12]);
    assert.equal(await benchHp(),20);
    assert.deepEqual(await sql("SELECT hp FROM owned_morties WHERE owned_morty_id='storage'"),[{hp:0}]);
    assert.equal(await stock(),1);
});

const give = (id,n=1)=>sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p',?,?)",[id,n]);
const count = async id=>(await sql('SELECT quantity FROM owned_items WHERE item_id=?',[id]))[0].quantity;
const use = (move_id,owned_morty_id='lead')=>move({move_id,owned_morty_id});

test('default wild Serum shows the healed snapshot before retaliation and saves only one use',async t=>{
    await withReserve(10,5);
    t.mock.method(Math,'random',()=>0.99);
    await give('ItemSerum',2);
    assert.equal((await use('ItemSerum')).status,409);
    await ready();
    assert.equal((await use('ItemSerum','foreign')).status,409);
    assert.equal((await use('ItemUnknown')).status,409);
    const pair = await Promise.all([use('ItemSerum'),use('ItemSerum')]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
    const [item,counter] = turns()[0].turn_datas;
    assert.deepEqual([item.type,item.effect_value,item.attacker_morty_datas[0].hp],['ITEM',15,20]);
    assert.equal(counter.effect_datas[0].defender_morty_datas[0].hp,17);
    assert.deepEqual(turns()[0].player_datas.player.owned_items,[{item_id:'ItemSerum',quantity:1}]);
    assert.deepEqual(await savedLead(),[17,2]);
    assert.equal(await count('ItemSerum'),1);
    await ready();
    assert.equal((await use('ItemSerum','bench')).status,200);
    assert.equal(await benchHp(),20);
    assert.deepEqual(await savedLead(),[14,2]);
    assert.equal(turns()[1].turn_datas[0].owned_morty_id,'bench');
    assert.equal(await count('ItemSerum'),0);
    assert.ok(!neighbor.includes('battle:turn-result'));
});

test('default wild revive saves a replacement before the lead faints',async t=>{
    await withReserve(0,1);
    t.mock.method(Math,'random',()=>0.5);
    await give('ItemHalzinger');
    await ready();
    assert.equal((await use('ItemHalzinger')).status,409);
    assert.equal((await use('ItemHalzinger','bench')).status,200);
    assert.equal(turns()[0].outcome,'FORCE_SWITCH');
    assert.equal(turns()[0].turn_datas[0].effect_value,50);
    assert.equal(await benchHp(),10);
    assert.equal(await count('ItemHalzinger'),0);
    await ready();
    assert.equal((await swap()).status,200);
    assert.equal(turns()[1].turn_datas.length,1);
    assert.equal(await benchHp(),10);
    assert.deepEqual(await savedLead(),[0,2]);
});

test('default wild AP items update the live slot and no-effect or missing stock preserves the turn',async t=>{
    t.mock.method(Math,'random',()=>0);
    await give('ItemPlutonicRock');
    await give('ItemSerum');
    await ready();
    assert.equal((await use('ItemSerum')).status,409);
    assert.equal((await use('ItemPurePlutonicRock')).status,409);
    assert.equal((await use('ItemPlutonicRock')).status,200);
    const [snapshot] = turns()[0].turn_datas[0].attacker_morty_datas;
    assert.equal(snapshot.owned_attacks[0].pp,8);
    await ready();
    assert.equal((await attack()).status,200);
    assert.deepEqual(await savedLead(),[18,7]);
    assert.equal(snapshot.owned_attacks[0].pp,8);
    assert.equal(await count('ItemSerum'),1);
});

test('default wild Meeseeks spends one box on the opponent with no counter or capture',async ()=>{
    await give('ItemMrMeeseek',2);
    await ready();
    assert.equal((await use('ItemMrMeeseek','wild')).status,409);
    assert.equal((await use('ItemMrMeeseek')).status,200);
    assert.equal((await use('ItemMrMeeseek')).status,404);
    const [win] = turns();
    assert.equal(win.outcome,'WIN');
    assert.equal(win.turn_datas.length,1);
    const enemy = frames.find(([key])=>key==='battle:start')[1].opponent.owned_morties[0];
    assert.equal(win.turn_datas[0].effect_value,enemy.hp_stat);
    assert.deepEqual(win.turn_datas[0].defender_morty_datas,[{owned_morty_id:'wild',hp:0}]);
    assert.deepEqual(win.player_datas.player.owned_items,[{item_id:'ItemMrMeeseek',quantity:1}]);
    assert.equal(await count('ItemMrMeeseek'),1);
    assert.deepEqual(await savedLead(),[20,2]);
    assert.equal((await sql('SELECT id FROM owned_morties')).length,1);
    assert.equal(neighbor.filter(n=>n==='room:wild-morty-removed').length,1);
});

test('default wild bench healing rolls back with the counterattack',async t=>{
    await withReserve(4);
    t.mock.method(Math,'random',()=>0);
    await give('ItemSerum');
    await ready();
    await sql("CREATE TRIGGER stop_counter BEFORE UPDATE ON owned_morties FOR EACH ROW "+
        "BEGIN IF OLD.owned_morty_id='lead' THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try { assert.equal((await use('ItemSerum','bench')).status,500); }
    finally { await sql('DROP TRIGGER stop_counter'); }
    assert.equal(await benchHp(),4);
    assert.deepEqual(await savedLead(),[20,2]);
    assert.deepEqual(turns(),[]);
    assert.equal(await count('ItemSerum'),1);
    assert.equal((await use('ItemSerum','bench')).status,200);
    assert.equal(await benchHp(),20);
    assert.deepEqual(await savedLead(),[19,2]);
});

test('default wild bench AP requires a matching save and survives switching and reload',async t=>{
    await withReserve(20);
    t.mock.method(Math,'random',()=>0);
    await give('ItemPurePlutonicRock');
    const id = 'ItemPurePlutonicRock';
    const max = require('../lib/attack-ap.json').AttackFlail;
    const set = pp=>sql("UPDATE owned_morties SET attacks_array=? WHERE owned_morty_id='bench'",
        [JSON.stringify([{attack_id:'AttackFlail',position:2,pp,pp_stat:max}])]);
    await ready();
    await set(1);
    assert.equal((await use(id,'bench')).status,409);
    assert.equal(await count(id),1);
    assert.deepEqual(turns(),[]);
    await set(3);
    assert.equal((await use(id,'bench')).status,200);
    assert.equal(await count(id),0);
    await ready();
    assert.equal((await swap()).status,200);
    await ready();
    assert.equal((await attack('AttackFlail',{owned_morty_id:'bench'})).status,200);
    assert.equal((await move({type:'RUN',owned_morty_id:'bench'})).status,200);
    const [lead,bench] = (await post('player-details')).body.owned_morties;
    assert.deepEqual([lead.hp,bench.hp,bench.owned_attacks[0].pp],[19,18,max-1]);
});

test('default wild timers release the spawn and publish one private abandonment per battle',async t=>{
    await move({type:'RUN'});
    frames.length = 0;
    const timers = [],schedule = globalThis.setTimeout;
    t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>{
        if (callback.name==='expireCampaignBattle') timers.push({delay,fire:()=>callback(...args)});
        return schedule(callback,delay,...args);
    });
    for (const stage of ['intro','selection','after move']) {
        assert.equal((await post('battle-wild-morty',{wild_morty_id:'wild'})).status,200);
        battle_id = frames.filter(([name])=>name==='battle:start').at(-1)[1].battle_id;
        const battle = env.battles.get(battle_id);
        assert.ok(battle.readyBy>Date.now());
        if (stage!=='intro') {
            assert.equal((await ready()).status,200);
            const deadline = battle.deadline;
            assert.equal((await ready()).status,409);
            assert.equal(battle.deadline,deadline);
            if (stage==='after move') assert.equal((await attack()).status,200);
        }
        const timer = timers.at(-1);
        const duration = stage==='selection'?30000:180000;
        assert.ok(timer.delay<=duration && timer.delay>duration-2000);
        const before = await savedLead();
        const key = stage==='selection'?'deadline':'readyBy';
        assert.ok(battle[key]>Date.now());
        battle[key] = Date.now()-1;
        await timer.fire();
        await timer.fire();
        assert.equal((await ready()).status,404);
        assert.equal(spawn.state,'WORLD');
        assert.deepEqual(await savedLead(),before);
        assert.equal(await stock(),2);
        assert.deepEqual(turns().filter(x=>x.battle_id===battle_id && x.outcome==='ABANDONED'),
            [{battle_id,outcome:'ABANDONED',battle_abandoned:false,turn_datas:[],player_datas:{player:{},opponent:{}}}]);
    }
    assert.equal(frames.filter(([name])=>name==='battle:move-timer-started').length,2);
    assert.ok(!neighbor.includes('battle:turn-result'));
});

test('default wild capture crossing the turn deadline rolls back all writes and releases the party',async t=>{
    t.mock.method(Math,'random',()=>0);
    await ready();
    const battle = env.battles.get(battle_id);
    const get = env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db = await get();
        const execute = db.execute.bind(db);
        db.execute = async (query,args)=>{
            const result = await execute(query,args);
            if (query.startsWith('UPDATE decks SET')) battle.deadline = Date.now()-1;
            return result;
        };
        return db;
    });
    assert.equal((await move()).status,409);
    assert.deepEqual(turns().map(x=>x.outcome),['ABANDONED']);
    assert.equal((await move()).status,404);
    assert.equal(await stock(),2);
    assert.deepEqual(await sql('SELECT owned_morty_id FROM owned_morties'),[{owned_morty_id:'lead'}]);
    assert.deepEqual(await sql('SELECT caught FROM mortydex'),[{caught:'false'}]);
    assert.equal(spawn.state,'WORLD');
    assert.equal((await post('heal')).status,200);
});

test('default wild starts without a recipient and failed dex writes cannot strand a spawn',async ()=>{
    await move({type:'RUN'});
    const start = ()=>post('battle-wild-morty',{wild_morty_id:'wild'});
    const send = env.world.activeSseConnections.get('p');
    env.world.activeSseConnections.delete('p');
    assert.equal((await start()).status,409);
    assert.equal(spawn.state,'WORLD');
    env.world.activeSseConnections.set('p',send);
    await sql('DELETE FROM mortydex');
    await sql("CREATE TRIGGER stop_seen BEFORE INSERT ON mortydex FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await start()).status,500); }
    finally { await sql('DROP TRIGGER stop_seen'); }
    assert.equal(env.battles.size,0);
    assert.equal(spawn.state,'WORLD');
    assert.equal(frames.filter(([name])=>name==='battle:start').length,1);
    assert.equal((await start()).status,200);
});

test('default wild timer and capture require the private stream through commit',async t=>{
    t.mock.method(Math,'random',()=>0);
    const streams = env.world.activeSseConnections;
    const send = streams.get('p');
    streams.set('p',()=>false);
    assert.equal((await ready()).status,409);
    streams.set('p',send);
    assert.equal((await ready()).status,200);
    const challenges = require('../lib/challenges');
    const commit = challenges.commit;
    t.mock.method(challenges,'commit',async (...args)=>{
        streams.delete('p');
        return commit(...args);
    },{times:1});
    assert.equal((await move()).status,409);
    assert.equal(await stock(),2);
    assert.equal(turns().length,0);
    assert.equal(spawn.state,'BATTLE');
    streams.set('p',send);
    assert.equal((await move()).status,200);
    assert.equal(await stock(),1);
    assert.deepEqual(turns().map(r=>r.outcome),['CAUGHT']);
});

for (const persisted of [false,true]) test('uncertain default capture commit, persisted '+persisted,async t=>{
    t.mock.method(Math,'random',()=>0);
    assert.equal((await ready()).status,200);
    require('./commit-fault')(t,persisted);
    assert.equal((await move()).status,persisted?200:500);
    if (!persisted) {
        assert.equal(await stock(),2);
        assert.deepEqual(turns(),[]);
        assert.equal((await move()).status,200);
    }
    assert.equal((await move()).status,404);
    assert.equal(await stock(),1);
    assert.deepEqual(turns().map(r=>r.outcome),['CAUGHT']);
    const reward = turns()[0].player_datas.player.rewards[0].owned_morty;
    assert.deepEqual(await sql("SELECT owned_morty_id FROM owned_morties WHERE player_id='p' AND owned_morty_id<>'lead'"),
        [{owned_morty_id:reward.owned_morty_id}]);
    const saved = (await post('player-details')).body.owned_morties;
    assert.deepEqual(saved.map(m=>m.owned_morty_id),['lead',reward.owned_morty_id]);
    assert.deepEqual(saved[1],reward);
    assert.equal(neighbor.filter(name=>name==='room:wild-morty-removed').length,1);
});

test('uncertain default capture with unavailable receipt retires the live turn without a second debit',async t=>{
    t.mock.method(Math,'random',()=>0);
    assert.equal((await ready()).status,200);
    require('./commit-fault')(t,true,env.pool);
    assert.equal((await move()).status,500);
    assert.equal((await move()).status,404);
    assert.equal(await stock(),1);
    assert.equal(env.battles.size,0);
    assert.equal((await post('player-details')).body.owned_morties.length,2);
    assert.equal(neighbor.filter(name=>name==='room:wild-morty-removed').length,1);
    assert.deepEqual(turns(),[]);
});

for (const reason of ['login','idle']) test('default legacy-capture releases a retired session on '+reason,async t=>{
    await require('./retire-session')(t,reason,{env,ready,battle_id,spawn});
    assert.notEqual((await move()).status,200);
    assert.equal(await stock(),2);
    assert.deepEqual(await sql('SELECT hp FROM owned_morties'),[{hp:20}]);
});

const wildStart = ()=>post('battle-wild-morty',{wild_morty_id:'wild'});

test('default wild admission rejects fainted or incomplete decks before marking seen',async()=>{
    await move({type:'RUN'});
    frames.length=0;
    await sql('DELETE FROM mortydex');
    await sql('UPDATE owned_morties SET hp=0');
    assert.equal((await wildStart()).status,409);
    await sql('UPDATE owned_morties SET hp=20');
    for (const ids of [['lead','unknown'],['lead','lead']]) {
        await sql('UPDATE decks SET owned_morty_ids=?',[JSON.stringify(ids)]);
        assert.equal((await wildStart()).status,409);
    }
    assert.equal(spawn.state,'WORLD');
    assert.equal(env.battles.size,0);
    assert.deepEqual(frames,[]);
    assert.deepEqual(await sql('SELECT * FROM mortydex'),[]);
});

test('default wild start follows saved deck order including a fainted first slot',async()=>{
    await withReserve(0);
    await move({type:'RUN'});
    frames.length=0;
    await sql("UPDATE owned_morties SET created_at='2020-01-01' WHERE owned_morty_id='lead'");
    await sql('UPDATE decks SET owned_morty_ids=?',[JSON.stringify(['bench','lead'])]);
    assert.equal((await wildStart()).status,200);
    const {player}=frames.find(([name])=>name==='battle:start')[1];
    assert.deepEqual(player.owned_morties.map(m=>m.owned_morty_id),['bench','lead']);
    assert.equal(player.active_owned_morty,'lead');
});

test('login during default wild setup releases the spawn without a stale dex entry',async t=>{
    await move({type:'RUN'});
    await sql('DELETE FROM mortydex');
    const owner=await require('./stream').stream(env,t,'s');
    const execute=env.pool.execute.bind(env.pool);
    let rotated=false;
    t.mock.method(env.pool,'execute',async (query,args)=>{
        const result=await execute(query,args);
        if (query.includes('SELECT item_id, quantity FROM owned_items') && !rotated) {
            rotated=true;
            const res=await fetch(env.origin+'/user/login',{method:'POST',headers:{'Content-Type':'application/json'},
                body:JSON.stringify({secret:'one',consent_identifier:require('node:crypto').randomUUID()})});
            assert.equal(res.status,200);
            await res.json();
        }
        return result;
    });
    assert.equal((await wildStart()).status,409);
    assert.equal(rotated,true);
    await owner.done;
    assert.ok(!owner.messages.some(([name])=>name==='battle:start'));
    assert.equal(spawn.state,'WORLD');
    assert.equal(env.battles.size,0);
    assert.deepEqual(await sql('SELECT * FROM mortydex'),[]);
});

test('disconnect after the default dex insert rolls back the sighting before publication',async t=>{
    await move({type:'RUN'});
    await sql('DELETE FROM mortydex');
    frames.length=0;
    const get=env.pool.getConnection.bind(env.pool);
    let dropped=false;
    t.mock.method(env.pool,'getConnection',async()=>{
        const db=await get();
        const execute=db.execute.bind(db);
        db.execute=async(query,args)=>{
            const result=await execute(query,args);
            if (query.startsWith('INSERT INTO mortydex')) dropped=env.world.activeSseConnections.delete('p');
            return result;
        };
        return db;
    });
    assert.equal((await wildStart()).status,409);
    assert.equal(dropped,true);
    assert.deepEqual(frames,[]);
    assert.deepEqual(await sql('SELECT * FROM mortydex'),[]);
    assert.equal(spawn.state,'WORLD');
    assert.equal(env.battles.size,0);
});

for (const position of [3,undefined]) test('single saved attack survives details, wild turns, a rock and full healing at '+position,async t=>{
    await move({type:'RUN'});
    t.mock.method(Math,'random',()=>0);
    const slot={attack_id:'AttackOutburst',position:position??0,pp:2,pp_stat:2};
    const raw=JSON.stringify({...slot,position});
    const stage=()=>sql('UPDATE owned_morties SET attacks_array=?',[raw]);
    const details=async()=>(await post('player-details')).body.owned_morties[0].owned_attacks;
    await stage();
    assert.deepEqual(await details(),[slot]);
    assert.equal((await sql('SELECT attacks_array FROM owned_morties'))[0].attacks_array,raw);
    frames.length=0;
    assert.equal((await wildStart()).status,200);
    const start=frames.find(([name])=>name==='battle:start')[1];
    battle_id=start.battle_id;
    assert.deepEqual(start.player.owned_morties[0].owned_attacks,[slot]);
    await ready();
    assert.equal((await attack()).status,200);
    assert.equal((await move({type:'RUN'})).status,200);
    assert.deepEqual(await details(),[{...slot,pp:1,pp_stat:12}]);
    await stage();
    await give('ItemPlutonicRock');
    const rock=await post('use-item',{item_id:'ItemPlutonicRock',owned_morty_id:'lead'});
    assert.equal(rock.status,200);
    assert.deepEqual(await details(),[{...slot,pp:8,pp_stat:12}]);
    assert.equal(await count('ItemPlutonicRock'),0);
    await stage();
    const healed=await post('heal');
    assert.equal(healed.status,200);
    assert.deepEqual(healed.body.owned_morties[0].owned_attacks,[{...slot,pp:12,pp_stat:12}]);
    assert.deepEqual(await details(),healed.body.owned_morties[0].owned_attacks);
});

test('legacy healing repairs stale maxima and rolls back damaged reserve slots',async()=>{
    await withReserve(2,1);
    await move({type:'RUN'});
    const slot={attack_id:'AttackOutburst',position:2,pp:1,pp_stat:99};
    await sql("UPDATE owned_morties SET attacks_array=? WHERE owned_morty_id='lead'",[JSON.stringify([slot])]);
    for (const raw of ['{',JSON.stringify([slot,slot]),JSON.stringify({...slot,pp:13})]) {
        await sql("UPDATE owned_morties SET attacks_array=? WHERE owned_morty_id='bench'",[raw]);
        const read=()=>sql('SELECT id,hp,attacks_array FROM owned_morties ORDER BY id');
        const before=await read();
        assert.equal((await post('heal')).status,409);
        assert.deepEqual(await read(),before);
    }
    await sql("UPDATE owned_morties SET attacks_array='[]' WHERE owned_morty_id='bench'");
    const result=await post('heal');
    assert.equal(result.status,200);
    assert.deepEqual(result.body.owned_morties.map(m=>m.owned_attacks),[[{...slot,pp:12,pp_stat:12}],[]]);
});

test('driver-decoded slots are read without mutation and missing positions require legacy opt-in',()=>{
    const {slots}=require('../lib/attacks');
    const single=Object.freeze({attack_id:'AttackOutburst',pp:1,pp_stat:4});
    const repaired={...single,position:0,pp_stat:12};
    for (const attacks_array of [single,[single]]) {
        assert.throws(()=>slots({attacks_array},{repairMaxima:true}),/FAILED/);
        assert.deepEqual(slots({attacks_array},{repairMaxima:true,legacyHeal:true}),[repaired]);
        assert.deepEqual(slots({attacks_array},{repairMaxima:true,legacyPositions:true}),[repaired]);
    }
    assert.throws(()=>slots({attacks_array:[]},{repairMaxima:true}),/FAILED/);
});

test('reserve validation rejects an AP edit before a wild counterattack and allows capture',async t=>{
    await withReserve(20);
    t.mock.method(Math,'random',()=>0);
    await ready();
    const [{attacks_array}]=await sql("SELECT attacks_array FROM owned_morties WHERE owned_morty_id='bench'");
    const [moveSlot]=JSON.parse(attacks_array);
    await sql("UPDATE owned_morties SET attacks_array=? WHERE owned_morty_id='bench'",
        [JSON.stringify([{...moveSlot,pp:moveSlot.pp-1}])]);
    assert.equal((await swap()).status,409);
    assert.equal(await benchHp(),20);
    assert.deepEqual(turns(),[]);
    assert.equal(await stock(),2);
    assert.equal((await move()).status,200);
    assert.equal(turns()[0].outcome,'CAUGHT');
    assert.equal(await stock(),1);
});

test('a rejected wild counter spends no AP and exhaustion never equips Struggle on capture',async t=>{
    t.mock.method(Math,'random',()=>0.99);
    const enemy = env.battles.get(battle_id).opponent.owned_morties[0];
    enemy.owned_attacks = [{attack_id:'AttackSlam',position:0,pp:1,pp_stat:12}];
    await ready();
    await sql("CREATE TRIGGER reject_chip BEFORE UPDATE ON owned_items FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await move()).status,500); }
    finally { await sql('DROP TRIGGER reject_chip'); }
    assert.equal(enemy.owned_attacks[0].pp,1);
    assert.deepEqual(turns(),[]);
    assert.equal((await move()).status,200);
    assert.equal(enemy.owned_attacks[0].pp,0);
    await ready();
    assert.equal((await attack()).status,200);
    const counter = turns()[1].turn_datas[1];
    assert.equal(counter.attack_id,'AttackStruggle');
    assert.deepEqual(counter.attacker_morty_datas,[]);
    t.mock.method(Math,'random',()=>0);
    await ready();
    assert.equal((await move()).status,200);
    const caught = turns()[2].player_datas.player.rewards[0].owned_morty;
    assert.deepEqual(caught.owned_attacks,[{attack_id:'AttackSlam',position:0,pp:0,pp_stat:12}]);
    assert.deepEqual((await post('player-details')).body.owned_morties[1],caught);
});

for (const [species,expected] of [['MortyScruffy',[113,40,53,61]],['MortyRabbit',[113,48,56,62]]]) {
    test('default wild '+species+' keeps rolled level 50 stats and damage through a failed capture write',async t=>{
        assert.equal((await move({type:'RUN'})).status,200);
        await sql("UPDATE owned_morties SET level=50 WHERE owned_morty_id='lead'");
        spawn.morty_id = species;
        const growth = require('../lib/growth');
        const initial = growth.initial;
        const draws = [0,8,16];
        t.mock.method(growth,'initial',name=>initial(name,()=>draws.shift()));
        t.mock.method(Math,'random',()=>0);
        assert.equal((await post('battle-wild-morty',{wild_morty_id:'wild'})).status,200);
        const start = frames.filter(([key])=>key==='battle:start').at(-1)[1];
        battle_id = start.battle_id;
        const enemy = start.opponent.owned_morties[0];
        function verify(m,hp) {
            assert.equal(m.morty_id,species);
            assert.deepEqual([m.hp_stat,m.attack_stat,m.defence_stat,m.speed_stat],expected);
            assert.equal(m.hp,hp);
            for (const key of ['ivs','evs']) assert.equal(Object.hasOwn(m,key),false);
        }
        verify(enemy,113);
        await ready();
        assert.equal((await attack()).status,200);
        await ready();
        await sql("CREATE TRIGGER stop_catch BEFORE INSERT ON owned_morties FOR EACH ROW SIGNAL SQLSTATE '45000'");
        try { assert.equal((await move()).status,500); }
        finally { await sql('DROP TRIGGER stop_catch'); }
        assert.equal(await stock(),2);
        assert.equal((await move()).status,200);
        const caught = turns().at(-1).player_datas.player.rewards[0].owned_morty;
        verify(caught,106);
        const reload = async ()=>(await post('player-details')).body.owned_morties.find(m=>m.owned_morty_id===caught.owned_morty_id);
        assert.deepEqual(await reload(),caught);
        assert.equal((await post('heal')).status,200);
        verify(await reload(),113);
        assert.deepEqual(draws,[]);
        assert.equal(await stock(),1);
    });
}

async function startStatBattle(t,slot,hp=20,second) {
    assert.equal((await move({type:'RUN'})).status,200);
    if (slot) {
        const moves = [slot,second].filter(Boolean).map((attack_id,position)=>({
            position,pp:1,pp_stat:require('../lib/attack-ap.json')[attack_id],attack_id
        }));
        await sql("UPDATE owned_morties SET hp=?,attacks_array=? WHERE owned_morty_id='lead'",[hp,JSON.stringify(moves)]);
    }
    await sql("UPDATE owned_morties SET attack_stat=40,defence_stat=10,speed_stat=9 WHERE owned_morty_id='lead'");
    const growth = require('../lib/growth');
    const initial = growth.initial;
    t.mock.method(growth,'initial',name=>initial(name,()=>0));
    assert.equal((await post('battle-wild-morty',{wild_morty_id:'wild'})).status,200);
    battle_id = frames.filter(([key])=>key==='battle:start').at(-1)[1].battle_id;
    return env.battles.get(battle_id).opponent.owned_morties[0];
}

test('default direct hits use both stat lines and publish spent AP only after commit',async t=>{
    const enemy = await startStatBattle(t);
    t.mock.method(Math,'random',()=>0.5);
    await ready();
    await sql("CREATE TRIGGER reject_hit BEFORE UPDATE ON owned_morties FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await attack()).status,500); }
    finally { await sql('DROP TRIGGER reject_hit'); }
    assert.deepEqual([enemy.hp,enemy.owned_attacks[0].pp],[19,12]);
    assert.deepEqual(await savedLead(),[20,2]);
    assert.equal((await attack()).status,200);
    const [hit,counter] = turns().at(-1).turn_datas;
    assert.deepEqual([hit.effect_datas[0].damage,counter.effect_datas[0].damage],[13,6]);
    assert.deepEqual([enemy.hp,enemy.owned_attacks[0].pp],[6,11]);
    assert.deepEqual(await savedLead(),[14,1]);
    await ready();
    assert.equal((await attack()).status,200);
    const win = turns().at(-1);
    assert.equal(win.outcome,'WIN');
    assert.equal(win.turn_datas.length,1);
    assert.equal(win.turn_datas[0].effect_datas[0].damage,6);
    assert.deepEqual(await savedLead(),[14,0]);
});

test('misses cost both fighters AP, stale defence cannot resolve the next turn',async t=>{
    const enemy = await startStatBattle(t);
    t.mock.method(Math,'random',()=>0.99);
    await ready();
    assert.equal((await attack()).status,200);
    const deltas = turns().at(-1).turn_datas.map(a=>a.effect_datas[0]);
    assert.deepEqual(deltas.map(d=>[d.is_accurate,d.damage]),[[false,0],[false,0]]);
    assert.deepEqual(await savedLead(),[20,1]);
    assert.deepEqual([enemy.hp,enemy.owned_attacks[0].pp],[19,11]);
    await ready();
    await sql('UPDATE owned_morties SET defence_stat=11');
    assert.equal((await attack()).status,409);
    assert.deepEqual(await savedLead(),[20,1]);
    assert.equal(enemy.owned_attacks[0].pp,11);
});

test('default counter uses healed HP, then the defence of a switched-in fighter',async t=>{
    await withReserve(20,5);
    await sql("UPDATE owned_morties SET attack_stat=11, defence_stat=IF(owned_morty_id='lead',10,40)");
    const enemy = await startStatBattle(t);
    t.mock.method(Math,'random',()=>0.5);
    await give('ItemSerum');
    await ready();
    assert.equal((await use('ItemSerum')).status,200);
    const [item,reply] = turns().at(-1).turn_datas;
    assert.equal(item.attacker_morty_datas[0].hp,20);
    assert.equal(reply.effect_datas[0].damage,6);
    assert.equal(reply.effect_datas[0].defender_morty_datas[0].hp,14);
    assert.deepEqual(await savedLead(),[14,2]);
    await ready();
    assert.equal((await swap()).status,200);
    const counter = turns().at(-1).turn_datas[1];
    assert.equal(counter.effect_datas[0].damage,5);
    assert.equal(await benchHp(),15);
    assert.equal(enemy.owned_attacks[0].pp,10);
});

test('a direct chain stops after a missed second hit and leaves live slots untouched during planning',()=>{
    const {planWildMove} = require('../lib/wild-combat');
    const attack_id = 'Attack100YearsForever';
    const actor = {level:5,attack_stat:40,owned_morty_id:'a',owned_attacks:[{attack_id,pp:2}],hp:20};
    const target = {level:5,morty_id:'MortyScruffy',owned_morty_id:'b',defence_stat:9,hp:19};
    const rolls = [0,0,0.5,0.99];
    const {action,hp} = planWildMove(actor,target,attack_id,'p','q',()=>rolls.shift());
    assert.deepEqual(action.effect_datas.map(e=>[e.is_accurate,e.is_critical]),[[true,true],[false,false]]);
    assert.equal(hp,19-action.effect_datas[0].damage);
    assert.equal(action.attacker_morty_datas[0].owned_attacks[0].pp,1);
    assert.deepEqual([actor.owned_attacks[0].pp,target.hp,rolls.length],[2,19,0]);
});

test('wild drain heals before retaliation and rolls back with the slot on a failed HP write',async t=>{
    const enemy = await startStatBattle(t,'AttackBottomFeeder',15);
    t.mock.method(Math,'random',()=>0.5);
    await ready();
    await sql("CREATE TRIGGER reject_drain BEFORE UPDATE ON owned_morties FOR EACH ROW "+
        "BEGIN IF NEW.hp<>OLD.hp THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try { assert.equal((await attack('AttackBottomFeeder')).status,500); }
    finally { await sql('DROP TRIGGER reject_drain'); }
    assert.deepEqual(await savedLead(),[15,1]);
    assert.deepEqual([enemy.hp,enemy.owned_attacks[0].pp],[19,12]);
    assert.equal((await attack('AttackBottomFeeder')).status,200);
    const [hit,counter] = turns().at(-1).turn_datas;
    const [effect] = hit.effect_datas;
    assert.deepEqual([effect.type,effect.damage,effect.amount],['Absorb',16,5]);
    assert.equal(effect.attacker_morty_datas[0].hp,20);
    assert.equal(counter.effect_datas[0].defender_morty_datas[0].hp,14);
    assert.deepEqual(await savedLead(),[14,0]);
    assert.equal(enemy.hp,3);
});

for (const reserve of [false,true]) test('default double knockout with living reserve '+reserve,async t=>{
    if (reserve) await withReserve(12);
    await startStatBattle(t,'AttackAntiMatterBomb');
    t.mock.method(Math,'random',()=>0.5);
    await ready();
    assert.equal((await attack('AttackAntiMatterBomb')).status,200);
    const frames = turns().filter(x=>x.battle_id===battle_id);
    assert.deepEqual(frames.map(x=>x.outcome),[reserve?'WIN':'LOSE']);
    assert.equal(frames[0].turn_datas.length,1);
    assert.deepEqual(frames[0].turn_datas[0].effect_datas.map(e=>[e.to_self,e.damage]),[[false,19],[true,20]]);
    assert.deepEqual(await savedLead(),reserve?[0,0]:[20,require('../lib/attack-ap.json').AttackAntiMatterBomb]);
    assert.equal(env.battles.has(battle_id),false);
    if (reserve) assert.equal(await benchHp(),12);
});

test('counter drain heals from post-hit HP and capture preserves the recovery',async t=>{
    const enemy = await startStatBattle(t);
    enemy.owned_attacks = [{attack_id:'AttackBottomFeeder',pp:5,pp_stat:5,position:0}];
    t.mock.method(Math,'random',()=>0.5);
    await ready();
    assert.equal((await attack()).status,200);
    const [delta] = turns().at(-1).turn_datas[1].effect_datas;
    assert.deepEqual([delta.type,delta.damage,delta.amount],['Absorb',8,4]);
    assert.equal(enemy.hp,10);
    assert.deepEqual(await savedLead(),[12,1]);
    t.mock.method(Math,'random',()=>0);
    await ready();
    assert.equal((await move()).status,200);
    const caught = turns().at(-1).player_datas.player.rewards[0].owned_morty;
    assert.deepEqual([caught.hp,caught.owned_attacks[0].pp],[10,4]);
    assert.deepEqual((await post('player-details')).body.owned_morties[1],caught);
});

test('wild Struggle recoil after a failed chip ends the battle once with the spent stack',async t=>{
    const enemy = await startStatBattle(t);
    enemy.owned_attacks[0].pp = 0;
    enemy.hp = 1;
    t.mock.method(Math,'random',()=>0.99);
    await ready();
    assert.equal((await move()).status,200);
    const events = turns().filter(x=>x.battle_id===battle_id);
    assert.deepEqual(events.map(x=>x.outcome),['WIN']);
    assert.equal(events[0].turn_datas[1].attack_id,'AttackStruggle');
    assert.equal(events[0].turn_datas[1].effect_datas[1].damage,1);
    assert.deepEqual(events[0].player_datas.player.owned_items,[{item_id:'ItemMortyChip',quantity:1}]);
    assert.equal(await stock(),1);
    assert.equal((await move()).status,404);
    assert.equal(neighbor.filter(n=>n==='room:wild-morty-removed').length,1);
});

test('wild self buff survives a switch, affects retaliation and never leaks from a rollback',async t=>{
    await withReserve(20);
    const enemy = await startStatBattle(t,'AttackAfternoonDelight',20,'AttackOutburst');
    t.mock.method(Math,'random',()=>0.5);
    await ready();
    await sql("CREATE TRIGGER reject_buff BEFORE UPDATE ON owned_morties FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await attack('AttackAfternoonDelight')).status,500); }
    finally { await sql('DROP TRIGGER reject_buff'); }
    assert.deepEqual(await savedLead(),[20,1]);
    assert.equal((await attack('AttackAfternoonDelight')).status,200);
    const [buff,reply] = turns().at(-1).turn_datas;
    assert.deepEqual(buff.effect_datas.map(d=>[d.type,d.stat,d.amount]),[['Stat','Attack',3],['Stat','Defence',3]]);
    assert.equal(reply.effect_datas[0].damage,4);
    assert.equal(enemy.hp,19);
    await ready();
    assert.equal((await swap()).status,200);
    assert.equal(turns().at(-1).turn_datas[1].effect_datas[0].damage,2);
    await ready();
    assert.equal((await swap('bench','lead')).status,200);
    assert.equal(turns().at(-1).turn_datas[1].effect_datas[0].damage,4);
    await ready();
    assert.equal((await attack()).status,200);
    assert.equal(turns().at(-1).outcome,'WIN');
    assert.deepEqual(await sql("SELECT attack_stat,defence_stat,hp FROM owned_morties WHERE owned_morty_id='lead'"),
        [{attack_stat:40,defence_stat:10,hp:12}]);
});

test('speed debuff takes effect next turn and a faster knockout skips the queued attack before recovery',async t=>{
    const enemy = await startStatBattle(t,'AttackBrotherhood',5,'AttackOutburst');
    t.mock.method(Math,'random',()=>0.5);
    enemy.owned_attacks = [{attack_id:'AttackLick',position:0,pp:18,pp_stat:18}];
    await ready();
    assert.equal((await attack('AttackBrotherhood')).status,200);
    const first = turns().at(-1);
    assert.deepEqual(first.turn_datas.map(a=>a.attack_id),['AttackBrotherhood','AttackLick']);
    assert.equal(first.turn_datas[1].effect_datas[0].stat,'Speed');
    assert.deepEqual(await savedLead(),[5,0]);
    enemy.owned_attacks = [{attack_id:'AttackSlam',position:0,pp:12,pp_stat:12}];
    await ready();
    assert.equal((await attack('AttackCry')).status,409);
    assert.equal(enemy.owned_attacks[0].pp,12);
    assert.equal((await attack()).status,200);
    const last = turns().at(-1);
    assert.equal(last.outcome,'LOSE');
    assert.deepEqual(last.turn_datas.map(a=>a.attack_id),['AttackSlam']);
    const lead = (await post('player-details')).body.owned_morties[0];
    assert.equal(lead.hp,20);
    assert.deepEqual(lead.owned_attacks.map(a=>a.pp),[require('../lib/attack-ap.json').AttackBrotherhood,12]);
    assert.equal(enemy.hp,19);
});

test('faster opponent stat change precedes the player hit without spending extra AP',async t=>{
    const enemy = await startStatBattle(t);
    t.mock.method(Math,'random',()=>0.5);
    enemy.speed_stat = 12;
    enemy.owned_attacks = [{attack_id:'AttackAcceptEverything',position:0,pp:10,pp_stat:10}];
    await ready();
    assert.equal((await attack()).status,200);
    const [buff,hit] = turns().at(-1).turn_datas;
    assert.deepEqual([buff.attack_id,hit.attack_id],['AttackAcceptEverything','AttackOutburst']);
    assert.equal(hit.effect_datas[0].damage,8);
    assert.deepEqual([enemy.hp,enemy.owned_attacks[0].pp],[11,9]);
    assert.deepEqual(await savedLead(),[20,1]);
});

test('a wild stat change expires on retreat even when the next battle reuses both IDs',async t=>{
    const enemy = await startStatBattle(t,'AttackCry',20,'AttackOutburst');
    t.mock.method(Math,'random',()=>0.5);
    await ready();
    assert.equal((await attack('AttackCry')).status,200);
    assert.equal(enemy.hp,19);
    assert.equal((await move({type:'RUN'})).status,200);
    assert.equal((await post('battle-wild-morty',{wild_morty_id:'wild'})).status,200);
    battle_id = frames.filter(([key])=>key==='battle:start').at(-1)[1].battle_id;
    await ready();
    assert.equal((await attack()).status,200);
    assert.equal(turns().at(-1).turn_datas[0].effect_datas[0].damage,13);
});

function equipWild(enemy,attack_id) {
    const pp = require('../lib/attack-ap.json')[attack_id];
    enemy.owned_attacks = [{attack_id,position:0,pp,pp_stat:pp}];
}

test('poison ticks wild first, capture saves HP without a second tick or permanent condition',async t=>{
    const enemy = await startStatBattle(t,'AttackNoxiousFumes');
    equipWild(enemy,'AttackNoxiousFumes');
    t.mock.method(Math,'random',()=>0.5);
    await ready();
    assert.equal((await attack('AttackNoxiousFumes')).status,200);
    const actions = turns().at(-1).turn_datas;
    assert.deepEqual(actions.map(a=>a.type),['ATTACK','ATTACK','POISONED','POISONED']);
    assert.deepEqual(actions.slice(2).map(a=>a.defender_morty_datas[0].hp),[18,18]);
    assert.deepEqual(await savedLead(),[18,0]);
    t.mock.method(Math,'random',()=>0);
    await ready();
    assert.equal((await move()).status,200);
    const caught = turns().at(-1).player_datas.player.rewards[0].owned_morty;
    assert.equal(caught.hp,18);
    assert.deepEqual(await savedLead(),[18,0]);
    for (const m of (await post('player-details')).body.owned_morties) {
        assert.equal(Object.hasOwn(m,'is_poisoned'),false);
    }
});

test('active poison cure rolls back on a failed hit and no-effect retry keeps inventory',async t=>{
    const enemy = await startStatBattle(t,'AttackCry');
    equipWild(enemy,'AttackNoxiousFumes');
    t.mock.method(Math,'random',()=>0.5);
    await give('ItemPoisonCure',2);
    await ready();
    assert.equal((await attack('AttackCry')).status,200);
    equipWild(enemy,'AttackSlam');
    await ready();
    await sql("CREATE TRIGGER reject_cure_hit BEFORE UPDATE ON owned_morties FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await use('ItemPoisonCure')).status,500); }
    finally { await sql('DROP TRIGGER reject_cure_hit'); }
    assert.equal(await count('ItemPoisonCure'),2);
    assert.deepEqual(await savedLead(),[18,0]);
    assert.equal((await use('ItemPoisonCure')).status,200);
    const actions = turns().at(-1).turn_datas;
    assert.deepEqual(actions.map(a=>a.type),['ITEM','ATTACK']);
    assert.equal(actions[0].attacker_morty_datas[0].is_poisoned,false);
    assert.deepEqual(await savedLead(),[12,0]);
    await ready();
    assert.equal((await use('ItemPoisonCure')).status,409);
    assert.equal(await count('ItemPoisonCure'),1);
});

test('paralysis interrupts either side without charging AP and a reserve cure survives switching',async t=>{
    await withReserve(20);
    const enemy = await startStatBattle(t,'AttackFamilyTree',20,'AttackOutburst');
    equipWild(enemy,'AttackFamilyTree');
    const roll = t.mock.method(Math,'random',()=>0.5);
    await give('ItemParalysisCure');
    await ready();
    assert.equal((await attack('AttackFamilyTree')).status,200);
    const first = turns().at(-1).turn_datas;
    assert.deepEqual(first.map(a=>a.effect_datas[0].type),['Paralyse','Paralyse']);
    roll.mock.mockImplementation(()=>0);
    await ready();
    assert.equal((await attack()).status,200);
    assert.deepEqual(turns().at(-1).turn_datas.map(a=>a.type),['PARALYSED','PARALYSED']);
    assert.equal(enemy.owned_attacks[0].pp,4);
    const profile = (await post('player-details')).body;
    assert.equal(profile.owned_morties[0].owned_attacks[1].pp,1);
    await ready();
    assert.equal((await swap()).status,200);
    await ready();
    assert.equal((await use('ItemParalysisCure','lead')).status,200);
    assert.equal(await count('ItemParalysisCure'),0);
    await ready();
    assert.equal((await swap('bench','lead')).status,200);
    assert.equal(turns().at(-1).turn_datas[0].attacker_morty_datas[0].is_paralysed,false);
    await ready();
    assert.equal((await attack()).status,200);
    assert.equal(turns().at(-1).turn_datas[0].type,'ATTACK');
});

test('a forced switch finishes deferred poison once when the wild fighter faints',async t=>{
    await withReserve(20);
    const enemy = await startStatBattle(t,'AttackNoxiousFumes',1);
    enemy.hp = 1;
    t.mock.method(Math,'random',()=>0.5);
    await ready();
    assert.equal((await attack('AttackNoxiousFumes')).status,200);
    assert.equal(turns().at(-1).outcome,'FORCE_SWITCH');
    assert.equal(enemy.hp,1);
    await ready();
    assert.equal((await swap()).status,200);
    const events = turns().filter(x=>x.battle_id===battle_id);
    assert.deepEqual(events.map(x=>x.outcome),['FORCE_SWITCH','WIN']);
    const actions = events[1].turn_datas;
    assert.deepEqual(actions.map(a=>a.type),['SWITCH','POISONED']);
    assert.equal(actions[1].defender_morty_datas[0].hp,0);
    assert.equal(neighbor.filter(n=>n==='room:wild-morty-removed').length,1);
    assert.equal((await swap()).status,404);
});

test('paralysis still blocks the fallback attack of an older fighter missing stats',async t=>{
    const enemy = env.battles.get(battle_id).opponent.owned_morties[0];
    equipWild(enemy,'AttackFamilyTree');
    t.mock.method(Math,'random',()=>0);
    await ready();
    assert.equal((await attack()).status,200);
    const hp = enemy.hp;
    assert.deepEqual(await savedLead(),[20,1]);
    await ready();
    assert.equal((await attack()).status,200);
    assert.equal(turns().at(-1).turn_datas[0].type,'PARALYSED');
    assert.equal(enemy.hp,hp);
    assert.deepEqual(await savedLead(),[20,1]);
});

test('fallback hit reports immediate damage separately from the subsequent poison tick',async t=>{
    const enemy = env.battles.get(battle_id).opponent.owned_morties[0];
    equipWild(enemy,'AttackKegstand');
    t.mock.method(Math,'random',()=>0);
    await ready();
    assert.equal((await attack()).status,200);
    const [hit,,tick] = turns().at(-1).turn_datas;
    assert.equal(hit.effect_datas[0].defender_morty_datas[0].hp,enemy.hp_stat-7);
    assert.equal(tick.defender_morty_datas[0].hp,enemy.hp);
    assert.equal(enemy.hp,enemy.hp_stat-7-Math.floor(enemy.hp_stat/10));
});

for (const change of ['active deck','replacement row','reordered','missing reserve','replacement reserve','empty fallback']) {
    test('default capture preserves changed party and stores the catch once: '+change,async t=>{
        if (change==='empty fallback') {
            await move({type:'RUN'});
            await sql("UPDATE decks SET owned_morty_ids='[]'");
            frames.length=0;
            assert.equal((await wildStart()).status,200);
            battle_id=frames.find(([name])=>name==='battle:start')[1].battle_id;
        } else await withReserve(10);
        await ready();
        if (change==='active deck') {
            await sql("INSERT INTO decks(player_id,deck_id,owned_morty_ids) SELECT player_id,1,owned_morty_ids FROM decks");
            await sql("UPDATE users SET active_deck_id=1 WHERE player_id='p'");
        } else if (change==='replacement row') {
            await sql('DELETE FROM decks');
            await sql("INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES ('p',0,?)",[JSON.stringify(['lead','bench'])]);
        } else if (change==='reordered') {
            await sql('UPDATE decks SET owned_morty_ids=?',[JSON.stringify(['bench','lead'])]);
        } else if (change==='replacement reserve') {
            const [{id,...member}] = await sql("SELECT * FROM owned_morties WHERE owned_morty_id='bench'");
            await sql('DELETE FROM owned_morties WHERE id=?',[id]);
            await sql('INSERT INTO owned_morties SET ?',member);
        } else if (change==='missing reserve') {
            await sql("DELETE FROM owned_morties WHERE owned_morty_id='bench'");
        }
        const decks = ()=>sql('SELECT * FROM decks ORDER BY id');
        const before = await decks();
        neighbor.length=0;
        t.mock.method(Math,'random',()=>0);
        assert.equal((await move()).status,200);
        assert.equal((await move()).status,404);
        assert.equal(turns()[0].outcome,'CAUGHT');
        const [reward]=turns()[0].player_datas.player.rewards;
        assert.equal(reward.added_to_active_deck,false);
        assert.deepEqual(await decks(),before);
        assert.equal(await stock(),1);
        assert.deepEqual(await sql("SELECT owned_morty_id FROM owned_morties WHERE owned_morty_id NOT IN ('lead','bench')"),
            [{owned_morty_id:reward.owned_morty.owned_morty_id}]);
        assert.equal(neighbor.includes('room:user-modified'),false);
        assert.equal(neighbor.includes('battle:turn-result'),false);
    });
}

test('in-battle switch keeps capture placement on the unchanged ordered deck',async t=>{
    await withReserve(20);
    const start=frames.find(([name])=>name==='battle:start')[1];
    assert.equal(Object.hasOwn(start,'captureDeck'),false);
    assert.ok(start.player.owned_morties.every(m=>!Object.hasOwn(m,'id')));
    t.mock.method(Math,'random',()=>0);
    await ready();
    assert.equal((await swap()).status,200);
    await ready();
    assert.equal((await move({owned_morty_id:'bench'})).status,200);
    const [reward]=turns()[1].player_datas.player.rewards;
    assert.equal(reward.added_to_active_deck,true);
    const profile=(await post('player-details')).body;
    assert.deepEqual(profile.decks[0].owned_morty_ids,['lead','bench',reward.owned_morty.owned_morty_id]);
});

test('wild party identity protects a replacement fallback lead without a configured deck',async t=>{
    await move({type:'RUN'});
    await sql('DELETE FROM decks');
    frames.length=0;
    assert.equal((await wildStart()).status,200);
    battle_id=frames.find(([name])=>name==='battle:start')[1].battle_id;
    await ready();
    await sql("UPDATE owned_morties SET id=id+100 WHERE owned_morty_id='lead'");
    t.mock.method(Math,'random',()=>0);
    assert.equal((await move()).status,409);
    assert.deepEqual(turns(),[]);
    assert.equal(await stock(),2);
    assert.equal((await sql('SELECT id FROM owned_morties')).length,1);
    assert.equal((await move({type:'RUN'})).status,200);
});

test('default ready capture survives rejected room transfers without a public departure',async t=>{
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('plaza','2','1')");
    const position={roomId:'field',x:1,y:1};
    env.world.livePlayerPositions.set('p',position);
    assert.equal((await ready()).status,200);
    const previous=[...neighbor];
    for (const world_id of ['2',null,'1']) {
        const result=world_id?await post('join-room',{world_id}):await post('leave-room');
        assert.deepEqual(result,{status:409,body:{success:false}});
    }
    assert.deepEqual(await sql("SELECT room_id,state FROM users WHERE player_id='p'"),[{room_id:'field',state:'WORLD'}]);
    assert.equal(env.world.livePlayerPositions.get('p'),position);
    assert.deepEqual(neighbor,previous);
    assert.equal(spawn.state,'BATTLE');
    assert.equal(await stock(),2);
    t.mock.method(Math,'random',()=>0);
    assert.equal((await move()).status,200);
    assert.equal(turns()[0].outcome,'CAUGHT');
    assert.equal(await stock(),1);
    assert.equal((await post('leave-room')).status,200);
});

test('a listed fallback lead cannot start a default capture until withdrawn',async t=>{
    assert.equal((await move({type:'RUN'})).status,200);
    await sql('DELETE FROM decks');
    frames.length=0;
    await sql("INSERT INTO trades(trade_id,player_id,morty_trade_id) VALUES ('fallback','p','lead')");
    try {
        assert.equal((await wildStart()).status,409);
        assert.deepEqual(frames,[]);
        assert.equal(env.battles.size,0);
        assert.equal(await stock(),2);
    } finally { await sql("DELETE FROM trades WHERE trade_id='fallback'"); }
    assert.equal((await wildStart()).status,200);
    battle_id=frames.find(([name])=>name==='battle:start')[1].battle_id;
    assert.equal((await ready()).status,200);
    t.mock.method(Math,'random',()=>0);
    assert.equal((await move()).status,200);
    assert.equal(turns()[0].outcome,'CAUGHT');
    assert.equal(await stock(),1);
    assert.deepEqual(await sql('SELECT * FROM decks'),[]);
    assert.equal((await sql('SELECT id FROM owned_morties')).length,2);
});
