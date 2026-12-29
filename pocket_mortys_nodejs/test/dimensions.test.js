'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const env = require('./fixture').setupServer({growth:true});
process.env.PM_NODE_DIMENSIONS = 'quests-v1';
const sql = async (...args)=>(await env.pool.query(...args))[0];
async function post(path,fields={},session_id='s') {
    const response = await fetch(env.origin+'/session/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,...fields})});
    return {status:response.status,body:await response.json()};
}
const item = item_id=>post('dispense-item',{item_id});
const complete = dimension_id=>post('dimensions/dispense-dimension-ftue-rewards',{dimension_id});
const check = async (dimension_id,s)=>(await post('dimensions/check-if-dimension-ftue-rewards-dispensed',
    {dimension_id},s)).body.hasFTUERewardsBeenDispensed;
const world = id=>sql('UPDATE room_ids SET world_id=?',[String(id)]);
beforeEach(async ()=>{
    env.battles.clear();
    for (const table of ['room_ids','owned_items','owned_avatars','users']) await sql('DELETE FROM '+table);
    await sql("INSERT INTO users(secret,session_id,player_id,room_id,state,level,coupons,player_avatar_id) VALUES "+
        "('fixture','s','p','room','WORLD',15,7,'AvatarRickDefault'),('other','t','q','room','WORLD',15,0,'AvatarRickDefault')");
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('room','5','1')");
    await sql("INSERT INTO owned_avatars(player_id,player_avatar_id) VALUES ('p',?)",[JSON.stringify(['AvatarRickDefault'])]);
});

test('seven owned dimensions, strict identifiers and no purchase debit',async ()=>{
    assert.equal((await post('dimensions/query',{},'unknown')).status,401);
    const flags = (await post('dimensions/query')).body;
    assert.equal(Object.keys(flags).length,7);
    for (let id=1;id<=7;id++) {
        assert.equal(flags['dimension_'+id+'_owned'],true);
        assert.equal(await check(id),false);
        assert.equal((await post('dimensions/buy',{dimension_to_buy_id:id})).body.error.code,'PLAYER_ALREADY_OWNS_DIMENSION');
    }
    assert.equal((await complete(1)).status,400);
    assert.equal((await complete('5')).status,400);
    assert.equal((await post('dimensions/buy',{dimension_to_buy_id:8})).status,400);
    assert.equal((await item('ItemMortyChip')).status,400);
    assert.equal((await sql("SELECT coupons FROM users WHERE player_id='p'"))[0].coupons,7);
});

for (const [id,level,items,avatar] of [
    [5,5,['ItemDragonsTear','ItemDragonsSweat'],'AvatarFrank'],
    [6,10,[],'AvatarDrXenonBloom'],
    [7,15,['ItemSentientSwitchblade','ItemWristMountedMatterScanner'],'AvatarBethTheDestroyer']
]) test('world '+id+' checks level, order, account isolation and concurrent completion',async ()=>{
    const begin = ()=>items.length?item(items[0]):complete(id);
    await world(1);
    assert.equal((await begin()).status,409);
    await world(id);
    await sql('UPDATE users SET level=?',[level-1]);
    assert.equal((await begin()).status,409);
    await sql('UPDATE users SET level=?',[level]);
    env.battles.set('fight',{player_id:'p',state:'ACTIVE'});
    assert.equal((await begin()).status,409);
    env.battles.clear();
    if (items.length) {
        assert.equal((await item(items[1])).status,409);
        assert.equal((await complete(id)).status,409);
        for (const name of items) {
            const replies = await Promise.all([item(name),item(name)]);
            for (const r of replies) assert.deepEqual(r,{status:200,body:{item_id:name}});
        }
    }
    const replies = await Promise.all([complete(id),complete(id)]);
    assert.ok(replies.every(r=>r.status===200));
    assert.deepEqual(replies.flatMap(r=>r.body.rewards),[{id:avatar,amount:1,type:'AVATAR',player_avatar_id:avatar}]);
    assert.equal(await check(id),true);
    assert.equal(await check(id,'t'),false);
    const profile = (await post('player-details')).body;
    assert.equal(profile.player_avatar_id,'AvatarRickDefault');
    assert.deepEqual(profile.owned_avatars.map(r=>r.player_avatar_id),['AvatarRickDefault',avatar]);
    assert.deepEqual(profile.owned_items.map(r=>[r.item_id,r.quantity]).sort(),items.map(name=>[name,1]).sort());
    assert.deepEqual((await complete(id)).body,{rewards:[]});
});

test('existing items recover a prefix and prior avatar ownership still needs completion',async ()=>{
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES ('p','ItemDragonsTear',3)");
    await sql('UPDATE owned_avatars SET player_avatar_id=?',[JSON.stringify(['AvatarRickDefault','AvatarFrank'])]);
    assert.equal(await check(5),false);
    assert.equal((await item('ItemDragonsSweat')).status,200);
    assert.deepEqual((await complete(5)).body,{rewards:[]});
    assert.equal(await check(5),true);
    assert.equal((await sql("SELECT quantity FROM owned_items WHERE item_id='ItemDragonsTear'"))[0].quantity,3);
    await sql("UPDATE owned_items SET quantity=0 WHERE item_id='ItemDragonsSweat'");
    assert.equal((await item('ItemDragonsSweat')).status,409);
});

test('unreadable or duplicate save rows reject and late failures roll back inventory and avatar',async ()=>{
    await sql("CREATE TRIGGER reject_step BEFORE UPDATE ON dimension_progress FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try {
        assert.equal((await item('ItemDragonsTear')).status,500);
        assert.deepEqual(await sql('SELECT * FROM owned_items'),[]);
        await world(6);
        assert.equal((await complete(6)).status,500);
        assert.equal(await check(6),false);
        assert.deepEqual(JSON.parse((await sql('SELECT player_avatar_id FROM owned_avatars'))[0].player_avatar_id),['AvatarRickDefault']);
    } finally { await sql('DROP TRIGGER reject_step'); }
    await sql("UPDATE owned_avatars SET player_avatar_id='{}'");
    assert.equal((await complete(6)).status,409);
    await sql("UPDATE owned_avatars SET player_avatar_id='[]'");
    await sql("INSERT INTO owned_avatars(player_id,player_avatar_id) VALUES ('p','[]')");
    assert.equal((await complete(6)).status,409);
    assert.equal(await check(6),false);
});
