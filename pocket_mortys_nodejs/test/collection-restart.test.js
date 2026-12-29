'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {openStream} = require('./stream');
const startWorker = require('./start-worker');
const env = require('./fixture').setupServer({growth:true});
const sql = async (...args)=>(await env.pool.query(...args))[0];

test('evolution, crafting, healing and attack edits survive worker exits before each response',async t=>{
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
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('party','1','1')");
    const ids=[];
    for (let i=0;i<4;i++) {
        const inputs=require('../lib/growth').initial('MortyScruffy');
        const enemy=require('../lib/wild-combat').generate('MortyScruffy','Normal',5,inputs);
        ids.push((await require('../lib/store-morty')(env.pool,{player_id:player},enemy,inputs)).row.owned_morty_id);
    }
    const [target,first,second,last]=ids;
    await sql('UPDATE decks SET owned_morty_ids=? WHERE player_id=?',[JSON.stringify([target,last]),player]);
    const launch = async crash=>{
        const worker = await startWorker(t,env,{player,room:'party',crash});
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
        await post('session/player-details',{session_id:stale},401);
    };
    const absorb=(donors,status)=>post('session/owned_morties/absorb',
        {owned_morty_id:target,absorb_owned_morty_ids:donors},status);
    const partial=await launch('partial');
    await assert.rejects(absorb([first,second]),{name:'TypeError'});
    assert.equal((await partial.exit)[0],83);
    const evolve=await launch('evolve');
    await login();
    const midway=await post('session/player-details');
    assert.equal(midway.owned_morties.find(m=>m.owned_morty_id===target).evolution_points,2);
    assert.equal(midway.owned_morties.some(m=>[first,second].includes(m.owned_morty_id)),false);
    await absorb([first,second],409);
    await assert.rejects(absorb([last]),{name:'TypeError'});
    assert.equal((await evolve.exit)[0],84);
    const crafter=await launch('inventory');
    await login();
    const profile=await post('session/player-details');
    assert.equal(profile.owned_morties.some(m=>ids.includes(m.owned_morty_id)),false);
    const evolved=profile.owned_morties.filter(m=>m.morty_id==='MortyUnkempt');
    assert.equal(evolved.length,1);
    assert.deepEqual(profile.decks[0].owned_morty_ids,[evolved[0].owned_morty_id]);
    await absorb([last],404);
    assert.equal((await sql('SELECT * FROM collection_receipts')).length,2);

    await post('session/join-room',{world_id:'1'});
    const current=evolved[0].owned_morty_id;
    await sql("DELETE FROM owned_items WHERE player_id=? AND item_id IN ('ItemSerum','ItemBattery','ItemFleeb')",[player]);
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemBattery',1),(?,'ItemFleeb',1)",[player,player]);
    await sql('UPDATE owned_morties SET hp=hp_stat-1 WHERE owned_morty_id=?',[current]);
    const craft=()=>post('session/recipe/use',{recipe_id:'RecipeSerum'});
    await assert.rejects(craft(),{name:'TypeError'});
    assert.equal((await crafter.exit)[0],85);
    const healer=await launch('inventory');
    await login();
    await post('session/join-room',{world_id:'1'});
    const crafted=await post('session/player-details');
    const quantity=(data,id)=>data.owned_items.find(i=>i.item_id===id)?.quantity??0;
    assert.equal(quantity(crafted,'ItemBattery'),0);
    assert.equal(quantity(crafted,'ItemFleeb'),0);
    assert.equal(quantity(crafted,'ItemSerum'),1);
    const use=status=>post('session/use-item',{item_id:'ItemSerum',owned_morty_id:current},status);
    await assert.rejects(use(),{name:'TypeError'});
    assert.equal((await healer.exit)[0],85);
    const editor=await launch('inventory');
    await login();
    await post('session/join-room',{world_id:'1'});
    const healed=await post('session/player-details');
    assert.equal(quantity(healed,'ItemSerum'),0);
    assert.equal(healed.owned_morties.find(m=>m.owned_morty_id===current).hp,evolved[0].hp_stat);
    await use(409);
    const starter=healed.owned_morties.find(m=>m.morty_id==='MortyDefault');
    // The evolved fighter has only its remembered balance. Move the starter's
    // attack in the same request, then drop the response after commit.
    await sql("UPDATE owned_morties SET attacks_array='[]' WHERE owned_morty_id=?",[current]);
    await sql("INSERT INTO morty_attack_ap(owned_row_id,attack_id,pp) SELECT id,'AttackSlam',0 "+
        'FROM owned_morties WHERE owned_morty_id=?',[current]);
    await assert.rejects(post('session/owned_morties/learn-attacks',{owned_morties:[
        {owned_morty_id:current,attack_ids:[null,'AttackSlam']},
        {owned_morty_id:starter.owned_morty_id,attack_ids:[null,null,'AttackOutburst']}
    ]}),{name:'TypeError'});
    assert.equal((await editor.exit)[0],85);
    await launch('reload');
    await login();
    const reloaded=await post('session/player-details');
    const slots=id=>reloaded.owned_morties.find(m=>m.owned_morty_id===id).owned_attacks;
    assert.deepEqual(slots(current),[{attack_id:'AttackSlam',position:1,pp:0,pp_stat:12}]);
    assert.deepEqual(slots(starter.owned_morty_id),[{...starter.owned_attacks[0],position:2}]);
    assert.deepEqual(await sql('SELECT * FROM morty_attack_ap'),[]);
    assert.deepEqual(await sql('SELECT operation FROM collection_receipts ORDER BY operation'),
        ['absorb','absorb','craft','use-item','learn-attacks'].map(operation=>({operation})));
});
