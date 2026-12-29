'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {setupServer} = require('./fixture');
const {until,openStream} = require('./stream');
const compile = require('../lib/wild-rosters');
const divisions = require('../lib/divisions.json');
const repo = process.env.PM_TEST_PEER_REPO;
const worlds = ['1','2','3','4','5','6','7'];
const dimensions = repo ? require('../tools/peer-dimensions')(repo) :
    Object.fromEntries(worlds.map((world,i)=>[world,{pools:[1,2,3,4].map(d=>
        Object.keys(divisions).filter(id=>divisions[id]===d).slice(i*2,i*2+2))}]));

// Visit every slot in order, including species shared across worlds.
// Only the fixture controls the two random draws and the capture roll.
const cycles = new Map(worlds.map(world=>{
    const draws = dimensions[world].pools.flatMap((group,i)=>group.flatMap((_,j)=>
        [[0.3,0.74,0.93,0.985][i],(j+0.5)/group.length]));
    let cursor=0;
    return [world,compile(dimensions,[60,28,9,3],()=>draws[cursor++%draws.length])];
}));
const env = setupServer({growth:true,beforeLoad(){
    require('../lib/runtime').pickWild = world=>cycles.get(String(world))(world);
}});

test('every wild roster slot can be caught, stored and replaced in its world',async t=>{
    const collected = new Set();
    let count=0;
    const session_id=randomUUID();
    async function post(path,fields={}) {
        const r=await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({session_id,...fields})});
        const body=await r.json();
        assert.equal(r.status,200,[count,path,JSON.stringify(body.error)].join(' '));
        return body;
    }
    const account=await post('user/register',{username:'Travel',player_avatar_ids:['AvatarRickDefault']});
    const {player_id}=account;
    const {owned_morty_id}=account.owned_morties[0];
    await env.pool.execute('UPDATE users SET session_id=?,coupons=15,level=30,xp=43500,xp_lower=43500,xp_upper=46500 WHERE player_id=?',
        [session_id,player_id]);
    const saved=new Map();
    let slots=350;
    for (const world_id of worlds) {
        await env.pool.execute("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES (?,?,'1')",[randomUUID(),world_id]);
        const joined=await post('session/join-room',{world_id});
        const token=require('jsonwebtoken').sign({session_id},'local-fixture');
        const live=await openStream(env,t,'/sse?token='+encodeURIComponent(token));
        const frames=name=>live.messages.filter(([n])=>n===name).map(([,data])=>data);
        const added=()=>frames('room:wild-morty-added');
        await until(()=>added().length===8);
        assert.deepEqual(added().map(m=>m.wild_morty_id),joined.wild_morties.map(m=>m.wild_morty_id));
        const expected=dimensions[world_id].pools.flat();

        for (const [index,morty_id] of expected.entries()) {
            if (saved.size+1===slots) {
                const upgrade=await post('session/morty/slots/buy');
                slots+=100;
                assert.equal(upgrade.morty_slots,slots);
            }
            if (index%10===0) await env.pool.execute("UPDATE owned_items SET quantity=10 WHERE player_id=? AND item_id='ItemMortyChip'",[player_id]);
            const spawn=added()[index];
            assert.equal(spawn.morty_id,morty_id);
            assert.equal(spawn.division,divisions[morty_id]);
            await post('session/battle-wild-morty',{wild_morty_id:spawn.wild_morty_id});
            await until(()=>frames('battle:start').length===index+1);
            const {battle_id}=frames('battle:start')[index];
            await env.pool.execute('UPDATE wild_encounters SET next_roll=0 WHERE battle_id=?',[battle_id]);
            await post('session/battle/ready',{battle_id});
            await post('session/battle/move',{battle_id,owned_morty_id,type:'ITEM',move_id:'ItemMortyChip'});
            await until(()=>added().length===index+9 && frames('battle:turn-result').length===index+1);
            const result=frames('battle:turn-result')[index];
            assert.equal(result.outcome,'CAUGHT',morty_id);
            const player=result.player_datas.player;
            assert.deepEqual(player.owned_items,[{item_id:'ItemMortyChip',quantity:9-index%10}]);
            const [reward]=player.rewards;
            assert.equal(reward.added_to_active_deck,false);
            assert.equal(reward.owned_morty.morty_id,morty_id);
            saved.set(reward.owned_morty.owned_morty_id,reward.owned_morty);
            assert.equal(frames('room:wild-morty-removed')[index].wild_morty_id,spawn.wild_morty_id);
            assert.equal(added()[index+8].morty_id,expected[(index+8)%expected.length]);
            collected.add(morty_id);
            count++;
        }
        await live.close();
        const profile=await post('session/player-details');
        assert.equal(saved.size,count);
        assert.equal(profile.morty_slots,slots);
        assert.equal(profile.coupons,15-(slots-350)/20);
        assert.equal(profile.owned_morties.length,saved.size+1);
        assert.deepEqual(profile.decks[0].owned_morty_ids,[owned_morty_id]);
        const stored=new Map(profile.owned_morties.map(m=>[m.owned_morty_id,m]));
        for (const [id,m] of saved) assert.deepEqual(stored.get(id),m);
        const caught=new Set(profile.mortydex.filter(m=>m.caught).map(m=>m.morty_id));
        for (const id of collected) assert.ok(caught.has(id),id);
        const chips=profile.owned_items.find(row=>row.item_id==='ItemMortyChip');
        assert.equal(chips?.quantity??0,(10-expected.length%10)%10);
    }
    const [[row]]=await env.pool.query("SELECT COUNT(DISTINCT captured_row_id) AS n FROM wild_encounters WHERE outcome='CAUGHT'");
    assert.equal(row.n,count);
    if (repo) assert.deepEqual([count,collected.size],[579,405]);
    t.diagnostic(count+' captures, '+collected.size+' distinct species');
});
