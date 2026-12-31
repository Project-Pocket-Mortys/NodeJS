'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setupServer} = require('./fixture');
const combat = require('../lib/wild-combat');
const growth = require('../lib/growth');
const divisions = require('../lib/divisions.json');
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

async function encounter(t,attack,prepareLead,species='MortyScruffy') {
    t.mock.method(require('node:crypto'),'randomInt',n => Math.floor(n/2));
    const r = await post('/user/register',{username:'Fixture',player_avatar_ids:['AvatarRickDefault']});
    assert.equal(r.status,200);
    const [{player_id,owned_morty_id:starter}] = await query('SELECT player_id,owned_morty_id FROM owned_morties');
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await query("UPDATE users SET session_id=?,room_id=?,state='WORLD'",[session,room]);
    await query("INSERT INTO users(player_id,session_id,room_id,secret,state) VALUES (?,?,?,'fixture','WORLD')",
        [randomUUID(),other,room]);
    const owned_morty_id = prepareLead ? await prepareLead(player_id) : starter;
    if (attack) {
        const pp = require('../lib/attack-ap.json')[attack];
        await query('UPDATE owned_morties SET attacks_array=?',
            [JSON.stringify([{attack_id:attack,pp,pp_stat:pp,position:0}])]);
    }
    const spawn = {wild_morty_id:randomUUID(),state:'WORLD',morty_id:species,is_shiny:'Shiny',placement:[1,2]};
    env.world.SpawnedMorties.set(room,[spawn]);
    const privateEvents = [],publicEvents = [];
    env.world.activeSseConnections.set(player_id,(name,data)=>privateEvents.push([name,JSON.parse(data)]));
    env.world.activeRoomSseConnections.set(room,new Set([(name,data)=>publicEvents.push([name,JSON.parse(data)])]));
    const start = () => post('/session/battle-wild-morty',{wild_morty_id:spawn.wild_morty_id});
    assert.equal((await start()).status,200);
    const [name,payload] = privateEvents.shift();
    assert.equal(name,'battle:start');
    assert.doesNotMatch(JSON.stringify(payload),/"(_meta|session_id|token)":/);
    const {battle_id} = payload;
    const ready = (fields={}) => post('/session/battle/ready',{battle_id,...fields});
    const move = (fields={}) => post('/session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMortyChip',...fields});
    const roll = value => query('UPDATE wild_encounters SET next_roll=? WHERE battle_id=?',[value,battle_id]);
    const stock = async () => (await query("SELECT quantity FROM owned_items WHERE item_id='ItemMortyChip'"))[0].quantity;
    const record = async () => (await query('SELECT * FROM wild_encounters WHERE battle_id=?',[battle_id]))[0];
    const turns = () => privateEvents.filter(([name])=>name==='battle:turn-result').map(pair=>pair[1]);
    return {payload,ready,move,roll,stock,record,start,turns,spawn,publicEvents,player_id,owned_morty_id,battle_id};
}

test('data-only restore reserves consumed donor IDs before another chip capture',async t=>{
    const f=await encounter(t);
    await f.roll(0);
    const [{id}]=await query('SELECT id FROM owned_morties');
    const old=[];
    for (let n=1;n<=3;n++) {
        const battle=randomUUID();
        old.push(battle);
        await query('INSERT INTO wild_encounters (battle_id,player_id,room_id,spawn_id,opponent_json,growth_json,'+
            'current_json,next_roll,outcome,captured_row_id) SELECT ?,player_id,room_id,?,opponent_json,growth_json,'+
            "current_json,0,'CAUGHT',? FROM wild_encounters WHERE battle_id=?",[battle,randomUUID(),id+n,f.battle_id]);
    }
    const sql=require('node:fs').readFileSync(require.resolve('../tools/restore-owned-sequence.sql'),'utf8');
    async function repair(){
        const db=await env.pool.getConnection();
        try {
            for (const stmt of sql.split(';').filter(s=>s.trim())) await db.query(stmt);
        } finally { db.release(); }
    }
    const next=async ()=>Number((await query("SELECT AUTO_INCREMENT AS n FROM information_schema.TABLES "+
        "WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='owned_morties'"))[0].n);
    assert.equal(await next(),id+1);
    await repair();
    await repair();
    assert.equal(await next(),id+4);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.move()).status,200);
    assert.equal((await f.record()).captured_row_id,id+4);
    assert.equal(await f.stock(),0);
    assert.deepEqual(await query("SELECT battle_id FROM wild_encounters WHERE outcome='CAUGHT' ORDER BY captured_row_id"),
        [...old,f.battle_id].map(battle_id=>({battle_id})));
    await query('INSERT INTO wild_xp_awards VALUES (?,?,1,NOW())',[randomUUID(),id+8]);
    await repair();
    assert.equal(await next(),id+9);
    await query('INSERT INTO bot_xp_awards VALUES (?,?,1,1,NOW())',[randomUUID(),id+11]);
    await repair();
    assert.equal(await next(),id+12);
    await query("DELETE FROM bot_xp_awards WHERE owned_row_id=?",[id+11]);
    await repair();
    assert.equal(await next(),id+12);
});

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

test('Shiny Potion promotes only eligible wild snapshots and capture keeps the variant after expiry',async t=>{
    process.env.PM_NODE_SHINY_POTION='fixtures-v1';
    t.after(()=>{delete process.env.PM_NODE_SHINY_POTION;});
    const f = await encounter(t);
    const use = ()=>post('/session/use-shiny-potion',{});
    await query("UPDATE users SET coupons=5 WHERE session_id=?",[session]);
    assert.equal((await post('/session/buy-item',{item_id:'ItemShinyPotion'})).status,200);
    assert.equal((await use()).status,409);
    assert.equal((await f.move({type:'RUN'})).status,200);
    await query("UPDATE users SET state='OCCUPIED' WHERE session_id=?",[session]);
    const attempts = await Promise.all([use(),use()]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
    assert.equal(attempts.find(r=>r.status===409).body.error.code,'ALREADY_ACTIVE_SHINY_POTION');
    await query("UPDATE users SET state='WORLD' WHERE session_id=?",[session]);
    const activation = attempts.find(r=>r.status===200).body;
    const [{seconds}] = await query('SELECT TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(6),expires_at) AS seconds FROM shiny_potions');
    assert.ok(seconds>=7190 && seconds<=7200);
    const {end_usage_time} = activation;
    assert.match(end_usage_time,/T[0-9:]+[.][0-9]{6}Z$/);
    assert.deepEqual(activation,{quantity:0,shiny_potion_active:true,end_usage_time,shiny_potion_item_id:'ItemShinyPotion'});
    const profile = async ()=>(await post('/session/player-details',{})).body;
    assert.deepEqual((await profile()).play_shiny_potion,[{end_usage_time:end_usage_time.slice(0,-1)}]);
    assert.equal((await post('/session/player-details',{session_id:other})).body.play_shiny_potion,null);
    f.spawn.is_shiny = 'Normal';
    f.spawn.shiny_if_potion = true;
    assert.equal((await f.start()).status,200);
    const [[battle_id,battle]] = env.battles;
    assert.equal(battle.opponent.owned_morties[0].variant,'Shiny');
    assert.equal(f.spawn.is_shiny,'Normal');
    await query('UPDATE shiny_potions SET expires_at=UTC_TIMESTAMP(6)');
    assert.equal((await profile()).play_shiny_potion,null);
    await query('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle_id]);
    assert.equal((await f.ready({battle_id})).status,200);
    assert.equal((await f.move({battle_id})).status,200);
    const captured = f.turns().at(-1).player_datas.player.rewards[0].owned_morty;
    assert.equal(captured.variant,'Shiny');
    assert.equal((await profile()).owned_morties.find(m=>m.owned_morty_id===captured.owned_morty_id).variant,'Shiny');
    assert.equal((await use()).body.error.code,'NOT_ENOUGH_SHINY_POTIONS');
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
    assert.deepEqual([reward.amount,reward.amount_received],[1,1]);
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

test('multi-hit stopping, recoil and capped absorption preserve AP and HP deltas',() => {
    const create = () => combat.generate('MortyDefault','Normal',5,growth.initial('MortyDefault'));
    const actor = create(), target = create();
    const first = {attack_id:'Attack100YearsForever',pp:3};
    const miss = combat.strike(actor,target,first,'a','b',()=>1);
    assert.equal(first.pp,2);
    assert.equal(miss.effect_datas.length,1);
    assert.equal(miss.effect_datas[0].damage,0);
    first.attack_id = 'AttackAstronomicalDeal';
    assert.equal(combat.strike(actor,target,first,'a','b',()=>1).effect_datas.length,5);
    assert.equal(first.pp,1);
    actor.hp--;
    first.attack_id = 'AttackBottomFeeder';
    const absorb = combat.strike(actor,target,first,'a','b',()=>0.5);
    assert.equal(absorb.effect_datas[0].amount,1);
    assert.equal(actor.hp,actor.hp_stat);
    assert.equal(first.pp,0);
    assert.throws(()=>combat.select(actor,'AttackStruggle'),/FAILED/);
    actor.owned_attacks[0].pp = 0;
    target.hp = 1;
    const recoil = combat.strike(actor,target,combat.choose(actor,target),'a','b',()=>0.5);
    assert.equal(recoil.attack_id,'AttackStruggle');
    assert.equal(recoil.effect_datas[0].damage,1);
    assert.equal(recoil.effect_datas[1].to_self,true);
    assert.equal(recoil.effect_datas[1].is_critical,false);
    assert.ok(actor.hp < actor.hp_stat);
    assert.deepEqual(recoil.attacker_morty_datas,[]);
    assert.equal(actor.owned_attacks[0].pp,0);
});
test('a run after a miss leaves the original spawn in the room and permits a fresh start',async t => {
    const f = await encounter(t);
    await f.roll(254);
    await f.ready();
    assert.equal((await f.move()).status,200);
    assert.equal((await f.move({type:'RUN'})).status,200);
    assert.equal((await f.record()).outcome,'RUN');
    assert.equal(f.spawn.state,'WORLD');
    assert.equal((await f.start()).status,200);
    assert.equal((await query('SELECT * FROM wild_encounters')).length,2);
});

test('a faster wild knockout spends no player AP and forced replacement skips retaliation',async t => {
    const f = await encounter(t);
    await f.roll(0);
    await f.ready();
    await f.move();
    const [reserve] = await query("SELECT * FROM owned_morties WHERE morty_id='MortyScruffy'");
    await query('UPDATE decks SET owned_morty_ids=?',[JSON.stringify([f.owned_morty_id,reserve.owned_morty_id])]);
    await query('UPDATE owned_morties SET hp=1 WHERE owned_morty_id=?',[f.owned_morty_id]);
    const next = {wild_morty_id:randomUUID(),state:'WORLD',morty_id:'MortyDefault',placement:[1,1]};
    env.world.SpawnedMorties.set(room,[next]);
    // A legacy fighter without growth provenance supplies the slow lead.
    await query('DELETE FROM morty_growth WHERE owned_row_id<>?',[reserve.id]);
    await query('UPDATE owned_morties SET speed_stat=5 WHERE owned_morty_id=?',[f.owned_morty_id]);
    assert.equal((await post('/session/battle-wild-morty',{wild_morty_id:next.wild_morty_id})).status,200);
    const [battle_id] = env.battles.keys();
    const state = await effectState(battle_id);
    state.party[reserve.owned_morty_id].is_poisoned = true;
    await setEffects(battle_id,state);
    await f.ready({battle_id});
    assert.equal((await f.move({battle_id,type:'ATTACK',move_id:'AttackOutburst'})).status,200);
    const first = f.turns().at(-1);
    assert.equal(first.outcome,'FORCE_SWITCH');
    assert.equal((await effectState(battle_id)).pending,true);
    assert.equal(first.turn_datas.length,1);
    const [saved] = await query('SELECT * FROM owned_morties WHERE owned_morty_id=?',[f.owned_morty_id]);
    assert.equal(JSON.parse(saved.attacks_array)[0].pp,12);
    await f.ready({battle_id});
    const change = move_id => f.move({battle_id,type:'SWITCH',move_id});
    assert.equal((await change(randomUUID())).status,409);
    assert.equal((await change(reserve.owned_morty_id)).status,200);
    const second = f.turns().at(-1);
    assert.equal(second.outcome,'CONTINUE');
    assert.deepEqual(second.turn_datas.map(a=>a.type),['SWITCH','POISONED']);
    assert.equal(second.turn_datas[0].attacker_morty_datas[0].is_poisoned,true);
    assert.equal((await effectState(battle_id)).pending,false);
    assert.equal((await change(reserve.owned_morty_id)).status,409);
    assert.equal(second.player_datas.player.active_owned_morty,reserve.owned_morty_id);
    assert.equal((await f.move({battle_id,type:'RUN'})).status,200);
});

const delay = require('node:timers/promises').setTimeout;
const {until,stream:openStream} = require('./stream');
const stream = (t,id)=>openStream(env,t,id);

test('real SSE replacement survives stale close and only the owner receives the reward',async t => {
    const f = await encounter(t);
    env.world.activeRoomSseConnections.clear();
    process.env.PM_NODE_CHALLENGES = 'rotate-v1';
    t.after(()=>{ delete process.env.PM_NODE_CHALLENGES; });
    const [{id:user_id,now}] = await query('SELECT id,UNIX_TIMESTAMP() AS now FROM users WHERE session_id=?',[session]);
    for (const template_id of ['ChallengePvWMCatch','ChallengeItemUseNumber3']) {
        const template = require('../lib/challenge-boards.json').daily.templates[template_id];
        await env.pool.query('INSERT INTO challenge_assignments SET ?',{user_id,challenge_id:randomUUID(),
            is_daily:1,ends_at:require('../lib/challenges').periods(now).daily,template_id,
            ...template,progress:template.target-1});
    }
    const old = await stream(t,session);
    const current = await stream(t,session);
    const neighbor = await stream(t,other);
    await Promise.race([old.done,delay(1500,null,{ref:false}).then(()=>assert.fail("Superseded stream still open"))]);
    await old.close();
    await until(()=>env.world.activeRoomSseConnections.get(room)?.size===2);
    assert.ok(env.battles.has(f.battle_id));
    await f.roll(0);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.move()).status,200);
    await until(()=>neighbor.messages.some(([n])=>n==='room:user-state-changed') &&
        neighbor.messages.some(([n])=>n==='room:wild-morty-removed') &&
        current.messages.some(([n])=>n==='battle:turn-result'));
    await until(()=>neighbor.messages.some(([n])=>n==='room:wild-morty-added'));
    const changes = neighbor.messages.filter(([n])=>['room:wild-morty-removed','room:wild-morty-added'].includes(n));
    assert.deepEqual(changes.map(([name])=>name),['room:wild-morty-removed','room:wild-morty-added']);
    assert.equal(changes[0][1].wild_morty_id,f.spawn.wild_morty_id);
    const added = changes[1][1];
    const [replacement] = env.world.SpawnedMorties.get(room);
    assert.equal(added.wild_morty_id,replacement.wild_morty_id);
    assert.equal(added.morty_id,replacement.morty_id);
    assert.equal(added.division,divisions[added.morty_id]);
    assert.deepEqual(added.placement,replacement.placement);
    assert.equal(added.state,'WORLD');
    assert.equal(added.shiny_if_potion,false);
    assert.doesNotMatch(JSON.stringify(added),/"wild_morty"|is_shiny|owned_attacks/);
    const turns = current.messages.filter(([name])=>name==='battle:turn-result');
    assert.equal(turns.length,1);
    assert.equal(turns[0][1].outcome,'CAUGHT');
    assert.deepEqual(current.messages.filter(([name])=>name==='challenge:complete'),[['challenge:complete',[]]]);
    assert.equal((await query('SELECT COUNT(*) AS n FROM challenge_assignments WHERE progress=target'))[0].n,2);
    assert.doesNotMatch(JSON.stringify(neighbor.messages),/challenge:|battle:|owned_items|rewards|growth_json|next_roll/);
});
test('disconnect outside a selection window abandons the persisted encounter',async t => {
    const f = await encounter(t);
    const owner = await stream(t,session);
    await owner.close();
    await until(async ()=> (await f.record()).outcome==='ABANDONED');
    assert.equal(env.battles.has(f.battle_id),false);
    assert.equal(f.spawn.state,'WORLD');
    assert.equal(await f.stock(),1);
});

async function effectState(id) {
    return (await query('SELECT effects_json FROM wild_effects WHERE battle_id=?',[id]))[0].effects_json;
}
async function setEffects(id,state) {
    await query('UPDATE wild_effects SET effects_json=? WHERE battle_id=?',[JSON.stringify(state),id]);
}
test('stat changes commit with AP, roll back on a late error and never leak into another battle',async t => {
    const f = await encounter(t,'AttackCry');
    const attack = () => f.move({type:'ATTACK',move_id:'AttackCry'});
    await f.ready();
    await query("CREATE TRIGGER fail_stage BEFORE UPDATE ON wild_encounters FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await attack()).status,500);
        assert.deepEqual((await effectState(f.battle_id)).wild,{});
        assert.deepEqual(f.turns(),[]);
        assert.equal(JSON.parse((await query('SELECT attacks_array FROM owned_morties'))[0].attacks_array)[0].pp,18);
    } finally { await query('DROP TRIGGER fail_stage'); }
    for (const level of [-1,-2]) {
        if (level === -2) await f.ready();
        assert.equal((await attack()).status,200);
        assert.equal((await effectState(f.battle_id)).wild.Defence,level);
        const delta = f.turns().at(-1).turn_datas[0].effect_datas[0];
        assert.deepEqual([delta.type,delta.stat,delta.amount],['Stat','Defence',-1]);
        assert.deepEqual(delta.defender_morty_datas,[]);
    }
    assert.equal((await f.move({type:'RUN'})).status,200);
    assert.equal((await f.start()).status,200);
    const [fresh] = env.battles.keys();
    assert.deepEqual((await effectState(fresh)).wild,{});
    assert.doesNotMatch(JSON.stringify(f.turns()),/effects_json|stages|pending/);
});
test('poison ticks once after retaliation and stays out of a captured save',async t => {
    const f = await encounter(t,'AttackNoxiousFumes');
    await f.ready();
    const poison = () => f.move({type:'ATTACK',move_id:'AttackNoxiousFumes'});
    assert.equal((await poison()).status,200);
    const turn = f.turns()[0];
    assert.deepEqual(turn.turn_datas.map(a=>a.type),['ATTACK','ATTACK','POISONED']);
    const status = turn.turn_datas[0].effect_datas[0].defender_morty_datas[0];
    assert.deepEqual(status,{owned_morty_id:combat.model,is_poisoned:true});
    const enemy = (await f.record()).current_json;
    assert.equal(enemy.is_poisoned,true);
    assert.equal(enemy.hp,enemy.hp_stat-Math.floor(enemy.hp_stat/10));
    assert.equal((await poison()).status,409);
    await f.roll(0);
    await f.ready();
    assert.equal((await f.move()).status,200);
    const caught = f.turns()[1].player_datas.player.rewards[0].owned_morty;
    assert.equal(caught.hp,enemy.hp);
    assert.ok(!caught.is_poisoned);
    const reload = await post('/session/player-details',{});
    assert.deepEqual(reload.body.owned_morties.find(m=>m.owned_morty_id===caught.owned_morty_id),caught);
});
test('foreign party effects and out-of-range stages abort before spending a chip',async t => {
    const f = await encounter(t);
    await f.ready();
    const original = await effectState(f.battle_id);
    for (const invalid of [{...original,wild:{Speed:7}},{...original,wild:{Unknown:1}},
        {...original,pending:true},{...original,party:{foreign:original.party[f.owned_morty_id]}}]) {
        await setEffects(f.battle_id,invalid);
        assert.equal((await f.move()).status,409);
    }
    assert.equal(await f.stock(),1);
    assert.deepEqual(f.turns(),[]);
    await setEffects(f.battle_id,original);
    await f.roll(0);
    assert.equal((await f.move()).status,200);
});

test('Pure Curum heals before a wild hit and prevents the poison tick through retreat',async t=>{
    const f=await encounter(t);
    const item_id='ItemFullRecover';
    await query('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,1)',[f.player_id,item_id]);
    const state=await effectState(f.battle_id);
    state.party[f.owned_morty_id].is_poisoned=true;
    await setEffects(f.battle_id,state);
    await f.ready();
    assert.equal((await f.move({type:'ATTACK',move_id:'AttackOutburst'})).status,200);
    const first=f.turns().at(-1);
    assert.equal(first.turn_datas.at(-1).type,'POISONED');
    const hp=async ()=>(await query('SELECT hp FROM owned_morties WHERE owned_morty_id=?',[f.owned_morty_id]))[0].hp;
    assert.ok(await hp()<21);
    await f.ready();
    assert.equal((await f.move({move_id:item_id})).status,200);
    const turn=f.turns().at(-1);
    assert.deepEqual(turn.turn_datas.map(a=>a.type),['ITEM','ATTACK']);
    const [item,hit]=turn.turn_datas;
    const [healed]=item.attacker_morty_datas;
    assert.equal(healed.hp,21);
    assert.equal(healed.is_poisoned,false);
    const [effect]=hit.effect_datas;
    assert.ok(effect.damage>0);
    const remaining=21-effect.damage;
    assert.equal(effect.defender_morty_datas[0].hp,remaining);
    assert.equal(await hp(),remaining);
    assert.equal((await effectState(f.battle_id)).party[f.owned_morty_id].is_poisoned,false);
    assert.equal(turn.player_datas.player.owned_items.find(i=>i.item_id===item_id).quantity,0);
    await f.ready();
    assert.equal((await f.move({type:'RUN'})).status,200);
    assert.equal(await hp(),remaining);
    assert.deepEqual(await query('SELECT quantity FROM owned_items WHERE player_id=? AND item_id=?',[f.player_id,item_id]),[{quantity:0}]);
});

test('cure before retaliation clears only poison and never spends stock on a no-effect retry',async t => {
    const f = await encounter(t);
    await query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemPoisonCure',2)",[f.player_id]);
    const state = await effectState(f.battle_id);
    Object.assign(state.party[f.owned_morty_id],{is_poisoned:true,is_paralysed:true});
    await setEffects(f.battle_id,state);
    await f.ready();
    const cure = () => f.move({move_id:'ItemPoisonCure'});
    assert.equal((await cure()).status,200);
    const turn = f.turns()[0];
    assert.deepEqual(turn.turn_datas.map(a=>a.type),['ITEM','ATTACK']);
    const [beforeHit] = turn.turn_datas[0].attacker_morty_datas;
    assert.equal(beforeHit.hp,21);
    assert.equal(beforeHit.is_poisoned,false);
    assert.equal(beforeHit.is_paralysed,true);
    await f.ready();
    assert.equal((await cure()).status,409);
    assert.equal((await query("SELECT quantity FROM owned_items WHERE item_id='ItemPoisonCure'"))[0].quantity,1);
    assert.equal((await f.move({move_id:'ItemSerum'})).status,200);
    assert.equal(f.turns().at(-1).turn_datas[0].attacker_morty_datas[0].hp,21);
    assert.equal((await effectState(f.battle_id)).party[f.owned_morty_id].is_poisoned,false);
});
test('battle-only damage item commits victory once with no retaliation and no trainer XP',async t => {
    const f = await encounter(t);
    await query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',1)",[f.player_id]);
    await f.ready();
    assert.equal((await f.move({move_id:'ItemMrMeeseek'})).status,200);
    const win = f.turns()[0];
    assert.equal(win.outcome,'WIN');
    assert.equal(win.turn_datas.length,1);
    assert.equal(win.turn_datas[0].effect_value,f.payload.opponent.owned_morties[0].hp);
    assert.equal(win.turn_datas[0].defender_morty_datas[0].hp,0);
    assert.equal(win.player_datas.player.owned_items[0].quantity,0);
    assert.equal(win.player_datas.player.xp_datas[0].xp_earned,32);
    assert.equal(win.player_datas.player.player_xp_datas,undefined);
    assert.equal((await f.move({move_id:'ItemMrMeeseek'})).status,404);
});
for (const legacy of [false,true]) test('revive a fainted reserve and switch to it with '+(legacy?'a forced knockout':'verified growth'),async t => {
    const f = await encounter(t);
    await f.roll(0);
    await f.ready();
    await f.move();
    const [reserve] = await query("SELECT * FROM owned_morties WHERE morty_id='MortyScruffy'");
    await query('UPDATE decks SET owned_morty_ids=?',[JSON.stringify([f.owned_morty_id,reserve.owned_morty_id])]);
    // Legacy reserve with low defence to force a knockout on the switch.
    if (legacy) {
        await query('DELETE FROM morty_growth WHERE owned_row_id=?',[reserve.id]);
        await query('UPDATE owned_morties SET defence_stat=1 WHERE id=?',[reserve.id]);
    }
    await query('UPDATE owned_morties SET hp=0 WHERE id=?',[reserve.id]);
    await query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemHalzinger',1)",[f.player_id]);
    const wild_morty_id = randomUUID();
    env.world.SpawnedMorties.set(room,[{wild_morty_id,state:'WORLD',morty_id:'MortyDefault',placement:[1,1]}]);
    assert.equal((await post('/session/battle-wild-morty',{wild_morty_id})).status,200);
    const [battle_id] = env.battles.keys();
    const state = await effectState(battle_id);
    const stages = {Current_move_crit:0.25,Next_attack:3,Defence:1};
    state.party[reserve.owned_morty_id].stages = stages;
    await setEffects(battle_id,state);
    await f.ready({battle_id});
    assert.equal((await f.move({battle_id,owned_morty_id:reserve.owned_morty_id,move_id:'ItemHalzinger'})).status,200);
    assert.deepEqual((await effectState(battle_id)).party[reserve.owned_morty_id].stages,stages);
    const revived = f.turns().at(-1).turn_datas[0].attacker_morty_datas[0];
    assert.equal(revived.hp,Math.floor(reserve.hp_stat/2));
    assert.equal(revived.owned_morty_id,reserve.owned_morty_id);
    const hp=async id=>(await query('SELECT hp FROM owned_morties WHERE owned_morty_id=?',[id]))[0].hp;
    const leadHp=await hp(f.owned_morty_id);
    assert.equal(await hp(reserve.owned_morty_id),revived.hp);
    assert.equal(f.turns().at(-1).player_datas.player.owned_items.find(i=>i.item_id==='ItemHalzinger').quantity,0);
    await f.ready({battle_id});
    assert.equal((await f.move({battle_id,type:'SWITCH',move_id:reserve.owned_morty_id})).status,200);
    assert.equal(f.turns().at(-1).turn_datas[0].attacker_morty_datas[0].hp,revived.hp);
    if (!legacy) return;
    assert.equal(f.turns().at(-1).outcome,'FORCE_SWITCH');
    assert.equal(await hp(reserve.owned_morty_id),0);
    await f.ready({battle_id});
    const back={battle_id,type:'SWITCH',move_id:f.owned_morty_id};
    assert.equal((await f.move(back)).status,409);
    assert.equal((await f.move({...back,owned_morty_id:reserve.owned_morty_id})).status,200);
    assert.deepEqual(f.turns().at(-1).turn_datas.map(row=>row.type),['SWITCH']);
    assert.equal(f.turns().at(-1).player_datas.player.active_owned_morty,f.owned_morty_id);
    await f.ready({battle_id});
    assert.equal((await f.move({battle_id,type:'RUN'})).status,200);
    assert.equal(await hp(f.owned_morty_id),leadHp);
    assert.equal(await hp(reserve.owned_morty_id),0);
    assert.deepEqual(await query("SELECT quantity FROM owned_items WHERE player_id=? AND item_id='ItemHalzinger'",[f.player_id]),[{quantity:0}]);
});

test('wild partial AP refill survives retreat and an empty-stack retry',async t=>{
    const slots=[{attack_id:'AttackUnleash',position:0,pp:0,pp_stat:5},
        {attack_id:'AttackOutburst',position:1,pp:1,pp_stat:12}];
    const f=await encounter(t,null,async player=>{
        const [lead]=await query('SELECT owned_morty_id FROM owned_morties WHERE player_id=?',[player]);
        await query('UPDATE owned_morties SET attacks_array=? WHERE player_id=?',[JSON.stringify(slots),player]);
        return lead.owned_morty_id;
    });
    const item_id='ItemPlutonicRock';
    await query('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,1)',[f.player_id,item_id]);
    await f.ready();
    const use=()=>f.move({move_id:item_id});
    assert.equal((await use()).status,200);
    const turn=f.turns().at(-1);
    const expected=[{...slots[0],pp:2},{...slots[1],pp:7}];
    assert.deepEqual(turn.turn_datas[0].attacker_morty_datas[0].owned_attacks,expected);
    assert.equal(turn.player_datas.player.owned_items.find(i=>i.item_id===item_id).quantity,0);
    await f.ready();
    assert.equal((await use()).status,409);
    assert.equal(f.turns().length,1);
    assert.equal((await f.move({type:'RUN'})).status,200);
    const profile=await post('/session/player-details',{});
    assert.equal(profile.status,200);
    assert.deepEqual(profile.body.owned_morties.find(m=>m.owned_morty_id===f.owned_morty_id).owned_attacks,expected);
    assert.deepEqual(await query('SELECT quantity FROM owned_items WHERE player_id=? AND item_id=?',[f.player_id,item_id]),[{quantity:0}]);
});

test('wild AP restoration returns the post-use slots and rejects stale or out-of-party use',async t => {
    const f = await encounter(t);
    await query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemPlutonicRock',2)",[f.player_id]);
    await f.ready();
    const rock = (fields={}) => f.move({move_id:'ItemPlutonicRock',...fields});
    assert.equal((await rock()).status,409);
    assert.equal((await f.move({type:'ATTACK',move_id:'AttackOutburst'})).status,200);
    await f.ready();
    assert.equal((await rock({owned_morty_id:randomUUID()})).status,409);
    assert.equal((await rock()).status,200);
    const turn = f.turns().at(-1);
    assert.equal(turn.turn_datas[0].effect_value,50);
    assert.equal(turn.turn_datas[0].attacker_morty_datas[0].owned_attacks[0].pp,12);
    assert.equal(turn.player_datas.player.owned_items[0].quantity,1);
    assert.equal((await rock()).status,409);
    assert.equal(JSON.parse((await query('SELECT attacks_array FROM owned_morties'))[0].attacks_array)[0].pp,12);
    assert.equal((await query("SELECT quantity FROM owned_items WHERE item_id='ItemPlutonicRock'"))[0].quantity,1);
});

test('room emotes follow leave, transfer and rejoin without reaching a superseded stream',async t=>{
    const f = await encounter(t);
    assert.equal((await f.move({type:'RUN'})).status,200);
    env.world.activeRoomSseConnections.clear();
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('plaza','2','1')");
    const old = await stream(t,session);
    const current = await stream(t,session);
    const neighbor = await stream(t,other);
    const emotes = client=>client.messages.filter(([name])=>name==='emote:room').map(([,data])=>data.emote);
    async function emit(emote) {
        assert.equal((await post('/session/emote/room',{session_id:other,emote})).status,200);
        await until(()=>emotes(neighbor).includes(emote));
    }
    const join = async world_id=>assert.equal((await post('/session/join-room',{world_id})).status,200);
    await until(()=>env.world.activeRoomSseConnections.get(room)?.has(env.world.activeSseConnections.get(f.player_id).sseSend));
    await emit('Before');
    await until(()=>emotes(current).includes('Before'));
    assert.equal((await post('/session/leave-room',{})).status,200);
    await emit('AfterLeave');
    await join('2');
    await emit('Elsewhere');
    await join('1');
    await emit('Back');
    await until(()=>emotes(current).includes('Back'));
    await join('2');
    await emit('Transferred');
    await join('1');
    await emit('Final');
    await until(()=>emotes(current).includes('Final'));
    assert.deepEqual(emotes(current),['Before','Back','Final']);
    assert.deepEqual(emotes(old),[]);
    assert.equal(env.world.activeRoomSseConnections.get(room).size,2);
    assert.equal(env.world.activeRoomSseConnections.has('plaza'),false);
});

test('room changes cannot strand a ready wild encounter or announce a false departure',async t=>{
    const f = await encounter(t);
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('plaza','2','1')");
    const join = world_id=>post('/session/join-room',{world_id});
    const leave = ()=>post('/session/leave-room',{});
    const position = {roomId:room,x:1,y:2};
    env.world.livePlayerPositions.set(f.player_id,position);
    assert.equal((await f.ready()).status,200);
    const before = await f.record();
    const chips = await f.stock();
    assert.equal((await join('2')).status,409);
    assert.equal((await leave()).status,409);
    assert.equal((await join('1')).status,409);
    assert.deepEqual(await query('SELECT room_id,state FROM users WHERE session_id=?',[session]),
        [{room_id:room,state:'WORLD'}]);
    assert.equal(env.world.livePlayerPositions.get(f.player_id),position);
    assert.deepEqual(await f.record(),before);
    assert.equal(await f.stock(),chips);
    assert.equal(f.spawn.state,'BATTLE');
    assert.ok(!f.publicEvents.some(([name])=>name==='room:user-removed'));
    assert.equal((await f.move({type:'RUN'})).status,200);
    assert.equal((await f.record()).outcome,'RUN');
    assert.equal(f.spawn.state,'WORLD');

    assert.equal((await join('2')).status,200);
    assert.equal((await leave()).status,200);
});

test('battle admission and room transfer exclude each other in both orders',async t=>{
    const f = await encounter(t);
    assert.equal((await f.move({type:'RUN'})).status,200);
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('plaza','2','1')");
    const join = ()=>post('/session/join-room',{world_id:'2'});
    const wild = require('../lib/wild-encounter');
    const start = wild.start;
    let attempted = false;
    t.mock.method(wild,'start',async (...args)=>{
        // Admission owns the party but has not published a battle yet.
        attempted = true;
        assert.equal((await join()).status,409);
        assert.equal((await post('/session/leave-room',{})).status,409);
        return start(...args);
    });
    assert.equal((await f.start()).status,200);
    assert.ok(attempted);
    wild.start.mock.restore();
    const [battle_id] = env.battles.keys();
    assert.equal((await f.move({battle_id,type:'RUN'})).status,200);
    const execute = env.pool.execute.bind(env.pool);
    let blocked;
    t.mock.method(env.pool,'execute',async (sql,args)=>{
        if (sql.startsWith('UPDATE users SET room_id = ?')) {
            // The old room and spawn still match until the pending write runs.
            blocked = await f.start();
        }
        return execute(sql,args);
    });
    assert.equal((await join()).status,200);
    assert.equal(blocked.status,409);
    assert.equal(env.battles.size,0);
    assert.equal(f.spawn.state,'WORLD');
    assert.deepEqual(await query("SELECT outcome FROM wild_encounters"),[{outcome:'RUN'},{outcome:'RUN'}]);
});

test('failed room changes preserve subscriptions and send no false departure',async t=>{
    const f = await encounter(t);
    await f.move({type:'RUN'});
    env.world.activeRoomSseConnections.clear();
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('plaza','2','1')");
    const current = await stream(t,session);
    const neighbor = await stream(t,other);
    await until(()=>env.world.activeRoomSseConnections.get(room)?.size===2);
    process.env.PM_NODE_DIMENSIONS='quests-v1';
    try {
        const result = await post('/session/join-room',{world_id:'2'});
        assert.equal(result.status,409);
        assert.deepEqual(await query('SELECT room_id,state FROM users WHERE session_id=?',[session]),
            [{room_id:room,state:'WORLD'}]);
    } finally { delete process.env.PM_NODE_DIMENSIONS; }
    // With quests disabled the same request reaches the legacy room update.
    await query("CREATE TRIGGER reject_room BEFORE UPDATE ON users FOR EACH ROW "+
        "BEGIN IF NOT (NEW.room_id <=> OLD.room_id) THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try {
        assert.equal((await post('/session/join-room',{world_id:'2'})).status,500);
        assert.equal((await post('/session/leave-room',{})).status,500);
    } finally { await query('DROP TRIGGER reject_room'); }
    assert.equal((await post('/session/emote/room',{session_id:other,emote:'StillHere'})).status,200);
    for (const client of [current,neighbor]) {
        await until(()=>client.messages.some(([name])=>name==='emote:room'));
        assert.ok(!client.messages.some(([name])=>name==='room:user-removed'));
    }
    assert.equal(env.world.activeRoomSseConnections.get(room).size,2);
    assert.equal(env.world.activeRoomSseConnections.has('plaza'),false);
});

test('generated room opponents occupy separate tiles before and after a capture',async t=>{
    const registration = await post('/user/register',{username:'RoomCheck',player_avatar_ids:['AvatarRickDefault']});
    assert.equal(registration.status,200);
    const [{player_id,owned_morty_id}] = await query('SELECT player_id,owned_morty_id FROM owned_morties');
    await query("UPDATE users SET session_id=?",[session]);
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    const events = [];
    env.world.activeSseConnections.set(player_id,(name,data)=>events.push([name,JSON.parse(data)]));
    let seed = 42;
    t.mock.method(Math,'random',()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296));
    const join = async ()=>{
        const {body,status} = await post('/session/join-room',{world_id:'1'});
        assert.equal(status,200);
        assert.equal(body.bots.length,3);
        assert.equal(body.wild_morties.length,8);
        for (const m of body.wild_morties) assert.equal(m.division,divisions[m.morty_id],m.morty_id);
        const tiles = [...body.bots,...body.wild_morties].map(m=>m.placement.join(','));
        assert.equal(new Set(tiles).size,tiles.length,tiles.join(' / '));
        return body;
    };
    const first = await join();
    const refreshed = await post('/session/room-details');
    assert.deepEqual(refreshed.body.wild_morties,first.wild_morties);
    const {wild_morty_id} = first.wild_morties[0];
    assert.equal((await post('/session/battle-wild-morty',{wild_morty_id})).status,200);
    const {battle_id} = events.find(([name])=>name==='battle:start')[1];
    await query('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle_id]);
    assert.equal((await post('/session/battle/ready',{battle_id})).status,200);
    assert.equal((await post('/session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMortyChip'})).status,200);
    const after = await join();
    assert.ok(!after.wild_morties.some(m=>m.wild_morty_id===wild_morty_id));
    for (let i=0;i<8;i++) {
        env.world.SpawnedMorties.delete(room);
        if (i%2===0) env.world.SpawnedBots.delete(room);
        await join();
    }
});

test('a disconnected wild retry leaves the spawn free and a reconnected trainer can start',async t=>{
    const f = await encounter(t);
    const owner = await stream(t,session);
    await owner.close();
    await until(async ()=>(await f.record()).outcome==='ABANDONED' && f.spawn.state==='WORLD');
    const count = f.publicEvents.length;
    assert.equal((await f.start()).status,409);
    assert.equal(f.spawn.state,'WORLD');
    assert.equal(env.battles.size,0);
    assert.equal(f.publicEvents.length,count);
    assert.deepEqual(await query('SELECT outcome FROM wild_encounters'),[{outcome:'ABANDONED'}]);
    const current = await stream(t,session);
    assert.equal((await f.start()).status,200);
    await until(()=>current.messages.some(([name])=>name==='battle:start'));
    assert.equal(env.battles.size,1);
    assert.equal(await f.stock(),1);
});

test('wild start write failure frees the spawn without consuming a chip',async t=>{
    const f = await encounter(t);
    assert.equal((await f.move({type:'RUN'})).status,200);
    const send = env.world.activeSseConnections.get(f.player_id);
    env.world.activeSseConnections.set(f.player_id,()=>false);
    assert.equal((await f.start()).status,409);
    assert.equal(env.battles.size,0);
    assert.equal(f.spawn.state,'WORLD');
    assert.deepEqual(await query('SELECT outcome FROM wild_encounters WHERE battle_id<>?',[f.battle_id]),[{outcome:'ABANDONED'}]);
    assert.equal(await f.stock(),1);
    env.world.activeSseConnections.set(f.player_id,send);
    assert.equal((await f.start()).status,200);
});

test('a replacement session cannot spend a chip in the old ready battle',async t=>{
    const f = await encounter(t);
    await f.roll(0);
    assert.equal((await f.ready()).status,200);
    const replacement = randomUUID();
    // Simulate rotation while the old worker still has the encounter in memory.
    await query('UPDATE users SET session_id=? WHERE player_id=?',[replacement,f.player_id]);
    assert.equal((await f.ready({session_id:replacement})).status,403);
    assert.equal((await f.move({session_id:replacement})).status,403);
    assert.equal(await f.stock(),1);
    assert.equal((await f.record()).turn_number,0);
    assert.equal(f.turns().length,0);
});

test('login rotates the stream and releases the old encounter without replaying private turns',async t=>{
    const f = await encounter(t);
    env.world.activeRoomSseConnections.clear();
    const owner = await stream(t,session);
    const neighbor = await stream(t,other);
    await until(()=>env.world.activeRoomSseConnections.get(room)?.size===2);
    const [{secret}] = await query('SELECT secret FROM users WHERE player_id=?',[f.player_id]);
    assert.equal((await post('/user/login',{secret:''})).status,400);
    await query("CREATE TRIGGER reject_rotation BEFORE UPDATE ON users FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await post('/user/login',{secret})).status,500);
    } finally { await query('DROP TRIGGER reject_rotation'); }
    assert.equal((await f.record()).outcome,'ACTIVE');
    assert.equal((await f.ready()).status,200);
    await until(()=>owner.messages.some(([name])=>name==='battle:move-timer-started'));
    const login = await post('/user/login',{secret});
    assert.equal(login.status,200);
    assert.equal((await f.record()).outcome,'ABANDONED');
    assert.equal(f.spawn.state,'WORLD');
    await Promise.race([owner.done,delay(1500,null,{ref:false}).then(()=>assert.fail('Old login still connected'))]);
    assert.equal((await f.move()).status,401);
    const [{session_id}] = await query('SELECT session_id FROM users WHERE player_id=?',[f.player_id]);
    assert.notEqual(session_id,session);
    const current = await stream(t,session_id);
    assert.equal((await post('/session/battle-wild-morty',{session_id,wild_morty_id:f.spawn.wild_morty_id})).status,200);
    await until(()=>current.messages.some(([n])=>n==='battle:start'));
    await until(()=>neighbor.messages.some(([n,m])=>n==='room:wild-morty-state-changed' && m.state==='WORLD'));
    assert.equal(current.messages.filter(([n])=>n==='battle:start').length,1);
    assert.ok(!current.messages.some(([n])=>n==='battle:turn-result'));
    assert.ok(!neighbor.messages.some(([n])=>n.startsWith('battle:')));
    assert.equal(await f.stock(),1);
});

test('a delayed stream lookup cannot replace the new login after rotation',async t=>{
    const f = await encounter(t);
    const [{secret}] = await query('SELECT secret FROM users WHERE player_id=?',[f.player_id]);
    const execute = env.pool.execute.bind(env.pool);
    const gate = Promise.withResolvers();
    let pending = false;
    t.mock.method(env.pool,'execute',async (statement,values)=>{
        const rows = await execute(statement,values);
        if (statement.startsWith('SELECT * FROM users WHERE session_id = ?') && values[0]===session) {
            pending = true;
            await gate.promise;
        }
        return rows;
    });
    const token = require('jsonwebtoken').sign({session_id:session},'local-fixture');
    const controller = new AbortController();
    t.after(()=>controller.abort());
    const late = fetch(env.origin+'/sse?token='+encodeURIComponent(token),{signal:controller.signal});
    try {
        await until(()=>pending);
        assert.equal((await post('/user/login',{secret})).status,200);
        const [{session_id}] = await query('SELECT session_id FROM users WHERE player_id=?',[f.player_id]);
        await stream(t,session_id);
        gate.resolve();
        const response = await late;
        assert.equal(response.status,401);
        await response.body.cancel();
        assert.equal(env.world.activeSseConnections.get(f.player_id).sessionHex,session_id.replaceAll('-',''));
    } finally { gate.resolve(); }
});

test('a committed turn delayed across login never reaches the replacement stream',async t=>{
    const f = await encounter(t);
    const [{secret}] = await query('SELECT secret FROM users WHERE player_id=?',[f.player_id]);
    const wild = require('../lib/wild-encounter');
    const original = wild.move;
    let current;
    t.mock.method(wild,'move',async (...args)=>{
        const result = await original(...args);
        assert.equal((await post('/user/login',{secret})).status,200);
        const [{session_id}] = await query('SELECT session_id FROM users WHERE player_id=?',[f.player_id]);
        current = await stream(t,session_id);
        await until(()=>env.world.activeRoomSseConnections.get(room)?.has(env.world.activeSseConnections.get(f.player_id).sseSend));
        return result;
    });
    await f.roll(0);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.move()).status,200);
    await until(()=>current.messages.some(([name])=>name==='room:user-state-changed'));
    assert.ok(!current.messages.some(([name])=>name.startsWith('battle:')));
    assert.equal(await f.stock(),0);
    assert.equal((await f.record()).outcome,'CAUGHT');
});

async function markIdle() {
    await query('UPDATE users SET last_seen=NOW()-INTERVAL 61 SECOND WHERE session_id=?',[session]);
}

test('a ping between timeout discovery and removal preserves the room, position and active turn',async t=>{
    const f = await encounter(t);
    const position = {x:1,y:2};
    env.world.livePlayerPositions.set(f.player_id,position);
    await markIdle();
    const execute = env.pool.execute.bind(env.pool);
    let refreshed = false;
    t.mock.method(env.pool,'execute',async (sql,args)=>{
        const result = await execute(sql,args);
        if (!refreshed && sql.trimStart().startsWith('SELECT') && sql.includes('INTERVAL 60 SECOND')) {
            refreshed = true;
            assert.equal((await post('/session/ping-dynamic')).status,200);
        }
        return result;
    });
    await env.sweepSessions();
    assert.ok(refreshed);
    assert.equal((await f.record()).outcome,'ACTIVE');
    assert.deepEqual(await query('SELECT room_id FROM users WHERE session_id=?',[session]),[{room_id:room}]);
    assert.equal(env.world.livePlayerPositions.get(f.player_id),position);
    assert.equal((await f.move({type:'RUN'})).status,200);
    assert.equal(f.publicEvents.filter(([name])=>name==='room:user-removed').length,0);
});

test('idle cleanup waits for the party, rolls back failed eviction and allows a clean rejoin',async t=>{
    const f = await encounter(t);
    await markIdle();
    const release = require('../lib/evolution').reserveParty(f.player_id);
    assert.ok(release);
    const stillPlaying = async ()=>{
        assert.equal((await f.record()).outcome,'ACTIVE');
        assert.equal(f.spawn.state,'BATTLE');
        assert.equal(env.world.activeSseConnections.has(f.player_id),true);
        assert.deepEqual(await query('SELECT room_id FROM users WHERE session_id=?',[session]),[{room_id:room}]);
        assert.deepEqual(f.turns(),[]);
    };
    try {
        await env.sweepSessions();
        await stillPlaying();
    } finally { release(); }
    await query("CREATE TRIGGER fail_idle BEFORE UPDATE ON wild_encounters FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        await env.sweepSessions();
        await stillPlaying();
    } finally { await query('DROP TRIGGER fail_idle'); }
    await Promise.all([env.sweepSessions(),env.sweepSessions()]);
    assert.equal((await f.record()).outcome,'ABANDONED');
    assert.equal(f.spawn.state,'WORLD');
    assert.equal(env.world.activeSseConnections.has(f.player_id),false);
    assert.equal(f.turns().length,1);
    assert.equal(f.turns()[0].outcome,'ABANDONED');
    assert.equal(f.publicEvents.filter(([name])=>name==='room:user-removed').length,1);
    assert.deepEqual(await query('SELECT room_id,state FROM users WHERE session_id=?',[session]),[{room_id:'',state:null}]);
    assert.equal((await post('/session/join-room',{world_id:'1'})).status,200);
    env.world.activeSseConnections.set(f.player_id,()=>{});
    assert.equal((await f.start()).status,200);
    assert.equal((await f.move()).status,404);
    assert.equal(await f.stock(),1);
});

test('idle timeout closes the owner stream after abandonment and the neighbor sees one public departure',async t=>{
    const f = await encounter(t);
    env.world.activeRoomSseConnections.clear();
    const owner = await stream(t,session);
    const neighbor = await stream(t,other);
    await until(()=>env.world.activeRoomSseConnections.get(room)?.size===2);
    await markIdle();
    await env.sweepSessions();
    await until(()=>neighbor.messages.some(([name])=>name==='room:user-removed'));
    await owner.done;
    assert.deepEqual(owner.messages.filter(([n])=>n==='battle:turn-result'||n==='error')
        .map(([n,data])=>[n,data.outcome??data.error]),[['battle:turn-result','ABANDONED'],['error','session_expired']]);
    assert.deepEqual(neighbor.messages.filter(([n])=>n==='room:user-removed'),
        [['room:user-removed',{room_id:room,player_id:f.player_id}]]);
    assert.ok(!neighbor.messages.some(([n])=>n.startsWith('battle:')||n==='error'));
    assert.equal((await f.record()).outcome,'ABANDONED');
    assert.equal(await f.stock(),1);
});

test('a replacement login and battle survive an overlapping stale sweep',async t=>{
    const f = await encounter(t);
    const [{secret}] = await query('SELECT secret FROM users WHERE session_id=?',[session]);
    await markIdle();
    let replacement;
    const execute = env.pool.execute.bind(env.pool);
    t.mock.method(env.pool,'execute',async (sql,args)=>{
        const result = await execute(sql,args);
        if (!replacement && sql.trimStart().startsWith('SELECT') && sql.includes('INTERVAL 60 SECOND')) {
            assert.equal((await post('/user/login',{secret})).status,200);
            const [{session_id}] = await query('SELECT session_id FROM users WHERE player_id=?',[f.player_id]);
            replacement = await stream(t,session_id);
            assert.equal((await post('/session/battle-wild-morty',{session_id,wild_morty_id:f.spawn.wild_morty_id})).status,200);
        }
        return result;
    });
    await env.sweepSessions();
    assert.ok(replacement);
    await until(()=>replacement.messages.some(([n])=>n==='battle:start'));
    assert.equal((await f.record()).outcome,'ABANDONED');
    const [[,start]] = replacement.messages.filter(([n])=>n==='battle:start');
    assert.ok(env.battles.has(start.battle_id));
    assert.equal(f.spawn.state,'BATTLE');
    assert.ok(!replacement.messages.some(([n])=>n==='error'||n==='battle:turn-result'));
    const [[,login]] = replacement.messages.filter(([n])=>n==='session:start');
    assert.equal((await post('/session/battle/move',{session_id:login.session_id,battle_id:start.battle_id,
        type:'RUN',owned_morty_id:f.owned_morty_id})).status,200);
});

test('a ping delayed across login cannot refresh or notify the new session',async t=>{
    const f = await encounter(t);
    const [{secret}] = await query('SELECT secret FROM users WHERE session_id=?',[session]);
    const execute = env.pool.execute.bind(env.pool);
    let replacement;
    t.mock.method(env.pool,'execute',async (sql,args)=>{
        const result = await execute(sql,args);
        if (!replacement && sql.startsWith('SELECT player_id FROM users WHERE session_id')) {
            assert.equal((await post('/user/login',{secret})).status,200);
            const [{session_id}] = await query('SELECT session_id FROM users WHERE player_id=?',[f.player_id]);
            replacement = await stream(t,session_id);
            await query('UPDATE users SET last_seen=NOW()-INTERVAL 61 SECOND WHERE player_id=?',[f.player_id]);
        }
        return result;
    });
    assert.equal((await post('/session/ping-dynamic')).status,200);
    assert.ok(replacement);
    assert.deepEqual(await query('SELECT last_seen<NOW()-INTERVAL 60 SECOND AS idle FROM users WHERE player_id=?',
        [f.player_id]),[{idle:1}]);
    await replacement.close();
    assert.ok(!replacement.messages.some(([n])=>n==='session:keep-alive'));
});

test('inherited Flail spends its last AP at level 8 without a duplicate level 9 unlock',async t => {
    const flail = {attack_id:'AttackFlail',position:2,pp:1,pp_stat:require('../lib/attack-ap.json').AttackFlail};
    const f = await encounter(t,null,async player_id => {
        const inputs = growth.initial('MortyScruffy',()=>16);
        const target = randomUUID(), donor = randomUUID();
        for (const owned_morty_id of [target,donor]) {
            const [insert] = await env.pool.query('INSERT INTO owned_morties SET ?',{
                player_id,owned_morty_id,morty_id:'MortyScruffy',variant:'Normal',level:8,
                xp:728,xp_lower:512,xp_upper:729,hp:25,...growth.stats('MortyScruffy',8,inputs),
                evolution_points:owned_morty_id===target?2:0,attacks_array:JSON.stringify([flail])});
            await growth.record(env.pool,insert.insertId,player_id,'MortyScruffy',inputs);
        }
        assert.equal((await post('/session/deck/edit',{deck_id:1,owned_morty_ids:[target]})).status,200);
        assert.equal((await post('/session/deck/set-active',{deck_id:1})).status,200);
        const evolved = await post('/session/owned_morties/absorb',{
            owned_morty_id:target,absorb_owned_morty_ids:[donor]});
        assert.equal(evolved.status,200);
        const {owned_morty_id} = evolved.body.created;
        const edit = await post('/session/owned_morties/learn-attacks',{morty_labs:true,
            owned_morties:[{owned_morty_id,attack_ids:['AttackSlam',null,flail.attack_id,null]}]});
        assert.equal(edit.status,200);
        return owned_morty_id;
    });
    assert.equal(f.payload.player.active_owned_morty,f.owned_morty_id);
    const battle = env.battles.get(f.battle_id);
    // Stage a finishing hit in both copies of the active encounter.
    battle.opponent.owned_morties[0].hp = 1;
    await query('UPDATE wild_encounters SET current_json=? WHERE battle_id=?',
        [JSON.stringify(battle.opponent.owned_morties[0]),f.battle_id]);
    assert.equal((await f.ready()).status,200);
    const attack = {type:'ATTACK',move_id:flail.attack_id};
    assert.equal((await f.move(attack)).status,200);
    const win = f.turns()[0];
    assert.equal(win.outcome,'WIN');
    const reward = win.player_datas.player;
    assert.deepEqual(reward.attacks_to_learn,[]);
    const snapshot = reward.xp_datas[0].owned_morty_datas.at(-1);
    assert.equal(snapshot.morty_id,'MortyUnkempt');
    assert.equal(snapshot.level,9);
    assert.deepEqual(snapshot.owned_attacks[1],{...flail,pp:0});
    assert.equal((await f.move(attack)).status,404);
    const profile = await post('/session/player-details',{});
    assert.deepEqual(profile.body.owned_morties.find(m=>m.owned_morty_id===f.owned_morty_id),snapshot);
    const edit = attack_ids=>post('/session/owned_morties/learn-attacks',{morty_labs:true,
        owned_morties:[{owned_morty_id:f.owned_morty_id,attack_ids}]});
    assert.equal((await edit(['AttackSlam'])).status,200);
    const restored = await edit(['AttackSlam',flail.attack_id]);
    assert.equal(restored.status,200);
    assert.deepEqual(restored.body.owned_morties[0].owned_attacks[1],{...flail,position:1,pp:0});
    assert.ok(!JSON.stringify(f.publicEvents).includes(f.owned_morty_id));
});

test('currency refresh omits only the collection between wild turns and restores it after capture',async t=>{
    const f = await encounter(t);
    const details = fields=>post('/session/player-details',fields);
    const postBattle = ['currency','morties','attacks','decks','items','shiny_potion'];
    const refresh = async ()=>{
        const full = await details({});
        const {owned_morties,...expected} = full.body;
        assert.ok(owned_morties.length);
        const partial = await details({include:['currency']});
        assert.equal(Object.hasOwn(partial.body,'owned_morties'),false);
        assert.deepEqual(partial,{status:200,body:expected});
        return full;
    };
    const initial = await refresh();
    for (const include of [null,[],['Currency'],['currency','currency'],['unknown'],'currency',
        {0:'currency'},['currency','morties'],postBattle]) {
        assert.deepEqual(await details({include}),initial);
    }
    const neighbor = await details({include:['currency'],session_id:other});
    assert.equal(neighbor.status,200);
    assert.notEqual(neighbor.body.player_id,f.player_id);
    assert.equal(Object.hasOwn(neighbor.body,'owned_morties'),false);
    assert.equal((await details({include:['currency'],session_id:'missing'})).status,401);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.move({type:'ATTACK',move_id:'AttackOutburst'})).status,200);
    const before = await f.record();
    const current = await refresh();
    assert.equal(current.body.owned_morties[0].owned_attacks[0].pp,11);
    assert.deepEqual(await f.record(),before);
    assert.equal(f.turns().length,1);
    await f.roll(0);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.move()).status,200);
    assert.equal(f.turns().at(-1).outcome,'CAUGHT');
    const saved = await details({include:postBattle});
    assert.equal(saved.body.owned_morties.length,2);
    assert.equal(saved.body.owned_morties[0].owned_morty_id,f.owned_morty_id);
    assert.deepEqual(await refresh(),saved);
});

test('room join, peer announcement and refresh agree on active deck ownership, order and locks',async ()=>{
    assert.equal((await post('/user/register',{username:'Roster',player_avatar_ids:['AvatarRickDefault']})).status,200);
    const [{player_id,owned_morty_id:starter}] = await query('SELECT player_id,owned_morty_id FROM owned_morties');
    const peer = randomUUID(), transferred = randomUUID(), lead = randomUUID();
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await query("UPDATE users SET session_id=?,state='WORLD',active_deck_id=1",[session]);
    await query("INSERT INTO owned_morties(player_id,owned_morty_id,morty_id,hp,is_trading_locked) VALUES "+
        "(?,?,'MortyScruffy',15,'true'),(?,?,'MortyRabbit',18,'0')",[player_id,lead,peer,transferred]);
    await query('DELETE FROM decks');
    await query('INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,0,?),(?,1,?)',
        [player_id,JSON.stringify([starter]),player_id,JSON.stringify([lead,transferred,starter])]);
    const added = [];
    const listener = (name,data)=>{ if (name==='room:user-added') added.push(JSON.parse(data)); };
    env.world.activeSseConnections.set(peer,listener);
    env.world.activeRoomSseConnections.set(room,new Set([listener]));
    const roster = response=>{
        assert.equal(response.status,200);
        return response.body.users.find(u=>u.player_id===player_id).owned_morties;
    };
    const joined = roster(await post('/session/join-room',{world_id:'1'}));
    const refreshed = roster(await post('/session/room-details'));
    assert.equal(added.length,1);
    for (const members of [joined,added[0].owned_morties,refreshed]) {
        assert.deepEqual(members.map(m=>m.owned_morty_id),[lead,starter]);
        assert.deepEqual(members.map(m=>m.is_trading_locked),[true,false]);
    }
});

test('a resumed stream receives the immediate capture replacement before any room poll',async t=>{
    const f = await encounter(t);
    await f.roll(0);
    await f.ready();
    const gate = Promise.withResolvers();
    const execute = env.pool.execute.bind(env.pool);
    t.mock.method(env.pool,'execute',async (sql,args)=>{
        const result = await execute(sql,args);
        if (sql.startsWith('SELECT room_id FROM users WHERE player_id')) await gate.promise;
        return result;
    });
    try {
        const resumed = await stream(t,session);
        assert.equal((await f.move()).status,200);
        await until(()=>resumed.messages.some(([name])=>name==='battle:turn-result'));
        assert.equal((await f.record()).outcome,'CAUGHT');
        await until(()=>resumed.messages.some(([name])=>name==='room:wild-morty-added'));
        const changes = resumed.messages.filter(([name])=>/^room:wild-morty-(removed|added)$/.test(name));
        assert.deepEqual(changes.map(([name])=>name),['room:wild-morty-removed','room:wild-morty-added']);
        assert.equal(changes[0][1].wild_morty_id,f.spawn.wild_morty_id);
        assert.equal(changes[1][1].wild_morty_id,env.world.SpawnedMorties.get(room)[0].wild_morty_id);
    } finally { gate.resolve(); }
});

test('a room transfer during stream authentication supersedes the old room snapshot',async t=>{
    const f = await encounter(t);
    const [{secret}] = await query('SELECT secret FROM users WHERE player_id=?',[f.player_id]);
    await post('/user/login',{secret});
    const [{session_id}] = await query('SELECT session_id FROM users WHERE player_id=?',[f.player_id]);
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('new-room','2','1')");
    const gate = Promise.withResolvers(), sampled = Promise.withResolvers();
    let firstRead = true;
    const execute = env.pool.execute.bind(env.pool);
    t.mock.method(env.pool,'execute',async (sql,args)=>{
        const result = await execute(sql,args);
        if (sql.startsWith('SELECT * FROM users WHERE session_id') && firstRead) {
            firstRead = false;
            sampled.resolve();
            await gate.promise;
        }
        return result;
    });
    const pending = stream(t,session_id);
    try {
        await sampled.promise;
        assert.equal((await post('/session/join-room',{session_id,world_id:'2'})).status,200);
    } finally { gate.resolve(); }
    await pending;
    const conn = env.world.activeSseConnections.get(f.player_id);
    await until(()=>conn.roomId==='new-room');
    assert.ok(!env.world.activeRoomSseConnections.get(room)?.has(conn.sseSend));
});

test('wild readiness expires before the first turn and renews after a failed chip',async t=>{
    const timers = [];
    const schedule = globalThis.setTimeout;
    t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>{
        if (callback.name==='expireCampaignBattle' && delay>30000)
            timers.push({delay,fire:()=>callback(...args)});
        return schedule(callback,delay,...args);
    });
    const f = await encounter(t);
    assert.equal(timers.length,1);
    assert.ok(timers[0].delay<=180000 && timers[0].delay>179000);
    env.battles.get(f.battle_id).readyBy = Date.now()-1;
    await timers[0].fire();
    assert.equal(f.spawn.state,'WORLD');
    assert.equal((await f.record()).outcome,'ABANDONED');
    assert.equal(await f.stock(),1);
    assert.equal((await f.ready()).status,404);
    assert.equal((await f.start()).status,200);
    const [battle] = env.battles.values();
    const battle_id = battle.battle_id;
    await query('UPDATE wild_encounters SET next_roll=254 WHERE battle_id=?',[battle_id]);
    assert.equal((await f.ready({battle_id})).status,200);
    assert.equal(battle.readyBy,null);
    assert.equal((await f.move({battle_id})).status,200);
    assert.equal(timers.length,3);
    assert.equal(battle.deadline,null);
    assert.ok(battle.readyBy>Date.now());
    battle.readyBy = Date.now()-1;
    await timers[2].fire();
    await timers[2].fire();
    assert.equal(f.spawn.state,'WORLD');
    assert.equal(await f.stock(),0);
    assert.deepEqual(await query('SELECT outcome,turn_number FROM wild_encounters WHERE battle_id=?',[battle_id]),
        [{outcome:'ABANDONED',turn_number:1}]);
    assert.deepEqual(f.turns().map(frame=>frame.outcome),['ABANDONED','CONTINUE','ABANDONED']);
});

test('full storage preserves a ready capture through a paid expansion and duplicate retry',async t=>{
    const f = await encounter(t);
    await query('UPDATE users SET morty_slots=1,coupons=5 WHERE player_id=?',[f.player_id]);
    await f.roll(0);
    await f.ready();
    const {deadline} = env.battles.get(f.battle_id);
    assert.equal((await f.move()).status,409);
    assert.equal(await f.stock(),1);
    assert.equal(f.turns().length,0);
    assert.equal((await f.record()).turn_number,0);
    const upgrade = await post('/session/morty/slots/buy');
    assert.deepEqual(upgrade.body,{morty_slots:101,coupons:0});
    assert.equal(env.battles.get(f.battle_id).deadline,deadline);
    const replies = await Promise.all([f.move(),f.move()]);
    assert.equal(replies.filter(r=>r.status===200).length,1);
    assert.equal(await f.stock(),0);
    assert.deepEqual(f.turns().map(frame=>frame.outcome),['CAUGHT']);
    const saved = (await post('/session/player-details')).body;
    assert.deepEqual([saved.morty_slots,saved.coupons,saved.owned_morties.length],[101,0,2]);
});

// Delay only the first authentication result. The next requests use the real pool.
async function holdBattleLookup(t,action,run) {
    const execute = env.pool.execute.bind(env.pool);
    const pending = Promise.withResolvers(), resume = Promise.withResolvers();
    let armed = true;
    t.mock.method(env.pool,'execute',async (sql,args)=>{
        const result = await execute(sql,args);
        if (armed && sql.startsWith('SELECT player_id,') && sql.includes('FROM users WHERE session_id = ?')) {
            armed = false;
            pending.resolve();
            await resume.promise;
        }
        return result;
    });
    const delayed = action();
    try {
        await Promise.race([pending.promise,delayed.then(()=>assert.fail('Expected delayed lookup'))]);
        await run();
    } finally { resume.resolve(); }
    return delayed;
}

test('a delayed duplicate chip cannot spend the next ready turn',async t=>{
    const f = await encounter(t);
    await query("UPDATE owned_items SET quantity=2 WHERE item_id='ItemMortyChip'");
    await f.roll(254);
    await f.ready();
    const delayed = await holdBattleLookup(t,()=>f.move(),async ()=>{
        assert.equal((await f.move()).status,200);
        await f.roll(0);
        assert.equal((await f.ready()).status,200);
    });
    assert.equal(delayed.status,409);
    assert.equal(await f.stock(),1);
    assert.equal((await f.record()).turn_number,1);
    assert.deepEqual(f.turns().map(e=>e.outcome),['CONTINUE']);
    assert.equal((await f.move()).status,200);
    assert.equal(await f.stock(),0);
    assert.deepEqual(f.turns().map(e=>e.outcome),['CONTINUE','CAUGHT']);
});

test('delayed READY cannot start the next decision window',async t=>{
    const f = await encounter(t);
    await f.roll(254);
    const delayed = await holdBattleLookup(t,()=>f.ready(),async ()=>{
        assert.equal((await f.ready()).status,200);
        assert.equal((await f.move()).status,200);
    });
    assert.equal(delayed.status,409);
    const battle = env.battles.get(f.battle_id);
    assert.equal(battle.deadline,null);
    assert.ok(battle.readyBy>Date.now());
    assert.equal((await f.ready()).status,200);
});

test('an early chip delayed until READY stays rejected',async t=>{
    const f = await encounter(t);
    await f.roll(0);
    const delayed = await holdBattleLookup(t,()=>f.move(),async ()=>{
        assert.equal((await f.ready()).status,200);
    });
    assert.equal(delayed.status,409);
    assert.equal(await f.stock(),1);
    assert.equal((await f.record()).turn_number,0);
    assert.equal((await f.move()).status,200);
});

test('captured Egg versus Egg reaches Struggle on both sides, persists recoil and heals real slots',async t=>{
    const f = await encounter(t,null,null,'MortyEgg');
    await f.roll(0);
    await f.ready();
    assert.equal((await f.move()).status,200);
    const egg = f.turns()[0].player_datas.player.rewards[0].owned_morty;
    const {owned_morty_id} = egg;
    assert.deepEqual(egg.owned_attacks,[{attack_id:'AttackHarden',position:0,pp:15,pp_stat:15}]);
    assert.equal((await post('/session/deck/edit',{deck_id:1,owned_morty_ids:[owned_morty_id]})).status,200);
    const wild_morty_id = randomUUID();
    env.world.SpawnedMorties.set(room,[{wild_morty_id,state:'WORLD',morty_id:'MortyEgg',placement:[1,2]}]);
    const owner = await stream(t,session);
    assert.equal((await post('/session/battle-wild-morty',{wild_morty_id})).status,200);
    await until(()=>owner.messages.some(([name])=>name==='battle:start'));
    const {battle_id} = owner.messages.find(([name])=>name==='battle:start')[1];
    const attack = move_id=>post('/session/battle/move',{battle_id,type:'ATTACK',owned_morty_id,move_id});
    const turns = ()=>owner.messages.filter(([name])=>name==='battle:turn-result').map(([,data])=>data);
    for (let i=0;i<15;i++) {
        assert.equal((await f.ready({battle_id})).status,200);
        if (i===14) assert.equal((await attack('AttackStruggle')).status,409);
        assert.equal((await attack('AttackHarden')).status,200);
    }
    await until(()=>turns().length===15);
    for (const [i,turn] of turns().entries()) {
        assert.equal(turn.outcome,'CONTINUE');
        assert.deepEqual(turn.turn_datas.map(a=>a.attacker_morty_datas[0].owned_attacks[0].pp),[14-i,14-i]);
    }
    assert.equal((await f.ready({battle_id})).status,200);
    assert.equal((await attack('AttackHarden')).status,409);
    assert.equal((await attack('AttackStruggle')).status,200);
    await until(()=>turns().length===16);
    const actions = turns().at(-1).turn_datas;
    assert.deepEqual(actions.map(a=>a.attack_id),['AttackStruggle','AttackStruggle']);
    for (const a of actions) {
        assert.deepEqual(a.attacker_morty_datas,[]);
        assert.deepEqual(a.effect_datas.map(e=>e.to_self),[false,true]);
        assert.ok(a.effect_datas.every(e=>e.damage>0));
    }
    const [saved] = await query('SELECT hp,attacks_array FROM owned_morties WHERE owned_morty_id=?',[owned_morty_id]);
    const recoil = actions.find(a=>a.attacker_player_id===f.player_id).effect_datas[1].damage;
    const hit = actions.find(a=>a.defender_player_id===f.player_id).effect_datas[0].damage;
    assert.equal(saved.hp,egg.hp-recoil-hit);
    assert.deepEqual(JSON.parse(saved.attacks_array),[{...egg.owned_attacks[0],pp:0}]);
    for (let i=0;i<egg.hp_stat && turns().at(-1).outcome==='CONTINUE';i++) {
        const prior = turns().length;
        assert.equal((await f.ready({battle_id})).status,200);
        assert.equal((await attack('AttackStruggle')).status,200);
        await until(()=>turns().length===prior+1);
    }
    const {outcome} = turns().at(-1);
    assert.ok(['WIN','LOSE'].includes(outcome));
    assert.equal((await attack('AttackStruggle')).status,404);
    assert.deepEqual(await query('SELECT outcome,turn_number FROM wild_encounters WHERE battle_id=?',[battle_id]),
        [{outcome,turn_number:turns().length}]);
    const awards = await query('SELECT * FROM wild_xp_awards WHERE battle_id=?',[battle_id]);
    assert.equal(awards.length,Number(outcome==='WIN'));
    assert.equal((await post('/session/heal')).status,200);
    const after = (await post('/session/player-details')).body.owned_morties.find(m=>m.owned_morty_id===owned_morty_id);
    assert.equal(after.hp,egg.hp_stat);
    assert.deepEqual(after.owned_attacks,egg.owned_attacks);
});

test('capture reaching the deadline after writes rolls back before abandonment',async t=>{
    const f = await encounter(t);
    await f.roll(0);
    assert.equal((await f.ready()).status,200);
    const battle = env.battles.get(f.battle_id);
    const stock = await f.stock();
    const challenges = require('../lib/challenges');
    const commit = challenges.commit;
    let staged;
    t.mock.method(challenges,'commit',async (db,...args)=>{
        const [[row]] = await db.execute('SELECT outcome FROM wild_encounters WHERE battle_id=?',[f.battle_id]);
        staged = row.outcome;
        battle.deadline = Date.now();
        return commit(db,...args);
    },{times:1});
    const reply = await f.move();
    assert.equal(staged,'CAUGHT');
    assert.equal(reply.status,409);
    assert.equal(await f.stock(),stock);
    assert.equal((await query('SELECT * FROM owned_morties')).length,1);
    assert.equal((await query('SELECT * FROM morty_growth')).length,1);
    const record = await f.record();
    assert.equal(record.outcome,'ABANDONED');
    assert.equal(record.turn_number,0);
    assert.equal(f.spawn.state,'WORLD');
    assert.deepEqual(f.turns().map(turn=>turn.outcome),['ABANDONED']);
    assert.equal(env.battles.has(f.battle_id),false);
    assert.equal((await f.move()).status,404);
    assert.equal(await f.stock(),stock);
});

test('wild battle reads a double-encoded active deck without rewriting the save',async t=>{
    let raw;
    const f = await encounter(t,null,async player=>{
        const [{owned_morty_id}] = await query('SELECT owned_morty_id FROM owned_morties WHERE player_id=?',[player]);
        raw = JSON.stringify(JSON.stringify([owned_morty_id]));
        await query('UPDATE decks SET owned_morty_ids=? WHERE player_id=?',[raw,player]);
        return owned_morty_id;
    });
    assert.equal(f.payload.player.active_owned_morty,f.owned_morty_id);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.move({type:'RUN'})).status,200);
    assert.equal(f.turns()[0].outcome,'RUN');
    assert.deepEqual(await query('SELECT owned_morty_ids FROM decks WHERE player_id=?',[f.player_id]),[{owned_morty_ids:raw}]);
});

test('Meeseeks clears wild paralysis on knockout and a duplicate cannot spend another box',async t=>{
    const f = await encounter(t,'AttackFamilyTree');
    await query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',2)",[f.player_id]);
    await f.ready();
    assert.equal((await f.move({type:'ATTACK',move_id:'AttackFamilyTree'})).status,200);
    const enemy = (await f.record()).current_json;
    assert.equal(enemy.is_paralysed,true);
    await f.ready();
    const use = ()=>f.move({move_id:'ItemMrMeeseek'});
    assert.equal((await use()).status,200);
    assert.equal((await use()).status,404);
    const turn = f.turns()[1];
    assert.equal(turn.outcome,'WIN');
    assert.deepEqual(turn.turn_datas.map(a=>a.type),['ITEM']);
    assert.equal(turn.turn_datas[0].effect_value,enemy.hp);
    assert.deepEqual(turn.turn_datas[0].defender_morty_datas,[{owned_morty_id:combat.model,hp:0,
        is_poisoned:false,is_paralysed:false}]);
    assert.deepEqual((await f.record()).current_json,{...enemy,hp:0,is_paralysed:false,is_poisoned:false});
    assert.deepEqual(await query("SELECT quantity FROM owned_items WHERE item_id='ItemMrMeeseek'"),[{quantity:1}]);
});

async function legacyEncounter(t,slots) {
    return encounter(t,null,async player=>{
        const [lead]=await query('SELECT id,owned_morty_id FROM owned_morties WHERE player_id=?',[player]);
        await query('DELETE FROM morty_growth WHERE owned_row_id=?',[lead.id]);
        await query('DELETE FROM trainer_growth WHERE player_id=?',[player]);
        await query('UPDATE owned_morties SET attacks_array=? WHERE id=?',[JSON.stringify(slots),lead.id]);
        return lead.owned_morty_id;
    });
}

for (const position of [2,undefined]) test('legacy wild lead spends AP before capture with slot '+position,async t=>{
    const f=await legacyEncounter(t,[{attack_id:'AttackOutburst',position,pp:2,pp_stat:2}]);
    const initial=f.payload.player.owned_morties[0];
    await f.ready();
    assert.equal((await f.move({type:'ATTACK',move_id:'AttackOutburst'})).status,200);
    await f.roll(0);
    await f.ready();
    assert.equal((await f.move()).status,200);
    assert.equal(f.turns().at(-1).outcome,'CAUGHT');
    assert.equal((await f.move()).status,404);
    const {body}=await post('/session/player-details',{});
    const lead=body.owned_morties.find(m=>m.owned_morty_id===f.owned_morty_id);
    assert.deepEqual(lead.owned_attacks,[{attack_id:'AttackOutburst',position:position??0,pp:1,pp_stat:12}]);
    assert.ok(lead.hp<initial.hp);
    assert.equal(lead.xp,initial.xp);
    assert.equal(body.owned_morties.length,2);
    assert.equal(await f.stock(),0);
    const receipts=await query('SELECT m.owned_morty_id FROM owned_morties m JOIN morty_growth g '+
        'ON g.owned_row_id=m.id WHERE m.player_id=?',[f.player_id]);
    assert.deepEqual(receipts,[{owned_morty_id:f.turns().at(-1).player_datas.player.rewards[0].owned_morty.owned_morty_id}]);
});

for (const [name,slots] of [
    ['duplicate positions',[{attack_id:'AttackOutburst',position:1,pp:1},{attack_id:'AttackFlail',position:1,pp:2}]],
    ['duplicate attacks',[{attack_id:'AttackOutburst',position:0,pp:1},{attack_id:'AttackOutburst',position:1,pp:2}]],
    ['excess AP',[{attack_id:'AttackOutburst',position:0,pp:13}]],
    ['fractional AP',[{attack_id:'AttackOutburst',position:0,pp:1.5}]]
]) test('legacy wild attack preserves a save with '+name+' and permits retreat',async t=>{
    const f=await legacyEncounter(t,slots);
    const before=await query('SELECT hp,attacks_array FROM owned_morties');
    const enemy=(await f.record()).current_json;
    await f.ready();
    assert.equal((await f.move({type:'ATTACK',move_id:'AttackOutburst'})).status,409);
    assert.deepEqual(await query('SELECT hp,attacks_array FROM owned_morties'),before);
    assert.deepEqual((await f.record()).current_json,enemy);
    assert.deepEqual(f.turns(),[]);
    assert.equal((await f.move({type:'RUN'})).status,200);
});

test('wild defeat after a missed chip retries recovery without double charging',async t=>{
    const f=await encounter(t,null,async player=>{
        const [lead]=await query('SELECT owned_morty_id FROM owned_morties WHERE player_id=?',[player]);
        await query('UPDATE owned_morties SET hp=1');
        return lead.owned_morty_id;
    });
    await query("UPDATE owned_items SET quantity=2 WHERE item_id='ItemMortyChip'");
    await f.roll(86);
    assert.equal((await f.ready()).status,200);
    await query("CREATE TRIGGER reject_wild_heal BEFORE UPDATE ON owned_morties FOR EACH ROW BEGIN IF OLD.hp=0 AND NEW.hp>0 THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try {
        assert.equal((await f.move()).status,500);
        assert.equal(await f.stock(),2);
        assert.equal((await f.record()).turn_number,0);
        assert.equal(f.turns().length,0);
        assert.deepEqual(await query('SELECT hp FROM owned_morties'),[{hp:1}]);
    } finally {
        await query('DROP TRIGGER reject_wild_heal');
    }
    assert.equal((await f.move()).status,200);
    assert.equal((await f.move()).status,404);
    assert.equal(await f.stock(),1);
    assert.equal(f.turns().length,1);
    const [turn]=f.turns();
    assert.equal(turn.outcome,'LOSE');
    assert.equal(turn.turn_datas[0].success,false);
    assert.equal(turn.turn_datas[1].effect_datas[0].defender_morty_datas[0].hp,0);
    assert.equal(f.spawn.state,'WORLD');
    assert.deepEqual(await query('SELECT hp FROM owned_morties'),[{hp:21}]);
    assert.deepEqual(await query('SELECT * FROM wild_xp_awards'),[]);
});

test('losing then catching the same wild spawn keeps the two battle receipts separate',async t=>{
    const f=await encounter(t,null,async player=>{
        const [lead]=await query('SELECT owned_morty_id FROM owned_morties WHERE player_id=?',[player]);
        await query('UPDATE owned_morties SET hp=1');
        return lead.owned_morty_id;
    },'MortyFawn');
    await query("UPDATE owned_items SET quantity=3 WHERE item_id='ItemMortyChip'");
    await f.roll(86);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.move()).status,200);
    const loss=await f.record();
    assert.equal(loss.outcome,'LOSE');
    assert.equal(loss.captured_row_id,null);
    assert.equal((await f.start()).status,200);
    const [again]=await query("SELECT battle_id FROM wild_encounters WHERE outcome='ACTIVE'");
    const {battle_id}=again;
    assert.notEqual(battle_id,f.battle_id);
    for (const roll of [86,85]) {
        await query('UPDATE wild_encounters SET next_roll=? WHERE battle_id=?',[roll,battle_id]);
        assert.equal((await f.ready(again)).status,200);
        assert.equal((await f.move()).status,404);
        assert.equal((await f.move(again)).status,200);
    }
    assert.equal(await f.stock(),0);
    assert.deepEqual(f.turns().map(turn=>turn.outcome),['LOSE','CONTINUE','CAUGHT']);
    assert.deepEqual(await f.record(),loss);
    const [caught]=await query('SELECT * FROM wild_encounters WHERE battle_id=?',[battle_id]);
    assert.equal(caught.spawn_id,loss.spawn_id);
    assert.equal(caught.outcome,'CAUGHT');
    const [saved]=await query("SELECT * FROM owned_morties WHERE morty_id='MortyFawn'");
    assert.equal(saved.id,caught.captured_row_id);
    assert.deepEqual(await growth.read(env.pool,saved),caught.growth_json);
    assert.deepEqual(JSON.parse(saved.attacks_array),caught.current_json.owned_attacks);
    assert.deepEqual(await query('SELECT * FROM wild_xp_awards'),[]);
    assert.equal(f.publicEvents.filter(([name])=>name==='room:wild-morty-removed').length,1);
});

test('wild knockout before attacking restores legacy AP at the Healing Center',async t=>{
    const slots=[{attack_id:'AttackOutburst',position:2,pp:2,pp_stat:2}];
    const f=await encounter(t,null,async player=>{
        const [lead]=await query('SELECT id,owned_morty_id FROM owned_morties WHERE player_id=?',[player]);
        await query('DELETE FROM morty_growth WHERE owned_row_id=?',[lead.id]);
        await query('UPDATE owned_morties SET speed_stat=1,hp=1,attacks_array=? WHERE id=?',[JSON.stringify(slots),lead.id]);
        return lead.owned_morty_id;
    });
    await f.ready();
    assert.equal((await f.move({type:'ATTACK',move_id:'AttackOutburst'})).status,200);
    assert.equal(f.turns()[0].outcome,'LOSE');
    assert.equal(f.turns()[0].turn_datas.length,1);
    const [saved]=await query('SELECT hp,hp_stat,attacks_array FROM owned_morties');
    assert.equal(saved.hp,saved.hp_stat);
    assert.deepEqual(JSON.parse(saved.attacks_array),[{...slots[0],pp:12,pp_stat:12}]);
});

test('an older trainer can win with a new catch and keep both progression systems on reload',async t=>{
    const f=await legacyEncounter(t,[{attack_id:'AttackOutburst',position:0,pp:2,pp_stat:12}]);
    await f.roll(0);
    await f.ready();
    assert.equal((await f.move()).status,200);
    const caught=f.turns()[0].player_datas.player.rewards[0].owned_morty;
    const {owned_morty_id}=caught;
    const [slot]=caught.owned_attacks;
    assert.equal((await post('/session/deck/edit',{deck_id:1,owned_morty_ids:[owned_morty_id]})).status,200);
    const bot_id=randomUUID();
    env.world.livePlayerPositions.set(f.player_id,{roomId:room,x:2,y:2});
    env.world.SpawnedBots.set(room,[{bot_id,level:5,state:'WORLD',username:'Bot',
        player_avatar_id:'AvatarRickDefault',placement:[2,2],owned_morties:[
            {owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:15}
        ]}]);
    assert.equal((await post('/session/battle-bot',{bot_id})).status,200);
    const [battle_id]=env.battles.keys();
    assert.equal((await f.ready({battle_id})).status,200);
    const hit=()=>f.move({battle_id,type:'ATTACK',move_id:slot.attack_id,owned_morty_id});
    const fighter=async()=>(await query('SELECT * FROM owned_morties WHERE owned_morty_id=?',[owned_morty_id]))[0];
    const before=await fighter();
    const inputs=await growth.read(env.pool,before);
    await query("CREATE TRIGGER fail_caught BEFORE INSERT ON bot_xp_awards FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await hit()).status,500);
        assert.deepEqual(await fighter(),before);
        assert.deepEqual(await growth.read(env.pool,before),inputs);
        assert.equal((await query('SELECT xp FROM users WHERE player_id=?',[f.player_id]))[0].xp,0);
        assert.equal(f.turns().length,1);
    } finally { await query('DROP TRIGGER fail_caught'); }
    assert.equal((await hit()).status,200);
    assert.equal((await hit()).status,404);
    const result=f.turns().at(-1).player_datas.player;
    const {body}=await post('/session/player-details',{});
    const saved=body.owned_morties.find(m=>m.owned_morty_id===owned_morty_id);
    assert.deepEqual(saved,result.xp_datas[0].owned_morty_datas.at(-1));
    assert.equal(saved.xp,caught.xp+53);
    assert.equal(saved.variant,'Shiny');
    assert.equal(saved.owned_attacks[0].pp,slot.pp-1);
    const after=await growth.read(env.pool,await fighter());
    assert.deepEqual(after.ivs,inputs.ivs);
    assert.equal(after.evs.hp,inputs.evs.hp+45);
    assert.equal(body.xp,68);
    assert.equal(result.player_xp_datas.xp_earned,68);
    assert.deepEqual(await query('SELECT * FROM trainer_growth WHERE player_id=?',[f.player_id]),[]);
    assert.deepEqual(await query('SELECT xp_earned,trainer_xp FROM bot_xp_awards WHERE battle_id=?',[battle_id]),
        [{xp_earned:53,trainer_xp:68}]);
});

test('failed private timer leaves the original ready window available to the same session',async t=>{
    const f = await encounter(t);
    const battle = env.battles.get(f.battle_id);
    const {readyBy,timeoutId} = battle;
    const streams = env.world.activeSseConnections;
    const count = f.publicEvents.length;
    const foreign = [];
    for (const stream of [()=>false,{sessionHex:'other',sseSend:name=>foreign.push(name)}]) {
        streams.set(f.player_id,stream);
        assert.equal((await f.ready()).status,409);
        assert.equal(battle.readyBy,readyBy);
        assert.equal(battle.timeoutId,timeoutId);
        assert.equal(battle.deadline,null);
        assert.equal(f.publicEvents.length,count);
    }
    assert.deepEqual(foreign,[]);
    const current = await stream(t,session);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.ready()).status,409);
    await until(()=>current.messages.some(([name])=>name==='battle:move-timer-started'));
    assert.equal(current.messages.filter(([name])=>name==='battle:move-timer-started').length,1);
    assert.equal((await f.move({type:'RUN'})).status,200);
});

test('stream loss before capture commit rolls back the chip and the same turn can retry',async t=>{
    const f = await encounter(t);
    await f.roll(0);
    await f.ready();
    const before = await f.record();
    const battle = env.battles.get(f.battle_id);
    const deadline = battle.deadline;
    const challenges = require('../lib/challenges');
    const commit = challenges.commit;
    t.mock.method(challenges,'commit',async (db,user,actions,validate)=>{
        assert.equal(actions.BattleCatchPvWM,1);
        env.world.activeSseConnections.delete(f.player_id);
        return commit(db,user,actions,validate);
    },{times:1});
    assert.equal((await f.move()).status,409);
    assert.deepEqual(await f.record(),before);
    assert.equal(await f.stock(),1);
    assert.equal(battle.deadline,deadline);
    assert.equal(f.turns().length,0);
    const current = await stream(t,session);
    assert.equal((await f.move()).status,200);
    assert.equal((await f.move()).status,404);
    await until(()=>current.messages.some(([name])=>name==='battle:turn-result'));
    assert.deepEqual(current.messages.filter(([name])=>name==='battle:turn-result').map(([,data])=>data.outcome),['CAUGHT']);
    assert.equal(await f.stock(),0);
    assert.equal((await f.record()).turn_number,1);
});

for (const persisted of [false,true]) test('uncertain capture commit, persisted '+persisted,async t=>{
    const f = await encounter(t);
    await f.roll(0);
    assert.equal((await f.ready()).status,200);
    require('./commit-fault')(t,persisted);
    assert.equal((await f.move()).status,persisted?200:500);
    if (!persisted) {
        assert.equal(await f.stock(),1);
        assert.equal((await f.record()).turn_number,0);
        assert.deepEqual(f.turns(),[]);
        assert.equal((await f.move()).status,200);
    }
    assert.equal((await f.move()).status,404);
    assert.equal(await f.stock(),0);
    assert.equal(env.battles.size,0);
    assert.deepEqual(f.turns().map(r=>r.outcome),['CAUGHT']);
    assert.equal(f.publicEvents.filter(([name])=>name==='room:wild-morty-removed').length,1);
    const row = await f.record();
    assert.equal(row.turn_number,1);
    assert.equal(row.outcome,'CAUGHT');
    const [{owned_morty_id}] = await query('SELECT owned_morty_id FROM owned_morties WHERE id=?',[row.captured_row_id]);
    const reload = await post('/session/player-details',{});
    assert.deepEqual(reload.body.owned_morties.map(m=>m.owned_morty_id),[f.owned_morty_id,owned_morty_id]);
});

test('uncertain failed catch commit advances a live encounter exactly one turn',async t=>{
    const f = await encounter(t);
    await f.roll(254);
    assert.equal((await f.ready()).status,200);
    require('./commit-fault')(t,true);
    assert.equal((await f.move()).status,200);
    assert.deepEqual(f.turns().map(r=>r.outcome),['CONTINUE']);
    assert.equal((await f.move()).status,409);
    assert.equal((await f.record()).turn_number,1);
    assert.equal(await f.stock(),0);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.move({type:'RUN'})).status,200);
    assert.equal((await f.record()).turn_number,2);
    assert.equal(env.battles.size,0);
});

test('uncertain campaign capture with unavailable receipt retires the turn and leaves the saved catch intact',async t=>{
    const f = await encounter(t);
    await f.roll(0);
    await f.ready();
    require('./commit-fault')(t,true,env.pool);
    assert.equal((await f.move()).status,500);
    assert.equal((await f.move()).status,404);
    assert.equal(await f.stock(),0);
    assert.equal(env.battles.size,0);
    assert.equal((await f.record()).outcome,'CAUGHT');
    assert.equal((await post('/session/player-details',{})).body.owned_morties.length,2);
    assert.equal(f.publicEvents.filter(([name])=>name==='room:wild-morty-removed').length,1);
    assert.deepEqual(f.turns(),[]);
});

test('a dropped capture result after commit survives reconnect and rejects the stale move',async t=>{
    const f = await encounter(t);
    await f.roll(0);
    assert.equal((await f.ready()).status,200);
    const attempts = [];
    env.world.activeSseConnections.set(f.player_id,name=>{
        attempts.push(name);
        env.world.activeSseConnections.delete(f.player_id);
        return false;
    });
    assert.equal((await f.move()).status,200);
    assert.deepEqual(attempts,['battle:turn-result']);
    assert.equal(env.battles.size,0);
    const current = await stream(t,session);
    assert.equal((await f.move()).status,404);
    const row = await f.record();
    const [{owned_morty_id}] = await query('SELECT owned_morty_id FROM owned_morties WHERE id=?',[row.captured_row_id]);
    const profile = (await post('/session/player-details',{})).body;
    assert.deepEqual(profile.owned_morties.map(m=>m.owned_morty_id),[f.owned_morty_id,owned_morty_id]);
    assert.equal(await f.stock(),0);
    assert.equal(current.messages.some(([name])=>name==='battle:turn-result'),false);
});

test('verified fighter with a missing attack position cannot spend AP or a rock',async t=>{
    const raw=JSON.stringify([{attack_id:'AttackOutburst',pp:1,pp_stat:12}]);
    const f=await encounter(t,null,async player=>{
        const [lead]=await query('SELECT owned_morty_id FROM owned_morties WHERE player_id=?',[player]);
        await query('UPDATE owned_morties SET attacks_array=?',[raw]);
        await query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemPlutonicRock',1)",[player]);
        return lead.owned_morty_id;
    });
    await f.ready();
    assert.equal((await f.move({type:'ATTACK',move_id:'AttackOutburst'})).status,409);
    assert.equal((await f.move({type:'ITEM',move_id:'ItemPlutonicRock'})).status,409);
    assert.equal((await f.move({type:'RUN'})).status,200);
    assert.equal((await post('/session/use-item',{owned_morty_id:f.owned_morty_id,item_id:'ItemPlutonicRock'})).status,409);
    assert.deepEqual(await query("SELECT quantity FROM owned_items WHERE item_id='ItemPlutonicRock'"),[{quantity:1}]);
    assert.deepEqual(await query('SELECT attacks_array FROM owned_morties'),[{attacks_array:raw}]);
});

test('reserve validation preserves the wild capture roll, chip and current ready window',async t=>{
    let broken;
    const f=await encounter(t,null,async player=>{
        const [{owned_morty_id}]=await query('SELECT owned_morty_id FROM owned_morties');
        ({broken}=await require('./event-reserves')(query,player,owned_morty_id));
        return owned_morty_id;
    });
    await f.roll(0);
    await f.ready();
    const before=await f.record(), stock=await f.stock();
    assert.equal((await f.move({type:'SWITCH',move_id:broken})).status,409);
    assert.deepEqual(await f.record(),before);
    assert.equal(await f.stock(),stock);
    assert.deepEqual(f.turns(),[]);
    assert.equal((await f.move()).status,200);
    assert.equal(f.turns()[0].outcome,'CAUGHT');
    assert.equal(await f.stock(),stock-1);
    assert.equal((await f.move()).status,404);
    assert.equal((await query('SELECT * FROM morty_growth')).length,2);
});

test('campaign party identity rejects identical public data from a replacement row',async t=>{
    const f=await encounter(t);
    assert.equal(Object.hasOwn(f.payload,'partyRows'),false);
    await query('DELETE FROM morty_growth');
    await query('UPDATE owned_morties SET id=id+100 WHERE owned_morty_id=?',[f.owned_morty_id]);
    await query("DELETE FROM owned_items WHERE item_id='ItemMortyChip'");
    await query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMortyChip',1)",[f.player_id]);
    await f.roll(0);
    await f.ready();
    assert.equal((await f.move()).status,409);
    assert.equal(await f.stock(),1);
    assert.equal((await f.record()).turn_number,0);
    assert.deepEqual(f.turns(),[]);
    assert.equal((await f.move({type:'RUN'})).status,200);
    assert.equal(f.turns()[0].outcome,'RUN');
});

test('rejected wild attack times out privately and a rematch loads the changed reserve',async t=>{
    let reserve;
    const f=await encounter(t,null,async player_id=>{
        const [lead]=await query('SELECT owned_morty_id FROM owned_morties');
        const inputs=growth.initial('MortyBacterium',()=>8);
        const fighter=combat.generate('MortyBacterium','Normal',5,inputs);
        const {row}=await require('../lib/store-morty')(env.pool,{player_id},fighter,inputs);
        reserve=row.owned_morty_id;
        await query('UPDATE decks SET owned_morty_ids=? WHERE player_id=?',
            [JSON.stringify([lead.owned_morty_id,reserve]),player_id]);
        return lead.owned_morty_id;
    });
    env.world.activeRoomSseConnections.clear();
    const owner=await stream(t,session);
    const neighbor=await stream(t,other);
    const battle=env.battles.get(f.battle_id);
    const schedule=globalThis.setTimeout;
    let expire;
    t.mock.method(globalThis,'setTimeout',(callback,delay,...args)=>{
        if (callback.name==='expireCampaignBattle' && args[0]===battle) expire=()=>callback(...args);
        return schedule(callback,delay,...args);
    });
    assert.equal((await f.ready()).status,200);
    const {deadline,timeoutId}=battle;
    await query('UPDATE owned_morties SET hp=hp-1 WHERE owned_morty_id=?',[reserve]);
    const party=()=>query('SELECT owned_morty_id,hp,attacks_array FROM owned_morties ORDER BY id');
    const saved=await party();
    assert.equal((await f.move({type:'ATTACK',move_id:'AttackOutburst'})).status,409);
    assert.equal(battle.deadline,deadline);
    assert.equal(battle.timeoutId,timeoutId);
    assert.equal((await f.record()).outcome,'ACTIVE');
    battle.deadline=Date.now()-1;
    await expire();
    await expire();
    await until(()=>owner.messages.some(([n])=>n==='battle:turn-result') &&
        neighbor.messages.some(([n,m])=>n==='room:wild-morty-state-changed' && m.state==='WORLD'));
    assert.deepEqual(owner.messages.filter(([n])=>n==='battle:turn-result').map(([,m])=>[m.battle_id,m.outcome]),
        [[f.battle_id,'ABANDONED']]);
    assert.equal(neighbor.messages.some(([n])=>n.startsWith('battle:')),false);
    const record=await f.record();
    assert.deepEqual([record.outcome,record.turn_number],['ABANDONED',0]);
    assert.deepEqual(await party(),saved);
    assert.equal((await f.start()).status,200);
    await until(()=>owner.messages.some(([n])=>n==='battle:start'));
    const [,rematch]=owner.messages.find(([n])=>n==='battle:start');
    assert.notEqual(rematch.battle_id,f.battle_id);
    assert.equal(rematch.player.owned_morties.find(m=>m.owned_morty_id===reserve).hp,
        saved.find(m=>m.owned_morty_id===reserve).hp);
    assert.equal((await f.move({battle_id:rematch.battle_id,type:'RUN'})).status,200);
});

test('changed party retreat releases the spawn and preserves the altered fighter',async t=>{
    const f=await encounter(t);
    await f.ready();
    await query('UPDATE owned_morties SET hp=1 WHERE owned_morty_id=?',[f.owned_morty_id]);
    assert.equal((await f.move({type:'ATTACK',move_id:'AttackOutburst'})).status,409);
    assert.equal((await f.move({type:'RUN'})).status,200);
    assert.equal(f.spawn.state,'WORLD');
    assert.deepEqual(f.turns().map(e=>e.outcome),['RUN']);
    assert.equal((await f.record()).outcome,'RUN');
    assert.deepEqual(await query('SELECT hp FROM owned_morties'),[{hp:1}]);
});

test('Shiny Potion generated eligibility is public but the battle boost is private',async t=>{
    const runtime = require('../lib/runtime');
    runtime.potionFixture = true;
    process.env.PM_NODE_SHINY_POTION='fixtures-v1';
    t.after(()=>{delete runtime.potionFixture; delete process.env.PM_NODE_SHINY_POTION;});
    let seed=42;
    t.mock.method(Math,'random',()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296));
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    const events=[];
    for (const [username,session_id] of [['PotionOwner',session],['PotionPeer',other]]) {
        assert.equal((await post('/user/register',{username,player_avatar_ids:['AvatarRickDefault']})).status,200);
        await query('UPDATE users SET session_id=? WHERE username=?',[session_id,username]);
        const [{player_id}]=await query('SELECT player_id FROM users WHERE session_id=?',[session_id]);
        env.world.activeSseConnections.set(player_id,(name,data)=>events.push([session_id,name,JSON.parse(data)]));
        assert.equal((await post('/session/join-room',{session_id,world_id:'1'})).status,200);
    }
    await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemShinyPotion',1 FROM users WHERE session_id=?",[session]);
    assert.equal((await post('/session/use-shiny-potion')).status,200);
    const eligible=async session_id=>{
        const details=await post('/session/room-details',{session_id});
        const marked=details.body.wild_morties.filter(m=>m.shiny_if_potion);
        assert.equal(marked.length,1);
        assert.equal(marked[0].variant,'Normal');
        return marked[0].wild_morty_id;
    };
    const wild_morty_id=await eligible(session);
    for (const [session_id,expected] of [[session,'Shiny'],[other,'Normal']]) {
        assert.equal(await eligible(session_id),wild_morty_id);
        assert.equal((await post('/session/battle-wild-morty',{session_id,wild_morty_id})).status,200);
        const [recipient,,start]=events.filter(([,name])=>name==='battle:start').at(-1);
        assert.equal(recipient,session_id);
        assert.equal(start.opponent.owned_morties[0].variant,expected);
        assert.equal((await post('/session/battle/move',{session_id,battle_id:start.battle_id,
            owned_morty_id:start.player.active_owned_morty,type:'RUN'})).status,200);
    }
    assert.equal(events.filter(([,name])=>name==='battle:start').length,2);
});

test('Shiny Potion expiry follows the current stream once, stays private and rearms',async t=>{
    process.env.PM_NODE_SHINY_POTION='fixtures-v1';
    t.after(()=>{delete process.env.PM_NODE_SHINY_POTION;});
    const {stream,until}=require('./stream');
    const name='shiny-potion:shiny-potion-expired';
    const notices=live=>live.messages.filter(([event])=>event===name);
    for (const [session_id,username] of [[session,'Owner'],[other,'Neighbor']]) {
        assert.equal((await post('/user/register',{username,player_avatar_ids:['AvatarRickDefault']})).status,200);
        await query("UPDATE users SET session_id=?,state='WORLD' WHERE username=?",[session_id,username]);
    }
    await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemShinyPotion',2 FROM users WHERE session_id=?",[session]);
    const peer=await stream(env,t,other);
    const original=await stream(env,t,session);
    const use=()=>post('/session/use-shiny-potion',{});
    const expire=()=>query('UPDATE shiny_potions SET expires_at=UTC_TIMESTAMP(6)');
    assert.equal((await use()).body.quantity,1);
    const live=await stream(env,t,session);
    await until(()=>live.messages.some(([event])=>event==='session:start'));
    await expire();
    await until(()=>notices(live).length===1);
    assert.deepEqual(notices(live),[[name,{}]]);
    assert.equal((await post('/session/player-details',{})).body.play_shiny_potion,null);
    assert.equal((await use()).body.quantity,0);
    await expire();
    await until(()=>notices(live).length===2);
    const fresh=await stream(env,t,session);
    await new Promise(resolve=>setTimeout(resolve,1200));
    assert.equal(notices(live).length,2);
    for (const client of [original,fresh,peer]) assert.deepEqual(notices(client),[]);
});
