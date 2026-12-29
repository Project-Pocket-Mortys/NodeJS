'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const env = require('./fixture').setupServer();
const id = '9e5d1da5-e8d1-46a0-bb66-3ffc6b9c21ee';

async function post(action,session_id,headers={}) {
    const res = await fetch(env.origin+'/session/challenge/'+action,{
        method:'POST',headers:{'Content-Type':'application/json',...headers},
        body:JSON.stringify({session_id,challenge_id:id})
    });
    return [res.status,await res.json()];
}

test('shared challenges cannot supply an assignment or a reward without both switches',async t => {
    const query = async sql => (await env.pool.query(sql))[0];
    await query("INSERT INTO users(secret,session_id,player_id,coupons) VALUES ('one','s','p',5),('two','t','q',7)");
    // A completed shared row has no owner, even if its end time is still in the future.
    await env.pool.execute("INSERT INTO challenges(challenge_id,tag,target,progress,reward_type,reward_amount,end_time) "+
        "VALUES (?,'BattleWinPvWM',3,3,'COUPON',1,NOW()+INTERVAL 1 DAY)",[id]);
    const rows = await query('SELECT * FROM challenges');
    const frames = [];
    for (const player of ['p','q']) env.world.activeSseConnections.set(player,name=>frames.push(name));
    t.after(()=>{delete process.env.PM_NODE_GROWTH; delete process.env.PM_NODE_CHALLENGES;});
    for (const flag of [null,'PM_NODE_GROWTH','PM_NODE_CHALLENGES']) {
        delete process.env.PM_NODE_GROWTH;
        delete process.env.PM_NODE_CHALLENGES;
        if (flag) process.env[flag] = flag==='PM_NODE_GROWTH' ? 'campaign-v1' : 'rotate-v1';
        await t.test(flag || 'default',async () => {
            for (const session of ['s','t']) {
                assert.deepEqual(await post('list',session),[200,[]]);
                const denied = [404,{error:{code:'FAILED'}}];
                assert.deepEqual(await post('claim-reward',session),denied);
                assert.deepEqual(await post('claim-reward',undefined,{session_id:session}),denied);
            }
            for (const action of ['list','claim-reward']) {
                assert.deepEqual(await post(action,'expired'),[401,{error:{code:'SESSION_ID_INVALID'}}]);
                assert.deepEqual(await post(action,undefined),[400,{error:{code:'FAILED'}}]);
            }
        });
    }
    assert.deepEqual(await query('SELECT * FROM challenges'),rows);
    assert.deepEqual(await query('SELECT coupons FROM users ORDER BY player_id'),[{coupons:5},{coupons:7}]);
    assert.deepEqual(frames,[]);
});
