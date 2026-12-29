'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const {openStream} = require('./stream');
const {clock} = require('../lib/arena');
const {family} = require('../tools/wild-coverage');
const env = require('./fixture').setupServer({growth:true,challenges:true});
process.env.PM_NODE_MOVING = 'hunt-v1';
const sql = async (...args)=>(await env.pool.query(...args))[0];

test('24 separate paid hunts produce six Land Fish and one persistent Primate', {timeout:120000},async t=>{
    t.mock.method(crypto,'randomInt',n=>Math.floor(n/2));
    let session_id;
    async function post(path,fields={},status=200) {
        const res = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...fields}),signal:AbortSignal.timeout(5000)});
        const body = await res.json();
        assert.equal(res.status,status,path+' '+JSON.stringify(body.error));
        return body;
    }
    await post('user/register',{username:'Hunter',player_avatar_ids:['AvatarRickDefault']});
    const [{player_id,secret}] = await sql('SELECT player_id,secret FROM users');
    const [{owned_morty_id}] = await sql('SELECT owned_morty_id FROM owned_morties');
    session_id = crypto.randomUUID();
    await sql("UPDATE users SET session_id=?,room_id='hunt',state='WORLD',coins=24000,coupons=5",[session_id]);
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('hunt','1','1')");
    const events = [], foreign = [];
    env.world.activeSseConnections.set(player_id,(name,json)=>events.push([name,JSON.parse(json)]));
    env.world.activeSseConnections.set('other',name=>foreign.push(name));
    const last = name=>events.findLast(([key])=>key===name)[1];
    const world = id=>sql('UPDATE room_ids SET world_id=?',[String(id)]);
    const stages = family('MortyBacterium');
    assert.deepEqual(stages.map(s=>s.copies),[1,4,24]);
    const calendar = Array.from({length:24},()=>crypto.randomUUID());
    let start = Math.floor(await clock(env.pool)/1000)-30;
    for (const event_id of calendar) {
        await sql('INSERT INTO moving_events SET ?',{event_id,reward_morty_id:'MortyBacterium',
            active_start:start,grace_start:start+3600,event_end:start+7200});
        start += 7200;
    }
    async function fight(request) {
        for (let attempt=0;attempt<12;attempt++) {
            await post('session/heal');
            await post('moving-mortys/battle',request);
            const {battle_id} = last('battle:start');
            const move = {battle_id,owned_morty_id,type:'ATTACK',move_id:'AttackOutburst'};
            for (let turn=0;turn<20;turn++) {
                await post('session/battle/ready',{battle_id});
                await post('session/battle/move',move);
                const result = last('battle:turn-result');
                assert.equal(result.battle_id,battle_id);
                if (result.outcome==='CONTINUE') continue;
                await post('session/battle/move',move,404);
                if (result.outcome==='LOSE') break;
                assert.equal(result.outcome,'WIN');
                assert.deepEqual(events.slice(-2).map(e=>e[0]),['battle:turn-result','moving-mortys:claimed-reward']);
                assert.deepEqual(last('moving-mortys:claimed-reward'),{});
                return result.player_datas.player.rewards[0].owned_morty;
            }
        }
        assert.fail('Hunt exceeded attempt limit');
    }
    const ids = [];
    for (const [index,event_id] of calendar.entries()) {
        // Advance the disposable calendar only. Keep all passes and combat results intact.
        if (index) await sql('UPDATE moving_events SET active_start=active_start-7200,grace_start=grace_start-7200,event_end=event_end-7200');
        await world(1);
        const request = {event_id,player_id};
        const [event] = (await post('moving-mortys/events/list',{player_id})).event_data;
        assert.equal(event.event_id,event_id);
        const buy = ()=>post('moving-mortys/purchase-pass',{...request,mode_id:event.easy_mode.mode_id});
        const paid = await buy();
        assert.deepEqual(await buy(),paid);
        assert.deepEqual([paid.coins,paid.coupons],[23000-index*1000,5]);
        await world(paid.update_data.dimension);
        const reward = await fight(request);
        assert.deepEqual([reward.morty_id,reward.level,reward.variant],['MortyBacterium',5,'Normal']);
        ids.push(reward.owned_morty_id);
        await post('moving-mortys/battle',request,409);
    }
    assert.equal(new Set(ids).size,24);
    assert.equal(events.filter(([n])=>n==='moving-mortys:claimed-reward').length,24);
    assert.ok(!foreign.some(n=>n.startsWith('battle:') || n==='moving-mortys:claimed-reward'));
    await post('session/heal');
    const {active_deck_id} = await post('session/player-details');
    await post('session/deck/edit',{deck_id:active_deck_id,owned_morty_ids:[owned_morty_id,ids[0]]});
    async function evolve([target,...donors],species) {
        const fields = {owned_morty_id:target,absorb_owned_morty_ids:donors};
        const path = 'session/owned_morties/absorb';
        const {created} = await post(path,fields);
        assert.equal(created.morty_id,species);
        await post(path,fields,404);
        return created.owned_morty_id;
    }
    const fish = [];
    for (let i=0;i<24;i+=4) fish.push(await evolve(ids.slice(i,i+4),'MortyLandFish'));
    const primate = await evolve(fish,'MortyPrimate');
    env.world.activeSseConnections.delete(player_id);
    const url = new URL((await post('user/login',{secret,consent_identifier:crypto.randomUUID()})).session_url);
    const stream = await openStream(env,t,url.pathname+url.search);
    session_id = stream.messages.find(([name])=>name==='session:start')[1].session_id;
    await stream.close();
    const profile = await post('session/player-details');
    assert.deepEqual([profile.coins,profile.coupons],[0,5]);
    assert.deepEqual(profile.decks.find(d=>d.deck_id===active_deck_id).owned_morty_ids,[owned_morty_id,primate]);
    assert.equal(profile.owned_morties.length,2);
    assert.equal(profile.owned_morties.find(m=>m.owned_morty_id===primate).morty_id,'MortyPrimate');
    assert.equal((await sql('SELECT * FROM morty_growth')).length,2);
    assert.equal((await sql('SELECT shard_id FROM moving_passes WHERE reward_json IS NOT NULL')).length,24);
    assert.equal((await post('moving-mortys/events/list',{player_id})).update_data.has_claimed_reward,true);
});
