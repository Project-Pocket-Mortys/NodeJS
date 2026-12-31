'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {openStream,until} = require('./stream');
const {setupServer} = require('./fixture');
const growth = require('../lib/growth');
const env = setupServer({growth:true,challenges:true});
async function query(sql,args=[]) {
    return (await env.pool.execute(sql,args))[0];
}
async function post(path,body) {
    const res = await fetch(env.origin+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:res.status,body:await res.json()};
}
const tables = ['wild_encounters','room_ids','trainer_growth','bot_xp_awards','wild_xp_awards','morty_growth','owned_morties','users','owned_avatars','owned_items','decks','mortydex'];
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
test('Android Blue Shirt victory keeps prior seed bonuses and missing HP at level 20',()=>{
    // Final turn on Android 2.41.0, after the lead took 26 damage.
    const row={morty_id:'MortyDefault',level:19,xp:7999,xp_lower:6859,xp_upper:8000,
        hp:26,hp_stat:52,attack_stat:38,defence_stat:38,speed_stat:32};
    const inputs={ivs:{hp:16,attack:16,defence:16,speed:16},
        evs:{hp:138,attack:136,defence:136,speed:140},bonuses:{attack:10,defence:10,speed:5}};
    const enemy={morty_id:'MortyBlueShirt',level:19};
    assert.equal(growth.earned(row.level,enemy,true),135);
    assert.deepEqual(growth.victory(row,inputs,enemy,true),{
        steps:[{level:20,xp:8134,xp_lower:8000,xp_upper:9261,hp:29,hp_stat:55,
            attack_stat:40,defence_stat:40,speed_stat:33}],
        evs:{hp:183,attack:181,defence:181,speed:185},unlocks:[]
    });
});
async function battleFixture() {
    assert.equal((await register()).status,200);
    const [row] = await query('SELECT * FROM owned_morties');
    const session_id = randomUUID(), battle_id = randomUUID(), room_id = 'test';
    const {player_id,owned_morty_id} = row;
    await query("UPDATE users SET session_id=?,room_id=?,state='WORLD'",[session_id,room_id]);
    await query('UPDATE owned_morties SET xp=200');
    const active = {...row,xp:200,hp:17,owned_attacks:JSON.parse(row.attacks_array)};
    const enemy = {owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:5,hp_stat:20};
    const battle = {battle_id,battle_type:'PvWM',room_id,player_id,state:'ACTIVE',
        meta:{player_id,room_id,wild_morty_id:enemy.owned_morty_id},
        player:{player_id,_meta:{session_id},owned_morties:[active],active_owned_morty:owned_morty_id},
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
        assert.equal((await persistedAttacks())[0].pp,12);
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

test('Spoon evolves into Fork and learns Poke at level eight instead of seven',async ()=>{
    const {session_id}=await battleFixture();
    env.battles.clear();
    await query("UPDATE users SET state='OCCUPIED'");
    const [user]=await query('SELECT player_id FROM users');
    const spoons=[];
    for (const draws of [[2,13,2],[15,11,2],[11,8,3],[6,10,11]]) {
        const genes=growth.initial('MortySpoon',()=>draws.shift());
        const member=require('../lib/wild-combat').generate('MortySpoon','Normal',6,genes);
        spoons.push(await require('../lib/store-morty')(env.pool,user,member,genes));
    }
    const [{row:target,id},...donors]=spoons;
    const result=await post('/session/owned_morties/absorb',{session_id,owned_morty_id:target.owned_morty_id,
        absorb_owned_morty_ids:donors.map(d=>d.row.owned_morty_id)});
    assert.equal(result.status,200);
    const fork=result.body.created;
    const {owned_morty_id}=fork;
    assert.notEqual(owned_morty_id,target.owned_morty_id);
    assert.deepEqual([fork.morty_id,fork.level,fork.xp,fork.hp,fork.attack_stat,fork.defence_stat,fork.speed_stat],
        ['MortyFork',6,216,23,12,13,12]);
    const [row]=await query('SELECT * FROM owned_morties WHERE id=?',[id]);
    assert.equal(row.owned_morty_id,owned_morty_id);
    const genes=await growth.read(env.pool,row);
    assert.deepEqual(genes.ivs,{hp:5,attack:2,defence:13,speed:2});
    assert.deepEqual(await query("SELECT species FROM morty_growth WHERE species IN ('MortySpoon','MortyFork')"),
        [{species:'MortyFork'}]);
    // Replay the recorded opponent order, with full healing between wins.
    const wins=['Rabbit','Rookie','Rookie','Rabbit','Scruffy','Strawberry','Rabbit'];
    const xp=[258,300,342,384,429,479,528];
    const learn=()=>post('/session/owned_morties/learn-attacks',{session_id,morty_labs:false,
        owned_morties:[{owned_morty_id,attack_ids:['AttackOutburst','AttackLick','AttackPoke']}]});
    for (const [i,name] of wins.entries()) {
        const last=i===6;
        row.hp=last?11:row.hp_stat;
        const win=growth.victory(row,genes,{morty_id:'Morty'+name,level:row.level},true);
        assert.deepEqual(win.unlocks,last?[{level:8,attack_id:'AttackPoke'}]:[]);
        const stats=win.steps.at(-1);
        assert.equal(stats.xp,xp[i]);
        Object.assign(row,stats);
        genes.evs=win.evs;
        if (i<5) continue;
        const attacks=JSON.parse(row.attacks_array);
        if (last) attacks[0].pp=8;
        await env.pool.query('UPDATE owned_morties SET ? WHERE id=?',[{...stats,attacks_array:JSON.stringify(attacks)},id]);
        await query('UPDATE morty_growth SET evs=? WHERE owned_row_id=?',[JSON.stringify(win.evs),id]);
        assert.equal((await learn()).status,last?200:409);
    }
    const profile=(await post('/session/player-details',{session_id})).body;
    const saved=profile.owned_morties.find(m=>m.owned_morty_id===owned_morty_id);
    assert.deepEqual([saved.level,saved.xp,saved.hp,saved.hp_stat,saved.attack_stat,saved.defence_stat,saved.speed_stat],
        [8,528,13,28,15,16,15]);
    assert.deepEqual(genes.evs,{hp:315,attack:299,defence:304,speed:298});
    assert.deepEqual(saved.owned_attacks.map(a=>[a.attack_id,a.pp]),[['AttackOutburst',8],['AttackLick',18],['AttackPoke',12]]);
});

test('Day Care preserves Pulsing Bacterium through two partial points and a final Normal donor',async t=>{
    const {session_id,events,foreign,owned_morty_id:starter}=await battleFixture();
    env.battles.clear();
    await query("UPDATE users SET state='OCCUPIED'");
    const [user]=await query('SELECT player_id FROM users');
    const draws=[11,3,3];
    const inputs=growth.initial('MortyBacterium',()=>draws.shift());
    async function add(variant='Normal'){
        const genes=variant==='Pulsing'?inputs:growth.initial('MortyBacterium',()=>16);
        const member=require('../lib/wild-combat').generate('MortyBacterium',variant,5,genes);
        return require('../lib/store-morty')(env.pool,user,member,genes);
    }
    const {row:target,id}=await add('Pulsing');
    const donor=async ()=>(await add()).row.owned_morty_id;
    const absorb=ids=>post('/session/owned_morties/absorb',{session_id,
        owned_morty_id:target.owned_morty_id,absorb_owned_morty_ids:ids});
    const first=[await donor(),await donor()];
    const partial=await absorb(first);
    assert.equal(partial.status,200);
    assert.deepEqual(partial.body.removed,first);
    assert.deepEqual(partial.body.modified,{owned_morty_id:target.owned_morty_id,evolution_points:2});
    const last=await donor();
    const result=await absorb([last]);
    assert.equal(result.status,200);
    const m=result.body.created;
    assert.deepEqual(result.body.removed,[last,target.owned_morty_id]);
    assert.notEqual(m.owned_morty_id,target.owned_morty_id);
    assert.deepEqual([m.morty_id,m.variant,m.level,m.xp,m.evolution_points,m.hp,m.hp_stat,
        m.attack_stat,m.defence_stat,m.speed_stat],['MortyLandFish','Pulsing',5,125,0,22,22,12,11,11]);
    assert.deepEqual(m.owned_attacks,JSON.parse(target.attacks_array));
    const [saved]=await query('SELECT * FROM owned_morties WHERE id=?',[id]);
    assert.equal(saved.owned_morty_id,m.owned_morty_id);
    assert.deepEqual(await growth.read(env.pool,saved),inputs);
    assert.deepEqual(await query("SELECT operation FROM collection_receipts WHERE operation='absorb'"),
        [{operation:'absorb'},{operation:'absorb'}]);

    // Fix Scruffy's IVs and battle rolls so exactly three Curls win.
    const initial=growth.initial;
    t.mock.method(growth,'initial',name=>initial(name,()=>8));
    t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('test','1','1')");
    const owned_morty_id=m.owned_morty_id;
    assert.equal((await post('/session/deck/edit',{session_id,deck_id:0,owned_morty_ids:[owned_morty_id,starter]})).status,200);
    await query("UPDATE users SET state='WORLD'");
    const wild_morty_id=randomUUID();
    env.world.SpawnedMorties.set('test',[{wild_morty_id,morty_id:'MortyScruffy',is_shiny:'Normal',placement:[1,1],state:'WORLD'}]);
    assert.equal((await post('/session/battle-wild-morty',{session_id,wild_morty_id})).status,200);
    const {battle_id}=events.find(([name])=>name==='battle:start')[1];
    const curl=()=>post('/session/battle/move',{session_id,battle_id,owned_morty_id,type:'ATTACK',move_id:'AttackCurl'});
    for(let i=0;i<3;i++) {
        assert.equal((await post('/session/battle/ready',{session_id,battle_id})).status,200);
        assert.equal((await curl()).status,200);
    }
    const reward=events.filter(([name])=>name==='battle:turn-result').at(-1)[1].player_datas.player;
    assert.equal(reward.xp_datas[0].xp_earned,32);
    const snapshot=reward.xp_datas[0].owned_morty_datas.at(-1);
    assert.deepEqual([snapshot.owned_morty_id,snapshot.xp,snapshot.xp_lower,snapshot.xp_upper],[owned_morty_id,157,125,216]);
    assert.deepEqual(snapshot.owned_attacks.map(a=>a.pp),[7,12]);
    assert.equal((await curl()).status,404);
    assert.deepEqual(await query('SELECT owned_row_id,xp_earned FROM wild_xp_awards'),[{owned_row_id:id,xp_earned:32}]);
    assert.deepEqual(await query('SELECT evs FROM morty_growth WHERE owned_row_id=?',[id]),[{evs:{hp:45,attack:35,defence:40,speed:40}}]);
    const reload=(await post('/session/player-details',{session_id})).body;
    assert.deepEqual(reload.owned_morties[0],snapshot);
    assert.equal(reload.xp,0);
    assert.ok(!foreign.includes('battle:turn-result'));
});

async function assign(kind,...ids) {
    const [{id:user_id,now}] = await query('SELECT id,UNIX_TIMESTAMP() AS now FROM users LIMIT 1');
    const ends_at = require('../lib/challenges').periods(now)[kind];
    for (const template_id of ids) {
        await env.pool.query('INSERT INTO challenge_assignments SET ?',{user_id,challenge_id:randomUUID(),
            is_daily:Number(kind==='daily'),ends_at,template_id,
            ...require('../lib/challenge-boards.json')[kind].templates[template_id]});
    }
}
// Daily and weekly assignments can share a tag but have different targets.
async function templateProgress() {
    const rows = await query('SELECT template_id,progress FROM challenge_assignments');
    return Object.fromEntries(rows.map(r=>[r.template_id,r.progress]));
}
async function credits() {
    const rows = await query('SELECT tag,progress FROM challenge_assignments WHERE progress>0');
    return Object.fromEntries(rows.map(r=>[r.tag,r.progress]));
}
async function botFixture(roster,prepare,{level=5,placement=[2,2],position=[2,2]}={}) {
    const {session_id,owned_morty_id,events,foreign} = await battleFixture();
    env.battles.clear();
    const [{player_id}] = await query('SELECT player_id FROM users');
    await query("INSERT INTO room_ids (room_id,world_id,zone_id) VALUES ('test','1','1')");
    await query("UPDATE users SET xp=80,streak=3");
    if (prepare) await prepare(session_id);
    const bot_id = randomUUID();
    env.world.livePlayerPositions.set(player_id,{roomId:'test',x:position[0],y:position[1]});
    env.world.SpawnedBots.set('test',[{bot_id,level,state:'WORLD',username:'Bot',player_avatar_id:'AvatarRickDefault',placement,owned_morties:roster ?? [
        {owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:20}
    ]}]);
    const start = await post('/session/battle-bot',{session_id,bot_id});
    assert.equal(start.status,200,JSON.stringify(start));
    const [name,startEvent] = events.shift();
    const {battle_id} = startEvent;
    assert.equal(name,'battle:start');
    if (process.env.PM_NODE_BOTS!=='campaign-v1') {
        assert.equal((await post('/session/battle/ready',{session_id,battle_id})).status,200);
        events.shift();
    }
    const move = (type='ATTACK') => post('/session/battle/move',{session_id,battle_id,type,owned_morty_id,move_id:'AttackOutburst'});
    return {move,events,foreign,session_id,battle_id,owned_morty_id,startEvent,bot_id};
}
test('bot start, rollback, retry and reload keep trainer and Morty progression together',async () => {
    const {move,events,foreign,session_id} = await botFixture();
    await assign('daily','ChallengeLevelMorty');
    await assign('weekly','ChallengePvPWin','ChallengePvPComplete50','ChallengeLevelPlayer');
    await query("CREATE TRIGGER no_bot BEFORE INSERT ON bot_xp_awards FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await move()).status,500);
        assert.equal((await query('SELECT xp FROM users'))[0].xp,80);
        assert.equal((await query('SELECT xp FROM owned_morties'))[0].xp,200);
        assert.deepEqual(events,[]);
        assert.equal((await persistedAttacks())[0].pp,12);
        assert.deepEqual(await credits(),{});
    } finally { await query('DROP TRIGGER no_bot'); }
    assert.equal((await move()).status,200);
    assert.equal((await move()).status,404);
    assert.deepEqual(foreign,[]);
    assert.equal(events.length,1);
    const reward = events[0][1].player_datas.player;
    assert.deepEqual(reward.player_xp_datas,{streak:3,streak_old:3,xp_earned:53,
        player_datas:[{level:2,xp:133,xp_lower:100,xp_upper:300}]});
    const {body} = await post('/session/player-details',{session_id});
    assert.deepEqual([body.level,body.xp,body.xp_lower,body.xp_upper],[2,133,100,300]);
    assert.equal(body.owned_morties[0].xp,253);
    assert.equal(body.owned_morties[0].owned_attacks[0].pp,11);
    assert.equal(events[0][1].turn_datas[0].attacker_morty_datas[0].owned_attacks[0].pp,11);
    assert.deepEqual(body.owned_morties,reward.xp_datas[0].owned_morty_datas);
    assert.equal((await query('SELECT * FROM bot_xp_awards')).length,1);
    assert.deepEqual(await credits(),{BattleCompletePvP:1,BattleWinPvP:1,PlayerLevelUp:1,MortyLevelUp:1});
});
test('unenrolled bot turns on a growth server persist counters and roll back a failed legacy victory',async()=>{
    const f=await botFixture([{owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:30}],async()=>{
        await query('DELETE FROM trainer_growth');
        await query('DELETE FROM morty_growth');
    });
    assert.equal((await f.move()).status,200);
    const [first]=await query('SELECT hp,xp FROM owned_morties');
    assert.ok(first.hp<21);
    assert.equal((await persistedAttacks())[0].pp,11);
    assert.equal((await post('/session/battle/ready',{session_id:f.session_id,battle_id:f.battle_id})).status,200);
    await query("CREATE TRIGGER no_legacy BEFORE UPDATE ON users FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await f.move()).status,500);
        assert.deepEqual(await query('SELECT hp,xp FROM owned_morties'),[first]);
        assert.equal((await persistedAttacks())[0].pp,11);
        assert.equal(f.events.filter(([name])=>name==='battle:turn-result').length,1);
    } finally { await query('DROP TRIGGER no_legacy'); }
    assert.equal((await f.move()).status,200);
    assert.equal((await persistedAttacks())[0].pp,10);
    const result=f.events.at(-1)[1].player_datas.player;
    assert.deepEqual(result.rewards,[]);
    assert.equal(result.player_xp_datas.streak,3);
    assert.equal((await query('SELECT xp FROM owned_morties'))[0].xp,first.xp+result.xp_datas[0].xp_earned);
    assert.deepEqual(await query('SELECT battle_id,xp_earned,trainer_xp FROM bot_xp_awards'),
        [{battle_id:f.battle_id,xp_earned:result.xp_datas[0].xp_earned,trainer_xp:result.player_xp_datas.xp_earned}]);
});

test('expiry after a bot XP receipt rolls back the award, challenges and AP on a growth server',async t=>{
    const f=await botFixture();
    await assign('weekly','ChallengePvPWin');
    const battle=env.battles.get(f.battle_id);
    const get=env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async()=>{
        const db=await get();
        const execute=db.execute.bind(db);
        db.execute=async(sql,args)=>{
            const rows=await execute(sql,args);
            if (sql.startsWith('INSERT INTO bot_xp_awards')) battle.deadline=Date.now()-1;
            return rows;
        };
        return db;
    });
    assert.equal((await f.move()).status,409);
    assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
    assert.deepEqual(await credits(),{});
    assert.equal((await persistedAttacks())[0].pp,12);
    assert.equal((await query('SELECT xp FROM users'))[0].xp,80);
    assert.equal((await query('SELECT xp FROM owned_morties'))[0].xp,200);
    assert.deepEqual(f.events.map(([,event])=>event.outcome),['ABANDONED']);
    assert.equal(env.battles.has(f.battle_id),false);
});

test('mixed bot revival allows a replacement and only the final knockout credits challenges',async()=>{
    const bench=randomUUID();
    const f=await botFixture(undefined,async()=>{
        const [lead]=await query('SELECT * FROM owned_morties');
        await query('UPDATE owned_morties SET hp=1');
        await query('INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,hp,hp_stat,level,xp,attacks_array) '+
            'VALUES (?,?,?,0,20,5,125,?)',[lead.player_id,bench,'MortyDefault',lead.attacks_array]);
        await query('UPDATE decks SET owned_morty_ids=?',[JSON.stringify([lead.owned_morty_id,bench])]);
        await query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemHalzinger',1)",[lead.player_id]);
    });
    await assign('daily','ChallengeItemUseNumber3');
    await assign('weekly','ChallengePvPWin','ChallengePvPComplete50');
    const ids={session_id:f.session_id,battle_id:f.battle_id};
    const call=(type,owned_morty_id,move_id)=>post('/session/battle/move',{...ids,type,owned_morty_id,move_id});
    assert.equal((await call('ITEM',bench,'ItemHalzinger')).status,200);
    assert.equal(f.events.at(-1)[1].outcome,'FORCE_SWITCH');
    assert.deepEqual(await credits(),{UseItemNumber:1});
    await post('/session/battle/ready',ids);
    assert.equal((await call('SWITCH',f.owned_morty_id,bench)).status,200);
    assert.deepEqual(f.events.at(-1)[1].turn_datas.map(t=>t.type),['SWITCH']);
    await post('/session/battle/ready',ids);
    assert.equal((await call('ATTACK',bench,'AttackOutburst')).status,200);
    const win=f.events.at(-1)[1].player_datas.player;
    assert.deepEqual(win.xp_datas,[]);
    assert.ok(win.player_xp_datas.xp_earned>0);
    assert.deepEqual(await credits(),{UseItemNumber:1,BattleCompletePvP:1,BattleWinPvP:1});
    assert.deepEqual(await query('SELECT hp,xp FROM owned_morties WHERE owned_morty_id=?',[bench]),[{hp:10,xp:125}]);
});

test('mixed bot box commits inventory, growth and challenges once after award failure',async()=>{
    const f=await botFixture(undefined,async()=>{
        await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemMrMeeseek',1 FROM users");
    });
    await assign('daily','ChallengeItemUseNumber3','ChallengeLevelMorty');
    await assign('weekly','ChallengePvPWin','ChallengePvPComplete50','ChallengeLevelPlayer');
    const box=()=>post('/session/battle/move',{session_id:f.session_id,battle_id:f.battle_id,
        type:'ITEM',move_id:'ItemMrMeeseek',owned_morty_id:f.owned_morty_id});
    const stock=async()=>(await query("SELECT quantity FROM owned_items WHERE item_id='ItemMrMeeseek'"))[0].quantity;
    await query("CREATE TRIGGER reject_box BEFORE INSERT ON bot_xp_awards FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await box()).status,500);
        assert.equal(await stock(),1);
        assert.deepEqual(await credits(),{});
        assert.equal((await query('SELECT xp FROM owned_morties'))[0].xp,200);
    } finally { await query('DROP TRIGGER reject_box'); }
    assert.equal((await box()).status,200);
    assert.equal((await box()).status,404);
    assert.equal(await stock(),0);
    assert.equal((await persistedAttacks())[0].pp,12);
    assert.equal(f.events.at(-1)[1].player_datas.player.xp_datas[0].xp_earned,53);
    assert.deepEqual(await credits(),{UseItemNumber:1,MortyLevelUp:1,PlayerLevelUp:1,BattleWinPvP:1,BattleCompletePvP:1});
});

test('verified fighter on an older trainer earns bot credit without trainer level credit',async()=>{
    const f=await botFixture(undefined,()=>query('DELETE FROM trainer_growth'));
    await assign('daily','ChallengeLevelMorty');
    await assign('weekly','ChallengePvPWin','ChallengePvPComplete50','ChallengeLevelPlayer');
    assert.equal((await f.move()).status,200);
    assert.deepEqual(await credits(),{MortyLevelUp:1,BattleCompletePvP:1,BattleWinPvP:1});
    const win=f.events.at(-1)[1].player_datas.player;
    assert.equal(win.xp_datas[0].owned_morty_datas.at(-1).level,6);
    assert.equal(win.player_xp_datas.xp_earned,68);
    assert.equal((await persistedAttacks())[0].pp,11);
    assert.deepEqual(await query('SELECT * FROM trainer_growth'),[]);
});

test('a mismatched trainer receipt cannot fall back to legacy rewards',async()=>{
    const f=await botFixture();
    await query("UPDATE trainer_growth SET player_id='other'");
    assert.equal((await f.move()).status,409);
    assert.deepEqual(f.events,[]);
    assert.equal((await persistedAttacks())[0].pp,12);
    assert.equal((await query('SELECT xp FROM users'))[0].xp,80);
    assert.equal((await query('SELECT xp FROM owned_morties'))[0].xp,200);
    assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
});

for (const enrolled of [true,false]) test('mixed bot loss checks trainer enrollment '+enrolled,async()=>{
    const f=await botFixture([{owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:30}],async()=>{
        if (!enrolled) await query('DELETE FROM trainer_growth');
        await query('UPDATE owned_morties SET hp=1');
    });
    await assign('weekly','ChallengePvPComplete50');
    assert.equal((await f.move()).status,200);
    assert.equal(f.events.at(-1)[1].outcome,'LOSE');
    assert.deepEqual(await credits(),{BattleCompletePvP:1});
    assert.deepEqual(await query('SELECT hp FROM owned_morties'),[{hp:21}]);
});

test('a legacy lead knockout with a living reserve leaves trainer completion pending',async()=>{
    const f=await botFixture([{owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:30}],async()=>{
        const [lead]=await query('SELECT * FROM owned_morties');
        await query('DELETE FROM morty_growth');
        await query('UPDATE owned_morties SET hp=1');
        const bench=randomUUID();
        await query('INSERT INTO owned_morties (player_id,owned_morty_id,morty_id,hp,hp_stat,level,xp,attacks_array) '+
            'VALUES (?,?,?,20,20,5,125,?)',[lead.player_id,bench,'MortyDefault',lead.attacks_array]);
        await query('UPDATE decks SET owned_morty_ids=?',[JSON.stringify([lead.owned_morty_id,bench])]);
    });
    await assign('weekly','ChallengePvPComplete50','ChallengePvPWin');
    assert.equal((await f.move()).status,200);
    assert.equal(f.events.at(-1)[1].outcome,'FORCE_SWITCH');
    assert.deepEqual(await credits(),{});
    assert.equal((await f.move('RUN')).status,200);
    assert.deepEqual(await credits(),{});
});

test('legacy fighter loss completes the enrolled trainer objective once after rollback',async()=>{
    const f=await botFixture([{owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:30}],async()=>{
        await query('DELETE FROM morty_growth');
        await query('UPDATE owned_morties SET hp=1');
    });
    await assign('weekly','ChallengePvPComplete50','ChallengePvPWin');
    await assign('daily','ChallengePvPComplete');
    await query("UPDATE challenge_assignments SET progress=49 WHERE template_id='ChallengePvPComplete50'");
    await query("CREATE TRIGGER reject_loss BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await f.move()).status,500);
        assert.deepEqual(await templateProgress(),{ChallengePvPComplete:0,ChallengePvPComplete50:49,ChallengePvPWin:0});
        assert.deepEqual(await query('SELECT hp FROM owned_morties'),[{hp:1}]);
        assert.equal((await persistedAttacks())[0].pp,12);
        assert.deepEqual(f.events,[]);
    } finally { await query('DROP TRIGGER reject_loss'); }
    assert.equal((await f.move()).status,200);
    assert.equal((await f.move()).status,404);
    assert.deepEqual(await templateProgress(),{ChallengePvPComplete:1,ChallengePvPComplete50:50,ChallengePvPWin:0});
    assert.deepEqual(await query('SELECT hp,xp FROM owned_morties'),[{hp:21,xp:200}]);
    assert.equal((await persistedAttacks())[0].pp,12);
    assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
    assert.equal(f.events.filter(([name])=>name==='challenge:complete').length,1);
    assert.equal(f.events.at(-1)[1].outcome,'LOSE');
    assert.deepEqual(f.foreign,[]);
});

test('bot retreats award neither trainer nor Morty XP',async () => {
    const {move} = await botFixture();
    assert.equal((await move('RUN')).status,200);
    assert.equal((await query('SELECT xp FROM users'))[0].xp,80);
    assert.equal((await query('SELECT xp FROM owned_morties'))[0].xp,200);
    assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
});
test('trainer levels saturate and reject inconsistent snapshots',() => {
    const {trainerStep} = require('../lib/battle-xp');
    const cap = {level:100,xp:495000,xp_lower:495000,xp_upper:505000};
    assert.deepEqual(trainerStep({level:1,xp:0,xp_lower:0,xp_upper:100},500000),cap);
    assert.equal(trainerStep(cap,50),null);
    assert.throws(()=>trainerStep({...cap,xp_upper:0},50),/FAILED/);
});

test('real wild start and three attacks award only Morty XP',async t => {
    t.mock.method(require('node:crypto'),'randomInt',n => Math.floor(n/2));
    const {session_id,owned_morty_id,events,foreign} = await battleFixture();
    await assign('daily','ChallengeWildMorty','ChallengePvWMWin10','ChallengeLevelMorty');
    env.battles.clear();
    await query("INSERT INTO room_ids (room_id,world_id,zone_id) VALUES ('test','1','1')");
    const wild_morty_id = randomUUID();
    env.world.SpawnedMorties.set('test',[{wild_morty_id,state:'WORLD',morty_id:'MortyDefault',placement:[2,2]}]);
    const start = await post('/session/battle-wild-morty',{session_id,wild_morty_id});
    assert.equal(start.status,200,JSON.stringify(start));
    const [name,{battle_id}] = events.shift();
    assert.equal(name,'battle:start');
    for (let turn=0;turn<3;turn++) {
        assert.equal((await post('/session/battle/ready',{session_id,battle_id})).status,200);
        assert.equal(events.pop()[0],'battle:move-timer-started');
        const result = await post('/session/battle/move',{session_id,battle_id,type:'ATTACK',owned_morty_id,move_id:'AttackOutburst'});
        assert.equal(result.status,200);
    }
    assert.deepEqual(events.map(([,turn]) => turn.turn_datas[0].attacker_morty_datas[0].owned_attacks[0].pp),
        [11,10,9]);
    assert.equal((await persistedAttacks())[0].pp,9);
    const win = events.at(-1)[1];
    assert.equal(win.outcome,'WIN');
    assert.deepEqual(foreign,[]);
    assert.equal(win.player_datas.player.xp_datas[0].xp_earned,35);
    assert.equal(win.player_datas.player.player_xp_datas,undefined);
    const [saved] = await query('SELECT xp,hp FROM owned_morties');
    assert.equal(saved.xp,235);
    assert.deepEqual(await credits(),{WildMorty:1,BattleWinPvWM:1,MortyLevelUp:1});
    assert.equal(saved.hp,9);
    assert.equal(saved.hp,win.player_datas.player.xp_datas[0].owned_morty_datas[0].hp);
    const profile = await post('/session/owned_morties/lock',{session_id});
    assert.deepEqual([profile.body.xp,profile.body.xp_lower,profile.body.xp_upper],[0,0,100]);
});
test('default registration and bot victory use legacy progression without enrollment',async () => {
    delete process.env.PM_NODE_GROWTH;
    try {
        const {move} = await botFixture();
        const [starter] = await query('SELECT hp_stat,defence_stat FROM owned_morties');
        assert.deepEqual(starter,{hp_stat:20,defence_stat:10});
        assert.equal((await query('SELECT xp_upper FROM users'))[0].xp_upper,1);
        await query('UPDATE users SET xp=0');
        assert.equal((await move()).status,200);
        assert.ok((await query('SELECT xp FROM owned_morties'))[0].xp>200);
        assert.deepEqual(await query('SELECT * FROM trainer_growth'),[]);
        assert.deepEqual(await query('SELECT * FROM morty_growth'),[]);
        assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
    } finally { process.env.PM_NODE_GROWTH='campaign-v1'; }
});

async function persistedAttacks() {
    return JSON.parse((await query('SELECT attacks_array FROM owned_morties'))[0].attacks_array);
}
function learn({session_id,owned_morty_id},attack_ids,others=[]) {
    return post('/session/owned_morties/learn-attacks',{session_id,morty_labs:true,
        owned_morties:[{owned_morty_id,attack_ids},...others]});
}
for (const [source,destination,level,points,inherited,common,remaining] of [
    ['MortyScruffy','MortyUnkempt',8,2,'AttackFlail','AttackSlam',3],
    ['MortyBeth','MortyRick',20,4,'AttackDenial','AttackDeadStair',0]
]) test('evolution retains '+inherited+' and only the target AP history',async ()=>{
    const {session_id} = await battleFixture();
    env.battles.clear();
    const [{player_id}] = await query('SELECT player_id FROM users');
    const target = randomUUID(), donor = randomUUID();
    const inputs = growth.initial(source,()=>16);
    const maxima = require('../lib/attack-ap.json');
    const slot = {attack_id:inherited,position:2,pp:remaining,pp_stat:maxima[inherited]};
    let rowId;
    for (const id of [target,donor]) {
        const [insert] = await env.pool.query('INSERT INTO owned_morties SET ?',{
            player_id,owned_morty_id:id,morty_id:source,variant:'Normal',level,
            xp:level**3,xp_lower:level**3,xp_upper:(level+1)**3,
            hp:17,...growth.stats(source,level,inputs),evolution_points:id===target?points:0,
            attacks_array:JSON.stringify([slot,{attack_id:common,position:3,pp:id===target?2:5,pp_stat:maxima[common]}])});
        if (id===target) rowId = insert.insertId;
        await growth.record(env.pool,insert.insertId,player_id,source,inputs);
        assert.equal((await learn({session_id,owned_morty_id:id},[null,null,inherited])).status,200);
    }
    const {status,body} = await post('/session/owned_morties/absorb',{
        session_id,owned_morty_id:target,absorb_owned_morty_ids:[donor]});
    assert.equal(status,200);
    assert.equal(body.created.morty_id,destination);
    assert.deepEqual(body.created.owned_attacks,[slot]);
    assert.deepEqual(await query('SELECT owned_row_id,attack_id,pp FROM morty_attack_ap'),
        [{owned_row_id:rowId,attack_id:common,pp:2}]);
    const owner = {session_id,owned_morty_id:body.created.owned_morty_id};
    const equipped = [{attack_id:common,position:0,pp:2,pp_stat:maxima[common]}];
    // Android sends all four slots, even when editing only a different one.
    const retained = await learn(owner,[common,null,inherited,null]);
    assert.equal(retained.status,200);
    assert.deepEqual(retained.body.owned_morties[0].owned_attacks,[...equipped,slot]);
    const savedMoves = async ()=>{
        const profile = await post('/session/player-details',{session_id});
        return profile.body.owned_morties.find(m=>m.owned_morty_id===owner.owned_morty_id).owned_attacks;
    };
    assert.deepEqual(await savedMoves(),[...equipped,slot]);
    assert.equal((await learn(owner,[inherited,common,null,null])).status,409);
    assert.equal((await learn(owner,[common,inherited,inherited,null])).status,409);
    assert.deepEqual(await savedMoves(),[...equipped,slot]);
    const levelEdit = await post('/session/owned_morties/learn-attacks',{session_id,morty_labs:false,
        owned_morties:[{owned_morty_id:owner.owned_morty_id,attack_ids:[null,common,inherited,null]}]});
    assert.equal(levelEdit.status,200);
    assert.deepEqual(await savedMoves(),[{...equipped[0],position:1},slot]);
    const replaced = await learn(owner,[common]);
    assert.equal(replaced.status,200);
    assert.deepEqual(replaced.body.owned_morties[0].owned_attacks,equipped);
    assert.equal((await learn(owner,[common,null,inherited,null])).status,409);
    assert.deepEqual(await savedMoves(),equipped);
    assert.deepEqual(await query('SELECT owned_row_id,attack_id,pp FROM morty_attack_ap'),
        [{owned_row_id:rowId,attack_id:inherited,pp:remaining}]);
    if (destination === 'MortyUnkempt') {
        // Stage the first eligible level to check that re-learning still costs spent AP.
        await env.pool.query('UPDATE owned_morties SET ? WHERE id=?',[{
            level:9,xp:9**3,xp_lower:9**3,xp_upper:10**3,...growth.stats(destination,9,inputs)
        },rowId]);
        assert.equal((await learn(owner,[common,inherited])).status,200);
        assert.deepEqual(await savedMoves(),[...equipped,{...slot,position:1}]);
    }
});

test('Morty Labs restores a forgotten move after login without shifting slots or refilling AP',async t=>{
    const owner=await battleFixture();
    env.battles.clear();
    const [{secret,player_id}]=await query('SELECT secret,player_id FROM users');
    const ids=['AttackOutburst','AttackCry','AttackFlail','AttackBelch'];
    const equipped=ids.map((attack_id,position)=>({attack_id,position,
        pp:[7,7,5,12][position],pp_stat:[12,18,10,18][position]}));
    await env.pool.query('UPDATE owned_morties SET ?',[{
        ...growth.stats('MortyDefault',14,growth.initial('MortyDefault')),...growth.startingXp(14),
        level:14,hp:36,attacks_array:JSON.stringify(equipped)
    }]);
    await query("UPDATE users SET state='OCCUPIED',coins=33000,coupons=144");
    const swap=id=>learn(owner,[ids[0],id,...ids.slice(2)]);
    assert.equal((await swap('AttackSwing')).status,200);
    assert.equal((await swap(null)).status,200);
    const history=()=>query('SELECT attack_id,pp FROM morty_attack_ap ORDER BY attack_id');
    const swing={attack_id:'AttackSwing',pp:8};
    assert.deepEqual(await history(),[{attack_id:'AttackCry',pp:7},swing]);
    env.world.activeSseConnections.delete(player_id);
    const auth=await post('/user/login',{secret,consent_identifier:randomUUID()});
    const url=new URL(auth.body.session_url);
    const live=await openStream(env,t,url.pathname+url.search);
    const {session_id}=live.messages.find(([name])=>name==='session:start')[1];
    assert.notEqual(session_id,owner.session_id);
    const profile=async()=>(await post('/session/player-details',{session_id})).body;
    assert.deepEqual((await profile()).owned_morties[0].owned_attacks,equipped.filter(m=>m.position!==1));
    await query("UPDATE users SET state='OCCUPIED'");
    assert.equal((await swap('AttackCry')).status,401);
    const result=await learn({session_id,owned_morty_id:owner.owned_morty_id},ids);
    assert.equal(result.status,200);
    assert.deepEqual(result.body.owned_morties[0].owned_attacks,equipped);
    assert.deepEqual(await history(),[swing]);
    const saved=await profile();
    assert.deepEqual(saved.owned_morties[0].owned_attacks,equipped);
    assert.deepEqual([saved.coins,saved.coupons],[33000,144]);
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
});

test('verified learning preserves sparse positions and remembers spent AP across unequip and heal',async () => {
    const f = await battleFixture();
    assert.equal((await learn(f,['AttackOutburst'])).status,409);
    assert.equal((await post('/session/heal',{session_id:f.session_id})).status,409);
    assert.equal((await f.move()).status,200);
    const edited = await learn(f,[null,'AttackCry',null,'AttackOutburst']);
    assert.equal(edited.status,200);
    const sparse = [{attack_id:'AttackCry',position:1,pp:18,pp_stat:18},
        {attack_id:'AttackOutburst',position:3,pp:11,pp_stat:12}];
    assert.deepEqual(edited.body.owned_morties[0].owned_attacks,sparse);
    const reload = await post('/session/player-details',{session_id:f.session_id});
    assert.deepEqual(reload.body.owned_morties[0].owned_attacks,sparse);
    assert.equal((await learn(f,['AttackCry'])).status,200);
    const heal = () => post('/session/heal',{session_id:f.session_id});
    assert.equal((await heal()).status,200);
    assert.equal((await learn(f,[null,'AttackOutburst'])).status,200);
    assert.deepEqual(await persistedAttacks(),[{...sparse[1],position:1}]);
    const result = await heal();
    assert.equal(result.status,200);
    assert.deepEqual(result.body.owned_morties[0].owned_attacks,[{...sparse[1],position:1,pp:12}]);
    assert.deepEqual(await persistedAttacks(),result.body.owned_morties[0].owned_attacks);
});
test('learn rejects ineligible and duplicate moves and rolls back a mixed-owner batch',async () => {
    const f = await battleFixture();
    env.battles.clear();
    const prior = await persistedAttacks();
    for (const ids of [['AttackCry'],['AttackLick'],['AttackOutburst','AttackOutburst'],['AttackStruggle'],
        ['Unknown'],[''],[{}]]) {
        assert.deepEqual(await learn(f,ids),{status:409,body:{error:{code:'FAILED'}}});
    }
    assert.equal((await learn({...f,session_id:randomUUID()},['AttackOutburst'])).status,401);
    const foreign = randomUUID();
    await query("INSERT INTO owned_morties(player_id,owned_morty_id,morty_id,attacks_array) VALUES (?,?,'MortyDefault','[]')",
        [randomUUID(),foreign]);
    assert.equal((await learn(f,[null,'AttackOutburst'],[{owned_morty_id:foreign,attack_ids:['AttackCry']}])).status,409);
    const empty = await learn(f,[null,null,null,null,'AttackCry']);
    assert.deepEqual(empty.body.owned_morties,[]);
    assert.deepEqual(await persistedAttacks(),prior);
    assert.deepEqual(await query('SELECT * FROM morty_attack_ap'),[]);
});
test('exhausted attacks stay empty and Struggle never creates a learned slot',async () => {
    const f = await battleFixture();
    const [battle] = env.battles.values();
    const struggle = () => post('/session/battle/move',{battle_id:battle.battle_id,session_id:f.session_id,
        owned_morty_id:f.owned_morty_id,type:'ATTACK',move_id:'AttackStruggle'});
    assert.equal((await struggle()).status,409);
    const attacks = battle.player.owned_morties[0].owned_attacks;
    attacks[0].pp = 0;
    await query('UPDATE owned_morties SET attacks_array=?',[JSON.stringify(attacks)]);
    assert.equal((await f.move()).status,409);
    assert.deepEqual(f.events,[]);
    assert.equal((await struggle()).status,200);
    assert.deepEqual(f.events[0][1].turn_datas[0].attacker_morty_datas,[]);
    assert.deepEqual(await persistedAttacks(),attacks);
    assert.equal((await learn(f,['AttackCry'])).status,200);
    assert.equal((await learn(f,['AttackOutburst'])).status,200);
    assert.equal((await persistedAttacks())[0].pp,0);
});
test('stale AP or a different active identity cannot spend a turn',async () => {
    const f = await battleFixture();
    const [battle] = env.battles.values();
    const old = await persistedAttacks();
    battle.player.owned_morties[0].owned_attacks[0].pp--;
    assert.equal((await f.move()).status,409);
    assert.deepEqual(await persistedAttacks(),old);
    assert.deepEqual(f.events,[]);
    assert.deepEqual(await query('SELECT * FROM wild_xp_awards'),[]);
    assert.equal(battle.opponent.owned_morties[0].hp,5);
    battle.player.owned_morties[0].owned_attacks = old;
    const wrong = await post('/session/battle/move',{battle_id:battle.battle_id,session_id:f.session_id,
        owned_morty_id:randomUUID(),type:'ATTACK',move_id:'AttackOutburst'});
    assert.equal(wrong.status,409);
    assert.deepEqual(await persistedAttacks(),old);
});

async function campaignBot(t,levels,prepare) {
    process.env.PM_NODE_BOTS = 'campaign-v1';
    t.after(()=>{ delete process.env.PM_NODE_BOTS; });
    t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
    const f = await botFixture(levels.map(level=>({level,morty_id:'MortyDefault',hp:30,variant:'Normal',owned_morty_id:randomUUID()})),prepare);
    const {battle_id,session_id,owned_morty_id} = f;
    const request = {battle_id,session_id,owned_morty_id};
    const ready = () => post('/session/battle/ready',request);
    const use = move_id => post('/session/battle/move',{...request,type:'ITEM',move_id});
    const spawn = env.world.SpawnedBots.get('test')[0];
    const turns = () => f.events.filter(([name])=>name==='battle:turn-result').map(([,data])=>data);
    return {...f,ready,use,spawn,turns};
}

for (const verified of [true,false]) test('older trainer uses campaign combat without enrollment, verified fighter '+verified,async t=>{
    const f=await campaignBot(t,[5,5],async()=>{
        await query('DELETE FROM trainer_growth');
        if (!verified) await query('DELETE FROM morty_growth');
        await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemMrMeeseek',2 FROM users");
    });
    await assign('daily','ChallengeItemUseNumber3','ChallengeLevelMorty');
    await assign('weekly','ChallengePvPWin','ChallengePvPComplete50','ChallengeLevelPlayer');
    await query("UPDATE challenge_assignments SET progress=49 WHERE tag='BattleWinPvP'");
    assert.equal(env.battles.get(f.battle_id).campaign,true);
    assert.equal(f.startEvent.legacyTrainer,undefined);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.use('ItemMrMeeseek')).status,200);
    assert.equal(f.turns()[0].outcome,'CONTINUE');
    assert.deepEqual(await credits(),{UseItemNumber:1,BattleWinPvP:49});
    assert.equal((await f.ready()).status,200);
    await query("CREATE TRIGGER prevent_award BEFORE INSERT ON bot_xp_awards FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await f.use('ItemMrMeeseek')).status,500);
        assert.equal((await query('SELECT xp FROM users'))[0].xp,80);
        assert.equal((await query('SELECT xp FROM owned_morties'))[0].xp,200);
        assert.equal((await query("SELECT quantity FROM owned_items WHERE item_id='ItemMrMeeseek'"))[0].quantity,1);
        assert.equal(f.turns().length,1);
        assert.deepEqual(await credits(),{UseItemNumber:1,BattleWinPvP:49});
    } finally { await query('DROP TRIGGER prevent_award'); }
    assert.equal((await f.use('ItemMrMeeseek')).status,200);
    assert.equal((await f.use('ItemMrMeeseek')).status,404);
    const win=f.turns()[1].player_datas.player;
    assert.equal(win.player_xp_datas.xp_earned,68);
    assert.deepEqual(win.player_xp_datas.player_datas,[{level:5,xp:148,xp_lower:100,xp_upper:225}]);
    assert.equal(win.xp_datas.length,verified?1:0);
    assert.deepEqual(await query('SELECT xp_earned,trainer_xp FROM bot_xp_awards'),[{xp_earned:verified?53:0,trainer_xp:68}]);
    assert.deepEqual(await credits(),{UseItemNumber:2,BattleWinPvP:50,BattleCompletePvP:1,...(verified?{MortyLevelUp:1}:{})});
    assert.equal(f.events.filter(([name])=>name==='challenge:complete').length,1);
    assert.deepEqual(f.foreign,[]);
    const [{challenge_id}] = await query("SELECT challenge_id FROM challenge_assignments WHERE tag='BattleWinPvP'");
    const claim = ()=>post('/session/challenge/claim-reward',{session_id:f.session_id,challenge_id});
    assert.equal((await claim()).status,200);
    assert.equal((await claim()).status,409);
    assert.deepEqual(await query("SELECT quantity FROM owned_items WHERE item_id='ItemMegaSeedSpeed'"),[{quantity:1}]);
    const {body}=await post('/session/player-details',{session_id:f.session_id});
    assert.equal(body.xp,148);
    assert.equal(body.owned_morties[0].xp,verified?253:200);
    assert.deepEqual(await query('SELECT * FROM trainer_growth'),[]);
    assert.equal(f.spawn.state,'WORLD');
});

test('a trainer receipt removed during campaign combat cannot change the XP rule',async t=>{
    const f=await campaignBot(t,[5],async()=>{
        await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemMrMeeseek',1 FROM users");
    });
    await f.ready();
    await query('DELETE FROM trainer_growth');
    assert.equal((await f.use('ItemMrMeeseek')).status,409);
    assert.equal(f.turns().length,0);
    assert.equal((await query("SELECT quantity FROM owned_items WHERE item_id='ItemMrMeeseek'"))[0].quantity,1);
    assert.equal((await f.move('RUN')).status,200);
});

test('campaign bot switches once, rejects chips and retries a rolled back final KO without extra AP or XP',async t=>{
    const f = await campaignBot(t,[1,1]);
    await assign('daily','ChallengeLevelMorty');
    await assign('weekly','ChallengePvPWin','ChallengePvPComplete50');
    const {opponent,battle_type} = f.startEvent;
    assert.equal(battle_type,'PvB');
    const [first,second] = opponent.owned_morties;
    assert.notEqual(first.owned_morty_id,second.owned_morty_id);
    assert.equal(first.hp,first.hp_stat);
    assert.ok(first.owned_attacks[0].pp>0);
    assert.equal((await f.move()).status,409);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.ready()).status,409);
    await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemMortyChip',1 FROM users");
    assert.equal((await f.use('ItemMortyChip')).status,409);
    assert.equal((await query("SELECT quantity FROM owned_items WHERE item_id='ItemMortyChip'"))[0].quantity,1);
    for (let i=0;i<5;i++) {
        if (i) assert.equal((await f.ready()).status,200);
        assert.equal((await f.move()).status,200);
        if (f.turns().at(-1).player_datas.opponent.active_owned_morty) break;
    }
    const switched = f.turns().at(-1);
    assert.equal(switched.outcome,'CONTINUE');
    assert.equal(switched.player_datas.opponent.active_owned_morty,second.owned_morty_id);
    assert.deepEqual(switched.turn_datas.slice(-2).map(x=>x.type),['SWITCH','NONE']);
    assert.deepEqual(await credits(),{});
    assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
    assert.equal((await query('SELECT xp FROM users'))[0].xp,80);
    await query("CREATE TRIGGER late_award BEFORE INSERT ON bot_xp_awards FOR EACH ROW SIGNAL SQLSTATE '45000'");
    let failed = false;
    try {
        for (let i=0;i<5;i++) {
            assert.equal((await f.ready()).status,200);
            const before = await persistedAttacks();
            const result = await f.move();
            if (result.status===500) {
                assert.deepEqual(await persistedAttacks(),before);
                assert.equal((await query('SELECT xp FROM users'))[0].xp,80);
                assert.deepEqual(await credits(),{});
                failed = true;
                break;
            }
            assert.equal(result.status,200);
        }
    } finally { await query('DROP TRIGGER late_award'); }
    assert.ok(failed);
    assert.equal((await f.move()).status,200);
    assert.equal((await f.move()).status,404);
    const win = f.turns().at(-1);
    assert.equal(win.outcome,'WIN');
    assert.deepEqual(win.player_datas.player.rewards,[]);
    const [award] = await query('SELECT * FROM bot_xp_awards');
    assert.ok(award.trainer_xp>0 && award.xp_earned>0);
    assert.equal((await query('SELECT xp FROM users'))[0].xp,80+award.trainer_xp);
    assert.equal((await query('SELECT xp FROM owned_morties'))[0].xp,200+award.xp_earned);
    assert.deepEqual(await credits(),{BattleCompletePvP:1,BattleWinPvP:1});
    assert.deepEqual(f.foreign,[]);
    assert.equal(f.spawn.state,'WORLD');
    assert.equal((await query('SELECT outcome FROM wild_encounters'))[0].outcome,'WIN');
});

test('forced bot switch delays recovery until defeat and retries a failed heal atomically',async t=>{
    let reserve;
    const f=await campaignBot(t,[100],async()=>{
        const [lead]=await query('SELECT * FROM owned_morties');
        const inputs=require('../lib/growth').initial('MortyDefault',()=>8);
        const fighter=require('../lib/wild-combat').generate('MortyDefault','Normal',5,inputs);
        const {row}=await require('../lib/store-morty')(env.pool,lead,fighter,inputs);
        reserve=row.owned_morty_id;
        await query('UPDATE owned_morties SET hp=1');
        await query('UPDATE decks SET owned_morty_ids=?',[JSON.stringify([lead.owned_morty_id,reserve])]);
    });
    await assign('weekly','ChallengePvPComplete50');
    const party=()=>query('SELECT hp,hp_stat,attacks_array FROM owned_morties ORDER BY id');
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.move()).status,200);
    assert.equal(f.turns().at(-1).outcome,'FORCE_SWITCH');
    assert.equal((await f.ready()).status,200);
    const move=(type,owned_morty_id,move_id)=>post('/session/battle/move',{
        session_id:f.session_id,battle_id:f.battle_id,type,owned_morty_id,move_id});
    assert.equal((await move('SWITCH',f.owned_morty_id,reserve)).status,200);
    const before=await party();
    assert.deepEqual(before.map(m=>m.hp),[0,1]);
    assert.equal((await f.ready()).status,200);
    const attack=()=>move('ATTACK',reserve,'AttackOutburst');
    await query("CREATE TRIGGER reject_bot_heal BEFORE UPDATE ON owned_morties FOR EACH ROW BEGIN IF OLD.hp=0 AND NEW.hp>0 THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try {
        assert.equal((await attack()).status,500);
        assert.deepEqual(await party(),before);
        assert.equal(f.turns().length,2);
        assert.deepEqual(await credits(),{});
    } finally {
        await query('DROP TRIGGER reject_bot_heal');
    }
    assert.equal((await attack()).status,200);
    const last=f.turns().at(-1);
    assert.equal(last.outcome,'LOSE');
    assert.equal(last.turn_datas.at(-1).effect_datas[0].defender_morty_datas[0].hp,0);
    assert.equal((await attack()).status,404);
    assert.deepEqual(await credits(),{BattleCompletePvP:1});
    for (const m of await party()) {
        assert.equal(m.hp,m.hp_stat);
        assert.equal(JSON.parse(m.attacks_array)[0].pp,12);
    }
});

for (const enrolled of [true,false]) test('campaign bot loss records completion without a win, enrolled '+enrolled,async t=>{
    const f = await campaignBot(t,[100],async()=>{
        if (!enrolled) await query('DELETE FROM trainer_growth');
    });
    await assign('daily','ChallengeLevelMorty');
    await assign('weekly','ChallengePvPWin','ChallengePvPComplete50');
    for (let i=0;i<6 && f.spawn.state==='BATTLE';i++) {
        assert.equal((await f.ready()).status,200);
        assert.equal((await f.move()).status,200);
    }
    assert.equal(f.turns().at(-1).outcome,'LOSE');
    assert.deepEqual(await credits(),{BattleCompletePvP:1});
    const [member]=await query('SELECT hp,hp_stat,xp FROM owned_morties');
    assert.equal(member.hp,member.hp_stat);
    assert.ok(member.hp>0);
    assert.equal(member.xp,200);
    assert.equal((await persistedAttacks())[0].pp,12);
    assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
    assert.equal(f.spawn.state,'WORLD');
});

for (const legacy of [true,false])
test('a changed trainer receipt rolls back a bot loss and permits a clean retry, legacy '+legacy,async t=>{
    const f = await campaignBot(t,[100],async()=>{
        if (legacy) await query('DELETE FROM trainer_growth');
        await query('UPDATE owned_morties SET hp=1');
    });
    await assign('weekly','ChallengePvPComplete50');
    assert.equal((await f.ready()).status,200);
    const toggle=present=>query(present
        ?'INSERT INTO trainer_growth(user_id,player_id) SELECT id,player_id FROM users'
        :'DELETE FROM trainer_growth');
    await toggle(legacy);
    assert.equal((await f.move()).status,409);
    assert.deepEqual(await query('SELECT hp FROM owned_morties'),[{hp:1}]);
    assert.deepEqual(await credits(),{});
    assert.equal(f.turns().length,0);
    await toggle(!legacy);
    assert.equal((await f.move()).status,200);
    assert.equal(f.turns().at(-1).outcome,'LOSE');
    assert.deepEqual(await credits(),{BattleCompletePvP:1});
});

test('full attack slots offer Swing at level 14 and preserve partial AP through replacement',async t=>{
    const attacks=['AttackOutburst','AttackCry','AttackFlail','AttackBelch'].map((attack_id,position)=>({
        attack_id,position,pp:[10,7,5,12][position],pp_stat:[12,18,10,18][position]
    }));
    const f=await campaignBot(t,[1],async()=>{
        await env.pool.query('UPDATE owned_morties SET ?',[{
            ...growth.stats('MortyDefault',13,growth.initial('MortyDefault')),level:13,hp:38,
            xp:2743,xp_lower:2197,xp_upper:2744,attacks_array:JSON.stringify(attacks)
        }]);
    });
    const {session_id,owned_morty_id}=f;
    const edit=attack_ids=>post('/session/owned_morties/learn-attacks',{session_id,morty_labs:false,
        owned_morties:[{owned_morty_id,attack_ids}]});
    const ids=attacks.map(a=>a.attack_id);
    ids[1]='AttackSwing';
    await query("UPDATE users SET state='OCCUPIED'");
    assert.equal((await f.ready()).status,200);
    assert.equal((await edit(attacks.map(a=>a.attack_id))).status,409);
    assert.equal((await f.move()).status,200);
    const win=f.turns().at(-1);
    assert.equal(win.outcome,'WIN');
    assert.deepEqual(win.player_datas.player.attacks_to_learn,
        [{owned_morty_id,attacks_available:[{attack_id:'AttackSwing'}]}]);
    attacks[0].pp--;
    assert.deepEqual(await persistedAttacks(),attacks);
    await query("UPDATE users SET state='OCCUPIED'");
    const result=await edit(ids);
    assert.equal(result.status,200);
    attacks[1]={attack_id:'AttackSwing',position:1,pp:8,pp_stat:8};
    assert.deepEqual(result.body.owned_morties[0].owned_attacks,attacks);
    assert.equal((await edit(ids)).status,200);
    const profile=(await post('/session/player-details',{session_id})).body;
    assert.equal(profile.owned_morties[0].level,14);
    assert.deepEqual(profile.owned_morties[0].owned_attacks,attacks);
    assert.deepEqual(await query('SELECT attack_id,pp FROM morty_attack_ap'),[{attack_id:'AttackCry',pp:7}]);
    assert.deepEqual(f.foreign,[]);
});

test('campaign bot disconnect after ready releases the same trainer for a new stream',async t=>{
    const f=await campaignBot(t,[5]);
    const {session_id,bot_id}=f;
    const {stream}=require('./stream');
    const live=await stream(env,t,session_id);
    await assign('weekly','ChallengePvPWin','ChallengePvPComplete50');
    const snapshot=async()=>query('SELECT hp,attacks_array,xp FROM owned_morties');
    const before=await snapshot();
    assert.equal((await f.ready()).status,200);
    await live.close();
    await until(()=>!env.battles.has(f.battle_id) && f.spawn.state==='WORLD');
    assert.deepEqual(await query('SELECT outcome,turn_number FROM wild_encounters WHERE battle_id=?',[f.battle_id]),
        [{outcome:'ABANDONED',turn_number:0}]);
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(await credits(),{});
    assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
    const next=await stream(env,t,session_id);
    assert.equal((await post('/session/battle-bot',{session_id,bot_id})).status,200);
    await until(()=>next.messages.some(([name])=>name==='battle:start'));
    const {battle_id}=next.messages.find(([name])=>name==='battle:start')[1];
    assert.notEqual(battle_id,f.battle_id);
    assert.equal((await f.move()).status,404);
    assert.equal((await post('/session/battle/ready',{session_id,battle_id})).status,200);
    assert.equal((await post('/session/battle/move',{session_id,battle_id,type:'RUN',owned_morty_id:f.owned_morty_id})).status,200);
    await until(()=>next.messages.some(([name])=>name==='battle:turn-result'));
    assert.deepEqual(next.messages.filter(([name])=>name==='battle:turn-result').map(([,turn])=>turn.outcome),['RUN']);
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(await credits(),{});
    assert.deepEqual(f.foreign,[]);
    await next.close();
});

test('campaign bot timeout releases the bot with no progress or damage',async t=>{
    const f = await campaignBot(t,[5]);
    assert.equal((await f.ready()).status,200);
    env.battles.get(f.battle_id).deadline = Date.now()-1;
    assert.equal((await f.move()).status,409);
    assert.equal(f.turns().at(-1).outcome,'ABANDONED');
    assert.deepEqual(await credits(),{});
    assert.equal(f.spawn.state,'WORLD');
    assert.equal((await persistedAttacks())[0].pp,12);
});

test('room preview uses trainer identity and placement, ignores placeholder HP and releases on retreat',async t=>{
    const f = await campaignBot(t,[undefined,undefined,undefined]);
    const {opponent} = f.startEvent;
    assert.equal(opponent.bot_id,f.bot_id);
    assert.equal(opponent.player_id,f.bot_id);
    assert.deepEqual(opponent.placement,{coord:[2,2]});
    assert.equal(opponent.state,'BATTLE');
    assert.equal(opponent.level,5);
    assert.deepEqual(opponent.owned_items,[]);
    assert.equal(opponent.owned_morties.length,3);
    assert.ok(opponent.owned_morties.every(m=>m.level===5 && m.hp===21));
    const request = {bot_id:f.bot_id,session_id:f.session_id};
    assert.equal((await post('/session/battle-bot',request)).status,409);
    assert.equal((await f.move('RUN')).status,200);
    assert.equal(f.turns().at(-1).outcome,'RUN');
    assert.equal(f.spawn.state,'WORLD');
    assert.deepEqual(await credits(),{});
    assert.equal((await query('SELECT outcome FROM wild_encounters'))[0].outcome,'RUN');
    assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
});

test('another trainer cannot ready, move or reserve a busy bot and concurrent moves spend one turn',async t=>{
    const f = await campaignBot(t,[5]);
    const player_id = randomUUID(), session_id = randomUUID();
    await query("INSERT INTO users(player_id,session_id,room_id,secret,state) VALUES (?,?,'test','fixture','WORLD')",
        [player_id,session_id]);
    env.world.livePlayerPositions.set(player_id,{roomId:'test',x:2,y:2});
    const request = {session_id,battle_id:f.battle_id,bot_id:f.bot_id,owned_morty_id:f.owned_morty_id,
        type:'ATTACK',move_id:'AttackOutburst'};
    assert.equal((await post('/session/battle-bot',request)).status,409);
    assert.equal((await post('/session/battle/ready',request)).status,403);
    assert.equal((await f.ready()).status,200);
    assert.equal((await post('/session/battle/move',request)).status,403);
    const replies = await Promise.all([f.move(),f.move()]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    assert.equal(f.turns().length,1);
    assert.equal((await persistedAttacks())[0].pp,11);
    const [saved] = await query('SELECT current_json,turn_number FROM wild_encounters');
    assert.equal(saved.turn_number,1);
    const [enemy] = typeof saved.current_json==='string' ? JSON.parse(saved.current_json) : saved.current_json;
    assert.equal(enemy.owned_attacks[0].pp,11);
    assert.equal((await f.move('RUN')).status,200);
});

test('bot damage item consumes one stack, switches opponents and gives no intermediate XP',async t=>{
    const f = await campaignBot(t,[5,5]);
    await assign('daily','ChallengeItemUseNumber3');
    await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemMrMeeseek',1 FROM users");
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.use('ItemMrMeeseek')).status,200);
    assert.equal((await f.use('ItemMrMeeseek')).status,409);
    assert.equal(f.turns()[0].outcome,'CONTINUE');
    assert.deepEqual(f.turns()[0].player_datas.player.owned_items,[{item_id:'ItemMrMeeseek',quantity:0}]);
    assert.deepEqual(await credits(),{UseItemNumber:1});
    assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
    assert.equal((await f.move('RUN')).status,200);
});

test('a stale stream cannot receive a bot start and a dropped write frees the trainer',async t=>{
    const f = await campaignBot(t,[5]);
    assert.equal((await f.move('RUN')).status,200);
    const {session_id,bot_id} = f;
    const [{player_id}] = await query('SELECT player_id FROM users');
    const send = env.world.activeSseConnections.get(player_id);
    const start = ()=>post('/session/battle-bot',{session_id,bot_id});
    const leaked = [];
    env.world.activeSseConnections.set(player_id,{sessionHex:'old',sseSend:name=>leaked.push(name)});
    assert.equal((await start()).status,409);
    assert.deepEqual(leaked,[]);
    assert.equal(f.spawn.state,'WORLD');
    assert.deepEqual(await query('SELECT outcome FROM wild_encounters'),[{outcome:'RUN'}]);
    env.world.activeSseConnections.set(player_id,()=>false);
    assert.equal((await start()).status,409);
    assert.equal(f.spawn.state,'WORLD');
    assert.equal(env.battles.size,0);
    assert.deepEqual(await query('SELECT outcome FROM wild_encounters WHERE battle_id<>?',[f.battle_id]),[{outcome:'ABANDONED'}]);
    assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
    env.world.activeSseConnections.set(player_id,send);
    assert.equal((await start()).status,200);
    assert.equal(f.spawn.state,'BATTLE');
});

async function winCampaignBot(f) {
    for (let turn=0;turn<6;turn++) {
        assert.equal((await f.ready()).status,200);
        assert.equal((await f.move()).status,200);
        if (f.turns().at(-1).outcome==='WIN') break;
    }
    const result = f.turns().at(-1);
    assert.equal(result.outcome,'WIN');
    return result;
}

for (const [dimension_id,level,lower,target,upper,items,avatar] of [
    [5,5,600,1000,1500,['ItemDragonsTear','ItemDragonsSweat'],'AvatarFrank'],
    [6,10,3600,4500,5500,[],'AvatarDrXenonBloom'],
    [7,15,9100,10500,12000,['ItemSentientSwitchblade','ItemWristMountedMatterScanner'],'AvatarBethTheDestroyer']
]) test('bot XP unlocks world '+dimension_id+' quest at trainer level '+level,async t=>{
    process.env.PM_NODE_DIMENSIONS='quests-v1';
    t.after(()=>{delete process.env.PM_NODE_DIMENSIONS;});
    const room = id=>query('UPDATE room_ids SET world_id=? WHERE room_id=?',[String(id),'test']);
    const complete = session_id=>post('/session/dimensions/dispense-dimension-ftue-rewards',{session_id,dimension_id});
    const dispense = (session_id,item_id)=>post('/session/dispense-item',{session_id,item_id});
    const f = await campaignBot(t,[1],async session_id=>{
        await query('UPDATE users SET level=?,xp=?,xp_lower=?,xp_upper=?',[level-1,target-1,lower,target]);
        await room(dimension_id);
        assert.equal((await (items.length?dispense(session_id,items[0]):complete(session_id))).status,409);
        assert.deepEqual(await query('SELECT * FROM dimension_progress'),[]);
        await room(1);
    });
    const result = await winCampaignBot(f);
    const xp = result.player_datas.player.player_xp_datas;
    assert.equal(xp.xp_earned,2);
    const step = {level,xp:target+1,xp_lower:target,xp_upper:upper};
    assert.deepEqual(xp.player_datas,[step]);
    assert.equal((await f.move()).status,404);
    assert.deepEqual(await query('SELECT level,xp,xp_lower,xp_upper FROM users'),[step]);
    await room(dimension_id);
    for (const item of items) assert.equal((await dispense(f.session_id,item)).status,200);
    assert.deepEqual((await complete(f.session_id)).body.rewards.map(r=>r.player_avatar_id),[avatar]);
    assert.deepEqual((await complete(f.session_id)).body.rewards,[]);
    const {body} = await post('/session/player-details',{session_id:f.session_id});
    for (const [name,value] of Object.entries(step)) assert.equal(body[name],value,name);
    assert.equal(body.owned_avatars.filter(a=>a.player_avatar_id===avatar).length,1);
});

for (const [level,lower,target,upper,earned] of [
    [51,122500,127500,132600,2],
    [100,485100,495000,505000,1]
]) test('world selection after bot XP reaches trainer level '+level,async t=>{
    process.env.PM_NODE_DIMENSIONS='quests-v1';
    t.after(()=>{delete process.env.PM_NODE_DIMENSIONS;});
    const f = await campaignBot(t,[1],async ()=>{
        await query('UPDATE users SET level=?,xp=?,xp_lower=?,xp_upper=?',[level-1,target-1,lower,target]);
    });
    const result = await winCampaignBot(f);
    const step = {level,xp:target-1+earned,xp_lower:target,xp_upper:upper};
    const xp = result.player_datas.player.player_xp_datas;
    assert.equal(xp.xp_earned,earned);
    assert.deepEqual(xp.player_datas,[step]);
    assert.equal((await f.move()).status,404);
    assert.deepEqual(await query('SELECT level,xp,xp_lower,xp_upper FROM users'),[step]);

    const [{secret,player_id}] = await query('SELECT secret,player_id FROM users');
    env.world.activeSseConnections.delete(player_id);
    for (let id=2;id<=7;id++) await query(
        "INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,?,'1')",[randomUUID(),String(id)]);
    const login = await post('/user/login',{secret,consent_identifier:randomUUID()});
    assert.equal(login.status,200);
    const url = new URL(login.body.session_url);
    const live = await openStream(env,t,url.pathname+url.search);
    const [,start] = live.messages.find(([name])=>name==='session:start');
    const {session_id,worlds} = start;
    assert.equal(start.level,level);
    assert.notEqual(session_id,f.session_id);
    const profile = await post('/session/player-details',{session_id});
    for (const [key,value] of Object.entries(step)) assert.equal(profile.body[key],value,key);
    const ownership = await post('/session/dimensions/query',{session_id});
    assert.equal(ownership.status,200);
    assert.deepEqual(worlds.map(w=>w.world_id).sort(),['1','2','3','4','5','6','7']);
    for (const {world_id,player_level} of worlds) {
        assert.equal(player_level.max,50);
        assert.ok(start.level>=player_level.min);
        assert.equal(ownership.body['dimension_'+world_id+'_owned'],true);
        const room = await post('/session/join-room',{session_id,world_id});
        assert.equal(room.status,200);
        assert.equal(room.body.world_id,world_id);
    }
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
});

test('avatar registration rejects unusable ownership before writing any starter data',async ()=>{
    for (const player_avatar_ids of [undefined,null,[],['AvatarMissing'],['AvatarRickDefault','AvatarRickDefault'],
        'AvatarRickDefault',['AvatarRickDefault',null]]) {
        const invalid = await post('/user/register',{username:'Campaign',player_avatar_ids});
        assert.deepEqual(invalid,{status:400,body:{error:{code:'PLAYER_AVATAR_IDS_INVALID'}}});
    }
    for (const table of ['users','owned_avatars','owned_morties','decks','owned_items','trainer_growth']) {
        assert.deepEqual(await query('SELECT * FROM '+table),[]);
    }
    const player_avatar_ids = ['AvatarRickKarate','AvatarRickDefault','AvatarRickGreaser'];
    const registered = await post('/user/register',{username:'Campaign',player_avatar_ids});
    assert.equal(registered.status,200);
    assert.deepEqual(registered.body.player_avatar_ids,player_avatar_ids);
    assert.deepEqual(await query('SELECT player_avatar_id FROM users'),[{player_avatar_id:player_avatar_ids[0]}]);
});

test('full heal repairs stale equipped AP maxima and refuses malformed verified slots',async ()=>{
    const f = await battleFixture();
    env.battles.clear();
    const heal = ()=>post('/session/heal',{session_id:f.session_id});
    const sparse = [{attack_id:'AttackOutburst',position:3,pp:1,pp_stat:2},
        {attack_id:'AttackCry',position:1,pp:0,pp_stat:99}];
    const stage = moves=>query('UPDATE owned_morties SET hp=2,attacks_array=?',[JSON.stringify(moves)]);
    for (const change of [{attack_id:'AttackStruggle'},{attack_id:'Unknown'},{position:3},
        {attack_id:'AttackOutburst'},{pp:-1},{pp:19}]) {
        const invalid = [sparse[0],{...sparse[1],...change}];
        await stage(invalid);
        assert.equal((await heal()).status,409);
        assert.deepEqual(await persistedAttacks(),invalid);
        assert.equal((await query('SELECT hp FROM owned_morties'))[0].hp,2);
    }
    await stage(sparse);
    assert.equal((await learn(f,['AttackOutburst'])).status,409);
    const result = await heal();
    assert.equal(result.status,200);
    const [healed] = result.body.owned_morties;
    assert.equal(healed.hp,healed.hp_stat);
    assert.deepEqual(healed.owned_attacks,[{...sparse[0],pp:12,pp_stat:12},{...sparse[1],pp:18,pp_stat:18}]);
    assert.deepEqual(await persistedAttacks(),healed.owned_attacks);
    const profile = await post('/session/player-details',{session_id:f.session_id});
    assert.deepEqual(profile.body.owned_morties,[healed]);
});

test('one bot victory crosses four trainer and five Morty levels with two claimable goals after login',async t=>{
    const f = await campaignBot(t,[100],async ()=>{
        await assign('daily','ChallengeLevelMorty','ChallengePvPComplete');
        await assign('weekly','ChallengeLevelPlayer','ChallengePvPWin');
        await query("UPDATE challenge_assignments SET progress=15 WHERE tag='MortyLevelUp'");
        await query("UPDATE challenge_assignments SET progress=1 WHERE tag='PlayerLevelUp'");
        await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemMrMeeseek',1 FROM users");
    });
    assert.equal((await f.ready()).status,200);
    const replies = await Promise.all([f.use('ItemMrMeeseek'),f.use('ItemMrMeeseek')]);
    assert.equal(replies.filter(r=>r.status===200).length,1);
    assert.equal(f.turns().length,1);
    const result = f.turns()[0].player_datas.player;
    const final = {level:5,xp:1151,xp_lower:1000,xp_upper:1500};
    assert.deepEqual(result.player_xp_datas.player_datas,[final]);
    assert.equal(result.player_xp_datas.xp_earned,1071);
    const [award] = result.xp_datas;
    assert.equal(award.xp_earned,1071);
    assert.deepEqual(award.owned_morty_datas.map(m=>[m.level,m.xp]),[[6,216],[7,343],[8,512],[9,729],[10,1271]]);
    const learned = ['AttackCry','AttackFlail','AttackBelch'];
    assert.deepEqual(result.attacks_to_learn,[{owned_morty_id:f.owned_morty_id,attacks_available:learned.map(attack_id=>({attack_id}))}]);
    assert.deepEqual(await credits(),{MortyLevelUp:20,PlayerLevelUp:5,BattleCompletePvP:1,BattleWinPvP:1});
    assert.equal(f.events.filter(([key])=>key==='challenge:complete').length,1);
    assert.deepEqual(f.foreign,[]);

    const [{secret,player_id}] = await query('SELECT secret,player_id FROM users');
    env.world.activeSseConnections.delete(player_id);
    const login = await post('/user/login',{secret,consent_identifier:randomUUID()});
    const url = new URL(login.body.session_url);
    const live = await openStream(env,t,url.pathname+url.search);
    const {session_id} = live.messages.find(([name])=>name==='session:start')[1];
    const profile = async ()=>(await post('/session/player-details',{session_id})).body;
    const saved = await profile();
    for (const [key,value] of Object.entries(final)) assert.equal(saved[key],value);
    assert.deepEqual(saved.owned_morties,award.owned_morty_datas.slice(-1));
    assert.equal(saved.challenge_reward,true);
    assert.equal((await post('/session/join-room',{session_id,world_id:'1'})).status,200);
    const selected = ['AttackOutburst',...learned];
    assert.equal((await learn({...f,session_id},selected)).status,200);
    const board = (await post('/session/challenge/list',{session_id})).body;
    const completed = board.filter(r=>r.progress===r.target);
    assert.equal(completed.length,2);
    const claim = challenge_id=>post('/session/challenge/claim-reward',{session_id,challenge_id});
    for (const [i,row] of completed.entries()) {
        const paid = await claim(row.challenge_id);
        assert.equal(paid.status,200);
        assert.equal(paid.body.challenge_reward,i===0);
        assert.equal((await claim(row.challenge_id)).status,409);
    }
    const after = await profile();
    assert.equal(after.coins,saved.coins+1750);
    assert.equal(after.challenge_reward,false);
    assert.deepEqual(after.owned_morties[0].owned_attacks.map(a=>a.attack_id),selected);
    await live.close();
    await until(()=>!env.world.activeSseConnections.has(player_id));
});

test('campaign room bot HP matches battle starts and rematches without exposing growth inputs',async t=>{
    process.env.PM_NODE_BOTS = 'campaign-v1';
    t.after(()=>{delete process.env.PM_NODE_BOTS;});
    const session_id = randomUUID();
    await register();
    const [{player_id}] = await query('SELECT player_id FROM users');
    await query("UPDATE users SET session_id=?",[session_id]);
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('preview','1','1')");
    const events = [];
    env.world.activeSseConnections.set(player_id,(name,data)=>events.push([name,JSON.parse(data)]));
    const joined = await post('/session/join-room',{session_id,world_id:'1'});
    assert.equal(joined.status,200);
    for (const bot of joined.body.bots) {
        const {bot_id,placement:[x,y]} = bot;
        env.world.livePlayerPositions.set(player_id,{roomId:'preview',x,y});
        let previous;
        for (let i=0;i<2;i++) {
            assert.equal((await post('/session/battle-bot',{session_id,bot_id})).status,200);
            const {battle_id,opponent} = events.findLast(([name])=>name==='battle:start')[1];
            assert.equal(opponent.level,bot.level);
            assert.equal(opponent.owned_morties.length,bot.owned_morties.length);
            for (const [index,member] of opponent.owned_morties.entries()) {
                const preview = bot.owned_morties[index];
                assert.deepEqual(Object.keys(preview).sort(),['hp','morty_id','owned_morty_id','variant']);
                assert.equal(member.morty_id,preview.morty_id);
                assert.equal(member.hp_stat,preview.hp);
                assert.equal(member.hp,preview.hp);
                assert.ok(member.owned_attacks.every(a=>a.pp===a.pp_stat));
                assert.notEqual(member.owned_morty_id,previous?.[index].owned_morty_id);
                if (previous) assert.deepEqual(member,{...previous[index],owned_morty_id:member.owned_morty_id});
            }
            previous = opponent.owned_morties;
            assert.equal((await post('/session/battle/move',{session_id,battle_id,type:'RUN'})).status,200);
        }
    }
    const refreshed = await post('/session/room-details',{session_id});
    assert.deepEqual(refreshed.body.bots,joined.body.bots);
});

test('campaign room refresh and fresh SSE use the combat level cap for bot previews',async t=>{
    process.env.PM_NODE_BOTS = 'campaign-v1';
    t.after(()=>{delete process.env.PM_NODE_BOTS;});
    await register();
    const session_id = randomUUID();
    await query("UPDATE users SET session_id=?,room_id='summit',state='WORLD',level=100",[session_id]);
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('summit','1','1')");
    // Force rolls into the +2 level range.
    const random = Math.random;
    t.mock.method(Math,'random',()=>0.8+random()*0.19);
    const {body,status} = await post('/session/room-details',{session_id});
    assert.equal(status,200);
    assert.equal(body.bots.length,3);
    const token = require('jsonwebtoken').sign({session_id},'local-fixture');
    const live = await openStream(env,t,'/sse?token='+encodeURIComponent(token));
    const events = ()=>live.messages.filter(([name])=>name==='room:bot-added').map(([,bot])=>bot);
    await until(()=>events().length===3);
    for (const bot of body.bots) {
        assert.equal(bot.level,100);
        const visible = events().find(b=>b.bot_id===bot.bot_id);
        assert.equal(visible.level,100);
        assert.deepEqual(visible.owned_morties,bot.owned_morties);
        assert.doesNotMatch(JSON.stringify(visible),/ivs|evs|owned_attacks/);
    }
});

test('campaign bot late READY abandons the reservation without a turn or XP',async t=>{
    const f = await campaignBot(t,[5]);
    const battle = env.battles.get(f.battle_id);
    assert.ok(battle.readyBy>Date.now());
    battle.readyBy = Date.now()-1;
    assert.equal((await f.ready()).status,409);
    assert.equal(f.spawn.state,'WORLD');
    assert.equal(env.battles.has(f.battle_id),false);
    assert.deepEqual(f.turns().map(turn=>turn.outcome),['ABANDONED']);
    assert.equal((await f.move()).status,404);
    assert.deepEqual(await query('SELECT outcome,turn_number FROM wild_encounters WHERE battle_id=?',[f.battle_id]),
        [{outcome:'ABANDONED',turn_number:0}]);
    assert.deepEqual(await query('SELECT * FROM bot_xp_awards WHERE battle_id=?',[f.battle_id]),[]);
});

test('automatic weekly trainer objective reaches 100, pays once and rotates out at the cap',async t=>{
    process.env.PM_NODE_BOTS = 'campaign-v1';
    t.after(()=>{ delete process.env.PM_NODE_BOTS; });
    const {draw,periods} = require('../lib/challenges');
    const [{now}] = await query('SELECT UNIX_TIMESTAMP() AS now');
    const {weekly} = periods(now);
    const hasLevel = (player,end,level)=>draw(player,'weekly',end,true,level).some(r=>r.tag==='PlayerLevelUp');
    // Ensure the next draw would also select this objective at an eligible level.
    const player = Array.from({length:256},()=>randomUUID()).find(id=>
        hasLevel(id,weekly,95) && hasLevel(id,weekly+604800,95));
    assert.ok(player);
    assert.ok(!hasLevel(player,weekly,96));
    let sequence = 0;
    const uuid = t.mock.method(require('node:crypto'),'randomUUID',()=>++sequence===2?player:randomUUID());
    const f = await botFixture([{morty_id:'MortyMortox',level:100,variant:'Normal'}],async ()=>{
        await query('UPDATE users SET level=95,xp=446500,xp_lower=446500,xp_upper=456000');
        await query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',8)",[player]);
    });
    uuid.mock.restore();
    const {session_id,owned_morty_id,bot_id} = f;
    const call = (path,args={})=>post('/session/'+path,{session_id,...args});
    const list = async ()=>{
        const response = await call('challenge/list');
        assert.equal(response.status,200);
        assert.equal(response.body.length,9);
        return response.body;
    };
    const goal = (await list()).find(r=>r.tag==='PlayerLevelUp');
    assert.deepEqual([goal.is_daily,goal.progress,goal.target],[false,0,5]);
    const profile = async ()=>(await call('player-details')).body;
    const {coins} = await profile();
    let xp = 446500;
    for (const [index,level] of [95,96,97,98,98,99,100,100].entries()) {
        if (index) assert.equal((await call('battle-bot',{bot_id})).status,200);
        const battle_id = index ? f.events.findLast(([name])=>name==='battle:start')[1].battle_id : f.battle_id;
        assert.equal((await call('battle/ready',{battle_id})).status,200);
        const move = {battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMrMeeseek'};
        const start = f.events.length;
        assert.equal((await call('battle/move',move)).status,200);
        assert.equal((await call('battle/move',move)).status,404);
        const frames = f.events.slice(start);
        const result = frames.find(([name])=>name==='battle:turn-result')[1];
        assert.equal(result.outcome,'WIN');
        const award = result.player_datas.player.player_xp_datas;
        const earned = Math.min(7714,495000-xp);
        xp += earned;
        if (earned) assert.deepEqual([award.xp_earned,award.player_datas],[earned,[{
            level,xp,xp_lower:50*level*(level-1),xp_upper:50*level*(level+1)
        }]]);
        else assert.equal(award,undefined);
        const saved = await profile();
        assert.deepEqual([saved.level,saved.xp,saved.coins],[level,xp,coins]);
        assert.equal(saved.owned_items.find(row=>row.item_id==='ItemMrMeeseek')?.quantity ?? 0,7-index);
        const [receipt] = await query('SELECT trainer_xp FROM bot_xp_awards WHERE battle_id=?',[battle_id]);
        assert.equal(receipt.trainer_xp,earned);
        const current = (await list()).find(r=>r.challenge_id===goal.challenge_id);
        assert.equal(current.progress,level-95);
        if (index===6) assert.equal(frames.filter(([name])=>name==='challenge:complete').length,1);
        if (index===7) assert.ok(!frames.some(([name])=>name==='challenge:complete'));
    }
    assert.deepEqual(f.foreign,[]);
    const claim = ()=>call('challenge/claim-reward',{challenge_id:goal.challenge_id});
    const replies = await Promise.all([claim(),claim()]);
    assert.deepEqual(replies.map(r=>r.status).sort(),[200,409]);
    assert.equal((await profile()).coins,coins+1000);
    const db = await env.pool.getConnection();
    const acquire = t.mock.method(env.pool,'getConnection',async ()=>db);
    t.mock.method(db,'release',()=>{});
    try {
        await db.query('SET timestamp=?',[weekly]);
        const next = await list();
        assert.equal(next.filter(r=>!r.is_daily).length,4);
        assert.ok(next.every(r=>r.tag!=='PlayerLevelUp' && r.challenge_id!==goal.challenge_id));
        assert.equal((await claim()).status,409);
    } finally {
        acquire.mock.restore();
        db.destroy();
    }
});

test('Meeseeks knockout clears poison in the item frame and the bot roster before switching',async t=>{
    const attack_id = 'AttackNoxiousFumes';
    const pp = require('../lib/attack-ap.json')[attack_id];
    const f = await campaignBot(t,[5,5],async ()=>{
        await query('UPDATE owned_morties SET attacks_array=?',[JSON.stringify([{attack_id,pp,pp_stat:pp,position:0}])]);
        await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemMrMeeseek',1 FROM users");
    });
    const {session_id,battle_id,owned_morty_id} = f;
    assert.equal((await f.ready()).status,200);
    assert.equal((await post('/session/battle/move',{session_id,battle_id,owned_morty_id,
        type:'ATTACK',move_id:attack_id})).status,200);
    const roster = async ()=> (await query('SELECT current_json FROM wild_encounters WHERE battle_id=?',[battle_id]))[0].current_json;
    const [poisoned,next] = await roster();
    assert.equal(poisoned.is_poisoned,true);
    assert.equal((await f.ready()).status,200);
    assert.equal((await f.use('ItemMrMeeseek')).status,200);
    const turn = f.turns()[1];
    assert.deepEqual(turn.turn_datas.map(a=>a.type),['ITEM','SWITCH','NONE']);
    const [item] = turn.turn_datas;
    assert.equal(item.effect_value,poisoned.hp);
    assert.deepEqual(item.defender_morty_datas,[{owned_morty_id:poisoned.owned_morty_id,hp:0,
        is_poisoned:false,is_paralysed:false}]);
    const expected = [{...poisoned,hp:0,is_poisoned:false,is_paralysed:false},next];
    assert.deepEqual(await roster(),expected);
    assert.deepEqual(turn.player_datas.opponent.owned_morties,expected);
    assert.equal(turn.player_datas.opponent.active_owned_morty,next.owned_morty_id);
    assert.equal((await f.use('ItemMrMeeseek')).status,409);
    assert.equal((await f.move('RUN')).status,200);
});

async function seedFixture(t) {
    const runtime=require('../lib/runtime');
    runtime.levelSeedFixture=true;
    t.after(()=>{delete runtime.levelSeedFixture;});
    const f=await battleFixture();
    env.battles.clear();
    const item_id='ItemMegaSeedLevelUp';
    const [{player_id}]=await query('SELECT player_id FROM users');
    await query('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,1)',[player_id,item_id]);
    await assign('daily','ChallengeLevelMorty','ChallengeItemUseNumber3');
    const use=(extra={})=>post('/session/use-item',{session_id:f.session_id,owned_morty_id:f.owned_morty_id,item_id,...extra});
    const stock=async()=>(await query('SELECT quantity FROM owned_items WHERE item_id=?',[item_id]))[0].quantity;
    return {...f,use,stock,item_id};
}

test('occupied inventory requires explicit seed fixtures and keeps battle guards',async t=>{
    const f=await seedFixture(t);
    const runtime=require('../lib/runtime');
    const item_id='ItemMegaSeedSpeed';
    await query("UPDATE users SET state='OCCUPIED'");
    await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,?,1 FROM users",[item_id]);
    assert.equal((await f.use({item_id})).status,400);
    runtime.statSeedFixture=true;
    t.after(()=>{delete runtime.statSeedFixture;});
    const [{player_id}]=await query('SELECT player_id FROM users');
    env.battles.set('active',{player_id,state:'ACTIVE'});
    assert.equal((await f.use()).status,409);
    assert.equal((await f.use({item_id})).status,409);
    env.battles.clear();
    assert.equal((await f.use({item_id})).status,200);
    assert.equal((await f.use()).status,200);
    assert.equal(await f.stock(),0);
});

test('level seed rehearsal spends the last seed once, preserves AP and offers a new attack',async t=>{
    const f=await seedFixture(t);
    const slot={attack_id:'AttackOutburst',pp:0,pp_stat:12,position:2};
    await query('UPDATE owned_morties SET hp=17,attacks_array=?',[JSON.stringify([slot])]);
    const [before]=await query('SELECT * FROM morty_growth');
    const results=await Promise.all([f.use(),f.use()]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    const {body}=results.find(r=>r.status===200);
    assert.deepEqual(body.owned_items,[{item_id:f.item_id,quantity:0}]);
    assert.equal(body.effect_value,6,'Unity formats the new level, not the gain');
    assert.equal(body.is_success,true);
    const [m]=body.owned_morties;
    assert.deepEqual([m.level,m.xp,m.xp_lower,m.xp_upper,m.hp,m.hp_stat,m.attack_stat,m.defence_stat,m.speed_stat],
        [6,216,216,343,19,23,12,12,11]);
    assert.deepEqual(m.owned_attacks,[slot]);
    assert.deepEqual(body.attacks_to_learn,[{owned_morty_id:f.owned_morty_id,attacks_available:[{attack_id:'AttackCry'}]}]);
    assert.deepEqual(await query('SELECT * FROM morty_growth'),[before]);
    assert.deepEqual(await credits(),{UseItemNumber:1,MortyLevelUp:1});
    assert.equal(await f.stock(),0);
    assert.deepEqual((await post('/session/player-details',{session_id:f.session_id})).body.owned_morties[0].xp,216);
    assert.equal((await learn(f,['AttackCry',null,'AttackOutburst'])).status,200);
    assert.equal((await persistedAttacks()).find(a=>a.attack_id==='AttackOutburst').pp,0);
});

test('level seed announces 19 and keeps a full move set until Rush is accepted',async t=>{
    const f=await seedFixture(t);
    const ids=['AttackOutburst','AttackCry','AttackFlail','AttackBelch'];
    const attacks=ids.map((attack_id,position)=>({
        attack_id,position,pp:[7,7,5,12][position],pp_stat:[12,18,10,18][position]
    }));
    await query("UPDATE users SET state='OCCUPIED'");
    await env.pool.query('UPDATE owned_morties SET ?',[{
        ...growth.stats('MortyDefault',18,growth.initial('MortyDefault')),level:18,hp:41,
        xp:5832,xp_lower:5832,xp_upper:6859,attacks_array:JSON.stringify(attacks)
    }]);
    const {session_id,owned_morty_id}=f;
    const {body}=await f.use();
    assert.equal(body.effect_value,19);
    assert.deepEqual(body.attacks_to_learn,[{owned_morty_id,attacks_available:[{attack_id:'AttackRush'}]}]);
    assert.deepEqual(await persistedAttacks(),attacks);
    ids[1]='AttackRush';
    const accept=()=>post('/session/owned_morties/learn-attacks',{session_id,morty_labs:false,
        owned_morties:[{owned_morty_id,attack_ids:ids}]});
    assert.equal((await accept()).status,200);
    assert.equal((await accept()).status,200);
    attacks[1]={attack_id:'AttackRush',position:1,pp:8,pp_stat:8};
    const profile=(await post('/session/player-details',{session_id})).body;
    assert.equal(profile.owned_morties[0].level,19);
    assert.deepEqual(profile.owned_morties[0].owned_attacks,attacks);
    assert.deepEqual(await query('SELECT attack_id,pp FROM morty_attack_ap'),[{attack_id:'AttackCry',pp:7}]);
    assert.equal(await f.stock(),0);
    assert.deepEqual(await credits(),{UseItemNumber:1,MortyLevelUp:1});
});

test('level seed rehearsal rolls back late failures and rejects unverifiable growth',async t=>{
    const f=await seedFixture(t);
    assert.equal((await f.use({session_id:randomUUID()})).status,401);
    assert.equal((await f.use({owned_morty_id:randomUUID()})).status,404);
    f.seed();
    assert.equal((await f.use()).status,409);
    env.battles.clear();
    await query("CREATE TRIGGER reject_seed BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await f.use()).status,500); }
    finally { await query('DROP TRIGGER reject_seed'); }
    await query('DELETE FROM morty_growth');
    assert.equal((await f.use()).status,409);
    assert.equal(await f.stock(),1);
    assert.deepEqual(await credits(),{});
    assert.deepEqual(await query('SELECT level,xp FROM owned_morties'),[{level:5,xp:200}]);
});

test('level seed rehearsal keeps a fainted Morty down at 100 and declines another seed',async t=>{
    const f=await seedFixture(t);
    const stats=growth.stats('MortyDefault',99,growth.initial('MortyDefault'));
    await env.pool.query('UPDATE owned_morties SET ?',[{...stats,hp:0,level:99,xp:999999,xp_lower:99**3,xp_upper:100**3}]);
    await query('UPDATE owned_items SET quantity=2 WHERE item_id=?',[f.item_id]);
    const result=await f.use();
    assert.equal(result.status,200);
    const [m]=result.body.owned_morties;
    assert.deepEqual([m.level,m.hp,m.xp,m.xp_lower,m.xp_upper],[100,0,1000000,1000000,101**3]);
    assert.equal((await f.use()).status,409);
    assert.equal(await f.stock(),1);
    assert.deepEqual(await credits(),{UseItemNumber:1,MortyLevelUp:1});
});

test('raid stat seed rehearsal stacks bonuses without changing XP, HP, AP or IVs and EVs',async t=>{
    const f=await seedFixture(t);
    await assign('weekly','ChallengeItemUseNumber40');
    const runtime=require('../lib/runtime');
    const [{player_id}]=await query('SELECT player_id FROM users');
    for (const [stat,n] of [['Attack',2],['Defence',1],['Speed',1]]) {
        await query('INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,?,?)',[player_id,'ItemMegaSeed'+stat,n]);
    }
    const use=stat=>f.use({item_id:'ItemMegaSeed'+stat});
    assert.equal((await use('Attack')).status,400);
    runtime.statSeedFixture=true;
    t.after(()=>{delete runtime.statSeedFixture;});
    const read=async()=>(await query('SELECT * FROM owned_morties'))[0];
    const before=await read();
    const original=await growth.read(env.pool,before);
    const [a,b]=await Promise.all([use('Attack'),use('Attack')]);
    assert.deepEqual([a.status,b.status],[200,200]);
    assert.equal(a.body.effect_value,10);
    assert.deepEqual([a,b].map(r=>r.body.owned_items[0].quantity).sort(),[0,1]);
    const pair=await Promise.all([use('Speed'),use('Speed')]);
    assert.deepEqual(pair.map(r=>r.status).sort(),[200,409]);
    assert.equal(pair.find(r=>r.status===200).body.effect_value,5);
    const defence=await use('Defence');
    assert.equal(defence.status,200);
    assert.deepEqual(defence.body.attacks_to_learn,[]);
    assert.deepEqual(await read(),{...before,attack_stat:31,defence_stat:21,speed_stat:15});
    const inputs={...original,bonuses:{attack:20,defence:10,speed:5}};
    assert.deepEqual(await growth.read(env.pool,await read()),inputs);
    assert.deepEqual(await templateProgress(),{ChallengeItemUseNumber3:3,ChallengeItemUseNumber40:4,ChallengeLevelMorty:0});
    assert.equal((await f.use()).status,200);
    const raised=await read();
    assert.deepEqual([raised.level,raised.attack_stat,raised.defence_stat,raised.speed_stat],[6,32,22,16]);
    delete runtime.statSeedFixture;
    const migration=require('node:fs').readFileSync(require.resolve('../migrations/020-seed-bonuses.sql'),'utf8');
    await env.pool.query(migration);
    assert.deepEqual(await growth.read(env.pool,raised),inputs);
    const profile=(await post('/session/player-details',{session_id:f.session_id})).body;
    assert.deepEqual(profile.owned_morties.map(m=>[m.attack_stat,m.defence_stat,m.speed_stat]),[[32,22,16]]);
    assert.doesNotMatch(JSON.stringify(profile),/bonuses|ivs|evs/);
    assert.equal((await use('Attack')).status,400);
    assert.deepEqual(await templateProgress(),{ChallengeItemUseNumber3:3,ChallengeItemUseNumber40:5,ChallengeLevelMorty:1});
});

test('stat seed rehearsal cannot spend on a failed bonus write, damaged receipt or reserved Morty',async t=>{
    const f=await seedFixture(t);
    const runtime=require('../lib/runtime');
    runtime.statSeedFixture=true;
    t.after(()=>{delete runtime.statSeedFixture;});
    const item_id='ItemMegaSeedAttack';
    await query('INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,?,1 FROM users',[item_id]);
    const use=()=>f.use({item_id});
    await query("UPDATE owned_morties SET is_trading_locked='true'");
    assert.equal((await use()).status,409);
    await query("UPDATE owned_morties SET is_trading_locked='false'");
    await query("CREATE TRIGGER reject_bonus BEFORE UPDATE ON morty_growth FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { assert.equal((await use()).status,500); }
    finally { await query('DROP TRIGGER reject_bonus'); }
    await query('UPDATE morty_growth SET seed_bonuses=?',[JSON.stringify({attack:0,defence:-1,speed:0})]);
    assert.equal((await use()).status,409);
    assert.deepEqual(await query('SELECT quantity FROM owned_items WHERE item_id=?',[item_id]),[{quantity:1}]);
    assert.deepEqual(await query('SELECT attack_stat FROM owned_morties'),[{attack_stat:11}]);
    assert.deepEqual(await credits(),{});
});

test('reserve validation preserves a trainer knockout window and credits the valid replacement',async t=>{
    let broken,valid;
    const f=await campaignBot(t,[5],async()=>{
        const [{player_id,owned_morty_id}]=await query('SELECT player_id,owned_morty_id FROM owned_morties');
        await query('UPDATE owned_morties SET hp=1');
        ({broken,valid}=await require('./event-reserves')(query,player_id,owned_morty_id));
        await query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',1)",[player_id]);
    });
    const {battle_id,session_id,owned_morty_id}=f;
    await f.ready();
    assert.equal((await f.move()).status,200);
    assert.equal(f.turns()[0].outcome,'FORCE_SWITCH');
    await f.ready();
    const swap=move_id=>post('/session/battle/move',{session_id,battle_id,owned_morty_id,type:'SWITCH',move_id});
    assert.equal((await swap(broken)).status,409);
    assert.equal(f.turns().length,1);
    assert.equal((await swap(valid)).status,200);
    assert.deepEqual(f.turns()[1].turn_datas.map(d=>d.type),['SWITCH']);
    await f.ready();
    assert.equal((await post('/session/battle/move',{session_id,battle_id,owned_morty_id:valid,
        type:'ITEM',move_id:'ItemMrMeeseek'})).status,200);
    assert.equal(f.turns()[2].outcome,'WIN');
    const [award]=await query('SELECT m.owned_morty_id,a.trainer_xp FROM bot_xp_awards a JOIN owned_morties m ON m.id=a.owned_row_id');
    assert.equal(award.owned_morty_id,valid);
    assert.ok(award.trainer_xp>0);
    assert.equal(f.foreign.length,0);
});

for (const mode of ['rollback','commit','outage']) for (const box of [false,true])
test('bot victory confirmation with '+(box?'Meeseeks Box':'attack')+' after '+mode,async t=>{
    const f = await botFixture(undefined,async()=>{
        if (box) await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemMrMeeseek',2 FROM users");
    });
    await assign('daily','ChallengeLevelMorty','ChallengeItemUseNumber3');
    await assign('weekly','ChallengePvPWin','ChallengePvPComplete50','ChallengeLevelPlayer');
    await query("UPDATE challenge_assignments SET progress=target-1 WHERE tag='BattleWinPvP'");
    const use = box ? ()=>post('/session/battle/move',{session_id:f.session_id,battle_id:f.battle_id,
        owned_morty_id:f.owned_morty_id,type:'ITEM',move_id:'ItemMrMeeseek'}) : ()=>f.move();
    const stock = async()=>box ? (await query("SELECT quantity FROM owned_items WHERE item_id='ItemMrMeeseek'"))[0].quantity :
        (await persistedAttacks())[0].pp;
    require('./commit-fault')(t,mode!=='rollback',mode==='outage'?env.pool:null);
    assert.equal((await use()).status,mode==='commit'?200:500);
    if (mode==='rollback') {
        assert.deepEqual(f.events,[]);
        assert.equal(await stock(),box?2:12);
        assert.deepEqual(await credits(),{BattleWinPvP:49});
        assert.equal((await use()).status,200);
    }
    assert.equal((await use()).status,404);
    assert.equal(env.battles.has(f.battle_id),false);
    assert.equal(env.world.SpawnedBots.get('test')[0].state,'WORLD');
    assert.equal(await stock(),box?1:11);
    assert.deepEqual(await query('SELECT battle_id,xp_earned,trainer_xp FROM bot_xp_awards'),
        [{battle_id:f.battle_id,xp_earned:53,trainer_xp:53}]);
    assert.deepEqual(await credits(),{BattleWinPvP:50,BattleCompletePvP:1,PlayerLevelUp:1,MortyLevelUp:1,
        ...(box?{UseItemNumber:1}:{})});
    const {body} = await post('/session/player-details',{session_id:f.session_id});
    assert.deepEqual([body.xp,body.owned_morties[0].xp],[133,253]);
    assert.deepEqual(f.foreign,[]);
    const turns = f.events.filter(([name])=>name==='battle:turn-result').map(([,data])=>data.outcome);
    assert.deepEqual(turns,mode==='outage'?[]:['WIN']);
    assert.equal(f.events.filter(([name])=>name==='challenge:complete').length,mode==='outage'?0:1);
    const [{challenge_id}] = await query("SELECT challenge_id FROM challenge_assignments WHERE tag='BattleWinPvP'");
    const claim = ()=>post('/session/challenge/claim-reward',{session_id:f.session_id,challenge_id});
    assert.deepEqual((await Promise.all([claim(),claim()])).map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(await query("SELECT quantity FROM owned_items WHERE item_id='ItemMegaSeedSpeed'"),[{quantity:1}]);
});

for (const persisted of [false,true]) test('wild victory confirmation after lost commit reply '+persisted,async t=>{
    const f = await battleFixture();
    require('./commit-fault')(t,persisted);
    assert.equal((await f.move()).status,persisted?200:500);
    if (!persisted) {
        assert.deepEqual(f.events,[]);
        assert.equal((await persistedAttacks())[0].pp,12);
        assert.equal((await f.move()).status,200);
    }
    assert.equal((await f.move()).status,404);
    assert.deepEqual(await query('SELECT xp_earned FROM wild_xp_awards'),[{xp_earned:35}]);
    assert.deepEqual(await query('SELECT xp FROM owned_morties'),[{xp:235}]);
    assert.equal((await persistedAttacks())[0].pp,11);
    assert.deepEqual(f.events.map(([name])=>name),['battle:turn-result']);
    assert.deepEqual(f.foreign,[]);
});

test('bot victory confirmation delivers a private win on SSE and survives a new login',async t=>{
    const f = await botFixture();
    await assign('weekly','ChallengePvPWin');
    await query("UPDATE challenge_assignments SET progress=target-1 WHERE tag='BattleWinPvP'");
    const [{secret}] = await query('SELECT secret FROM users');
    const live = await require('./stream').stream(env,t,f.session_id);
    require('./commit-fault')(t,true);
    assert.equal((await f.move()).status,200);
    await until(()=>live.messages.some(([name])=>name==='battle:turn-result'));
    assert.equal((await f.move()).status,404);
    const wins = live.messages.filter(([name])=>name==='battle:turn-result');
    assert.equal(wins.length,1);
    assert.equal(wins[0][1].outcome,'WIN');
    assert.equal(wins[0][1].player_datas.player.player_xp_datas.xp_earned,53);
    assert.equal(live.messages.filter(([name])=>name==='challenge:complete').length,1);
    assert.deepEqual(f.foreign,[]);
    await live.close();
    const {body} = await post('/user/login',{secret,consent_identifier:randomUUID()});
    const url = new URL(body.session_url);
    const next = await openStream(env,t,url.pathname+url.search);
    const session_id = next.messages.find(([name])=>name==='session:start')[1].session_id;
    assert.notEqual(session_id,f.session_id);
    const profile = (await post('/session/player-details',{session_id})).body;
    assert.deepEqual([profile.xp,profile.owned_morties[0].xp],[133,253]);
    assert.ok(!next.messages.some(([name])=>name==='battle:turn-result'));
    await next.close();
});

test('wild victory confirmation retires the encounter on a second database outage',async t=>{
    const f = await battleFixture();
    require('./commit-fault')(t,true,env.pool);
    assert.equal((await f.move()).status,500);
    assert.equal((await f.move()).status,404);
    assert.deepEqual(f.events,[]);
    assert.equal((await persistedAttacks())[0].pp,11);
    assert.deepEqual(await query('SELECT xp_earned FROM wild_xp_awards'),[{xp_earned:35}]);
});

for (const persisted of [false,true]) test('older bot victory credits both objectives once after lost commit reply '+persisted,async t=>{
    const f=await botFixture(undefined,async()=>{
        await query('DELETE FROM trainer_growth');
        await query('DELETE FROM morty_growth');
    });
    await assign('weekly','ChallengePvPWin','ChallengePvPComplete50','ChallengeLevelPlayer');
    await assign('daily','ChallengePvPComplete');
    await query("UPDATE challenge_assignments SET progress=49 WHERE tag='BattleWinPvP'");
    require('./commit-fault')(t,persisted);
    assert.equal((await f.move()).status,persisted?200:500);
    if (!persisted) {
        assert.deepEqual(f.events,[]);
        assert.deepEqual(await credits(),{BattleWinPvP:49});
        assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
        assert.equal((await persistedAttacks())[0].pp,12);
        assert.equal((await f.move()).status,200);
    }
    assert.equal((await f.move()).status,404);
    assert.deepEqual(await templateProgress(),{ChallengePvPWin:50,ChallengePvPComplete:1,
        ChallengePvPComplete50:1,ChallengeLevelPlayer:0});
    assert.equal((await persistedAttacks())[0].pp,11);
    assert.equal(f.events.filter(([name])=>name==='challenge:complete').length,1);
    assert.deepEqual(f.foreign,[]);
    const win=f.events.at(-1)[1].player_datas.player;
    assert.equal(win.player_xp_datas.xp_earned,68);
    assert.deepEqual(await query('SELECT battle_id,xp_earned,trainer_xp FROM bot_xp_awards'),
        [{battle_id:f.battle_id,xp_earned:win.xp_datas[0].xp_earned,trainer_xp:68}]);
    assert.deepEqual(await query('SELECT * FROM trainer_growth'),[]);
    assert.deepEqual(await query('SELECT * FROM morty_growth'),[]);
    const [{challenge_id}] = await query("SELECT challenge_id FROM challenge_assignments WHERE tag='BattleWinPvP'");
    const claim = ()=>post('/session/challenge/claim-reward',{session_id:f.session_id,challenge_id});
    assert.deepEqual((await Promise.all([claim(),claim()])).map(r=>r.status).sort(),[200,409]);
    assert.deepEqual(await query("SELECT quantity FROM owned_items WHERE item_id='ItemMegaSeedSpeed'"),[{quantity:1}]);
});

for (const campaign of [true,false]) test('room bot admission validates enrolled trainer XP, campaign '+campaign,async t=>{
    if (campaign) {
        process.env.PM_NODE_BOTS='campaign-v1';
        t.after(()=>{delete process.env.PM_NODE_BOTS;});
    }
    const {session_id,events}=await battleFixture();
    env.battles.clear();
    const [{player_id}]=await query('SELECT player_id FROM users');
    await query("INSERT INTO room_ids (room_id,world_id,zone_id) VALUES ('test','1','1')");
    const bot_id=randomUUID();
    const bot={bot_id,level:5,state:'WORLD',username:'Bot',player_avatar_id:'AvatarRickDefault',placement:[2,2],
        owned_morties:[{owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:20}]};
    env.world.livePlayerPositions.set(player_id,{roomId:'test',x:2,y:2});
    env.world.SpawnedBots.set('test',[bot]);
    const enter=()=>post('/session/battle-bot',{session_id,bot_id});
    await query('UPDATE users SET xp_upper=64');
    assert.equal((await enter()).status,409);
    await query("UPDATE users SET xp_upper=100");
    await query("UPDATE trainer_growth SET player_id='other'");
    assert.equal((await enter()).status,409);
    assert.equal(bot.state,'WORLD');
    assert.deepEqual(events,[]);
    assert.equal(env.battles.size,0);
    await query('UPDATE trainer_growth SET player_id=?',[player_id]);
    assert.equal((await enter()).status,200);
    assert.equal(events[0][0],'battle:start');
});

for (const mode of ['wild','campaign bot','older bot']) test('inconsistent lead growth blocks '+mode+' before spawn or credit',async t=>{
    if (mode==='campaign bot') {
        process.env.PM_NODE_BOTS='campaign-v1';
        t.after(()=>{ delete process.env.PM_NODE_BOTS; });
    }
    const {session_id,events,foreign}=await battleFixture();
    env.battles.clear();
    const [{player_id}]=await query('SELECT player_id FROM users');
    await query("INSERT INTO room_ids (room_id,world_id,zone_id) VALUES ('test','1','1')");
    await assign('daily','ChallengeWildMorty');
    const id=randomUUID();
    const wild=mode==='wild';
    const spawn={state:'WORLD',placement:[2,2],...(wild ? {wild_morty_id:id,morty_id:'MortyScruffy'} :
        {bot_id:id,level:5,username:'Bot',player_avatar_id:'AvatarRickDefault',
            owned_morties:[{owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:20}]})};
    env.world.livePlayerPositions.set(player_id,{roomId:'test',x:2,y:2});
    (wild ? env.world.SpawnedMorties : env.world.SpawnedBots).set('test',[spawn]);
    const enter=()=>wild ? post('/session/battle-wild-morty',{session_id,wild_morty_id:id}) :
        post('/session/battle-bot',{session_id,bot_id:id});
    const [saved]=await query('SELECT * FROM owned_morties');
    const [record]=await query('SELECT * FROM morty_growth');
    const dex=await query('SELECT * FROM mortydex');
    for (const [write,repair] of [
        ['UPDATE owned_morties SET xp=xp_upper','UPDATE owned_morties SET xp=200'],
        ['UPDATE owned_morties SET attack_stat=attack_stat+1','UPDATE owned_morties SET attack_stat=attack_stat-1'],
        ["UPDATE morty_growth SET species='MortyScruffy'","UPDATE morty_growth SET species='MortyDefault'"],
        ["UPDATE morty_growth SET ivs='null'",'UPDATE morty_growth SET ivs=?']
    ]) {
        await query(write);
        assert.equal((await enter()).status,409,write);
        assert.equal(spawn.state,'WORLD');
        assert.equal(env.battles.size,0);
        assert.deepEqual(events,[]);
        assert.deepEqual(foreign,[]);
        assert.deepEqual(await query('SELECT * FROM wild_encounters'),[]);
        assert.deepEqual(await query('SELECT * FROM mortydex'),dex);
        assert.deepEqual(await templateProgress(),{ChallengeWildMorty:0});
        await query(repair,repair.endsWith('?')?[record.ivs]:[]);
    }
    assert.deepEqual(await query('SELECT * FROM owned_morties'),[saved]);
    assert.equal((await enter()).status,200);
    assert.equal(events[0][0],'battle:start');
    assert.equal((await templateProgress()).ChallengeWildMorty,wild?1:0);
});

for (const [subject,points] of [['target',0],['donor',0],['donor',2]])
test('absorption protects inconsistent '+subject+' growth at '+points+' points',async ()=>{
    const {session_id}=await battleFixture();
    env.battles.clear();
    const [{player_id}]=await query('SELECT player_id FROM users');
    const name='MortyScruffy', inputs=growth.initial(name,()=>16);
    const ids={target:randomUUID(),donor:randomUUID()};
    for (const [kind,id] of Object.entries(ids)) {
        const [insert]=await env.pool.query('INSERT INTO owned_morties SET ?',{
            player_id,owned_morty_id:id,morty_id:name,variant:'Normal',level:5,...growth.startingXp(5),
            hp:17,...growth.stats(name,5,inputs),evolution_points:kind==='target'?points:0,attacks_array:'[]'});
        await growth.record(env.pool,insert.insertId,player_id,name,inputs);
    }
    await query('INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,1,?)',[player_id,JSON.stringify(Object.values(ids))]);
    await query('UPDATE owned_morties SET xp=xp_upper WHERE owned_morty_id=?',[ids[subject]]);
    const snapshot=()=>Promise.all(['owned_morties','decks','mortydex','morty_growth','challenge_assignments']
        .map(table=>query('SELECT * FROM '+table+' ORDER BY 1')));
    const before=await snapshot();
    const absorb=()=>post('/session/owned_morties/absorb',{session_id,owned_morty_id:ids.target,absorb_owned_morty_ids:[ids.donor]});
    assert.equal((await absorb()).status,409);
    assert.deepEqual(await snapshot(),before);
    await query('UPDATE owned_morties SET xp=xp_lower WHERE owned_morty_id=?',[ids[subject]]);
    const retry=await absorb();
    assert.equal(retry.status,200);
    assert.deepEqual(retry.body.removed,points?[ids.donor,ids.target]:[ids.donor]);
    assert.equal((await query('SELECT * FROM morty_growth')).length,2);
});

for (const operation of ['edit','evolve','consume']) test('disabled growth protects a recorded Morty during '+operation,async t=>{
    const {session_id}=await battleFixture();
    env.battles.clear();
    const [{player_id}]=await query('SELECT player_id FROM users');
    const inputs=growth.initial('MortyScruffy',()=>16);
    const target=randomUUID(), donor=randomUUID();
    const maxima=require('../lib/attack-ap.json');
    const attacks=['AttackFlail','AttackSlam'].map((attack_id,position)=>({attack_id,position,pp:0,pp_stat:maxima[attack_id]}));
    for (const id of [target,donor]) {
        const [insert]=await env.pool.query('INSERT INTO owned_morties SET ?',{
            player_id,owned_morty_id:id,morty_id:'MortyScruffy',variant:'Normal',level:8,...growth.startingXp(8),
            hp:17,...growth.stats('MortyScruffy',8,inputs),evolution_points:id===target?2:0,
            attacks_array:JSON.stringify(attacks)});
        if (id===(operation==='consume'?donor:target)) await growth.record(env.pool,insert.insertId,player_id,'MortyScruffy',inputs);
    }
    const owner={session_id,owned_morty_id:target};
    assert.equal((await learn(owner,['AttackFlail'])).status,200);
    const snapshot=()=>Promise.all(['owned_morties','morty_growth','morty_attack_ap','legacy_attack_ap','decks','mortydex']
        .map(table=>query('SELECT * FROM '+table+' ORDER BY 1')));
    const prior=await snapshot();
    const run=()=>operation==='edit'?learn(owner,['AttackSlam']):
        post('/session/owned_morties/absorb',{...owner,absorb_owned_morty_ids:[donor]});
    delete process.env.PM_NODE_GROWTH;
    t.after(()=>{process.env.PM_NODE_GROWTH='campaign-v1';});
    assert.equal((await run()).status,409);
    assert.deepEqual(await snapshot(),prior);
    process.env.PM_NODE_GROWTH='campaign-v1';
    const result=await run();
    assert.equal(result.status,200);
    if (operation==='edit') assert.equal(result.body.owned_morties[0].owned_attacks[0].pp,0);
    else assert.equal(result.body.created.morty_id,'MortyUnkempt');
});

for (const record of ['trainer','fighter']) test('disabled growth protects legacy bot awards for enrolled '+record,async t=>{
    const {session_id,events}=await battleFixture();
    env.battles.clear();
    delete process.env.PM_NODE_GROWTH;
    t.after(()=>{process.env.PM_NODE_GROWTH='campaign-v1';});
    const [{player_id}]=await query('SELECT player_id FROM users');
    const [{id}]=await query('SELECT id FROM owned_morties');
    const [trainer]=await query('SELECT * FROM trainer_growth');
    await query("INSERT INTO room_ids (room_id,world_id,zone_id) VALUES ('test','1','1')");
    const bot_id=randomUUID();
    const bot={bot_id,level:5,state:'WORLD',username:'Bot',player_avatar_id:'AvatarRickDefault',placement:[2,2],
        owned_morties:[{owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:20}]};
    env.world.livePlayerPositions.set(player_id,{roomId:'test',x:2,y:2});
    env.world.SpawnedBots.set('test',[bot]);
    const enter=()=>post('/session/battle-bot',{session_id,bot_id});
    if (record==='trainer') await query('DELETE FROM morty_growth');
    else await query('DELETE FROM trainer_growth');
    assert.equal((await enter()).status,409);
    assert.equal(bot.state,'WORLD');
    assert.deepEqual(events,[]);
    await query('DELETE FROM trainer_growth');
    await query('DELETE FROM morty_growth');
    assert.equal((await enter()).status,200);
    const {battle_id,player}=events[0][1];
    assert.equal((await post('/session/battle/ready',{session_id,battle_id})).status,200);
    if (record==='trainer') await env.pool.query('INSERT INTO trainer_growth SET ?',trainer);
    else await growth.record(env.pool,id,player_id,'MortyDefault',growth.initial('MortyDefault'));
    const before=await query('SELECT xp,hp,attacks_array FROM owned_morties');
    const attack=()=>post('/session/battle/move',{session_id,battle_id,type:'ATTACK',move_id:'AttackOutburst',
        owned_morty_id:player.active_owned_morty});
    assert.equal((await attack()).status,409);
    assert.deepEqual(await query('SELECT xp,hp,attacks_array FROM owned_morties'),before);
    assert.deepEqual(await query('SELECT xp FROM users'),[{xp:0}]);
    assert.equal((await post('/session/battle/move',{session_id,battle_id,type:'RUN'})).status,200);
});

for (const record of ['trainer','fighter']) test('disabled growth protects wild capture for enrolled '+record,async t=>{
    const {session_id,owned_morty_id,events,foreign}=await battleFixture();
    env.battles.clear();
    const [{id,player_id}]=await query('SELECT id,player_id FROM owned_morties');
    const [trainer]=await query('SELECT * FROM trainer_growth');
    await query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('test','1','1')");
    const spawn={wild_morty_id:randomUUID(),morty_id:'MortyScruffy',is_shiny:'Normal',placement:[1,1],state:'WORLD'};
    env.world.SpawnedMorties.set('test',[spawn]);
    const enter=()=>post('/session/battle-wild-morty',{session_id,wild_morty_id:spawn.wild_morty_id});
    const ready=battle_id=>post('/session/battle/ready',{session_id,battle_id});
    const move=(battle_id,type,move_id)=>post('/session/battle/move',{session_id,battle_id,type,move_id,owned_morty_id});
    const snapshot=()=>Promise.all(['owned_morties','owned_items','mortydex','decks','morty_growth','trainer_growth']
        .map(table=>query('SELECT * FROM '+table+' ORDER BY 1')));
    delete process.env.PM_NODE_GROWTH;
    t.after(()=>{process.env.PM_NODE_GROWTH='campaign-v1';});
    await query(record==='trainer'?'DELETE FROM morty_growth':'DELETE FROM trainer_growth');
    const initial=await snapshot();
    assert.equal((await enter()).status,409);
    assert.equal(spawn.state,'WORLD');
    assert.equal(env.battles.size,0);
    assert.deepEqual(events,[]);
    assert.deepEqual(await snapshot(),initial);

    // Legacy players on the same schema may still enter. Recheck enrollment at spend time.
    await query('DELETE FROM trainer_growth');
    await query('DELETE FROM morty_growth');
    assert.equal((await enter()).status,200);
    const {battle_id}=events[0][1];
    assert.equal((await ready(battle_id)).status,200);
    if (record==='trainer') await env.pool.query('INSERT INTO trainer_growth SET ?',trainer);
    else await growth.record(env.pool,id,player_id,'MortyDefault',growth.initial('MortyDefault'));
    const before=await snapshot();
    assert.equal((await move(battle_id,'ITEM','ItemMortyChip')).status,409);
    assert.equal((await move(battle_id,'ATTACK','AttackOutburst')).status,409);
    assert.deepEqual(await snapshot(),before);
    assert.ok(!events.some(([name])=>name==='battle:turn-result'));
    assert.equal((await move(battle_id,'RUN')).status,200);
    assert.equal(spawn.state,'WORLD');
    assert.deepEqual(foreign,[]);

    process.env.PM_NODE_GROWTH='campaign-v1';
    assert.equal((await enter()).status,200);
    const next=events.filter(([name])=>name==='battle:start').at(-1)[1].battle_id;
    await query('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[next]);
    assert.equal((await ready(next)).status,200);
    assert.equal((await move(next,'ITEM','ItemMortyChip')).status,200);
    assert.deepEqual(await query("SELECT quantity FROM owned_items WHERE item_id='ItemMortyChip'"),[{quantity:0}]);
    const [caught]=await query("SELECT * FROM owned_morties WHERE morty_id='MortyScruffy'");
    const inputs=await growth.read(env.pool,caught);
    assert.ok(inputs);
    // Earn the three matching donors, evolve the recovered catch and unlock Fixer Upper.
    const reward=()=>events.filter(([name])=>name==='battle:turn-result').at(-1)[1].player_datas.player;
    await query("UPDATE owned_items SET quantity=3 WHERE item_id='ItemMortyChip'");
    await query("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',3)",[player_id]);
    async function encounter(species,actor,item) {
        const wild_morty_id=randomUUID();
        env.world.SpawnedMorties.set('test',[{...spawn,state:'WORLD',wild_morty_id,morty_id:species}]);
        assert.equal((await post('/session/battle-wild-morty',{session_id,wild_morty_id})).status,200);
        const battle_id=events.filter(([name])=>name==='battle:start').at(-1)[1].battle_id;
        await query('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle_id]);
        assert.equal((await ready(battle_id)).status,200);
        assert.equal((await post('/session/battle/move',{session_id,battle_id,owned_morty_id:actor,
            type:'ITEM',move_id:item})).status,200);
        return reward();
    }
    const donors=[];
    for (let i=0;i<3;i++) {
        const win=await encounter('MortyScruffy',owned_morty_id,'ItemMortyChip');
        donors.push(win.rewards[0].owned_morty.owned_morty_id);
    }
    const evolved=await post('/session/owned_morties/absorb',{session_id,owned_morty_id:caught.owned_morty_id,
        absorb_owned_morty_ids:donors});
    assert.equal(evolved.status,200);
    const lead=evolved.body.created;
    assert.equal(lead.morty_id,'MortyUnkempt');
    const idAfter=lead.owned_morty_id;
    assert.equal((await post('/session/deck/edit',{session_id,deck_id:0,owned_morty_ids:[idAfter]})).status,200);
    let win;
    for (const xp of [160,195,230]) {
        win=await encounter('MortyDefault',idAfter,'ItemMrMeeseek');
        assert.equal(win.xp_datas[0].owned_morty_datas.at(-1).xp,xp);
    }
    assert.deepEqual(win.attacks_to_learn,[{owned_morty_id:idAfter,attacks_available:[{attack_id:'AttackFixerUpper'}]}]);
    assert.equal((await learn({session_id,owned_morty_id:idAfter},['AttackSlam','AttackFixerUpper'])).status,200);
    const [saved]=await query('SELECT * FROM owned_morties WHERE id=?',[caught.id]);
    assert.deepEqual([saved.owned_morty_id,saved.level,saved.xp],[idAfter,6,230]);
    assert.deepEqual(JSON.parse(saved.attacks_array).map(m=>m.attack_id),['AttackSlam','AttackFixerUpper']);
    assert.deepEqual((await growth.read(env.pool,saved)).ivs,inputs.ivs);
    assert.deepEqual(foreign,[]);
});

test('stat seed needs migration 020 while ordinary leveling still works without it',async t=>{
    const f=await seedFixture(t);
    const runtime=require('../lib/runtime');
    runtime.statSeedFixture=true;
    t.after(()=>{delete runtime.statSeedFixture;});
    const item_id='ItemMegaSeedAttack';
    await query('INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,?,1 FROM users',[item_id]);
    const migration=require('node:fs').readFileSync(require.resolve('../migrations/020-seed-bonuses.sql'),'utf8');
    await query('ALTER TABLE morty_growth DROP COLUMN seed_bonuses');
    try {
        assert.equal((await f.use({item_id})).status,409);
        assert.deepEqual(await query('SELECT quantity FROM owned_items WHERE item_id=?',[item_id]),[{quantity:1}]);
        assert.deepEqual(await credits(),{});
        const level=await f.use();
        assert.equal(level.status,200);
        assert.equal(level.body.owned_morties[0].attack_stat,12);
    } finally { await query(migration); }
    const retry=await f.use({item_id});
    assert.equal(retry.status,200);
    assert.equal(retry.body.owned_morties[0].attack_stat,22);
    assert.deepEqual(retry.body.owned_items,[{item_id,quantity:0}]);
});

for (const pp of [0,11]) test('empty verified slots restore recorded AP '+pp+' only on an explicit eligible edit',async ()=>{
    const f=await battleFixture();
    assert.equal((await f.move()).status,200);
    const [slot]=await persistedAttacks();
    assert.equal(slot.pp,11);
    if (!pp) await query('UPDATE owned_morties SET attacks_array=?',[JSON.stringify([{...slot,pp}])]);
    assert.equal((await learn(f,['AttackCry'])).status,200);
    const history=()=>query('SELECT attack_id,pp FROM morty_attack_ap');
    const remembered=[{attack_id:'AttackOutburst',pp}];
    assert.deepEqual(await history(),remembered);
    await query("UPDATE owned_morties SET attacks_array='[]'");
    const restore=()=>learn(f,[null,null,'AttackOutburst',null]);
    assert.equal((await learn(f,['AttackCry'])).status,409);
    assert.equal((await learn(f,['AttackOutburst','AttackCry'])).status,409);
    const missing=randomUUID();
    assert.equal((await learn(f,['AttackOutburst'],[{owned_morty_id:missing,attack_ids:['AttackCry']}])).status,409);
    assert.deepEqual(await persistedAttacks(),[]);
    assert.deepEqual(await history(),remembered);
    const expected=[{...slot,position:2,pp}];
    const response=await restore();
    assert.equal(response.status,200);
    assert.deepEqual(response.body.owned_morties[0].owned_attacks,expected);
    assert.deepEqual(await persistedAttacks(),expected);
    assert.deepEqual(await history(),[]);
    assert.equal((await restore()).status,200);
    const saved=await post('/session/player-details',{session_id:f.session_id});
    assert.deepEqual(saved.body.owned_morties[0].owned_attacks,expected);
});

test('empty verified slots reject ineligible history and damaged AP without consuming it',async ()=>{
    const f=await battleFixture();
    assert.equal((await f.move()).status,200);
    await query("UPDATE owned_morties SET attacks_array='[]'");
    await query("INSERT INTO morty_attack_ap(owned_row_id,attack_id,pp) SELECT id,'AttackFlail',1 FROM owned_morties");
    await query("INSERT INTO morty_attack_ap(owned_row_id,attack_id,pp) SELECT id,'AttackOutburst',13 FROM owned_morties");
    const before=await query('SELECT * FROM morty_attack_ap ORDER BY attack_id');
    for (const id of ['AttackFlail','AttackOutburst']) assert.equal((await learn(f,[id])).status,409);
    assert.deepEqual(await persistedAttacks(),[]);
    assert.deepEqual(await query('SELECT * FROM morty_attack_ap ORDER BY attack_id'),before);
});

for (const mode of ['commit','rollback','outage'])
test('attack recovery after interrupted commit, outcome '+mode,async t=>{
    const f=await battleFixture();
    assert.equal((await f.move()).status,200);
    assert.equal((await learn(f,['AttackCry'])).status,200);
    await query("UPDATE owned_morties SET attacks_array='[]'");
    const restore=()=>learn(f,[null,'AttackOutburst']);
    require('./commit-fault')(t,mode!=='rollback',mode==='outage'?env.pool:undefined);
    const response=await restore();
    const slot={attack_id:'AttackOutburst',position:1,pp:11,pp_stat:12};
    assert.equal(response.status,mode==='commit'?200:500);
    if (mode==='commit') {
        assert.deepEqual(response.body.owned_morties[0].owned_attacks,[slot]);
        assert.ok(!JSON.stringify(response.body).includes('receipt'));
    } else assert.deepEqual(response.body,{error:{code:'SERVER_ERROR'}});
    const receipts=()=>query("SELECT receipt_id FROM collection_receipts WHERE operation='learn-attacks'");
    const prior=await receipts();
    assert.equal(prior.length,mode==='rollback'?1:2);
    const reload=await post('/session/player-details',{session_id:f.session_id});
    assert.deepEqual(reload.body.owned_morties[0].owned_attacks,mode==='rollback'?[]:[slot]);
    assert.deepEqual(await query('SELECT attack_id,pp FROM morty_attack_ap'),
        mode==='rollback'?[{attack_id:'AttackOutburst',pp:11}]:[]);
    assert.equal((await restore()).status,200);
    assert.deepEqual(await persistedAttacks(),[slot]);
    assert.equal((await receipts()).length,prior.length+1);
});

test('attack receipts preserve earlier operations and skip empty edits',async ()=>{
    const f=await battleFixture();
    assert.equal((await f.move()).status,200);
    const migrate=file=>env.pool.query(require('node:fs').readFileSync(require.resolve('../migrations/'+file),'utf8'));
    await migrate('026-gacha-receipts.sql');
    await query("INSERT INTO collection_receipts(receipt_id,user_id,operation) SELECT UUID(),id,'gacha' FROM users");
    assert.equal((await learn(f,['AttackCry'])).status,200);
    const operations=()=>query('SELECT operation FROM collection_receipts ORDER BY operation');
    assert.deepEqual(await operations(),[{operation:'gacha'}]);
    await migrate('028-attack-receipts.sql');
    await migrate('028-attack-receipts.sql');
    assert.equal((await learn(f,[null,null,null,null])).status,200);
    assert.deepEqual(await operations(),[{operation:'gacha'}]);
    assert.equal((await learn(f,['AttackOutburst'])).status,200);
    assert.deepEqual(await operations(),[{operation:'gacha'},{operation:'learn-attacks'}]);
    assert.equal((await persistedAttacks())[0].pp,11);
});

test('attack receipt write failure rolls back both AP histories in a mixed batch',async ()=>{
    const f=await battleFixture();
    assert.equal((await f.move()).status,200);
    const legacy=randomUUID();
    const [{player_id}]=await query('SELECT player_id FROM users WHERE session_id=?',[f.session_id]);
    await query("INSERT INTO owned_morties(player_id,owned_morty_id,morty_id,attacks_array) VALUES (?,?,'MortyDefault',?)",
        [player_id,legacy,JSON.stringify({attack_id:'AttackOutburst',pp:0})]);
    const snapshot=()=>query('SELECT id,attacks_array FROM owned_morties ORDER BY id');
    const before=await snapshot();
    const edit=()=>learn(f,['AttackCry'],[{owned_morty_id:legacy,attack_ids:['AttackCry']}]);
    await query("CREATE TRIGGER fail_edit_receipt BEFORE INSERT ON collection_receipts FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await edit()).status,500);
        assert.deepEqual(await snapshot(),before);
        for (const table of ['legacy_attack_ap','morty_attack_ap','collection_receipts'])
            assert.deepEqual(await query('SELECT * FROM '+table),[]);
    } finally { await query('DROP TRIGGER fail_edit_receipt'); }
    assert.equal((await edit()).status,200);
    assert.deepEqual(await query('SELECT operation FROM collection_receipts'),[{operation:'learn-attacks'}]);
    assert.deepEqual(await query('SELECT pp FROM legacy_attack_ap'),[{pp:0}]);
    assert.deepEqual(await query('SELECT pp FROM morty_attack_ap'),[{pp:11}]);
});

for (const [enemyLevel,startingXp,levels,prior] of [[5,125,0,19],[5,200,1,19],[100,200,5,0],[100,200,5,15]])
test('legacy Morty level credit on a default bot win advances from '+prior+' by '+levels,async()=>{
    const f=await botFixture([{owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:enemyLevel,hp:20}],async()=>{
        await query('DELETE FROM trainer_growth');
        await query('DELETE FROM morty_growth');
        await query('UPDATE owned_morties SET xp=?',[startingXp]);
        await query("INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,'ItemMrMeeseek',1 FROM users");
    });
    await assign('daily','ChallengeLevelMorty');
    await assign('weekly','ChallengeLevelPlayer','ChallengePvPWin');
    const complete=prior+levels===20;
    await query("UPDATE challenge_assignments SET progress=? WHERE tag='MortyLevelUp'",[prior]);
    const finish=()=>post('/session/battle/move',{session_id:f.session_id,battle_id:f.battle_id,
        type:'ITEM',move_id:'ItemMrMeeseek',owned_morty_id:f.owned_morty_id});
    if (levels===5 && complete) {
        await query("CREATE TRIGGER reject_legacy_levels BEFORE UPDATE ON challenge_assignments FOR EACH ROW SIGNAL SQLSTATE '45000'");
        try {
            assert.equal((await finish()).status,500);
            assert.deepEqual(await credits(),{MortyLevelUp:prior});
            assert.deepEqual(await query('SELECT level,xp FROM owned_morties'),[{level:5,xp:startingXp}]);
            assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
            assert.deepEqual(f.events,[]);
        } finally { await query('DROP TRIGGER reject_legacy_levels'); }
    }
    assert.equal((await finish()).status,200);
    assert.equal((await finish()).status,404);
    const win=f.events.find(([name])=>name==='battle:turn-result')[1].player_datas.player;
    const final=win.xp_datas[0].owned_morty_datas.at(-1);
    assert.equal(final.level,5+levels);
    assert.equal(final.xp,startingXp+(enemyLevel===5?45:914));
    const learned=levels===5?['AttackCry','AttackFlail','AttackBelch']:levels?['AttackCry']:[];
    assert.deepEqual(win.attacks_to_learn.flatMap(entry=>entry.attacks_available.map(move=>move.attack_id)),learned);
    assert.deepEqual(await query('SELECT level,xp FROM owned_morties'),[{level:final.level,xp:final.xp}]);
    assert.deepEqual(await credits(),{MortyLevelUp:prior+levels,BattleWinPvP:1});
    assert.equal(f.events.filter(([name])=>name==='challenge:complete').length,Number(complete));
    assert.deepEqual(f.foreign,[]);
    assert.deepEqual(await query('SELECT xp_earned FROM bot_xp_awards'),[{xp_earned:final.xp-startingXp}]);
    const board=await post('/session/challenge/list',{session_id:f.session_id});
    const {challenge_id,progress}=board.body.find(row=>row.tag==='MortyLevelUp');
    assert.equal(progress,prior+levels);
    const claim=()=>post('/session/challenge/claim-reward',{session_id:f.session_id,challenge_id});
    if (complete) assert.equal((await claim()).body.reward.amount_received,750);
    assert.equal((await claim()).status,409);
    assert.deepEqual(await query('SELECT * FROM morty_growth'),[]);
    assert.deepEqual(await query('SELECT * FROM trainer_growth'),[]);
});

for (const legacy of [true,false]) for (const outcome of ['WIN','LOSE'])
test('default bot preserves trainer enrollment across '+outcome+', legacy '+legacy,async()=>{
    const toggle=present=>query(present
        ?'INSERT INTO trainer_growth(user_id,player_id) SELECT id,player_id FROM users'
        :'DELETE FROM trainer_growth');
    const f=await botFixture([{owned_morty_id:randomUUID(),morty_id:'MortyDefault',level:5,hp:outcome==='WIN'?20:30}],async()=>{
        if (legacy) await toggle(false);
        if (outcome==='LOSE') await query('UPDATE owned_morties SET hp=1');
    });
    assert.equal(f.startEvent.legacyTrainer,undefined);
    await assign('daily','ChallengeLevelMorty');
    await assign('weekly','ChallengePvPComplete50','ChallengePvPWin');
    const snapshot=()=>Promise.all(['users','owned_morties','bot_xp_awards','challenge_assignments']
        .map(table=>query('SELECT * FROM '+table)));
    const before=await snapshot();
    await toggle(legacy);
    assert.equal((await f.move()).status,409);
    assert.deepEqual(await snapshot(),before);
    assert.deepEqual(f.events,[]);
    await toggle(!legacy);
    assert.equal((await f.move()).status,200);
    const turn=f.events.at(-1)[1];
    assert.equal(turn.outcome,outcome);
    assert.equal((await f.move()).status,404);
    const won=outcome==='WIN';
    assert.deepEqual(await credits(),won?{BattleCompletePvP:1,BattleWinPvP:1,MortyLevelUp:1}:{BattleCompletePvP:1});
    assert.deepEqual(await query('SELECT trainer_xp FROM bot_xp_awards'),won?[{trainer_xp:legacy?68:53}]:[]);
    assert.deepEqual(f.foreign,[]);
});

test('Froopyland bot victory at level 100 refreshes HP with zero Morty XP',async t=>{
    process.env.PM_NODE_BOTS='campaign-v1';
    t.after(()=>{delete process.env.PM_NODE_BOTS;});
    t.mock.method(require('node:crypto'),'randomInt',n=>Math.floor(n/2));
    const roster=['MortyMullet','MortyVNeck'].map(morty_id=>({
        morty_id,level:2,hp:14,variant:'Normal',owned_morty_id:randomUUID()
    }));
    const f=await botFixture(roster,async()=>{
        await query("UPDATE room_ids SET world_id='7'");
        await query('UPDATE users SET level=15,xp=10506,xp_lower=10500,xp_upper=12000');
        const evs={hp:48,attack:47,defence:48,speed:62};
        await query('UPDATE morty_growth SET evs=?',[JSON.stringify(evs)]);
        const attacks=[{attack_id:'AttackUnleash',position:0,pp:5,pp_stat:5},
            {attack_id:'AttackOutburst',position:1,pp:11,pp_stat:12}];
        await query(`UPDATE owned_morties SET level=100,xp=1000000,xp_lower=1000000,xp_upper=1030301,
            hp=234,hp_stat=234,attack_stat=129,defence_stat=129,speed_stat=119,attacks_array=?`,[JSON.stringify(attacks)]);
    },{level:2,placement:[24,57],position:[37,40]});
    const {session_id,battle_id}=f;
    for (const outcome of ['CONTINUE','WIN']) {
        assert.deepEqual(await query('SELECT * FROM bot_xp_awards'),[]);
        assert.equal((await post('/session/battle/ready',{session_id,battle_id})).status,200);
        assert.equal((await f.move()).status,200);
        assert.equal(f.events.at(-1)[1].outcome,outcome);
    }
    const reward=f.events.at(-1)[1].player_datas.player.xp_datas[0];
    assert.equal(reward.xp_earned,0);
    assert.equal((await f.move()).status,404);
    const {body}=await post('/session/player-details',{session_id});
    assert.equal(body.xp,10510);
    assert.deepEqual(body.owned_morties,reward.owned_morty_datas);
    const [lead]=body.owned_morties;
    assert.deepEqual([lead.hp,lead.hp_stat,lead.xp,lead.owned_attacks[1].pp],[236,236,1000000,9]);
    assert.deepEqual(JSON.parse((await query('SELECT CAST(evs AS CHAR) AS evs FROM morty_growth'))[0].evs),
        {hp:94,attack:91,defence:91,speed:105});
    assert.deepEqual(await query('SELECT xp_earned,trainer_xp FROM bot_xp_awards'),[{xp_earned:0,trainer_xp:4}]);
    assert.deepEqual(f.foreign,[]);
});
