'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const env = require('./fixture').setupServer();
const frames = [];
const stale = 'daddb670-cdca-11ef-aa7c-d3a467998ef3';

test('inactive events', async t => {
    await env.pool.query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('field','1','1')");
    await env.pool.query("INSERT INTO users(secret,player_id,session_id,room_id,state,coins,coupons,permits) VALUES ('fixture','p','s','field','WORLD',1000,5,8)");
    env.world.activeSseConnections.set('p',(name,json)=>frames.push([name,json]));
    await t.test('a listed gacha product without a draw policy cannot charge the account',async ()=>{
        await expectPost('session/gacha',409,{error:{code:'FAILED'}},{gacha_id:'GachaMPProduct1'});
        await unchanged();
    });
    await t.test('disabled raid refuses entry without starting a battle or spending permits',async () => {
        await expectPost('session/battle-boss',409,{error:{code:'FAILED'}});
        await expectPost('session/battle-boss',409,{error:{code:'FAILED'}},{session_id:null});
        await unchanged();
    });

    await t.test('disabled Fight Pit advertises no season, standings or energy',async () => {
        await expectPost('arena/events/list',200,{events:[]});
        await expectPost('arena/scores/list',404,{error:{code:'FAILED'}},{player_id:'other'});
        await expectPost('arena/energy/fetch',404,{error:{code:'FAILED'}});
        await expectPost('arena/battle/bot',409,{error:{code:'ARENA_NOT_ACTIVE'}});
        await unchanged();
    });

    await t.test('disabled event inboxes are arrays and repeated claims cannot pay out',async () => {
        for (const path of ['event/pendingRewards','arena/rewards/pending/list'])
            await expectPost(path,200,{result:[]});
        for (const path of ['event/claimRewards','arena/rewards/claim']) {
            for (let i=0;i<2;i++) await expectPost(path,409,{error:{code:'NO_REWARDS_PENDING'}});
        }
        await unchanged();
    });
});

async function expectPost(path,status,payload,fields={}) {
    const res = await fetch(env.origin+'/'+path,{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id:'s',event_id:stale,...fields})
    });
    assert.equal(res.status,status,path);
    assert.deepEqual(await res.json(),payload,path);
}

async function unchanged() {
    assert.equal(env.battles.size,0);
    assert.deepEqual(frames,[]);
    const [rows] = await env.pool.query("SELECT state,coins,coupons,permits FROM users WHERE player_id='p'");
    assert.deepEqual(rows,[{state:'WORLD',coins:1000,coupons:5,permits:8}]);
}
