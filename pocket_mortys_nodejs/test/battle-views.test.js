'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {stream,until} = require('./stream');
const env = require('./fixture').setupServer({growth:true});
const sql = async (...args)=>(await env.pool.query(...args))[0];
async function post(path,body,status=200) {
    const response = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(body)});
    const result = await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(result.error));
    return result;
}
async function trainer(t,username,coins) {
    const {player_id,owned_morties} = await post('user/register',{username,player_avatar_ids:['AvatarRickDefault']});
    const session_id = randomUUID();
    await sql("UPDATE users SET session_id=?,coins=?,room_id='arena',state='WORLD' WHERE player_id=?",
        [session_id,coins,player_id]);
    const live = await stream(env,t,session_id);
    const call = (path,fields,status)=>post('session/'+path,{session_id,...fields},status);
    const read = async name=>{
        await until(()=>live.messages.some(([event])=>event===name));
        return live.messages.find(([event])=>event===name)[1];
    };
    return {player_id,coins,read,call,id:owned_morties[0].owned_morty_id};
}
function publicParty(view,owner) {
    assert.equal(view.active_owned_morty,owner.id);
    const [member] = view.owned_morties;
    assert.equal(member.owned_morty_id,owner.id);
    assert.equal(member.owned_attacks[0].attack_id,'AttackOutburst');
    for (const key of ['xp','xp_lower','xp_upper','evolution_points','is_locked','is_trading_locked','fight_pit_id'])
        assert.equal(Object.hasOwn(member,key),false,key);
}
test('friend battle sends private start and turn views to each participant',async t=>{
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('arena','1','1')");
    const a = await trainer(t,'One',123), b = await trainer(t,'Two',456);
    await sql("INSERT INTO users(secret,player_id,session_id,room_id) VALUES ('third','third','observer','arena')");
    const observer = await stream(env,t,'observer');
    const invitation = await a.call('battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id});
    const received = await b.read('battle-invite:received');
    assert.equal(received.token,invitation.token);
    await b.call('battle-invite/response',{token:received.token,accept:true});
    const {battle_id} = await a.read('battle:start');
    for (const [self,other] of [[a,b],[b,a]]) {
        const start = await self.read('battle:start');
        assert.equal(start.battle_id,battle_id);
        assert.equal(start.battle_type,'PvF');
        assert.deepEqual(start.meta,{});
        assert.equal(start.player.player_id,self.player_id);
        assert.equal(start.player.type,4);
        assert.equal(start.player.coins,self.coins);
        assert.equal(start.player.owned_morties[0].xp,125);
        assert.equal(start.opponent.type,2);
        assert.equal(start.opponent.player_id,other.player_id);
        for (const key of ['coins','coupons','permits','xp','xp_lower','xp_upper','tags','room_id'])
            assert.equal(Object.hasOwn(start.opponent,key),false,key);
        assert.doesNotMatch(JSON.stringify(start),/"(_meta|session_id|token)":/);
        publicParty(start.opponent,other);
    }
    for (const view of [received.from_player,invitation.to_player])
        assert.deepEqual(Object.keys(view.owned_morties[0]).sort(),['hp','morty_id','owned_morty_id','variant']);
    await post('session/battle/ready',{session_id:'observer',battle_id},403);
    for (const self of [a,b]) {
        await self.call('battle/ready',{battle_id});
        await self.call('battle/move',{battle_id,owned_morty_id:self.id,type:'ATTACK',move_id:'AttackOutburst'});
    }
    for (const [self,other] of [[a,b],[b,a]]) {
        const turn = await self.read('battle:turn-result');
        assert.equal(turn.battle_id,battle_id);
        publicParty(turn.player_datas.opponent,other);
        assert.equal(turn.player_datas.player.owned_morties[0].owned_attacks[0].pp,11);
    }
    await a.call('battle/move',{battle_id,owned_morty_id:a.id,type:'RUN'});
    assert.ok(!observer.messages.some(([name])=>name.startsWith('battle:') || name.startsWith('battle-invite:')));
});
