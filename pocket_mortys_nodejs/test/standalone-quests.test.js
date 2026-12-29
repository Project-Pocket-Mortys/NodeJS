'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {randomUUID} = require('node:crypto');
const {openStream} = require('./stream');
const env = require('./fixture').setupServer({beforeLoad:async pool=>{
    const migration = readFileSync(require.resolve('../migrations/012-dimensions.sql'),'utf8');
    await pool.query(migration);
    await pool.query(migration);
}});
process.env.PM_NODE_DIMENSIONS = 'quests-v1';

async function post(path,body,status=200) {
    const response = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(body)});
    const data = await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(data.error));
    return data;
}

test('standalone quests validate avatar IDs before writing registration',async ()=>{
    const invalid = await post('user/register',{username:'Invalid',player_avatar_ids:['InvalidAvatar']},400);
    assert.equal(invalid.error.code,'PLAYER_AVATAR_IDS_INVALID');
    const [rows] = await env.pool.query("SELECT id FROM users WHERE username='Invalid'");
    assert.deepEqual(rows,[]);
});

test('standalone quests preserve imports and first-visit ownership across login without campaign growth',async t=>{
    const initial = 'AvatarRickDefault', reward = 'AvatarFrank', imported = 'AvatarRickKarate';
    await post('user/register',{username:'Explorer',player_avatar_ids:[initial]});
    const [[{secret}]] = await env.pool.query("SELECT secret FROM users WHERE username='Explorer'");
    await env.pool.query("UPDATE users SET level=5,coins=125,coupons=3 WHERE username='Explorer'");
    await env.pool.query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('anime','5','1')");
    let session_id;
    async function login() {
        const url = new URL((await post('user/login',{secret,consent_identifier:randomUUID()})).session_url);
        const live = await openStream(env,t,url.pathname+url.search);
        session_id = live.messages.find(([name])=>name==='session:start')[1].session_id;
        await live.close();
    }
    const call = (path,data={},status)=>post('session/'+path,{session_id,...data},status);
    const select = status=>call('player-avatar/set-active',{player_avatar_id:reward},status);
    const complete = ()=>call('dimensions/dispense-dimension-ftue-rewards',{dimension_id:5});
    const done = async ()=> (await call('dimensions/check-if-dimension-ftue-rewards-dispensed',
        {dimension_id:5})).hasFTUERewardsBeenDispensed;
    await login();
    await call('join-room',{world_id:'5'});
    assert.equal((await select(409)).error.code,'PLAYER_AVATAR_NOT_OWNED');
    assert.equal((await call('player-avatar/buy',{player_avatar_id:reward},409)).error.code,'INVALID_PLAYER_AVATAR');
    assert.equal(await done(),false);
    for (const item_id of ['ItemDragonsTear','ItemDragonsSweat']) await call('dispense-item',{item_id});
    const migrate = ()=>call('player-avatar/migrate',{player_avatar_ids:[imported]});
    const [win,receipt] = await Promise.all([complete(),migrate()]);
    assert.deepEqual(receipt,[{player_avatar_id:imported}]);
    assert.deepEqual(win.rewards.map(r=>r.id),[reward]);
    assert.equal((await call('player-details')).player_avatar_id,initial);
    await select(200);
    await login();
    assert.equal(await done(),true);
    assert.deepEqual(await complete(),{rewards:[]});
    assert.deepEqual(await migrate(),receipt);
    const profile = await call('player-details');
    assert.deepEqual(profile.owned_avatars.map(a=>a.player_avatar_id).sort(),[initial,reward,imported].sort());
    assert.deepEqual([profile.player_avatar_id,profile.coins,profile.coupons],[reward,125,3]);
});
