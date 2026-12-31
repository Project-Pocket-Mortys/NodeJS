'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setupServer} = require('./fixture');
const {until,openStream} = require('./stream');
const compile = require('../lib/wild-rosters');
const divisions = require('../lib/divisions.json');
const legacy = new Set(require('../lib/wild-pool').morties.map(m=>m.morty_id));
const ids = [1,2,3,4,5,6,7];
const sample = Object.fromEntries(ids.map(i=>[i,{pools:[1,2,3,4].map(d=>
    Object.keys(divisions).filter(id=>divisions[id]===d && !legacy.has(id)).slice(2*i,2*i+2))}]));
const repo = process.env.PM_TEST_PEER_REPO;
const dimensions = repo ? require('../tools/peer-dimensions')(repo) : sample;
const weights = [60,28,9,3];
const room = i=>'district-'+(90-i);
const session_id = randomUUID();
const env = setupServer({growth:true,async beforeLoad(pool){
    require('../lib/runtime').pickWild = compile(dimensions,weights);
    for (const i of ids) await pool.execute("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,?,'1')",[room(i),String(i)]);
}});

test('division cutoffs, first and last species and malformed rosters',()=>{
    for (const i of ids) {
        for (const [division,threshold] of [0,60,88,97].entries()) {
            for (const fraction of [0,0.999999]) {
                const draws = [threshold/100,fraction];
                const pick = compile(dimensions,weights,()=>draws.shift());
                assert.equal(pick(String(i)),dimensions[i].pools[division].at(fraction?-1:0));
            }
        }
    }
    const invalid = structuredClone(sample);
    invalid[1].pools[1].push(invalid[1].pools[0][0]);
    assert.throws(()=>compile(invalid,weights),/division/);
    assert.throws(()=>compile(sample,[60,28,9,4]),/weights/);
    assert.throws(()=>compile(sample,weights)('8'),/Unknown/);
    assert.throws(()=>compile({},weights),/Missing/);
});

async function post(path,body={}) {
    const res = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,...body})});
    const json = await res.json();
    assert.equal(res.status,200,path+' '+JSON.stringify(json.error));
    return json;
}
function verify(i,morties) {
    assert.equal(morties.length,8);
    for (const m of morties) {
        assert.ok(dimensions[i].pools[m.division-1].includes(m.morty_id),i+' '+m.morty_id);
        assert.ok(!('world_id' in m || 'worldId' in m || 'is_shiny' in m));
    }
}

test('world-specific startup, join, refresh, fresh stream and capture replacement',async t=>{
    await until(()=>env.world.SpawnedMorties.has(room(7)));
    const account = await post('user/register',{username:'Travel',player_avatar_ids:['AvatarRickDefault']});
    const {owned_morty_id} = account.owned_morties[0];
    await env.pool.execute('UPDATE users SET session_id=?,level=30',[session_id]);
    for (const i of ids) {
        const original = env.world.SpawnedMorties.get(room(i));
        if (i===2) env.world.SpawnedMorties.delete(room(i));
        const joined = await post('session/join-room',{world_id:String(i)});
        verify(i,joined.wild_morties);
        assert.equal(joined.room_id,room(i));
        if (i!==2) assert.deepEqual(joined.wild_morties.map(m=>m.wild_morty_id),original.map(m=>m.wild_morty_id));
        for (const bot of joined.bots) assert.ok(bot.owned_morties.every(m=>legacy.has(m.morty_id)));
        if (i===3) env.world.SpawnedMorties.delete(room(i));
        verify(i,(await post('session/room-details')).wild_morties);
    }
    env.world.SpawnedMorties.delete(room(7));
    const token = require('jsonwebtoken').sign({session_id},'local-fixture');
    const live = await openStream(env,t,'/sse?token='+encodeURIComponent(token));
    const additions = ()=>live.messages.filter(([name])=>name==='room:wild-morty-added').map(([,data])=>data);
    await until(()=>additions().length===8);
    verify(7,additions());
    const {wild_morty_id} = additions()[0];
    await post('session/battle-wild-morty',{wild_morty_id});
    await until(()=>live.messages.some(([name])=>name==='battle:start'));
    const {battle_id} = live.messages.find(([name])=>name==='battle:start')[1];
    await env.pool.execute('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle_id]);
    await post('session/battle/ready',{battle_id});
    await post('session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMortyChip'});
    await until(()=>additions().length===9);
    const saved = (await post('session/room-details')).wild_morties;
    verify(7,saved);
    assert.deepEqual(saved.map(m=>m.wild_morty_id),additions().slice(1).map(m=>m.wild_morty_id));
    await live.close();
    const reconnect = await openStream(env,t,'/sse?token='+encodeURIComponent(token));
    const replay = ()=>reconnect.messages.filter(([name])=>name==='room:wild-morty-added').map(([,m])=>m);
    await until(()=>replay().length===8);
    assert.deepEqual(replay().map(m=>m.wild_morty_id),saved.map(m=>m.wild_morty_id));
    await reconnect.close();
});

test('the Android wild fixture requires an explicit local snapshot and validates every room slot',()=>{
    const {load,verifyRoom} = require('../tools/wild-fixture');
    assert.equal(load([]),null);
    assert.throws(()=>load(['--wild-fixture']),/checkout/);
    assert.throws(()=>load(['--wild-fixture','--events']),/checkout/);
    assert.throws(()=>load(['--wild-fixture','a','--wild-fixture','b']),/once/);
    const members = Array.from({length:8},(_,i)=>({wild_morty_id:'spawn-'+i,
        morty_id:sample[1].pools[i%4][0],division:i%4+1}));
    const first = {world_id:'1',wild_morties:members};
    verifyRoom(sample,'1',first);
    assert.throws(()=>verifyRoom(sample,'2',{...first,world_id:'2'}));
    assert.throws(()=>verifyRoom(sample,'1',{...first,wild_morties:members.slice(1)}));
    assert.throws(()=>verifyRoom(sample,'1',{...first,wild_morties:members.map(()=>members[0])}));
    assert.throws(()=>verifyRoom(sample,'1',{...first,wild_morties:members.map(m=>({...m,division:1}))}));
    if (repo) {
        const fixture = load(['--wild-fixture',repo]);
        for (const id of ids) {
            const species = fixture.pickWild(String(id));
            assert.ok(dimensions[id].pools[divisions[species]-1].includes(species));
        }
    }
});

test('Scruffy journey alternates species and fixes only the initial Scruffy roll',async t=>{
    const {pool}=env;
    const draw=await require('../tools/wild-fixture').scruffyJourney(pool);
    t.after(async ()=>{await pool.query('DROP TRIGGER scruffy_roll');});
    assert.deepEqual(Array.from({length:8},draw),Array(4).fill(['MortyScruffy','MortyDefault']).flat());
    for (const [id,expected] of [['MortyScruffy',0],['MortyDefault',193]]) {
        const key=randomUUID();
        await pool.execute(`INSERT INTO wild_encounters
            (battle_id,player_id,room_id,spawn_id,opponent_json,growth_json,current_json,next_roll)
            VALUES (?,?,?,?,?,'{}','{}',193)`,[key,randomUUID(),'journey',randomUUID(),JSON.stringify({morty_id:id})]);
        const read=async ()=>(await pool.execute('SELECT next_roll FROM wild_encounters WHERE battle_id=?',[key]))[0][0].next_roll;
        assert.equal(await read(),expected);
        await pool.execute('UPDATE wild_encounters SET next_roll=145 WHERE battle_id=?',[key]);
        assert.equal(await read(),145);
    }
});
