'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setupServer} = require('./fixture');
const growth = require('../lib/growth');
const env = setupServer({growth:true});
async function query(sql,args=[]) {
    return (await env.pool.execute(sql,args))[0];
}
async function post(path,body) {
    const res = await fetch(env.origin+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:res.status,body:await res.json()};
}
const tables = ['wild_xp_awards','morty_growth','owned_morties','users','owned_avatars','owned_items','decks','mortydex'];
beforeEach(async () => {
    env.world.activeSseConnections.clear();
    env.world.SpawnedMorties.clear();
    env.battles.clear();
    for (const name of tables) await query('DELETE FROM '+name);
});
const register = () => post('/user/register',{username:'Campaign',player_avatar_ids:['AvatarRickDefault']});
test('registration records hidden stats atomically and leaves the Android shape intact',async () => {
    const {status,body} = await register();
    assert.equal(status,200);
    const [starter] = body.owned_morties;
    assert.deepEqual([starter.level,starter.hp,starter.hp_stat,starter.attack_stat,starter.defence_stat,starter.speed_stat,
        starter.xp,starter.xp_lower,starter.xp_upper],[5,21,21,11,11,10,125,125,216]);
    assert.deepEqual(starter.owned_attacks,[{attack_id:'AttackOutburst',pp:12,pp_stat:12,position:0}]);
    assert.ok(!('ivs' in starter));
    const [row] = await query('SELECT * FROM morty_growth');
    assert.equal(row.owned_row_id,starter.id);
    assert.deepEqual(row.ivs,{hp:16,attack:16,defence:16,speed:16});
    assert.deepEqual(row.evs,{hp:0,attack:0,defence:0,speed:0});
});
test('a failed growth insert leaves no partial registration',async () => {
    await query("CREATE TRIGGER no_growth BEFORE INSERT ON morty_growth FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await register()).status,500);
        for (const table of tables) assert.deepEqual(await query('SELECT * FROM '+table),[]);
    } finally { await query('DROP TRIGGER no_growth'); }
});
test('campaign stat boundaries and multi-level snapshots',() => {
    const inputs = growth.initial('MortyDefault');
    for (const [effort,hp] of [[65535,358],[65536,360]]) {
        inputs.evs.hp = effort;
        assert.equal(growth.stats('MortyDefault',100,inputs).hp_stat,hp);
    }
    const draws = [0,8,16];
    assert.deepEqual(growth.initial('MortyScruffy',()=>draws.shift()).ivs,{attack:0,defence:8,speed:16,hp:8});
    const row = {morty_id:'MortyDefault',level:5,xp:125,xp_lower:125,xp_upper:216,hp:0,
        ...growth.stats('MortyDefault',5,inputs)};
    const result = growth.victory(row,inputs,{morty_id:'MortyDefault',level:100},true);
    assert.deepEqual(result.steps.map(m => [m.level,m.hp,m.xp]),[[6,0,216],[7,0,343],[8,0,512],[9,0,839]]);
    assert.deepEqual(result.unlocks.map(m => m.attack_id),['AttackCry','AttackFlail']);
    assert.equal(result.evs.hp,65536);
});
async function battleFixture() {
    assert.equal((await register()).status,200);
    const [row] = await query('SELECT * FROM owned_morties');
    const session_id = randomUUID(), battle_id = randomUUID(), room_id = 'test';
    const {player_id,owned_morty_id} = row;
    await query('UPDATE users SET session_id=?,room_id=?',[session_id,room_id]);
    await query('UPDATE owned_morties SET xp=200');
    const active = {...row,xp:200,hp:17,owned_attacks:JSON.parse(row.attacks_array)};
    const enemy = {owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:5,hp_stat:20};
    const battle = {battle_id,battle_type:'PvWM',room_id,state:'ACTIVE',
        player:{player_id,owned_morties:[active],active_owned_morty:owned_morty_id},
        opponent:{player_id:randomUUID(),owned_morties:[enemy]}};
    const events = [], foreign = [];
    env.world.activeSseConnections.set(player_id,(name,data)=>events.push([name,JSON.parse(data)]));
    env.world.activeSseConnections.set(randomUUID(),name=>foreign.push(name));
    const seed = () => {
        env.battles.set(battle_id,structuredClone(battle));
        env.world.SpawnedMorties.set(room_id,[{wild_morty_id:enemy.owned_morty_id}]);
    };
    seed();
    const move = () => post('/session/battle/move',{session_id,battle_id,type:'ATTACK',move_id:'AttackOutburst',owned_morty_id});
    return {events,foreign,move,seed,session_id,owned_morty_id};
}
test('one wild win persists EVs, HP and XP and delivers the unlock only to the winner',async () => {
    const {move,events,foreign,session_id,owned_morty_id} = await battleFixture();
    const responses = await Promise.all([move(),move()]);
    assert.equal(responses.filter(r=>r.status===200).length,1,JSON.stringify(responses));
    assert.deepEqual(foreign,[]);
    assert.equal(events.length,1);
    assert.equal(events[0][0],'battle:turn-result');
    const reward = events[0][1].player_datas.player;
    assert.equal(reward.xp_datas[0].xp_earned,35);
    assert.deepEqual(reward.attacks_to_learn,[{owned_morty_id,attacks_available:[{attack_id:'AttackCry'}]}]);
    const [snapshot] = reward.xp_datas[0].owned_morty_datas;
    assert.deepEqual([snapshot.level,snapshot.hp,snapshot.hp_stat,snapshot.xp,snapshot.xp_lower,snapshot.xp_upper],
        [6,19,23,235,216,343]);
    const reload = await post('/session/player-details',{session_id});
    assert.deepEqual(reload.body.owned_morties[0],snapshot);
    assert.equal((await query('SELECT * FROM wild_xp_awards')).length,1);
    assert.deepEqual((await query('SELECT evs FROM morty_growth'))[0].evs,{hp:45,attack:45,defence:45,speed:40});
    assert.equal((await move()).status,404);
});
test('late failure rolls back the award and leaves a retryable battle',async () => {
    const {move,events} = await battleFixture();
    await query("CREATE TRIGGER no_xp BEFORE UPDATE ON owned_morties FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await move()).status,500);
        assert.deepEqual(events,[]);
        assert.deepEqual(await query('SELECT * FROM wild_xp_awards'),[]);
        assert.equal((await query('SELECT evs FROM morty_growth'))[0].evs.hp,0);
    } finally { await query('DROP TRIGGER no_xp'); }
    assert.equal((await move()).status,200);
});

test('unverified rows keep their stats and earn no wild XP',async () => {
    const {move,events} = await battleFixture();
    await query('DELETE FROM morty_growth');
    const before = await query('SELECT * FROM owned_morties');
    assert.equal((await move()).status,200);
    assert.deepEqual(await query('SELECT * FROM owned_morties'),before);
    assert.equal(events[0][1].player_datas.player.xp_datas,undefined);
});
test('mismatched stats cannot consume a victory',async () => {
    const {move,events} = await battleFixture();
    await query('UPDATE owned_morties SET attack_stat=999');
    assert.equal((await move()).status,409);
    assert.deepEqual(events,[]);
    assert.deepEqual(await query('SELECT * FROM wild_xp_awards'),[]);
});
test('verified evolution changes bases, keeps the damage deficit and never revives',async () => {
    const {session_id,owned_morty_id} = await battleFixture();
    env.battles.clear();
    const [{player_id}] = await query('SELECT player_id FROM users');
    for (const hp of [17,0]) {
        const name = 'MortyScruffy';
        const inputs = growth.initial(name,()=>16);
        const target = randomUUID(), donor = randomUUID();
        for (const id of [target,donor]) {
            const [insert] = await env.pool.query('INSERT INTO owned_morties SET ?',{
                player_id,owned_morty_id:id,morty_id:name,variant:'Normal',level:5,xp:125,xp_lower:125,xp_upper:216,
                hp,...growth.stats(name,5,inputs),evolution_points:id===donor?0:2,attacks_array:'[]'});
            await growth.record(env.pool,insert.insertId,player_id,name,inputs);
        }
        const {status,body} = await post('/session/owned_morties/absorb',{session_id,owned_morty_id:target,
            absorb_owned_morty_ids:[donor]});
        assert.equal(status,200);
        assert.deepEqual([body.created.hp_stat,body.created.hp,body.created.attack_stat],[22,hp?18:0,11]);
        const [saved] = await query('SELECT * FROM owned_morties WHERE owned_morty_id=?',[body.created.owned_morty_id]);
        assert.deepEqual(await growth.read(env.pool,saved),inputs);
        assert.equal((await query('SELECT * FROM morty_growth')).length,hp?2:3);
        assert.notEqual(owned_morty_id,body.created.owned_morty_id);
    }
});
