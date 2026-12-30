'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const startWorker = require('./start-worker');
const {openStream,until} = require('./stream');
const growth = require('../lib/growth');
const env = require('./fixture').setupServer({growth:true});
const sql = async (...args)=>(await env.pool.query(...args))[0];

test('paid hunt survives lost pass, damage and reward responses across a grace teleport',async t=>{
    let origin = env.origin, session_id = randomUUID();
    async function post(path,body={},expected=200) {
        const res = await fetch(origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...body}),signal:AbortSignal.timeout(5000)});
        const data = await res.json();
        assert.equal(res.status,expected,path+' '+JSON.stringify(data.error));
        return data;
    }
    await post('user/register',{username:'Hunter',player_avatar_ids:['AvatarRickDefault']});
    const [{player_id,owned_morty_id}] = await sql('SELECT player_id,owned_morty_id FROM owned_morties');
    const [{id:user_id,secret,now}] = await sql('SELECT id,secret,UNIX_TIMESTAMP() AS now FROM users');
    const room = 'world1', event_id = randomUUID();
    for (let i=1;i<=4;i++) await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,?,'1')",['world'+i,String(i)]);
    await sql("UPDATE users SET session_id=?,room_id=?,state='WORLD',coupons=10,level=30",[session_id,room]);
    const stats = growth.stats('MortyDefault',100,growth.initial('MortyDefault'));
    await sql('UPDATE owned_morties SET ?',[{...stats,hp:stats.hp_stat,level:100,xp:1000000,xp_lower:1000000,xp_upper:1030301}]);
    await sql('INSERT INTO moving_events SET ?',{event_id,reward_morty_id:'MortyBacterium',active_start:now-510,
        grace_start:now+90,event_end:now+7200});
    const template_id = 'ChallengeSpendPremium';
    await sql('INSERT INTO challenge_assignments SET ?',{user_id,challenge_id:randomUUID(),template_id,
        ...require('../lib/challenge-boards.json').weekly.templates[template_id],progress:0,is_daily:0,ends_at:require('../lib/challenges').periods(now).weekly});
    const launch = async (crash,advanceSeconds=0)=>{
        const worker = await startWorker(t,env,{room,player:player_id,hunt:true,crash,advanceSeconds});
        origin = worker.origin;
        return worker;
    };
    const pass = async ()=>(await sql('SELECT * FROM moving_passes'))[0];
    const pay = ()=>post('moving-mortys/purchase-pass',{player_id,event_id,mode_id:'moving-mortys-hard'});
    const start = (status=200)=>post('moving-mortys/battle',{player_id,event_id},status);
    const list = ()=>post('moving-mortys/events/list',{player_id});
    const join = dimension=>post('session/join-room',{world_id:String(dimension)});
    const attack = battle_id=>post('session/battle/move',{battle_id,owned_morty_id,type:'ATTACK',move_id:'AttackOutburst'});
    const active = async ()=>{
        const rows = await sql("SELECT * FROM wild_encounters WHERE outcome='ACTIVE'");
        assert.equal(rows.length,1);
        return rows[0];
    };
    const purchase = await launch('pass');
    await assert.rejects(pay(),{name:'TypeError'});
    assert.equal((await purchase.exit)[0],74);
    const {shard_id} = await pass();
    const hit = await launch('damage');
    const paid = await pay();
    assert.deepEqual([paid.shard_id,paid.coupons],[shard_id,5]);
    await join(paid.update_data.dimension);
    await start();
    const old = await active();
    await post('session/battle/ready',{battle_id:old.battle_id});
    await assert.rejects(attack(old.battle_id),{name:'TypeError'});
    assert.equal((await hit.exit)[0],75);
    const damaged = await pass();
    assert.ok(damaged.remaining_hp>0 && damaged.remaining_hp<damaged.enemy_json.hp_stat);
    // The parent has no live battle. The fresh persisted receipt must block admission.
    process.env.PM_NODE_MOVING = 'hunt-v1';
    t.after(()=>{delete process.env.PM_NODE_MOVING;});
    origin = env.origin;
    env.world.activeSseConnections.set(player_id,()=>true);
    const blocked = await start(409);
    assert.equal(blocked.error.code,'PLAYER_ALREADY_IN_EVENT');
    const reward = await launch('reward',120);
    const grace = await list();
    assert.equal(grace.event_data[0].phase,'GRACE');
    assert.notEqual(grace.update_data.dimension,paid.update_data.dimension);
    await join(grace.update_data.dimension);
    let lost = false;
    for (let attempt=0;attempt<12 && !lost;attempt++) {
        await post('session/heal');
        const before = await pass();
        if (!attempt) assert.equal(before.remaining_hp,damaged.remaining_hp);
        await start();
        const {battle_id,opponent_json} = await active();
        const [enemy] = opponent_json;
        assert.equal(enemy.hp,before.remaining_hp);
        assert.equal(enemy.owned_morty_id,damaged.enemy_json.owned_morty_id);
        for (let turn=0;turn<12;turn++) {
            await post('session/battle/ready',{battle_id});
            try { await attack(battle_id); }
            catch (err) {
                if (!(err instanceof TypeError)) throw err;
                lost = true;
                break;
            }
            const [{outcome}] = await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[battle_id]);
            if (outcome==='LOSE') break;
            assert.equal(outcome,'ACTIVE');
        }
    }
    assert.ok(lost);
    assert.equal((await reward.exit)[0],76);
    await launch('reload',120);
    const url = new URL((await post('user/login',{secret,consent_identifier:randomUUID()})).session_url);
    const live = await openStream({origin},t,url.pathname+url.search);
    session_id = live.messages.find(([n])=>n==='session:start')[1].session_id;
    await until(()=>live.messages.some(([n])=>n==='moving-mortys:grace'));
    const completed=(await list()).update_data;
    assert.equal(completed.has_claimed_reward,true);
    await until(()=>live.messages.some(([n])=>n==='moving-mortys:post-teleport'));
    assert.deepEqual(live.messages.filter(([n])=>n.endsWith('teleport')),
        [['moving-mortys:post-teleport',completed]]);
    assert.equal((await pay()).shard_id,shard_id);
    await start(409);
    const profile = await post('session/player-details');
    assert.equal(profile.coupons,5);
    assert.deepEqual(profile.decks[0].owned_morty_ids,[owned_morty_id]);
    const grants = profile.owned_morties.filter(m=>m.morty_id==='MortyBacterium');
    assert.equal(grants.length,1);
    assert.deepEqual([grants[0].variant,grants[0].level],['Pulsing',5]);
    assert.equal((await pass()).reward_json.owned_morty.owned_morty_id,grants[0].owned_morty_id);
    assert.deepEqual(await sql("SELECT progress FROM challenge_assignments WHERE tag='SpendPremium'"),[{progress:5}]);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old.battle_id]),[{outcome:'ABANDONED'}]);
    assert.ok(!live.messages.some(([n])=>['moving-mortys:teleport','moving-mortys:claimed-reward'].includes(n)));
    await live.close();
});
