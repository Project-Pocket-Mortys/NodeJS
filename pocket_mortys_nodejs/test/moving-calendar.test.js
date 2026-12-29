'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {stream,until} = require('./stream');
const env = require('./fixture').setupServer();
const player_id = randomUUID(), session_id = randomUUID();
const sql = async (statement,args=[]) => (await env.pool.query(statement,args))[0];
async function post(route,body) {
    const response = await fetch(env.origin+'/moving-mortys/'+route,{method:'POST',
        headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    return {status:response.status,body:await response.json()};
}
const list = ()=>post('events/list',{player_id});
const buy = event_id=>post('purchase-pass',{event_id,player_id,mode_id:'moving-mortys-easy'});
beforeEach(async ()=>{ await sql('DELETE FROM events'); });

test('reading the legacy calendar never tells the named trainer that a hunt was claimed',async t=>{
    await sql("INSERT INTO users(secret,player_id,session_id,state) VALUES ('fixture',?,?,'WORLD')",[player_id,session_id]);
    const live = await stream(env,t,session_id);
    for (let i=0;i<2;i++) assert.deepEqual(await list(),{status:200,body:{event_data:[]}});
    // Flush the same connection after both HTTP reads, without relying on a sleep.
    env.world.activeSseConnections.get(player_id).sseSend('fixture:done','{}');
    await until(()=>live.messages.some(([name])=>name==='fixture:done'));
    assert.deepEqual(live.messages.filter(([name])=>name.startsWith('moving-mortys:')),[]);
    await live.close();
});

test('legacy calendar and pass lookup exclude both marked raids and the unmarked dump boss',async ()=>{
    const asteroid = 'RaidBossKillerAsteroid_2025';
    await sql("INSERT INTO events (event_id,is_raid,boss_id,asset_id,current_state,event_state_next_timestamp) VALUES "+
        "(?,0,'killer_asteroid','RaidBossKillerAsteroid','build_up',NOW()+INTERVAL 1 DAY),"+
        "('marked',1,NULL,'MortyMiami','active',NOW()+INTERVAL 2 DAY)",[asteroid]);
    assert.deepEqual(await list(),{status:200,body:{event_data:[]}});
    for (const id of [asteroid,'marked']) {
        assert.deepEqual(await buy(id),{status:404,body:{error:'EVENT_NOT_FOUND',event_id:id}});
    }
    await sql("UPDATE events SET current_state='active'");
    await sql("INSERT INTO events (event_id,shard_id,asset_id,current_state,event_state_next_timestamp) "+
        "VALUES ('moving-mortys','hunt','MortyMiami','build_up',NOW()+INTERVAL 3 DAY)");
    const upcoming = (await list()).body;
    assert.deepEqual(upcoming.event_data,[]);
    assert.ok(Date.parse(upcoming.next_event_active)>Date.now());
    await sql("UPDATE events SET current_state='active' WHERE event_id='moving-mortys'");
    const {event_data} = (await list()).body;
    assert.deepEqual(event_data.map(e=>[e.event_id,e.reward_morty_id]),[['moving-mortys','MortyMiami']]);
    const [preview]=event_data;
    assert.equal(preview.maintenance,true);
    assert.equal(preview.phase,'ACTIVE');
    assert.equal(preview.cycle_duration,600);
    assert.ok(Date.parse(preview.event_end)>Date.now());
    assert.equal(preview.active_start,preview.event_end);
    assert.equal(preview.grace_start,preview.event_end);
    assert.deepEqual(event_data[0].easy_mode,require('../lib/moving').easy);
    assert.deepEqual(event_data[0].hard_mode,require('../lib/moving').hard);
    assert.deepEqual(await buy('moving-mortys'),{status:409,body:{error:{code:'EVENT_MAINTENANCE'}}});
});

test('disabled hunts cannot report a successful pass or replace the Android wallet',async()=>{
    await sql('DELETE FROM users');
    await sql("INSERT INTO users(secret,player_id,session_id,coins,coupons) VALUES ('fixture',?,?,3500,17)",[player_id,session_id]);
    await sql("INSERT INTO events(event_id,shard_id,asset_id,current_state,event_state_next_timestamp) "+
        "VALUES ('preview','hunt','MortyMiami','active',NOW()+INTERVAL 1 DAY)");
    for (const mode_id of ['moving-mortys-easy','moving-mortys-hard']) {
        const result=await post('purchase-pass',{session_id,player_id,event_id:'preview',mode_id});
        assert.deepEqual(result,{status:409,body:{error:{code:'EVENT_MAINTENANCE'}}});
    }
    assert.deepEqual(await post('battle',{session_id,player_id,event_id:'preview'}),
        {status:409,body:{error:{code:'EVENT_MAINTENANCE'}}});
    assert.equal(env.battles.size,0);
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),[{coins:3500,coupons:17}]);
});
