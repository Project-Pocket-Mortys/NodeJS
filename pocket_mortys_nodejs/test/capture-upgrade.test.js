'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {openStream,until} = require('./stream');
const env = require('./fixture').setupServer();

test('a default catch can lead a campaign capture after migration without invented growth inputs',async t=>{
    let origin = env.origin, session_id = randomUUID();
    const sql = async (...args)=>(await env.pool.query(...args))[0];
    async function post(path,body={}) {
        const res = await fetch(origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...body}),signal:AbortSignal.timeout(5000)});
        const data = await res.json();
        assert.equal(res.status,200,path+' '+JSON.stringify(data.error));
        return data;
    }
    await post('user/register',{username:'Traveler',player_avatar_ids:['AvatarRickDefault']});
    const [{secret,player_id:player}] = await sql('SELECT secret,player_id FROM users');
    const room = randomUUID(), spawn = randomUUID();
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,'1','1')",[room]);
    await sql("UPDATE users SET session_id=?,room_id=?,state='WORLD'",[session_id,room]);
    await sql("DELETE FROM owned_items WHERE item_id='ItemMortyChip'");
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMortyChip',3)",[player]);
    env.world.SpawnedMorties.set(room,[{wild_morty_id:spawn,state:'WORLD',morty_id:'MortyScruffy',
        is_shiny:'Normal',placement:[1,2]}]);
    const messages = [];
    env.world.activeSseConnections.set(player,(key,data)=>messages.push([key,JSON.parse(data)]));
    const start = ()=>post('session/battle-wild-morty',{wild_morty_id:spawn});
    const chip = async ({battle_id,player})=>{
        await post('session/battle/ready',{battle_id});
        await post('session/battle/move',{battle_id,type:'ITEM',move_id:'ItemMortyChip',
            owned_morty_id:player.active_owned_morty});
    };
    await start();
    const first = messages.find(([key])=>key==='battle:start')[1];
    const roll = t.mock.method(Math,'random',()=>0.99);
    await chip(first);
    roll.mock.mockImplementation(()=>0);
    await chip(first);
    roll.mock.restore();
    const caught = messages.filter(([key])=>key==='battle:turn-result').at(-1)[1].player_datas.player.rewards[0].owned_morty;
    assert.equal(caught.owned_attacks[0].pp,11);
    env.world.activeSseConnections.delete(player);
    await env.migrate();
    const worker = await require('./start-worker')(t,env,{player,room,spawn});
    origin = worker.origin;
    const url = new URL((await post('user/login',{secret,consent_identifier:randomUUID()})).session_url);
    const live = await openStream(worker,t,url.pathname+url.search);
    session_id = live.messages.find(([key])=>key==='session:start')[1].session_id;
    const profile = ()=>post('session/player-details');
    const id = caught.owned_morty_id;
    const find = data=>data.owned_morties.find(m=>m.owned_morty_id===id);
    assert.deepEqual(find(await profile()),caught);
    await post('session/deck/edit',{deck_id:0,owned_morty_ids:[id]});
    await post('session/join-room',{world_id:'1'});
    await start();
    await until(()=>live.messages.some(([key])=>key==='battle:start'));
    const battle = live.messages.find(([key])=>key==='battle:start')[1];
    assert.equal(battle.player.active_owned_morty,id);
    assert.deepEqual(find(battle.player).owned_attacks,caught.owned_attacks);
    await sql('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle.battle_id]);
    await chip(battle);
    await until(()=>live.messages.some(([key])=>key==='battle:turn-result'));
    const result = live.messages.find(([key])=>key==='battle:turn-result')[1];
    assert.equal(result.outcome,'CAUGHT');
    const next = result.player_datas.player.rewards[0].owned_morty;
    const saved = await profile();
    assert.deepEqual(find(saved),caught);
    assert.deepEqual(saved.owned_morties.find(m=>m.owned_morty_id===next.owned_morty_id),next);
    assert.deepEqual(await sql('SELECT m.owned_morty_id FROM owned_morties m JOIN morty_growth g ON g.owned_row_id=m.id'),
        [{owned_morty_id:next.owned_morty_id}]);
    assert.deepEqual(await sql('SELECT * FROM trainer_growth'),[]);
    await live.close();
});
