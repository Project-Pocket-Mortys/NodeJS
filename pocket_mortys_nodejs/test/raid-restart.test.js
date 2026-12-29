'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {openStream,until} = require('./stream');
const startWorker = require('./start-worker');
const raid = require('../lib/raid');
const env = require('./fixture').setupServer({growth:true});
const sql = async (query,args=[]) => (await env.pool.execute(query,args))[0];

test('raid worker crashes preserve each entry debit, one final hit and one payout',async t=>{
    let origin = env.origin, session_id = randomUUID();
    async function post(path,fields={}) {
        return fetch(origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...fields}),signal:AbortSignal.timeout(5000)});
    }
    assert.equal((await post('user/register',{username:'Asteroid',player_avatar_ids:['AvatarRickDefault']})).status,200);
    const [{player_id:player,owned_morty_id}] = await sql('SELECT player_id,owned_morty_id FROM owned_morties');
    const [{secret}] = await sql('SELECT secret FROM users');
    const room = 'impact', event_id = raid.eventId;
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await sql("UPDATE users SET session_id=?,room_id=?,state='WORLD',coins=0,coupons=3",[session_id,room]);
    const now = Date.now();
    await sql('INSERT INTO asteroid_events (event_id,shard_id,visible_at,starts_at,closes_at,cleanup_at,rewards_at,ends_at,total_damage) '+
        'VALUES (?,?,?,?,?,?,?,?,?)',[event_id,randomUUID(),now-20000,now-10000,now+90000,now+120000,now+150000,now+240000,raid.health-1]);
    const enter = ()=>post('session/battle-boss',{raid_boss_id:'killer_asteroid',currency:'permits'});
    const move = battle_id=>post('session/battle/move',{battle_id,owned_morty_id,type:'ATTACK',move_id:'AttackOutburst'});
    const checkLedger = async (permits,won)=>{
        assert.deepEqual(await sql('SELECT permits FROM asteroid_players'),[{permits}]);
        assert.deepEqual(await sql('SELECT credited FROM asteroid_hits'),won?[{credited:1}]:[]);
        assert.deepEqual(await sql('SELECT total_damage FROM asteroid_events'),[{total_damage:raid.health-(won?0:1)}]);
        const [{attacks_array}] = await sql('SELECT attacks_array FROM owned_morties WHERE owned_morty_id=?',[owned_morty_id]);
        assert.equal(JSON.parse(attacks_array)[0].pp,won?11:12);
    };
    let prior,running;
    for (const crash of ['before','after','payout']) {
        running = await startWorker(t,env,{room,player,raid:true,crash});
        origin = running.origin;
        if (prior) assert.equal((await move(prior)).status,404);
        if (crash==='payout') break;
        if (crash==='after') {
            assert.equal((await enter()).status,409);
            await checkLedger(49,false);
            await sql('UPDATE wild_encounters SET updated_at=NOW()-INTERVAL 182 SECOND WHERE battle_id=?',[prior]);
        }
        assert.equal((await enter()).status,200);
        const [{battle_id}] = await sql("SELECT battle_id FROM wild_encounters WHERE outcome='ACTIVE'");
        assert.equal((await post('session/battle/ready',{battle_id})).status,200);
        await assert.rejects(move(battle_id),{name:'TypeError'});
        assert.equal((await running.exit)[0],crash==='before'?71:72);
        await checkLedger(prior?48:49,!!prior);
        if (prior) assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[prior]),[{outcome:'ABANDONED'}]);
        prior = battle_id;
    }
    const login = await post('user/login',{secret,consent_identifier:randomUUID()});
    const url = new URL((await login.json()).session_url);
    const live = await openStream({origin},t,url.pathname+url.search);
    session_id = live.messages.find(([name])=>name==='session:start')[1].session_id;
    await until(()=>live.messages.some(([name,data])=>name==='shard:raid-boss-state-changed' &&
        data.current_state==='boss_dead' && data.current_health===0));
    assert.equal((await enter()).status,409);
    await checkLedger(48,true);
    await sql('UPDATE asteroid_events SET closes_at=?,cleanup_at=?,rewards_at=?',[now,now,now]);
    const claim = ()=>post('event/claimRewards',{event_id});
    await live.close();
    await assert.rejects(claim(),{name:'TypeError'});
    assert.equal((await running.exit)[0],73);
    origin = (await startWorker(t,env,{room,player,raid:true,crash:'reload'})).origin;
    const retry = await claim();
    assert.equal(retry.status,409);
    assert.equal((await retry.json()).error.code,'ALREADY_CLAIMED');
    assert.deepEqual((await (await post('event/pendingRewards')).json()).result,[]);
    const saved = await (await post('session/player-details')).json();
    const rewards = saved.owned_morties.filter(m=>m.morty_id==='MortyNoDinos');
    assert.equal(rewards.length,1);
    assert.deepEqual(saved.decks[0].owned_morty_ids,[owned_morty_id]);
    assert.deepEqual([saved.coins,saved.coupons],[2000,39]);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:2000,coupons:39}]);
    assert.deepEqual(await sql("SELECT level,variant FROM owned_morties WHERE morty_id='MortyNoDinos'"),[{level:5,variant:'Normal'}]);
    await checkLedger(48,true);
});
