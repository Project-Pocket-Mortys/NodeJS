'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const client=require('./android-restart-client');
const {until}=require('./stream');
const env=require('./fixture').setupServer({growth:true,challenges:true,
    beforeLoad:pool=>pool.query("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('hunt','1','1')")});

test('hunt worker loss after damage and reward preserves enemy HP and one stored prize',{timeout:45000},async t=>{
    const {post,request,launch,login}=client(t,env,{hunt:true});
    const event_id=await require('../tools/android-capture-restart').scheduleHunt(env.pool);
    const first=await launch('damage');
    const {secret}=await request('user/register',{username:'CombatTest',player_avatar_ids:['AvatarRickDefault']});
    const [[{player_id,owned_morty_id}]]=await env.pool.query('SELECT player_id,owned_morty_id FROM owned_morties');
    await env.pool.query('UPDATE users SET coins=1250');
    const body={player_id,event_id};
    const pay=()=>request('moving-mortys/purchase-pass',{...body,mode_id:'moving-mortys-easy'});
    const battle='moving-mortys/battle';
    async function reconnect(){
        const stream=await login(secret);
        await request('session/join-room',{world_id:'1'});
        return stream;
    }
    async function start(stream){
        await request(battle,body);
        const frame=()=>stream.messages.find(([name])=>name==='battle:start');
        await until(frame);
        const {battle_id,opponent}=frame()[1];
        await request('session/battle/ready',{battle_id});
        return {battle_id,enemy:opponent.owned_morties[0]};
    }
    const hit=battle_id=>post('session/battle/move',{battle_id,owned_morty_id,type:'ATTACK',move_id:'AttackOutburst'});
    async function lose(worker,stream,id,code){
        const disconnected=stream.done.catch(error=>assert.equal(error.name,'TypeError'));
        await assert.rejects(hit(id),{name:'TypeError'});
        assert.equal(await worker.exit,code);
        await disconnected;
        assert.ok(!stream.messages.some(([name])=>name==='battle:turn-result'));
    }
    const live=await reconnect();
    const paid=await pay();
    const fighter=async()=> {
        const [[row]]=await env.pool.query('SELECT hp,JSON_EXTRACT(attacks_array,\'$[0].pp\') AS pp FROM owned_morties WHERE owned_morty_id=?',[owned_morty_id]);
        return {hp:row.hp,pp:Number(row.pp)};
    };
    const before=await fighter();
    const old=await start(live);
    await lose(first,live,old.battle_id,75);
    const [[{remaining_hp,reward_json}]]=await env.pool.query('SELECT remaining_hp,reward_json FROM moving_passes');
    assert.ok(remaining_hp>0 && remaining_hp<old.enemy.hp);
    assert.equal(reward_json,null);
    const injured=await fighter();
    assert.equal(injured.pp,before.pp-1);
    assert.ok(injured.hp>0 && injured.hp<=before.hp);
    const next=await launch('reward');
    const again=await reconnect();
    assert.equal((await hit(old.battle_id)).status,404);
    const blocked=await post(battle,body);
    assert.equal(blocked.status,409);
    assert.equal((await blocked.json()).error.code,'PLAYER_ALREADY_IN_EVENT');
    assert.deepEqual(await fighter(),injured);
    await env.pool.query("UPDATE wild_encounters SET updated_at=NOW()-INTERVAL 182 SECOND WHERE outcome='ACTIVE'");
    const resumed=await start(again);
    const [[prior]]=await env.pool.execute('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old.battle_id]);
    assert.equal(prior.outcome,'ABANDONED');
    assert.equal(resumed.enemy.hp,remaining_hp);
    assert.equal(resumed.enemy.owned_morty_id,old.enemy.owned_morty_id);
    await request('session/battle/move',{battle_id:resumed.battle_id,type:'RUN',owned_morty_id});
    await again.close();
    // Isolate the winning turn without changing the persisted opponent identity.
    await env.pool.query('UPDATE moving_passes SET remaining_hp=1');
    await env.pool.query('UPDATE owned_morties SET hp=hp_stat');
    const final=await reconnect();
    const win=await start(final);
    assert.equal(win.enemy.hp,1);
    await lose(next,final,win.battle_id,76);
    await launch(false);
    const fresh=await reconnect();
    await until(()=>fresh.messages.some(([name])=>name==='moving-mortys:post-teleport'));
    const {update_data}=await request('moving-mortys/events/list',{player_id});
    assert.ok(update_data.has_claimed_reward);
    assert.deepEqual(fresh.messages.filter(([name])=>name.endsWith('teleport')),
        [['moving-mortys:post-teleport',update_data]]);
    assert.equal((await hit(win.battle_id)).status,404);
    const closed=await post(battle,body);
    assert.equal(closed.status,409);
    assert.equal((await closed.json()).error.code,'EVENT_INACTIVE');
    assert.equal((await pay()).shard_id,paid.shard_id);
    const profile=await request('session/player-details');
    assert.equal(profile.coins,250);
    const grants=profile.owned_morties.filter(m=>m.morty_id==='MortyBacterium');
    assert.equal(grants.length,1);
    assert.equal(grants[0].level,5);
    const [rows]=await env.pool.query("SELECT owned_morty_id FROM owned_morties WHERE morty_id='MortyBacterium'");
    assert.deepEqual(rows,[{owned_morty_id:grants[0].owned_morty_id}]);
    await fresh.close();
});
