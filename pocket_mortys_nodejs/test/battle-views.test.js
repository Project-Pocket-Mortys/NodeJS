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
    return {player_id,coins,read,call,messages:live.messages,id:owned_morties[0].owned_morty_id};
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
    const attack = (self,fields={},status=200)=>self.call('battle/move',{
        battle_id,owned_morty_id:self.id,type:'ATTACK',move_id:'AttackOutburst',...fields
    },status);
    const battle = env.battles.get(battle_id);
    t.after(()=>clearTimeout(battle.turnTimeout));
    await attack(a,{},409);
    await a.call('battle/ready',{battle_id});
    const scheduled = [];
    const schedule = global.setTimeout;
    t.mock.method(global,'setTimeout',(fn,ms,...args)=>{
        if (ms===30000 && fn.constructor.name==='AsyncFunction') scheduled.push(fn);
        return schedule(fn,ms,...args);
    });
    const timers = self=>self.messages.filter(([name])=>name==='battle:move-timer-started');
    const lead = battle.player.owned_morties[0];
    const slot = lead.owned_attacks[0];
    for (const fields of [{owned_morty_id:b.id},{owned_morty_id:[a.id]},{move_id:['AttackOutburst']},
        {move_id:'AttackFlail'},{move_id:'AttackStruggle'},{move_id:'AttackMissing'}]) {
        await attack(a,fields,409);
    }
    lead.owned_attacks.push({...slot,position:1});
    await attack(a,{},409);
    lead.owned_attacks.pop();
    lead.owned_attacks.push({attack_id:'AttackCry',position:1,pp:0,pp_stat:require('../lib/attack-ap.json').AttackCry});
    await attack(a,{move_id:'AttackCry'},409);
    assert.equal(battle.pendingMoves?.[a.player_id],undefined);
    assert.equal(slot.pp,12);
    assert.equal((await attack(a)).waiting,true);
    await a.call('battle/ready',{battle_id});
    assert.equal((await attack(a)).already_submitted,true);
    lead.owned_attacks[1].pp = 1;
    await attack(a,{move_id:'AttackCry'},409);
    await a.call('battle/move',{battle_id,type:'SWITCH',owned_morty_id:a.id,move_id:a.id},409);
    assert.equal(battle.pendingMoves[a.player_id].moveId,'AttackOutburst');
    assert.equal(slot.pp,12);
    await attack(b,{},409);
    await b.call('battle/ready',{battle_id});
    await attack(b);
    for (const [self,other] of [[a,b],[b,a]]) {
        const turn = await self.read('battle:turn-result');
        assert.equal(turn.battle_id,battle_id);
        publicParty(turn.player_datas.opponent,other);
        assert.equal(turn.player_datas.player.owned_morties[0].owned_attacks[0].pp,11);
    }
    // A delayed first-turn replay cannot queue a second attack before result READY.
    await attack(a,{},409);
    assert.deepEqual(battle.pendingMoves,{});
    assert.equal(battle.turnTimeout,null);
    await a.call('battle/ready',{battle_id});
    await a.call('battle/ready',{battle_id});
    assert.equal(battle.turnTimeout,null);
    await b.call('battle/ready',{battle_id});
    await until(()=>timers(a).length>=1 && timers(b).length>=2);
    assert.equal(timers(a).length,1);
    assert.equal(timers(b).length,2);
    const deadline = battle.turnTimeout;
    assert.ok(deadline);
    await b.call('battle/ready',{battle_id});
    assert.equal(battle.turnTimeout,deadline);
    for (const move of lead.owned_attacks) move.pp = 0;
    await attack(a,{},409);
    assert.equal((await attack(a,{move_id:'AttackStruggle'})).waiting,true);
    // A stale timer cannot resolve a newer selection. The current timer skips a depleted first slot.
    const peer = battle.opponent.owned_morties[0];
    peer.owned_attacks[0].pp = 0;
    peer.owned_attacks.push({attack_id:'AttackSlam',position:1,pp:3,pp_stat:12});
    peer.hp = peer.hp_stat = 50;
    lead.hp = lead.hp_stat = 50;
    assert.equal(scheduled.length,2);
    await scheduled[0]();
    assert.equal(battle.turnNumber,1);
    await scheduled[1]();
    assert.equal(battle.turnNumber,2);
    assert.equal(peer.owned_attacks[1].pp,2);
    assert.equal(slot.pp,0);
    await a.call('battle/move',{battle_id,owned_morty_id:a.id,type:'RUN'});
    assert.ok(!observer.messages.some(([name])=>name.startsWith('battle:') || name.startsWith('battle-invite:')));
});
