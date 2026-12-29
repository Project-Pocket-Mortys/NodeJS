'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {openStream} = require('./stream');
const startWorker = require('./start-worker');
const env = require('./fixture').setupServer({growth:true});
const sql = async (...args)=>(await env.pool.query(...args))[0];

test('lost quest responses preserve ordered items, completion and selected avatars across login',async t=>{
    let origin = env.origin, session_id = randomUUID();
    async function post(path,body={},status=200) {
        const res = await fetch(origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...body}),signal:AbortSignal.timeout(5000)});
        const data = await res.json();
        assert.equal(res.status,status,path+' '+JSON.stringify(data.error));
        return data;
    }
    const initial = 'AvatarRickDefault';
    await post('user/register',{username:'Traveler',player_avatar_ids:[initial]});
    const [{secret,player_id:player}] = await sql('SELECT secret,player_id FROM users');
    await sql("UPDATE users SET session_id=?,level=15,coins=125,coupons=3",[session_id]);
    for (const id of [5,6,7]) await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,?,'1')",
        ['quest'+id,String(id)]);
    const launch = async crash=>{
        const worker = await startWorker(t,env,{player,room:'quest5',crash,quests:true});
        origin = worker.origin;
        return worker;
    };
    const login = async ()=>{
        const stale = session_id;
        const url = new URL((await post('user/login',{secret,consent_identifier:randomUUID()})).session_url);
        const stream = await openStream({origin},t,url.pathname+url.search);
        session_id = stream.messages.find(([name])=>name==='session:start')[1].session_id;
        assert.notEqual(session_id,stale);
        await stream.close();
        await post('session/dimensions/query',{session_id:stale},401);
    };
    const join = id=>post('session/join-room',{world_id:String(id)});
    const item = (item_id,status)=>post('session/dispense-item',{item_id},status);
    const complete = (dimension_id,status)=>post('session/dimensions/dispense-dimension-ftue-rewards',{dimension_id},status);
    const done = async dimension_id=>(await post('session/dimensions/check-if-dimension-ftue-rewards-dispensed',
        {dimension_id})).hasFTUERewardsBeenDispensed;
    const profile = ()=>post('session/player-details');
    const worker = await launch('checkpoint');
    await join(5);
    const tear = 'ItemDragonsTear', sweat = 'ItemDragonsSweat';
    await assert.rejects(item(tear),{name:'TypeError'});
    assert.equal((await worker.exit)[0],80);
    const finisher = await launch('completion');
    await login();
    assert.equal(await done(5),false);
    await complete(5,409);
    await join(7);
    await item(tear,409);
    await item('ItemWristMountedMatterScanner',409);
    await join(5);
    assert.deepEqual(await item(tear),{item_id:tear});
    await item(sweat);
    await assert.rejects(complete(5),{name:'TypeError'});
    assert.equal((await finisher.exit)[0],81);
    await launch('reload');
    await login();
    assert.equal(await done(5),true);
    assert.deepEqual(await complete(5),{rewards:[]});
    assert.equal((await profile()).player_avatar_id,initial);
    await post('session/player-avatar/set-active',{player_avatar_id:'AvatarFrank'});
    const blade = 'ItemSentientSwitchblade', scanner = 'ItemWristMountedMatterScanner';
    for (const [id,items,avatar] of [[6,[],'AvatarDrXenonBloom'],[7,[blade,scanner],'AvatarBethTheDestroyer']]) {
        await join(id);
        assert.equal(await done(id),false);
        for (const name of items) await item(name);
        assert.deepEqual((await complete(id)).rewards.map(r=>r.player_avatar_id),[avatar]);
    }
    await login();
    for (const id of [5,6,7]) {
        assert.equal(await done(id),true);
        assert.deepEqual(await complete(id),{rewards:[]});
    }
    const reloaded = await profile();
    assert.deepEqual([reloaded.coins,reloaded.coupons,reloaded.player_avatar_id],[125,3,'AvatarFrank']);
    assert.deepEqual(reloaded.owned_avatars.map(a=>a.player_avatar_id),
        [initial,'AvatarFrank','AvatarDrXenonBloom','AvatarBethTheDestroyer']);
    const names = [tear,sweat,blade,scanner];
    assert.deepEqual(reloaded.owned_items.filter(m=>names.includes(m.item_id)).map(m=>[m.item_id,m.quantity]).sort(),
        names.map(name=>[name,1]).sort());
    assert.deepEqual(await sql('SELECT dimension_id,step,completed_at IS NOT NULL AS done FROM dimension_progress ORDER BY dimension_id'),
        [{dimension_id:5,step:2,done:1},{dimension_id:6,step:0,done:1},{dimension_id:7,step:2,done:1}]);
});
