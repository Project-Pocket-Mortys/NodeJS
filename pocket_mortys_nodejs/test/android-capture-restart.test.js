'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {openStream,until}=require('./stream');
const env=require('./fixture').setupServer({growth:true,challenges:true,
    beforeLoad:pool=>pool.query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('capture','1','1')")});

for (const phase of ['before','after']) test(`Android capture worker drops both replies ${phase} commit and a fresh stream reloads durable state`,{timeout:45000},async t=>{
    const rollback=phase==='before';
    const {start}=require('../tools/android-capture-restart');
    let origin,session_id;
    const children=[],streams=[];
    t.after(async ()=>{
        // A worker exit can also reject the reader's close promise.
        await Promise.allSettled(streams.map(close=>close()));
        await Promise.all(children.map(child=>child.close()));
    });
    const post=async (path,fields={})=>fetch(origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({session_id,...fields}),signal:AbortSignal.timeout(10000)});
    const request=async (path,fields)=>{
        const response=await post(path,fields);
        assert.equal(response.status,200,path);
        return response.json();
    };
    const launch=async crash=>{
        const child=await start(env.connection,{crash,port:0,udpPort:0});
        children.push(child);
        origin='http://127.0.0.1:'+child.port;
        return child;
    };
    const first=await launch(phase);
    const {secret}=await request('user/register',{username:rollback?'BeforeTest':'AfterTest',player_avatar_ids:['AvatarRickDefault']});
    async function login(){
        const {session_url}=await request('user/login',{secret,consent_identifier:randomUUID()});
        const url=new URL(session_url);
        const stream=await openStream({origin},{after:close=>streams.push(close)},url.pathname+url.search);
        session_id=stream.messages.find(([name])=>name==='session:start')[1].session_id;
        return stream;
    }
    const live=await login();
    const {wild_morties}=await request('session/join-room',{world_id:'1'});
    const {wild_morty_id,morty_id}=wild_morties[0];
    await request('session/battle-wild-morty',{wild_morty_id});
    const started=()=>live.messages.find(([k])=>k==='battle:start');
    await until(started);
    const {battle_id,player}=started()[1];
    await env.pool.execute('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle_id]);
    await request('session/battle/ready',{battle_id});
    const move=()=>post('session/battle/move',{battle_id,type:'ITEM',move_id:'ItemMortyChip',
        owned_morty_id:player.active_owned_morty});
    const disconnected=live.done.catch(error=>assert.equal(error.name,'TypeError'));
    await assert.rejects(move(),{name:'TypeError'});
    assert.equal(await first.exit,rollback?71:72);
    await disconnected;
    assert.ok(!live.messages.some(([name])=>name==='battle:turn-result'));
    const stale=session_id;
    await launch(false);
    const fresh=await login();
    assert.notEqual(session_id,stale);
    assert.equal((await move()).status,404);
    assert.equal((await post('session/player-details',{session_id:stale})).status,401);
    const profile=await request('session/player-details');
    const [[receipt]]=await env.pool.execute('SELECT player_id,outcome,turn_number,captured_row_id FROM wild_encounters WHERE battle_id=?',[battle_id]);
    const [stock]=await env.pool.execute("SELECT quantity FROM owned_items WHERE item_id='ItemMortyChip' AND player_id=?",[receipt.player_id]);
    assert.deepEqual(stock,[{quantity:rollback?1:0}]);
    assert.equal(profile.owned_items.find(m=>m.item_id==='ItemMortyChip')?.quantity??0,rollback?1:0);
    assert.equal(profile.owned_morties.length,rollback?1:2);
    const [owned]=await env.pool.execute('SELECT owned_morty_id FROM owned_morties WHERE player_id=?',[receipt.player_id]);
    assert.deepEqual(owned.map(m=>m.owned_morty_id).sort(),profile.owned_morties.map(m=>m.owned_morty_id).sort());
    assert.equal(receipt.turn_number,rollback?0:1);
    if (rollback) {
        assert.equal(receipt.outcome,'ACTIVE');
        assert.equal(receipt.captured_row_id,null);
        assert.equal(profile.owned_morties[0].owned_morty_id,player.active_owned_morty);
    } else {
        const [[saved]]=await env.pool.execute("SELECT owned_morty_id FROM wild_encounters w JOIN owned_morties m "+
            "ON w.captured_row_id=m.id WHERE battle_id=? AND outcome='CAUGHT'",[battle_id]);
        assert.equal(profile.owned_morties.find(m=>m.owned_morty_id===saved.owned_morty_id).morty_id,morty_id);
    }
    assert.ok(!fresh.messages.some(([name])=>name.startsWith('battle:')));
    await fresh.close();
});
