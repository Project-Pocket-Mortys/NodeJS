'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const env = require('./fixture').setupServer();
const sql = async (statement,args=[]) => (await env.pool.execute(statement,args))[0];
const initial = 'AvatarRickDefault', imported = 'AvatarRickKarate', bought = 'AvatarRickGreaser';

beforeEach(async ()=>{
    await sql('DELETE FROM owned_avatars');
    await sql('DELETE FROM users');
    await sql("INSERT INTO users(secret,session_id,player_id,player_avatar_id,coins,coupons) VALUES "+
        "('fixture','s','p',?,765,4),('neighbor','t','q',?,50,1)",[initial,initial]);
    await sql("INSERT INTO owned_avatars(player_id,player_avatar_id) VALUES ('p',?),('q',?)",
        [JSON.stringify([initial]),JSON.stringify([initial])]);
});

async function post(path,fields={},session_id='s') {
    const res = await fetch(env.origin+'/session/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,player_id:'q',...fields})});
    return {status:res.status,body:await res.json()};
}
const migrate = (ids,session)=>post('player-avatar/migrate',{player_avatar_ids:ids},session);
const buy = id=>post('player-avatar/buy',{player_avatar_id:id});
const select = id=>post('player-avatar/set-active',{player_avatar_id:id});
const saved = async player=>(await sql('SELECT player_avatar_id FROM owned_avatars WHERE player_id=?',[player]))[0].player_avatar_id;

test('baseline imports survive simultaneous avatar purchases, retries and profile reload',async ()=>{
    const ids = [initial,imported];
    const replies = await Promise.all([migrate(ids),buy(bought),migrate(ids)]);
    for (const reply of [replies[0],replies[2]]) {
        assert.deepEqual(reply,{status:200,body:ids.map(player_avatar_id=>({player_avatar_id}))});
    }
    assert.deepEqual(replies[1],{status:200,body:{coins:765,coupons:4,coins_deducted:0,
        result:{type:'AVATAR',player_avatar_id:bought}}});
    assert.deepEqual(JSON.parse(await saved('q')),[initial]);
    const profile = (await post('player-details')).body;
    assert.deepEqual(profile.owned_avatars.map(a=>a.player_avatar_id).sort(),[initial,imported,bought].sort());
    assert.equal(profile.player_avatar_id,bought);
    assert.equal((await select(imported)).status,200);
    assert.equal((await post('player-details')).body.player_avatar_id,imported);
});

test('baseline rejects stale sessions, unknown imports and unowned selections without changing the save',async ()=>{
    assert.equal((await migrate([imported],'expired')).status,401);
    assert.equal((await migrate(['AvatarUnknown'])).status,400);
    assert.equal((await migrate([initial,initial])).status,400);
    assert.equal((await select(imported)).status,409);
    assert.equal((await buy('AvatarUnknown')).status,400);
    assert.deepEqual(JSON.parse(await saved('p')),[initial]);
    assert.equal((await post('player-details')).body.player_avatar_id,initial);
});

test('baseline malformed ownership cannot be silently replaced by a purchase or import',async ()=>{
    await sql("UPDATE owned_avatars SET player_avatar_id=? WHERE player_id='p'",[JSON.stringify([initial,initial])]);
    assert.equal((await buy(bought)).status,409);
    assert.equal((await migrate([imported])).status,409);
    assert.deepEqual(JSON.parse(await saved('p')),[initial,initial]);
});
