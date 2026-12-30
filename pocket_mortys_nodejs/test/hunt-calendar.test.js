'use strict';
const {test,beforeEach}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const {mkdtempSync,writeFileSync,rmSync}=require('node:fs');
const {join}=require('node:path');
const {plan,install}=require('../tools/hunt-calendar');
const env=require('./fixture').setupServer({growth:true});
const config={start:'2027-01-01T00:00:00Z',activeMinutes:60,graceMinutes:60,intervalMinutes:120,
    count:3,rewards:['MortyBaby','MortyBacterium']};
const rows=async()=> (await env.pool.query('SELECT * FROM moving_events ORDER BY active_start'))[0];
beforeEach(async()=>{ await env.pool.query('DELETE FROM moving_events'); });

test('calendar rotates in UTC, rejects impossible times, overlaps and unknown rewards',()=>{
    const [a,b,c]=plan(config);
    assert.equal(a.active_start,1798761600);
    assert.equal(a.grace_start,a.active_start+3600);
    assert.equal(a.event_end,b.active_start);
    assert.equal(c.reward_morty_id,a.reward_morty_id);
    assert.notEqual(a.event_id,c.event_id);
    for (const change of [{start:'2027-01-01'},{start:'2027-02-30T00:00:00Z'},{activeMinutes:0},
        {graceMinutes:-1},{intervalMinutes:119},{count:1.5},{count:0},{count:1001},{rewards:[]},
        {rewards:['MortyBaby','unknown']}]) assert.throws(()=>plan({...config,...change}));
});

test('concurrent identical schedules insert once and replay preserves maintenance',async()=>{
    const runs=await Promise.all([install(env.pool,config),install(env.pool,config)]);
    assert.deepEqual(runs.map(x=>x.inserted).sort(),[0,3]);
    await env.pool.query('UPDATE moving_events SET maintenance=1');
    assert.deepEqual(await install(env.pool,config),{inserted:0,unchanged:3});
    const saved=await rows();
    assert.ok(saved.every(row=>row.maintenance===1));
    for (const change of [{graceMinutes:1},{rewards:['MortyRuby']},{start:'2026-12-31T21:00:00Z'}])
        await assert.rejects(install(env.pool,{...config,...change}),/conflict/);
    assert.deepEqual(await rows(),saved);
});

test('competing overlapping calendars cannot both publish even on an empty database',async()=>{
    const results=await Promise.allSettled([install(env.pool,config),
        install(env.pool,{...config,start:'2027-01-01T01:30:00Z'})]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    assert.match(results.find(r=>r.status==='rejected').reason.message,/conflict/);
    assert.equal((await rows()).length,3);
});

test('a late insert error rolls back every new hunt',async()=>{
    await env.pool.query("CREATE TRIGGER fail_second BEFORE INSERT ON moving_events FOR EACH ROW "+
        "BEGIN IF NEW.reward_morty_id='MortyBacterium' THEN SIGNAL SQLSTATE '45000'; END IF; END");
    try {
        await assert.rejects(install(env.pool,config),{code:'ER_SIGNAL_EXCEPTION'});
        assert.deepEqual(await rows(),[]);
    } finally { await env.pool.query('DROP TRIGGER fail_second'); }
});

test('CLI preview is offline and explicit apply extends the same calendar without duplicate rows',async t=>{
    const dir=mkdtempSync(join(require('node:os').tmpdir(),'hunt-'));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const file=join(dir,'rotation.json');
    const {port,database,user,password}=env.connection;
    const run=(...args)=>JSON.parse(execFileSync(process.execPath,[require.resolve('../tools/hunt-calendar'),file,...args],
        {encoding:'utf8',env:{...process.env,PM_HUNT_DB_PORT:String(port),PM_HUNT_DB_NAME:database,
            PM_HUNT_DB_USER:user,PM_HUNT_DB_PASSWORD:password}}));
    writeFileSync(file,JSON.stringify(config));
    assert.deepEqual(run(),plan(config));
    assert.deepEqual(await rows(),[]);
    assert.deepEqual(run('--apply'),{inserted:3,unchanged:0});
    writeFileSync(file,JSON.stringify({...config,count:4}));
    assert.deepEqual(run('--apply'),{inserted:1,unchanged:3});
    assert.equal((await rows()).length,4);
});
