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

for (const optional of [true,false]) for (const forcedFirst of [true,false])
test('paired knockout replacement optional='+optional+' forcedFirst='+forcedFirst,async t=>{
    const {a,b,battle,battle_id} = await match(t);
    for (const [actor,speed] of [[a,20],[b,10]]) {
        const side = [battle.player,battle.opponent].find(s=>s.player_id===actor.player_id);
        const lead = side.owned_morties[0];
        Object.assign(lead,{hp:20,speed_stat:speed});
        actor.bench = randomUUID();
        side.owned_morties.push({...structuredClone(lead),owned_morty_id:actor.bench,hp:24,hp_stat:24});
        actor.side = side;
        actor.move = (type,move_id,status=200,owned_morty_id=actor.id)=>
            actor.call('battle/move',{battle_id,type,owned_morty_id,move_id},status);
    }
    for (const actor of [a,b]) await actor.move('ATTACK','AttackOutburst');
    assert.equal((await a.read('battle:turn-result')).outcome,'ASK_SWITCH');
    assert.equal((await b.read('battle:turn-result')).outcome,'FORCE_SWITCH');
    await b.move('NONE',null,409);
    await a.move('NONE',a.bench,409);
    await b.move('SWITCH',a.bench,409);
    await b.move('SWITCH',b.bench,409,a.id);
    const choose = (actor,status)=>actor===a && !optional ? actor.move('NONE',null,status) :
        actor.move('SWITCH',actor.bench,status);
    const [first,last] = forcedFirst?[b,a]:[a,b];
    await choose(first);
    await choose(first,409);
    assert.equal(first.side.active_owned_morty,first.id);
    await choose(last);
    await choose(last,409);
    const turns = actor=>actor.messages.filter(([name])=>name==='battle:turn-result');
    for (const actor of [a,b]) {
        await until(()=>turns(actor).length>=2);
        const result = turns(actor)[1][1];
        assert.equal(result.outcome,'CONTINUE');
        assert.equal(result.battle_abandoned,false);
        assert.deepEqual(result.player_datas.opponent,{});
        assert.deepEqual(result.turn_datas,(optional?[a,b]:[b]).map(x=>({
            type:'SWITCH',attacker_player_id:x.player_id,defender_player_id:x===a?b.player_id:a.player_id,
            owned_morty_id:x.bench,attacker_morty_datas:[{owned_morty_id:x.bench,hp:24,
                is_poisoned:false,is_paralysed:false}],defender_morty_datas:[]
        })));
        assert.equal(actor.side.active_owned_morty,actor===a&&!optional?a.id:actor.bench);
        await actor.move('ATTACK','AttackOutburst',409,actor.side.active_owned_morty);
    }
    for (const actor of [a,b]) await actor.call('battle/ready',{battle_id});
    for (const actor of [a,b]) {
        assert.equal(turns(actor).length,2);
        await actor.move('ATTACK','AttackOutburst',200,actor.side.active_owned_morty);
    }
    for (const actor of [a,b]) await until(()=>turns(actor).length===3);
});

for (const scenario of ['attack first','switch first','both switch','timeout','knockout'])
test('voluntary friend switch waits for paired move and resolves '+scenario,async t=>{
    const {a,b,battle,battle_id} = await match(t);
    const fasterAttack = ['attack first','knockout'].includes(scenario);
    for (const actor of [a,b]) {
        actor.side = [battle.player,battle.opponent].find(side=>side.player_id===actor.player_id);
        actor.lead = actor.side.owned_morties[0];
        actor.lead.speed_stat = (actor===a)===fasterAttack ? 10 : 20;
        actor.lead.hp = actor.lead.hp_stat = scenario==='knockout'?20:30;
        actor.bench = {...structuredClone(actor.lead),owned_morty_id:randomUUID(),hp:24,hp_stat:24};
        actor.side.owned_morties.push(actor.bench);
        actor.choose = (type,status=200)=>actor.call('battle/move',{battle_id,type,
            owned_morty_id:actor.id,move_id:type==='SWITCH'?actor.bench.owned_morty_id:'AttackOutburst'},status);
    }
    const timer = battle.turnTimeout;
    const timeout = timer._onTimeout;
    if (scenario==='switch first') assert.ok((await b.choose('ATTACK')).waiting);
    const response = await a.choose('SWITCH');
    if (scenario!=='switch first') {
        assert.equal(response.waiting,true);
        assert.equal((await a.choose('SWITCH')).already_submitted,true);
        await a.choose('ATTACK',409);
        assert.equal(a.side.active_owned_morty,a.id);
        assert.equal(battle.turnTimeout,timer);
        if (scenario==='timeout') await timeout();
        else await b.choose(scenario==='both switch'?'SWITCH':'ATTACK');
    }
    await timeout();
    const dual = scenario==='both switch', ko = scenario==='knockout';
    const order = ko?['ATTACK']:dual?['SWITCH','SWITCH']:fasterAttack?['ATTACK','SWITCH']:['SWITCH','ATTACK'];
    for (const actor of [a,b]) {
        const result = await actor.read('battle:turn-result');
        assert.equal(result.outcome,ko?(actor===a?'FORCE_SWITCH':'ASK_SWITCH'):'CONTINUE');
        assert.deepEqual(result.turn_datas.map(action=>action.type),order);
        assert.equal(actor.messages.filter(([name])=>name==='battle:turn-result').length,1);
        for (const action of result.turn_datas) {
            if (action.type==='SWITCH') {
                const bench = action.attacker_player_id===a.player_id?a.bench:b.bench;
                assert.equal(action.owned_morty_id,bench.owned_morty_id);
                assert.equal(action.attacker_morty_datas[0].hp,24);
            } else {
                const hit = action.effect_datas[0].defender_morty_datas[0];
                assert.equal(hit.owned_morty_id,fasterAttack?a.id:a.bench.owned_morty_id);
                assert.equal(hit.hp,ko?0:fasterAttack?10:4);
            }
        }
    }
    assert.equal(a.side.active_owned_morty,ko?a.id:a.bench.owned_morty_id);
    assert.equal(b.side.active_owned_morty,dual?b.bench.owned_morty_id:b.id);
    assert.equal(b.lead.owned_attacks[0].pp,dual?12:11);
    assert.equal(a.lead.owned_attacks[0].pp,12);
    assert.equal(battle.turnTimeout,null);
    assert.deepEqual(battle.pendingMoves,{});
    if (!ko) {
        for (const actor of [a,b]) await actor.call('battle/ready',{battle_id});
        for (const actor of [a,b]) await actor.call('battle/move',{battle_id,type:'ATTACK',
            owned_morty_id:actor.side.active_owned_morty,move_id:'AttackOutburst'});
        assert.equal(battle.turnNumber,2);
    }
});

test('both friend previews and private starts follow the saved active deck after a reorder',async t=>{
    const a = await trainer(t,'One',123), b = await trainer(t,'Two',456);
    for (const actor of [a,b]) {
        actor.lead = randomUUID();
        await sql('INSERT INTO owned_morties(player_id,owned_morty_id,morty_id,level,hp,hp_stat,variant,attacks_array) '+
            "SELECT player_id,?,'MortyScruffy',level,hp,hp_stat,variant,attacks_array FROM owned_morties WHERE owned_morty_id=?",
            [actor.lead,actor.id]);
        actor.ids = [actor.lead,actor.id];
        await actor.call('deck/edit',{deck_id:1,owned_morty_ids:actor.ids});
    }
    const invite = await a.call('battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id});
    const received = await b.read('battle-invite:received');
    const ids = side=>side.owned_morties.map(m=>m.owned_morty_id);
    assert.deepEqual(ids(invite.to_player),b.ids);
    assert.deepEqual(ids(received.from_player),a.ids);
    await b.call('battle-invite/response',{token:received.token,accept:true});
    for (const [self,peer] of [[a,b],[b,a]]) {
        const start = await self.read('battle:start');
        assert.deepEqual(ids(start.player),self.ids);
        assert.deepEqual(ids(start.opponent),peer.ids);
        assert.equal(start.player.active_owned_morty,self.lead);
        assert.equal(start.opponent.active_owned_morty,peer.lead);
    }
    const {battle_id} = await a.read('battle:start');
    for (const actor of [a,b]) await actor.call('battle/ready',{battle_id});
    for (const actor of [a,b]) await actor.call('battle/move',{battle_id,type:'SWITCH',
        owned_morty_id:actor.lead,move_id:actor.id});
    for (const actor of [a,b]) {
        const result = await actor.read('battle:turn-result');
        assert.equal(result.outcome,'CONTINUE');
        assert.deepEqual(result.turn_datas.map(action=>action.type),['SWITCH','SWITCH']);
        for (const owner of [a,b]) {
            const action = result.turn_datas.find(action=>action.attacker_player_id===owner.player_id);
            assert.equal(action.owned_morty_id,owner.id);
        }
        const [saved] = await sql('SELECT owned_morty_ids FROM decks WHERE player_id=? AND deck_id=1',[actor.player_id]);
        assert.deepEqual(JSON.parse(saved.owned_morty_ids),actor.ids);
    }
});

test('default friend battle blocks room changes for both trainers until retreat',async t=>{
    const prior=process.env.PM_NODE_GROWTH;
    delete process.env.PM_NODE_GROWTH;
    t.after(()=>{process.env.PM_NODE_GROWTH=prior;});
    const {a,b,battle_id}=await match(t);
    for (const trainer of [a,b]) {
        await trainer.call('join-room',{world_id:'1'},409);
        await trainer.call('leave-room',{},409);
    }
    assert.equal((await sql("SELECT id FROM users WHERE room_id='arena'")).length,2);
    await b.call('battle/move',{battle_id,owned_morty_id:b.id,type:'RUN',move_id:null});
    assert.equal((await a.read('battle:turn-result')).outcome,'WIN');
    assert.equal((await b.read('battle:turn-result')).outcome,'RUN');
    for (const trainer of [a,b]) await trainer.call('leave-room',{});
    assert.equal((await sql("SELECT id FROM users WHERE room_id IS NULL")).length,2);
});

test('friend approval refuses an incomplete or oversized party and permits repair',async t=>{
    const a=await trainer(t,'One',123), b=await trainer(t,'Two',456);
    const {token}=await a.call('battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id});
    const accept=status=>b.call('battle-invite/response',{token,accept:true},status);
    for (const list of [[a.id,b.id],[a.id,a.id],[a.id,randomUUID()]]) {
        await sql('UPDATE decks SET owned_morty_ids=? WHERE player_id=?',[JSON.stringify(list),a.player_id]);
        await accept(409);
    }
    const repair=await require('./oversized-party')(sql,a.player_id);
    await accept(409);
    assert.equal(env.battles.size,0);
    await repair();
    await accept(200);
    assert.equal((await a.read('battle:start')).player.owned_morties.length,5);
    assert.equal((await b.read('battle:start')).opponent.owned_morties.length,5);
});

test('friend previews reject ambiguous decks without notifying the other trainer',async t=>{
    const a=await trainer(t,'One',123), b=await trainer(t,'Two',456);
    const send=status=>a.call('battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id},status);
    for (const actor of [a,b]) {
        const copy=await sql('INSERT INTO decks(player_id,deck_id,owned_morty_ids) VALUES (?,0,?)',
            [actor.player_id,JSON.stringify([actor.id])]);
        await send(409);
        await sql('DELETE FROM decks WHERE id=?',[copy.insertId]);
    }
    const accepted=await send(200);
    assert.equal((await b.read('battle-invite:received')).token,accepted.token);
    assert.equal(b.messages.filter(([name])=>name==='battle-invite:received').length,1);
});

for (const side of ['sender','recipient'])
for (const stage of ['create','accept',side==='sender'?'revoke':'decline'])
test('friend invitation respects a saved Pit reservation at '+stage+' for '+side,async t=>{
    process.env.PM_NODE_ARENA='encounter-v1';
    t.after(()=>{ delete process.env.PM_NODE_ARENA; });
    const a=await trainer(t,'One',123), b=await trainer(t,'Two',456);
    const owner=side==='sender'?a:b;
    t.after(async ()=>{
        await until(()=>[a,b].every(player=>!env.world.activeSseConnections.has(player.player_id)));
    });
    await sql('DELETE FROM pit_events');
    const event_id=randomUUID(), now=await require('../lib/arena').clock(env.pool);
    await sql('INSERT INTO pit_events SET ?',{event_id,visible_at:now-20000,starts_at:now-10000,
        closes_at:now+60000,kickout_at:now+90000,rewards_at:now+120000,ends_at:now+180000});
    const invite=status=>a.call('battle-invite/create',{battle_type:'PvF',opponent_player_id:b.player_id},status);
    let invitation=stage==='create'?null:await invite();
    await post('arena/battle/bot',{session_id:owner.session_id,event_id,use_energy:true,is_tutorial:false});
    const old=(await owner.read('battle:start')).battle_id;
    clearTimeout(env.battles.get(old).timeoutId);
    env.battles.delete(old);
    const accept=status=>b.call('battle-invite/response',{token:invitation.token,accept:true},status);
    if (stage==='create') assert.equal((await invite(409)).error.code,'OPPONENT_STATE_INVALID');
    else assert.equal((await accept(409)).error.code,'FAILED');
    assert.equal(env.battles.size,0);
    assert.deepEqual(await sql('SELECT energy FROM pit_players WHERE event_id=?',[event_id]),[{energy:4}]);
    if (stage==='revoke' || stage==='decline') {
        const {token,battle_invite_id}=invitation;
        if (stage==='revoke') {
            await a.call('battle-invite/revoke',{token});
            assert.deepEqual(await b.read('battle-invite:revoked'),{battle_invite_id});
        } else {
            await b.call('battle-invite/response',{token,accept:false});
            assert.deepEqual(await a.read('battle-invite:declined'),{battle_invite_id});
        }
        assert.equal((await accept(409)).error.code,'TOKEN_NOTVALID');
        assert.equal(env.battles.size,0);
        return;
    }
    await sql('UPDATE pit_events SET closes_at=?,kickout_at=? WHERE event_id=?',[now,now,event_id]);
    if (!invitation) invitation=await invite();
    await accept();
    await accept(409);
    const [battle_id]=env.battles.keys();
    assert.ok(battle_id && battle_id!==old);
    for (const player of [a,b]) {
        await until(()=>player.messages.some(([name,data])=>name==='battle:start' && data.battle_id===battle_id));
        const starts=player.messages.filter(([name,data])=>name==='battle:start' && data.battle_type==='PvF');
        assert.equal(starts.length,1);
    }
    assert.equal(a.messages.filter(([name])=>name==='battle-invite:accepted').length,1);
    assert.equal(b.messages.filter(([name])=>name==='battle-invite:received').length,1);
    assert.deepEqual(await sql('SELECT outcome FROM wild_encounters WHERE battle_id=?',[old]),[{outcome:'ACTIVE'}]);
    await a.call('battle/move',{battle_id,owned_morty_id:a.id,type:'RUN'});
});
