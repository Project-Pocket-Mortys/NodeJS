'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {openStream} = require('./stream');
const env = require('./fixture').setupServer();
const sql = async (q,args=[]) => (await env.pool.execute(q,args))[0];
const checkPath = 'dimensions/check-if-dimension-ftue-rewards-dispensed';
const grantPath = 'dimensions/dispense-dimension-ftue-rewards';
let session;

beforeEach(async ()=>{
    session = 's';
    for (const table of ['owned_items','owned_avatars','room_ids','users']) await sql('DELETE FROM '+table);
    await sql("INSERT INTO users(secret,player_id,session_id,room_id,state,level,coins,coupons,player_avatar_id) VALUES "+
        "('fixture','p','s','room','WORLD',15,123,4,'AvatarRickDefault'),('other','q','t','room','WORLD',15,0,0,'AvatarRickDefault')");
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('room','5','1')");
    await sql("INSERT INTO owned_avatars(player_id,player_avatar_id) VALUES ('p',?)",[JSON.stringify(['AvatarRickDefault'])]);
});

async function post(path,fields={},status=200,session_id=session) {
    const res = await fetch(env.origin+'/session/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,player_id:'q',...fields})});
    const body = await res.json();
    assert.equal(res.status,status,path+' '+JSON.stringify(body.error));
    return body;
}
const done = (dimension_id,session_id)=>post(checkPath,{dimension_id},200,session_id);
const grant = (dimension_id,status)=>post(grantPath,{dimension_id},status);
const item = (item_id,status)=>post('dispense-item',{item_id},status);

for (const [id,avatar,items] of [
    [5,'AvatarFrank',['ItemDragonsTear','ItemDragonsSweat']],
    [6,'AvatarDrXenonBloom',[]],
    [7,'AvatarBethTheDestroyer',['ItemSentientSwitchblade','ItemWristMountedMatterScanner']]
]) test('default world '+id+' grants the advertised avatar once without assuming completion history',async ()=>{
    await sql('UPDATE room_ids SET world_id=?',[String(id)]);
    assert.deepEqual(await done(id),{hasFTUERewardsBeenDispensed:false});
    await post(grantPath,{dimension_id:id},401,'stale');
    await sql("UPDATE users SET level=1 WHERE player_id='p'");
    await grant(id,409);
    await sql("UPDATE users SET level=15 WHERE player_id='p'");
    for (const name of items) {
        await grant(id,409);
        await item(name);
    }
    const replies = await Promise.all([grant(id),grant(String(id))]);
    assert.deepEqual(replies.flatMap(r=>r.rewards),[{id:avatar,amount:1,amount_received:1,type:'AVATAR',player_avatar_id:avatar}]);
    assert.deepEqual(await grant(id),{rewards:[]});
    const profile = await post('player-details');
    assert.deepEqual(profile.owned_avatars.map(a=>a.player_avatar_id),['AvatarRickDefault',avatar]);
    assert.deepEqual([profile.coins,profile.coupons,profile.player_avatar_id],[123,4,'AvatarRickDefault']);
    assert.deepEqual(await sql("SELECT * FROM owned_avatars WHERE player_id='q'"),[]);
    assert.deepEqual(await done(id),{hasFTUERewardsBeenDispensed:false});
});

test('unmigrated Anatomy Park rolls back its avatar on a late room conflict',async t=>{
    await sql("UPDATE room_ids SET world_id='6'");
    const avatars=require('../lib/avatars');
    const award=avatars.award;
    t.mock.method(avatars,'award',async (...args)=>{
        const rewards=await award(...args);
        await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('ROOM','1','1')");
        return rewards;
    },{times:1});
    assert.equal((await grant(6,409)).error.code,'FAILED');
    const [saved]=await sql("SELECT player_avatar_id FROM owned_avatars WHERE player_id='p'");
    assert.deepEqual(JSON.parse(saved.player_avatar_id),['AvatarRickDefault']);
    await sql("DELETE FROM room_ids WHERE world_id='1'");
    assert.deepEqual((await grant(6)).rewards.map(r=>r.id),['AvatarDrXenonBloom']);
    assert.deepEqual((await grant(6)).rewards,[]);
});

test('baseline account with migration 012 persists actual completion through login independently of avatar import',async t=>{
    await env.pool.query(readFileSync(require.resolve('../migrations/012-dimensions.sql'),'utf8'));
    t.after(()=>env.pool.query('DROP TABLE dimension_progress'));
    await post('player-avatar/migrate',{player_avatar_ids:['AvatarFrank']});
    assert.deepEqual(await done(5),{hasFTUERewardsBeenDispensed:false});
    await item('ItemDragonsSweat',409);
    await item('ItemDragonsTear');
    await item('ItemDragonsSweat');
    await sql("UPDATE room_ids SET world_id='6'");
    await grant(5,409);
    await sql("UPDATE room_ids SET world_id='5'");
    assert.deepEqual(await grant(5),{rewards:[]});
    assert.deepEqual(await done(5,'t'),{hasFTUERewardsBeenDispensed:false});
    const res = await fetch(env.origin+'/user/login',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({secret:'fixture',consent_identifier:randomUUID()})});
    const url = new URL((await res.json()).session_url);
    const live = await openStream(env,t,url.pathname+url.search);
    session = live.messages.find(([name])=>name==='session:start')[1].session_id;
    assert.deepEqual(await done(5),{hasFTUERewardsBeenDispensed:true});
    assert.deepEqual(await grant(5),{rewards:[]});
    assert.deepEqual(await sql('SELECT dimension_id,step,avatar_id FROM dimension_progress'),
        [{dimension_id:5,step:2,avatar_id:'AvatarFrank'}]);
    await live.close();
});

test('baseline dimension ownership checks authenticate and never debit an already owned world',async ()=>{
    await post('dimensions/query',{},401,'stale');
    await post(checkPath,{dimension_id:5},401,'stale');
    const flags = await post('dimensions/query');
    for (let dimension_id=1;dimension_id<=7;dimension_id++) {
        assert.equal(flags['dimension_'+dimension_id+'_owned'],true);
        assert.deepEqual(await done(dimension_id),{hasFTUERewardsBeenDispensed:false});
        assert.deepEqual(await post('dimensions/buy',{dimension_to_buy_id:dimension_id},409),
            {error:{code:'PLAYER_ALREADY_OWNS_DIMENSION'}});
    }
    for (const id of [0,1,4,8,'05',true,[5]]) await grant(id,400);
    assert.deepEqual(await sql("SELECT coins,coupons FROM users WHERE player_id='p'"),[{coins:123,coupons:4}]);
});

test('installing 012 preserves legacy stock and ownership but records only explicit completion',async t=>{
    await item('ItemDragonsTear');
    await item('ItemDragonsSweat');
    assert.equal((await grant(5)).rewards.length,1);
    await env.pool.query(readFileSync(require.resolve('../migrations/012-dimensions.sql'),'utf8'));
    t.after(()=>env.pool.query('DROP TABLE dimension_progress'));
    assert.deepEqual(await done(5),{hasFTUERewardsBeenDispensed:false});
    assert.deepEqual(await grant(5),{rewards:[]});
    assert.deepEqual(await done(5),{hasFTUERewardsBeenDispensed:true});
    const migration = readFileSync(require.resolve('../migrations/027-dimension-receipts.sql'),'utf8');
    await env.pool.query(migration);
    await env.pool.query(migration);
    assert.deepEqual(await grant(5),{rewards:[]});
    assert.deepEqual(await sql('SELECT step,avatar_id,completion_receipt FROM dimension_progress'),
        [{step:2,avatar_id:'AvatarFrank',completion_receipt:null}]);
    assert.deepEqual(await sql('SELECT quantity FROM owned_items'),[{quantity:1},{quantity:1}]);
    const profile = await post('player-details');
    assert.deepEqual(profile.owned_avatars.map(a=>a.player_avatar_id),['AvatarRickDefault','AvatarFrank']);
});

test('disabled custom battles reject stale dimension requests and Android stage requests without starting',async ()=>{
    const messages = [];
    env.world.activeSseConnections.set('p',name=>messages.push(name));
    try {
        for (const n of [1,2,3]) {
            assert.deepEqual(await post('battle-custom-battle',{battle_config_id:'AnatomyParkFTUE'+n},409),
                {error:{code:'FAILED'}});
        }
        for (const fields of [{dimension_id:6},{battle_config_id:'AnatomyParkFTUE4'}])
            await post('battle-custom-battle',fields,400);
        assert.deepEqual(messages,[]);
        assert.equal(env.battles.size,0);
    } finally { env.world.activeSseConnections.delete('p'); }
});

for (const committed of [true,false]) test('default quest item recovery after lost reply '+committed,async t=>{
    const item_id='ItemDragonsTear';
    require('./commit-fault')(t,committed);
    const result=await item(item_id,committed?200:500);
    if (committed) assert.deepEqual(result,{item_id});
    else assert.deepEqual(await sql('SELECT * FROM owned_items'),[]);
    assert.deepEqual(await item(item_id),{item_id});
    assert.deepEqual(await sql('SELECT player_id,item_id,quantity FROM owned_items'),[{player_id:'p',item_id,quantity:1}]);
});
