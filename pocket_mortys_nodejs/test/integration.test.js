'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const env = require('./fixture').setupServer({growth:true,challenges:true});
Object.assign(process.env,{PM_NODE_BOTS:'campaign-v1',PM_NODE_ARENA:'encounter-v1',PM_NODE_RAID:'asteroid-v1',
    PM_NODE_MOVING:'hunt-v1',PM_NODE_DIMENSIONS:'quests-v1'});
const sql = async (...args)=>(await env.pool.query(...args))[0];
const session_id = randomUUID();
async function post(path,fields={},expected=200) {
    const response = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,...fields})});
    const data = await response.json();
    assert.equal(response.status,expected,path+' '+JSON.stringify(data.error));
    return data;
}

test('one enrolled save crosses shop, capture, evolution, trainer, event and dimension routes',async ()=>{
    await post('user/register',{username:'Integration',player_avatar_ids:['AvatarRickDefault']});
    const [{player_id,owned_morty_id}] = await sql('SELECT player_id,owned_morty_id FROM owned_morties');
    const [{id:user_id}] = await sql('SELECT id FROM users');
    const room = 'integration';
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await sql("UPDATE users SET session_id=?,room_id=?,state='WORLD',coins=2500,coupons=5,level=5,xp=1000,xp_lower=1000,xp_upper=1500",
        [session_id,room]);
    const now = await require('../lib/arena').clock(env.pool);
    const seconds = Math.floor(now/1000);
    const challenge_id = randomUUID();
    const template_id = 'ChallengeEvolveMorty';
    await sql('INSERT INTO challenge_assignments SET ?',{user_id,challenge_id,template_id,is_daily:1,
        ends_at:require('../lib/challenges').periods(seconds).daily,...require('../lib/challenge-boards.json').daily.templates[template_id]});
    const schedule = {visible_at:now-20000,starts_at:now-10000,closes_at:now+60000,rewards_at:now+120000,ends_at:now+180000};
    const pit = {event_id:randomUUID(),use_energy:true,is_tutorial:false};
    const raid = {raid_boss_id:'killer_asteroid',currency:'permits'};
    const hunt = {event_id:randomUUID(),player_id,mode_id:'moving-mortys-easy'};
    await sql('INSERT INTO pit_events SET ?',{event_id:pit.event_id,...schedule,kickout_at:now+90000});
    await sql('INSERT INTO asteroid_events SET ?',{event_id:require('../lib/raid').eventId,shard_id:randomUUID(),
        ...schedule,cleanup_at:now+90000});
    await sql('INSERT INTO moving_events SET ?',{event_id:hunt.event_id,reward_morty_id:'MortyBacterium',
        active_start:seconds-60,grace_start:seconds+3600,event_end:seconds+7200});
    const starts = [];
    env.world.activeSseConnections.set(player_id,(name,value)=>{
        if (name==='battle:start') starts.push(JSON.parse(value));
    });
    const move = (type='RUN',move_id)=>post('session/battle/move',{battle_id:starts.at(-1).battle_id,type,move_id,owned_morty_id});
    for (let i=0;i<4;i++) {
        if (i) await post('session/buy-item',{item_id:'ItemMortyChip'});
        const spawn = {wild_morty_id:randomUUID(),state:'WORLD',morty_id:'MortyScruffy',is_shiny:'Normal',placement:[1,2]};
        env.world.SpawnedMorties.set(room,[spawn]);
        await post('session/battle-wild-morty',{wild_morty_id:spawn.wild_morty_id});
        const {battle_id} = starts.at(-1);
        await sql('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle_id]);
        await post('session/battle/ready',{battle_id});
        await move('ITEM','ItemMortyChip');
    }
    const captured = (await post('session/player-details')).owned_morties.filter(m=>m.morty_id==='MortyScruffy');
    assert.equal(captured.length,4);
    const [target,...donors] = captured.map(m=>m.owned_morty_id);
    const result = await post('session/owned_morties/absorb',{owned_morty_id:target,absorb_owned_morty_ids:donors});
    assert.equal(result.created.morty_id,'MortyUnkempt');
    assert.equal((await post('session/challenge/claim-reward',{challenge_id})).reward.quantity,1500);

    const bot_id = randomUUID();
    env.world.livePlayerPositions.set(player_id,{roomId:'previous',x:1,y:2});
    await sql('UPDATE users SET last_seen=NOW() WHERE player_id=?',[player_id]);
    env.world.SpawnedBots.delete(room);
    const cold = await post('session/room-details');
    assert.deepEqual(cold.users.find(u=>u.player_id===player_id).placement,[0,0]);
    assert.equal(cold.bots.length,3);
    assert.ok(cold.bots.every(bot=>bot.level>=4 && bot.level<=7));
    env.world.SpawnedBots.set(room,[{bot_id,state:'WORLD',placement:[1,2],level:5,username:'Bot',
        player_avatar_id:'AvatarRickDefault',owned_morties:[{morty_id:'MortyDefault'}]}]);
    const count = starts.length;
    await post('session/battle-bot',{bot_id},403);
    assert.equal(starts.length,count);
    assert.equal(env.battles.size,0);
    env.world.livePlayerPositions.set(player_id,{roomId:room,x:1,y:2});
    const warm = await post('session/room-details');
    assert.deepEqual(warm.users.find(u=>u.player_id===player_id).placement,[1,2]);
    assert.equal(warm.bots[0].bot_id,bot_id);
    await post('session/battle-bot',{bot_id});
    await post('session/battle-boss',raid,409);
    await move();
    await post('session/battle-boss',raid);
    await post('arena/battle/bot',pit,409);
    await post('moving-mortys/purchase-pass',hunt,409);
    await move();
    await post('arena/battle/bot',pit);
    assert.equal(starts.at(-1).player.permits,49);
    await move();
    const paid = await post('moving-mortys/purchase-pass',hunt);
    await sql('UPDATE room_ids SET world_id=?',[String(paid.update_data.dimension)]);
    await post('moving-mortys/battle',hunt);
    await move();
    assert.deepEqual(starts.map(x=>x.battle_type),['PvWM','PvWM','PvWM','PvWM','PvB','PvRB','PvA','PvMM']);
    assert.equal(env.battles.size,0);
    await sql("UPDATE room_ids SET world_id='5'");
    for (const item_id of ['ItemDragonsTear','ItemDragonsSweat']) await post('session/dispense-item',{item_id});
    await post('session/dimensions/dispense-dimension-ftue-rewards',{dimension_id:5});
    const profile = await post('session/player-details');
    assert.deepEqual([profile.coins,profile.coupons,profile.permits],[500,5,49]);
    assert.equal(profile.owned_morties.length,2);
    assert.equal(profile.owned_morties.find(m=>m.morty_id==='MortyUnkempt').owned_morty_id,result.created.owned_morty_id);
    assert.ok(profile.owned_avatars.some(a=>a.player_avatar_id==='AvatarFrank'));
    assert.equal((await post('arena/energy/fetch',{event_id:pit.event_id})).energy_amount,4);
});
