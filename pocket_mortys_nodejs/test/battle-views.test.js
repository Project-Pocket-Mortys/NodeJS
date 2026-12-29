'use strict';
const {test,beforeEach} = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const {stream,until} = require('./stream');
const env = require('./fixture').setupServer({growth:true});
const sql = async (...args)=>(await env.pool.query(...args))[0];
async function post(path,body,status=200) {
    const response = await fetch(env.origin+'/'+path,{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(body)});
    const result = await response.json();
    if (status===null) return {status:response.status,body:result};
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
    return {player_id,session_id,coins,read,call,close:live.close,messages:live.messages,id:owned_morties[0].owned_morty_id};
}
function publicParty(view,owner) {
    assert.equal(view.active_owned_morty,owner.id);
    const [member] = view.owned_morties;
    assert.equal(member.owned_morty_id,owner.id);
    assert.equal(member.owned_attacks[0].attack_id,'AttackOutburst');
    for (const key of ['xp','xp_lower','xp_upper','evolution_points','is_locked','is_trading_locked','fight_pit_id'])
        assert.equal(Object.hasOwn(member,key),false,key);
}
beforeEach(async ()=>{
    for (const battle of env.battles.values()) clearTimeout(battle.turnTimeout);
    env.battles.clear();
    for (const table of ['room_ids','owned_items','decks','owned_morties','owned_avatars','mortydex','users'])
        await sql('DELETE FROM '+table);
    await sql("INSERT INTO room_ids(room_id,world_id,zone_id) VALUES ('arena','1','1')");
});

test('invite revocation, decline and acceptance each consume one pending invitation',async t=>{
    const a = await trainer(t,'One',123), b = await trainer(t,'Two',456);
    const invite = status=>a.call('battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id},status);
    const revoke = (actor,token,status)=>actor.call('battle-invite/revoke',{token},status);
    const reply = (token,accept,status)=>b.call('battle-invite/response',{token,accept},status);
    const first = await invite();
    await b.read('battle-invite:received');
    await revoke(b,first.token,403);
    assert.equal((await invite(409)).error.code,'SENT_INVITE_PENDING');
    await revoke(a,first.token);
    assert.deepEqual(await b.read('battle-invite:revoked'),{battle_invite_id:first.battle_invite_id});
    await reply(first.token,true,409);
    await revoke(a,first.token,409);
    const second = await invite();
    await reply(second.token,'yes',400);
    await reply(second.token,false);
    assert.deepEqual(await a.read('battle-invite:declined'),{battle_invite_id:second.battle_invite_id});
    await reply(second.token,true,409);
    assert.equal(env.battles.size,0);
    const third = await invite();
    await sql('UPDATE users SET active_deck_id=9 WHERE player_id=?',[b.player_id]);
    await reply(third.token,true,409);
    await sql('UPDATE users SET active_deck_id=0 WHERE player_id=?',[b.player_id]);
    assert.ok(!a.messages.some(([name])=>name==='battle-invite:accepted'));
    await reply(third.token,true);
    const {battle_id} = await b.read('battle:start');
    await reply(third.token,true,409);
    await revoke(a,third.token,409);
    assert.equal(env.battles.size,1);
    await a.call('battle/move',{battle_id,owned_morty_id:a.id,type:'RUN'});
    await reply(third.token,true,409);
    assert.equal(env.battles.size,0);
    assert.deepEqual(a.messages.filter(([name])=>name.startsWith('battle-invite:')).map(([name])=>name),
        ['battle-invite:declined','battle-invite:accepted']);
    assert.equal(b.messages.filter(([name])=>name==='battle-invite:revoked').length,1);
});

test('friend battle sends private start and turn views to each participant',async t=>{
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

test('only one terminal invite decision publishes when acceptance races revocation',async t=>{
    const a = await trainer(t,'One',123), b = await trainer(t,'Two',456);
    const send = ()=>a.call('battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id},null);
    const attempts = await Promise.all([send(),send()]);
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
    const {token} = attempts.find(r=>r.status===200).body;
    assert.equal((await b.read('battle-invite:received')).token,token);
    const [accept,revoke] = await Promise.all([
        b.call('battle-invite/response',{token,accept:true},null),
        a.call('battle-invite/revoke',{token},null)
    ]);
    assert.deepEqual([accept.status,revoke.status].sort(),[200,409]);
    if (accept.status===200) {
        const {battle_id} = await a.read('battle:start');
        assert.equal((await b.read('battle:start')).battle_id,battle_id);
        await a.call('battle/move',{battle_id,owned_morty_id:a.id,type:'RUN'});
    } else await b.read('battle-invite:revoked');
    const count = (player,name)=>player.messages.filter(([event])=>event===name).length;
    assert.equal(count(b,'battle-invite:received'),1);
    assert.equal(count(a,'battle-invite:accepted')+count(b,'battle-invite:revoked'),1);
    assert.equal(count(a,'battle:start'),Number(accept.status===200));
    assert.equal(env.battles.size,0);
});

test('replacement streams and expiry invalidate old invitations without consuming a new one',async t=>{
    const a = await trainer(t,'One',123), b = await trainer(t,'Two',456);
    const send = ()=>a.call('battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id});
    const first = await send();
    const replacement = await stream(env,t,b.session_id);
    await b.call('battle-invite/response',{token:first.token,accept:true},409);
    const second = await send();
    const now = Date.now();
    const clock = t.mock.method(Date,'now',()=>now+26000);
    try {
        const expired = await a.call('battle-invite/revoke',{token:second.token},401);
        assert.equal(expired.error.code,'TOKEN_EXPIRED');
        const third = await send();
        await a.call('battle-invite/revoke',{token:second.token},401);
        await a.call('battle-invite/revoke',{token:third.token});
        await until(()=>replacement.messages.some(([name])=>name==='battle-invite:revoked'));
        assert.deepEqual(replacement.messages.filter(([name])=>name==='battle-invite:revoked').map(([,data])=>data),
            [{battle_invite_id:third.battle_invite_id}]);
    } finally { clock.mock.restore(); }
    assert.equal(env.battles.size,0);
});

async function match(t) {
    const a = await trainer(t,'One',123), b = await trainer(t,'Two',456);
    const {token} = await a.call('battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id});
    await b.call('battle-invite/response',{token,accept:true});
    const {battle_id} = await a.read('battle:start');
    await b.read('battle:start');
    for (const actor of [a,b]) await actor.call('battle/ready',{battle_id});
    const battle = env.battles.get(battle_id);
    t.after(()=>clearTimeout(battle.turnTimeout));
    return {a,b,battle_id,battle};
}

for (const runner of ['sender','recipient']) test('native friend RUN from '+runner+' sends distinct terminal results once',async t=>{
    const {a,b,battle_id,battle} = await match(t);
    const [actor,peer] = runner==='sender'?[a,b]:[b,a];
    const snapshot = ()=>Promise.all([a,b].map(p=>p.call('player-details',{})));
    const before = await snapshot();
    const fields = {battle_id,owned_morty_id:actor.id,type:'RUN',move_id:null};
    await actor.call('battle/move',{...fields,owned_morty_id:peer.id},409);
    await actor.call('battle/move',{...fields,move_id:'AttackOutburst'},409);
    await peer.call('join-room',{world_id:'1'},409);
    assert.deepEqual(await actor.call('battle/move',fields),{success:true});
    for (const side of [actor,peer]) {
        assert.deepEqual(await side.read('battle:turn-result'),{
            battle_id,outcome:side===actor?'RUN':'WIN',battle_abandoned:side!==actor,
            turn_datas:[],player_datas:{player:{},opponent:{}}
        });
    }
    assert.equal(env.battles.size,0);
    assert.equal(battle.turnTimeout,null);
    await actor.call('battle/move',fields,404);
    assert.deepEqual(await snapshot(),before);
    for (const side of [actor,peer])
        assert.equal(side.messages.filter(([name])=>name==='battle:turn-result').length,1);
});

for (const reason of ['disconnect','replacement','login']) test('pending friend attack ends silently on '+reason,async t=>{
    const {a,b,battle_id,battle} = await match(t);
    assert.equal((await a.call('battle/move',{battle_id,type:'ATTACK',owned_morty_id:a.id,move_id:'AttackOutburst'})).waiting,true);
    const before = await sql('SELECT hp,attacks_array FROM owned_morties ORDER BY id');
    if (reason==='disconnect') await b.close();
    if (reason==='replacement') await stream(env,t,b.session_id);
    if (reason==='login') {
        const [{secret}] = await sql('SELECT secret FROM users WHERE player_id=?',[b.player_id]);
        await post('user/login',{secret});
    }
    await until(()=>!env.battles.has(battle_id));
    assert.equal(battle.turnTimeout,null);
    assert.equal(battle.state,'ENDED');
    assert.deepEqual(battle.pendingMoves,{});
    await a.call('battle/ready',{battle_id},404);
    assert.ok(!a.messages.some(([name])=>name==='battle:turn-result'));
    assert.deepEqual(await sql('SELECT hp,attacks_array FROM owned_morties ORDER BY id'),before);
});

test('one ready trainer cannot renew the wait or leave both parties occupied forever',async t=>{
    const a = await trainer(t,'One',123), b = await trainer(t,'Two',456);
    const {token} = await a.call('battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id});
    const schedule = global.setTimeout;
    const waits = [];
    t.mock.method(global,'setTimeout',(fn,ms,...args)=>{
        if (ms===180000) waits.push(fn);
        return schedule(fn,ms,...args);
    });
    await b.call('battle-invite/response',{token,accept:true});
    const {battle_id} = await a.read('battle:start');
    await a.call('battle/ready',{battle_id});
    await a.call('battle/ready',{battle_id});
    await a.call('battle/move',{battle_id,type:'ATTACK',owned_morty_id:a.id,move_id:'AttackOutburst'});
    assert.equal(waits.length,1);
    waits[0]();
    assert.equal(env.battles.size,0);
    await b.call('battle/ready',{battle_id},404);
    await a.call('battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id});
    assert.ok(!a.messages.some(([name])=>name==='battle:turn-result'));
});
