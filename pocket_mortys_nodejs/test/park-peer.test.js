'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {stream,until} = require('./stream');
const {launcherTeams} = require('../tools/park-fixture');
const parkTeams = launcherTeams({peer:true,checkOnly:false});
const env = require('./fixture').setupServer({growth:true,parkTeams});
process.env.PM_NODE_DIMENSIONS = 'quests-v1';
const sql = async (...args)=>(await env.pool.query(...args))[0];

test('peer Park rehearsal is explicit and clamps levels for a fresh party',()=>{
    assert.throws(()=>launcherTeams({requested:true,peer:true}),/only one/);
    assert.throws(()=>launcherTeams({peer:true,checkOnly:true}),/shop-preview/);
    assert.equal(launcherTeams({peer:true,checkOnly:true,preview:true}),parkTeams);
    for (const roster of parkTeams.values()) {
        assert.ok(roster([{level:1}]).every(m=>m.level===1));
        assert.ok(roster([{level:100}]).every(m=>m.level<=100));
    }
});

test('every peer opponent can open a turn across all 100 party levels',()=>{
    const {initial} = require('../lib/growth');
    const {generate,choose,strike} = require('../lib/wild-combat');
    for (let level=1;level<=100;level++) {
        for (const roster of parkTeams.values()) for (const m of roster([{level}])) {
            const actor = generate(m.morty_id,'Normal',m.level,initial(m.morty_id,()=>8));
            const target = generate('MortyDefault','Normal',level,initial('MortyDefault'));
            target.owned_morty_id = 'lead';
            const slot = choose(actor,target);
            const before = slot.pp;
            const move = strike(actor,target,slot,'bot','player',()=>0);
            assert.equal(slot.pp,before-1);
            assert.ok(move.effect_datas.length);
        }
    }
});

test('Park uses the strongest reserve and matches Android labels through all three victories',async t=>{
    const session_id = randomUUID();
    async function post(path,fields={},status=200) {
        const response = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...fields})});
        const data = await response.json();
        assert.equal(response.status,status,path+' '+JSON.stringify(data.error));
        return data;
    }
    const {player_id} = await post('user/register',{username:'ParkGuest',player_avatar_ids:['AvatarRickDefault']});
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('park','6','1')");
    await sql("UPDATE users SET session_id=?,level=10,state='WORLD',room_id='park' WHERE player_id=?",[session_id,player_id]);
    const [{owned_morty_id}] = await sql('SELECT owned_morty_id FROM owned_morties');
    const growth = require('../lib/growth').initial('MortyScruffy');
    const member = require('../lib/wild-combat').generate('MortyScruffy','Normal',81,growth);
    const {row} = await require('../lib/store-morty')(env.pool,{player_id},member,growth);
    await post('session/deck/edit',{deck_id:0,owned_morty_ids:[owned_morty_id,row.owned_morty_id]});
    await sql("INSERT INTO owned_items(player_id,item_id,quantity) VALUES (?,'ItemMrMeeseek',6)",[player_id]);
    const expected = [
        [['MortyFlu',80,1]],
        [['MortyDefault',80,2],['MortyHobo',80,3]],
        [['MortyShadow',81,4],['MortyBlob',80,6],['MortyPale',80,5]]
    ];
    const claim = status=>post('session/dimensions/dispense-dimension-ftue-rewards',{dimension_id:6},status);
    for (const [index,team] of expected.entries()) {
        const live = await stream(env,t,session_id);
        await claim(409);
        await post('session/battle-custom-battle',{battle_config_id:'AnatomyParkFTUE'+(index+1),
            team:[{morty_id:'MortyDefault',level:1}]});
        await until(()=>live.messages.some(([name])=>name==='battle:start'));
        const {battle_id,player,opponent} = live.messages.find(([name])=>name==='battle:start')[1];
        assert.equal(player.active_owned_morty,owned_morty_id);
        assert.deepEqual(opponent.owned_morties.map(m=>[m.morty_id,m.level,m.custom_morty_name_localisation_id]),
            team.map(([id,level,label])=>[id,level,'DimensionFTUEQuests | label | ANATOMYPARK_DIMENSION_FTUE_DISEASEDMORTY'+label]));
        const turns = ()=>live.messages.filter(([name])=>name==='battle:turn-result');
        for (let i=0;i<team.length;i++) {
            await post('session/battle/ready',{battle_id});
            await post('session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMrMeeseek'});
            await until(()=>turns().length>i);
            assert.equal(turns()[i][1].outcome,i===index?'WIN':'CONTINUE');
        }
        await live.close();
        assert.equal((await sql('SELECT stage FROM park_wins')).length,index+1);
    }
    assert.deepEqual((await claim()).rewards.map(r=>r.player_avatar_id),['AvatarDrXenonBloom']);
    assert.deepEqual((await claim()).rewards,[]);
    assert.deepEqual(await sql("SELECT quantity FROM owned_items WHERE item_id='ItemMrMeeseek'"),[{quantity:0}]);
});
