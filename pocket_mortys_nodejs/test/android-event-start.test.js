'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const events=require('../tools/android-events');
const {clock}=require('../lib/arena');
const {select,roots}=require('../tools/hunt-families');
const env=require('./fixture').setupServer({growth:true,beforeLoad:async pool=>{
    require('../lib/runtime').startAndroidEvents=await events.prepare(pool);
}});
const sql=async statement=>(await env.pool.query(statement))[0];
async function post(path,body,status=200) {
    const response=await fetch(env.origin+'/user/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(body)});
    const result=await response.json();
    assert.equal(response.status,status,JSON.stringify(result.error));
    return result;
}
const calendars=()=>Promise.all(['pit_events','asteroid_events','moving_events'].map(table=>sql('SELECT * FROM '+table)));

test('hunt family selection is restricted to reviewed disposable events',()=>{
    assert.equal(select(['--events']),'MortyBacterium');
    assert.equal(roots.length,11);
    for (const root of roots) assert.equal(select(['--events','--hunt-family',root]),root);
    for (const args of [['--hunt-family',roots[0]],['--events','--hunt-family'],
        ['--events','--hunt-family','MortyNoDinos'],['--events','--hunt-family',roots[0],'--hunt-family',roots[1]]])
        assert.throws(()=>select(args),/--hunt-family/);
});

test('Android fixture starts all calendars once at login, even after failed scheduling',async ()=>{
    const accounts=[];
    for (const username of ['Park','Peer']) {
        const {secret}=await post('register',{username,player_avatar_ids:['AvatarRickDefault']});
        accounts.push({secret});
    }
    assert.deepEqual(await sql('SELECT coins,coupons FROM users'),Array(2).fill({coins:1000,coupons:5}));
    await post('login',{secret:'invalid'},400);
    assert.deepEqual(await calendars(),[[],[],[]]);
    await sql("CREATE TRIGGER reject_hunt BEFORE INSERT ON moving_events FOR EACH ROW SIGNAL SQLSTATE '45000'");
    try { await post('login',accounts[0],500); }
    finally { await sql('DROP TRIGGER reject_hunt'); }
    assert.deepEqual(await calendars(),[[],[],[]]);
    const earliest=await clock(env.pool);
    await Promise.all(accounts.map(credentials=>post('login',credentials)));
    const saved=await calendars();
    assert.deepEqual(saved.map(rows=>rows.length),[1,1,1]);
    const [[pit],[raid],[hunt]]=saved;
    assert.ok(pit.starts_at>=earliest && pit.starts_at<=await clock(env.pool));
    assert.equal(raid.starts_at,pit.starts_at);
    assert.equal(hunt.active_start,Math.floor(pit.starts_at/1000));
    assert.equal(hunt.grace_start-hunt.active_start,3600);
    for (const event of [pit,raid]) assert.equal(event.closes_at-event.starts_at,3600000);
    await post('login',accounts[0]);
    assert.deepEqual(await calendars(),saved);
});

test('a lost event commit reply does not restart the hour on retry',async t=>{
    for (const table of ['pit_events','asteroid_events','moving_events']) await sql('DELETE FROM '+table);
    const start=await events.prepare(env.pool,'MortyArtCritic');
    const acquire=env.pool.getConnection.bind(env.pool);
    t.mock.method(env.pool,'getConnection',async ()=>{
        const db=await acquire();
        const commit=db.commit.bind(db);
        t.mock.method(db,'commit',async ()=>{
            await commit();
            throw new Error('lost schedule reply');
        });
        return db;
    },{times:1});
    await assert.rejects(start(),/lost schedule reply/);
    const saved=await calendars();
    assert.deepEqual(saved.map(rows=>rows.length),[1,1,1]);
    assert.equal(saved[2][0].reward_morty_id,'MortyArtCritic');
    await start();
    assert.deepEqual(await calendars(),saved);
});
