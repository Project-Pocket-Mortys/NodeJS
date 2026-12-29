'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const raid = require('../lib/raid');
const env = require('./fixture').setupServer({growth:true,challenges:true,raidSeasons:true,beforeLoad(){
    require('../lib/runtime').gachaDraw = require('../tools/gacha-fixture').draw;
}});
process.env.PM_NODE_DIMENSIONS='quests-v1';
process.env.PM_NODE_ARENA='encounter-v1';
process.env.PM_NODE_RAID='asteroid-v1';
process.env.PM_NODE_SHINY_POTION='fixtures-v1';
process.env.PM_NODE_STORAGE_TUTORIAL='peer-fixture';
const sql=async (...args)=>(await env.pool.query(...args))[0];
let session_id,events;
async function post(route,fields={}) {
    const response=await fetch(env.origin+'/'+route,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,...fields})});
    return {status:response.status,body:await response.json()};
}

beforeEach(async ()=>{
    for (const battle of env.battles.values()) clearTimeout(battle.timeoutId);
    for (const map of Object.values(env.world)) map.clear();
    for (const table of ['pit_matches','pit_players','pit_events','asteroid_players','asteroid_events','wild_encounters','room_ids','owned_items',
        'owned_morties','decks','mortydex','owned_avatars','users']) await sql('DELETE FROM '+table);
    session_id=randomUUID();
    const account=await post('user/register',{username:'Test',player_avatar_ids:['AvatarRickDefault']});
    assert.equal(account.status,200);
    const {player_id}=account.body;
    await sql("UPDATE users SET session_id=?,room_id='room',state='WORLD',coupons=5",[session_id]);
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('room','1','1')");
    await sql('DELETE FROM owned_items');
    for (const [item_id,quantity] of [['ItemBattery',10],['ItemFleeb',1],['ItemShinyPotion',1]])
        await sql('INSERT INTO owned_items SET ?',{player_id,item_id,quantity});
    const now=await require('../lib/arena').clock(env.pool);
    await sql('INSERT INTO asteroid_events SET ?',{event_id:raid.eventId,shard_id:randomUUID(),
        visible_at:now-20000,starts_at:now-10000,closes_at:now+60000,cleanup_at:now+90000,
        rewards_at:now+120000,ends_at:now+180000});
    events=[];
    env.world.activeSseConnections.set(player_id,(name,data)=>events.push([name,JSON.parse(data)]));
    assert.equal((await post('session/battle-boss',{raid_boss_id:'killer_asteroid',currency:'permits'})).status,200);
});

for (const [route,fields] of [
    ['recipe/use',{recipe_id:'RecipeSerum'}],
    ['use-shiny-potion',{}],
    ['morty/slots/ftue',{}],
    ['gacha',{gacha_id:'GachaMPProduct1'}]
]) test('saved raid protects inventory during '+route,async()=>{
    const use=()=>post('session/'+route,fields);
    const snapshot=()=>Promise.all(['users','owned_items','owned_morties','morty_growth','mortydex',
        'shiny_potions','storage_tutorials','asteroid_players','challenge_assignments','wild_encounters']
        .map(table=>sql('SELECT * FROM '+table)));
    const before=await snapshot(), count=events.length;
    const live=await use();
    assert.equal(live.status,409);
    loseWorker();
    assert.deepEqual(await use(),live);
    assert.deepEqual(await snapshot(),before);
    assert.equal(events.length,count);
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health]);
    const retry=await use();
    assert.equal(retry.status,200,JSON.stringify(retry.body.error));
    const profile=(await post('session/player-details')).body;
    const stock=id=>profile.owned_items.find(m=>m.item_id===id)?.quantity??0;
    assert.equal(profile.permits,49);
    assert.equal(profile.coupons,route==='gacha'?0:5);
    assert.equal(profile.owned_morties.length,route==='gacha'?4:1);
    assert.equal(profile.morty_slots,route==='morty/slots/ftue'?450:350);
    assert.equal(stock('ItemShinyPotion'),route==='use-shiny-potion'?0:1);
    assert.equal(stock('ItemPureSerum'),route==='gacha'?1:0);
    assert.equal(stock('ItemSerum'),route==='recipe/use'?1:0);
    assert.equal(stock('ItemBattery'),route==='recipe/use'?9:route==='morty/slots/ftue'?0:10);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters'),[{outcome:'ACTIVE'}]);
});

function loseWorker() {
    const {battle_id}=events.findLast(([name])=>name==='battle:start')[1];
    clearTimeout(env.battles.get(battle_id).timeoutId);
    env.battles.delete(battle_id);
}

for (const complete of [false,true]) test('saved raid blocks dimension '+(complete?'completion':'item'),async()=>{
    await sql("UPDATE room_ids SET world_id='5'");
    await sql('UPDATE users SET level=5,xp=1000,xp_lower=1000,xp_upper=1500');
    const items=['ItemDragonsTear','ItemDragonsSweat'];
    if (complete) for (const id of items)
        await sql('INSERT INTO owned_items(player_id,item_id,quantity) SELECT player_id,?,1 FROM users',[id]);
    const claim=()=>complete ? post('session/dimensions/dispense-dimension-ftue-rewards',{dimension_id:5})
        : post('session/dispense-item',{item_id:items[0]});
    const snapshot=()=>Promise.all(['dimension_progress','owned_items','owned_avatars','asteroid_players']
        .map(table=>sql('SELECT * FROM '+table)));
    const before=await snapshot(), count=events.length;
    const live=await claim();
    assert.equal(live.status,409);
    loseWorker();
    assert.deepEqual(await claim(),live);
    assert.deepEqual(await snapshot(),before);
    assert.equal(events.length,count);
    await sql('UPDATE asteroid_events SET total_damage=?',[raid.health]);
    const first=await claim(), repeat=await claim();
    assert.equal(first.status,200);
    if (complete) {
        assert.deepEqual(first.body.rewards.map(r=>r.player_avatar_id),['AvatarFrank']);
        assert.deepEqual(repeat,{status:200,body:{rewards:[]}});
    } else assert.deepEqual(repeat,first);
    const profile=(await post('session/player-details')).body;
    assert.equal(profile.owned_avatars.filter(a=>a.player_avatar_id==='AvatarFrank').length,complete?1:0);
    assert.deepEqual(profile.owned_items.filter(i=>items.includes(i.item_id)).map(i=>i.quantity),complete?[1,1]:[1]);
    assert.deepEqual(await sql('SELECT step,completed_at IS NOT NULL AS done FROM dimension_progress'),
        [{step:complete?2:1,done:Number(complete)}]);
});

for (const pit of [true,false]) test('saved battle blocks payout from '+(pit?'Fight Pit':'raid'),async()=>{
    const event_id=randomUUID(), now=await require('../lib/arena').clock(env.pool);
    await sql('INSERT INTO pit_events SET ?',{event_id,visible_at:now-20000,starts_at:now-10000,
        closes_at:now+60000,kickout_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
    if (pit) {
        await sql("INSERT INTO pit_players(event_id,user_id,score,achieved_at,last_battle_at,team) "+
            "SELECT ?,id,25,?,?,'[]' FROM users",[event_id,now-1000,now-1000]);
        await sql('UPDATE pit_events SET closes_at=?,kickout_at=?,rewards_at=?',[now,now,now]);
    } else {
        loseWorker();
        await sql('INSERT INTO asteroid_hits(battle_id,turn_number,credited,recorded_at) '+
            'SELECT battle_id,1,1,UTC_TIMESTAMP(6) FROM asteroid_matches');
        await sql('UPDATE asteroid_events SET total_damage=1,closes_at=?,cleanup_at=?,rewards_at=?',[now,now,now]);
        const entry=await post('arena/battle/bot',{event_id,use_energy:true,is_tutorial:false});
        assert.equal(entry.status,200,JSON.stringify(entry.body));
    }
    const claim=()=>pit ? post('arena/rewards/claim',{event_id}) : post('event/claimRewards',{event_id:raid.eventId});
    const snapshot=()=>Promise.all(['pit_players','pit_events','asteroid_players','asteroid_events',
        'wild_encounters','users','owned_items','owned_morties'].map(table=>sql('SELECT * FROM '+table)));
    const before=await snapshot(), count=events.length;
    const live=await claim();
    assert.deepEqual(live,{status:409,body:{error:{code:'FAILED'}}});
    loseWorker();
    assert.deepEqual(await claim(),live);
    assert.deepEqual(await snapshot(),before);
    assert.equal(events.length,count);
    if (pit) await sql('UPDATE asteroid_events SET total_damage=?',[raid.health]);
    else await sql('UPDATE pit_events SET closes_at=?,kickout_at=?',[now,now]);
    const paid=await claim();
    assert.equal(paid.status,200,JSON.stringify(paid.body.error));
    assert.ok(paid.body.result.length>0);
    const [{grants}]=await sql('SELECT grants FROM '+(pit?'pit_players':'asteroid_players'));
    assert.deepEqual(typeof grants==='string'?JSON.parse(grants):grants,paid.body.result);
    const after=await snapshot();
    assert.deepEqual(await claim(),{status:409,body:{error:{code:'ALREADY_CLAIMED'}}});
    assert.deepEqual(await snapshot(),after);
});
